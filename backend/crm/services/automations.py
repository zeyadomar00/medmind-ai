"""
Automation engine — same rules as src/lib/mock-api/automation-engine.ts.

- Event triggers (lead_created, appointment_completed) run right after the change.
- Time-based triggers run on "Run now" or the `run_automations` management command (cron).
- send_message goes through the outbound queue (crm.services.messaging): real delivery when the
  channel has credentials, "simulated" in development, "failed: channel_not_connected" in production.
- A subject is processed once per automation: `dedupe_key` is unique in the database, so two
  workers (or an event + a sweep) can't run the same automation for the same subject twice.
- Each action runs in its own savepoint: one failing action can't undo or block the others.
  Runs with transient failures are retried by the worker (3 attempts, back-off).
- Only the whitelisted action types below exist; automation JSON can never run code.
"""
import logging
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, Max, Q
from django.utils import timezone

from .. import models as m
from .activity import log

OPEN_STAGES = ["new", "contacted", "qualified", "booking_requested"]
ACTION_TYPES = {"assign_staff", "create_task", "send_message", "add_tag", "move_stage", "add_to_campaign"}
MAX_RUN_ATTEMPTS = 3
logger = logging.getLogger("crm.automations")


class Transient(Exception):
    """An action failed for a reason that may go away (provider outage) — the run will be retried."""


class Subject:
    def __init__(self, lead=None, patient=None, appointment=None):
        self.appointment = appointment
        self.patient = patient or (appointment.patient if appointment else None)
        self.lead = lead or (m.Lead.objects.filter(id=self.patient.lead_id).first() if self.patient and self.patient.lead_id else None)

    @property
    def owner(self):
        return self.patient or self.lead

    def key(self):
        return (self.appointment or self.patient or self.lead).id


def conditions_match(conditions: list[dict], s: Subject) -> bool:
    def values(field: str) -> list[str]:
        lead, patient, appt = s.lead, s.patient, s.appointment
        if field == "source":
            return [(lead.source if lead else None) or (patient.source if patient else "")]
        if field == "branchId":
            return [(appt.branch_id if appt else None) or (lead.branch_id if lead else None) or (patient.branch_id if patient else "")]
        if field == "serviceId":
            return [(appt.service_id if appt else None) or (lead.service_id if lead else "")]
        if field == "priority":
            return [lead.priority if lead else ""]
        if field == "patientStatus":
            return [patient.status if patient else ""]
        if field == "tag":
            return list((lead.tags if lead else []) or []) + list((patient.tags if patient else []) or [])
        return []

    for c in conditions or []:
        has = c.get("value") in values(c.get("field", ""))
        if (c.get("op") == "is") != has:
            return False
    return True


def candidates(a: m.Automation, now=None, limit: int | None = None) -> list[Subject]:
    now = now or timezone.now()
    t = a.trigger or {}
    done = set()
    if a.pk:
        for r in m.AutomationRun.objects.filter(automation_id=a.pk).values_list("appointment_id", "patient_id", "lead_id"):
            done.add(r[0] or r[1] or r[2])
    out: list[Subject] = []
    kind = t.get("type")
    if kind == "lead_created":
        out = [Subject(lead=l) for l in m.Lead.objects.filter(created_at__gt=now - timedelta(days=1)).exclude(id__in=done)]
    elif kind == "lead_no_booking":
        out = [
            Subject(lead=l)
            for l in m.Lead.objects.filter(status="open", stage__in=OPEN_STAGES, created_at__lt=now - timedelta(hours=int(t.get("hours", 24)))).exclude(id__in=done)
        ]
    elif kind == "appointment_upcoming":
        qs = m.Appointment.objects.select_related("patient").filter(start_at__gt=now, start_at__lte=now + timedelta(hours=int(t.get("hours", 24))), status__in=["requested", "pending", "confirmed"]).exclude(id__in=done)
        out = [Subject(appointment=ap) for ap in qs]
    elif kind == "appointment_completed":
        qs = m.Appointment.objects.select_related("patient").filter(status="completed", start_at__gt=now - timedelta(days=2), start_at__lte=now).exclude(id__in=done)
        out = [Subject(appointment=ap) for ap in qs]
    elif kind == "patient_inactive":
        cutoff = now - timedelta(days=int(t.get("days", 90)))
        qs = (
            m.Patient.objects.exclude(id__in=done)
            .annotate(
                last_visit=Max("appointments__start_at", filter=Q(appointments__status="completed")),
                upcoming=Count("appointments", filter=Q(appointments__start_at__gt=now) & ~Q(appointments__status__in=["cancelled", "no_show"])),
            )
            .filter(upcoming=0)
            .filter(Q(last_visit__lt=cutoff) | Q(last_visit__isnull=True, created_at__lt=cutoff))
        )
        out = [Subject(patient=p) for p in qs]
    out = [s for s in out if conditions_match(a.conditions, s)]
    return out[:limit] if limit else out


def _receptionist_for(branch_id: str) -> m.Staff:
    team = list(m.Staff.objects.filter(branch_id=branch_id, role__in=["receptionist", "coordinator"], active=True).annotate(load=Count("leads", filter=Q(leads__status="open"))).order_by("load", "id"))
    return team[0] if team else m.Staff.objects.filter(role="manager").first()


def dedupe_key(a: m.Automation, s: Subject) -> str:
    return f"{a.id}:{s.key()}"


def execute(a: m.Automation, s: Subject, source: str, now=None) -> m.AutomationRun | None:
    """Run all actions for one subject. Returns None when this automation already ran for it."""
    now = now or timezone.now()
    key = dedupe_key(a, s)
    try:
        with transaction.atomic():
            run = m.AutomationRun.objects.create(automation=a, at=now, status="skipped", lead=s.lead, patient=s.patient, appointment=s.appointment, source=source, steps=[], dedupe_key=key)
    except IntegrityError:
        logger.info("automation %s already ran for %s — skipped", a.id, s.key())
        return None
    steps = _run_steps(a, s, now, previous=None)
    return _finish(run, steps, now)


def _finish(run: m.AutomationRun, steps: list[dict], now) -> m.AutomationRun:
    ok = sum(1 for x in steps if x["status"] in ("done", "simulated", "queued"))
    run.steps = steps
    run.status = "success" if ok == len(steps) else ("failed" if ok == 0 else "partial")
    transient = any(x.get("retryable") for x in steps)
    run.next_retry_at = now + timedelta(minutes=5 * (2 ** (run.attempts - 1))) if transient and run.attempts < MAX_RUN_ATTEMPTS else None
    run.save(update_fields=["steps", "status", "next_retry_at", "attempts"])
    logger.debug("automation run %s automation=%s status=%s attempt=%s", run.id, run.automation_id, run.status, run.attempts)
    return run


def retry_due(now=None) -> int:
    """Re-run only the failed, retryable steps of runs whose back-off has passed (idempotent actions)."""
    now = now or timezone.now()
    n = 0
    for run in m.AutomationRun.objects.select_related("automation").filter(next_retry_at__lte=now)[:100]:
        s = Subject(lead=run.lead, patient=run.patient, appointment=run.appointment)
        run.attempts += 1
        steps = _run_steps(run.automation, s, now, previous=run.steps)
        _finish(run, steps, now)
        n += 1
    return n


def _run_steps(a: m.Automation, s: Subject, now, previous: list[dict] | None) -> list[dict]:
    steps: list[dict] = []
    for i, act in enumerate(a.actions or []):
        if previous is not None and i < len(previous) and not previous[i].get("retryable"):
            steps.append(previous[i])  # keep finished (or permanently failed) steps as they were
            continue
        kind = act.get("type")
        if kind not in ACTION_TYPES:
            steps.append({"type": str(kind)[:40], "status": "skipped", "detail": {"reason": "unknown_action"}})
            continue
        try:
            with transaction.atomic():
                steps.append(_action(a, s, act, now))
        except Transient as e:
            steps.append({"type": kind, "status": "failed", "retryable": True, "detail": {"reason": str(e)}})
        except Exception as e:  # never let one action break the run; the error code is kept for the history
            logger.exception("automation %s action %s failed", a.id, kind)
            steps.append({"type": kind, "status": "failed", "detail": {"reason": "error", "error": type(e).__name__}})
    return steps


def _action(a: m.Automation, s: Subject, act: dict, now) -> dict:
    owner = s.owner
    name = owner.name_en if owner else ""
    branch_id = (s.appointment.branch_id if s.appointment else None) or (owner.branch_id if owner else m.Branch.objects.values_list("id", flat=True).first())
    kind = act.get("type")
    if kind == "assign_staff":
        target = _receptionist_for(branch_id).id if act.get("staffId") == "round_robin" else act.get("staffId")
        obj = s.lead or s.patient
        if not obj:
            return {"type": kind, "status": "skipped", "detail": {"reason": "no_subject"}}
        obj.assigned_to_id = target
        obj.save(update_fields=["assigned_to"])
        return {"type": kind, "status": "done", "detail": {"staffId": target}}
    elif kind == "create_task":
        # Don't pile up duplicates: one open task of this kind per record
        same = Q(pk__in=[])
        if s.lead:
            same |= Q(lead=s.lead)
        if s.patient:
            same |= Q(patient=s.patient)
        existing = m.Task.objects.filter(same, status="open", category=act.get("category", "follow_up")).first()
        if existing:
            return {"type": kind, "status": "skipped", "detail": {"reason": "already_has_task", "taskId": existing.id}}
        assignee = (owner.assigned_to_id if owner and owner.assigned_to_id else _receptionist_for(branch_id).id) if act.get("assignee") == "owner" else act.get("assignee")
        title = str(act.get("title", "")).replace("{name}", name)[:200]
        task = m.Task.objects.create(
            title=title, category=act.get("category", "follow_up"), patient=s.patient, lead=s.lead, assigned_to_id=assignee,
            due_at=now + timedelta(hours=float(act.get("dueInHours", 24))), priority=act.get("priority", "medium"), status="open", created_at=now,
        )
        log("task_created", actor=None, patient_id=task.patient_id, lead_id=task.lead_id, taskId=task.id, title=title, automationId=a.id)
        return {"type": kind, "status": "done", "detail": {"taskId": task.id}}
    elif kind == "send_message":
        return _send_message(a, s, act, owner)
    elif kind == "add_tag":
        obj = s.patient or s.lead
        tag = act.get("tag", "")
        if not obj:
            return {"type": kind, "status": "skipped", "detail": {"reason": "no_subject"}}
        elif tag in (obj.tags or []):
            return {"type": kind, "status": "skipped", "detail": {"reason": "already_tagged", "tag": tag}}
        else:
            obj.tags = list(obj.tags or []) + [tag]
            obj.save(update_fields=["tags"])
            return {"type": kind, "status": "done", "detail": {"tag": tag}}
    elif kind == "move_stage":
        lead = s.lead
        if not lead or lead.status != "open":
            return {"type": kind, "status": "skipped", "detail": {"reason": "no_open_lead"}}
        else:
            lead.stage, lead.stage_changed_at = act.get("stage"), now
            lead.save(update_fields=["stage", "stage_changed_at"])
            log("stage_changed", actor=None, patient_id=lead.patient_id, lead_id=lead.id, stage=lead.stage, automationId=a.id)
            return {"type": kind, "status": "done", "detail": {"stage": lead.stage}}
    elif kind == "add_to_campaign":
        from .campaigns import add_patient

        name_ = act.get("campaign", "")
        if not s.patient:
            return {"type": kind, "status": "skipped", "detail": {"reason": "no_subject", "campaign": name_}}
        elif not (camp := add_patient(name_, s.patient)):
            return {"type": kind, "status": "failed", "detail": {"reason": "no_campaign", "campaign": name_}}
        else:
            return {"type": kind, "status": "done", "detail": {"campaign": name_, "campaignId": camp.id}}
    return {"type": kind, "status": "skipped", "detail": {"reason": "unknown_action"}}


def _send_message(a: m.Automation, s: Subject, act: dict, owner) -> dict:
    """Automation messages go out as approved WhatsApp templates (business-initiated) or plain SMS/e-mail."""
    from ..api.errors import ApiError
    from . import messaging

    channel = act.get("channel", "whatsapp")
    template = act.get("template", "reminder")
    if not owner:
        return {"type": "send_message", "status": "failed", "detail": {"reason": "no_subject"}}
    if channel == "email":
        to = owner.email or ""
    else:
        n = messaging.egypt_msisdn(owner.phone or "")
        to = n if channel == "whatsapp" else (f"+{n}" if n else "")
    if not to:
        return {"type": "send_message", "status": "failed", "detail": {"reason": "no_phone" if channel != "email" else "no_email"}}
    first = ((owner.name_ar or owner.name_en) or "").split(" ")[0]
    lang = act.get("lang", "ar")
    when = timezone.localtime(s.appointment.start_at).strftime("%d/%m %H:%M") if s.appointment else ""
    params = [first] + ([when] if when else [])
    payload = {"template": {"name": act.get("templateName") or template, "lang": lang, "params": params}} if channel == "whatsapp" else {"text": TEMPLATE_TEXT.get(template, TEMPLATE_TEXT["reminder"])[lang].format(name=first, when=when)}
    try:
        ob = messaging.queue_to_contact(channel, to, source="automation", key=f"auto:{a.id}:{s.key()}:{template}", **payload)
    except ApiError as e:
        return {"type": "send_message", "status": "failed", "detail": {"reason": e.code, "channel": channel}}
    if ob is None:
        return {"type": "send_message", "status": "skipped", "detail": {"reason": "duplicate"}}
    if ob.status == "failed":
        return {"type": "send_message", "status": "failed", "detail": {"reason": ob.last_error, "channel": channel, "outboundId": ob.id}}
    status = "simulated" if ob.status == "simulated" else ("done" if ob.status == "sent" else "queued")
    return {"type": "send_message", "status": status, "detail": {"channel": channel, "template": template, "outboundId": ob.id}}


TEMPLATE_TEXT = {
    "reminder": {"en": "Hi {name}, a reminder of your appointment on {when}. Reply to change it.", "ar": "أهلاً يا {name}، بنفكرك بميعادك يوم {when}. لو محتاج تغيّره رد علينا."},
    "follow_up": {"en": "Hi {name}, we wanted to check in — can we help you book a visit?", "ar": "أهلاً يا {name}، حبينا نطمن عليك — نقدر نساعدك تحجز ميعاد؟"},
    "post_visit": {"en": "Hi {name}, how are you feeling after your visit?", "ar": "أهلاً يا {name}، طمنا عليك بعد الزيارة؟"},
    "reactivation": {"en": "Hi {name}, it's been a while — we'd be happy to see you again.", "ar": "أهلاً يا {name}، وحشتنا! يسعدنا نشوفك تاني."},
}


def fire_event(kind: str, **subject):
    """Run every enabled automation listening for this event."""
    s = Subject(**subject)
    for a in m.Automation.objects.filter(enabled=True):
        if (a.trigger or {}).get("type") == kind and conditions_match(a.conditions, s):
            try:
                with transaction.atomic():
                    execute(a, s, "event")
            except Exception:  # an automation must never break the action that triggered it
                logger.exception("event automation %s failed for %s", a.id, kind)


def run_scheduled(limit_per_automation: int = 200) -> int:
    """Periodic sweep for time-based triggers (call from cron / Celery beat)."""
    n = 0
    for a in m.Automation.objects.filter(enabled=True):
        if (a.trigger or {}).get("type") in ("lead_no_booking", "appointment_upcoming", "patient_inactive"):
            for s in candidates(a, limit=limit_per_automation):
                if execute(a, s, "schedule") is not None:
                    n += 1
    return n

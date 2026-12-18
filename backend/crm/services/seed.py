"""
Loads the demo dataset exported by `npm run export-demo` (crm/fixtures/demo.json).

Dates are moved forward to "now" the same way the frontend mock does it:
history (messages, activities, created/completed…) by the exact elapsed time,
scheduled items (appointments, due dates, follow-ups) by whole days so
slots stay on the half hour.
"""
import json
from datetime import datetime, timedelta
from pathlib import Path

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.utils import timezone

from .. import models as m
from ..text import normalize

FIXTURE = Path(__file__).resolve().parent.parent / "fixtures" / "demo.json"
SCHEDULED = {"startAt", "dueAt", "followUpAt", "scheduledAt"}
FIXED = {"birthDate"}


def _parse(v: str | None) -> datetime | None:
    return datetime.fromisoformat(v) if v else None


class _Shifter:
    def __init__(self, generated_at: datetime):
        now = timezone.now()
        self.exact = max(timedelta(0), now - generated_at)
        tz = timezone.get_current_timezone()
        days = (now.astimezone(tz).date() - generated_at.astimezone(tz).date()).days
        self.days = timedelta(days=days)

    def __call__(self, key: str, value: str | None) -> datetime | None:
        dt = _parse(value)
        if dt is None or key in FIXED:
            return dt
        return dt + (self.days if key in SCHEDULED else self.exact)


def _lt(d: dict, key: str) -> dict:
    v = d.get(key) or {}
    return {f"{key}_en": v.get("en", ""), f"{key}_ar": v.get("ar", "")}


@transaction.atomic
def seed_demo(path: Path = FIXTURE, *, with_users: bool = True) -> dict:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    shift = _Shifter(_parse(data["generatedAt"]))
    now = timezone.now()

    # Wipe CRM data (users are kept and re-linked)
    for model in (m.Campaign, m.AutomationRun, m.Automation, m.Activity, m.Message, m.Conversation, m.Document, m.Appointment, m.Task, m.Note):
        model.objects.all().delete()
    m.Lead.objects.update(patient=None)
    m.Patient.objects.all().delete()
    m.Lead.objects.all().delete()
    m.Service.objects.all().delete()
    m.Staff.objects.update(user=None)
    m.Staff.objects.all().delete()
    m.Branch.objects.all().delete()

    m.Branch.objects.bulk_create([m.Branch(id=b["id"], phone=b.get("phone", ""), **_lt(b, "name"), **_lt(b, "address")) for b in data["branches"]])
    m.Staff.objects.bulk_create(
        [
            m.Staff(id=s["id"], role=s["role"], email=s.get("email", ""), phone=s.get("phone", ""), branch_id=s["branchId"], avatar_hue=s.get("avatarHue", 200), specialty=s.get("specialty", ""), **_lt(s, "name"))
            for s in data["staff"]
        ]
    )
    m.Service.objects.bulk_create([m.Service(id=s["id"], specialty=s["specialty"], duration_min=s["durationMin"], **_lt(s, "name")) for s in data["services"]])

    leads = []
    for l in data["leads"]:
        obj = m.Lead(
            id=l["id"], phone=l["phone"], email=l.get("email") or "", gender=l["gender"], source=l["source"], service_id=l["serviceId"], branch_id=l["branchId"],
            stage=l["stage"], status=l["status"], lost_reason=l.get("lostReason") or "", priority=l["priority"], tags=l.get("tags", []), assigned_to_id=l.get("assignedTo"),
            created_at=shift("createdAt", l["createdAt"]), last_contact_at=shift("lastContactAt", l.get("lastContactAt")), follow_up_at=shift("followUpAt", l.get("followUpAt")),
            converted_at=shift("convertedAt", l.get("convertedAt")), stage_changed_at=shift("stageChangedAt", l["stageChangedAt"]), **_lt(l, "name"),
        )
        obj.search_text = " ".join(normalize(x) for x in obj.search_fields() if x)
        leads.append(obj)
    m.Lead.objects.bulk_create(leads)

    patients = []
    for p in data["patients"]:
        obj = m.Patient(
            id=p["id"], code=p["code"], phone=p["phone"], email=p.get("email") or "", gender=p["gender"], birth_date=_parse(p["birthDate"]), status=p["status"],
            tags=p.get("tags", []), source=p["source"], branch_id=p["branchId"], assigned_to_id=p.get("assignedTo"), lead_id=p.get("leadId"),
            created_at=shift("createdAt", p["createdAt"]), **_lt(p, "name"), **_lt(p, "city"),
        )
        obj.search_text = " ".join(normalize(x) for x in obj.search_fields() if x)
        patients.append(obj)
    m.Patient.objects.bulk_create(patients)
    lead_patient = [m.Lead(id=l["id"], patient_id=l["patientId"]) for l in data["leads"] if l.get("patientId")]
    m.Lead.objects.bulk_update(lead_patient, ["patient"])

    appts = []
    for a in data["appointments"]:
        start = shift("startAt", a["startAt"])
        # A visit that already happened can't sit later today
        if a["status"] in ("completed", "no_show", "arrived", "in_progress") and start > now:
            start -= timedelta(days=1)
        appts.append(m.Appointment(id=a["id"], patient_id=a["patientId"], doctor_id=a["doctorId"], service_id=a["serviceId"], branch_id=a["branchId"], start_at=start, duration_min=a["durationMin"], status=a["status"], notes=a.get("notes") or "", rating=a.get("rating")))
    m.Appointment.objects.bulk_create(appts)

    m.Conversation.objects.bulk_create(
        [
            m.Conversation(id=c["id"], channel=c["channel"], patient_id=c.get("patientId"), lead_id=c.get("leadId"), assigned_to_id=c.get("assignedTo"), state=c["state"], priority=c["priority"], unread=c["unread"],
                           last_message_at=shift("lastMessageAt", c["lastMessageAt"]), subject=c.get("subject", ""), language=c.get("language", "ar"), ai_draft=c.get("aiDraft"), ai_dismissed=c.get("aiDismissed") or 0)
            for c in data["conversations"]
        ]
    )
    m.Message.objects.bulk_create(
        [
            m.Message(id=x["id"], conversation_id=x["conversationId"], direction=x["direction"], kind=x["kind"], author=x["author"], staff_id=x.get("staffId"), body=x.get("body", ""),
                      body_translation=x.get("bodyTranslation") or "", sent_at=shift("sentAt", x["sentAt"]), status=x.get("status") or "", attachments=x.get("attachments") or [], ai_assisted=bool(x.get("aiAssisted")))
            for x in data["messages"]
        ]
    )
    m.Task.objects.bulk_create(
        [
            m.Task(id=t["id"], title=t["title"], title_ar=t.get("titleAr") or "", category=t["category"], patient_id=t.get("patientId"), lead_id=t.get("leadId"), assigned_to_id=t["assignedTo"],
                   due_at=shift("dueAt", t["dueAt"]), priority=t["priority"], status=t["status"], created_at=shift("createdAt", t["createdAt"]), completed_at=shift("completedAt", t.get("completedAt")))
            for t in data["tasks"]
        ]
    )
    m.Note.objects.bulk_create([m.Note(id=n["id"], patient_id=n.get("patientId"), lead_id=n.get("leadId"), author_id=n["authorId"], body=n["body"], created_at=shift("createdAt", n["createdAt"])) for n in data["notes"]])
    m.Activity.objects.bulk_create([m.Activity(id=a["id"], type=a["type"], patient_id=a.get("patientId"), lead_id=a.get("leadId"), actor_id=a.get("actorId"), at=shift("at", a["at"]), meta=a.get("meta") or {}) for a in data["activities"]])
    m.Document.objects.bulk_create([m.Document(id=d["id"], patient_id=d["patientId"], name=d["name"], kind=d["kind"], size_kb=d["sizeKb"], uploaded_at=shift("uploadedAt", d["uploadedAt"]), uploaded_by_id=d["uploadedBy"]) for d in data["documents"]])

    m.Automation.objects.bulk_create(
        [
            m.Automation(id=a["id"], name=a["name"], name_ar=a.get("nameAr") or "", description=a.get("description"), enabled=a["enabled"], trigger=a["trigger"],
                         conditions=a.get("conditions") or [], actions=a["actions"], created_at=shift("createdAt", a["createdAt"]), updated_at=shift("updatedAt", a["updatedAt"]), created_by_id=a.get("createdBy"))
            for a in data.get("automations", [])
        ]
    )
    m.AutomationRun.objects.bulk_create(
        [
            m.AutomationRun(id=r["id"], automation_id=r["automationId"], at=shift("at", r["at"]), status=r["status"], lead_id=r.get("leadId"), patient_id=r.get("patientId"),
                            appointment_id=r.get("appointmentId"), source=r["source"], steps=r.get("steps") or [])
            for r in data.get("automationRuns", [])
        ]
    )

    m.Campaign.objects.bulk_create(
        [
            m.Campaign(id=c["id"], name=c["name"], name_ar=c.get("nameAr") or "", channel=c["channel"], status=c["status"], audience=c["audience"],
                       extra_patient_ids=c.get("extraPatientIds") or [], message=c["message"], subject=c.get("subject"),
                       scheduled_at=shift("scheduledAt", c.get("scheduledAt")), sent_at=shift("sentAt", c.get("sentAt")),
                       recipient_ids=c.get("recipientIds") or [], created_at=shift("createdAt", c["createdAt"]), created_by_id=c.get("createdBy"))
            for c in data.get("campaigns", [])
        ]
    )

    cs = m.ClinicSettings.load()
    cs.receptionist = None
    # The demo clinic's identity lives in its data like any customer's, never in code
    demo = data.get("clinic") or {}
    first = data["branches"][0] if data.get("branches") else {}
    cs.config = {"profile": {"name": demo.get("name") or {"en": "", "ar": ""}, "phone": first.get("phone", ""), "email": "", "website": "",
                             "address": first.get("address") or {"en": "", "ar": ""}}} if demo.get("name") else {}
    cs.save()

    users = _link_users() if with_users else 0
    return {"leads": len(leads), "patients": len(patients), "appointments": len(appts), "users": users}


def _link_users() -> int:
    """One login per staff member (username = email). Existing users keep their password."""
    User = get_user_model()
    n = 0
    for s in m.Staff.objects.all():
        if not s.email:
            continue
        user, created = User.objects.get_or_create(username=s.email.lower(), defaults={"email": s.email, "first_name": s.name_en.split(" ")[0]})
        if created:
            user.set_password(settings.DEMO_PASSWORD)
        user.is_staff = s.role in ("owner", "manager")
        user.is_superuser = s.role == "owner"
        user.save()
        s.user = user
        s.save(update_fields=["user"])
        n += 1
    return n

from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from ..services import dashboard as dash
from ..services.activity import log
from ..services.seed import FIXTURE, seed_demo
from ..text import normalize, normalize_query
from . import present
from .auth import MANAGERS, branch_scope, check_branch, require_roles, staff_of
from .errors import ApiError
from .params import body, paginate
from .views_inbox import conv_branch_q


@api_view(["GET"])
def reference(request):
    me = staff_of(request)
    branches = m.Branch.objects.all() if me.sees_all_branches else m.Branch.objects.filter(id=me.branch_id)
    return Response(
        {
            "branches": [present.branch(b) for b in branches.order_by("id")],
            "staff": [present.staff(s) for s in m.Staff.objects.order_by("id")],
            "services": [present.service(s) for s in m.Service.objects.order_by("id")],
            "currentUserId": me.id,
        }
    )


@api_view(["GET"])
def dashboard(request):
    period = request.query_params.get("period", "30d")
    if period not in ("7d", "30d", "90d", "6m"):
        period = "30d"
    return Response(dash.compute(period, branch_scope(request)))


# ---------------- tasks ----------------
def _subject_branch(patient_id, lead_id):
    if patient_id:
        return m.Patient.objects.values_list("branch_id", flat=True).get(id=patient_id)
    if lead_id:
        return m.Lead.objects.values_list("branch_id", flat=True).get(id=lead_id)
    return None


@api_view(["GET", "POST"])
def tasks(request):
    me = staff_of(request)
    if request.method == "POST":
        data = body(request, "title", "category", "assignedTo", "dueAt")
        check_branch(request, _subject_branch(data.get("patientId"), data.get("leadId")))
        t = m.Task(
            title=str(data["title"])[:200], category=data["category"], patient_id=data.get("patientId"), lead_id=data.get("leadId"),
            assigned_to_id=data["assignedTo"], due_at=parse_datetime(data["dueAt"]), priority=data.get("priority") or "medium",
            status="open", created_at=timezone.now(),
        )
        if t.due_at is None:
            raise ApiError("invalid", "dueAt must be an ISO datetime")
        t.full_clean(exclude=["id"])
        t.save()
        log("task_created", actor=me, patient_id=t.patient_id, lead_id=t.lead_id, taskId=t.id, title=t.title)
        return Response(present.task(t), status=201)
    qs = m.Task.objects.select_related("patient", "lead")
    b = branch_scope(request)
    if b:
        qs = qs.filter(Q(patient__branch_id=b) | Q(patient__isnull=True, lead__branch_id=b))
    p = request.query_params
    if p.get("patientId"):
        qs = qs.filter(patient_id=p["patientId"])
    if p.get("leadId"):
        qs = qs.filter(lead_id=p["leadId"])
    if p.get("status") in ("open", "done"):
        qs = qs.filter(status=p["status"])
    now = timezone.now()
    return Response([present.task_item(t, now) for t in qs.order_by("due_at")])


TASK_VIEWS = ["all", "mine", "today", "upcoming", "overdue", "completed"]


def _scoped_tasks(request):
    qs = m.Task.objects.select_related("patient", "lead", "assigned_to")
    b = branch_scope(request)
    if b:
        qs = qs.filter(
            Q(patient__branch_id=b)
            | Q(patient__isnull=True, lead__branch_id=b)
            | Q(patient__isnull=True, lead__isnull=True, assigned_to__branch_id=b)
        )
    return qs


def _task_view_q(view: str, me: m.Staff) -> Q:
    now = timezone.now()
    sod = timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0)
    eod = sod + timedelta(days=1)
    if view == "completed":
        return Q(status="done")
    open_q = Q(status="open")
    return {
        "mine": open_q & Q(assigned_to=me),
        "today": open_q & Q(due_at__gte=sod, due_at__lt=eod),
        "upcoming": open_q & Q(due_at__gte=eod),
        "overdue": open_q & Q(due_at__lt=now),
    }.get(view, open_q)


@api_view(["GET"])
def task_query(request):
    me = staff_of(request)
    p = request.query_params
    view = p.get("view") if p.get("view") in TASK_VIEWS else "all"
    qs = _scoped_tasks(request).filter(_task_view_q(view, me))
    if p.get("assignedTo"):
        qs = qs.filter(assigned_to_id=p["assignedTo"])
    if cats := [c for c in p.getlist("categories") if c]:
        qs = qs.filter(category__in=cats)
    if prios := [c for c in p.getlist("priorities") if c]:
        qs = qs.filter(priority__in=prios)
    if search := p.get("search"):
        nq = normalize_query(search)
        qs = qs.filter(Q(title__icontains=search.strip()) | Q(title_ar__icontains=search.strip()) | Q(patient__search_text__contains=nq) | Q(lead__search_text__contains=nq))
    qs = qs.order_by("-completed_at", "id") if view == "completed" else qs.order_by("due_at", "id")
    items, count, page, size = paginate(qs, request)
    now = timezone.now()
    return Response(present.paginated([present.task_item(t, now) for t in items], count, page, size))


@api_view(["GET"])
def task_counts(request):
    me = staff_of(request)
    qs = _scoped_tasks(request)
    return Response({v: qs.filter(_task_view_q(v, me)).count() for v in TASK_VIEWS})


def _apply_status(t: m.Task, status: str, actor: m.Staff):
    if status not in ("open", "done"):
        raise ApiError("invalid_status", "status must be open or done")
    was_done = t.status == "done"
    t.status = status
    t.completed_at = (t.completed_at if was_done else timezone.now()) if status == "done" else None
    if status == "done" and not was_done:
        log("task_completed", actor=actor, patient_id=t.patient_id, lead_id=t.lead_id, at=t.completed_at, taskId=t.id, title=t.title)


@api_view(["PATCH"])
def task_detail(request, task_id):
    """Edit any of title/category/assignedTo/dueAt/priority/patientId/leadId and/or status."""
    t = m.Task.objects.get(id=task_id)
    check_branch(request, _subject_branch(t.patient_id, t.lead_id))
    data = body(request)
    actor = staff_of(request)
    with transaction.atomic():
        if "title" in data:
            t.title = str(data["title"]).strip()[:200]
            t.title_ar = ""  # a hand-edited title replaces the generated translation
        for key, field in (("category", "category"), ("priority", "priority"), ("assignedTo", "assigned_to_id")):
            if key in data and data[key]:
                setattr(t, field, data[key])
        if data.get("dueAt"):
            due = parse_datetime(data["dueAt"])
            if due is None:
                raise ApiError("invalid", "dueAt must be an ISO datetime")
            t.due_at = due
        if "patientId" in data or "leadId" in data:
            t.patient_id = data.get("patientId", t.patient_id) or None
            t.lead_id = data.get("leadId", t.lead_id) or None
            check_branch(request, _subject_branch(t.patient_id, t.lead_id))
        if "status" in data:
            _apply_status(t, data["status"], actor)
        t.full_clean(exclude=["id"])
        t.save()
    return Response(present.task(t))


@api_view(["POST"])
def task_bulk(request):
    data = body(request, "ids")
    actor = staff_of(request)
    n = 0
    with transaction.atomic():
        for t in _scoped_tasks(request).filter(id__in=data["ids"]):
            if data.get("assignedTo"):
                t.assigned_to_id = data["assignedTo"]
            if data.get("status"):
                _apply_status(t, data["status"], actor)
            t.save()
            n += 1
    return Response({"updated": n})


# ---------------- notes ----------------
@api_view(["GET", "POST"])
def notes(request):
    if request.method == "POST":
        data = body(request, "body")
        if not data.get("patientId") and not data.get("leadId"):
            raise ApiError("invalid", "A note needs a patientId or leadId")
        check_branch(request, _subject_branch(data.get("patientId"), data.get("leadId")))
        n = m.Note.objects.create(patient_id=data.get("patientId"), lead_id=data.get("leadId"), author=staff_of(request), body=str(data["body"])[:5000], created_at=timezone.now())
        log("note_added", actor=n.author, patient_id=n.patient_id, lead_id=n.lead_id, noteId=n.id)
        return Response(present.note(n), status=201)
    p = request.query_params
    q = Q(pk__in=[])
    if p.get("patientId"):
        check_branch(request, _subject_branch(p["patientId"], None))
        q |= Q(patient_id=p["patientId"])
    if p.get("leadId"):
        check_branch(request, _subject_branch(None, p["leadId"]))
        q |= Q(lead_id=p["leadId"])
    return Response([present.note(n) for n in m.Note.objects.filter(q).order_by("-created_at")])


# ---------------- global ----------------
@api_view(["GET"])
def search(request):
    q = request.query_params.get("q", "").strip()
    if not q:
        return Response({"patients": [], "leads": [], "conversations": []})
    nq = normalize_query(q)
    b = branch_scope(request)
    pats = m.Patient.objects.filter(search_text__contains=nq, **({"branch_id": b} if b else {}))[:6]
    lds = m.Lead.objects.filter(search_text__contains=nq, patient__isnull=True, **({"branch_id": b} if b else {}))[:6]
    convs = m.Conversation.objects.select_related("patient", "lead").prefetch_related("messages")
    if b:
        convs = convs.filter(conv_branch_q(b))
    conv_items = []
    for c in convs.order_by("-last_message_at"):
        s = present.conversation_summary(c)
        hay = " ".join([s["contact"]["name"]["en"], s["contact"]["name"]["ar"], (s["lastMessage"] or {}).get("body", "")])
        if nq in normalize(hay):
            conv_items.append({"id": c.id, "name": s["contact"]["name"], "channel": c.channel, "preview": (s["lastMessage"] or {}).get("body", "")})
        if len(conv_items) == 5:
            break
    return Response(
        {
            "patients": [{"id": p.id, "name": present.lt(p, "name"), "phone": p.phone, "code": p.code} for p in pats],
            "leads": [{"id": l.id, "name": present.lt(l, "name"), "phone": l.phone, "stage": l.stage} for l in lds],
            "conversations": conv_items,
        }
    )


@api_view(["GET"])
def notifications(request):
    now = timezone.now()
    b = branch_scope(request)
    items = []
    for l in m.Lead.objects.filter(created_at__gte=now - timedelta(hours=24), **({"branch_id": b} if b else {})):
        items.append({"id": f"n_lead_{l.id}", "kind": "new_lead", "at": present.iso(l.created_at), "name": present.lt(l, "name"), "params": {"source": l.source}, "href": f"/leads?lead={l.id}"})
    convs = m.Conversation.objects.select_related("patient", "lead")
    if b:
        convs = convs.filter(conv_branch_q(b))
    for c in convs.filter(state="ai_pending"):
        items.append({"id": f"n_ai_{c.id}", "kind": "ai_draft", "at": present.iso(c.last_message_at), "name": (present.subject(c.patient, c.lead) or {}).get("name"), "params": {}, "href": f"/inbox?c={c.id}"})
    for c in convs.filter(assigned_to__isnull=True, state="waiting_staff"):
        items.append({"id": f"n_conv_{c.id}", "kind": "unassigned_conversation", "at": present.iso(c.last_message_at), "name": (present.subject(c.patient, c.lead) or {}).get("name"), "params": {"channel": c.channel}, "href": f"/inbox?c={c.id}"})
    task_q = (Q(patient__branch_id=b) | Q(patient__isnull=True, lead__branch_id=b)) if b else Q()
    for t in m.Task.objects.filter(task_q, status="open", due_at__lt=now, due_at__gte=now - timedelta(days=3)).select_related("patient", "lead"):
        href = f"/tasks?view=overdue&task={t.id}"
        items.append({"id": f"n_task_{t.id}", "kind": "overdue_task", "at": present.iso(t.due_at), "name": (present.subject(t.patient, t.lead) or {}).get("name"), "params": {"title": t.title}, "href": href})
    for a in m.Appointment.objects.filter(start_at__gt=now, start_at__lt=now + timedelta(minutes=90), **({"branch_id": b} if b else {})).exclude(status="cancelled").select_related("patient"):
        items.append({"id": f"n_appt_{a.id}", "kind": "appointment_soon", "at": present.iso(a.start_at), "name": present.lt(a.patient, "name"), "params": {"startAt": present.iso(a.start_at)}, "href": f"/patients/{a.patient_id}?tab=appointments"})
    items.sort(key=lambda x: x["at"], reverse=True)
    return Response(items[:20])


@api_view(["GET"])
def nav_counts(request):
    b = branch_scope(request)
    convs = m.Conversation.objects.exclude(state="resolved").filter(unread__gt=0)
    if b:
        convs = convs.filter(conv_branch_q(b))
    leads = m.Lead.objects.filter(status="open", stage="new", **({"branch_id": b} if b else {}))
    return Response({"inbox": convs.count(), "leads": leads.count()})


@api_view(["POST"])
@require_roles(*MANAGERS)
def demo_reset(request):
    from django.conf import settings

    from ..services.audit import audit

    # Replaces every record with the demo set: development / demo deployments only
    if not settings.ALLOW_DEMO_DATA:
        raise ApiError("forbidden", "Demo reset is disabled on this server.", 403)
    audit(request, "demo_reset")
    if not FIXTURE.exists():
        raise ApiError("no_fixture", "Run `npm run export-demo` first.", 409)
    with transaction.atomic():
        result = seed_demo(FIXTURE)
    return Response({"ok": True, **result})

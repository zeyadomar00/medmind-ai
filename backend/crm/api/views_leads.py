from datetime import timedelta

from django.db import transaction
from django.db.models import Case, F, IntegerField, Q, Value, When
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from ..services import clinic_settings
from ..services.activity import log
from ..services.automations import fire_event
from ..services.records import PIPELINE, delete_leads, set_lead_stage
from ..text import normalize_query
from . import present
from ..services.audit import audit
from .auth import FRONT_DESK, MANAGERS, branch_scope, check_branch, require_roles, staff_of, validate_assignee
from .errors import ApiError
from .params import body, paginate, qlist, qsort

LEAD_SORT = {"name": "name_en", "createdAt": "created_at", "lastContactAt": "last_contact_at", "followUpAt": "follow_up_at", "stage": "stage_idx", "source": "source"}
LEAD_FIELDS = {
    "phone": "phone", "email": "email", "gender": "gender", "source": "source", "serviceId": "service_id", "branchId": "branch_id",
    "priority": "priority", "assignedTo": "assigned_to_id", "tags": "tags", "status": "status", "lostReason": "lost_reason",
}


def scoped_leads(request):
    qs = m.Lead.objects.select_related("service")
    b = branch_scope(request)
    return qs.filter(branch_id=b) if b else qs


def get_lead(request, lead_id: str) -> m.Lead:
    lead = m.Lead.objects.select_related("service").get(id=lead_id)
    check_branch(request, lead.branch_id)
    return lead


def apply_lead_input(lead: m.Lead, data: dict):
    if "name" in data and isinstance(data["name"], dict):
        lead.name_en = (data["name"].get("en") or "").strip()
        lead.name_ar = (data["name"].get("ar") or "").strip() or lead.name_en
    for key, field in LEAD_FIELDS.items():
        if key in data:
            v = data[key]
            setattr(lead, field, ("" if v is None and field in ("email", "lost_reason") else v))
    if "followUpAt" in data:
        lead.follow_up_at = parse_datetime(data["followUpAt"]) if data["followUpAt"] else None


@api_view(["GET", "POST"])
def leads(request):
    if request.method == "POST":
        return create_lead(request)
    qs = scoped_leads(request)
    status = request.query_params.get("status")
    if status in ("open", "lost"):
        qs = qs.filter(status=status)
    if stages := qlist(request, "stages"):
        qs = qs.filter(stage__in=stages)
    if sources := qlist(request, "sources"):
        qs = qs.filter(source__in=sources)
    if service_id := request.query_params.get("serviceId"):
        qs = qs.filter(service_id=service_id)
    assigned = request.query_params.get("assignedTo")
    if assigned == "unassigned":
        qs = qs.filter(assigned_to__isnull=True)
    elif assigned:
        qs = qs.filter(assigned_to_id=assigned)
    if search := request.query_params.get("search"):
        qs = qs.filter(search_text__contains=normalize_query(search))
    field, direction = qsort(request, LEAD_SORT, ("createdAt", "desc"))
    if field == "stage_idx":
        qs = qs.annotate(stage_idx=Case(*[When(stage=s, then=Value(i)) for i, s in enumerate(PIPELINE)], output_field=IntegerField()))
    order = F(field).asc(nulls_last=True) if direction == "asc" else F(field).desc(nulls_last=True)
    qs = qs.order_by(order, "id")
    page_items, count, page, size = paginate(qs, request)
    return Response(present.paginated([present.lead(l) for l in page_items], count, page, size))


@require_roles(*FRONT_DESK)
def create_lead(request):
    data = body(request, "name", "phone", "source", "serviceId", "branchId")
    actor = staff_of(request)
    check_branch(request, data["branchId"])
    now = timezone.now()
    lead = m.Lead(stage=data.get("stage") or "new", created_at=now, stage_changed_at=now, status="open")
    apply_lead_input(lead, data)
    if lead.stage == "converted":
        lead.converted_at = now
    validate_assignee(lead.assigned_to_id, lead.branch_id)
    crm = clinic_settings.resolved()["crm"]
    if not lead.assigned_to_id and crm["autoAssign"] == "round_robin":
        owner = clinic_settings.round_robin_owner(lead.branch_id)
        if owner:
            lead.assigned_to = owner
    if not lead.follow_up_at and crm["followUpHours"] and lead.stage not in ("booked", "converted"):
        lead.follow_up_at = now + timedelta(hours=crm["followUpHours"])
    lead.full_clean(exclude=["id", "patient", "search_text"])
    lead.save()
    log("lead_created", actor=actor, lead_id=lead.id, source=lead.source, serviceId=lead.service_id)
    fire_event("lead_created", lead=lead)
    lead.refresh_from_db()
    return Response(present.lead(lead), status=201)


@api_view(["GET", "PATCH"])
def lead_detail(request, lead_id):
    lead = get_lead(request, lead_id)
    if request.method == "GET":
        return Response(present.lead(lead))
    actor = staff_of(request)
    if actor.role == "doctor":
        raise ApiError("forbidden", "Your role can't edit leads.", 403)
    data = body(request)
    if data.get("assignedTo") and data["assignedTo"] != lead.assigned_to_id:
        log("assigned", actor=actor, patient_id=lead.patient_id, lead_id=lead.id, staffId=data["assignedTo"])
    apply_lead_input(lead, data)
    if "branchId" in data:
        check_branch(request, lead.branch_id)
    if "assignedTo" in data or "branchId" in data:
        validate_assignee(lead.assigned_to_id, lead.branch_id)
    lead.full_clean(exclude=["id", "patient", "search_text"])
    lead.save()
    return Response(present.lead(m.Lead.objects.select_related("service").get(id=lead.id)))


@api_view(["POST"])
@require_roles(*FRONT_DESK)
def lead_stage(request, lead_id):
    lead = get_lead(request, lead_id)  # authorize before validating input
    data = body(request, "stage")
    with transaction.atomic():
        set_lead_stage(lead, data["stage"], staff_of(request), data.get("lostReason"))
    return Response(present.lead(m.Lead.objects.select_related("service").get(id=lead.id)))


@api_view(["POST"])
@require_roles(*FRONT_DESK)
def bulk_stage(request):
    data = body(request, "ids", "stage")
    actor = staff_of(request)
    n = 0
    with transaction.atomic():
        for lead in scoped_leads(request).filter(id__in=data["ids"]):
            set_lead_stage(lead, data["stage"], actor)
            n += 1
    return Response({"updated": n})


@api_view(["POST"])
@require_roles(*FRONT_DESK)
def bulk_assign(request):
    data = body(request, "ids")
    qs = scoped_leads(request).filter(id__in=data["ids"])
    for b in set(qs.values_list("branch_id", flat=True)):
        validate_assignee(data.get("staffId"), b)
    n = qs.update(assigned_to_id=data.get("staffId") or None)
    return Response({"updated": n})


@api_view(["POST"])
@require_roles(*MANAGERS)
def bulk_delete(request):
    data = body(request, "ids")
    ids = list(scoped_leads(request).filter(id__in=data["ids"]).values_list("id", flat=True))
    with transaction.atomic():
        n = delete_leads(ids)
        audit(request, "leads_deleted", object_type="lead", ids=ids, count=n)
    return Response({"deleted": n})


@api_view(["GET"])
def lead_full(request, lead_id):
    """Everything the lead drawer needs in one call."""
    lead = get_lead(request, lead_id)
    now = timezone.now()
    related = Q(lead_id=lead.id) | (Q(patient_id=lead.patient_id) if lead.patient_id else Q(pk__in=[]))
    convs = m.Conversation.objects.filter(related).select_related("patient", "lead").prefetch_related("messages").order_by("-last_message_at")
    conversations = []
    for c in convs:
        msgs = sorted(c.messages.all(), key=lambda x: x.sent_at)
        conversations.append({**present.conversation_summary(c, msgs), "messages": [present.message(x) for x in msgs]})
    tasks = sorted(
        m.Task.objects.filter(related).select_related("patient", "lead"),
        key=lambda t: (t.status != "open", t.due_at),
    )
    return Response(
        {
            "lead": present.lead(lead),
            "conversations": conversations,
            "notes": [present.note(n) for n in m.Note.objects.filter(related).order_by("-created_at")],
            "tasks": [present.task_item(t, now) for t in tasks],
            "activities": [present.activity_item(a) for a in m.Activity.objects.filter(related).select_related("patient", "lead", "actor").order_by("-at")[:60]],
        }
    )

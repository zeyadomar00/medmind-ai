from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from ..services import campaigns as svc
from . import present
from ..services.audit import audit
from .auth import FRONT_DESK, MANAGERS, branch_scope, require_roles, staff_of
from .errors import ApiError
from .params import body, paginate

CHANNELS = {"whatsapp", "sms", "email"}
ORDER = {"booked": 0, "replied": 1, "read": 2, "delivered": 3, "failed": 4}


def present_campaign(c: m.Campaign, now=None) -> dict:
    now = now or timezone.now()
    sent_at = svc.effective_sent_at(c, now)
    out = {
        "id": c.id,
        "name": c.name,
        "channel": c.channel,
        "status": svc.effective_status(c, now),
        "audience": {**svc.empty_audience(), **(c.audience or {})},
        "extraPatientIds": c.extra_patient_ids or [],
        "message": c.message or {"en": "", "ar": ""},
        "scheduledAt": present.iso(c.scheduled_at),
        "sentAt": present.iso(sent_at),
        "createdAt": present.iso(c.created_at),
        "createdBy": c.created_by_id,
        "audienceSize": len(c.recipient_ids) if c.recipient_ids else len(svc.resolve_audience(c.audience, c.channel, c.extra_patient_ids, now)[0]),
        "results": svc.results(c, now),
    }
    if c.name_ar:
        out["nameAr"] = c.name_ar
    if c.subject:
        out["subject"] = c.subject
    return out


def _front_desk(request) -> m.Staff:
    """Campaigns contain patient names/phones: doctors have no access (SEC-03)."""
    me = staff_of(request)
    if me.role not in FRONT_DESK:
        raise ApiError("forbidden", "Your role can't access campaigns.", 403)
    return me


def _own_branch(request) -> str | None:
    """None for owners/managers; otherwise the only branch this user may target or see."""
    me = staff_of(request)
    return None if me.sees_all_branches else me.branch_id


def _visible(c: m.Campaign, branch: str | None) -> bool:
    return branch is None or (c.audience or {}).get("branchId") in (branch, "all", None, "")


def _apply(c: m.Campaign, data: dict, branch: str | None = None):
    if "name" in data:
        if not str(data["name"]).strip():
            raise ApiError("invalid", "name is required")
        c.name, c.name_ar = str(data["name"]).strip()[:160], ""
    if "channel" in data:
        if data["channel"] not in CHANNELS:
            raise ApiError("invalid_channel", "Unknown channel")
        c.channel = data["channel"]
    if "audience" in data:
        c.audience = {**svc.empty_audience(), **(data["audience"] or {})}
    if branch is not None:
        # Front desk can only target patients of their own branch
        c.audience = {**svc.empty_audience(), **(c.audience or {}), "branchId": branch}
        c.extra_patient_ids = list(m.Patient.objects.filter(id__in=c.extra_patient_ids or [], branch_id=branch).values_list("id", flat=True))
    if "message" in data:
        c.message = data["message"] or {"en": "", "ar": ""}
    if "subject" in data:
        c.subject = data["subject"]
    if "scheduledAt" in data:
        c.scheduled_at = parse_datetime(data["scheduledAt"]) if data["scheduledAt"] else None
    if "status" in data:
        c.status = "scheduled" if data["status"] == "scheduled" and c.scheduled_at else "draft"
    if c.status == "scheduled" and not c.scheduled_at:
        c.status = "draft"


@api_view(["GET", "POST"])
def campaigns(request):
    if request.method == "POST":
        return create(request)
    _front_desk(request)
    branch, now = _own_branch(request), timezone.now()
    return Response([present_campaign(c, now) for c in m.Campaign.objects.order_by("-created_at") if _visible(c, branch)])


@require_roles(*FRONT_DESK)
def create(request):
    data = body(request, "name", "channel")
    c = m.Campaign(audience=svc.empty_audience(), message={"en": "", "ar": ""}, created_at=timezone.now(), created_by=staff_of(request))
    _apply(c, data, _own_branch(request))
    c.save()
    return Response(present_campaign(c), status=201)


@api_view(["GET", "PATCH", "DELETE"])
def campaign(request, campaign_id):
    c = m.Campaign.objects.get(id=campaign_id)
    _front_desk(request)
    if not _visible(c, _own_branch(request)):
        raise ApiError("forbidden", "This campaign targets another branch.", 403)
    if request.method == "GET":
        return Response(present_campaign(c))
    role = staff_of(request).role
    if request.method == "DELETE":
        if role not in MANAGERS:
            raise ApiError("forbidden", "Only owners and managers can delete campaigns.", 403)
        c.delete()
        return Response({"deleted": 1})
    if role not in FRONT_DESK:
        raise ApiError("forbidden", "Your role can't edit campaigns.", 403)
    if svc.effective_status(c) == "completed":
        raise ApiError("already_sent", "This campaign has already been sent.", 409)
    _apply(c, body(request), _own_branch(request))
    c.save()
    return Response(present_campaign(c))


@api_view(["POST"])
def audience_preview(request):
    _front_desk(request)
    data = body(request, "channel")
    audience, branch = dict(data.get("audience") or {}), _own_branch(request)
    if branch is not None:
        audience["branchId"] = branch
    ids, excluded = svc.resolve_audience(audience, data["channel"], data.get("extraPatientIds") or [])
    if branch is not None:
        ids = list(m.Patient.objects.filter(id__in=ids, branch_id=branch).values_list("id", flat=True))
    sample = {p.id: p for p in m.Patient.objects.filter(id__in=ids[:6])}
    return Response({"count": len(ids), "excluded": excluded, "sample": [{"id": pid, "name": present.lt(sample[pid], "name")} for pid in ids[:6] if pid in sample]})


@api_view(["POST"])
@require_roles(*MANAGERS)
def send(request, campaign_id):
    """Simulated send: snapshot the audience and mark the campaign sent (no messages leave the system)."""
    with transaction.atomic():
        c = m.Campaign.objects.select_for_update().get(id=campaign_id)
        if svc.effective_status(c) == "completed":
            raise ApiError("already_sent", "This campaign has already been sent.", 409)
        ids, _ = svc.resolve_audience(c.audience, c.channel, c.extra_patient_ids)
        if not ids:
            raise ApiError("empty_audience", "Nobody matches this audience.")
        now = timezone.now()
        c.recipient_ids, c.status, c.sent_at = ids, "completed", now
        c.scheduled_at = c.scheduled_at if c.scheduled_at and c.scheduled_at < now else now
        c.save()
        audit(request, "campaign_sent", c, recipients=len(ids))
    return Response(present_campaign(c))


@api_view(["GET"])
def recipients(request, campaign_id):
    c = m.Campaign.objects.get(id=campaign_id)
    _front_desk(request)
    branch = _own_branch(request)
    if not _visible(c, branch):
        raise ApiError("forbidden", "This campaign targets another branch.", 403)
    sent_at = svc.effective_sent_at(c)
    if not sent_at:
        return Response(present.paginated([], 0, 1, 20))
    ids = svc.recipients_of(c)
    booked = svc.booked_after(set(ids), sent_at, (c.audience or {}).get("specialties")) if svc.credits_bookings(c) else {}
    want = request.query_params.get("status")
    rows = []
    patients = m.Patient.objects.filter(id__in=ids)
    if branch is not None:
        patients = patients.filter(branch_id=branch)  # never list another branch's patients
    for p in patients:
        st = svc.recipient_status(c.id, c.channel, p.id, p.id in booked)
        if want and st != want:
            continue
        rows.append({"patientId": p.id, "name": present.lt(p, "name"), "phone": p.phone, "status": st, "bookedAt": present.iso(booked.get(p.id))})
    rows.sort(key=lambda r: (ORDER[r["status"]], r["name"]["en"]))
    items, count, page, size = paginate(rows, request, default_size=20)
    return Response(present.paginated(items, count, page, size))

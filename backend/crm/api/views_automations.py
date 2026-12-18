from datetime import timedelta

from django.db import transaction
from django.db.models import Count, Max, Q
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from ..services import automations as engine
from . import present
from .auth import MANAGERS, branch_scope, require_roles, staff_of
from .errors import ApiError
from .params import body, paginate

TRIGGERS = {"lead_created", "lead_no_booking", "appointment_upcoming", "appointment_completed", "patient_inactive"}
ACTIONS = {"assign_staff", "create_task", "send_message", "add_tag", "move_stage", "add_to_campaign"}
FIELDS = {"source", "branchId", "serviceId", "priority", "patientStatus", "tag"}


def _validate(data: dict, partial=False):
    if not partial or "name" in data:
        if not str(data.get("name", "")).strip():
            raise ApiError("invalid", "name is required")
    if not partial or "trigger" in data:
        if (data.get("trigger") or {}).get("type") not in TRIGGERS:
            raise ApiError("invalid_trigger", "Unknown trigger")
    if "conditions" in data:
        for c in data["conditions"] or []:
            if c.get("field") not in FIELDS or c.get("op") not in ("is", "is_not") or not c.get("value"):
                raise ApiError("invalid_condition", "Invalid condition")
    if not partial or "actions" in data:
        acts = data.get("actions") or []
        if not acts:
            raise ApiError("no_actions", "Add at least one action")
        if any(x.get("type") not in ACTIONS for x in acts):
            raise ApiError("invalid_action", "Unknown action")


def _stats_map():
    since = timezone.now() - timedelta(days=30)
    rows = m.AutomationRun.objects.values("automation_id").annotate(
        runs30d=Count("id", filter=Q(at__gte=since)),
        success30d=Count("id", filter=Q(at__gte=since, status="success")),
        last=Max("at"),
    )
    return {r["automation_id"]: {"runs30d": r["runs30d"], "success30d": r["success30d"], "lastRunAt": present.iso(r["last"])} for r in rows}


EMPTY_STATS = {"runs30d": 0, "success30d": 0, "lastRunAt": None}


@api_view(["GET", "POST"])
def automations(request):
    if request.method == "POST":
        return create(request)
    stats = _stats_map()
    return Response([present.automation(a, stats.get(a.id, EMPTY_STATS)) for a in m.Automation.objects.order_by("created_at", "id")])


@require_roles(*MANAGERS)
def create(request):
    data = body(request)
    _validate(data)
    now = timezone.now()
    a = m.Automation.objects.create(
        name=str(data["name"]).strip()[:160], description=data.get("description"), enabled=bool(data.get("enabled", True)),
        trigger=data["trigger"], conditions=data.get("conditions") or [], actions=data["actions"], created_at=now, updated_at=now, created_by=staff_of(request),
    )
    return Response(present.automation(a), status=201)


@api_view(["GET", "PATCH", "DELETE"])
def automation(request, automation_id):
    a = m.Automation.objects.get(id=automation_id)
    if request.method == "GET":
        return Response(present.automation(a, _stats_map().get(a.id, EMPTY_STATS)))
    if staff_of(request).role not in MANAGERS:
        raise ApiError("forbidden", "Only owners and managers can change automations.", 403)
    if request.method == "DELETE":
        a.delete()
        return Response({"deleted": 1})
    data = body(request)
    _validate(data, partial=True)
    if "name" in data:
        a.name, a.name_ar = str(data["name"]).strip()[:160], ""  # edited name replaces the built-in translation
    for key in ("description", "enabled", "trigger", "conditions", "actions"):
        if key in data:
            setattr(a, key, data[key])
    a.updated_at = timezone.now()
    a.save()
    return Response(present.automation(a))


@api_view(["POST"])
def preview(request):
    data = body(request)
    probe = m.Automation(id=data.get("id") or None, trigger=data.get("trigger") or {}, conditions=data.get("conditions") or [], actions=[])
    if probe.trigger.get("type") not in TRIGGERS:
        raise ApiError("invalid_trigger", "Unknown trigger")
    return Response({"matched": len(engine.candidates(probe))})


@api_view(["POST"])
@require_roles(*MANAGERS)
def run_now(request, automation_id):
    a = m.Automation.objects.get(id=automation_id)
    with transaction.atomic():
        subjects = engine.candidates(a, limit=50)  # safety cap per click
        runs = [r for r in (engine.execute(a, s, "manual") for s in subjects) if r is not None]  # None = already ran (dedupe)
    runs = m.AutomationRun.objects.filter(id__in=[r.id for r in runs]).select_related("automation", "patient", "lead")
    return Response({"matched": len(subjects), "executed": len(runs), "runs": [present.automation_run(r) for r in runs]})


@api_view(["GET"])
def runs(request):
    qs = m.AutomationRun.objects.select_related("automation", "patient", "lead")
    if b := branch_scope(request):
        # Run rows name patients/leads: only show subjects of the user's branch (SEC-04)
        qs = qs.filter(Q(patient__branch_id=b) | Q(patient__isnull=True, lead__branch_id=b))
    if aid := request.query_params.get("automationId"):
        qs = qs.filter(automation_id=aid)
    if st := request.query_params.get("status"):
        qs = qs.filter(status=st)
    items, count, page, size = paginate(qs.order_by("-at", "id"), request, default_size=20)
    return Response(present.paginated([present.automation_run(r) for r in items], count, page, size))

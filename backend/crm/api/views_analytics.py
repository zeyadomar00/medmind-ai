"""
Analytics center. The server returns raw, branch-scoped rows; all KPIs are
computed once, in TypeScript (src/features/analytics/compute.ts), so mock and
Django modes can never disagree.
"""
import json

from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from . import present
from .auth import MANAGERS, branch_scope, require_roles
from .errors import ApiError
from .params import body
from ..services import clinic_settings
from ..services.audit import audit
from .views_campaigns import present_campaign
from .auth import staff_of


def _settings() -> dict:
    cs = m.ClinicSettings.load()
    return {"receptionist": cs.receptionist, **{k: (cs.config or {}).get(k) for k in clinic_settings.SECTIONS}}


RECEPTIONIST_KEYS = {"enabled", "clinicName", "phone", "address", "about", "serviceIds", "hours", "doctorIds", "faqs", "tone", "languages", "capabilities", "updatedAt"}


def _clean_receptionist(data) -> dict:
    """Shape checks only — the config is clinic-entered text, stored as JSON."""
    if not isinstance(data, dict):
        raise ApiError("invalid", "receptionist must be an object")
    # Older clients may still send the retired pricing option — the AI never discusses fees
    data = {k: v for k, v in data.items() if k != "pricing"}
    unknown = set(data) - RECEPTIONIST_KEYS
    if unknown:
        raise ApiError("invalid", f"Unknown receptionist fields: {sorted(unknown)}")
    if len(json.dumps(data, ensure_ascii=False)) > 60_000:
        raise ApiError("too_large", "Receptionist setup is too large")
    if data.get("tone") not in ("friendly", "professional", "concise"):
        raise ApiError("invalid", "tone must be friendly, professional or concise")
    langs = data.get("languages") or []
    if not langs or any(x not in ("ar", "en") for x in langs):
        raise ApiError("invalid", "languages must include ar and/or en")
    if not isinstance(data.get("faqs", []), list) or len(data.get("faqs", [])) > 50:
        raise ApiError("invalid", "faqs must be a list of at most 50 items")
    return {**data, "updatedAt": present.iso(timezone.now())}


@api_view(["GET"])
@require_roles(*MANAGERS)
def dataset(request):
    b = branch_scope(request)
    now = timezone.now()

    leads = m.Lead.objects.select_related("service")
    patients = m.Patient.objects.all()
    appts = m.Appointment.objects.all()
    convs = m.Conversation.objects.all()
    tasks = m.Task.objects.all()
    if b:
        subj = Q(patient__branch_id=b) | Q(patient__isnull=True, lead__branch_id=b)
        leads, patients, appts = leads.filter(branch_id=b), patients.filter(branch_id=b), appts.filter(branch_id=b)
        convs = convs.filter(subj)
        tasks = tasks.filter(subj | Q(patient__isnull=True, lead__isnull=True, assigned_to__branch_id=b))

    conv_list = list(convs)
    msgs = m.Message.objects.filter(conversation__in=[c.id for c in conv_list]).values_list("conversation_id", "direction", "kind", "author", "staff_id", "sent_at", "ai_assisted")
    messages = []
    for conv_id, direction, kind, author, staff_id, sent_at, ai_assisted in msgs:
        row = {"conversationId": conv_id, "direction": direction, "kind": kind, "author": author, "sentAt": present.iso(sent_at)}
        if staff_id:
            row["staffId"] = staff_id
        if ai_assisted:
            row["aiAssisted"] = True
        messages.append(row)

    return Response(
        {
            "generatedAt": present.iso(now),
            "branchId": b or "all",
            "branches": [present.branch(x) for x in m.Branch.objects.all()],
            "staff": [present.staff(x) for x in m.Staff.objects.all()],
            "services": [present.service(x) for x in m.Service.objects.all()],
            "leads": [present.lead(x) for x in leads],
            "patients": [present.patient(x) for x in patients],
            "appointments": [present.appointment(x) for x in appts],
            "conversations": [present.conversation(x) for x in conv_list],
            "messages": messages,
            "tasks": [present.task(x) for x in tasks],
            "campaigns": [present_campaign(c, now) for c in m.Campaign.objects.order_by("-created_at")],
            "settings": _settings(),
        }
    )


@api_view(["GET", "PATCH"])
def clinic_settings_view(request):
    """Everyone signed in can read (working hours, booking rules); only owners/managers can change."""
    if request.method == "PATCH":
        if staff_of(request).role not in MANAGERS:
            raise ApiError("forbidden", "Only owners and managers can change settings.", 403)
        data = body(request)
        sections = {k: clinic_settings.validate(k, data[k]) for k in clinic_settings.SECTIONS if k in data}
        if sections:
            cs = m.ClinicSettings.load()
            cs.config = {**(cs.config or {}), **sections}
            cs.save()
        if "receptionist" in data:
            cs = m.ClinicSettings.load()
            cs.receptionist = None if data["receptionist"] is None else _clean_receptionist(data["receptionist"])
            cs.save()
    if request.method == "PATCH":
        audit(request, "settings_changed", object_type="settings", sections=sorted(k for k in data if k in (*clinic_settings.SECTIONS, "receptionist")))
    return Response(_settings())

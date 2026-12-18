"""Domain operations shared by several endpoints (mirror the mock API side effects)."""
import re
from datetime import timedelta

from django.db.models import Max
from django.utils import timezone

from .. import models as m
from .activity import log

PIPELINE = ["new", "contacted", "qualified", "booking_requested", "booked", "converted"]


def next_patient_code() -> str:
    best = 10240
    for code in m.Patient.objects.values_list("code", flat=True):
        match = re.search(r"(\d+)$", code or "")
        if match:
            best = max(best, int(match.group(1)))
    return f"CMC-{best + 1}"


def ensure_patient(lead: m.Lead, actor: m.Staff | None) -> m.Patient:
    """A lead that reaches "converted" always has a patient record."""
    if lead.patient_id and m.Patient.objects.filter(id=lead.patient_id).exists():
        return lead.patient
    now = timezone.now()
    p = m.Patient(
        code=next_patient_code(), name_en=lead.name_en, name_ar=lead.name_ar, phone=lead.phone, email=lead.email, gender=lead.gender,
        birth_date=now - timedelta(days=365 * 30), status="new", tags=list(lead.tags or []), source=lead.source, branch_id=lead.branch_id,
        assigned_to_id=lead.assigned_to_id, lead=lead, created_at=now,
    )
    p.save()
    lead.patient = p
    lead.save(update_fields=["patient"])
    log("patient_created", actor=actor, patient_id=p.id, lead_id=lead.id)
    return p


def set_lead_stage(lead: m.Lead, stage: str, actor: m.Staff | None, lost_reason: str | None = None) -> m.Lead:
    now = timezone.now()
    if stage == "lost":
        lead.status = "lost"
        lead.lost_reason = lost_reason or lead.lost_reason or "not_interested"
    else:
        if stage not in PIPELINE:
            from ..api.errors import ApiError

            raise ApiError("invalid_stage", f"Unknown stage {stage}")
        lead.status = "open"
        lead.stage = stage
        lead.lost_reason = ""
        if stage == "converted":
            lead.converted_at = lead.converted_at or now
        else:
            lead.converted_at = None
    lead.stage_changed_at = now
    lead.last_contact_at = now
    lead.save()
    log("stage_changed", actor=actor, patient_id=lead.patient_id, lead_id=lead.id, stage=stage)
    if stage == "converted":
        ensure_patient(lead, actor)
    return lead


def delete_leads(ids: list[str]) -> int:
    """Remove leads and the records that only belonged to them (linked patients keep theirs)."""
    orphan = dict(lead_id__in=ids, patient__isnull=True)
    m.Message.objects.filter(conversation__in=m.Conversation.objects.filter(**orphan)).delete()
    for model in (m.Conversation, m.Task, m.Note, m.Activity):
        model.objects.filter(**orphan).delete()
    m.Patient.objects.filter(lead_id__in=ids).update(lead=None)
    deleted, _ = m.Lead.objects.filter(id__in=ids).delete()
    return deleted


def delete_patients(ids: list[str]) -> int:
    """Clinical/financial records go with the patient; shared records stay with the lead if there is one."""
    m.Lead.objects.filter(patient_id__in=ids).update(patient=None)
    solo = dict(patient_id__in=ids, lead__isnull=True)
    m.Message.objects.filter(conversation__in=m.Conversation.objects.filter(**solo)).delete()
    for model in (m.Conversation, m.Task, m.Note, m.Activity):
        model.objects.filter(**solo).delete()
        model.objects.filter(patient_id__in=ids).update(patient=None)
    deleted = m.Patient.objects.filter(id__in=ids).count()
    m.Patient.objects.filter(id__in=ids).delete()  # cascades appointments and documents
    return deleted


def latest(model, field: str):
    return model.objects.aggregate(v=Max(field))["v"]

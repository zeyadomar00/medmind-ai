from django.utils import timezone

from .. import models as m


def log(type_: str, *, actor: m.Staff | None, patient_id: str | None = None, lead_id: str | None = None, at=None, **meta) -> m.Activity:
    """Append to the activity timeline (feeds dashboards, profiles and the lead drawer)."""
    return m.Activity.objects.create(type=type_, actor=actor, patient_id=patient_id, lead_id=lead_id, at=at or timezone.now(), meta=meta)

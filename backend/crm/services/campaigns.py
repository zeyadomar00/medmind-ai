"""
Campaign logic — mirrors src/lib/mock-api/campaign-core.ts (same hash → same numbers).

Nothing is sent: delivered / read / replied are simulated. "Booked" is real —
an engaged recipient booked within 7 days of the send (and hadn't just booked before it).
"""
from datetime import timedelta

from django.db.models import Max, Min, Q
from django.utils import timezone

from .. import models as m

BOOKING_WINDOW_DAYS = 7
CHANNEL_RATES = {
    "whatsapp": {"delivered": 0.97, "read": 0.82, "replied": 0.21},
    "sms": {"delivered": 0.95, "read": None, "replied": 0.04},
    "email": {"delivered": 0.96, "read": 0.45, "replied": 0.03},
}


def hash01(s: str) -> float:
    """FNV-1a 32-bit over UTF-16 code units (matches JS charCodeAt) → [0, 1)."""
    h = 0x811C9DC5
    data = s.encode("utf-16-le")
    for i in range(0, len(data), 2):
        h ^= data[i] | (data[i + 1] << 8)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h / 0x100000000


def empty_audience() -> dict:
    return {"patientStatuses": [], "sources": [], "branchId": "all", "tags": [], "specialties": [], "inactiveDays": None, "appointmentWithinDays": None}


def resolve_audience(audience: dict, channel: str, extra_ids: list[str] | None = None, now=None) -> tuple[list[str], int]:
    now = now or timezone.now()
    a = {**empty_audience(), **(audience or {})}
    qs = m.Patient.objects.all()
    if a["patientStatuses"]:
        qs = qs.filter(status__in=a["patientStatuses"])
    if a["sources"]:
        qs = qs.filter(source__in=a["sources"])
    if a["branchId"] and a["branchId"] != "all":
        qs = qs.filter(branch_id=a["branchId"])
    if a["specialties"]:
        qs = qs.filter(appointments__status="completed", appointments__service__specialty__in=a["specialties"])
    if a["inactiveDays"] is not None:
        cutoff = now - timedelta(days=int(a["inactiveDays"]))
        qs = qs.annotate(last_visit=Max("appointments__start_at", filter=Q(appointments__status="completed"))).filter(Q(last_visit__lt=cutoff) | Q(last_visit__isnull=True))
    if a["appointmentWithinDays"] is not None:
        until = now + timedelta(days=int(a["appointmentWithinDays"]))
        qs = qs.annotate(next_appt=Min("appointments__start_at", filter=Q(appointments__start_at__gt=now) & ~Q(appointments__status__in=["cancelled", "no_show"]))).filter(next_appt__isnull=False, next_appt__lte=until)
    ids = set(qs.values_list("id", flat=True).distinct())
    if a["tags"]:
        # JSON list membership checked in Python for portability (SQLite / Postgres)
        tagged = {pid for pid, tags in m.Patient.objects.filter(id__in=ids).values_list("id", "tags") if set(tags or []) & set(a["tags"])}
        ids = tagged
    ids |= set(m.Patient.objects.filter(id__in=extra_ids or []).values_list("id", flat=True))
    rows = m.Patient.objects.filter(id__in=ids).values_list("id", "phone", "email", "marketing_opt_out")
    # Unreachable on this channel, or withdrew marketing consent → excluded (counted in "excluded")
    reachable = [pid for pid, phone, email, opted_out in rows if (email if channel == "email" else phone) and not opted_out]
    # Stable order like the mock (patient creation order ≈ id order isn't guaranteed) — sort by id
    return sorted(reachable), len(ids) - len(reachable)


def effective_status(c: m.Campaign, now=None) -> str:
    now = now or timezone.now()
    return "completed" if c.status == "scheduled" and c.scheduled_at and c.scheduled_at <= now else c.status


def effective_sent_at(c: m.Campaign, now=None):
    return c.sent_at or (c.scheduled_at if effective_status(c, now) == "completed" else None)


PRIOR_BOOKING_DAYS = 14


def booked_after(patient_ids: set[str], sent_at, specialties: list[str] | None = None) -> dict[str, object]:
    """
    Booked within the window after the send. Not credited: patients who had just booked,
    or already held an upcoming appointment at send time; with a specialty-targeted
    campaign, only bookings for that specialty count.
    """
    specialties = specialties or []
    rows = list(
        m.Activity.objects.filter(type="appointment_booked", patient_id__in=patient_ids, at__lte=sent_at + timedelta(days=BOOKING_WINDOW_DAYS)).values_list("patient_id", "at", "meta")
    )
    appt_ids = {str((meta or {}).get("appointmentId", "")) for _, _, meta in rows}
    starts = dict(m.Appointment.objects.filter(id__in=appt_ids).values_list("id", "start_at"))
    specialty_of = dict(m.Service.objects.values_list("id", "specialty"))
    out: dict[str, object] = {}
    excluded: set[str] = set()
    prior_from = sent_at - timedelta(days=PRIOR_BOOKING_DAYS)
    for pid, at, meta in rows:
        meta = meta or {}
        if at <= sent_at:
            start = starts.get(str(meta.get("appointmentId", "")))
            if at > prior_from or (start is not None and start > sent_at):
                excluded.add(pid)
            continue
        if specialties and specialty_of.get(str(meta.get("serviceId", ""))) not in specialties:
            continue
        if pid not in out or at < out[pid]:
            out[pid] = at
    for pid in excluded:
        out.pop(pid, None)
    return out


def recipient_status(campaign_id: str, channel: str, patient_id: str, booked: bool) -> str:
    r = CHANNEL_RATES[channel]
    if hash01(f"{campaign_id}:{patient_id}:d") >= r["delivered"]:
        return "failed"
    if r["read"] is not None and hash01(f"{campaign_id}:{patient_id}:r") >= r["read"]:
        return "delivered"
    # Only engaged recipients (opened — or received, for SMS) can be credited with a booking
    if booked:
        return "booked"
    if hash01(f"{campaign_id}:{patient_id}:p") < r["replied"]:
        return "replied"
    return "delivered" if r["read"] is None else "read"


def recipients_of(c: m.Campaign, now=None) -> list[str]:
    return list(c.recipient_ids) if c.recipient_ids else resolve_audience(c.audience, c.channel, c.extra_patient_ids, now)[0]


def credits_bookings(c: m.Campaign) -> bool:
    """Reminder-style campaigns (audience = patients already booked) aim for attendance, not new bookings."""
    return (c.audience or {}).get("appointmentWithinDays") is None


def results(c: m.Campaign, now=None) -> dict | None:
    sent_at = effective_sent_at(c, now)
    if not sent_at:
        return None
    ids = recipients_of(c, now)
    booked = booked_after(set(ids), sent_at, (c.audience or {}).get("specialties")) if credits_bookings(c) else {}
    counts = {"failed": 0, "delivered": 0, "read": 0, "replied": 0, "booked": 0}
    for pid in ids:
        counts[recipient_status(c.id, c.channel, pid, pid in booked)] += 1
    track_read = CHANNEL_RATES[c.channel]["read"] is not None
    n = len(ids)
    return {
        "recipients": n,
        "sent": n,
        "delivered": n - counts["failed"],
        "read": counts["read"] + counts["replied"] + counts["booked"] if track_read else None,
        "replied": counts["replied"],
        "booked": counts["booked"],
        "conversionRate": counts["booked"] / n * 100 if n else 0,
    }


def add_patient(campaign_name: str, patient: m.Patient) -> m.Campaign | None:
    """Used by the automation action "Add to campaign"."""
    c = m.Campaign.objects.filter(name__iexact=campaign_name.strip(), sent_at__isnull=True).exclude(status="completed").first()
    if c and patient.id not in (c.extra_patient_ids or []):
        c.extra_patient_ids = list(c.extra_patient_ids or []) + [patient.id]
        c.save(update_fields=["extra_patient_ids"])
    return c

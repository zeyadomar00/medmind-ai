"""
Doctor availability & booking validation — the single place that decides
whether an appointment may start at a given time.

Rules, in the order they are checked (first failure wins; codes are the API's):
  1. clinic open that day and the visit fits clinic hours          → outside_hours
  2. minimum booking notice (Settings → Appointments)               → too_soon
  3. doctor works that weekday (if the doctor has a weekly schedule)
     at this branch, within his hours and outside his break        → doctor_unavailable / wrong_branch
  4. no vacation / absence overlapping the visit                    → doctor_unavailable
  5. no overlap with the doctor's other live appointments, keeping
     the clinic's buffer minutes between visits                     → conflict (409)

Concurrency: `lock_doctor()` takes a row lock on the doctor (SELECT … FOR UPDATE)
inside the caller's transaction, so two bookings for the same doctor are
serialized on PostgreSQL and the overlap check cannot race. (SQLite ignores the
lock but serializes writers; it is for development only.)
"""
from datetime import date, datetime, time, timedelta

from django.db.models import Q
from django.utils import timezone

from .. import models as m
from ..api.errors import ApiError
from . import clinic_settings

LIVE = ~Q(status__in=["cancelled", "no_show"])


def js_weekday(d: date) -> int:
    return (d.weekday() + 1) % 7  # Python Monday=0 → JS Sunday=0


def _at(d: date, t: time):
    return timezone.make_aware(datetime.combine(d, t), timezone.get_current_timezone())


def lock_doctor(doctor_id: str) -> m.Staff:
    """Row-lock the doctor for the rest of the current transaction."""
    return m.Staff.objects.select_for_update().get(id=doctor_id, role="doctor")


def doctor_day(doctor: m.Staff, d: date):
    """
    (branch_id | None, [(start, end)], [(break_start, break_end)]) for that day,
    or None when the doctor does not work. No weekly schedule at all → None branch
    and the clinic hours (backwards compatible with doctors not yet configured).
    """
    rows = list(doctor.schedules.all())
    if not rows:
        return None, [], []
    row = next((r for r in rows if r.weekday == js_weekday(d)), None)
    if row is None:
        return False
    breaks = [(_at(d, row.break_start), _at(d, row.break_end))] if row.break_start and row.break_end else []
    return row.branch_id, [(_at(d, row.start_time), _at(d, row.end_time))], breaks


def validate_slot(doctor: m.Staff, branch_id: str, start, duration_min: int, *, ignore_id: str | None = None, new_time: bool = True) -> None:
    if not doctor.active:
        raise ApiError("doctor_unavailable", "This doctor is not active.")
    end = start + timedelta(minutes=duration_min)
    local = timezone.localtime(start)
    d = local.date()

    # 1. clinic hours
    hours = clinic_settings.hours_for(local)
    if not hours["open"]:
        raise ApiError("outside_hours", "The clinic is closed that day")
    opens = _at(d, time(hour=hours["from"]))
    closes = _at(d, time()) + timedelta(hours=hours["to"])
    if start < opens or end > closes:
        raise ApiError("outside_hours", "Outside clinic hours")

    # 2. notice
    booking = clinic_settings.resolved()["booking"]
    notice = booking.get("minNoticeHours") or 0
    if new_time and notice and start < timezone.now() + timedelta(hours=notice):
        raise ApiError("too_soon", f"Bookings need at least {notice} hours notice")

    # 3. doctor's weekly schedule
    day = doctor_day(doctor, d)
    if day is False:
        raise ApiError("doctor_unavailable", "The doctor doesn't work that day.")
    sched_branch, blocks, breaks = day
    if sched_branch and sched_branch != branch_id:
        raise ApiError("wrong_branch", "The doctor works at another branch that day.")
    if blocks and not any(s <= start and end <= e for s, e in blocks):
        raise ApiError("doctor_unavailable", "Outside the doctor's working hours.")
    if any(s < end and start < e for s, e in breaks):
        raise ApiError("doctor_unavailable", "That time overlaps the doctor's break.")

    # 4. vacations / absences
    if doctor.time_off.filter(start_at__lt=end, end_at__gt=start).exists():
        raise ApiError("doctor_unavailable", "The doctor is away at that time.")

    # 5. overlaps (+ buffer between visits)
    buffer = timedelta(minutes=int(booking.get("bufferMinutes") or 0))
    window_start, window_end = start - buffer, end + buffer
    candidates = m.Appointment.objects.filter(LIVE, doctor_id=doctor.id, start_at__lt=window_end, start_at__gt=window_start - timedelta(hours=8)).exclude(id=ignore_id)
    for a in candidates.only("start_at", "duration_min"):
        if a.start_at + timedelta(minutes=a.duration_min) > window_start:
            raise ApiError("conflict", "The doctor already has an appointment at that time.", 409)


def free_slots(doctor: m.Staff, branch_id: str, d: date, duration_min: int) -> list:
    """Bookable start times for that day at the clinic's slot step (read-only helper for the UI)."""
    step = timedelta(minutes=int(clinic_settings.resolved()["booking"].get("slotMinutes") or 30))
    hours = clinic_settings.hours_for(_at(d, time(12)))
    if not hours["open"]:
        return []
    t = _at(d, time(hour=hours["from"]))
    closes = _at(d, time()) + timedelta(hours=hours["to"])
    now = timezone.now()
    out = []
    while t + timedelta(minutes=duration_min) <= closes:
        if t > now:
            try:
                validate_slot(doctor, branch_id, t, duration_min)
                out.append(t)
            except ApiError:
                pass
        t += step
    return out

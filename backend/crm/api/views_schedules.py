"""
Doctor scheduling: weekly working hours, breaks, time off, and bookable slots.

Read:  any staff member who can see the doctor's branch (front desk needs it to book).
Write: owners/managers; a doctor may add or remove his own time off.
"""
from datetime import datetime, time

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from ..services import scheduling
from ..services.audit import audit
from . import present
from .auth import MANAGERS, check_branch, staff_of
from .errors import ApiError
from .params import body


def _doctor(request, doctor_id: str) -> m.Staff:
    doc = m.Staff.objects.get(id=doctor_id, role="doctor")
    check_branch(request, doc.branch_id)
    return doc


def _hhmm(v, field: str, required=True) -> time | None:
    if v in (None, ""):
        if required:
            raise ApiError("invalid", f"{field} is required (HH:MM)")
        return None
    try:
        return datetime.strptime(str(v), "%H:%M").time()
    except ValueError:
        raise ApiError("invalid", f"{field} must be HH:MM")


def present_schedule(r: m.DoctorSchedule) -> dict:
    f = lambda t: t.strftime("%H:%M") if t else None  # noqa: E731
    return {"id": r.id, "weekday": r.weekday, "branchId": r.branch_id, "start": f(r.start_time), "end": f(r.end_time), "breakStart": f(r.break_start), "breakEnd": f(r.break_end)}


def present_time_off(t: m.DoctorTimeOff) -> dict:
    return {"id": t.id, "doctorId": t.doctor_id, "startAt": present.iso(t.start_at), "endAt": present.iso(t.end_at), "kind": t.kind, "reason": t.reason, "createdBy": t.created_by_id}


@api_view(["GET", "PUT"])
def schedule(request, doctor_id):
    """GET the weekly schedule; PUT replaces it: {"days": [{weekday, branchId, start, end, breakStart?, breakEnd?}]} ([] = clinic hours)."""
    doc = _doctor(request, doctor_id)
    if request.method == "GET":
        return Response({"doctorId": doc.id, "usesClinicHours": not doc.schedules.exists(), "days": [present_schedule(r) for r in doc.schedules.all()]})
    if staff_of(request).role not in MANAGERS:
        raise ApiError("forbidden", "Only owners and managers can change doctor schedules.", 403)
    days = body(request).get("days")
    if not isinstance(days, list) or len(days) > 7:
        raise ApiError("invalid", "days must be a list of at most 7 entries")
    rows, seen = [], set()
    for d in days:
        try:
            wd = int(d.get("weekday"))
        except (TypeError, ValueError, AttributeError):
            raise ApiError("invalid", "weekday must be 0 (Sunday) … 6 (Saturday)")
        if not 0 <= wd <= 6 or wd in seen:
            raise ApiError("invalid", "Each weekday 0–6 may appear once")
        seen.add(wd)
        branch_id = d.get("branchId") or doc.branch_id
        if not m.Branch.objects.filter(id=branch_id).exists():
            raise ApiError("invalid", "Unknown branch")
        start, end = _hhmm(d.get("start"), "start"), _hhmm(d.get("end"), "end")
        b_start, b_end = _hhmm(d.get("breakStart"), "breakStart", False), _hhmm(d.get("breakEnd"), "breakEnd", False)
        if end <= start:
            raise ApiError("invalid_hours", "end must be after start")
        if (b_start is None) != (b_end is None) or (b_start and not (start <= b_start < b_end <= end)):
            raise ApiError("invalid_hours", "A break needs a start and end inside the working hours")
        rows.append(m.DoctorSchedule(doctor=doc, branch_id=branch_id, weekday=wd, start_time=start, end_time=end, break_start=b_start, break_end=b_end))
    with transaction.atomic():
        scheduling.lock_doctor(doc.id)
        doc.schedules.all().delete()
        for r in rows:
            r.save()
    audit(request, "schedule_saved", doc, days=len(rows))
    return Response({"doctorId": doc.id, "usesClinicHours": not rows, "days": [present_schedule(r) for r in doc.schedules.all()]})


@api_view(["GET", "POST"])
def time_off(request, doctor_id):
    doc = _doctor(request, doctor_id)
    if request.method == "GET":
        qs = doc.time_off.all()
        if since := parse_datetime(request.query_params.get("from") or ""):
            qs = qs.filter(end_at__gt=since)
        return Response([present_time_off(t) for t in qs[:500]])
    me = staff_of(request)
    if me.role not in MANAGERS and me.id != doc.id:
        raise ApiError("forbidden", "Only managers or the doctor himself can add time off.", 403)
    data = body(request, "startAt", "endAt")
    start, end = parse_datetime(str(data["startAt"])), parse_datetime(str(data["endAt"]))
    if not start or not end or end <= start:
        raise ApiError("invalid", "startAt/endAt must be ISO datetimes with endAt after startAt")
    kind = data.get("kind") or "vacation"
    if kind not in dict(m.DoctorTimeOff.KINDS):
        raise ApiError("invalid", "Unknown time-off kind")
    t = m.DoctorTimeOff.objects.create(doctor=doc, start_at=start, end_at=end, kind=kind, reason=str(data.get("reason") or "")[:200], created_at=timezone.now(), created_by=me)
    # Existing bookings are not moved automatically — report them so the front desk can reschedule
    clashes = m.Appointment.objects.filter(scheduling.LIVE, doctor=doc, start_at__lt=end, start_at__gte=start).count()
    audit(request, "time_off_added", t, branch_id=doc.branch_id, doctorId=doc.id, clashes=clashes)
    return Response({**present_time_off(t), "affectedAppointments": clashes}, status=201)


@api_view(["DELETE"])
def time_off_detail(request, time_off_id):
    t = m.DoctorTimeOff.objects.select_related("doctor").get(id=time_off_id)
    check_branch(request, t.doctor.branch_id)
    me = staff_of(request)
    if me.role not in MANAGERS and me.id != t.doctor_id:
        raise ApiError("forbidden", "Only managers or the doctor himself can remove time off.", 403)
    audit(request, "time_off_deleted", t, branch_id=t.doctor.branch_id, doctorId=t.doctor_id)
    t.delete()
    return Response({"deleted": 1})


@api_view(["GET"])
def availability(request, doctor_id):
    """GET ?date=YYYY-MM-DD&branchId=&durationMin= → bookable start times."""
    doc = _doctor(request, doctor_id)
    d = parse_date(request.query_params.get("date") or "")
    if d is None:
        raise ApiError("invalid", "date=YYYY-MM-DD is required")
    try:
        duration = int(request.query_params.get("durationMin") or 30)
    except ValueError:
        raise ApiError("invalid", "durationMin must be a number")
    if not 5 <= duration <= 480:
        raise ApiError("invalid", "durationMin must be 5–480")
    branch_id = request.query_params.get("branchId") or doc.branch_id
    check_branch(request, branch_id)
    slots = scheduling.free_slots(doc, branch_id, d, duration)
    return Response({"doctorId": doc.id, "date": d.isoformat(), "durationMin": duration, "slots": [present.iso(s) for s in slots]})

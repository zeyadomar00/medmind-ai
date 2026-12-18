import os
import re
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Case, Count, ExpressionWrapper, F, FloatField, Max, Min, Q, When
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from ..services import scheduling
from ..services.audit import audit
from ..services.activity import log
from ..services.automations import fire_event
from ..services.records import delete_patients, next_patient_code
from ..text import normalize_query
from . import present
from .auth import FRONT_DESK, MANAGERS, branch_scope, check_branch, require_roles, staff_of, validate_assignee
from .errors import ApiError
from .params import body, paginate, qlist, qsort

PATIENT_SORT = {"name": "name_en", "totalVisits": "total_visits", "lastVisitAt": "last_visit_at", "attendanceRate": "attendance", "createdAt": "created_at"}
PATIENT_FIELDS = {"phone": "phone", "email": "email", "gender": "gender", "status": "status", "source": "source", "branchId": "branch_id", "assignedTo": "assigned_to_id", "tags": "tags"}


def with_patient_stats(qs, now=None):
    now = now or timezone.now()
    return qs.annotate(
        total_visits=Count("appointments", filter=Q(appointments__status="completed"), distinct=True),
        last_visit_at=Max("appointments__start_at", filter=Q(appointments__status="completed")),
        next_appointment_at=Min("appointments__start_at", filter=Q(appointments__start_at__gt=now) & ~Q(appointments__status__in=["cancelled", "no_show", "completed"])),
        no_shows=Count("appointments", filter=Q(appointments__status="no_show"), distinct=True),
    ).annotate(
        # Attended ÷ (attended + no-shows), as a percentage; NULL before the first past visit
        attendance=Case(
            When(Q(total_visits__gt=0) | Q(no_shows__gt=0), then=ExpressionWrapper(F("total_visits") * 100.0 / (F("total_visits") + F("no_shows")), output_field=FloatField())),
            default=None,
            output_field=FloatField(),
        )
    )


def scoped_patients(request):
    qs = m.Patient.objects.all()
    b = branch_scope(request)
    return qs.filter(branch_id=b) if b else qs


def get_patient(request, patient_id: str, stats=False) -> m.Patient:
    qs = with_patient_stats(m.Patient.objects.all()) if stats else m.Patient.objects.all()
    p = qs.get(id=patient_id)
    check_branch(request, p.branch_id)
    return p


def apply_patient_input(p: m.Patient, data: dict):
    if isinstance(data.get("name"), dict):
        p.name_en = (data["name"].get("en") or "").strip()
        p.name_ar = (data["name"].get("ar") or "").strip() or p.name_en
    for key, field in PATIENT_FIELDS.items():
        if key in data:
            v = data[key]
            setattr(p, field, "" if v is None and field == "email" else v)
    if data.get("birthDate"):
        p.birth_date = parse_datetime(data["birthDate"]) or p.birth_date
    if "marketingOptOut" in data:
        opted = bool(data["marketingOptOut"])
        if opted and not p.marketing_opt_out:
            p.marketing_opt_out_at = timezone.now()
        p.marketing_opt_out = opted


@api_view(["GET", "POST"])
def patients(request):
    if request.method == "POST":
        return create_patient(request)
    qs = scoped_patients(request)
    if statuses := qlist(request, "statuses"):
        qs = qs.filter(status__in=statuses)
    if sources := qlist(request, "sources"):
        qs = qs.filter(source__in=sources)
    if tags := qlist(request, "tags"):
        tag_q = Q()
        for t in tags:
            tag_q |= Q(tags__contains=t)  # JSON list contains (SQLite: substring on the JSON text)
        qs = qs.filter(tag_q)
    assigned = request.query_params.get("assignedTo")
    if assigned == "unassigned":
        qs = qs.filter(assigned_to__isnull=True)
    elif assigned:
        qs = qs.filter(assigned_to_id=assigned)
    if search := request.query_params.get("search"):
        qs = qs.filter(search_text__contains=normalize_query(search))
    qs = with_patient_stats(qs)
    field, direction = qsort(request, PATIENT_SORT, ("lastVisitAt", "desc"))
    order = F(field).asc(nulls_last=True) if direction == "asc" else F(field).desc(nulls_last=True)
    qs = qs.order_by(order, "id")
    items, count, page, size = paginate(qs, request)
    # Exact tag match (the SQL filter above is a fast pre-filter)
    results = [present.patient_list_item(p) for p in items if not tags or any(t in (p.tags or []) for t in tags)]
    return Response(present.paginated(results, count, page, size))


@require_roles(*FRONT_DESK)
def create_patient(request):
    data = body(request, "name", "phone", "gender", "birthDate", "source", "branchId")
    check_branch(request, data["branchId"])
    p = m.Patient(code=next_patient_code(), created_at=timezone.now(), city_en="Cairo", city_ar="القاهرة")
    apply_patient_input(p, data)
    validate_assignee(p.assigned_to_id, p.branch_id)
    p.full_clean(exclude=["id", "lead", "search_text"])
    p.save()
    log("patient_created", actor=staff_of(request), patient_id=p.id)
    audit(request, "patient_created", p)
    return Response(present.patient(p), status=201)


@api_view(["GET", "PATCH"])
def patient_detail(request, patient_id):
    if request.method == "GET":
        return Response(present.patient_list_item(get_patient(request, patient_id, stats=True)))
    p = get_patient(request, patient_id)
    actor = staff_of(request)
    data = body(request)
    if actor.role == "doctor" and set(data) - {"tags", "status"}:
        raise ApiError("forbidden", "Doctors can only change tags and status.", 403)
    if data.get("assignedTo") and data["assignedTo"] != p.assigned_to_id:
        log("assigned", actor=actor, patient_id=p.id, lead_id=p.lead_id, staffId=data["assignedTo"])
    apply_patient_input(p, data)
    check_branch(request, p.branch_id)
    if "assignedTo" in data:
        validate_assignee(p.assigned_to_id, p.branch_id)
    p.full_clean(exclude=["id", "lead", "search_text"])
    p.save()
    return Response(present.patient(p))


@api_view(["GET"])
def patient_tags(request):
    tags = set()
    for t in scoped_patients(request).values_list("tags", flat=True):
        tags.update(t or [])
    return Response(sorted(tags))


@api_view(["POST"])
@require_roles(*FRONT_DESK)
def patients_bulk_update(request):
    data = body(request, "ids")
    patch = {}
    if "status" in data:
        patch["status"] = data["status"]
    qs = scoped_patients(request).filter(id__in=data["ids"])
    if "assignedTo" in data:
        for b in set(qs.values_list("branch_id", flat=True)):
            validate_assignee(data["assignedTo"], b)
        patch["assigned_to_id"] = data["assignedTo"] or None
    n = qs.update(**patch) if patch else 0
    return Response({"updated": n})


@api_view(["POST"])
@require_roles(*MANAGERS)
def patients_bulk_delete(request):
    data = body(request, "ids")
    ids = list(scoped_patients(request).filter(id__in=data["ids"]).values_list("id", flat=True))
    with transaction.atomic():
        n = delete_patients(ids)
        audit(request, "patients_deleted", object_type="patient", ids=ids, count=n)
    return Response({"deleted": n})


@api_view(["GET"])
def patient_full(request, patient_id):
    """Everything the profile page needs in one call."""
    p = get_patient(request, patient_id, stats=True)
    audit(request, "patient_viewed", p)  # full medical/contact record read
    now = timezone.now()
    lead = m.Lead.objects.select_related("service").filter(id=p.lead_id).first() if p.lead_id else None
    related = Q(patient_id=p.id) | (Q(lead_id=p.lead_id) if p.lead_id else Q(pk__in=[]))
    convs = m.Conversation.objects.filter(related).select_related("patient", "lead").prefetch_related("messages").order_by("-last_message_at")
    conversations = []
    for c in convs:
        msgs = sorted(c.messages.all(), key=lambda x: x.sent_at)
        conversations.append({**present.conversation_summary(c, msgs), "messages": [present.message(x) for x in msgs]})
    tasks = sorted(m.Task.objects.filter(related).select_related("patient", "lead"), key=lambda t: (t.status != "open", t.due_at))
    return Response(
        {
            "patient": present.patient_list_item(p),
            "lead": present.lead(lead) if lead else None,
            "appointments": [present.appointment_item(a) for a in p.appointments.select_related("patient", "doctor", "service").order_by("-start_at")],
            "conversations": conversations,
            "notes": [present.note(n) for n in m.Note.objects.filter(related).order_by("-created_at")],
            "tasks": [present.task_item(t, now) for t in tasks],
            "activities": [present.activity_item(a) for a in m.Activity.objects.filter(related).select_related("patient", "lead", "actor").order_by("-at")[:80]],
            "documents": [present.document(d) for d in p.documents.order_by("-uploaded_at")],
        }
    )


@api_view(["POST"])
def add_document(request, patient_id):
    p = get_patient(request, patient_id)
    data = body(request, "name", "kind")
    name, size_kb = validate_document(data)
    doc = m.Document(patient=p, name=name, kind=data["kind"], size_kb=size_kb, uploaded_at=timezone.now(), uploaded_by=staff_of(request))
    doc.full_clean(exclude=["id"])
    doc.save()
    audit(request, "document_added", doc, branch_id=p.branch_id, patientId=p.id, kind=doc.kind)
    return Response(present.document(doc), status=201)


_UNSAFE_NAME_CHARS = re.compile(r'[\x00-\x1f<>:"|?*\\/]+')


def validate_document(data: dict) -> tuple[str, int]:
    """
    Upload metadata checks. Files themselves are not stored yet (object storage is a
    later milestone); when they are, the same rules apply plus content sniffing.
    Returns (safe file name, size in KB).
    """
    raw = str(data.get("name") or "").replace("\\", "/").strip()
    name = _UNSAFE_NAME_CHARS.sub("_", os.path.basename(raw))[:200]
    ext = os.path.splitext(name)[1].lower()
    if not name or name.startswith("."):
        raise ApiError("invalid_file", "File name is required.")
    if ext not in settings.DOCUMENT_EXTENSIONS:
        raise ApiError("invalid_file_type", "Allowed types: " + ", ".join(sorted(settings.DOCUMENT_EXTENSIONS)))
    if data.get("kind") not in dict(m.Choices.DOC_KINDS):
        raise ApiError("invalid", "Unknown document kind.")
    try:
        size_kb = int(data.get("sizeKb") or 0)
    except (TypeError, ValueError):
        raise ApiError("invalid", "sizeKb must be a number.")
    if not 1 <= size_kb <= settings.DOCUMENT_MAX_KB:
        raise ApiError("file_too_large", f"Files must be between 1 KB and {settings.DOCUMENT_MAX_KB} KB.")
    return name, size_kb


@api_view(["DELETE"])
@require_roles(*MANAGERS, "doctor", "receptionist")
def delete_document(request, doc_id):
    doc = m.Document.objects.select_related("patient").get(id=doc_id)
    check_branch(request, doc.patient.branch_id)
    audit(request, "document_deleted", doc, branch_id=doc.patient.branch_id, patientId=doc.patient_id, name=doc.name)
    doc.delete()
    return Response({"deleted": 1})


# ---------------- appointments ----------------
OPEN_FOR_CONFLICT = ~Q(status__in=["cancelled", "no_show"])
# Working hours and booking notice come from Settings (services/clinic_settings.py)


def scoped_appointments(request):
    qs = m.Appointment.objects.select_related("patient", "doctor", "service")
    b = branch_scope(request)
    return qs.filter(branch_id=b) if b else qs


def check_slot(doctor: m.Staff, branch_id: str, start, duration_min: int, ignore_id: str | None = None, new_time: bool = True):
    """
    Validates a booking and locks the doctor row for the rest of the transaction,
    so concurrent bookings for the same doctor are serialized (see services/scheduling.py).
    Doctors without a weekly schedule may only be booked at their own branch.
    """
    doctor = scheduling.lock_doctor(doctor.id)
    if not doctor.schedules.exists() and doctor.branch_id != branch_id:
        raise ApiError("wrong_branch", "This doctor works at another branch.")
    scheduling.validate_slot(doctor, branch_id, start, duration_min, ignore_id=ignore_id, new_time=new_time)


@api_view(["GET", "POST"])
def appointments(request):
    if request.method == "POST":
        return create_appointment(request)
    start = parse_datetime(request.query_params.get("from") or "")
    end = parse_datetime(request.query_params.get("to") or "")
    if not start or not end or end <= start or end - start > timedelta(days=62):
        raise ApiError("invalid_range", "from/to are required ISO datetimes, at most 62 days apart")
    qs = scoped_appointments(request).filter(start_at__gte=start, start_at__lt=end)
    if ids := qlist(request, "doctorIds"):
        qs = qs.filter(doctor_id__in=ids)
    if ids := qlist(request, "serviceIds"):
        qs = qs.filter(service_id__in=ids)
    if statuses := qlist(request, "statuses"):
        qs = qs.filter(status__in=statuses)
    if search := request.query_params.get("search"):
        qs = qs.filter(patient__search_text__contains=normalize_query(search))
    return Response([present.appointment_item(a) for a in qs.order_by("start_at", "id")])


@require_roles(*FRONT_DESK)
def create_appointment(request):
    data = body(request, "patientId", "doctorId", "serviceId", "branchId", "startAt")
    p = get_patient(request, data["patientId"])
    check_branch(request, data["branchId"])
    service = m.Service.objects.get(id=data["serviceId"])
    doctor = m.Staff.objects.get(id=data["doctorId"], role="doctor")
    start = parse_datetime(data["startAt"])
    if start is None:
        raise ApiError("invalid", "startAt must be an ISO datetime")
    if start < timezone.now():
        raise ApiError("past", "Pick a time in the future")
    duration = int(data.get("durationMin") or service.duration_min)
    status = data.get("status") if data.get("status") in ("requested", "pending", "confirmed") else "pending"
    with transaction.atomic():
        check_slot(doctor, data["branchId"], start, duration)
        appt = m.Appointment.objects.create(
            patient=p, doctor=doctor, service=service, branch_id=data["branchId"], start_at=start, duration_min=duration,
            status=status, notes=data.get("notes") or "",
        )
        log("appointment_booked", actor=staff_of(request), patient_id=p.id, serviceId=service.id, appointmentId=appt.id)
        audit(request, "appointment_created", appt, patientId=p.id, doctorId=doctor.id, startAt=start.isoformat())
        if p.lead_id:
            m.Lead.objects.filter(id=p.lead_id, status="open", stage__in=["new", "contacted", "qualified", "booking_requested"]).update(stage="booked", stage_changed_at=timezone.now())
    return Response(present.appointment(appt), status=201)


@api_view(["PATCH"])
def appointment_detail(request, appt_id):
    """Status change ({status}), post-visit rating ({rating}: 1–5 or null) and/or edit / reschedule ({startAt, doctorId, serviceId, durationMin, branchId, notes})."""
    data = body(request)
    a = m.Appointment.objects.select_related("patient").get(id=appt_id)
    check_branch(request, a.branch_id)
    if actor_is_doctor_of_other(request, a):
        raise ApiError("forbidden", "Doctors can only update their own appointments.", 403)
    actor = staff_of(request)
    edit_keys = {"startAt", "doctorId", "serviceId", "durationMin", "branchId", "notes"}
    with transaction.atomic():
        if edit_keys & set(data):
            if actor.role not in FRONT_DESK:
                raise ApiError("forbidden", "Your role can't reschedule appointments.", 403)
            if "serviceId" in data and data["serviceId"] != a.service_id:
                svc = m.Service.objects.get(id=data["serviceId"])
                a.service = svc
                if not data.get("durationMin"):
                    a.duration_min = svc.duration_min
            if data.get("doctorId"):
                a.doctor = m.Staff.objects.get(id=data["doctorId"], role="doctor")
            if data.get("branchId"):
                check_branch(request, data["branchId"])
                a.branch_id = data["branchId"]
            if data.get("durationMin"):
                a.duration_min = int(data["durationMin"])
            old_start = a.start_at
            if data.get("startAt"):
                start = parse_datetime(data["startAt"])
                if start is None:
                    raise ApiError("invalid", "startAt must be an ISO datetime")
                a.start_at = start
            if "notes" in data:
                a.notes = data["notes"] or ""
            if a.status not in ("cancelled", "no_show", "completed"):
                check_slot(a.doctor, a.branch_id, a.start_at, a.duration_min, a.id, new_time=bool(data.get("startAt")) and a.start_at != old_start)
            a.save()
            if a.start_at != old_start:
                audit(request, "appointment_rescheduled", a, patientId=a.patient_id, startAt=a.start_at.isoformat(), previous=old_start.isoformat())
        if "status" in data:
            set_status(a, data["status"], actor)
        if "rating" in data:
            set_rating(a, data["rating"], actor)
    return Response(present.appointment(a))


def actor_is_doctor_of_other(request, a: m.Appointment) -> bool:
    """Object-level rule: a doctor may change status/rating only on his own appointments."""
    me = staff_of(request)
    return me.role == "doctor" and a.doctor_id != me.id


def set_status(a: m.Appointment, status: str, actor: m.Staff):
    if status not in dict(m.Choices.APPT_STATUSES):
        raise ApiError("invalid_status", f"Unknown status {status}")
    now = timezone.now()
    a.status = status
    if status != "completed":
        a.rating = None  # feedback only belongs to completed visits
    a.save(update_fields=["status", "rating"])
    if status == "completed":
        log("appointment_completed", actor=actor, patient_id=a.patient_id, serviceId=a.service_id)
        p = a.patient
        if p.status == "new":
            p.status = "active"
            p.save(update_fields=["status"])
        if p.lead_id:
            m.Lead.objects.filter(id=p.lead_id).exclude(stage="converted").update(stage="converted", status="open", converted_at=now, stage_changed_at=now)
        if not m.AutomationRun.objects.filter(appointment=a).exists():
            fire_event("appointment_completed", appointment=a)
    elif status == "cancelled":
        log("appointment_cancelled", actor=actor, patient_id=a.patient_id, serviceId=a.service_id)
        audit(None, "appointment_cancelled", a, actor=actor, patientId=a.patient_id)


def set_rating(a: m.Appointment, rating, actor: m.Staff):
    """Records the patient's post-visit feedback (1–5 stars); null clears it."""
    if a.status != "completed":
        raise ApiError("not_completed", "Only completed visits can be rated")
    if rating is not None and (isinstance(rating, bool) or not isinstance(rating, int) or not 1 <= rating <= 5):
        raise ApiError("invalid", "rating must be a whole number from 1 to 5, or null")
    a.rating = rating
    a.save(update_fields=["rating"])
    if rating is not None:
        log("feedback_received", actor=actor, patient_id=a.patient_id, appointmentId=a.id, rating=rating, doctorId=a.doctor_id, serviceId=a.service_id)

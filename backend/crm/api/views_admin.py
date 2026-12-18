"""
Team & clinic setup: staff, branches, services.

Reads are open to every signed-in staff member (the reference data already
exposes them); changes are owners/managers only. Nothing is hard-deleted —
staff are deactivated, so their leads, tasks and history stay intact.
"""
import random

from django.contrib.auth import get_user_model
from django.core.validators import validate_email
from django.core.exceptions import ValidationError
from django.db import transaction
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from . import present
from .auth import MANAGERS, staff_of
from .errors import ApiError
from .params import body, paginate
from ..services.audit import audit

ROLES = {r for r, _ in m.Choices.ROLES}
SPECIALTIES = {s for s, _ in m.Choices.SPECIALTIES}


def _managers_only(request):
    me = staff_of(request)
    if me.role not in MANAGERS:
        raise ApiError("forbidden", "Only owners and managers can change the team and clinic setup.", 403)
    return me


def _lt(data: dict, key: str, obj, required=False):
    if key not in data:
        return
    v = data[key] or {}
    en, ar = str(v.get("en", "")).strip()[:120], str(v.get("ar", "")).strip()[:120]
    if required and not (en or ar):
        raise ApiError("invalid", f"{key} is required")
    setattr(obj, f"{key}_en", en or ar)
    setattr(obj, f"{key}_ar", ar or en)


# ---------------- staff ----------------
def _apply_staff(s: m.Staff, data: dict, me: m.Staff):
    _lt(data, "name", s, required=True)
    if "role" in data:
        if data["role"] not in ROLES:
            raise ApiError("invalid_role", "Unknown role")
        if data["role"] == "owner" and me.role != "owner":
            raise ApiError("forbidden", "Only the owner can grant the owner role.", 403)
        s.role = data["role"]
    if "email" in data:
        email = str(data["email"] or "").strip().lower()
        if email:
            try:
                validate_email(email)
            except ValidationError:
                raise ApiError("invalid_email", "Enter a valid email")
            if m.Staff.objects.filter(email__iexact=email).exclude(id=s.id).exists():
                raise ApiError("duplicate_email", "Another team member uses this email", 409)
        s.email = email
    if "phone" in data:
        s.phone = str(data["phone"] or "")[:32]
    if "branchId" in data:
        if not m.Branch.objects.filter(id=data["branchId"]).exists():
            raise ApiError("invalid", "Unknown branch")
        s.branch_id = data["branchId"]
    if "specialty" in data:
        sp = data["specialty"] or ""
        if sp and sp not in SPECIALTIES:
            raise ApiError("invalid", "Unknown specialty")
        s.specialty = sp
    if s.role != "doctor":
        s.specialty = ""
    if "active" in data:
        if not data["active"] and s.id == me.id:
            raise ApiError("forbidden", "You can't deactivate your own account.", 403)
        if not data["active"] and s.role == "owner":
            raise ApiError("forbidden", "The owner account can't be deactivated.", 403)
        s.active = bool(data["active"])


def _sync_user(s: m.Staff):
    """One login per staff member (username = email). New logins get no password — set one in Django admin."""
    User = get_user_model()
    if s.user_id:
        u = s.user
        u.is_active = s.active
        if s.email and u.username != s.email:
            u.username = u.email = s.email
        u.is_staff = s.role in MANAGERS
        u.save()
    elif s.email:
        u, created = User.objects.get_or_create(username=s.email, defaults={"email": s.email, "first_name": s.name_en.split(" ")[0]})
        if created:
            u.set_unusable_password()
        u.is_active = s.active
        u.is_staff = s.role in MANAGERS
        u.save()
        s.user = u
        s.save(update_fields=["user"])


@api_view(["GET", "POST"])
def staff_list(request):
    if request.method == "GET":
        return Response([present.staff(s) for s in m.Staff.objects.order_by("id")])
    me = _managers_only(request)
    data = body(request, "name", "role", "branchId")
    s = m.Staff(avatar_hue=random.randint(0, 359))
    with transaction.atomic():
        _apply_staff(s, {**data, "active": True}, me)
        s.save()
        _sync_user(s)
        audit(request, "staff_created", s, role=s.role)
    return Response(present.staff(s), status=201)


@api_view(["GET", "PATCH"])
def staff_detail(request, staff_id):
    s = m.Staff.objects.get(id=staff_id)
    if request.method == "GET":
        return Response(present.staff(s))
    me = _managers_only(request)
    if s.role == "owner" and me.role != "owner":
        raise ApiError("forbidden", "Only the owner can edit the owner account.", 403)
    data = body(request)
    was_active, old_role, old_branch = s.active, s.role, s.branch_id
    with transaction.atomic():
        _apply_staff(s, data, me)
        s.save()
        _sync_user(s)
        if was_active != s.active:
            audit(request, "staff_deactivated" if not s.active else "staff_reactivated", s)
        else:
            audit(request, "staff_updated", s, fields=sorted(data), role=[old_role, s.role] if old_role != s.role else None, branch=[old_branch, s.branch_id] if old_branch != s.branch_id else None)
    return Response(present.staff(s))


@api_view(["POST"])
def staff_invite(request, staff_id):
    """E-mails a one-time 'set your password' link to an active team member (owners/managers)."""
    from .views_auth import send_password_email

    _managers_only(request)
    s = m.Staff.objects.select_related("user").get(id=staff_id)
    if not s.active or not s.user or not s.email:
        raise ApiError("invalid", "The team member needs an e-mail and an active account.")
    send_password_email(s.user, invite=True)
    audit(request, "staff_invited", s)
    return Response({"ok": True})


@api_view(["GET"])
def audit_log(request):
    """Owners/managers: paged audit trail. Filters: action, actorEmail, objectType, objectId."""
    _managers_only(request)
    qs = m.AuditLog.objects.select_related("actor")
    q = request.query_params
    if q.get("action"):
        qs = qs.filter(action=q["action"])
    if q.get("actorEmail"):
        qs = qs.filter(actor_email__iexact=q["actorEmail"])
    if q.get("objectType"):
        qs = qs.filter(object_type=q["objectType"])
    if q.get("objectId"):
        qs = qs.filter(object_id=q["objectId"])
    items, count, page, size = paginate(qs.order_by("-at"), request, default_size=50)
    rows = [
        {"id": a.id, "at": present.iso(a.at), "action": a.action, "actorId": a.actor_id, "actorEmail": a.actor_email, "objectType": a.object_type,
         "objectId": a.object_id, "branchId": a.branch_id, "ip": a.ip, "meta": a.meta}
        for a in items
    ]
    return Response(present.paginated(rows, count, page, size))


# ---------------- branches ----------------
def _apply_branch(b: m.Branch, data: dict):
    _lt(data, "name", b, required=True)
    if "address" in data:
        v = data["address"] or {}
        b.address_en, b.address_ar = str(v.get("en", ""))[:255], str(v.get("ar", ""))[:255]
    if "phone" in data:
        b.phone = str(data["phone"] or "")[:32]


@api_view(["GET", "POST"])
def branches(request):
    if request.method == "GET":
        return Response([present.branch(b) for b in m.Branch.objects.order_by("id")])
    _managers_only(request)
    b = m.Branch()
    _apply_branch(b, body(request, "name"))
    b.save()
    audit(request, "branch_saved", b, branch_id=b.id, created=True)
    return Response(present.branch(b), status=201)


@api_view(["PATCH"])
def branch_detail(request, branch_id):
    _managers_only(request)
    b = m.Branch.objects.get(id=branch_id)
    _apply_branch(b, body(request))
    b.save()
    audit(request, "branch_saved", b, branch_id=b.id)
    return Response(present.branch(b))


# ---------------- services ----------------
def _apply_service(s: m.Service, data: dict):
    _lt(data, "name", s, required=True)
    if "specialty" in data:
        if data["specialty"] not in SPECIALTIES:
            raise ApiError("invalid", "Unknown specialty")
        s.specialty = data["specialty"]
    if "durationMin" in data:
        try:
            d = int(data["durationMin"])
        except (TypeError, ValueError):
            raise ApiError("invalid", "durationMin must be a number")
        if d not in (15, 30, 45, 60, 90, 120, 150, 180):
            raise ApiError("invalid", "durationMin must be 15–180 in the usual steps")
        s.duration_min = d


@api_view(["GET", "POST"])
def services(request):
    if request.method == "GET":
        return Response([present.service(s) for s in m.Service.objects.order_by("id")])
    _managers_only(request)
    s = m.Service()
    _apply_service(s, body(request, "name", "specialty", "durationMin"))
    s.save()
    audit(request, "service_saved", s, created=True)
    return Response(present.service(s), status=201)


@api_view(["PATCH"])
def service_detail(request, service_id):
    _managers_only(request)
    s = m.Service.objects.get(id=service_id)
    _apply_service(s, body(request))
    s.save()
    audit(request, "service_saved", s)
    return Response(present.service(s))

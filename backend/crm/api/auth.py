"""Session authentication + role/branch access rules."""
from functools import wraps

from rest_framework import permissions
from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import PermissionDenied

from ..models import Staff


class SessionAuth(SessionAuthentication):
    """Session auth that answers 401 (not 403) when logged out, so the SPA can redirect to /login."""

    def authenticate_header(self, request):
        return "Session"


class CsrfAlwaysSessionAuth(SessionAuth):
    """For the anonymous auth endpoints (login, password reset): DRF checks CSRF only for signed-in sessions,
    so without this a third-party page could sign a browser in to another account (login CSRF).
    The SPA already sends X-CSRFToken on every POST."""

    def authenticate(self, request):
        self.enforce_csrf(request)
        return super().authenticate(request)


def staff_of(request) -> Staff:
    staff = getattr(request.user, "staff", None)
    if staff is None:
        raise PermissionDenied("This account is not linked to a staff member.")
    return staff


class IsStaff(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and getattr(request.user, "staff", None))


def require_roles(*roles: str):
    """Decorator for view functions: only these roles may call it."""

    def deco(fn):
        @wraps(fn)
        def inner(request, *args, **kwargs):
            if staff_of(request).role not in roles:
                raise PermissionDenied("Your role can't perform this action.")
            return fn(request, *args, **kwargs)

        return inner

    return deco


MANAGERS = ("owner", "manager")
FRONT_DESK = ("owner", "manager", "receptionist", "coordinator")


def branch_scope(request) -> str | None:
    """
    Branch the request is limited to, or None for all branches.

    Owners/managers may pick any branch (or "all") with ?branchId=…;
    everyone else is pinned to their own branch whatever they ask for.
    """
    staff = staff_of(request)
    asked = request.query_params.get("branchId") or request.query_params.get("branch") or "all"
    if staff.sees_all_branches:
        return None if asked == "all" else asked
    return staff.branch_id


def validate_assignee(staff_id: str | None, branch_id: str | None) -> str | None:
    """
    An assignee must be an active, non-doctor team member who can work the record:
    someone of the record's branch, or an owner/manager (they cover every branch).
    Prevents assigning records to deactivated staff or to staff of another branch (IDOR).
    """
    from .errors import ApiError

    if not staff_id:
        return None
    s = Staff.objects.filter(id=staff_id, active=True).exclude(role="doctor").first()
    if s is None or (branch_id and not s.sees_all_branches and s.branch_id != branch_id):
        raise ApiError("invalid_assignee", "That team member can't be assigned to this record.")
    return s.id


def check_branch(request, branch_id: str | None):
    """Raise 403 if the object's branch is outside what this user may access."""
    staff = staff_of(request)
    if not staff.sees_all_branches and branch_id and branch_id != staff.branch_id:
        raise PermissionDenied("This record belongs to another branch.")

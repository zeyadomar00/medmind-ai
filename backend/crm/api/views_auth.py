"""
Authentication: session login/logout, password change, password reset.

Security properties
- Passwords are hashed by Django (PBKDF2 by default); never logged or returned.
- Login failures are generic ("invalid_credentials") — no account enumeration.
- Brute force: DRF scoped throttle per IP ("login") + per-account lockout after
  LOGIN_LOCKOUT_ATTEMPTS failures within LOGIN_LOCKOUT_MINUTES (stored in the audit
  log, so it works across workers and survives restarts).
- login() rotates the session key; logout() flushes the session.
- Changing/resetting a password invalidates every other session of that user
  (Django's session auth hash), the current one is kept after a change.
- Deactivated staff (user.is_active = False) cannot log in and lose existing sessions.
"""
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model, login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.utils import timezone
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from .. import models as m
from ..services.audit import audit
from . import present
from .auth import CsrfAlwaysSessionAuth, staff_of
from .errors import ApiError
from .params import body


class LoginThrottle(SimpleRateThrottle):
    """Per-IP limit on login attempts (rate: REST_FRAMEWORK DEFAULT_THROTTLE_RATES["login"])."""

    scope = "login"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class ResetThrottle(LoginThrottle):
    scope = "password_reset"


def me_payload(request) -> dict:
    s = staff_of(request)
    return {"staff": present.staff(s), "seesAllBranches": s.sees_all_branches}


def _password_errors(password: str, user=None) -> None:
    try:
        validate_password(password, user=user)
    except DjangoValidationError as e:
        raise ApiError("weak_password", " ".join(e.messages))


def _locked_out(email: str) -> bool:
    since = timezone.now() - timedelta(minutes=settings.LOGIN_LOCKOUT_MINUTES)
    last_success = m.AuditLog.objects.filter(action="login", actor_email=email, at__gte=since).order_by("-at").values_list("at", flat=True).first()
    failures = m.AuditLog.objects.filter(action="login_failed", actor_email=email, at__gte=last_success or since)
    return failures.count() >= settings.LOGIN_LOCKOUT_ATTEMPTS


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def csrf(request):
    """Sets the csrftoken cookie the SPA echoes in X-CSRFToken."""
    return Response({"ok": True})


@api_view(["POST"])
@authentication_classes([CsrfAlwaysSessionAuth])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
def login_view(request):
    data = request.data if isinstance(request.data, dict) else {}
    email = str(data.get("email") or "").strip().lower()[:254]
    if _locked_out(email):
        audit(request, "login_locked", actor_email=email)
        raise ApiError("too_many_attempts", f"Too many failed attempts. Try again in {settings.LOGIN_LOCKOUT_MINUTES} minutes.", 429)
    user = authenticate(request, username=email, password=str(data.get("password") or ""))
    if user is None or not getattr(user, "staff", None) or not user.is_active or not user.staff.active:
        audit(request, "login_failed", actor_email=email)
        raise ApiError("invalid_credentials", "Email or password is incorrect.", 400)
    login(request, user)  # rotates the session key (prevents session fixation)
    audit(request, "login", actor=user.staff, actor_email=email)
    return Response(me_payload(request))


@api_view(["POST"])
@permission_classes([AllowAny])
def logout_view(request):
    staff = getattr(getattr(request, "user", None), "staff", None)
    if staff is not None:
        audit(request, "logout", actor=staff)
    logout(request)  # flushes the server-side session
    return Response({"ok": True})


@api_view(["GET"])
def me(request):
    return Response(me_payload(request))


@api_view(["POST"])
def password_change(request):
    """{currentPassword, newPassword} — keeps this session, signs out every other device."""
    data = body(request, "currentPassword", "newPassword")
    user = request.user
    if not user.check_password(str(data["currentPassword"])):
        raise ApiError("invalid_credentials", "Current password is incorrect.", 400)
    _password_errors(str(data["newPassword"]), user)
    user.set_password(str(data["newPassword"]))
    user.save(update_fields=["password"])
    update_session_auth_hash(request, user)
    audit(request, "password_changed", staff_of(request))
    return Response({"ok": True})


def send_password_email(user, *, invite: bool = False) -> None:
    """E-mails a one-time link (valid PASSWORD_RESET_TIMEOUT seconds; dies once the password changes)."""
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    token = default_token_generator.make_token(user)
    link = f"{settings.FRONTEND_URL}/reset-password?uid={uid}&token={token}"
    hours = settings.PASSWORD_RESET_TIMEOUT // 3600
    if invite:
        subject = "You're invited to MedMind AI"
        text = f"Set your password to start using MedMind AI:\n{link}\n\nThis link works once and expires in {hours} hours."
    else:
        subject = "Reset your MedMind AI password"
        text = f"Use this link to choose a new password:\n{link}\n\nIt works once and expires in {hours} hours. If you didn't ask for this, ignore this e-mail."
    send_mail(subject, text, settings.DEFAULT_FROM_EMAIL, [user.email])


@api_view(["POST"])
@authentication_classes([CsrfAlwaysSessionAuth])
@permission_classes([AllowAny])
@throttle_classes([ResetThrottle])
def password_reset(request):
    """{email} — always answers ok (no account enumeration); e-mails a link if an active account exists."""
    data = request.data if isinstance(request.data, dict) else {}
    email = str(data.get("email") or "").strip().lower()[:254]
    user = get_user_model().objects.filter(username=email, is_active=True).select_related("staff").first()
    if user and getattr(user, "staff", None) and user.staff.active and user.email:
        send_password_email(user)
        audit(request, "password_reset_requested", actor=user.staff, actor_email=email)
    return Response({"ok": True})


@api_view(["POST"])
@authentication_classes([CsrfAlwaysSessionAuth])
@permission_classes([AllowAny])
@throttle_classes([ResetThrottle])
def password_reset_confirm(request):
    """{uid, token, newPassword} — sets the password; the link cannot be reused."""
    data = body(request, "uid", "token", "newPassword")
    try:
        user = get_user_model().objects.get(pk=force_str(urlsafe_base64_decode(str(data["uid"]))), is_active=True)
    except Exception:
        user = None
    if user is None or not default_token_generator.check_token(user, str(data["token"])):
        raise ApiError("invalid_token", "This link is invalid or has expired.", 400)
    _password_errors(str(data["newPassword"]), user)
    user.set_password(str(data["newPassword"]))
    user.save(update_fields=["password"])
    audit(request, "password_reset_done", actor=getattr(user, "staff", None), actor_email=user.username)
    return Response({"ok": True})

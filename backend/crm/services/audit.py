"""
Append-only audit trail (crm.models.AuditLog).

Call `audit(request, "action", obj)` after a security-relevant event succeeds.
Writing the log never breaks the request: failures are logged and swallowed.
"""
import logging

from django.utils import timezone

from .. import models as m

logger = logging.getLogger("crm.audit")

# Actions in use (free text in the DB so new ones need no migration)
ACTIONS = {
    "login", "login_failed", "login_locked", "logout",
    "password_changed", "password_reset_requested", "password_reset_done", "staff_invited",
    "staff_created", "staff_updated", "staff_deactivated", "staff_reactivated",
    "branch_saved", "service_saved", "settings_changed",
    "patient_viewed", "patient_created", "patients_deleted", "leads_deleted",
    "document_added", "document_deleted",
    "appointment_created", "appointment_rescheduled", "appointment_cancelled",
    "schedule_saved", "time_off_added", "time_off_deleted",
    "campaign_sent", "demo_reset",
    "ai_reply_approved", "ai_reply_rejected", "message_retried", "integration_checked", "analyst_query",
}


def client_ip(request) -> str | None:
    if request is None:
        return None
    # Only trust X-Forwarded-For when explicitly behind our own proxy
    from django.conf import settings

    if getattr(settings, "SECURE_PROXY_SSL_HEADER", None):
        fwd = request.META.get("HTTP_X_FORWARDED_FOR", "")
        if fwd:
            return fwd.split(",")[0].strip() or None
    return request.META.get("REMOTE_ADDR") or None


def audit(request, action: str, obj=None, *, actor: m.Staff | None = None, actor_email: str = "", branch_id: str = "", **meta) -> None:
    try:
        if actor is None and request is not None:
            actor = getattr(getattr(request, "user", None), "staff", None)
        object_type = obj.__class__.__name__.lower() if obj is not None else meta.pop("object_type", "")
        object_id = getattr(obj, "id", "") if obj is not None else meta.pop("object_id", "")
        if not branch_id and obj is not None:
            branch_id = getattr(obj, "branch_id", "") or ""
        m.AuditLog.objects.create(
            at=timezone.now(),
            actor=actor,
            actor_email=(actor_email or (actor.email if actor else ""))[:254],
            action=action,
            object_type=object_type[:40],
            object_id=str(object_id)[:32],
            branch_id=branch_id or "",
            ip=client_ip(request),
            user_agent=(request.META.get("HTTP_USER_AGENT", "") if request is not None else "")[:200],
            meta=meta,
        )
    except Exception:  # pragma: no cover - the audit trail must never break the request
        logger.exception("Could not write audit log entry %s", action)

"""
Outbound messaging: one path for inbox replies, approved AI replies and automations.

    queue_*()  → Message (status "queued") + OutboundMessage, committed first
    deliver()  → provider call; success → "sent"; retryable error → back off and retry;
                 final error or attempts used up → "failed" (staff see it on the message)
    process_due() is run by `manage.py run_worker` to retry queued messages.

Channels without credentials are "simulated" in development (status "simulated", nothing
leaves the server) and refused in production (409 channel_not_connected).
"""
from __future__ import annotations

import logging
import random
import re
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.utils import timezone

from .. import integrations
from .. import models as m
from ..api.errors import ApiError
from ..integrations.base import ProviderError, redact_phone

log = logging.getLogger("crm.integrations")

STATUS_RANK = {"queued": 0, "simulated": 1, "sent": 1, "delivered": 2, "read": 3}


def egypt_msisdn(phone: str) -> str:
    """'010 1234 5678' / '+20 10…' / '002010…' → '201012345678' (international digits, no '+')."""
    d = re.sub(r"\D", "", phone or "")
    if d.startswith("00"):
        d = d[2:]
    if d.startswith("0") and len(d) == 11:
        d = "20" + d[1:]
    elif len(d) == 10 and d.startswith("1"):
        d = "20" + d
    return d


def recipient(c: m.Conversation) -> str:
    """Provider address for a conversation: the id the contact wrote from, else the record's phone/e-mail."""
    if c.external_contact:
        return c.external_contact
    who = c.patient or c.lead
    if not who:
        return ""
    if c.channel == "email":
        return who.email or ""
    if c.channel == "whatsapp":
        return egypt_msisdn(who.phone)
    if c.channel == "sms":
        n = egypt_msisdn(who.phone)
        return f"+{n}" if n else ""
    return ""  # Messenger/Instagram ids only exist once the contact has written to us


def _check_channel(channel: str):
    adapter = integrations.get(channel)
    mode = adapter.mode()
    if mode == "off":
        raise ApiError("channel_not_connected", f"{adapter.label} is not connected. Add its credentials first.", 409)
    return adapter, mode


def queue_reply(c: m.Conversation, text: str, *, staff: m.Staff | None, source: str = "inbox", ai_assisted: bool = False,
                approved_by: m.Staff | None = None, idempotency_key: str = "", template: dict | None = None) -> m.Message:
    """Create the outgoing message and try to deliver it. Raises ApiError for rule violations (nothing is created)."""
    adapter, mode = _check_channel(c.channel)
    now = timezone.now()
    key = f"conv:{c.id}:{idempotency_key}" if idempotency_key else ""
    if key and (dup := m.OutboundMessage.objects.filter(idempotency_key=key).select_related("message").first()):
        return dup.message  # same request submitted twice (double click / network retry)
    if mode == "live" and not template and adapter.requires_template(c.last_inbound_at, now):
        raise ApiError("template_required", "More than 24 hours since the contact's last message: send an approved template instead.", 409)
    to = recipient(c)
    if mode == "live" and not to:
        raise ApiError("no_recipient", "This contact has no address on this channel yet.", 409)
    payload = {"template": template} if template else {"text": text}
    body = text if not template else f"[{template.get('name')}] " + " · ".join(map(str, template.get("params") or []))
    try:
        with transaction.atomic():
            msg = m.Message.objects.create(
                conversation=c, direction="out", kind="message", author="staff" if staff else "ai", staff=staff, body=body[:5000], sent_at=now,
                status="simulated" if mode == "simulated" else "queued", ai_assisted=ai_assisted, approved_by=approved_by,
            )
            ob = m.OutboundMessage.objects.create(
                channel=c.channel, to=to, payload=payload, message=msg, source=source, status="simulated" if mode == "simulated" else "queued",
                idempotency_key=key or f"msg:{msg.id}", max_attempts=settings.OUTBOUND_MAX_ATTEMPTS, next_attempt_at=now, created_at=now, updated_at=now,
            )
            c.last_message_at = now
            c.unread = 0
            c.ai_draft = None
            if c.state != "resolved":
                c.state = "waiting_patient"
            if staff and not c.assigned_to_id:
                c.assigned_to = staff
            c.save()
    except IntegrityError:
        # A concurrent duplicate won the race on the idempotency key
        dup = m.OutboundMessage.objects.filter(idempotency_key=key).select_related("message").first()
        if dup:
            return dup.message
        raise
    if mode == "live":
        deliver(ob)
        msg.refresh_from_db()
    return msg


def queue_to_contact(channel: str, to: str, *, text: str = "", template: dict | None = None, source: str, key: str) -> m.OutboundMessage | None:
    """For automations: send to a phone/e-mail without an inbox conversation. Same idempotency rules."""
    adapter, mode = _check_channel(channel)
    now = timezone.now()
    try:
        ob, created = m.OutboundMessage.objects.get_or_create(
            idempotency_key=key,
            defaults=dict(channel=channel, to=to, payload={"template": template} if template else {"text": text}, source=source,
                          status="simulated" if mode == "simulated" else "queued", max_attempts=settings.OUTBOUND_MAX_ATTEMPTS,
                          next_attempt_at=now, created_at=now, updated_at=now),
        )
    except IntegrityError:
        return m.OutboundMessage.objects.filter(idempotency_key=key).first()
    if created and mode == "live":
        deliver(ob)
    return ob


def backoff(attempts: int) -> timedelta:
    """30 s, 1 min, 2 min, 4 min … capped at 1 h, with ±20 % jitter."""
    base = min(30 * (2 ** max(attempts - 1, 0)), 3600)
    return timedelta(seconds=base * random.uniform(0.8, 1.2))


def deliver(ob: m.OutboundMessage) -> m.OutboundMessage:
    """One delivery attempt. Safe to call concurrently: the row is claimed before the provider call."""
    now = timezone.now()
    claimed = m.OutboundMessage.objects.filter(id=ob.id, status="queued").update(status="sending", updated_at=now)
    if not claimed:
        ob.refresh_from_db()
        return ob  # someone else is sending it, or it is already done
    ob.refresh_from_db()
    adapter = integrations.get(ob.channel)
    ob.attempts += 1
    try:
        tpl = ob.payload.get("template")
        if tpl:
            result = adapter.send_template(ob.to, tpl["name"], tpl.get("lang", "ar"), list(tpl.get("params") or []))
        elif ob.channel == "email":
            result = adapter.send_text(ob.to, ob.payload.get("text", ""), ob.payload.get("subject", ""))
        else:
            result = adapter.send_text(ob.to, ob.payload.get("text", ""))
    except ProviderError as e:
        final = not e.retryable or ob.attempts >= ob.max_attempts
        ob.status = "failed" if final else "queued"
        ob.last_error = e.code
        ob.next_attempt_at = None if final else now + backoff(ob.attempts)
        ob.updated_at = timezone.now()
        ob.save(update_fields=["status", "attempts", "last_error", "next_attempt_at", "updated_at"])
        log.warning("outbound %s ob=%s channel=%s to=%s attempt=%s code=%s", "failed" if final else "will retry", ob.id, ob.channel, redact_phone(ob.to), ob.attempts, e.code)
        if final and ob.message_id:
            m.Message.objects.filter(id=ob.message_id).update(status="failed", error=e.code)
        return ob
    except Exception:  # bug or unexpected provider behaviour: keep the row retryable, never lose it in "sending"
        log.exception("outbound unexpected error ob=%s channel=%s", ob.id, ob.channel)
        ob.status, ob.last_error, ob.next_attempt_at = ("failed" if ob.attempts >= ob.max_attempts else "queued"), "internal_error", now + backoff(ob.attempts)
        ob.save(update_fields=["status", "attempts", "last_error", "next_attempt_at", "updated_at"])
        return ob
    ob.status, ob.provider_id, ob.last_error, ob.next_attempt_at, ob.updated_at = "sent", result.provider_id, "", None, timezone.now()
    ob.save(update_fields=["status", "attempts", "provider_id", "last_error", "next_attempt_at", "updated_at"])
    if ob.message_id:
        m.Message.objects.filter(id=ob.message_id, status__in=["queued", "failed"]).update(status="sent", error="", external_id=result.provider_id)
    log.info("outbound sent ob=%s channel=%s attempt=%s", ob.id, ob.channel, ob.attempts)
    return ob


def process_due(limit: int = 100) -> int:
    """Retry queued messages whose back-off has passed. Also rescues rows stuck in "sending" (crashed worker)."""
    now = timezone.now()
    m.OutboundMessage.objects.filter(status="sending", updated_at__lt=now - timedelta(minutes=10)).update(status="queued", next_attempt_at=now)
    due = list(m.OutboundMessage.objects.filter(status="queued", next_attempt_at__lte=now).order_by("next_attempt_at")[:limit])
    for ob in due:
        deliver(ob)
    return len(due)


def retry_now(ob: m.OutboundMessage) -> m.OutboundMessage:
    """Staff "Retry" on a failed message: one more attempt with a fresh budget."""
    if ob.status != "failed":
        raise ApiError("not_failed", "Only failed messages can be retried.", 409)
    ob.status, ob.attempts, ob.next_attempt_at = "queued", 0, timezone.now()
    ob.save(update_fields=["status", "attempts", "next_attempt_at"])
    if ob.message_id:
        m.Message.objects.filter(id=ob.message_id).update(status="queued", error="")
    return deliver(ob)


def apply_status(update) -> bool:
    """Delivery receipt from a webhook. Statuses only move forward (sent → delivered → read); "failed" always wins."""
    if not update.provider_id or not update.status:
        return False
    msg = m.Message.objects.filter(external_id=update.provider_id).first()
    if not msg:
        ob = m.OutboundMessage.objects.filter(provider_id=update.provider_id).first()
        if not ob:
            return False
        if update.status == "failed":
            m.OutboundMessage.objects.filter(id=ob.id).update(status="failed", last_error=update.error or "delivery_failed")
        return True
    if update.status == "failed":
        msg.status, msg.error = "failed", update.error or "delivery_failed"
        msg.save(update_fields=["status", "error"])
        m.OutboundMessage.objects.filter(message=msg).update(status="failed", last_error=msg.error)
        log.warning("delivery failed msg=%s channel=%s code=%s", msg.id, update.channel, msg.error)
    elif STATUS_RANK.get(update.status, -1) > STATUS_RANK.get(msg.status, -1) and msg.status != "failed":
        msg.status = update.status
        msg.save(update_fields=["status"])
    return True

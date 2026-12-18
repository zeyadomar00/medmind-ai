"""
Shared pieces for every channel adapter.

An adapter knows how to talk to ONE provider: send a message, verify and parse its
webhooks, and check that its credentials work. It never touches the database —
`crm.services.messaging` and `crm.services.inbound` do that — so adapters stay
small and are easy to test with a fake HTTP layer.
"""
from __future__ import annotations

import hashlib
import hmac
import logging
from dataclasses import dataclass, field
from datetime import datetime

from django.conf import settings
from django.core.cache import cache

log = logging.getLogger("crm.integrations")


class ProviderError(Exception):
    """A provider call failed. `retryable` decides whether the outbound queue tries again."""

    def __init__(self, code: str, retryable: bool = False, status: int | None = None, detail: str = ""):
        super().__init__(code)
        self.code = code[:120]
        self.retryable = retryable
        self.status = status
        self.detail = detail[:200]


@dataclass
class SendResult:
    provider_id: str


@dataclass
class InboundMessage:
    """A message a contact sent us, normalized across providers."""

    channel: str
    contact_id: str  # wa_id / PSID / IG-scoped id / phone / e-mail / visitor id
    external_id: str  # provider message id — the de-duplication key
    sent_at: datetime
    text: str = ""
    contact_name: str = ""
    phone: str = ""
    attachments: list[dict] = field(default_factory=list)  # [{"type", "mediaId", "mime", "caption"}]


@dataclass
class StatusUpdate:
    """Delivery receipt for a message we sent."""

    channel: str
    provider_id: str
    status: str  # sent | delivered | read | failed
    at: datetime
    error: str = ""


class ChannelAdapter:
    name = ""
    label = ""
    required: tuple[str, ...] = ()  # keys of settings.INTEGRATIONS[name] that must be set
    env_names: dict[str, str] = {}  # setting key → environment variable (shown on the status page; never values)
    inbound = True  # False for send-only channels

    def config(self) -> dict:
        return settings.INTEGRATIONS.get(self.name, {})

    def missing(self) -> list[str]:
        cfg = self.config()
        return [self.env_names.get(k, k) for k in self.required if not cfg.get(k)]

    def configured(self) -> bool:
        return not self.missing()

    def mode(self) -> str:
        """live = real provider · simulated = dev/demo without credentials · off = not connected."""
        if self.configured():
            return "live"
        return "simulated" if settings.SIMULATE_CHANNELS else "off"

    def status(self) -> dict:
        health = cache.get(f"integration-health:{self.name}")
        return {
            "channel": self.name,
            "label": self.label,
            "mode": self.mode(),
            "configured": self.configured(),
            "missing": self.missing(),
            "inbound": self.inbound,
            "lastCheck": health,
        }

    def check(self) -> dict:
        """Call the provider with the stored credentials and remember the outcome."""
        from django.utils import timezone

        if not self.configured():
            result = {"ok": False, "code": "not_configured", "at": timezone.now().isoformat()}
        else:
            try:
                info = self.health_check()
                result = {"ok": True, "at": timezone.now().isoformat(), **info}
            except ProviderError as e:
                log.warning("health check failed channel=%s code=%s status=%s", self.name, e.code, e.status)
                result = {"ok": False, "code": e.code, "at": timezone.now().isoformat()}
        cache.set(f"integration-health:{self.name}", result, 24 * 3600)
        return result

    # --- implemented by providers -------------------------------------------------------------
    def health_check(self) -> dict:  # pragma: no cover - overridden
        return {}

    def send_text(self, to: str, text: str) -> SendResult:  # pragma: no cover - overridden
        raise ProviderError("not_supported")

    def send_template(self, to: str, name: str, lang: str, params: list[str]) -> SendResult:
        raise ProviderError("templates_not_supported")

    def requires_template(self, last_inbound_at: datetime | None, now: datetime) -> bool:
        """Channels with a customer-service window (WhatsApp, Messenger, Instagram) need a template outside it."""
        return False


def hmac_sha256_ok(secret: str, body: bytes, header: str | None) -> bool:
    """Meta signature: X-Hub-Signature-256: sha256=<hex HMAC of the raw body with the app secret>."""
    if not secret or not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.split("=", 1)[1])


def redact_phone(value: str) -> str:
    """Log-safe phone/contact id: keep the last 3 characters only."""
    value = str(value or "")
    return ("***" + value[-3:]) if len(value) > 3 else "***"

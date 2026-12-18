"""
SMS (Twilio), e-mail (Django mail backend) and website live chat (built in).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
from datetime import datetime
from datetime import timezone as dt_tz

from django.conf import settings
from django.core.mail import EmailMessage

from . import http
from .base import ChannelAdapter, InboundMessage, ProviderError, SendResult, StatusUpdate

TWILIO = "https://api.twilio.com/2010-04-01"
# Twilio error codes that are worth retrying (queue overflow, rate limits)
RETRYABLE_TWILIO = {"twilio_20429", "twilio_30001", "twilio_14107"}


class SmsAdapter(ChannelAdapter):
    name = "sms"
    label = "SMS (Twilio)"
    required = ("account_sid", "auth_token", "from_number")
    env_names = {"account_sid": "TWILIO_ACCOUNT_SID", "auth_token": "TWILIO_AUTH_TOKEN", "from_number": "TWILIO_FROM_NUMBER"}

    def _auth(self):
        c = self.config()
        return (c["account_sid"], c["auth_token"])

    def send_text(self, to: str, text: str) -> SendResult:
        c = self.config()
        form = {"To": to, "From": c["from_number"], "Body": text[:1600]}
        if settings.PUBLIC_BASE_URL:
            form["StatusCallback"] = f"{settings.PUBLIC_BASE_URL}/api/v1/webhooks/twilio/status/"
        try:
            data = http.request("POST", f"{TWILIO}/Accounts/{c['account_sid']}/Messages.json", basic=self._auth(), form=form)
        except ProviderError as e:
            if e.code in RETRYABLE_TWILIO:
                e.retryable = True
            raise
        if not data.get("sid"):
            raise ProviderError("invalid_response")
        return SendResult(provider_id=data["sid"])

    def health_check(self) -> dict:
        data = http.request("GET", f"{TWILIO}/Accounts/{self.config()['account_sid']}.json", basic=self._auth())
        return {"name": data.get("friendly_name", ""), "accountStatus": data.get("status", "")}

    def verify_signature(self, url: str, params: dict, header: str | None) -> bool:
        """X-Twilio-Signature = base64(HMAC-SHA1(auth_token, full URL + each POST key+value sorted by key))."""
        token = self.config().get("auth_token", "")
        if not token or not header:
            return False
        data = url + "".join(f"{k}{params[k]}" for k in sorted(params))
        expected = base64.b64encode(hmac.new(token.encode(), data.encode(), hashlib.sha1).digest()).decode()
        return hmac.compare_digest(expected, header)

    def parse_inbound(self, form: dict) -> InboundMessage:
        sender = form.get("From", "")
        atts = [{"type": "media", "url": form.get(f"MediaUrl{i}", ""), "mime": form.get(f"MediaContentType{i}", "")} for i in range(int(form.get("NumMedia") or 0))]
        return InboundMessage(channel="sms", contact_id=sender, phone=sender, external_id=form.get("MessageSid", ""), sent_at=datetime.now(tz=dt_tz.utc), text=form.get("Body", ""), attachments=atts)

    def parse_status(self, form: dict) -> StatusUpdate:
        status = {"queued": "sent", "accepted": "sent", "sending": "sent", "sent": "sent", "delivered": "delivered", "read": "read", "undelivered": "failed", "failed": "failed"}.get(form.get("MessageStatus", ""), "")
        return StatusUpdate(channel="sms", provider_id=form.get("MessageSid", ""), status=status, at=datetime.now(tz=dt_tz.utc), error=f"twilio_{form['ErrorCode']}" if form.get("ErrorCode") else "")


class EmailAdapter(ChannelAdapter):
    """Send-only. Uses the SMTP settings (DJANGO_EMAIL_*). Inbound e-mail needs an inbound-parse provider (not set up)."""

    name = "email"
    label = "E-mail"
    required = ("enabled",)
    env_names = {"enabled": "MEDMIND_EMAIL_CHANNEL"}
    inbound = False

    def send_text(self, to: str, text: str, subject: str = "") -> SendResult:
        try:
            if not subject:
                from ..services.ai import clinic_name

                n = clinic_name()
                subject = n["ar"] if n["ar"] == n["en"] else f'{n["ar"]} | {n["en"]}'
            msg = EmailMessage(subject=subject, body=text, to=[to])
            msg.send(fail_silently=False)
        except Exception as e:  # SMTP errors are usually temporary (connection, greylisting)
            raise ProviderError(f"smtp_{type(e).__name__}", retryable=True) from None
        return SendResult(provider_id="")

    def health_check(self) -> dict:
        from django.core.mail import get_connection

        try:
            conn = get_connection(fail_silently=False)
            conn.open()
            conn.close()
        except Exception as e:
            raise ProviderError(f"smtp_{type(e).__name__}") from None
        return {"backend": settings.EMAIL_BACKEND.rsplit(".", 1)[-1]}


class WebChatAdapter(ChannelAdapter):
    """Website live chat runs inside MedMind: messages are stored and the widget fetches them. Always live."""

    name = "website"
    label = "Website live chat"

    def configured(self) -> bool:
        return True

    def send_text(self, to: str, text: str) -> SendResult:
        return SendResult(provider_id="")

    def health_check(self) -> dict:
        return {"builtIn": True}

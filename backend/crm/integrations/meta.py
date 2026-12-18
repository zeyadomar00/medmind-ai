"""
Meta channels: WhatsApp Business Platform (Cloud API), Facebook Messenger, Instagram Messaging.

All three use the Graph API, the same app secret for webhook signatures and the same
24-hour customer-service window: free-form replies are allowed only within 24 hours of
the contact's last message; after that WhatsApp needs an approved template, and
Messenger/Instagram need a message tag the clinic is allowed to use (not implemented —
staff are told to wait for the contact to write again).
"""
from __future__ import annotations

from datetime import datetime, timedelta
from datetime import timezone as dt_tz

from django.conf import settings

from . import http
from .base import ChannelAdapter, InboundMessage, ProviderError, SendResult, StatusUpdate, hmac_sha256_ok

WINDOW = timedelta(hours=24)
# Graph error codes worth retrying (rate limits / temporary errors); everything else in 4xx is final
RETRYABLE_META = {"meta_1", "meta_2", "meta_4", "meta_17", "meta_32", "meta_613", "meta_80007", "meta_130429", "meta_131000", "meta_131016", "meta_131056", "meta_133004"}


def graph(path: str) -> str:
    return f"https://graph.facebook.com/{settings.META_GRAPH_VERSION}/{path.lstrip('/')}"


def _ts(value) -> datetime:
    """Webhook timestamps: WhatsApp sends seconds (string), Messenger/Instagram milliseconds."""
    n = int(value or 0)
    if n > 10**11:
        n //= 1000
    return datetime.fromtimestamp(n, tz=dt_tz.utc) if n else datetime.now(tz=dt_tz.utc)


class MetaAdapter(ChannelAdapter):
    def verify_signature(self, body: bytes, header: str | None) -> bool:
        return hmac_sha256_ok(self.config().get("app_secret", ""), body, header)

    def verify_subscription(self, params) -> str | None:
        """GET handshake: echo hub.challenge when hub.verify_token matches ours."""
        token = self.config().get("verify_token", "")
        if token and params.get("hub.mode") == "subscribe" and params.get("hub.verify_token") == token:
            return params.get("hub.challenge", "")
        return None

    def requires_template(self, last_inbound_at, now) -> bool:
        return last_inbound_at is None or now - last_inbound_at > WINDOW

    def _post(self, url: str, payload: dict) -> dict:
        try:
            return http.request("POST", url, bearer=self.config()["access_token"], json_body=payload)
        except ProviderError as e:
            if e.code in RETRYABLE_META:
                e.retryable = True
            raise


class WhatsAppAdapter(MetaAdapter):
    name = "whatsapp"
    label = "WhatsApp Business (Cloud API)"
    required = ("access_token", "phone_number_id", "business_account_id", "app_secret", "verify_token")
    env_names = {
        "access_token": "WHATSAPP_ACCESS_TOKEN",
        "phone_number_id": "WHATSAPP_PHONE_NUMBER_ID",
        "business_account_id": "WHATSAPP_BUSINESS_ACCOUNT_ID",
        "app_secret": "META_APP_SECRET",
        "verify_token": "META_WEBHOOK_VERIFY_TOKEN",
    }

    def _messages_url(self) -> str:
        return graph(f"{self.config()['phone_number_id']}/messages")

    def send_text(self, to: str, text: str) -> SendResult:
        data = self._post(self._messages_url(), {"messaging_product": "whatsapp", "recipient_type": "individual", "to": to, "type": "text", "text": {"preview_url": False, "body": text}})
        return SendResult(provider_id=_first_id(data))

    def send_template(self, to: str, name: str, lang: str, params: list[str]) -> SendResult:
        template = {"name": name, "language": {"code": lang}}
        if params:
            template["components"] = [{"type": "body", "parameters": [{"type": "text", "text": str(p)[:1000]} for p in params]}]
        data = self._post(self._messages_url(), {"messaging_product": "whatsapp", "to": to, "type": "template", "template": template})
        return SendResult(provider_id=_first_id(data))

    def health_check(self) -> dict:
        data = http.request("GET", graph(f"{self.config()['phone_number_id']}?fields=display_phone_number,verified_name,quality_rating"), bearer=self.config()["access_token"])
        return {"displayPhone": data.get("display_phone_number", ""), "name": data.get("verified_name", ""), "quality": data.get("quality_rating", "")}

    def templates(self) -> list[dict]:
        """Message templates of the WhatsApp Business Account. Only APPROVED ones can be sent."""
        data = http.request("GET", graph(f"{self.config()['business_account_id']}/message_templates?fields=name,language,status,category,components&limit=200"), bearer=self.config()["access_token"])
        out = []
        for t in data.get("data", []):
            body = next((c.get("text", "") for c in t.get("components", []) if c.get("type") == "BODY"), "")
            out.append({"name": t.get("name"), "language": t.get("language"), "status": t.get("status"), "category": t.get("category"), "body": body, "params": body.count("{{")})
        return out

    def media(self, media_id: str) -> tuple[bytes, str]:
        """Download inbound media (two steps: look up the short-lived URL, then fetch it with the token)."""
        meta = http.request("GET", graph(media_id), bearer=self.config()["access_token"])
        if not meta.get("url"):
            raise ProviderError("media_not_found")
        body, ctype = http.request("GET", meta["url"], bearer=self.config()["access_token"], raw=True)
        return body, meta.get("mime_type") or ctype

    def parse(self, payload: dict) -> tuple[list[InboundMessage], list[StatusUpdate]]:
        msgs, statuses = [], []
        if payload.get("object") != "whatsapp_business_account":
            return msgs, statuses
        mine = self.config().get("phone_number_id")
        for entry in payload.get("entry", []):
            for change in entry.get("changes", []):
                value = change.get("value") or {}
                if change.get("field") != "messages":
                    continue
                if mine and (value.get("metadata") or {}).get("phone_number_id") not in (None, mine):
                    continue  # another number on the same app
                names = {c.get("wa_id"): (c.get("profile") or {}).get("name", "") for c in value.get("contacts", [])}
                for msg in value.get("messages", []):
                    text, attachments = _wa_content(msg)
                    sender = msg.get("from", "")
                    msgs.append(InboundMessage(channel="whatsapp", contact_id=sender, phone=sender, contact_name=names.get(sender, ""), external_id=msg.get("id", ""), sent_at=_ts(msg.get("timestamp")), text=text, attachments=attachments))
                for st in value.get("statuses", []):
                    err = (st.get("errors") or [{}])[0]
                    statuses.append(StatusUpdate(channel="whatsapp", provider_id=st.get("id", ""), status=st.get("status", ""), at=_ts(st.get("timestamp")), error=f"meta_{err['code']}" if err.get("code") else ""))
        return msgs, statuses


def _first_id(data: dict) -> str:
    ids = data.get("messages") or [{}]
    if not ids[0].get("id"):
        raise ProviderError("invalid_response", retryable=False)
    return ids[0]["id"]


def _wa_content(msg: dict) -> tuple[str, list[dict]]:
    kind = msg.get("type")
    if kind == "text":
        return (msg.get("text") or {}).get("body", ""), []
    if kind in ("image", "audio", "video", "document", "sticker"):
        part = msg.get(kind) or {}
        att = {"type": kind, "mediaId": part.get("id", ""), "mime": part.get("mime_type", "")}
        if part.get("filename"):
            att["name"] = part["filename"][:200]
        return part.get("caption", ""), [att]
    if kind == "button":
        return (msg.get("button") or {}).get("text", ""), []
    if kind == "interactive":
        it = msg.get("interactive") or {}
        reply = it.get("button_reply") or it.get("list_reply") or {}
        return reply.get("title", ""), []
    if kind == "location":
        loc = msg.get("location") or {}
        return f"📍 {loc.get('name') or ''} {loc.get('latitude', '')},{loc.get('longitude', '')}".strip(), []
    return "", [{"type": kind or "unsupported"}]


class _PageAdapter(MetaAdapter):
    """Messenger and Instagram share the Send API and the `messaging` webhook format."""

    object_name = ""
    id_key = ""

    def send_text(self, to: str, text: str) -> SendResult:
        data = self._post(graph(f"{self.config()[self.id_key]}/messages"), {"recipient": {"id": to}, "messaging_type": "RESPONSE", "message": {"text": text[:2000]}})
        if not data.get("message_id"):
            raise ProviderError("invalid_response")
        return SendResult(provider_id=data["message_id"])

    def parse(self, payload: dict) -> tuple[list[InboundMessage], list[StatusUpdate]]:
        msgs, statuses = [], []
        if payload.get("object") != self.object_name:
            return msgs, statuses
        for entry in payload.get("entry", []):
            for ev in entry.get("messaging", []):
                sender = (ev.get("sender") or {}).get("id", "")
                message = ev.get("message")
                if message and not message.get("is_echo"):
                    atts = [{"type": a.get("type", "file"), "url": (a.get("payload") or {}).get("url", "")} for a in message.get("attachments", [])]
                    msgs.append(InboundMessage(channel=self.name, contact_id=sender, external_id=message.get("mid", ""), sent_at=_ts(ev.get("timestamp")), text=message.get("text", ""), attachments=atts))
                for mid in (ev.get("delivery") or {}).get("mids", []):
                    statuses.append(StatusUpdate(channel=self.name, provider_id=mid, status="delivered", at=_ts(ev.get("timestamp"))))
        return msgs, statuses


class MessengerAdapter(_PageAdapter):
    name = "messenger"
    label = "Facebook Messenger"
    object_name = "page"
    id_key = "page_id"
    required = ("access_token", "page_id", "app_secret", "verify_token")
    env_names = {"access_token": "MESSENGER_PAGE_ACCESS_TOKEN", "page_id": "MESSENGER_PAGE_ID", "app_secret": "META_APP_SECRET", "verify_token": "META_WEBHOOK_VERIFY_TOKEN"}

    def health_check(self) -> dict:
        data = http.request("GET", graph(f"{self.config()['page_id']}?fields=name"), bearer=self.config()["access_token"])
        return {"name": data.get("name", "")}


class InstagramAdapter(_PageAdapter):
    name = "instagram"
    label = "Instagram Messaging"
    object_name = "instagram"
    id_key = "account_id"
    required = ("access_token", "account_id", "app_secret", "verify_token")
    env_names = {"access_token": "INSTAGRAM_ACCESS_TOKEN", "account_id": "INSTAGRAM_ACCOUNT_ID", "app_secret": "META_APP_SECRET", "verify_token": "META_WEBHOOK_VERIFY_TOKEN"}

    def health_check(self) -> dict:
        data = http.request("GET", graph(f"{self.config()['account_id']}?fields=username"), bearer=self.config()["access_token"])
        return {"name": data.get("username", "")}

"""
Integration endpoints.

Public (no session; protected by provider signatures, verify tokens or web-chat tokens, plus rate limits):
    GET/POST /webhooks/whatsapp/     GET/POST /webhooks/meta/ (Messenger + Instagram)
    POST /webhooks/twilio/sms/       POST /webhooks/twilio/status/
    POST /webchat/start/   POST /webchat/messages/   GET /webchat/messages/?token=

Staff (session):
    GET  /integrations/                       status of every channel + AI provider
    POST /integrations/<channel>/check/       live credential check (managers)
    GET  /integrations/whatsapp/templates/    approved templates
    GET  /media/<message id>/<index>/          download inbound WhatsApp media (branch-checked)
    POST /messages/<id>/retry/                retry a failed outbound message
    POST /conversations/<id>/ai/suggest/      run the AI receptionist now
    POST /ai-suggestions/<id>/approve/        approve (and optionally edit) → act + send
    POST /ai-suggestions/<id>/reject/
    POST /conversations/<id>/ai/analyze/      classification, intent, priority, summary, follow-ups
    POST /ai/analyst/ask/                     analyst question (owners/managers)
"""
from __future__ import annotations

import json
import logging
import uuid

from django.conf import settings
from django.core import signing
from django.core.cache import cache
from django.db import transaction
from django.http import HttpResponse, HttpResponseForbidden, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import integrations
from .. import models as m
from ..ai import analyst, assistant, provider, receptionist
from ..integrations.base import InboundMessage
from ..services import inbound, messaging
from ..services.audit import audit, client_ip
from . import present
from .auth import FRONT_DESK, MANAGERS, branch_scope, check_branch, require_roles, staff_of
from .errors import ApiError
from .views_inbox import branch_of, get_conv

log = logging.getLogger("crm.integrations")
WEBCHAT_SALT = "medmind.webchat"


def _rate_ok(request, scope: str, per_min: int) -> bool:
    key = f"rl:{scope}:{client_ip(request) or 'unknown'}:{int(timezone.now().timestamp() // 60)}"
    n = cache.get_or_set(key, 0, 70)
    if n >= per_min:
        return False
    try:
        cache.incr(key)
    except ValueError:
        cache.set(key, 1, 70)
    return True


def _record_event(provider_name: str, key: str, kind: str, fn) -> str:
    """Process one webhook event once. Returns processed | duplicate | ignored | failed."""
    if not key:
        return "ignored"
    if m.WebhookEvent.objects.filter(provider=provider_name, event_key=key[:200]).exists():
        return "duplicate"
    try:
        with transaction.atomic():
            m.WebhookEvent.objects.create(provider=provider_name, event_key=key[:200], kind=kind, status="processed", received_at=timezone.now())
            ok = fn()
            if ok is False:
                m.WebhookEvent.objects.filter(provider=provider_name, event_key=key[:200]).update(status="ignored")
        return "processed" if ok is not False else "ignored"
    except Exception as e:
        log.exception("webhook event failed provider=%s kind=%s", provider_name, kind)
        m.WebhookEvent.objects.get_or_create(provider=provider_name, event_key=key[:200], defaults={"kind": kind, "status": "failed", "error": type(e).__name__, "received_at": timezone.now()})
        return "failed"


def _process_meta(adapter, payload: dict) -> dict:
    msgs, statuses = adapter.parse(payload)
    out = {"messages": 0, "statuses": 0, "duplicates": 0, "failed": 0}
    for msg in msgs:
        r = _record_event(adapter.name, f"msg:{msg.external_id}", "message", lambda msg=msg: inbound.handle(msg) is not None)
        out["messages" if r == "processed" else "duplicates" if r == "duplicate" else "failed" if r == "failed" else "messages"] += 1
    for st in statuses:
        r = _record_event(adapter.name, f"st:{st.provider_id}:{st.status}", "status", lambda st=st: messaging.apply_status(st))
        out["statuses" if r in ("processed", "ignored") else "duplicates" if r == "duplicate" else "failed"] += 1
    return out


def _meta_webhook(request, adapters):
    first = adapters[0]
    if request.method == "GET":
        challenge = first.verify_subscription(request.GET)
        return HttpResponse(challenge, content_type="text/plain") if challenge is not None else HttpResponseForbidden("verification failed")
    if not _rate_ok(request, f"wh:{first.name}", settings.WEBHOOK_RATE_PER_MIN):
        return HttpResponse(status=429)
    raw = request.body
    if not first.configured() or not first.verify_signature(raw, request.headers.get("X-Hub-Signature-256")):
        log.warning("webhook rejected provider=%s reason=%s ip=%s", first.name, "not_configured" if not first.configured() else "bad_signature", client_ip(request))
        return HttpResponseForbidden("invalid signature")
    try:
        payload = json.loads(raw or b"{}")
    except ValueError:
        return HttpResponse(status=400)
    result = {}
    for a in adapters:
        if a.configured():
            result[a.name] = _process_meta(a, payload)
    if any(r.get("failed") for r in result.values()):
        return JsonResponse({"ok": False}, status=500)  # provider retries; processed events are de-duplicated
    return JsonResponse({"ok": True})


@csrf_exempt
@require_http_methods(["GET", "POST"])
def whatsapp_webhook(request):
    return _meta_webhook(request, [integrations.get("whatsapp")])


@csrf_exempt
@require_http_methods(["GET", "POST"])
def meta_webhook(request):
    """Messenger (`object: page`) and Instagram (`object: instagram`) deliveries from the same Meta app."""
    payload_adapters = [integrations.get("messenger"), integrations.get("instagram")]
    configured = [a for a in payload_adapters if a.configured()] or payload_adapters
    return _meta_webhook(request, configured)


def _twilio_ok(request) -> bool:
    sms = integrations.get("sms")
    if not sms.configured() or not settings.PUBLIC_BASE_URL:
        return False
    url = settings.PUBLIC_BASE_URL + request.path
    return sms.verify_signature(url, request.POST.dict(), request.headers.get("X-Twilio-Signature"))


@csrf_exempt
@require_http_methods(["POST"])
def twilio_sms_webhook(request):
    if not _rate_ok(request, "wh:twilio", settings.WEBHOOK_RATE_PER_MIN):
        return HttpResponse(status=429)
    if not _twilio_ok(request):
        log.warning("twilio webhook rejected ip=%s", client_ip(request))
        return HttpResponseForbidden("invalid signature")
    msg = integrations.get("sms").parse_inbound(request.POST.dict())
    r = _record_event("sms", f"msg:{msg.external_id}", "message", lambda: inbound.handle(msg) is not None)
    if r == "failed":
        return HttpResponse(status=500)
    return HttpResponse('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', content_type="text/xml")


@csrf_exempt
@require_http_methods(["POST"])
def twilio_status_webhook(request):
    if not _twilio_ok(request):
        return HttpResponseForbidden("invalid signature")
    st = integrations.get("sms").parse_status(request.POST.dict())
    _record_event("sms", f"st:{st.provider_id}:{st.status}", "status", lambda: messaging.apply_status(st))
    return HttpResponse(status=204)


# --- website live chat (public widget) ---------------------------------------------------------
def _webchat_conv(token: str) -> m.Conversation:
    try:
        conv_id = signing.loads(token or "", salt=WEBCHAT_SALT, max_age=30 * 24 * 3600)
    except signing.BadSignature:
        raise ApiError("invalid_token", "Chat session expired — start a new chat.", 403) from None
    return m.Conversation.objects.get(id=conv_id, channel="website")


def _cors(request, response):
    """Allow the clinic's own website (MEDMIND_WEBCHAT_ORIGINS) to call the chat API. No cookies are involved."""
    origin = request.headers.get("Origin", "")
    if origin and origin in settings.WEBCHAT_ALLOWED_ORIGINS:
        response["Access-Control-Allow-Origin"] = origin
        response["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        response["Access-Control-Allow-Headers"] = "Content-Type"
        response["Access-Control-Max-Age"] = "600"
        response["Vary"] = "Origin"
    return response


def _public(view):
    """Public JSON endpoint: no session, CSRF-exempt (token in the body), rate-limited per IP, CORS for allowed origins."""

    @csrf_exempt
    def wrapped(request, *a, **kw):
        if request.method == "OPTIONS":  # CORS preflight
            return _cors(request, HttpResponse(status=204))
        if not _rate_ok(request, "webchat", 30):
            return _cors(request, JsonResponse({"code": "throttled"}, status=429))
        try:
            data = json.loads(request.body or b"{}") if request.method == "POST" else request.GET
            if not hasattr(data, "get"):
                raise ValueError("not an object")
            return _cors(request, view(request, data, *a, **kw))
        except ApiError as e:
            return _cors(request, JsonResponse({"code": e.code, "detail": e.message}, status=e.http_status))
        except m.Conversation.DoesNotExist:
            return _cors(request, JsonResponse({"code": "not_found"}, status=404))
        except ValueError:
            return _cors(request, JsonResponse({"code": "invalid_json"}, status=400))

    return wrapped


_WIDGET_JS = None


@require_http_methods(["GET"])
def webchat_widget(request):
    """The embeddable chat widget (static JS, no dependencies). Loaded by <script> on the clinic's website."""
    global _WIDGET_JS
    if _WIDGET_JS is None:
        from pathlib import Path

        _WIDGET_JS = (Path(__file__).resolve().parent.parent / "webchat_widget.js").read_text(encoding="utf-8")
    resp = HttpResponse(_WIDGET_JS, content_type="application/javascript; charset=utf-8")
    resp["Cache-Control"] = "public, max-age=3600"
    resp["X-Content-Type-Options"] = "nosniff"
    return resp


@require_http_methods(["POST", "OPTIONS"])
@_public
def webchat_start(request, data):
    name = str(data.get("name") or "")[:120]
    lang = "en" if data.get("lang") == "en" else "ar"
    c = m.Conversation.objects.create(channel="website", external_contact=f"web:{uuid.uuid4().hex}", contact_name=name, branch_id=inbound.inbound_branch_id(),
                                      state="waiting_staff", last_message_at=timezone.now(), language=lang)
    return JsonResponse({"token": signing.dumps(c.id, salt=WEBCHAT_SALT)}, status=201)


@require_http_methods(["GET", "POST", "OPTIONS"])
@_public
def webchat_messages(request, data):
    c = _webchat_conv(data.get("token"))
    if request.method == "POST":
        text = str(data.get("text") or "").strip()[:2000]
        if not text:
            raise ApiError("invalid", "Message is empty.")
        inbound.handle(InboundMessage(channel="website", contact_id=c.external_contact, external_id=f"web:{uuid.uuid4().hex}", sent_at=timezone.now(), text=text))
        return JsonResponse({"ok": True}, status=201)
    # Visitors see their own messages and replies that staff actually sent (never notes, drafts or pending AI text)
    msgs = c.messages.filter(kind="message").exclude(direction="out", status__in=["queued", "failed"]).order_by("sent_at")
    return JsonResponse({"messages": [{"id": x.id, "from": "me" if x.direction == "in" else "clinic", "text": x.body, "at": present.iso(x.sent_at)} for x in msgs[:200]]})


# --- staff endpoints --------------------------------------------------------------------------
@api_view(["GET"])
def integration_status(request):
    return Response({"channels": integrations.all_status(), "ai": provider.status(), "simulateChannels": settings.SIMULATE_CHANNELS,
                     "webhookBase": (settings.PUBLIC_BASE_URL + "/api/v1/webhooks/") if settings.PUBLIC_BASE_URL else None})


@api_view(["POST"])
@require_roles(*MANAGERS)
def integration_check(request, channel):
    if channel not in integrations.ADAPTERS:
        raise ApiError("not_found", "Unknown channel", 404)
    result = integrations.get(channel).check()
    audit(request, "integration_checked", None, object_type="integration", object_id=channel, ok=result["ok"])
    return Response(result)


@api_view(["GET"])
@require_roles(*FRONT_DESK)
def whatsapp_templates(request):
    wa = integrations.get("whatsapp")
    if not wa.configured():
        raise ApiError("channel_not_connected", "WhatsApp is not connected.", 409)
    cached = cache.get("wa-templates")
    if cached is None:
        cached = wa.templates()
        cache.set("wa-templates", cached, 600)
    return Response([t for t in cached if t["status"] == "APPROVED"])


@api_view(["GET"])
def media(request, message_id, index):
    msg = m.Message.objects.select_related("conversation", "conversation__patient", "conversation__lead").get(id=message_id)
    check_branch(request, branch_of(msg.conversation))
    att = (msg.attachments or [])[int(index)] if int(index) < len(msg.attachments or []) else None
    if not att or not att.get("mediaId") or msg.conversation.channel != "whatsapp":
        raise ApiError("not_found", "No downloadable media", 404)
    body, mime = integrations.get("whatsapp").media(att["mediaId"])
    resp = HttpResponse(body, content_type=mime or "application/octet-stream")
    resp["Content-Disposition"] = "attachment"
    resp["X-Content-Type-Options"] = "nosniff"
    resp["Cache-Control"] = "private, no-store"
    return resp


@api_view(["POST"])
@require_roles(*FRONT_DESK)
def retry_message(request, message_id):
    msg = m.Message.objects.select_related("conversation", "conversation__patient", "conversation__lead").get(id=message_id)
    check_branch(request, branch_of(msg.conversation))
    ob = m.OutboundMessage.objects.filter(message=msg).first()
    if not ob:
        raise ApiError("not_found", "Nothing to retry", 404)
    messaging.retry_now(ob)
    audit(request, "message_retried", msg, conversationId=msg.conversation_id)
    msg.refresh_from_db()
    return Response(present.message(msg))


def _suggestion(request, sg_id) -> m.AiSuggestion:
    sg = m.AiSuggestion.objects.select_related("conversation", "conversation__patient", "conversation__lead").get(id=sg_id)
    check_branch(request, branch_of(sg.conversation))
    return sg


@api_view(["POST"])
@require_roles(*FRONT_DESK)
def ai_suggest(request, conv_id):
    c = get_conv(request, conv_id)
    sg = receptionist.suggest(c, staff=staff_of(request))
    if not sg:
        raise ApiError("nothing_to_answer", "There is no message from the contact to answer.", 409)
    return Response(present.ai_suggestion(sg), status=201)


@api_view(["GET"])
def ai_suggestions(request, conv_id):
    c = get_conv(request, conv_id)
    return Response([present.ai_suggestion(x) for x in c.suggestions.order_by("-created_at")[:20]])


@api_view(["POST"])
@require_roles(*FRONT_DESK)
def ai_suggestion_approve(request, sg_id):
    sg = _suggestion(request, sg_id)
    data = request.data or {}
    text = data.get("text")
    if text is not None and not isinstance(text, str):
        raise ApiError("invalid", "text must be a string")
    try:
        slot_index = int(data.get("slotIndex") or 0)
    except (TypeError, ValueError):
        raise ApiError("invalid", "slotIndex must be a number") from None
    result = receptionist.approve(sg, staff_of(request), text=text, slot_index=slot_index, request=request)
    return Response(result)


@api_view(["POST"])
@require_roles(*FRONT_DESK)
def ai_suggestion_reject(request, sg_id):
    sg = _suggestion(request, sg_id)
    receptionist.reject(sg, staff_of(request))
    audit(request, "ai_reply_rejected", sg, conversationId=sg.conversation_id)
    return Response({"ok": True})


@api_view(["POST"])
def ai_analyze(request, conv_id):
    c = get_conv(request, conv_id)
    return Response(assistant.analyze(c, staff=staff_of(request)))


@api_view(["POST"])
@require_roles(*MANAGERS)
def analyst_ask(request):
    data = request.data or {}
    question = str(data.get("question") or "").strip()[:1000]
    if not question:
        raise ApiError("invalid", "Ask a question.")
    branch = branch_scope(request)  # managers may pick a branch; the model never chooses one
    answer = analyst.ask(question, staff=staff_of(request), branch_id=branch, period=data.get("period"))
    audit(request, "analyst_query", None, object_type="analyst", object_id=answer["query"][:32], provider=answer["provider"])
    return Response(answer)

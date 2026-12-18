from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .. import models as m
from ..services import ai, messaging
from ..text import normalize, normalize_query
from . import present
from .auth import branch_scope, check_branch, staff_of, validate_assignee
from .errors import ApiError
from .params import body

VIEWS = ["all", "unassigned", "mine", "ai_pending", "waiting_staff", "waiting_patient", "resolved"]


def conv_branch_q(branch_id: str) -> Q:
    # A conversation belongs to its patient's branch, or its lead's when there's no patient
    # …or its own branch when the contact isn't linked to a record yet (new WhatsApp/web-chat contacts)
    return Q(patient__branch_id=branch_id) | Q(patient__isnull=True, lead__branch_id=branch_id) | Q(patient__isnull=True, lead__isnull=True, branch_id=branch_id)


def scoped_conversations(request):
    qs = m.Conversation.objects.select_related("patient", "lead")
    b = branch_scope(request)
    qs = qs.filter(conv_branch_q(b)) if b else qs
    if channel := request.query_params.get("channel"):
        qs = qs.filter(channel=channel)
    return qs


def view_q(view: str | None, me: m.Staff) -> Q:
    if view == "unassigned":
        return Q(assigned_to__isnull=True) & ~Q(state="resolved")
    if view == "mine":
        return Q(assigned_to=me) & ~Q(state="resolved")
    if view in ("ai_pending", "waiting_patient", "waiting_staff", "resolved"):
        return Q(state=view)
    if view == "all":
        return ~Q(state="resolved")
    return Q()


def branch_of(c: m.Conversation) -> str | None:
    return c.patient.branch_id if c.patient_id else (c.lead.branch_id if c.lead_id else c.branch_id)


def get_conv(request, conv_id: str) -> m.Conversation:
    c = m.Conversation.objects.select_related("patient", "lead").get(id=conv_id)
    check_branch(request, branch_of(c))
    return c


@api_view(["GET"])
def conversations(request):
    me = staff_of(request)
    qs = scoped_conversations(request).filter(view_q(request.query_params.get("view"), me)).prefetch_related("messages")
    items = [present.conversation_summary(c) for c in qs]
    if search := request.query_params.get("search"):
        q = normalize_query(search)
        items = [x for x in items if q in normalize(x["contact"]["name"]["en"]) or q in normalize(x["contact"]["name"]["ar"]) or (x["lastMessage"] and q in normalize(x["lastMessage"]["body"]))]
    items.sort(key=lambda x: x["lastMessageAt"], reverse=True)
    return Response(items)


@api_view(["GET"])
def counts(request):
    me = staff_of(request)
    qs = scoped_conversations(request)
    return Response({v: qs.filter(view_q(v, me)).count() for v in VIEWS})


@api_view(["GET", "PATCH"])
def conversation(request, conv_id):
    c = get_conv(request, conv_id)
    if request.method == "PATCH":
        data = body(request)
        if "priority" in data:
            c.priority = data["priority"]
            c.full_clean(exclude=["id"])
            c.save(update_fields=["priority"])
        return Response(present.conversation(c))
    msgs = list(c.messages.order_by("sent_at"))
    return Response({"conversation": present.conversation_summary(c, msgs), "messages": [present.message(x) for x in msgs]})


@api_view(["POST"])
def send_message(request, conv_id):
    c = get_conv(request, conv_id)  # authorize before validating input
    data = body(request, "body", "kind")
    if data["kind"] not in ("message", "note"):
        raise ApiError("invalid_kind", "kind must be message or note")
    me = staff_of(request)
    if data["kind"] == "message":
        # Real delivery (or simulation in development) through the outbound queue — see services/messaging.py
        template = data.get("template")
        if template is not None and not (isinstance(template, dict) and template.get("name")):
            raise ApiError("invalid", "template must be {name, lang, params}")
        draft = dict(c.ai_draft or {})
        msg = messaging.queue_reply(
            c, str(data["body"])[:5000], staff=me, ai_assisted=bool(data.get("aiAssisted")), idempotency_key=str(data.get("idempotencyKey") or "")[:100],
            template=template, approved_by=me if data.get("aiAssisted") else None,
        )
        sid = draft.get("suggestionId") if data.get("aiAssisted") else None
        if sid:
            # Sent from the composer: the reply is approved; any booking action still needs the approve endpoint
            m.AiSuggestion.objects.filter(id=sid, status="pending").update(
                status="approved", decided_by=me, decided_at=timezone.now(), result={"messageId": msg.id, "via": "composer", "actionExecuted": False}
            )
        return Response(present.message(msg), status=201)
    msg = m.Message.objects.create(conversation=c, direction="out", kind="note", author="staff", staff=me, body=str(data["body"])[:5000], sent_at=timezone.now())
    return Response(present.message(msg), status=201)


@api_view(["POST"])
def mark_read(request, conv_id):
    c = get_conv(request, conv_id)
    c.unread = 0
    c.save(update_fields=["unread"])
    return Response({"ok": True})


@api_view(["POST"])
def assign(request, conv_id):
    c = get_conv(request, conv_id)
    staff_id = validate_assignee((request.data or {}).get("staffId") or None, branch_of(c))
    c.assigned_to_id = staff_id
    if c.state == "ai_pending" and staff_id:
        c.state = "waiting_staff"
    c.save(update_fields=["assigned_to", "state"])
    return Response(present.conversation(c))


@api_view(["POST"])
def resolve(request, conv_id):
    c = get_conv(request, conv_id)
    resolved = (request.data or {}).get("resolved", True)
    c.state = "resolved" if resolved else "waiting_staff"
    c.unread = 0
    c.save(update_fields=["state", "unread"])
    return Response(present.conversation(c))


@api_view(["POST"])
def ai_draft(request, conv_id):
    c = get_conv(request, conv_id)
    data = body(request, "mode")
    return Response(ai.draft(c, data["mode"], data.get("text") or "", data.get("lang"), data.get("source")))


@api_view(["POST"])
def ai_summary(request, conv_id):
    return Response(ai.summarize(get_conv(request, conv_id)))


@api_view(["POST"])
def ai_dismiss(request, conv_id):
    c = get_conv(request, conv_id)
    # Discarding the draft rejects the receptionist suggestion behind it (if any)
    if c.ai_draft and c.ai_draft.get("suggestionId"):
        m.AiSuggestion.objects.filter(id=c.ai_draft["suggestionId"], status="pending").update(status="rejected", decided_by=staff_of(request), decided_at=timezone.now())
    c.ai_draft = None
    c.ai_dismissed += 1
    if c.state == "ai_pending":
        c.state = "waiting_staff"
    c.save(update_fields=["ai_draft", "ai_dismissed", "state"])
    return Response({"ok": True})


@api_view(["GET"])
def reply_templates(request):
    return Response(ai.reply_templates())

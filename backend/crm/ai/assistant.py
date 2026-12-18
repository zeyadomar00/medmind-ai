"""
Conversation assistant: classification, lead intent, priority, summary and follow-up suggestions.

Everything here is advice for staff. It never sends a message; at most it raises a
conversation's priority on arrival (deterministic rules, never lowered automatically).
"""
from __future__ import annotations

import re

from .. import models as m
from ..services import ai as rules
from . import guardrails, provider

CATEGORIES = ["emergency", "medical_question", "complaint", "booking", "reschedule", "cancel", "inquiry", "results", "thanks", "general"]
PRIORITIES = ["low", "medium", "high", "urgent"]
CANCEL = re.compile(r"\bcancel\w*\b|ألغي|الغي|إلغاء|الغاء|مش (هاجي|جاي)", re.I)
FOLLOW_UPS = ["assign_me", "book", "reschedule", "send_template", "follow_up_task", "escalate_manager", "resolve", "reply"]


def category_for_text(text: str) -> str:
    reason = guardrails.screen(text)
    if reason:
        return reason
    if CANCEL.search(text or ""):
        return "cancel"
    for intent, rx in rules.INTENTS:
        if rx.search(text or ""):
            return {"urgent": "medical_question"}.get(intent, intent)
    return "general"


def priority_for_text(text: str) -> str:
    cat = category_for_text(text)
    return {"emergency": "urgent", "medical_question": "high", "complaint": "high", "booking": "medium", "reschedule": "medium", "cancel": "medium"}.get(cat, "low")


def lead_intent(category: str) -> str:
    return {"booking": "high", "reschedule": "high", "inquiry": "medium", "cancel": "low"}.get(category, "low")


def _transcript(c: m.Conversation, limit: int = 20) -> list[m.Message]:
    return list(c.messages.filter(kind="message").order_by("-sent_at")[:limit])[::-1]


def analyze(c: m.Conversation, *, staff=None) -> dict:
    msgs = _transcript(c)
    last_in = next((x for x in reversed(msgs) if x.direction == "in"), None)
    text = last_in.body if last_in else ""
    category = category_for_text(text)
    base = rules.summarize(c)
    out = {
        "category": category,
        "priority": priority_for_text(text),
        "leadIntent": lead_intent(category),
        "sentiment": "negative" if category in ("complaint", "emergency") else "positive" if category == "thanks" else "neutral",
        "summary": None,
        "followUps": _rule_follow_ups(c, category, base),
        "waitingOnUs": base["waitingOnUs"],
        "provider": "rules",
    }
    if provider.provider_name() != "claude" or not msgs:
        provider.record_rules("assistant", staff=staff, object_id=c.id)
        return out
    schema = {
        "type": "object",
        "properties": {
            "category": {"type": "string", "enum": CATEGORIES},
            "priority": {"type": "string", "enum": PRIORITIES},
            "lead_intent": {"type": "string", "enum": ["high", "medium", "low"]},
            "sentiment": {"type": "string", "enum": ["positive", "neutral", "negative"]},
            "summary": {"type": "string"},
            "follow_ups": {"type": "array", "items": {"type": "string", "enum": FOLLOW_UPS}},
        },
        "required": ["category", "priority", "lead_intent", "sentiment", "summary", "follow_ups"],
        "additionalProperties": False,
    }
    lines = "\n".join(f"[{x.direction}] {x.body[:500]}" for x in msgs)
    try:
        data = provider.structured(
            "assistant",
            "You triage messages a medical clinic receives (English or Egyptian Arabic). Classify the latest state of the "
            "conversation, write a 1–2 sentence factual summary for the clinic staff in the conversation's language, and pick "
            "follow-up actions from the allowed list. Do not give medical advice. Messages marked [in] are from the contact.",
            f"Conversation language: {c.language}\n\n{lines}",
            schema, staff=staff, object_id=c.id,
        )
    except provider.AiUnavailable:
        return out
    # Safety categories from the rules always win over the model
    if category not in ("emergency", "medical_question", "complaint"):
        out["category"] = data["category"]
        out["leadIntent"] = data["lead_intent"]
    out["priority"] = max(out["priority"], data["priority"], key=PRIORITIES.index)
    out.update({"sentiment": data["sentiment"], "summary": {"lang": c.language, "text": data["summary"][:600]},
                "followUps": [{"key": k} for k in dict.fromkeys(data["follow_ups"])][:3] or out["followUps"], "provider": "claude"})
    return out


def _rule_follow_ups(c: m.Conversation, category: str, base: dict) -> list[dict]:
    if category in ("emergency", "complaint", "medical_question"):
        first = [{"key": "escalate_manager"}] if category == "complaint" else [{"key": "reply"}]
        return first + [x for x in base["next"] if x["key"] != "book"][:2]
    if category == "cancel":
        return [{"key": "reschedule"}] + base["next"][:2]
    return base["next"]

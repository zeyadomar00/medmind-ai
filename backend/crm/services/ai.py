"""
Inbox AI assist — rule-based and deterministic (same rules as the frontend mock).

Nothing here sends a message: drafts go back to the composer for staff approval.
The AI receptionist (crm/ai/receptionist.py) uses real availability and the model when enabled.
"""
import copy
import re
from collections import Counter

from .. import models as m
from . import clinic_settings

# Used until the owner fills Settings → Clinic profile (bootstrap_clinic sets it on install).
# Nothing about a specific clinic is hardcoded: every deployment speaks with its own name, branches and hours.
UNNAMED_CLINIC = {"en": "our clinic", "ar": "العيادة"}
DAY_NAMES = {
    "en": ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    "ar": ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"],
}

INTENTS = [
    ("urgent", re.compile(r"pain|hurt|urgent|emergency|severe|bleed|swell|وجع|ألم|طوارئ|ورم", re.I)),
    ("reschedule", re.compile(r"reschedul|postpone|change (the|my) (time|appointment)|can't make|cannot make|أأجل|تأجيل|أغير الميعاد|مش هقدر", re.I)),
    ("inquiry", re.compile(r"how long|how many sessions|more about|tell me about|details|steps|side effect|does it hurt|treatment plan|تفاصيل|خطوات|قد إيه|كام جلسة|بتاخد وقت|أعرف أكتر", re.I)),
    ("booking", re.compile(r"slot|appointment|book|available|come (today|tomorrow)|this week|ميعاد|موعد|احجز|أحجز|متاح", re.I)),
    ("results", re.compile(r"result|report|x-?ray|after (the )?(session|visit)|نتيجة|تقرير|أشعة|بعد الجلسة", re.I)),
    ("thanks", re.compile(r"thank|great, see you|شكرا|متشكر|تمام شكرا", re.I)),
]

REPLIES = {
    "inquiry": {
        "en": "Hi {first}, thanks for reaching out! I'll send you an overview of the treatment now. The exact plan and number of sessions depend on your case, so the best next step is a quick consultation with the doctor. Would you like me to book one?",
        "ar": "أهلاً يا {first}، شكراً لتواصلك معانا! هبعتلك نبذة عن العلاج حالاً. الخطة وعدد الجلسات بيتحددوا حسب حالتك، فالأفضل نحجزلك كشف سريع مع الدكتور. أحجزلك؟",
    },
    # Never name a time here: real free slots come from the AI receptionist (crm/ai/receptionist.py)
    "booking": {
        "en": "Hi {first}, happy to book for you! Which service and which day suit you best? I'll check the doctors' free times.",
        "ar": "أهلاً يا {first}، يسعدنا نحجزلك! تحب أنهي خدمة وأنهي يوم يناسبك؟ هشوفلك المواعيد الفاضية عند الدكاترة.",
    },
    # Medical-sounding messages are escalated, never answered with advice or an invented slot
    "urgent": {
        "en": "Sorry to hear that, {first}. I've passed this to our medical team right away. If it's an emergency, please call 123 or go to the nearest emergency department.",
        "ar": "سلامتك يا {first}. بلّغت الفريق الطبي حالاً. لو الحالة طارئة من فضلك اتصل بالإسعاف 123 أو روح أقرب طوارئ.",
    },
    "reschedule": {"en": "No problem, {first}. I can move your appointment — which day and time suits you better?", "ar": "ولا يهمك يا {first}. أقدر أغيّرلك الميعاد، تحب يوم وساعة إمتى؟"},
    "results": {"en": "Thanks {first}. I've shared this with the doctor and we'll get back to you with their feedback today.", "ar": "شكراً يا {first}. بعت ده للدكتور وهنرد عليك برأيه النهارده."},
    "thanks": {"en": "You're very welcome, {first}! We're always here if you need anything.", "ar": "العفو يا {first}! إحنا دايماً موجودين لو احتجت أي حاجة."},
    "general": {"en": "Hi {first}, thanks for your message! How can we help you today?", "ar": "أهلاً يا {first}، شكراً لرسالتك! نقدر نساعدك إزاي النهارده؟"},
}

TEMPLATES = [
    {"id": "greeting", "title": {"en": "Greeting", "ar": "ترحيب"}, "body": {"en": "Hi {first}, welcome to {clinic}! How can we help you today?", "ar": "أهلاً يا {first}، أهلاً بيك في {clinic}! نقدر نساعدك إزاي؟"}},
    {"id": "treatment_info", "title": {"en": "Treatment overview", "ar": "نبذة عن العلاج"}, "body": {"en": "Here's an overview of the treatment, {first}. The doctor will confirm your plan and the number of sessions at the consultation — would you like me to book one?", "ar": "دي نبذة عن العلاج يا {first}. الدكتور هيحدد الخطة وعدد الجلسات في الكشف — تحب أحجزلك ميعاد؟"}},
    # Body is built per deployment from its branches and opening hours (see branches_and_hours)
    {"id": "branches", "title": {"en": "Branches & hours", "ar": "الفروع والمواعيد"}, "body": {"en": "{branches_hours}", "ar": "{branches_hours}"}},
    {"id": "confirm", "title": {"en": "Confirm appointment", "ar": "تأكيد موعد"}, "body": {"en": "Hi {first}, just confirming your appointment tomorrow. Please reply YES to confirm or let us know if you need to change it.", "ar": "أهلاً يا {first}، بنأكد مع حضرتك ميعادك بكرة. ابعت \"تمام\" للتأكيد أو قولنا لو محتاج تغيّره."}},
    {"id": "reschedule", "title": {"en": "Reschedule", "ar": "تغيير الموعد"}, "body": {"en": "No problem, {first}. Which day and time would suit you better? We'll do our best to fit you in.", "ar": "ولا يهمك يا {first}. أنهي يوم وساعة يناسبوك أكتر؟ هنحاول نظبطلك."}},
    {"id": "post_visit", "title": {"en": "Post-visit check-in", "ar": "متابعة بعد الزيارة"}, "body": {"en": "Hi {first}, how are you feeling after your visit? Let us know if you have any questions.", "ar": "أهلاً يا {first}، طمنا عليك بعد الزيارة؟ لو عندك أي سؤال إحنا موجودين."}},
    {"id": "visit_prep", "title": {"en": "Before your visit", "ar": "قبل الزيارة"}, "body": {"en": "Hi {first}, please arrive 10 minutes early and bring any previous X-rays or medical reports. See you soon!", "ar": "أهلاً يا {first}، ياريت توصل قبل الميعاد بـ 10 دقايق ومعاك أي أشعة أو تقارير طبية قديمة. في انتظارك!"}},
]


def clinic_name() -> dict:
    """This deployment's clinic name from Settings → Clinic profile (generic wording when unset)."""
    name = (clinic_settings.resolved().get("profile") or {}).get("name") or {}
    en, ar = (name.get("en") or "").strip(), (name.get("ar") or "").strip()
    if not (en or ar):
        return _demo_name() or dict(UNNAMED_CLINIC)
    return {"en": en or ar, "ar": ar or en}


def _demo_name() -> dict | None:
    """Demo environments only (never a customer deployment): the demo clinic's name from the demo fixture data."""
    from django.conf import settings

    if not settings.ALLOW_DEMO_DATA:
        return None
    import json

    from .seed import FIXTURE

    try:
        name = json.loads(FIXTURE.read_text(encoding="utf-8")).get("clinic", {}).get("name")
    except (OSError, ValueError):
        return None
    return {"en": name["en"], "ar": name["ar"]} if name and name.get("en") else None


def _hour(h: int, lang: str) -> str:
    h = h % 24
    if lang == "ar":
        return f"{12 if h % 12 == 0 else h % 12} {'ص' if h < 12 else 'م'}"
    return f"{12 if h % 12 == 0 else h % 12} {'AM' if h < 12 else 'PM'}"


def _span(day: dict, lang: str) -> str:
    return f"{_hour(day['from'], lang)}–{_hour(day['to'], lang)}"


def hours_text(lang: str) -> str:
    """Opening hours in one phrase, e.g. "every day 10 AM–10 PM (Friday 2 PM–10 PM)"."""
    days = clinic_settings.resolved()["hours"]
    open_days = [d for d in days if d["open"]]
    if not open_days:
        return "by appointment" if lang == "en" else "بالحجز المسبق"
    main = Counter((d["from"], d["to"]) for d in open_days).most_common(1)[0][0]
    names = DAY_NAMES[lang]
    other = [f"{names[d['weekday']]} {_span(d, lang)}" for d in open_days if (d["from"], d["to"]) != main]
    closed = [names[d["weekday"]] for d in days if not d["open"]]
    if closed:
        other.append(("closed " if lang == "en" else "مقفول ") + (", " if lang == "en" else "، ").join(closed))
    base = ("every day " if lang == "en" else "كل يوم ") + _span({"from": main[0], "to": main[1]}, lang)
    return base + (f" ({'; '.join(other)})" if lang == "en" else f" ({'؛ '.join(other)})") if other else base


def branches_and_hours(lang: str) -> str:
    """The "Branches & hours" reply, from this deployment's Branch table and opening hours."""
    names = [b.name_en if lang == "en" else (b.name_ar or b.name_en) for b in m.Branch.objects.order_by("name_en")]
    hours = hours_text(lang)
    if lang == "en":
        if not names:
            return f"We're open {hours}. How can we help you?"
        if len(names) == 1:
            return f"We're open {hours} at our {names[0]} branch. How can we help you?"
        return f"We're open {hours} at our branches: {', '.join(names[:-1])} and {names[-1]}. Which branch is closest to you?"
    if not names:
        return f"إحنا فاتحين {hours}. نقدر نساعدك إزاي؟"
    if len(names) == 1:
        return f"إحنا فاتحين {hours} في فرع {names[0]}. نقدر نساعدك إزاي؟"
    return f"إحنا فاتحين {hours} في فروعنا: {'، '.join(names[:-1])} و{names[-1]}. أنهي فرع أقرب ليك؟"


def reply_templates() -> list[dict]:
    """Quick-reply templates for this deployment: {clinic} and branches/hours filled in, {first} left for the composer."""
    name = clinic_name()
    out = copy.deepcopy(TEMPLATES)
    for tpl in out:
        for lang in ("en", "ar"):
            body = tpl["body"][lang]
            if "{branches_hours}" in body:
                body = body.replace("{branches_hours}", branches_and_hours(lang))
            tpl["body"][lang] = body.replace("{clinic}", name[lang])
    return out


def _fill(text: str, first: str, lang: str) -> str:
    return text.replace("{first}", first).replace("{clinic}", clinic_name()[lang])


def _first_names(c: m.Conversation) -> dict:
    who = c.patient or c.lead
    if not who:
        return {"en": "", "ar": ""}
    return {"en": (who.name_en or "").split(" ")[0], "ar": (who.name_ar or "").split(" ")[0]}


def detect_intent(messages: list[m.Message], lang: str) -> str:
    incoming = [x for x in messages if x.kind == "message" and x.direction == "in"][-3:][::-1]
    for msg in incoming:
        text = f"{msg.body} {msg.body if lang == 'en' else (msg.body_translation or msg.body)}"
        for intent, rx in INTENTS:
            if rx.search(text):
                return intent
    return "general"


def _improve(text: str, first: str, lang: str) -> str:
    out = re.sub(r"\s+", " ", text.strip())
    if not out:
        return out
    out = out[0].upper() + out[1:]
    if not re.search(r"[.!?؟]$", out):
        out += "."
    greeting = re.match(r"^(أهلا|أهلاً|اهلا|مساء|صباح|السلام|وعليكم)", out) if lang == "ar" else re.match(r"^(hi|hello|dear|good (morning|afternoon|evening))", out, re.I)
    if not greeting and first:
        out = f"أهلاً يا {first}، {out}" if lang == "ar" else f"Hi {first}, {out[0].lower()}{out[1:]}"
    closing = re.search(r"(تحت أمرك|موجودين|شكراً لتواصلك)", out) if lang == "ar" else re.search(r"(happy to help|let us know|here if you need)", out, re.I)
    if not closing:
        out += " ولو عندك أي استفسار تاني إحنا تحت أمرك." if lang == "ar" else " Let us know if there's anything else we can help with."
    return out


def _shorten(text: str) -> str:
    parts = [p for p in re.split(r"(?<=[.!?؟])\s+", text.strip()) if p]
    if len(parts) <= 1:
        return text if len(text) <= 140 else text[:137].rstrip() + "…"
    ask = next((p for p in parts[1:] if re.search(r"[?؟]$", p)), parts[1])
    return f"{parts[0]} {ask}"


def draft(c: m.Conversation, mode: str, text: str = "", lang: str | None = None, source: dict | None = None) -> dict:
    messages = list(c.messages.all())
    first = _first_names(c)
    lang = lang or c.language
    if mode == "generate":
        intent = detect_intent(messages, c.language)
        pair = c.ai_draft or {"en": _fill(REPLIES[intent]["en"], first["en"], "en"), "ar": _fill(REPLIES[intent]["ar"], first["ar"], "ar")}
        return {"text": pair[c.language], "lang": c.language, "pair": pair, "intent": intent}
    if mode == "improve":
        return {"text": _improve(text, first[lang], lang), "lang": lang, "pair": None}
    if mode == "shorten":
        return {"text": _shorten(text), "lang": lang, "pair": None}
    if mode == "translate":
        if not source:
            from ..api.errors import ApiError

            raise ApiError("untranslatable", "Translation needs an AI-produced draft in this version.")
        target = "en" if lang == "ar" else "ar"
        return {"text": source[target], "lang": target, "pair": source}
    from ..api.errors import ApiError

    raise ApiError("invalid_mode", f"Unknown mode {mode}")


def summarize(c: m.Conversation) -> dict:
    from ..api.present import iso

    messages = sorted(c.messages.all(), key=lambda x: x.sent_at)
    real = [x for x in messages if x.kind == "message"]
    incoming = [x for x in real if x.direction == "in"]
    outgoing = [x for x in real if x.direction == "out"]
    last_in = incoming[-1] if incoming else None
    last_out = outgoing[-1] if outgoing else None
    intent = detect_intent(messages, c.language)
    waiting = bool(last_in) and (not last_out or last_in.sent_at > last_out.sent_at) and c.state != "resolved"
    last_ask = None
    if last_in:
        other = last_in.body_translation or last_in.body
        last_ask = {"ar": last_in.body, "en": other} if c.language == "ar" else {"en": last_in.body, "ar": other}
    return {
        "intent": intent,
        "messageCount": len(real),
        "notesCount": len(messages) - len(real),
        "startedAt": iso(real[0].sent_at if real else c.last_message_at),
        "lastIncomingAt": iso(last_in.sent_at) if last_in else None,
        "lastAsk": last_ask,
        "waitingOnUs": waiting,
        "hasAttachments": any(x.attachments for x in real),
        "language": c.language,
        "next": next_actions(c, intent, waiting),
    }


def next_actions(c: m.Conversation, intent: str, waiting: bool) -> list[dict]:
    out: list[dict] = []
    if not c.assigned_to_id and c.state != "resolved":
        out.append({"key": "assign_me"})
    if intent == "urgent":
        out.append({"key": "book", "urgent": True})
    elif intent in ("booking", "reschedule"):
        out.append({"key": "book"})
    if intent == "inquiry":
        out.append({"key": "template", "templateId": "treatment_info"})
    if waiting:
        out.append({"key": "reply"})
    if intent == "thanks" and c.state != "resolved":
        out.append({"key": "resolve"})
    if not any(a["key"] == "book" for a in out) and c.lead_id and not c.patient_id:
        out.append({"key": "follow_up_task"})
    if not out:
        out.append({"key": "none"} if c.state == "resolved" else {"key": "follow_up_task"})
    return out[:3]

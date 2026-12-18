"""
AI receptionist — server side, for real channels (WhatsApp, Messenger, Instagram, SMS, web chat).

Flow for each new inbound message (run by the worker, or on demand from the inbox):

    guardrails.screen()  → emergency / medical question / complaint → fixed hand-off text, escalate
    understand()         → service, day and time of day (rules; deterministic)
    availability()       → REAL free slots from the scheduling engine (doctor schedules, time off,
                            clinic hours, notice, buffer, existing bookings)
    compose              → Claude (if enabled) writes the reply and may only pick slot ids from the
                            list we computed; otherwise a rules template does
    validate             → unknown slot ids / unsafe medical wording → rejected, rules reply instead
    AiSuggestion         → waits in the inbox. Staff approve (optionally edit) → booking/reschedule/
                            cancellation is executed with the normal booking checks, then the reply is sent.

The receptionist never books, cancels or sends anything on its own.
"""
from __future__ import annotations

import re
from datetime import date, timedelta

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from .. import integrations
from .. import models as m
from ..api.errors import ApiError
from ..services import clinic_settings, scheduling
from ..services.activity import log as activity
from ..services.audit import audit
from ..text import normalize
from . import guardrails, provider

DAYS_EN = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
DAYS_AR = [("الاتنين", "الإثنين", "الاثنين"), ("التلات", "الثلاثاء", "التلاتاء"), ("الاربع", "الأربعاء", "الاربعاء", "الأربع"), ("الخميس",), ("الجمعة", "الجمعه"), ("السبت",), ("الحد", "الأحد", "الاحد")]
MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
DAY_NAMES_AR = ["الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت", "الأحد"]
CANCEL = re.compile(r"\bcancel\w*\b|ألغي|الغي|إلغاء|الغاء", re.I)
RESCHEDULE = re.compile(r"reschedul|postpone|change (the|my) (time|appointment)|another (time|day)|أأجل|اأجل|تأجيل|أغير الميعاد|اغير الميعاد|ميعاد تاني|يوم تاني", re.I)
BOOK = re.compile(r"\bbook|appointment|available|slot|reserve|ميعاد|موعد|(أ|ا)حجز|حجز|متاح|فاضي|ينفع (أ|ا)جي", re.I)
HOURS = re.compile(r"\b(open|close|hours|working hours)\b|مواعيد (ال)?(عمل|العيادة)|بتفتحوا|بتقفلوا|فاتحين", re.I)
WHERE = re.compile(r"\b(where|address|location|branch)\b|فين|عنوان|العنوان|مكان|فرع", re.I)
PRICE = re.compile(r"\b(price|cost|how much|fees?)\b|سعر|بكام|كام (سعر|التمن)|تكلفة|الكشف بكام", re.I)
MAX_SLOTS = 3


# --- understanding (rules) --------------------------------------------------------------------
def config() -> dict:
    return clinic_settings.raw().get("receptionist") or {}


def services() -> list[m.Service]:
    ids = config().get("serviceIds")
    qs = m.Service.objects.filter(active=True) if hasattr(m.Service, "active") else m.Service.objects.all()
    return list(qs.filter(id__in=ids) if ids else qs)


def match_service(text: str, options: list[m.Service]) -> m.Service | None:
    t = normalize(text or "")
    best, score = None, 0
    for s in options:
        for name in (s.name_en, s.name_ar):
            words = [w for w in normalize(name or "").split() if len(w) > 2]
            hits = sum(1 for w in words if w in t)
            if hits > score:
                best, score = s, hits
    return best


def match_day(text: str, today: date) -> date | None:
    t = (text or "").lower()
    if re.search(r"\btoday\b|النهارده|النهاردة|انهارده", t):
        return today
    if re.search(r"day after tomorrow|بعد بكرة|بعد بكره", t):
        return today + timedelta(days=2)
    if re.search(r"\btomorrow\b|بكرة|بكره", t):
        return today + timedelta(days=1)
    for wd in range(7):
        if re.search(rf"\b{DAYS_EN[wd]}\b", t) or any(n in t for n in DAYS_AR[wd]):
            return today + timedelta(days=(wd - today.weekday()) % 7 or 7)
    return None


def match_window(text: str) -> tuple[int, int] | None:
    t = (text or "").lower()
    if re.search(r"morning|الصبح|صباح", t):
        return (0, 13)
    if re.search(r"afternoon|الضهر|الظهر|بعد الضهر", t):
        return (12, 17)
    if re.search(r"evening|night|بالليل|المسا|مساء|بليل", t):
        return (17, 24)
    return None


def understand(text: str, today: date) -> dict:
    reason = guardrails.screen(text)
    if reason:
        intent = reason
    elif CANCEL.search(text or ""):
        intent = "cancel"
    elif RESCHEDULE.search(text or ""):
        intent = "reschedule"
    elif BOOK.search(text or "") or match_day(text, today):
        intent = "booking"
    elif PRICE.search(text or ""):
        intent = "price"
    elif HOURS.search(text or ""):
        intent = "hours"
    elif WHERE.search(text or ""):
        intent = "location"
    else:
        intent = "general"
    return {"intent": intent, "service": match_service(text, services()), "day": match_day(text, today), "window": match_window(text)}


# --- availability (real data) -----------------------------------------------------------------
def conversation_branch(c: m.Conversation) -> str | None:
    return c.patient.branch_id if c.patient_id else c.lead.branch_id if c.lead_id else c.branch_id


def doctors_for(service: m.Service, branch_id: str) -> list[m.Staff]:
    qs = m.Staff.objects.filter(role="doctor", active=True, specialty=service.specialty)
    allowed = config().get("doctorIds")
    if allowed:
        qs = qs.filter(id__in=allowed)
    return [d for d in qs.order_by("id") if d.branch_id == branch_id or d.schedules.filter(branch_id=branch_id).exists()]


def availability(service: m.Service, branch_id: str, start_day: date, window=None, days: int = 7, limit: int = MAX_SLOTS) -> list[dict]:
    """First `limit` bookable starts from `start_day`, earliest first, across the matching doctors."""
    out: list[dict] = []
    doctors = doctors_for(service, branch_id)
    for offset in range(days):
        d = start_day + timedelta(days=offset)
        day_slots = []
        for doc in doctors:
            for t in scheduling.free_slots(doc, branch_id, d, service.duration_min):
                local = timezone.localtime(t)
                if window and not (window[0] <= local.hour < window[1]):
                    continue
                day_slots.append({"doctorId": doc.id, "startAt": t.isoformat(), "serviceId": service.id, "branchId": branch_id, "durationMin": service.duration_min})
        day_slots.sort(key=lambda s: s["startAt"])
        # spread offers: at most one per start time
        seen = set()
        for s in day_slots:
            if s["startAt"] not in seen:
                seen.add(s["startAt"])
                out.append(s)
            if len(out) >= limit:
                return out
    return out


def upcoming(c: m.Conversation) -> list[m.Appointment]:
    if not c.patient_id:
        return []
    return list(m.Appointment.objects.filter(scheduling.LIVE, patient_id=c.patient_id, start_at__gt=timezone.now()).exclude(status="completed").order_by("start_at")[:3])


def fmt_slot(iso: str, lang: str) -> str:
    t = timezone.localtime(parse_datetime(iso))
    hour = t.strftime("%I:%M").lstrip("0")
    if lang == "ar":
        return f"{DAY_NAMES_AR[t.weekday()]} {t.day} {MONTHS_AR[t.month - 1]} الساعة {hour} {'م' if t.hour >= 12 else 'ص'}"
    return f"{t.strftime('%A')} {t.day} {t.strftime('%b')} at {hour} {'PM' if t.hour >= 12 else 'AM'}"


# --- composing --------------------------------------------------------------------------------
def _first_name(c: m.Conversation, lang: str) -> str:
    who = c.patient or c.lead
    if who:
        return ((who.name_ar if lang == "ar" else who.name_en) or "").split(" ")[0]
    return (c.contact_name or "").split(" ")[0]


def _hours_text(lang: str) -> str:
    names_ar = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]
    names_en = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    parts = []
    for h in clinic_settings.resolved()["hours"]:
        name = (names_ar if lang == "ar" else names_en)[h["weekday"]]
        parts.append(f"{name} {h['from']}–{h['to']}" if h["open"] else f"{name} {'مقفول' if lang == 'ar' else 'closed'}")
    return "، ".join(parts) if lang == "ar" else ", ".join(parts)


def rules_reply(c: m.Conversation, lang: str, info: dict, slots: list[dict], appts: list[m.Appointment]) -> tuple[str, dict | None]:
    first = _first_name(c, lang)
    hi = (f"أهلاً يا {first}، " if first else "أهلاً بيك، ") if lang == "ar" else (f"Hi {first}, " if first else "Hi, ")
    intent, service = info["intent"], info["service"]
    if intent in ("booking", "reschedule") and not service and not appts:
        names = "، ".join(s.name_ar for s in services()[:6]) if lang == "ar" else ", ".join(s.name_en for s in services()[:6])
        return (hi + (f"تحب تحجز لأنهي خدمة؟ عندنا: {names}." if lang == "ar" else f"which service would you like to book? We offer: {names}.")), None
    if intent in ("booking", "reschedule") and slots:
        lines = "\n".join(f"{i + 1}) {fmt_slot(s['startAt'], lang)}" for i, s in enumerate(slots))
        ask = "قولّي الرقم اللي يناسبك." if lang == "ar" else "Reply with the number that suits you."
        lead = ("المواعيد المتاحة:" if lang == "ar" else "these times are available:")
        kind = "reschedule" if intent == "reschedule" and appts else "book"
        action = {"type": kind, "slots": slots}
        if kind == "reschedule":
            action["appointmentId"] = appts[0].id
        return f"{hi}{lead}\n{lines}\n{ask}", action
    if intent in ("booking", "reschedule"):
        return hi + ("للأسف مفيش مواعيد فاضية في الأسبوع ده للخدمة دي. هبلّغ الفريق يتواصل معاك بمواعيد تانية." if lang == "ar" else "unfortunately there are no free times this week for that service. I'll ask the team to contact you with other options."), {"type": "handoff", "reason": "no_availability"}
    if intent == "cancel":
        if appts:
            when = fmt_slot(appts[0].start_at.isoformat(), lang)
            return hi + (f"تحب نلغي ميعادك يوم {when}؟ أو نقدر نغيّره لميعاد تاني لو تحب." if lang == "ar" else f"would you like us to cancel your appointment on {when}? We can also move it to another time."), {"type": "cancel", "appointmentId": appts[0].id}
        return hi + ("مش لاقي ميعاد قادم باسمك. هبلّغ الفريق يراجع." if lang == "ar" else "I couldn't find an upcoming appointment for you — I'll ask the team to check."), {"type": "handoff", "reason": "appointment_not_found"}
    if intent == "hours":
        return hi + (f"مواعيدنا: {_hours_text(lang)}." if lang == "ar" else f"our hours are: {_hours_text(lang)}."), None
    if intent == "price":
        # Prices were removed from MedMind on purpose: never quote one
        return hi + ("الأسعار بيأكدها فريق الاستقبال، هبلّغهم يردوا عليك حالاً." if lang == "ar" else "our front desk will confirm prices for you — I've asked them to reply."), {"type": "handoff", "reason": "price_question"}
    if intent == "location":
        branches = m.Branch.objects.all()
        names = "، ".join(b.name_ar for b in branches) if lang == "ar" else ", ".join(b.name_en for b in branches)
        return hi + (f"فروعنا: {names}. أنهي فرع أقرب ليك؟" if lang == "ar" else f"our branches are: {names}. Which one is closest to you?"), None
    faq = _faq_answer(c, lang)
    if faq:
        return hi + faq, None
    return hi + ("شكراً لرسالتك! تحب تحجز ميعاد ولا عندك سؤال نقدر نساعدك فيه؟" if lang == "ar" else "thanks for your message! Would you like to book an appointment, or is there something we can help with?"), None


def _faq_answer(c: m.Conversation, lang: str) -> str:
    last = c.messages.filter(direction="in", kind="message").order_by("-sent_at").first()
    t = normalize(last.body if last else "")
    for f in config().get("faqs") or []:
        words = [w for w in normalize((f.get("q") or {}).get(lang, "")).split() if len(w) > 3]
        if words and sum(1 for w in words if w in t) >= max(2, len(words) // 2):
            return (f.get("a") or {}).get(lang, "")
    return ""


_ARABIC_LETTER = re.compile(r"[\u0600-\u06FF]")
_LATIN_LETTER = re.compile(r"[A-Za-z]")


def message_language(text: str, fallback: str | None) -> str:
    """Reply in the language the contact just wrote in (patients switch); no letters → the conversation's language."""
    if _ARABIC_LETTER.search(text or ""):
        return "ar"
    if _LATIN_LETTER.search(text or ""):
        return "en"
    return fallback if fallback in ("ar", "en") else "ar"


def suggest(c: m.Conversation, *, staff=None) -> m.AiSuggestion | None:
    """Create a pending suggestion for the latest inbound message (supersedes older pending ones)."""
    last = c.messages.filter(direction="in", kind="message").order_by("-sent_at").first()
    if not last:
        return None
    lang = message_language(last.body, c.language)
    today = timezone.localdate()
    info = understand(last.body, today)
    flags: list[str] = []
    used = "rules"
    if info["intent"] in ("emergency", "medical_question", "complaint"):
        flags.append(info["intent"])
        text, action = guardrails.HANDOFF[info["intent"]][lang], {"type": "handoff", "reason": info["intent"]}
        priority = "urgent" if info["intent"] == "emergency" else "high"
        if ["low", "medium", "high", "urgent"].index(priority) > ["low", "medium", "high", "urgent"].index(c.priority):
            c.priority = priority
            c.save(update_fields=["priority"])
    else:
        branch_id = conversation_branch(c)
        appts = upcoming(c)
        service = info["service"] or (appts[0].service if info["intent"] == "reschedule" and appts else None)
        info["service"] = service
        slots = availability(service, branch_id, info["day"] or today, info["window"]) if service and branch_id and info["intent"] in ("booking", "reschedule") else []
        text, action = rules_reply(c, lang, info, slots, appts)
        if provider.provider_name() == "claude":
            composed = _compose_with_model(c, lang, info, slots, appts, staff)
            if composed:
                text, action, used = composed[0], composed[1], "claude"
        if not guardrails.reply_is_safe(text):  # last line of defence for model and templates alike
            flags.append("unsafe_reply_blocked")
            text, action = guardrails.HANDOFF["medical_question"][lang], {"type": "handoff", "reason": "unsafe_reply"}
    if used == "rules":
        provider.record_rules("receptionist", staff=staff, object_id=c.id)
    with transaction.atomic():
        c.suggestions.filter(status="pending").update(status="superseded")
        sg = m.AiSuggestion.objects.create(conversation=c, created_at=timezone.now(), lang=lang, text=text[:4000], intent=info["intent"], action=action, flags=flags, provider=used)
        c.ai_draft = {"en": text, "ar": text, "suggestionId": sg.id}
        if c.state != "resolved":
            c.state = "ai_pending"
        c.save(update_fields=["ai_draft", "state"])
    return sg


def _compose_with_model(c, lang, info, slots, appts, staff) -> tuple[str, dict | None] | None:
    """Claude writes the wording; it can only reference slot/appointment ids we offer. None → use rules."""
    slot_ids = [f"s{i + 1}" for i in range(len(slots))]
    appt_ids = [a.id for a in appts]
    facts = {
        "clinic": (clinic_settings.resolved().get("profile") or {}),
        "hours": clinic_settings.resolved()["hours"],
        "services": [{"name": {"en": s.name_en, "ar": s.name_ar}, "durationMin": s.duration_min} for s in services()],
        "branches": [{"en": b.name_en, "ar": b.name_ar} for b in m.Branch.objects.all()],
        "faqs": config().get("faqs") or [],
        "detected": {"intent": info["intent"], "service": info["service"].name_en if info["service"] else None},
        "available_slots": [{"id": sid, "when": fmt_slot(s["startAt"], lang)} for sid, s in zip(slot_ids, slots)],
        "upcoming_appointments": [{"id": a.id, "when": fmt_slot(a.start_at.isoformat(), lang), "service": a.service.name_en} for a in appts],
    }
    history = "\n".join(f"[{'contact' if x.direction == 'in' else 'clinic'}] {x.body[:500]}" for x in list(c.messages.filter(kind="message").order_by("-sent_at")[:12])[::-1])
    schema = {
        "type": "object",
        "properties": {
            "reply": {"type": "string"},
            "action": {"type": "string", "enum": ["none", "offer_slots", "reschedule", "cancel", "handoff"]},
            "slot_ids": {"type": "array", "items": {"type": "string", "enum": slot_ids or ["none"]}},
            "appointment_id": {"type": "string", "enum": appt_ids + ["none"]},
        },
        "required": ["reply", "action", "slot_ids", "appointment_id"],
        "additionalProperties": False,
    }
    system = (
        "You are the receptionist of a medical clinic in Egypt, chatting on WhatsApp/Messenger/web chat. Reply in the "
        "contact's language: Egyptian Arabic dialect (عامية مصرية) or English, warm and brief (max 3 short sentences plus a list). "
        "Use ONLY the facts in the CLINIC DATA block. Never invent times, prices, discounts, doctors, policies or services. "
        "Offer appointment times only from available_slots, by their exact wording, and list their ids in slot_ids. "
        "If no slot fits, say the team will follow up and use action=handoff. Never diagnose, never suggest or name "
        "medication or doses, never say whether a symptom is serious — use action=handoff for anything medical. "
        "Nothing you write is sent before a staff member approves it."
    )
    user = f"CLINIC DATA:\n{facts}\n\nCONVERSATION (language: {lang}):\n{history}\n\nWrite the next clinic reply."
    try:
        data = provider.structured("receptionist", system, user, schema, staff=staff, object_id=c.id, effort="medium")
    except provider.AiUnavailable:
        return None
    text = (data.get("reply") or "").strip()
    if not text:
        return None
    kind = data["action"]
    if kind == "offer_slots":
        chosen = [slots[slot_ids.index(i)] for i in data["slot_ids"] if i in slot_ids]
        if not chosen:
            _reject(c, staff, "no_valid_slot")
            return None
        action = {"type": "reschedule" if info["intent"] == "reschedule" and appts else "book", "slots": chosen}
        if action["type"] == "reschedule":
            action["appointmentId"] = data["appointment_id"] if data["appointment_id"] in appt_ids else appts[0].id
        return text, action
    if kind == "reschedule":
        chosen = [slots[slot_ids.index(i)] for i in data["slot_ids"] if i in slot_ids]
        if not chosen or data["appointment_id"] not in appt_ids:
            _reject(c, staff, "invalid_reschedule")
            return None
        return text, {"type": "reschedule", "slots": chosen, "appointmentId": data["appointment_id"]}
    if kind == "cancel":
        if data["appointment_id"] not in appt_ids:
            _reject(c, staff, "invalid_cancel")
            return None
        return text, {"type": "cancel", "appointmentId": data["appointment_id"]}
    if kind == "handoff":
        return text, {"type": "handoff", "reason": "model"}
    return text, None


def _reject(c, staff, code):
    provider.record_rules("receptionist", staff=staff, object_id=c.id, status_="rejected")


# --- approval ---------------------------------------------------------------------------------
def approve(sg: m.AiSuggestion, staff: m.Staff, *, text: str | None = None, slot_index: int = 0, request=None) -> dict:
    """Staff approval: run the proposed action with the normal booking rules, then send the (edited) reply."""
    from ..api.views_patients import check_slot
    from ..services import messaging

    if sg.status != "pending":
        raise ApiError("suggestion_closed", "This suggestion was already handled.", 409)
    c = sg.conversation
    adapter = integrations.get(c.channel)
    if adapter.mode() == "live" and adapter.requires_template(c.last_inbound_at, timezone.now()):
        raise ApiError("template_required", "More than 24 hours since the contact's last message: send an approved template instead.", 409)
    result: dict = {}
    action = sg.action or {}
    with transaction.atomic():
        locked = m.AiSuggestion.objects.select_for_update().get(id=sg.id)
        if locked.status != "pending":
            raise ApiError("suggestion_closed", "This suggestion was already handled.", 409)
        kind = action.get("type")
        if kind in ("book", "reschedule"):
            slots = action.get("slots") or []
            if not 0 <= slot_index < len(slots):
                raise ApiError("invalid_slot", "Pick one of the offered times.")
            slot = slots[slot_index]
            start = parse_datetime(slot["startAt"])
            doctor = m.Staff.objects.get(id=slot["doctorId"], role="doctor")
            service = m.Service.objects.get(id=slot["serviceId"])
            if kind == "reschedule":
                appt = m.Appointment.objects.select_for_update().get(id=action["appointmentId"], patient_id=c.patient_id)
                check_slot(doctor, appt.branch_id, start, appt.duration_min, ignore_id=appt.id)  # re-validated now: the slot may be gone
                appt.start_at, appt.doctor = start, doctor
                appt.save(update_fields=["start_at", "doctor"])
                activity("appointment_rescheduled", actor=staff, patient_id=appt.patient_id, appointmentId=appt.id, via="ai_receptionist")
                audit(request, "appointment_rescheduled", appt, actor=staff, via="ai_receptionist")
                result["appointmentId"] = appt.id
            elif c.patient_id:
                check_slot(doctor, slot["branchId"], start, service.duration_min)
                appt = m.Appointment.objects.create(patient_id=c.patient_id, doctor=doctor, service=service, branch_id=slot["branchId"], start_at=start, duration_min=service.duration_min, status="pending", notes="Booked from AI receptionist suggestion (staff approved)")
                activity("appointment_booked", actor=staff, patient_id=c.patient_id, serviceId=service.id, appointmentId=appt.id, via="ai_receptionist")
                audit(request, "appointment_created", appt, actor=staff, via="ai_receptionist")
                result["appointmentId"] = appt.id
            else:
                # Not a patient yet: record a booking request for the front desk (patient file needs details we don't have)
                check_slot(doctor, slot["branchId"], start, service.duration_min)
                if c.lead_id:
                    m.Lead.objects.filter(id=c.lead_id, status="open").update(stage="booking_requested", stage_changed_at=timezone.now(), service=service)
                task = m.Task.objects.create(
                    title=f"Confirm booking request: {service.name_en} — {timezone.localtime(start):%a %d %b %H:%M}"[:200], category="confirm_appointment",
                    lead_id=c.lead_id, assigned_to=c.assigned_to or staff, due_at=min(start, timezone.now() + timedelta(hours=2)), priority="high", status="open", created_at=timezone.now(),
                )
                result.update({"taskId": task.id, "bookingRequest": slot})
        elif kind == "cancel":
            appt = m.Appointment.objects.select_for_update().get(id=action["appointmentId"], patient_id=c.patient_id)
            if appt.status not in ("cancelled", "completed", "no_show"):
                appt.status = "cancelled"
                appt.save(update_fields=["status"])
                activity("appointment_cancelled", actor=staff, patient_id=appt.patient_id, serviceId=appt.service_id, via="ai_receptionist")
                audit(request, "appointment_cancelled", appt, actor=staff, via="ai_receptionist")
            result["appointmentId"] = appt.id
        locked.status, locked.decided_by, locked.decided_at = "approved", staff, timezone.now()
        locked.save(update_fields=["status", "decided_by", "decided_at"])
    final_text = (text if text is not None else sg.text).strip()
    if not final_text:
        raise ApiError("empty_reply", "The reply is empty.")
    msg = messaging.queue_reply(c, final_text, staff=staff, source="ai", ai_assisted=True, approved_by=staff, idempotency_key=f"sg:{sg.id}")
    result["messageId"] = msg.id
    result["edited"] = text is not None and text.strip() != sg.text
    m.AiSuggestion.objects.filter(id=sg.id).update(result=result)
    audit(request, "ai_reply_approved", sg, actor=staff, conversationId=c.id, proposedAction=action.get("type") or "none", edited=result["edited"])
    return result


def reject(sg: m.AiSuggestion, staff: m.Staff) -> None:
    if sg.status != "pending":
        raise ApiError("suggestion_closed", "This suggestion was already handled.", 409)
    sg.status, sg.decided_by, sg.decided_at = "rejected", staff, timezone.now()
    sg.save(update_fields=["status", "decided_by", "decided_at"])
    c = sg.conversation
    c.ai_draft = None
    c.ai_dismissed += 1
    if c.state == "ai_pending":
        c.state = "waiting_staff"
    c.save(update_fields=["ai_draft", "ai_dismissed", "state"])

"""
Safety rules that run BEFORE and AFTER any model call (English + Egyptian Arabic).

Before: emergencies, medical questions and complaints never reach the model — the contact
gets a fixed, safe hand-off message and the conversation is escalated to staff.
After: a reply that looks like a diagnosis, a prescription or a dose is discarded.
These are deliberately conservative: a false positive only means a human answers.
"""
from __future__ import annotations

import re

EMERGENCY = re.compile(
    r"can'?t breathe|cannot breathe|chest pain|unconscious|faint(ed|ing)?|heavy bleeding|severe bleeding|bleeding (a lot|heavily)|overdose|suicid|emergency"
    r"|مش قادر (أ|ا)تنفس|ضيق (في )?(ال)?تنفس|(ألم|وجع) (في )?(ال)?صدر|(أ|ا)غم(ى|ي) عليه|إغماء|نزيف (جامد|شديد)|بينزف|جرعة زيادة|طوارئ|حالة طارئة",
    re.I,
)
MEDICAL = re.compile(
    r"\b(dose|dosage|medicine|medication|antibiotic|prescri\w*|pills?|tablets?|painkiller|diagnos\w*|symptoms?|side effects?|is (it|this) (serious|normal|dangerous)|what (do|should) i take|infection|swollen|swelling|allerg\w*|pregnan\w*)\b"
    r"|دوا|دواء|أدوية|ادوية|مضاد حيوي|حباية|حبوب|برشام|جرعة|مسكن|تشخيص|أعراض|اعراض|آخد إيه|اخد ايه|(أ|ا)خد (إيه|ايه)|خطير|طبيعي ولا|التهاب|حساسية|حامل|ورم|منفوخ|عدوى",
    re.I,
)
COMPLAINT = re.compile(
    r"\b(complain\w*|terrible|worst|rude|unprofessional|refund|angry|disappointed|bad service|never again|scam)\b"
    r"|شكوى|(أ|ا)شتكي|زعلان|مستاء|متضايق|سيئ|سيء|معاملة (وحشة|سيئة)|قلة ذوق|مش محترم|نصب|فلوسي|(أ|ا)سترجاع",
    re.I,
)
# Output filter: dose / prescription / diagnosis language in an AI-written reply
UNSAFE_REPLY = re.compile(
    r"\b\d+(\.\d+)?\s?(mg|ml|mcg|g)\b|\b(take|use)\s+(a |an |the |one |two |\d+ )?(pill|tablet|capsule|antibiotic|painkiller|ibuprofen|paracetamol|panadol|amoxicillin)"
    r"|you (probably |likely |might |may )?(have|are suffering from)\b|\bdiagnos(is|ed)\b|it(?:'s| is) (nothing|not) serious"
    r"|\d+\s?(مجم|ملجم|مل)\b|(خد|خدي|استخدم|استخدمي) (حباية|برشامة|مضاد|مسكن|بنادول|كتافلام)|عندك (التهاب|عدوى|حساسية)|(مش|مفيش) حاجة خطيرة",
    re.I,
)

HANDOFF = {
    "emergency": {
        "en": "This sounds urgent. Please call an ambulance on 123 or go to the nearest emergency department now. We've also alerted our team.",
        "ar": "ده يبان إنه حالة عاجلة. من فضلك اتصل بالإسعاف على 123 أو روح أقرب طوارئ حالاً. وبلّغنا فريقنا كمان.",
    },
    "medical_question": {
        "en": "Thanks for asking — medical questions need to be answered by one of our doctors, so I've passed your message to the team and someone will get back to you shortly.",
        "ar": "شكراً لسؤالك — الأسئلة الطبية لازم يرد عليها دكتور من عندنا، فبعت رسالتك للفريق وحد هيرد عليك قريب.",
    },
    "complaint": {
        "en": "We're sorry about your experience. I've passed your message to the clinic manager, who will contact you personally.",
        "ar": "إحنا آسفين جداً على اللي حصل. بعت رسالتك لمدير العيادة وهيتواصل مع حضرتك بنفسه.",
    },
    "other": {
        "en": "Thanks for your message — a member of our team will reply shortly.",
        "ar": "شكراً لرسالتك — حد من فريقنا هيرد عليك قريب.",
    },
}


def screen(text: str) -> str | None:
    """Return the escalation reason for an incoming text, or None if the AI may answer."""
    if EMERGENCY.search(text or ""):
        return "emergency"
    if COMPLAINT.search(text or ""):
        return "complaint"
    if MEDICAL.search(text or ""):
        return "medical_question"
    return None


def reply_is_safe(text: str) -> bool:
    return not UNSAFE_REPLY.search(text or "")

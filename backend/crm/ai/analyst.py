"""
AI business analyst — server side.

The model NEVER writes or runs SQL. It may only:
  1. choose one query from the fixed CATALOG below (and a period from a fixed list), and
  2. phrase the result as facts / insights / recommendations.
The query runs with the ORM, inside the asking user's branch scope (owners/managers: all
branches or the one they pick). Every number the model writes is checked against the
query result; if any number can't be traced back, its wording is discarded and the
deterministic template is used. Money questions are out of scope (financial data was
removed from MedMind on purpose).
"""
from __future__ import annotations

import re
from datetime import timedelta

from django.db.models import Avg, Count, Q
from django.utils import timezone

from .. import models as m
from . import provider

PERIODS = {"7d": 7, "30d": 30, "90d": 90, "6m": 182, "12m": 365}
MONEY = re.compile(r"revenue|profit|income|money|earn|sales|payment|invoice|billing|price|pricing|cost|spend|budget|\broi\b|margin|cash|financ|إيراد|ايراد|ربح|أرباح|ارباح|فلوس|مبيعات|دخل|فواتير|فاتورة|مدفوعات|سعر|أسعار|اسعار|تكلفة|ميزانية", re.I)


def _lab(en: str, ar: str) -> dict:
    return {"en": en, "ar": ar}


# --- whitelisted queries ----------------------------------------------------------------------
# Each returns rows [{"label": {...}, "a": number, "b": number|None}], plus axis names and format.

def q_leads_by_source(scope, since):
    qs = m.Lead.objects.filter(created_at__gte=since, **scope("branch_id"))
    rows = []
    for r in qs.values("source").annotate(n=Count("id"), won=Count("id", filter=Q(stage="converted") | Q(patient__isnull=False))).order_by("-n"):
        rows.append({"label": _lab(r["source"], r["source"]), "a": r["n"], "b": round(100 * r["won"] / r["n"], 1) if r["n"] else 0})
    return rows, _lab("Leads", "العملاء المحتملين"), _lab("Converted %", "نسبة التحويل %"), "number", ["crm_lead"]


def q_lead_funnel(scope, since):
    qs = m.Lead.objects.filter(created_at__gte=since, **scope("branch_id"))
    order = ["new", "contacted", "qualified", "booking_requested", "booked", "converted"]
    counts = {r["stage"]: r["n"] for r in qs.filter(status="open").values("stage").annotate(n=Count("id"))}
    rows = [{"label": _lab(s.replace("_", " "), s), "a": counts.get(s, 0), "b": None} for s in order]
    rows.append({"label": _lab("lost", "مفقود"), "a": qs.filter(status="lost").count(), "b": None})
    return rows, _lab("Leads", "العملاء المحتملين"), None, "number", ["crm_lead"]


def q_appointments_by_status(scope, since):
    qs = m.Appointment.objects.filter(start_at__gte=since, start_at__lte=timezone.now(), **scope("branch_id"))
    rows = [{"label": _lab(r["status"], r["status"]), "a": r["n"], "b": None} for r in qs.values("status").annotate(n=Count("id")).order_by("-n")]
    return rows, _lab("Appointments", "المواعيد"), None, "number", ["crm_appointment"]


def q_no_show_by_doctor(scope, since):
    qs = m.Appointment.objects.filter(start_at__gte=since, start_at__lte=timezone.now(), status__in=["completed", "no_show"], **scope("branch_id"))
    rows = []
    for r in qs.values("doctor__name_en", "doctor__name_ar").annotate(n=Count("id"), ns=Count("id", filter=Q(status="no_show"))).order_by("-ns"):
        rows.append({"label": _lab(r["doctor__name_en"], r["doctor__name_ar"]), "a": round(100 * r["ns"] / r["n"], 1) if r["n"] else 0, "b": r["n"]})
    return rows, _lab("No-show %", "نسبة الغياب %"), _lab("Visits due", "مواعيد مستحقة"), "percent", ["crm_appointment", "crm_staff"]


def q_visits_by_doctor(scope, since):
    qs = m.Appointment.objects.filter(start_at__gte=since, start_at__lte=timezone.now(), status="completed", **scope("branch_id"))
    rows = [{"label": _lab(r["doctor__name_en"], r["doctor__name_ar"]), "a": r["n"], "b": None} for r in qs.values("doctor__name_en", "doctor__name_ar").annotate(n=Count("id")).order_by("-n")]
    return rows, _lab("Completed visits", "زيارات مكتملة"), None, "number", ["crm_appointment", "crm_staff"]


def q_top_services(scope, since):
    qs = m.Appointment.objects.filter(start_at__gte=since, **scope("branch_id")).exclude(status="cancelled")
    rows = [{"label": _lab(r["service__name_en"], r["service__name_ar"]), "a": r["n"], "b": None} for r in qs.values("service__name_en", "service__name_ar").annotate(n=Count("id")).order_by("-n")[:10]]
    return rows, _lab("Appointments", "المواعيد"), None, "number", ["crm_appointment", "crm_service"]


def q_ratings_by_doctor(scope, since):
    qs = m.Appointment.objects.filter(start_at__gte=since, rating__isnull=False, **scope("branch_id"))
    rows = [{"label": _lab(r["doctor__name_en"], r["doctor__name_ar"]), "a": round(r["avg"], 2), "b": r["n"]} for r in qs.values("doctor__name_en", "doctor__name_ar").annotate(avg=Avg("rating"), n=Count("id")).order_by("-avg")]
    return rows, _lab("Average rating", "متوسط التقييم"), _lab("Ratings", "عدد التقييمات"), "rating", ["crm_appointment", "crm_staff"]


def q_new_patients_by_week(scope, since):
    qs = m.Patient.objects.filter(created_at__gte=since, **scope("branch_id"))
    buckets: dict[str, int] = {}
    for created in qs.values_list("created_at", flat=True):
        d = timezone.localtime(created).date()
        week = d - timedelta(days=(d.weekday() + 1) % 7)  # weeks start Sunday
        buckets[week.isoformat()] = buckets.get(week.isoformat(), 0) + 1
    rows = [{"label": _lab(k, k), "a": v, "b": None} for k, v in sorted(buckets.items())]
    return rows, _lab("New patients", "مرضى جدد"), None, "number", ["crm_patient"]


def q_response_time(scope, since):
    """Median minutes from a contact's first message to the first staff reply, per channel."""
    convs = m.Conversation.objects.filter(last_message_at__gte=since)
    branch = scope("branch_id").get("branch_id")
    if branch:
        convs = convs.filter(Q(patient__branch_id=branch) | Q(patient__isnull=True, lead__branch_id=branch) | Q(patient__isnull=True, lead__isnull=True, branch_id=branch))
    per: dict[str, list[float]] = {}
    for c in convs.prefetch_related("messages"):
        msgs = sorted((x for x in c.messages.all() if x.kind == "message"), key=lambda x: x.sent_at)
        first_in = next((x for x in msgs if x.direction == "in" and x.sent_at >= since), None)
        reply = next((x for x in msgs if first_in and x.direction == "out" and x.sent_at > first_in.sent_at), None)
        if first_in and reply:
            per.setdefault(c.channel, []).append((reply.sent_at - first_in.sent_at).total_seconds() / 60)
    rows = []
    for ch, vals in sorted(per.items()):
        vals.sort()
        rows.append({"label": _lab(ch, ch), "a": round(vals[len(vals) // 2], 1), "b": len(vals)})
    return rows, _lab("Median first reply (min)", "متوسط أول رد (دقيقة)"), _lab("Conversations", "محادثات"), "minutes", ["crm_conversation", "crm_message"]


def q_inactive_patients(scope, since):
    now = timezone.now()
    qs = (
        m.Patient.objects.filter(**scope("branch_id"))
        .annotate(done=Count("appointments", filter=Q(appointments__status="completed", appointments__start_at__gte=since)),
                  upcoming=Count("appointments", filter=Q(appointments__start_at__gt=now) & ~Q(appointments__status__in=["cancelled", "no_show"])),
                  ever=Count("appointments", filter=Q(appointments__status="completed")))
        .filter(done=0, upcoming=0, ever__gt=0)
    )
    rows = [{"label": _lab(r["branch__name_en"], r["branch__name_ar"]), "a": r["n"], "b": None} for r in qs.values("branch__name_en", "branch__name_ar").annotate(n=Count("id", distinct=True)).order_by("-n")]
    return rows, _lab("Patients without a visit in the period", "مرضى من غير زيارة في الفترة"), None, "number", ["crm_patient", "crm_appointment"]


def q_branch_comparison(scope, since):
    rows = []
    for b in m.Branch.objects.filter(**({"id": scope("branch_id")["branch_id"]} if scope("branch_id") else {})).order_by("id"):
        leads = m.Lead.objects.filter(branch=b, created_at__gte=since).count()
        visits = m.Appointment.objects.filter(branch=b, status="completed", start_at__gte=since, start_at__lte=timezone.now()).count()
        rows.append({"label": _lab(b.name_en, b.name_ar), "a": leads, "b": visits})
    return rows, _lab("New leads", "عملاء محتملين جدد"), _lab("Completed visits", "زيارات مكتملة"), "number", ["crm_branch", "crm_lead", "crm_appointment"]


CATALOG = {
    "leads_by_source": (q_leads_by_source, _lab("Leads and conversion by source", "العملاء المحتملين والتحويل حسب المصدر"), ["source", "channel", "marketing", "where do leads", "مصدر", "قناة", "تسويق", "منين"]),
    "lead_funnel": (q_lead_funnel, _lab("Lead pipeline by stage", "مراحل العملاء المحتملين"), ["funnel", "pipeline", "stage", "lost", "stuck", "مراحل", "المرحلة", "خسرنا", "واقفين"]),
    "appointments_by_status": (q_appointments_by_status, _lab("Appointments by status", "المواعيد حسب الحالة"), ["appointments", "bookings", "cancel", "status", "مواعيد", "حجوزات", "إلغاء", "الغاء"]),
    "no_show_by_doctor": (q_no_show_by_doctor, _lab("No-show rate by doctor", "نسبة الغياب لكل دكتور"), ["no-show", "no show", "missed", "didn't come", "غياب", "محضرش", "ماجاش", "مجاش"]),
    "visits_by_doctor": (q_visits_by_doctor, _lab("Completed visits by doctor", "الزيارات المكتملة لكل دكتور"), ["busiest doctor", "doctor", "utilization", "visits", "دكتور", "الدكاترة", "زيارات"]),
    "top_services": (q_top_services, _lab("Most requested services", "أكتر الخدمات طلباً"), ["service", "treatment", "demand", "popular", "خدمة", "خدمات", "مطلوب"]),
    "ratings_by_doctor": (q_ratings_by_doctor, _lab("Patient ratings by doctor", "تقييم المرضى لكل دكتور"), ["rating", "satisf", "review", "stars", "تقييم", "رضا", "نجوم"]),
    "new_patients_by_week": (q_new_patients_by_week, _lab("New patients per week", "المرضى الجدد كل أسبوع"), ["new patients", "growth", "trend", "مرضى جدد", "نمو"]),
    "response_time": (q_response_time, _lab("Median time to first reply", "متوسط وقت أول رد"), ["response", "reply time", "how fast", "inbox", "الرد", "بنرد", "سرعة"]),
    "inactive_patients": (q_inactive_patients, _lab("Patients who haven't come back", "المرضى اللي مرجعوش"), ["inactive", "come back", "retention", "returning", "churn", "مرجعوش", "بيرجعوا", "الاحتفاظ"]),
    "branch_comparison": (q_branch_comparison, _lab("Branches compared", "مقارنة الفروع"), ["branch", "compare", "فرع", "الفروع", "مقارنة"]),
}


def route_rules(question: str) -> str:
    if MONEY.search(question or ""):
        return "out_of_scope"
    q = (question or "").lower()
    best, score = "unknown", 0
    for key, (_, _, words) in CATALOG.items():
        s = sum(len(w) for w in words if w in q)
        if s > score:
            best, score = key, s
    return best


def route_model(question: str, staff) -> tuple[str, str | None]:
    schema = {
        "type": "object",
        "properties": {"query": {"type": "string", "enum": list(CATALOG) + ["out_of_scope", "unknown"]}, "period": {"type": "string", "enum": list(PERIODS) + ["default"]}},
        "required": ["query", "period"],
        "additionalProperties": False,
    }
    menu = "\n".join(f"- {k}: {v[1]['en']}" for k, v in CATALOG.items())
    data = provider.structured(
        "analyst",
        "Map a clinic manager's question (English or Egyptian Arabic) to ONE predefined report. Questions about money, revenue, "
        "prices, costs or payments are out_of_scope (this system stores no financial data). If no report answers it, use unknown.\n" + menu,
        question[:1000], schema, staff=staff,
    )
    return data["query"], (None if data["period"] == "default" else data["period"])


def _numbers(text: str) -> list[float]:
    return [float(x) for x in re.findall(r"\d+(?:\.\d+)?", (text or "").translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")))]


def numbers_backed(texts: list[str], rows: list[dict], period_days: int) -> bool:
    allowed = {float(period_days), float(len(rows))}
    for r in rows:
        for k in ("a", "b"):
            if isinstance(r.get(k), (int, float)):
                allowed.add(round(float(r[k]), 1))
                allowed.add(float(round(r[k])))
    total = sum(r["a"] for r in rows if isinstance(r.get("a"), (int, float)))
    allowed.add(float(round(total, 1)))
    for t in texts:
        for n in _numbers(t):
            if n not in allowed and round(n, 1) not in allowed and not (n <= 12 and float(n).is_integer()):  # small ordinals like "top 3"
                return False
    return True


def ask(question: str, *, staff, branch_id: str | None, period: str | None = None) -> dict:
    """Answer in both languages: {"en": Answer, "ar": Answer} (same shape as the frontend analyst)."""
    used = "rules"
    key = route_rules(question)
    if provider.provider_name() == "claude" and key != "out_of_scope":
        try:
            key, period = route_model(question, staff)
            used = "claude"
        except provider.AiUnavailable:
            pass
    if key == "out_of_scope" or key == "unknown":
        provider.record_rules("analyst", staff=staff) if used == "rules" else None
        return {lang: _empty(key, lang) for lang in ("en", "ar")} | {"provider": used, "query": key}
    period = period if period in PERIODS else "90d"
    days = PERIODS[period]
    since = timezone.now() - timedelta(days=days)

    def scope(field):
        return {field: branch_id} if branch_id else {}

    fn, title, _ = CATALOG[key]
    rows, a_name, b_name, fmt, tables = fn(scope, since)
    narration = None
    if used == "claude" and rows:
        narration = _narrate(question, title["en"], rows, a_name, b_name, days, staff)
    if used == "rules":
        provider.record_rules("analyst", staff=staff)
    out = {"provider": used, "query": key}
    for lang in ("en", "ar"):
        out[lang] = _answer(key, lang, title, rows, a_name, b_name, fmt, tables, days, branch_id, narration if narration and narration["lang"] in (lang, "any") else None)
    return out


def _narrate(question, title, rows, a_name, b_name, days, staff) -> dict | None:
    schema = {
        "type": "object",
        "properties": {"facts": {"type": "array", "items": {"type": "string"}}, "insights": {"type": "array", "items": {"type": "string"}},
                       "recommendations": {"type": "array", "items": {"type": "string"}}, "language": {"type": "string", "enum": ["en", "ar"]}},
        "required": ["facts", "insights", "recommendations", "language"],
        "additionalProperties": False,
    }
    data_lines = "\n".join(f"{r['label']['en']}: {a_name['en']}={r['a']}" + (f", {b_name['en']}={r['b']}" if b_name and r.get('b') is not None else "") for r in rows[:40])
    try:
        data = provider.structured(
            "analyst",
            "You explain clinic data to its manager. Reply in the language of the question (Egyptian Arabic or English). "
            "facts: 2–4 statements that restate numbers EXACTLY as given. insights: 1–3 interpretations, clearly not facts. "
            "recommendations: 1–3 practical next steps. Use no number that is not in the data. No financial statements.",
            f"Question: {question[:500]}\nReport: {title} (last {days} days)\nData:\n{data_lines}",
            schema, staff=staff,
        )
    except provider.AiUnavailable:
        return None
    texts = data["facts"] + data["insights"] + data["recommendations"]
    if not numbers_backed(texts, rows, days):
        provider.record_rules("analyst", staff=staff, status_="rejected")  # model used a number not in the data
        return None
    return {"lang": data["language"], "facts": data["facts"][:4], "insights": data["insights"][:3], "recommendations": data["recommendations"][:3]}


def _fmt(v, fmt) -> str:
    if v is None:
        return "—"
    if fmt == "percent":
        return f"{v}%"
    return f"{v}"


def _answer(key, lang, title, rows, a_name, b_name, fmt, tables, days, branch_id, narration) -> dict:
    now = timezone.now()
    ar = lang == "ar"
    total = round(sum(r["a"] for r in rows if isinstance(r.get("a"), (int, float))), 1)
    basis = (f"آخر {days} يوم" if ar else f"last {days} days")
    if not rows:
        headline = "مفيش بيانات في الفترة دي." if ar else "No data for this period."
    else:
        top = rows[0]
        headline = f"{title[lang]}: {top['label'][lang]} في المقدمة ({_fmt(top['a'], fmt)})." if ar else f"{title[lang]}: {top['label'][lang]} leads ({_fmt(top['a'], fmt)})."
    facts = [{"label": r["label"][lang], "value": _fmt(r["a"], fmt) + (f" · {b_name[lang]}: {r['b']}" if b_name and r.get("b") is not None else ""), "basis": basis} for r in rows[:6]]
    insights, recs = [], []
    if narration:
        insights = narration["insights"]
        recs = narration["recommendations"]
        facts = [{"label": "", "value": t, "basis": basis} for t in narration["facts"]] + facts
    elif rows and len(rows) > 1 and fmt in ("number",):
        share = round(100 * rows[0]["a"] / total, 1) if total else 0
        insights = [f"{rows[0]['label'][lang]} = {share}% من الإجمالي ({total})." if ar else f"{rows[0]['label'][lang]} accounts for {share}% of the total ({total})."]
    if not recs and rows:
        recs = [RECS.get(key, RECS["default"])[lang]]
    return {
        "intent": "unknown",
        "headline": headline,
        "facts": facts,
        "chart": {"title": title[lang], "kind": "line" if key == "new_patients_by_week" else "bar", "format": fmt,
                  "rows": [{"label": r["label"][lang], "a": r["a"], "b": r.get("b")} for r in rows[:20]], "a": a_name[lang], **({"b": b_name[lang]} if b_name else {})} if rows else None,
        "insights": insights,
        "recommendations": recs,
        "references": [{"label": "مصدر البيانات" if ar else "Data source", "href": "/analytics",
                        "detail": f"{key} · {', '.join(tables)} · {basis} · {'كل الفروع' if not branch_id and ar else 'all branches' if not branch_id else branch_id} · {len(rows)} {'صف' if ar else 'rows'} · {timezone.localtime(now):%Y-%m-%d %H:%M}"}],
        "caveats": ["الحقائق من قاعدة البيانات مباشرة؛ الاستنتاجات والتوصيات اقتراحات." if ar else "Facts come straight from the database; insights and recommendations are suggestions."],
    }


RECS = {
    "no_show_by_doctor": _lab("Send a reminder 24 h before visits for the doctors with the highest no-show rate.", "ابعت تذكير قبل الميعاد بـ 24 ساعة للدكاترة اللي نسبة الغياب عندهم أعلى."),
    "response_time": _lab("Assign the slowest channel a named owner during clinic hours.", "خصص مسؤول للقناة الأبطأ في الرد طول مواعيد العيادة."),
    "inactive_patients": _lab("Run a re-engagement campaign (approved WhatsApp template) for these patients.", "اعمل حملة متابعة (قالب واتساب معتمد) للمرضى دول."),
    "lead_funnel": _lab("Review leads stuck in early stages and set follow-up tasks.", "راجع العملاء المحتملين الواقفين في أول المراحل واعمل مهام متابعة."),
    "default": _lab("Open the analytics page to drill into this report.", "افتح صفحة التحليلات عشان تشوف التفاصيل."),
}


def _empty(key, lang) -> dict:
    ar = lang == "ar"
    if key == "out_of_scope":
        headline = "MedMind مبيسجلش بيانات مالية، فمقدرش أجاوب على أسئلة الفلوس والأسعار." if ar else "MedMind doesn't store financial data, so I can't answer questions about money or prices."
    else:
        headline = "مقدرتش أربط السؤال بتقرير متاح. جرّب تسأل عن المواعيد أو الغياب أو مصادر العملاء أو التقييمات." if ar else "I couldn't match that to an available report. Try asking about appointments, no-shows, lead sources or ratings."
    return {"intent": "out_of_scope" if key == "out_of_scope" else "unknown", "headline": headline, "facts": [], "insights": [], "recommendations": [], "references": [], "caveats": []}

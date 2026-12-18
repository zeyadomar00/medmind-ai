"""
GET /api/dashboard/ — a straight port of src/lib/mock-api/handlers/dashboard.ts.

Computed in Python over the branch's rows: fine at clinic scale (thousands of
rows). Move the heavy aggregates to SQL / a nightly cache if it ever grows.
"""
from collections import Counter
from datetime import datetime, timedelta

from django.db.models import Q
from django.utils import timezone

from .. import models as m
from ..api import present

DAY = timedelta(days=1)
PIPELINE = ["new", "contacted", "qualified", "booking_requested", "booked", "converted"]
SOURCES = ["whatsapp", "instagram", "facebook", "google", "website", "referral", "walk_in"]


def sod(t: datetime) -> datetime:
    return timezone.localtime(t).replace(hour=0, minute=0, second=0, microsecond=0)


def pct_change(cur: float, prev: float):
    if prev == 0:
        return 0 if cur == 0 else None
    return (cur - prev) / prev * 100


def inr(t, a, b) -> bool:
    return t is not None and a <= t < b


def retention_at(visits: list[tuple[str, datetime]], at: datetime) -> float:
    """
    90-day patient retention measured at `at`: of the patients seen (completed
    visit) 90–180 days earlier, the share seen again in the last 90 days.
    Same definition as the frontend (dashboard KPI + Analytics).
    """
    base, recent = set(), set()
    for pid, t in visits:
        if inr(t, at - 180 * DAY, at - 90 * DAY):
            base.add(pid)
        elif inr(t, at - 90 * DAY, at):
            recent.add(pid)
    return len(base & recent) / len(base) * 100 if base else 0


def build_buckets(period: str, now: datetime):
    end = sod(now) + DAY
    buckets = []
    if period == "6m":
        d = sod(now).replace(day=1)
        for _ in range(5):
            d = (d - DAY).replace(day=1)
        for _ in range(6):
            nxt = (d + timedelta(days=32)).replace(day=1)
            buckets.append((d, min(nxt, end), "month"))
            d = nxt
    elif period == "90d":
        start = end - 91 * DAY
        buckets = [(start + i * 7 * DAY, start + (i + 1) * 7 * DAY, "week") for i in range(13)]
    else:
        days = 7 if period == "7d" else 30
        start = end - days * DAY
        buckets = [(start + i * DAY, start + (i + 1) * DAY, "day") for i in range(days)]
    return buckets, buckets[0][0], end


def compute(period: str, branch_id: str | None, now: datetime | None = None) -> dict:
    now = now or timezone.now()
    bf = (lambda f: Q(**{f: branch_id})) if branch_id else (lambda f: Q())

    leads = list(m.Lead.objects.filter(bf("branch_id")).select_related("service"))
    patients = list(m.Patient.objects.filter(bf("branch_id")))
    appts = list(m.Appointment.objects.filter(bf("branch_id")))
    task_q = (Q(patient__branch_id=branch_id) | Q(patient__isnull=True, lead__branch_id=branch_id)) if branch_id else Q()
    tasks = list(m.Task.objects.filter(task_q).select_related("patient", "lead"))

    buckets, start, end = build_buckets(period, now)
    span = end - start
    prev_start, prev_end = start - span, start

    def count_in(rows, get, a, b):
        return sum(1 for x in rows if inr(get(x), a, b))


    lc = lambda l: l.created_at  # noqa: E731
    lv = lambda l: l.converted_at  # noqa: E731
    pc = lambda p: p.created_at  # noqa: E731
    at = lambda a: a.start_at  # noqa: E731
    completed = [a for a in appts if a.status == "completed"]
    no_shows = [a for a in appts if a.status == "no_show"]
    cancelled = [a for a in appts if a.status == "cancelled"]
    visits = [(a.patient_id, a.start_at) for a in completed]

    new_leads, prev_new_leads = count_in(leads, lc, start, end), count_in(leads, lc, prev_start, prev_end)
    conv, prev_conv = count_in(leads, lv, start, end), count_in(leads, lv, prev_start, prev_end)
    conv_rate = conv / new_leads * 100 if new_leads else 0
    prev_conv_rate = prev_conv / prev_new_leads * 100 if prev_new_leads else 0
    total_leads = sum(1 for l in leads if l.created_at < end)
    prev_total_leads = sum(1 for l in leads if l.created_at < prev_end)
    total_patients = sum(1 for p in patients if p.created_at < end)
    prev_total_patients = sum(1 for p in patients if p.created_at < prev_end)
    new_patients, prev_new_patients = count_in(patients, pc, start, end), count_in(patients, pc, prev_start, prev_end)
    # Measured at the end of each period (capped at now — the future has no visits yet)
    retention = retention_at(visits, min(end, now))
    prev_retention = retention_at(visits, prev_end)

    today0 = sod(now)
    active = [a for a in appts if a.status != "cancelled"]
    today_appts = [a for a in active if inr(a.start_at, today0, today0 + DAY)]
    last_week_same_day = sum(1 for a in active if inr(a.start_at, today0 - 7 * DAY, today0 - 6 * DAY))
    last7 = [sum(1 for a in active if inr(a.start_at, today0 - (6 - i) * DAY, today0 - (5 - i) * DAY)) for i in range(7)]

    end_of_today = today0 + DAY
    due_now = sum(1 for t in tasks if t.status == "open" and t.due_at < end_of_today)
    ref = end_of_today - 7 * DAY
    due_last_week = sum(1 for t in tasks if t.created_at < ref and t.due_at < ref and (t.status == "open" or (t.completed_at and t.completed_at > ref)))
    due_trend = [sum(1 for t in tasks if inr(t.due_at, today0 - (6 - i) * DAY, today0 - (5 - i) * DAY)) for i in range(7)]

    per = lambda fn: [fn(b) for b in buckets]  # noqa: E731
    cum_leads = per(lambda b: sum(1 for l in leads if l.created_at < b[1]))
    cum_patients = per(lambda b: sum(1 for p in patients if p.created_at < b[1]))
    leads_pb = per(lambda b: count_in(leads, lc, b[0], b[1]))
    conv_pb = per(lambda b: count_in(leads, lv, b[0], b[1]))
    visits_pb = per(lambda b: count_in(completed, at, b[0], b[1]))
    prev_visits_pb = per(lambda b: count_in(completed, at, b[0] - span, b[1] - span))
    no_show_pb = per(lambda b: count_in(no_shows, at, b[0], b[1]))
    cancelled_pb = per(lambda b: count_in(cancelled, at, b[0], b[1]))
    retention_pb = per(lambda b: retention_at(visits, min(b[1], now)))
    new_pat_pb = per(lambda b: count_in(patients, pc, b[0], b[1]))
    conv_rate_pb = [conv_pb[i] / n * 100 if n else 0 for i, n in enumerate(leads_pb)]

    kpis = [
        {"key": "total_leads", "value": total_leads, "previous": prev_total_leads, "changePct": pct_change(total_leads, prev_total_leads), "format": "number", "trend": cum_leads, "comparison": "period_end"},
        {"key": "new_leads", "value": new_leads, "previous": prev_new_leads, "changePct": pct_change(new_leads, prev_new_leads), "format": "number", "trend": leads_pb, "comparison": "period"},
        {"key": "conversion_rate", "value": conv_rate, "previous": prev_conv_rate, "changePct": conv_rate - prev_conv_rate, "format": "percent", "trend": conv_rate_pb, "comparison": "period"},
        {"key": "retention_rate", "value": retention, "previous": prev_retention, "changePct": retention - prev_retention, "format": "percent", "trend": retention_pb, "comparison": "period"},
        {"key": "total_patients", "value": total_patients, "previous": prev_total_patients, "changePct": pct_change(total_patients, prev_total_patients), "format": "number", "trend": cum_patients, "comparison": "period_end"},
        {"key": "new_patients", "value": new_patients, "previous": prev_new_patients, "changePct": pct_change(new_patients, prev_new_patients), "format": "number", "trend": new_pat_pb, "comparison": "period"},
        {"key": "today_appointments", "value": len(today_appts), "previous": last_week_same_day, "changePct": pct_change(len(today_appts), last_week_same_day), "format": "number", "trend": last7, "comparison": "last_week_same_day"},
        {"key": "followups_due", "value": due_now, "previous": due_last_week, "changePct": pct_change(due_now, due_last_week), "format": "number", "lowerIsBetter": True, "trend": due_trend, "comparison": "last_week_same_day"},
    ]

    series = [
        {
            "start": present.iso(b[0]), "granularity": b[2], "leads": leads_pb[i], "converted": conv_pb[i],
            "visits": visits_pb[i], "previousVisits": prev_visits_pb[i], "noShows": no_show_pb[i], "cancelled": cancelled_pb[i],
        }
        for i, b in enumerate(buckets)
    ]

    cohort = [l for l in leads if inr(l.created_at, start, end)]
    funnel = [{"stage": s, "count": sum(1 for l in cohort if PIPELINE.index(l.stage) >= i), "pctOfTop": 0, "stepRate": None} for i, s in enumerate(PIPELINE)]
    for i, f in enumerate(funnel):
        f["pctOfTop"] = f["count"] / funnel[0]["count"] * 100 if funnel[0]["count"] else 0
        f["stepRate"] = None if i == 0 else (f["count"] / funnel[i - 1]["count"] * 100 if funnel[i - 1]["count"] else 0)

    sources = []
    for s in SOURCES:
        group = [l for l in cohort if l.source == s]
        converted = sum(1 for l in group if l.stage == "converted")
        sources.append({"source": s, "leads": len(group), "converted": converted, "conversionRate": converted / len(group) * 100 if group else 0, "share": len(group) / len(cohort) * 100 if cohort else 0})
    sources.sort(key=lambda x: -x["leads"])

    status_today = dict(Counter(a.status for a in appts if inr(a.start_at, today0, today0 + DAY)))

    act_q = (Q(patient__branch_id=branch_id) | Q(patient__isnull=True, lead__branch_id=branch_id)) if branch_id else Q()
    today_activity = [
        present.activity_item(a)
        for a in m.Activity.objects.filter(act_q, at__gte=today0, at__lte=now).exclude(type="assigned").select_related("patient", "lead", "actor").order_by("-at")[:14]
    ]
    conv_q = (Q(patient__branch_id=branch_id) | Q(patient__isnull=True, lead__branch_id=branch_id)) if branch_id else Q()
    recent_convs = [
        present.conversation_summary(c)
        for c in m.Conversation.objects.filter(conv_q).exclude(state="resolved").select_related("patient", "lead").prefetch_related("messages").order_by("-last_message_at")[:6]
    ]
    recent_leads = [present.lead(l) for l in sorted(leads, key=lambda l: l.created_at, reverse=True)[:6]]
    upcoming = [
        present.appointment_item(a)
        for a in m.Appointment.objects.filter(bf("branch_id"), start_at__gt=now - timedelta(hours=3))
        .exclude(status__in=["cancelled", "completed", "no_show"])
        .select_related("patient", "doctor", "service")
        .order_by("start_at")[:12]
        if a.start_at + timedelta(minutes=a.duration_min) > now
    ][:6]
    follow_ups = [present.task_item(t, now) for t in sorted((t for t in tasks if t.status == "open" and t.due_at < end_of_today + DAY), key=lambda t: t.due_at)[:7]]

    return {
        "period": period,
        "range": {"start": present.iso(start), "end": present.iso(end), "prevStart": present.iso(prev_start), "prevEnd": present.iso(prev_end)},
        "kpis": kpis,
        "series": series,
        "funnel": funnel,
        "sources": sources,
        "appointmentStatusToday": status_today,
        "todayActivity": today_activity,
        "recentConversations": recent_convs,
        "recentLeads": recent_leads,
        "upcomingAppointments": upcoming,
        "followUps": follow_ups,
        "insights": insights(leads, appts, branch_id, now),
    }


def insights(leads, appts, branch_id, now) -> list[dict]:
    out = []
    d30, d60 = now - 30 * DAY, now - 60 * DAY

    best = None
    for s in SOURCES:
        cur = sum(1 for l in leads if l.source == s and inr(l.converted_at, d30, now))
        prev = sum(1 for l in leads if l.source == s and inr(l.converted_at, d60, d30))
        if cur >= 4 and prev >= 2:
            pct = (cur - prev) / prev * 100
            if not best or cur - prev > best["cur"] - best["prev"]:
                best = {"source": s, "pct": pct, "cur": cur, "prev": prev}
    if best and best["pct"] > 0:
        out.append({"id": "ins_source", "type": "source_growth", "tone": "positive", "params": {"source": best["source"], "pct": round(best["pct"]), "cur": best["cur"], "prev": best["prev"]},
                    "basis": {"metric": "converted_leads", "sampleSize": best["cur"] + best["prev"], "window": "60d"}, "href": "/leads"})

    waiting = [l for l in leads if l.status == "open" and l.follow_up_at and l.follow_up_at <= now and l.stage not in ("booked", "converted")]
    if waiting:
        out.append({"id": "ins_backlog", "type": "followup_backlog", "tone": "warning", "params": {"count": len(waiting)},
                    "basis": {"metric": "open_leads", "sampleSize": sum(1 for l in leads if l.status == "open"), "window": "now"}, "href": "/leads"})

    # Doctor whose patient ratings fell clearly below the clinic average (last 30 days)
    rated = [a for a in appts if a.rating is not None and inr(a.start_at, d30, now)]
    if len(rated) >= 20:
        clinic_avg = sum(a.rating for a in rated) / len(rated)
        by_doc: dict[str, list[int]] = {}
        for a in rated:
            by_doc.setdefault(a.doctor_id, []).append(a.rating)
        eligible = [(doc, sum(r) / len(r)) for doc, r in by_doc.items() if len(r) >= 8]
        if eligible:
            doc, avg_r = min(eligible, key=lambda x: x[1])
            if clinic_avg - avg_r >= 0.35:
                out.append({"id": "ins_satisfaction", "type": "satisfaction_drop", "tone": "warning", "params": {"doctorId": doc, "rating": round(avg_r, 1), "clinicAvg": round(clinic_avg, 1)},
                            "basis": {"metric": "ratings", "sampleSize": len(rated), "window": "30d"}, "href": "/analytics?section=experience"})

    past = [a for a in appts if inr(a.start_at, now - 90 * DAY, now)]
    by_dow = [[0, 0] for _ in range(7)]  # JS weekday order: 0 = Sunday
    for a in past:
        d = (timezone.localtime(a.start_at).weekday() + 1) % 7
        by_dow[d][0] += 1
        if a.status == "cancelled":
            by_dow[d][1] += 1
    avg = sum(x[1] for x in by_dow) / len(past) * 100 if past else 0
    worst, worst_rate = -1, 0
    for i, (total, cancelled) in enumerate(by_dow):
        r = cancelled / total * 100 if total >= 8 else 0
        if r > worst_rate:
            worst, worst_rate = i, r
    if worst >= 0:
        out.append({"id": "ins_cancel", "type": "cancellation_weekday", "tone": "warning", "params": {"day": worst, "rate": round(worst_rate), "avg": round(avg)},
                    "basis": {"metric": "appointments", "sampleSize": len(past), "window": "90d"}})

    doctors = list(m.Staff.objects.filter(role="doctor", **({"branch_id": branch_id} if branch_id else {})))
    start = sod(now) + DAY
    utils, idle, analysed = [], None, 0
    for doc in doctors:
        booked = 0
        for a in appts:
            if a.doctor_id != doc.id or a.status == "cancelled" or not inr(a.start_at, start, start + 7 * DAY):
                continue
            if timezone.localtime(a.start_at).hour >= 14:
                booked += a.duration_min
                analysed += 1
        util = min(100, booked / (3 * 5 * 60) * 100)
        utils.append(util)
        if idle is None or util < idle[1]:
            idle = (doc.id, util)
    if idle and len(utils) > 1:
        out.append({"id": "ins_capacity", "type": "doctor_capacity", "tone": "opportunity",
                    "params": {"doctorId": idle[0], "unused": round(100 - idle[1]), "avgUnused": round(100 - sum(utils) / len(utils))},
                    "basis": {"metric": "scheduled_minutes", "sampleSize": analysed, "window": "next_7d"}})

    def ns_rate(a, b):
        rows = [x for x in appts if inr(x.start_at, a, b) and x.status in ("completed", "no_show")]
        return (sum(1 for x in rows if x.status == "no_show") / len(rows) * 100 if rows else 0), len(rows)

    cur, n1 = ns_rate(d30, now)
    prev, n2 = ns_rate(now - 120 * DAY, d30)
    if cur > prev + 1:
        out.append({"id": "ins_noshow", "type": "no_show_trend", "tone": "warning", "params": {"cur": round(cur, 1), "prev": round(prev, 1)},
                    "basis": {"metric": "attended_or_no_show", "sampleSize": n1 + n2, "window": "120d"}})

    # Replies to patients getting slower (median minutes, last 14 days vs the 14 before)
    conv_q = (Q(conversation__patient__branch_id=branch_id) | Q(conversation__patient__isnull=True, conversation__lead__branch_id=branch_id)) if branch_id else Q()
    msgs = m.Message.objects.filter(conv_q, kind="message", sent_at__gte=now - 29 * DAY).order_by("conversation_id", "sent_at").values_list("conversation_id", "direction", "sent_at")
    replies, waiting_since, current = [], None, None
    for conv_id, direction, sent_at in msgs:
        if conv_id != current:
            current, waiting_since = conv_id, None
        if direction == "in":
            waiting_since = waiting_since or sent_at
        elif waiting_since is not None:
            replies.append((sent_at, (sent_at - waiting_since).total_seconds() / 60))
            waiting_since = None

    def median_in(a, b):
        xs = sorted(mins for t, mins in replies if inr(t, a, b))
        return (xs[len(xs) // 2] if xs else None), len(xs)

    cur_m, cur_n = median_in(now - 14 * DAY, now)
    prev_m, prev_n = median_in(now - 28 * DAY, now - 14 * DAY)
    if cur_m is not None and prev_m is not None and cur_n >= 10 and prev_n >= 10 and cur_m >= 10 and cur_m > prev_m * 1.25:
        out.append({"id": "ins_response", "type": "slow_response", "tone": "warning", "params": {"minutes": round(cur_m), "prevMinutes": round(prev_m)},
                    "basis": {"metric": "replies", "sampleSize": cur_n + prev_n, "window": "28d"}, "href": "/inbox"})

    lost = [l for l in leads if l.status == "lost" and inr(l.stage_changed_at, d60, now)]
    if len(lost) >= 5:
        reason, n = Counter(l.lost_reason for l in lost if l.lost_reason).most_common(1)[0]
        out.append({"id": "ins_lost", "type": "lost_reason", "tone": "opportunity", "params": {"reason": reason, "pct": round(n / len(lost) * 100)},
                    "basis": {"metric": "lost_leads", "sampleSize": len(lost), "window": "60d"}})
    return out

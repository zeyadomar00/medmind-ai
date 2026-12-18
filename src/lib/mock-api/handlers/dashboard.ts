/**
 * Emulates GET /api/dashboard/?period=&branch=
 * All numbers are computed from the demo dataset — nothing is hardcoded.
 */
import { PIPELINE_STAGES, type AppointmentStatus, type LeadSource, type LostReason } from "@/types";
import type { DashboardData, DashboardQuery, FunnelStep, Insight, Kpi, SeriesPoint, SourceStat } from "@/types/api";
import { delay, getDb } from "../db";
import {
  branchOfSubject,
  indexes,
  toActivityItem,
  toAppointmentItem,
  toConversationSummary,
  toLeadItem,
  toTaskItem,
} from "../derive";

const DAY = 86_400_000;
const sod = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
const pctChange = (cur: number, prev: number) => (prev === 0 ? (cur === 0 ? 0 : null) : ((cur - prev) / prev) * 100);
const inRange = (t: number, a: number, b: number) => t >= a && t < b;

/**
 * 90-day patient retention measured at time `at`: of the patients seen
 * (completed visit) 90–180 days earlier, the share who were seen again in
 * the last 90 days. Independent of the dashboard period, so it's comparable
 * across 7d / 30d / 6m views. Same definition as the backend and Analytics.
 */
export function retentionAt(visits: { patientId: string; t: number }[], at: number) {
  const base = new Set<string>();
  const recent = new Set<string>();
  for (const v of visits) {
    if (inRange(v.t, at - 180 * DAY, at - 90 * DAY)) base.add(v.patientId);
    else if (inRange(v.t, at - 90 * DAY, at)) recent.add(v.patientId);
  }
  let kept = 0;
  for (const id of base) if (recent.has(id)) kept++;
  return { rate: base.size ? (kept / base.size) * 100 : 0, base: base.size, kept };
}

interface Bucket {
  start: number;
  end: number;
  granularity: SeriesPoint["granularity"];
}

function buildBuckets(period: DashboardQuery["period"], now: number): { buckets: Bucket[]; start: number; end: number } {
  const end = sod(now) + DAY;
  const buckets: Bucket[] = [];
  if (period === "6m") {
    const d = new Date(now);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    d.setMonth(d.getMonth() - 5);
    for (let i = 0; i < 6; i++) {
      const s = d.getTime();
      d.setMonth(d.getMonth() + 1);
      buckets.push({ start: s, end: Math.min(d.getTime(), end), granularity: "month" });
    }
  } else if (period === "90d") {
    const start = end - 91 * DAY;
    for (let i = 0; i < 13; i++) buckets.push({ start: start + i * 7 * DAY, end: start + (i + 1) * 7 * DAY, granularity: "week" });
  } else {
    const days = period === "7d" ? 7 : 30;
    const start = end - days * DAY;
    for (let i = 0; i < days; i++) buckets.push({ start: start + i * DAY, end: start + (i + 1) * DAY, granularity: "day" });
  }
  return { buckets, start: buckets[0].start, end };
}

export function computeDashboard(q: DashboardQuery, now = Date.now()): DashboardData {
  const db = getDb();
  const ix = indexes(db);
  const branchOk = (b: string | null | undefined) => q.branchId === "all" || b === q.branchId;

  const leads = db.leads.filter((l) => branchOk(l.branchId));
  const patients = db.patients.filter((p) => branchOk(p.branchId));
  const appts = db.appointments.filter((a) => branchOk(a.branchId));
  const tasks = db.tasks.filter((t) => branchOk(branchOfSubject(ix, t.patientId, t.leadId)));

  const { buckets, start, end } = buildBuckets(q.period, now);
  const span = end - start;
  const prevStart = start - span;
  const prevEnd = start;

  const countIn = <T,>(arr: T[], get: (x: T) => number, a: number, b: number) => arr.reduce((n, x) => (inRange(get(x), a, b) ? n + 1 : n), 0);

  const leadCreated = (l: (typeof leads)[number]) => ms(l.createdAt);
  const leadConverted = (l: (typeof leads)[number]) => ms(l.convertedAt);
  const patientCreated = (p: (typeof patients)[number]) => ms(p.createdAt);
  const apptAt = (a: (typeof appts)[number]) => ms(a.startAt);
  const completed = appts.filter((a) => a.status === "completed");
  const noShows = appts.filter((a) => a.status === "no_show");
  const cancelledAppts = appts.filter((a) => a.status === "cancelled");
  const visits = completed.map((a) => ({ patientId: a.patientId, t: apptAt(a) }));

  /* ---------- KPIs ---------- */
  const newLeads = countIn(leads, leadCreated, start, end);
  const prevNewLeads = countIn(leads, leadCreated, prevStart, prevEnd);
  const conv = countIn(leads, leadConverted, start, end);
  const prevConv = countIn(leads, leadConverted, prevStart, prevEnd);
  const convRate = newLeads ? (conv / newLeads) * 100 : 0;
  const prevConvRate = prevNewLeads ? (prevConv / prevNewLeads) * 100 : 0;
  const totalLeads = leads.filter((l) => leadCreated(l) < end).length;
  const prevTotalLeads = leads.filter((l) => leadCreated(l) < prevEnd).length;
  const totalPatients = patients.filter((p) => patientCreated(p) < end).length;
  const prevTotalPatients = patients.filter((p) => patientCreated(p) < prevEnd).length;
  const newPatients = countIn(patients, patientCreated, start, end);
  const prevNewPatients = countIn(patients, patientCreated, prevStart, prevEnd);
  // Measured at the end of each period (capped at now — the future has no visits yet)
  const retention = retentionAt(visits, Math.min(end, now));
  const prevRetention = retentionAt(visits, prevEnd);

  const today0 = sod(now);
  const activeAppt = (a: (typeof appts)[number]) => a.status !== "cancelled";
  const todayAppts = appts.filter((a) => activeAppt(a) && inRange(ms(a.startAt), today0, today0 + DAY));
  const lastWeekSameDay = appts.filter((a) => activeAppt(a) && inRange(ms(a.startAt), today0 - 7 * DAY, today0 - 6 * DAY)).length;
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const d = today0 - (6 - i) * DAY;
    return appts.filter((a) => activeAppt(a) && inRange(ms(a.startAt), d, d + DAY)).length;
  });

  const endOfToday = today0 + DAY;
  const dueNow = tasks.filter((t) => t.status === "open" && ms(t.dueAt) < endOfToday).length;
  const ref = endOfToday - 7 * DAY;
  const dueLastWeek = tasks.filter((t) => ms(t.createdAt) < ref && ms(t.dueAt) < ref && (t.status === "open" || ms(t.completedAt) > ref)).length;
  const dueTrend = Array.from({ length: 7 }, (_, i) => {
    const d = today0 - (6 - i) * DAY;
    return tasks.filter((t) => inRange(ms(t.dueAt), d, d + DAY)).length;
  });

  const perBucket = (fn: (b: Bucket) => number) => buckets.map(fn);
  const cumulativeLeads = perBucket((b) => leads.filter((l) => leadCreated(l) < b.end).length);
  const cumulativePatients = perBucket((b) => patients.filter((p) => patientCreated(p) < b.end).length);
  const leadsPerBucket = perBucket((b) => countIn(leads, leadCreated, b.start, b.end));
  const convPerBucket = perBucket((b) => countIn(leads, leadConverted, b.start, b.end));
  const visitsPerBucket = perBucket((b) => countIn(completed, apptAt, b.start, b.end));
  const prevVisitsPerBucket = perBucket((b) => countIn(completed, apptAt, b.start - span, b.end - span));
  const noShowsPerBucket = perBucket((b) => countIn(noShows, apptAt, b.start, b.end));
  const cancelledPerBucket = perBucket((b) => countIn(cancelledAppts, apptAt, b.start, b.end));
  const retentionPerBucket = perBucket((b) => retentionAt(visits, Math.min(b.end, now)).rate);
  const newPatientsPerBucket = perBucket((b) => countIn(patients, patientCreated, b.start, b.end));
  const convRatePerBucket = leadsPerBucket.map((n, i) => (n ? (convPerBucket[i] / n) * 100 : 0));

  const kpis: Kpi[] = [
    { key: "total_leads", value: totalLeads, previous: prevTotalLeads, changePct: pctChange(totalLeads, prevTotalLeads), format: "number", trend: cumulativeLeads, comparison: "period_end" },
    { key: "new_leads", value: newLeads, previous: prevNewLeads, changePct: pctChange(newLeads, prevNewLeads), format: "number", trend: leadsPerBucket, comparison: "period" },
    { key: "conversion_rate", value: convRate, previous: prevConvRate, changePct: convRate - prevConvRate, format: "percent", trend: convRatePerBucket, comparison: "period" },
    { key: "retention_rate", value: retention.rate, previous: prevRetention.rate, changePct: retention.rate - prevRetention.rate, format: "percent", trend: retentionPerBucket, comparison: "period" },
    { key: "total_patients", value: totalPatients, previous: prevTotalPatients, changePct: pctChange(totalPatients, prevTotalPatients), format: "number", trend: cumulativePatients, comparison: "period_end" },
    { key: "new_patients", value: newPatients, previous: prevNewPatients, changePct: pctChange(newPatients, prevNewPatients), format: "number", trend: newPatientsPerBucket, comparison: "period" },
    { key: "today_appointments", value: todayAppts.length, previous: lastWeekSameDay, changePct: pctChange(todayAppts.length, lastWeekSameDay), format: "number", trend: last7Days, comparison: "last_week_same_day" },
    { key: "followups_due", value: dueNow, previous: dueLastWeek, changePct: pctChange(dueNow, dueLastWeek), format: "number", lowerIsBetter: true, trend: dueTrend, comparison: "last_week_same_day" },
  ];

  const series: SeriesPoint[] = buckets.map((b, i) => ({
    start: new Date(b.start).toISOString(),
    granularity: b.granularity,
    leads: leadsPerBucket[i],
    converted: convPerBucket[i],
    visits: visitsPerBucket[i],
    previousVisits: prevVisitsPerBucket[i],
    noShows: noShowsPerBucket[i],
    cancelled: cancelledPerBucket[i],
  }));

  /* ---------- Funnel (pipeline stages are the source of truth) ---------- */
  const cohort = leads.filter((l) => inRange(leadCreated(l), start, end));
  const reached = (l: (typeof leads)[number], idx: number) => PIPELINE_STAGES.indexOf(l.stage) >= idx;
  const funnel: FunnelStep[] = PIPELINE_STAGES.map((stage, idx) => ({ stage, count: cohort.filter((l) => reached(l, idx)).length, pctOfTop: 0, stepRate: null }));
  funnel.forEach((f, i) => {
    f.pctOfTop = funnel[0].count ? (f.count / funnel[0].count) * 100 : 0;
    f.stepRate = i === 0 ? null : funnel[i - 1].count ? (f.count / funnel[i - 1].count) * 100 : 0;
  });

  /* ---------- Sources ---------- */
  const sourceKeys: LeadSource[] = ["whatsapp", "instagram", "facebook", "google", "website", "referral", "walk_in"];
  const sources: SourceStat[] = sourceKeys
    .map((source) => {
      const group = cohort.filter((l) => l.source === source);
      const converted = group.filter((l) => l.stage === "converted").length;
      return { source, leads: group.length, converted, conversionRate: group.length ? (converted / group.length) * 100 : 0, share: cohort.length ? (group.length / cohort.length) * 100 : 0 };
    })
    .sort((a, b) => b.leads - a.leads);

  /* ---------- Widgets ---------- */
  const appointmentStatusToday: Partial<Record<AppointmentStatus, number>> = {};
  for (const a of appts.filter((a) => inRange(ms(a.startAt), today0, today0 + DAY))) {
    appointmentStatusToday[a.status] = (appointmentStatusToday[a.status] ?? 0) + 1;
  }

  const todayActivity = db.activities
    .filter((a) => inRange(ms(a.at), today0, now + 1) && branchOk(branchOfSubject(ix, a.patientId, a.leadId)))
    .filter((a) => a.type !== "assigned")
    .slice(0, 14)
    .map((a) => toActivityItem(ix, a));

  const recentConversations = db.conversations
    .filter((c) => c.state !== "resolved" && branchOk(branchOfSubject(ix, c.patientId, c.leadId)))
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .slice(0, 6)
    .map((c) => toConversationSummary(db, ix, c));

  const recentLeads = [...leads]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6)
    .map((l) => toLeadItem(ix, l));

  const upcomingAppointments = appts
    .filter((a) => ms(a.startAt) + a.durationMin * 60_000 > now && !["cancelled", "completed", "no_show"].includes(a.status))
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .slice(0, 6)
    .map((a) => toAppointmentItem(ix, a));

  const followUps = tasks
    .filter((t) => t.status === "open" && ms(t.dueAt) < endOfToday + DAY)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .slice(0, 7)
    .map((t) => toTaskItem(ix, t, now));

  return {
    period: q.period,
    range: { start: new Date(start).toISOString(), end: new Date(end).toISOString(), prevStart: new Date(prevStart).toISOString(), prevEnd: new Date(prevEnd).toISOString() },
    kpis,
    series,
    funnel,
    sources,
    appointmentStatusToday,
    todayActivity,
    recentConversations,
    recentLeads,
    upcomingAppointments,
    followUps,
    insights: computeInsights(q, now),
  };
}

/* ------------------------------------------------------------------ */
/* AI insights — rule-based over the dataset, each with a data basis  */
/* ------------------------------------------------------------------ */
export function computeInsights(q: DashboardQuery, now = Date.now()): Insight[] {
  const db = getDb();
  const branchOk = (b: string | null | undefined) => q.branchId === "all" || b === q.branchId;
  const leads = db.leads.filter((l) => branchOk(l.branchId));
  const appts = db.appointments.filter((a) => branchOk(a.branchId));
  const out: Insight[] = [];
  const d30 = now - 30 * DAY;
  const d60 = now - 60 * DAY;

  // 1) Source with the largest growth in converted leads (bookings)
  const sources: LeadSource[] = ["whatsapp", "instagram", "facebook", "google", "website", "referral", "walk_in"];
  let best: { source: LeadSource; pct: number; cur: number; prev: number } | null = null;
  for (const s of sources) {
    const cur = leads.filter((l) => l.source === s && inRange(ms(l.convertedAt), d30, now)).length;
    const prev = leads.filter((l) => l.source === s && inRange(ms(l.convertedAt), d60, d30)).length;
    if (cur >= 4 && prev >= 2) {
      const pct = ((cur - prev) / prev) * 100;
      if (!best || cur - prev > best.cur - best.prev) best = { source: s, pct, cur, prev };
    }
  }
  if (best && best.pct > 0) {
    out.push({ id: "ins_source", type: "source_growth", tone: "positive", params: { source: best.source, pct: Math.round(best.pct), cur: best.cur, prev: best.prev }, basis: { metric: "converted_leads", sampleSize: best.cur + best.prev, window: "60d" }, href: "/leads" });
  }

  // 2) Follow-up backlog
  const waiting = leads.filter((l) => l.status === "open" && l.followUpAt && ms(l.followUpAt) <= now && !["booked", "converted"].includes(l.stage));
  if (waiting.length) {
    out.push({ id: "ins_backlog", type: "followup_backlog", tone: "warning", params: { count: waiting.length }, basis: { metric: "open_leads", sampleSize: leads.filter((l) => l.status === "open").length, window: "now" }, href: "/leads" });
  }

  // 2b) Doctor whose patient ratings fell clearly below the clinic average (last 30 days)
  const rated = appts.filter((a) => a.rating != null && inRange(ms(a.startAt), d30, now));
  if (rated.length >= 20) {
    const clinicAvg = rated.reduce((s, a) => s + a.rating!, 0) / rated.length;
    const byDoc = new Map<string, number[]>();
    for (const a of rated) (byDoc.get(a.doctorId) ?? byDoc.set(a.doctorId, []).get(a.doctorId)!).push(a.rating!);
    const worst = [...byDoc.entries()]
      .filter(([, r]) => r.length >= 8)
      .map(([doctorId, r]) => ({ doctorId, avg: r.reduce((s, x) => s + x, 0) / r.length, n: r.length }))
      .sort((a, b) => a.avg - b.avg)[0];
    if (worst && clinicAvg - worst.avg >= 0.35) {
      out.push({ id: "ins_satisfaction", type: "satisfaction_drop", tone: "warning", params: { doctorId: worst.doctorId, rating: Number(worst.avg.toFixed(1)), clinicAvg: Number(clinicAvg.toFixed(1)) }, basis: { metric: "ratings", sampleSize: rated.length, window: "30d" }, href: "/analytics?section=experience" });
    }
  }

  // 3) Weekday with highest cancellation rate (last 90 days)
  const past = appts.filter((a) => inRange(ms(a.startAt), now - 90 * DAY, now));
  const byDow = Array.from({ length: 7 }, () => ({ total: 0, cancelled: 0 }));
  for (const a of past) {
    const d = new Date(a.startAt).getDay();
    byDow[d].total++;
    if (a.status === "cancelled") byDow[d].cancelled++;
  }
  const totalCancel = byDow.reduce((s, d) => s + d.cancelled, 0);
  const avg = past.length ? (totalCancel / past.length) * 100 : 0;
  let worstDow = -1;
  let worstRate = 0;
  byDow.forEach((d, i) => {
    const r = d.total >= 8 ? (d.cancelled / d.total) * 100 : 0;
    if (r > worstRate) { worstRate = r; worstDow = i; }
  });
  if (worstDow >= 0) {
    out.push({ id: "ins_cancel", type: "cancellation_weekday", tone: "warning", params: { day: worstDow, rate: Math.round(worstRate), avg: Math.round(avg) }, basis: { metric: "appointments", sampleSize: past.length, window: "90d" } });
  }

  // 4) Doctor with most unused afternoon capacity (next 7 days, 14:00–21:00)
  const doctors = db.staff.filter((s) => s.role === "doctor" && branchOk(s.branchId));
  let idle: { doctorId: string; pct: number; booked: number } | null = null;
  const start = sod(now) + DAY;
  const utils: number[] = [];
  let analysed = 0;
  for (const doc of doctors) {
    let bookedMin = 0;
    const capacity = 3 * 5 * 60; // each doctor holds 3 afternoon clinics/week × 5 hours
    for (const a of appts) {
      if (a.doctorId !== doc.id || a.status === "cancelled") continue;
      const t = ms(a.startAt);
      if (!inRange(t, start, start + 7 * DAY)) continue;
      if (new Date(t).getHours() >= 14) { bookedMin += a.durationMin; analysed++; }
    }
    const util = Math.min(100, (bookedMin / capacity) * 100);
    utils.push(util);
    if (!idle || util < idle.pct) idle = { doctorId: doc.id, pct: util, booked: bookedMin };
  }
  if (idle && utils.length > 1) {
    const avgUnused = 100 - utils.reduce((s, u) => s + u, 0) / utils.length;
    out.push({ id: "ins_capacity", type: "doctor_capacity", tone: "opportunity", params: { doctorId: idle.doctorId, unused: Math.round(100 - idle.pct), avgUnused: Math.round(avgUnused) }, basis: { metric: "scheduled_minutes", sampleSize: analysed, window: "next_7d" } });
  }

  // 5) No-show trend
  const nsRate = (a: number, b: number) => {
    const list = appts.filter((x) => inRange(ms(x.startAt), a, b) && ["completed", "no_show"].includes(x.status));
    return { rate: list.length ? (list.filter((x) => x.status === "no_show").length / list.length) * 100 : 0, n: list.length };
  };
  const nsCur = nsRate(d30, now);
  const nsPrev = nsRate(now - 120 * DAY, d30);
  if (nsCur.rate > nsPrev.rate + 1) {
    out.push({ id: "ins_noshow", type: "no_show_trend", tone: "warning", params: { cur: Number(nsCur.rate.toFixed(1)), prev: Number(nsPrev.rate.toFixed(1)) }, basis: { metric: "attended_or_no_show", sampleSize: nsCur.n + nsPrev.n, window: "120d" } });
  }

  // 5b) Replies to patients getting slower (median minutes, last 14 days vs the 14 before)
  {
    const ix = indexes(db);
    const convOk = new Set(db.conversations.filter((c) => branchOk(branchOfSubject(ix, c.patientId, c.leadId))).map((c) => c.id));
    const byConv = new Map<string, typeof db.messages>();
    for (const m of db.messages) if (m.kind === "message" && convOk.has(m.conversationId)) (byConv.get(m.conversationId) ?? byConv.set(m.conversationId, []).get(m.conversationId)!).push(m);
    const replies: { at: number; min: number }[] = [];
    for (const list of byConv.values()) {
      list.sort((a, b) => a.sentAt.localeCompare(b.sentAt));
      let waiting: number | null = null;
      for (const m of list) {
        if (m.direction === "in") waiting ??= ms(m.sentAt);
        else if (waiting != null) {
          replies.push({ at: ms(m.sentAt), min: (ms(m.sentAt) - waiting) / 60_000 });
          waiting = null;
        }
      }
    }
    const med = (a: number, b: number) => {
      const xs = replies.filter((r) => inRange(r.at, a, b)).map((r) => r.min).sort((x, y) => x - y);
      return { v: xs.length ? xs[xs.length >> 1] : null, n: xs.length };
    };
    const cur = med(now - 14 * DAY, now);
    const prev = med(now - 28 * DAY, now - 14 * DAY);
    if (cur.v != null && prev.v != null && cur.n >= 10 && prev.n >= 10 && cur.v >= 10 && cur.v > prev.v * 1.25) {
      out.push({ id: "ins_response", type: "slow_response", tone: "warning", params: { minutes: Math.round(cur.v), prevMinutes: Math.round(prev.v) }, basis: { metric: "replies", sampleSize: cur.n + prev.n, window: "28d" }, href: "/inbox" });
    }
  }

  // 6) Top lost reason (60 days)
  const lost = leads.filter((l) => l.status === "lost" && inRange(ms(l.stageChangedAt), d60, now));
  if (lost.length >= 5) {
    const counts = new Map<LostReason, number>();
    lost.forEach((l) => l.lostReason && counts.set(l.lostReason, (counts.get(l.lostReason) ?? 0) + 1));
    const [reason, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    out.push({ id: "ins_lost", type: "lost_reason", tone: "opportunity", params: { reason, pct: Math.round((n / lost.length) * 100) }, basis: { metric: "lost_leads", sampleSize: lost.length, window: "60d" } });
  }

  return out;
}

export function getDashboardData(q: DashboardQuery) {
  return delay(computeDashboard(q), 380);
}

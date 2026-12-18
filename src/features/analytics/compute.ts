/**
 * Analytics center — every number is derived from the raw dataset
 * (GET /analytics/dataset/ or the local demo DB). Nothing is hardcoded,
 * and comparisons are reported as null when the history doesn't cover the
 * comparison window, instead of pretending a 0 baseline.
 *
 * Scope: clinic operations only — leads, patients, appointments, staff,
 * patient experience and engagement. No financial data is tracked.
 */
import {
  PIPELINE_STAGES,
  type AppointmentStatus,
  type Channel,
  type ID,
  type LeadSource,
  type LocalizedText,
  type LostReason,
  type PipelineStage,
  type TaskCategory,
} from "@/types";
import type { AnalyticsDataset } from "@/types/api";

export const SOURCES: LeadSource[] = ["whatsapp", "instagram", "facebook", "google", "website", "referral", "walk_in"];
export const DAY = 86_400_000;
const MIN = 60_000;

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

export type RangePreset = "7d" | "30d" | "90d" | "6m" | "12m" | "ytd" | "custom";
export type CompareMode = "previous" | "last_year" | "none";

export interface AnalyticsFilters {
  preset: RangePreset;
  /** Inclusive local dates (yyyy-mm-dd) for the custom preset */
  from?: string;
  to?: string;
  compare: CompareMode;
  doctorId: ID | "all";
  source: LeadSource | "all";
  serviceId: ID | "all";
}

export interface Window {
  start: number;
  end: number;
}

export interface Bucket extends Window {
  granularity: "day" | "week" | "month";
}

const sod = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
const inW = (t: number, w: Window) => t >= w.start && t < w.end;
const parseDay = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
};

export function resolveWindow(f: Pick<AnalyticsFilters, "preset" | "from" | "to">, now = Date.now()): Window {
  const end = sod(now) + DAY;
  const d = new Date(end);
  switch (f.preset) {
    case "7d":
      return { start: end - 7 * DAY, end };
    case "30d":
      return { start: end - 30 * DAY, end };
    case "90d":
      return { start: end - 90 * DAY, end };
    case "6m":
      d.setMonth(d.getMonth() - 6);
      return { start: d.getTime(), end };
    case "12m":
      d.setFullYear(d.getFullYear() - 1);
      return { start: d.getTime(), end };
    case "ytd":
      return { start: new Date(new Date(now).getFullYear(), 0, 1).getTime(), end };
    case "custom": {
      const a = f.from ? parseDay(f.from) : end - 30 * DAY;
      const b = f.to ? parseDay(f.to) + DAY : end;
      return a < b ? { start: a, end: b } : { start: b - DAY, end: a + DAY };
    }
  }
}

export function comparisonWindow(w: Window, mode: CompareMode): Window | null {
  if (mode === "none") return null;
  if (mode === "previous") return { start: w.start - (w.end - w.start), end: w.start };
  const shift = (t: number) => {
    const d = new Date(t);
    d.setFullYear(d.getFullYear() - 1);
    return d.getTime();
  };
  return { start: shift(w.start), end: shift(w.end) };
}

export function buildBuckets(w: Window): Bucket[] {
  const days = Math.round((w.end - w.start) / DAY);
  const out: Bucket[] = [];
  if (days <= 31) {
    for (let t = w.start; t < w.end; t += DAY) out.push({ start: t, end: Math.min(t + DAY, w.end), granularity: "day" });
  } else if (days <= 120) {
    for (let t = w.start; t < w.end; t += 7 * DAY) out.push({ start: t, end: Math.min(t + 7 * DAY, w.end), granularity: "week" });
  } else {
    const d = new Date(w.start);
    d.setDate(1);
    while (d.getTime() < w.end) {
      const s = Math.max(d.getTime(), w.start);
      d.setMonth(d.getMonth() + 1);
      out.push({ start: s, end: Math.min(d.getTime(), w.end), granularity: "month" });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Result shapes                                                       */
/* ------------------------------------------------------------------ */

/** rating = average stars (1–5) */
export type Fmt = "number" | "percent" | "minutes" | "days" | "decimal" | "rating";

export interface Metric {
  value: number | null;
  /** null = no comparison (disabled, or history doesn't reach back that far) */
  previous: number | null;
  /** % change for counts; percentage points for rates; absolute difference for ratings */
  change: number | null;
  format: Fmt;
  lowerIsBetter?: boolean;
  /** How many records the value is based on (shown as "n = …") */
  n?: number;
}

export interface TrendPoint {
  start: string;
  granularity: Bucket["granularity"];
  [series: string]: number | string | null;
}

/** Lead source / marketing channel — judged on volume and conversion only */
export interface SourceRow {
  source: LeadSource;
  leads: number;
  /** % of all new leads in the window */
  share: number;
  converted: number;
  conversionRate: number;
  lost: number;
  /** Patients first registered in the window who came from this source */
  newPatients: number;
  /** Median days from lead to conversion, for leads converted in the window */
  daysToConvert: number | null;
}

export interface StaffRow {
  staffId: ID;
  role: string;
  leads: number;
  converted: number;
  conversionRate: number | null;
  tasksDue: number;
  tasksDone: number;
  onTimeRate: number | null;
  overdueOpen: number;
  messagesSent: number;
  medianResponseMin: number | null;
}

export interface DoctorRow {
  doctorId: ID;
  /** Distinct patients seen (completed visits) */
  patients: number;
  completed: number;
  noShow: number;
  cancelled: number;
  noShowRate: number | null;
  /** completed ÷ (completed + no-show + cancelled) for past appointments */
  completionRate: number | null;
  bookedHours: number;
  avgRating: number | null;
  ratings: number;
}

export interface NamedValue {
  key: string;
  value: number;
  secondary?: number;
  label?: LocalizedText;
}

export interface AnalyticsResult {
  window: Window;
  compareWindow: Window | null;
  buckets: Bucket[];
  /** The dataset's earliest record per entity (for "history starts on" notes) */
  coverage: Record<"leads" | "appointments" | "messages" | "tasks", number | null>;
  overview: {
    kpis: Record<"newLeads" | "conversionRate" | "newPatients" | "retentionRate" | "completedVisits" | "completionRate" | "noShowRate" | "responseTime", Metric>;
    trend: TrendPoint[];
    movers: { key: string; change: number; lowerIsBetter?: boolean; format: Fmt }[];
  };
  leads: {
    kpis: Record<"newLeads" | "converted" | "conversionRate" | "lost" | "timeToConvert" | "openPipeline", Metric>;
    trend: TrendPoint[];
    funnel: { stage: PipelineStage; count: number; pctOfTop: number; stepRate: number | null }[];
    sources: SourceRow[];
    lostReasons: { reason: LostReason; count: number; pct: number }[];
    byService: NamedValue[];
  };
  patients: {
    kpis: Record<"newPatients" | "activePatients" | "returningRate" | "retentionRate" | "repeatRate" | "inactive", Metric>;
    trend: TrendPoint[];
    status: NamedValue[];
    ageGroups: NamedValue[];
    gender: NamedValue[];
    cities: NamedValue[];
  };
  appointments: {
    kpis: Record<"scheduled" | "completed" | "completionRate" | "noShowRate" | "cancellationRate" | "upcoming", Metric>;
    trend: TrendPoint[];
    status: NamedValue[];
    specialties: NamedValue[];
    heatmap: { weekday: number; hour: number; count: number }[];
    heatmapMax: number;
    doctors: DoctorRow[];
  };
  /** Patient satisfaction (post-visit ratings) and engagement */
  experience: {
    kpis: Record<"avgRating" | "satisfactionRate" | "feedbackRate" | "detractors" | "engagedPatients" | "rebookRate", Metric>;
    trend: TrendPoint[];
    engagementTrend: TrendPoint[];
    /** Count of ratings per star value, 5 → 1 */
    distribution: NamedValue[];
    /** value = average rating, secondary = number of ratings */
    byDoctor: NamedValue[];
    bySpecialty: NamedValue[];
    /** Distinct patients per kind of engagement in the window */
    engagement: NamedValue[];
  };
  marketing: {
    kpis: Record<"leads" | "conversionRate" | "topSourceShare" | "organicShare" | "campaignReplyRate" | "campaignBookings", Metric>;
    sources: SourceRow[];
    campaigns: { id: ID; name: string; nameAr?: string; channel: string; sentAt: string; recipients: number; deliveredRate: number; readRate: number | null; replyRate: number; booked: number; conversionRate: number; credits: boolean }[];
  };
  team: {
    staff: StaffRow[];
    doctors: DoctorRow[];
  };
  inbox: {
    kpis: Record<"conversations" | "inbound" | "responseTime" | "aiShare" | "aiAcceptance" | "humanReview", Metric>;
    responseCompare: { ai: { median: number | null; n: number }; manual: { median: number | null; n: number } };
    byChannel: { channel: Channel; conversations: number; inbound: number; medianResponseMin: number | null }[];
    byState: NamedValue[];
    drafts: { accepted: number; dismissed: number; pending: number };
    trend: TrendPoint[];
  };
  followups: {
    kpis: Record<"due" | "completed" | "completionRate" | "onTimeRate" | "overdue" | "avgCompletionHours", Metric>;
    trend: TrendPoint[];
    byCategory: { category: TaskCategory; due: number; done: number; overdue: number }[];
    leadBacklog: number;
    neverContacted: number;
  };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const pct = (a: number, b: number) => (b ? (a / b) * 100 : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const countBy = <T,>(xs: T[], key: (x: T) => string | null | undefined) => {
  const m = new Map<string, number>();
  for (const x of xs) {
    const k = key(x);
    if (k != null) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
};
const groupBy = <T,>(xs: T[], key: (x: T) => string | null | undefined) => {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    if (k != null) (m.get(k) ?? m.set(k, []).get(k)!).push(x);
  }
  return m;
};
const ranked = (m: Map<string, number>, limit = 99): NamedValue[] =>
  [...m.entries()].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value).slice(0, limit);

/** Rates compare in percentage points, ratings in stars; everything else in % change */
function metric(value: number | null, previous: number | null, format: Fmt, extra: Partial<Metric> = {}): Metric {
  let change: number | null = null;
  if (value != null && previous != null) {
    if (format === "percent" || format === "rating") change = value - previous;
    else if (previous === 0) change = value === 0 ? 0 : null;
    else change = ((value - previous) / Math.abs(previous)) * 100;
  }
  return { value, previous, change, format, ...extra };
}

/** A rating counts as "satisfied" at 4 or 5 stars, a detractor at 1 or 2 */
export const SATISFIED_MIN = 4;
export const DETRACTOR_MAX = 2;

/**
 * 90-day patient retention measured at `at`: of the patients seen 90–180 days
 * earlier, the share seen again in the last 90 days. Same definition as the
 * dashboard KPI and the backend.
 */
export function retentionRate(visits: { patientId: ID; t: number }[], at: number): { rate: number | null; base: number } {
  const base = new Set<ID>();
  const recent = new Set<ID>();
  for (const v of visits) {
    if (v.t >= at - 180 * DAY && v.t < at - 90 * DAY) base.add(v.patientId);
    else if (v.t >= at - 90 * DAY && v.t < at) recent.add(v.patientId);
  }
  let kept = 0;
  for (const id of base) if (recent.has(id)) kept++;
  return { rate: pct(kept, base.size), base: base.size };
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

export function computeAnalytics(ds: AnalyticsDataset, f: AnalyticsFilters, now = Date.now()): AnalyticsResult {
  const W = resolveWindow(f, now);
  const P = comparisonWindow(W, f.compare);
  const buckets = buildBuckets(W);
  const nowEnd = (w: Window) => Math.min(w.end, now);

  const services = new Map(ds.services.map((s) => [s.id, s]));
  const patientById = new Map(ds.patients.map((p) => [p.id, p]));
  const leadById = new Map(ds.leads.map((l) => [l.id, l]));

  /* ---------- filters ---------- */
  const srcOk = (s: LeadSource | null | undefined) => f.source === "all" || s === f.source;
  const svcOk = (id: ID | null | undefined) => f.serviceId === "all" || id === f.serviceId;
  const docOk = (id: ID | null | undefined) => f.doctorId === "all" || id === f.doctorId;
  const subjectSource = (patientId: ID | null, leadId: ID | null) => (patientId ? patientById.get(patientId)?.source : leadId ? leadById.get(leadId)?.source : undefined);

  const leads = ds.leads.filter((l) => srcOk(l.source) && svcOk(l.serviceId));
  const appts = ds.appointments.filter((a) => docOk(a.doctorId) && svcOk(a.serviceId) && srcOk(patientById.get(a.patientId)?.source));
  const visitedPatients = f.doctorId === "all" && f.serviceId === "all" ? null : new Set(appts.map((a) => a.patientId));
  const patients = ds.patients.filter((p) => srcOk(p.source) && (!visitedPatients || visitedPatients.has(p.id)));
  const conversations = ds.conversations.filter((c) => srcOk(subjectSource(c.patientId, c.leadId)));
  const convIds = new Set(conversations.map((c) => c.id));
  const convById = new Map(conversations.map((c) => [c.id, c]));
  const messages = ds.messages.filter((m) => convIds.has(m.conversationId) && m.kind === "message");
  const tasks = ds.tasks.filter((t) => srcOk(subjectSource(t.patientId, t.leadId)) || (!t.patientId && !t.leadId && f.source === "all"));

  /* ---------- coverage: comparisons before the history starts are not real ---------- */
  const earliest = (xs: number[]) => (xs.length ? Math.min(...xs.filter((x) => !Number.isNaN(x))) : null);
  const coverage = {
    leads: earliest(ds.leads.map((l) => ms(l.createdAt))),
    appointments: earliest(ds.appointments.map((a) => ms(a.startAt))),
    messages: earliest(ds.messages.map((m) => ms(m.sentAt))),
    tasks: earliest(ds.tasks.map((t) => ms(t.createdAt))),
  };
  // tolerate a sliver (≤5% of the window) of missing history at the very start
  const covered = (key: keyof typeof coverage) => !!P && coverage[key] != null && P.start >= sod(coverage[key]!) - 0.05 * (P.end - P.start);
  /** Run `fn` for the comparison window only when that entity's history covers it */
  const prevOf = <T,>(key: keyof typeof coverage, fn: (w: Window) => T): T | null => (P && covered(key) ? fn(P) : null);

  /* ================= per-window primitives ================= */
  const newLeadsIn = (w: Window) => leads.filter((l) => inW(ms(l.createdAt), w));
  const convertedIn = (w: Window) => leads.filter((l) => inW(ms(l.convertedAt), w));
  const lostIn = (w: Window) => leads.filter((l) => l.status === "lost" && inW(ms(l.stageChangedAt), w));
  /** Same definition as the dashboard: conversions in the window ÷ new leads in the window */
  const convRate = (w: Window) => pct(convertedIn(w).length, newLeadsIn(w).length);
  const apptsIn = (w: Window) => appts.filter((a) => inW(ms(a.startAt), w));
  const pastApptsIn = (w: Window) => appts.filter((a) => inW(ms(a.startAt), { start: w.start, end: nowEnd(w) }));
  const completedIn = (w: Window) => apptsIn(w).filter((a) => a.status === "completed");
  const noShowRate = (w: Window) => {
    const past = pastApptsIn(w).filter((a) => a.status === "completed" || a.status === "no_show");
    return pct(past.filter((a) => a.status === "no_show").length, past.length);
  };
  const completionRate = (w: Window) => {
    const ps = pastApptsIn(w).filter((a) => ["completed", "no_show", "cancelled"].includes(a.status));
    return pct(ps.filter((a) => a.status === "completed").length, ps.length);
  };
  const cancellationRate = (w: Window) => {
    const ps = pastApptsIn(w);
    return pct(ps.filter((a) => a.status === "cancelled").length, ps.length);
  };
  const newPatientsIn = (w: Window) => patients.filter((p) => inW(ms(p.createdAt), w));

  /* ---------- retention (needs 180 days of visit history before the measuring point) ---------- */
  const completedAll = appts.filter((a) => a.status === "completed");
  const visitPoints = completedAll.map((a) => ({ patientId: a.patientId, t: ms(a.startAt) }));
  const retentionIn = (w: Window) => {
    const at = nowEnd(w);
    if (coverage.appointments == null || coverage.appointments > at - 180 * DAY + DAY) return { rate: null, base: 0 };
    return retentionRate(visitPoints, at);
  };

  /* ---------- response times: inbound → next outbound reply ---------- */
  interface Reply {
    at: number;
    minutes: number;
    ai: boolean;
    staffId?: ID;
    channel: Channel;
  }
  const replies: Reply[] = [];
  {
    const byConv = groupBy(messages, (m) => m.conversationId);
    for (const [cid, list] of byConv) {
      list.sort((a, b) => a.sentAt.localeCompare(b.sentAt));
      let waitingSince: number | null = null;
      for (const m of list) {
        if (m.direction === "in") waitingSince ??= ms(m.sentAt);
        else if (waitingSince != null) {
          replies.push({ at: ms(m.sentAt), minutes: (ms(m.sentAt) - waitingSince) / MIN, ai: !!m.aiAssisted, staffId: m.staffId, channel: convById.get(cid)!.channel });
          waitingSince = null;
        }
      }
    }
  }
  const repliesIn = (w: Window) => replies.filter((r) => inW(r.at, w));
  const medianResponse = (w: Window) => median(repliesIn(w).map((r) => r.minutes));

  /* ---------- trend helper ---------- */
  const trend = (series: Record<string, (b: Window) => number | null>, prevSeries?: Record<string, (b: Window) => number | null>, prevKey?: keyof typeof coverage): TrendPoint[] =>
    buckets.map((b) => {
      const row: TrendPoint = { start: new Date(b.start).toISOString(), granularity: b.granularity };
      for (const [k, fn] of Object.entries(series)) row[k] = fn(b);
      if (prevSeries && P && prevKey && covered(prevKey)) {
        const shift = W.start - P.start;
        // align each bucket with the same slot of the comparison window
        const pb = { start: b.start - shift, end: b.end - shift };
        for (const [k, fn] of Object.entries(prevSeries)) row[k] = fn(pb);
      }
      return row;
    });

  /* ================= OVERVIEW ================= */
  const responseKpi = metric(medianResponse(W), prevOf("messages", medianResponse), "minutes", { lowerIsBetter: true, n: repliesIn(W).length });
  const retentionW = retentionIn(W);
  const retentionKpi = metric(retentionW.rate, P ? (retentionIn(P).rate ?? null) : null, "percent", { n: retentionW.base });
  const completionKpi = metric(completionRate(W), prevOf("appointments", completionRate), "percent", { n: pastApptsIn(W).length });
  const overviewKpis = {
    newLeads: metric(newLeadsIn(W).length, prevOf("leads", (w) => newLeadsIn(w).length), "number"),
    conversionRate: metric(convRate(W), prevOf("leads", convRate), "percent", { n: newLeadsIn(W).length }),
    newPatients: metric(newPatientsIn(W).length, prevOf("appointments", (w) => newPatientsIn(w).length), "number"),
    retentionRate: retentionKpi,
    completedVisits: metric(completedIn(W).length, prevOf("appointments", (w) => completedIn(w).length), "number"),
    completionRate: completionKpi,
    noShowRate: metric(noShowRate(W), prevOf("appointments", noShowRate), "percent", { lowerIsBetter: true }),
    responseTime: responseKpi,
  };
  const movers = Object.entries(overviewKpis)
    .filter(([, m]) => m.change != null && Math.abs(m.change) >= (m.format === "percent" ? 1 : 5))
    .map(([key, m]) => ({ key, change: m.change!, lowerIsBetter: m.lowerIsBetter, format: m.format }))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, 4);

  const overviewTrend = trend(
    { visits: (b) => completedIn(b).length, leads: (b) => newLeadsIn(b).length, newPatients: (b) => newPatientsIn(b).length },
    { previousVisits: (b) => completedIn(b).length },
    "appointments",
  );

  /* ================= LEADS ================= */
  const cohort = newLeadsIn(W);
  const funnelCounts = PIPELINE_STAGES.map((stage, idx) => ({ stage, count: cohort.filter((l) => PIPELINE_STAGES.indexOf(l.stage) >= idx).length }));
  const funnel = funnelCounts.map((s, i) => ({
    ...s,
    pctOfTop: funnelCounts[0].count ? (s.count / funnelCounts[0].count) * 100 : 0,
    stepRate: i === 0 ? null : funnelCounts[i - 1].count ? (s.count / funnelCounts[i - 1].count) * 100 : 0,
  }));
  const ttc = (w: Window) => median(convertedIn(w).map((l) => (ms(l.convertedAt) - ms(l.createdAt)) / DAY));
  const lost = lostIn(W);
  const lostCounts = countBy(lost, (l) => l.lostReason);

  /* sources (shared with marketing) — volume and conversion, no cost data */
  const sourceRows = (w: Window): SourceRow[] => {
    const newLeads = newLeadsIn(w);
    const conv = convertedIn(w);
    const newPts = newPatientsIn(w);
    return SOURCES.filter((s) => f.source === "all" || s === f.source)
      .map((source) => {
        const group = newLeads.filter((l) => l.source === source);
        const convSrc = conv.filter((l) => l.source === source);
        return {
          source,
          leads: group.length,
          share: pct(group.length, newLeads.length) ?? 0,
          converted: convSrc.length,
          conversionRate: pct(convSrc.length, group.length) ?? 0,
          lost: lostIn(w).filter((l) => l.source === source).length,
          newPatients: newPts.filter((p) => p.source === source).length,
          daysToConvert: median(convSrc.map((l) => (ms(l.convertedAt) - ms(l.createdAt)) / DAY)),
        };
      })
      .sort((a, b) => b.leads - a.leads);
  };
  const sources = sourceRows(W);

  const leadsSection: AnalyticsResult["leads"] = {
    kpis: {
      newLeads: overviewKpis.newLeads,
      converted: metric(convertedIn(W).length, prevOf("leads", (w) => convertedIn(w).length), "number"),
      conversionRate: overviewKpis.conversionRate,
      lost: metric(lost.length, prevOf("leads", (w) => lostIn(w).length), "number", { lowerIsBetter: true }),
      timeToConvert: metric(ttc(W), prevOf("leads", ttc), "days", { lowerIsBetter: true, n: convertedIn(W).length }),
      openPipeline: metric(leads.filter((l) => l.status === "open" && l.stage !== "converted" && ms(l.createdAt) < W.end).length, null, "number"),
    },
    trend: trend(Object.fromEntries(SOURCES.map((s) => [s, (b: Window) => newLeadsIn(b).filter((l) => l.source === s).length]))),
    funnel,
    sources,
    lostReasons: [...lostCounts.entries()].map(([reason, count]) => ({ reason: reason as LostReason, count, pct: (count / lost.length) * 100 })).sort((a, b) => b.count - a.count),
    byService: ranked(countBy(cohort, (l) => l.serviceId), 8).map((r) => ({ ...r, secondary: cohort.filter((l) => l.serviceId === r.key && (l.stage === "converted" || l.convertedAt)).length })),
  };

  /* ================= PATIENTS ================= */
  const firstVisit = new Map<ID, number>();
  const visitCount = new Map<ID, number>();
  for (const a of completedAll) {
    const t = ms(a.startAt);
    if (t >= W.end) continue;
    firstVisit.set(a.patientId, Math.min(firstVisit.get(a.patientId) ?? Infinity, t));
    visitCount.set(a.patientId, (visitCount.get(a.patientId) ?? 0) + 1);
  }
  const activeIn = (w: Window) => new Set(completedIn(w).map((a) => a.patientId));
  const returningRate = (w: Window) => {
    const act = [...activeIn(w)];
    const before = new Set(completedAll.filter((a) => ms(a.startAt) < w.start).map((a) => a.patientId));
    return pct(act.filter((id) => before.has(id)).length, act.length);
  };
  const patientIds = new Set(patients.map((p) => p.id));
  const everVisited = [...visitCount.keys()].filter((id) => patientIds.has(id));
  const lastVisit = new Map<ID, number>();
  for (const a of completedAll) if (ms(a.startAt) < W.end) lastVisit.set(a.patientId, Math.max(lastVisit.get(a.patientId) ?? 0, ms(a.startAt)));
  const ageOf = (iso: string) => {
    const b = new Date(iso);
    const n = new Date(W.end);
    return n.getFullYear() - b.getFullYear() - (n < new Date(n.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
  };
  const AGE_GROUPS: [string, number, number][] = [["0-17", 0, 17], ["18-24", 18, 24], ["25-34", 25, 34], ["35-44", 35, 44], ["45-54", 45, 54], ["55+", 55, 200]];
  const existing = patients.filter((p) => ms(p.createdAt) < W.end);

  const patientsSection: AnalyticsResult["patients"] = {
    kpis: {
      newPatients: overviewKpis.newPatients,
      activePatients: metric(activeIn(W).size, prevOf("appointments", (w) => activeIn(w).size), "number"),
      returningRate: metric(returningRate(W), prevOf("appointments", returningRate), "percent", { n: activeIn(W).size }),
      retentionRate: retentionKpi,
      repeatRate: metric(pct(everVisited.filter((id) => (visitCount.get(id) ?? 0) >= 2).length, everVisited.length), null, "percent", { n: everVisited.length }),
      inactive: metric(everVisited.filter((id) => (lastVisit.get(id) ?? 0) < Math.min(W.end, now) - 180 * DAY).length, null, "number", { lowerIsBetter: true }),
    },
    trend: trend({
      newPatients: (b) => newPatientsIn(b).length,
      returning: (b) => {
        const ids = new Set(completedIn(b).map((a) => a.patientId));
        return [...ids].filter((id) => (firstVisit.get(id) ?? Infinity) < b.start).length;
      },
    }),
    status: ranked(countBy(existing, (p) => p.status)),
    ageGroups: AGE_GROUPS.map(([key, a, b]) => ({ key, value: existing.filter((p) => {
      const age = ageOf(p.birthDate);
      return age >= a && age <= b;
    }).length })),
    gender: ranked(countBy(existing, (p) => p.gender)),
    cities: ranked(countBy(existing, (p) => p.city.en), 6).map((c) => ({ ...c, label: existing.find((p) => p.city.en === c.key)?.city })),
  };

  /* ================= APPOINTMENTS ================= */
  const inRangeAppts = apptsIn(W);
  const past = pastApptsIn(W);
  const heat = new Map<string, number>();
  for (const a of inRangeAppts) {
    if (a.status === "cancelled") continue;
    const d = new Date(a.startAt);
    const k = `${d.getDay()}:${d.getHours()}`;
    heat.set(k, (heat.get(k) ?? 0) + 1);
  }
  const heatmap: AnalyticsResult["appointments"]["heatmap"] = [];
  for (let wd = 0; wd < 7; wd++) for (let h = 10; h < 22; h++) heatmap.push({ weekday: wd, hour: h, count: heat.get(`${wd}:${h}`) ?? 0 });

  const doctorRows = (w: Window): DoctorRow[] => {
    const docs = ds.staff.filter((s) => s.role === "doctor" && docOk(s.id) && (ds.branchId === "all" || s.branchId === ds.branchId));
    const list = apptsIn(w);
    const pastList = pastApptsIn(w);
    return docs
      .map((d) => {
        const mine = list.filter((a) => a.doctorId === d.id);
        const done = mine.filter((a) => a.status === "completed");
        const noShow = mine.filter((a) => a.status === "no_show").length;
        const resolved = pastList.filter((a) => a.doctorId === d.id && ["completed", "no_show", "cancelled"].includes(a.status));
        const ratings = done.filter((a) => a.rating != null).map((a) => a.rating!);
        return {
          doctorId: d.id,
          patients: new Set(done.map((a) => a.patientId)).size,
          completed: done.length,
          noShow,
          cancelled: mine.filter((a) => a.status === "cancelled").length,
          noShowRate: pct(noShow, done.length + noShow),
          completionRate: pct(resolved.filter((a) => a.status === "completed").length, resolved.length),
          bookedHours: sum(mine.filter((a) => a.status !== "cancelled").map((a) => a.durationMin)) / 60,
          avgRating: avg(ratings),
          ratings: ratings.length,
        };
      })
      .sort((a, b) => b.completed - a.completed);
  };
  const doctors = doctorRows(W);
  const STATUS_ORDER: AppointmentStatus[] = ["completed", "confirmed", "pending", "requested", "arrived", "in_progress", "no_show", "cancelled"];

  const appointmentsSection: AnalyticsResult["appointments"] = {
    kpis: {
      scheduled: metric(inRangeAppts.length, prevOf("appointments", (w) => apptsIn(w).length), "number"),
      completed: overviewKpis.completedVisits,
      completionRate: completionKpi,
      noShowRate: overviewKpis.noShowRate,
      cancellationRate: metric(cancellationRate(W), prevOf("appointments", cancellationRate), "percent", { lowerIsBetter: true, n: past.length }),
      upcoming: metric(inRangeAppts.filter((a) => ms(a.startAt) >= now && a.status !== "cancelled").length, null, "number"),
    },
    trend: trend({
      completed: (b) => apptsIn(b).filter((a) => a.status === "completed").length,
      no_show: (b) => apptsIn(b).filter((a) => a.status === "no_show").length,
      cancelled: (b) => apptsIn(b).filter((a) => a.status === "cancelled").length,
      upcoming: (b) => apptsIn(b).filter((a) => !["completed", "no_show", "cancelled"].includes(a.status)).length,
    }),
    status: STATUS_ORDER.map((s) => ({ key: s, value: inRangeAppts.filter((a) => a.status === s).length })).filter((x) => x.value > 0),
    specialties: ranked(countBy(inRangeAppts.filter((a) => a.status !== "cancelled"), (a) => services.get(a.serviceId)?.specialty)),
    heatmap,
    heatmapMax: Math.max(0, ...heatmap.map((h) => h.count)),
    doctors,
  };

  /* ================= EXPERIENCE: satisfaction & engagement ================= */
  const ratedIn = (w: Window) => completedIn(w).filter((a) => a.rating != null);
  const avgRatingIn = (w: Window) => avg(ratedIn(w).map((a) => a.rating!));
  const satisfactionIn = (w: Window) => {
    const r = ratedIn(w);
    return pct(r.filter((a) => a.rating! >= SATISFIED_MIN).length, r.length);
  };
  const feedbackRateIn = (w: Window) => pct(ratedIn(w).length, completedIn(w).length);
  const detractorsIn = (w: Window) => ratedIn(w).filter((a) => a.rating! <= DETRACTOR_MAX).length;
  /** Completed visits whose patient already has a later (non-cancelled) appointment */
  const laterByPatient = groupBy(appts.filter((a) => a.status !== "cancelled"), (a) => a.patientId);
  const rebookRateIn = (w: Window) => {
    const done = completedIn(w);
    const rebooked = done.filter((a) => (laterByPatient.get(a.patientId) ?? []).some((b) => b.id !== a.id && b.startAt > a.startAt));
    return pct(rebooked.length, done.length);
  };
  const patientConv = new Map(conversations.filter((c) => c.patientId).map((c) => [c.id, c.patientId!]));
  const messagedIn = (w: Window) => new Set(messages.filter((m) => m.direction === "in" && inW(ms(m.sentAt), w) && patientConv.has(m.conversationId)).map((m) => patientConv.get(m.conversationId)!));
  const engagedIn = (w: Window) => {
    const ids = messagedIn(w);
    for (const a of apptsIn(w)) if (a.status !== "cancelled") ids.add(a.patientId);
    return ids;
  };
  const rated = ratedIn(W);
  const ratingAvgBy = (key: (a: (typeof rated)[number]) => string | null | undefined): NamedValue[] =>
    [...groupBy(rated, key).entries()]
      .map(([k, list]) => ({ key: k, value: avg(list.map((a) => a.rating!)) ?? 0, secondary: list.length }))
      .filter((x) => x.secondary >= 3)
      .sort((a, b) => b.value - a.value);
  const rebookedPatients = new Set(
    completedIn(W)
      .filter((a) => (laterByPatient.get(a.patientId) ?? []).some((b) => b.id !== a.id && b.startAt > a.startAt))
      .map((a) => a.patientId),
  );

  const experienceSection: AnalyticsResult["experience"] = {
    kpis: {
      avgRating: metric(avgRatingIn(W), prevOf("appointments", avgRatingIn), "rating", { n: rated.length }),
      satisfactionRate: metric(satisfactionIn(W), prevOf("appointments", satisfactionIn), "percent", { n: rated.length }),
      feedbackRate: metric(feedbackRateIn(W), prevOf("appointments", feedbackRateIn), "percent", { n: completedIn(W).length }),
      detractors: metric(detractorsIn(W), prevOf("appointments", detractorsIn), "number", { lowerIsBetter: true }),
      engagedPatients: metric(engagedIn(W).size, prevOf("messages", (w) => engagedIn(w).size), "number"),
      rebookRate: metric(rebookRateIn(W), null, "percent", { n: completedIn(W).length }),
    },
    trend: trend({ satisfaction: satisfactionIn }, { previousSatisfaction: satisfactionIn }, "appointments"),
    engagementTrend: trend({ messaged: (b) => messagedIn(b).size, visited: (b) => activeIn(b).size }),
    distribution: [5, 4, 3, 2, 1].map((s) => ({ key: String(s), value: rated.filter((a) => a.rating === s).length })),
    byDoctor: ratingAvgBy((a) => a.doctorId),
    bySpecialty: ratingAvgBy((a) => services.get(a.serviceId)?.specialty),
    engagement: [
      { key: "messaged", value: messagedIn(W).size },
      { key: "visited", value: activeIn(W).size },
      { key: "rebooked", value: rebookedPatients.size },
      { key: "rated", value: new Set(rated.map((a) => a.patientId)).size },
    ],
  };

  /* ================= MARKETING: channel volume & conversion ================= */
  const totalLeads = sum(sources.map((s) => s.leads));
  const shareOf = (rows: SourceRow[], keys: LeadSource[]) => pct(sum(rows.filter((s) => keys.includes(s.source)).map((s) => s.leads)), sum(rows.map((s) => s.leads)));
  const topShare = (rows: SourceRow[]) => pct(Math.max(0, ...rows.map((s) => s.leads)), sum(rows.map((s) => s.leads)));
  const prevSources = prevOf("leads", sourceRows);
  const ORGANIC: LeadSource[] = ["referral", "walk_in"];
  const sentCampaigns = ds.campaigns
    .filter((c) => c.status === "completed" && c.sentAt && inW(ms(c.sentAt), W) && c.results)
    .sort((a, b) => b.sentAt!.localeCompare(a.sentAt!));
  const campaigns = sentCampaigns.map((c) => {
    const r = c.results!;
    return {
      id: c.id,
      name: c.name,
      nameAr: c.nameAr,
      channel: c.channel,
      sentAt: c.sentAt!,
      recipients: r.recipients,
      deliveredRate: pct(r.delivered, r.sent) ?? 0,
      readRate: r.read == null ? null : pct(r.read, r.delivered),
      replyRate: pct(r.replied, r.delivered) ?? 0,
      booked: r.booked,
      conversionRate: r.conversionRate,
      credits: !c.audience.appointmentWithinDays,
    };
  });
  const delivered = sum(sentCampaigns.map((c) => c.results!.delivered));
  const marketingSection: AnalyticsResult["marketing"] = {
    kpis: {
      leads: metric(totalLeads, prevSources ? sum(prevSources.map((s) => s.leads)) : null, "number"),
      conversionRate: overviewKpis.conversionRate,
      topSourceShare: metric(topShare(sources), prevSources ? topShare(prevSources) : null, "percent", { n: totalLeads }),
      organicShare: metric(shareOf(sources, ORGANIC), prevSources ? shareOf(prevSources, ORGANIC) : null, "percent", { n: totalLeads }),
      campaignReplyRate: metric(pct(sum(sentCampaigns.map((c) => c.results!.replied)), delivered), null, "percent", { n: delivered }),
      campaignBookings: metric(sum(campaigns.filter((c) => c.credits).map((c) => c.booked)), null, "number", { n: campaigns.length }),
    },
    sources,
    campaigns,
  };

  /* ================= TEAM ================= */
  const tasksDueIn = (w: Window) => tasks.filter((t) => inW(ms(t.dueAt), w));
  const staffRows: StaffRow[] = ds.staff
    .filter((s) => s.role !== "doctor" && (ds.branchId === "all" || s.branchId === ds.branchId))
    .map((s) => {
      const mine = cohort.filter((l) => l.assignedTo === s.id);
      const conv = mine.filter((l) => l.stage === "converted" || l.convertedAt).length;
      const due = tasksDueIn(W).filter((t) => t.assignedTo === s.id);
      const done = due.filter((t) => t.status === "done");
      const myReplies = repliesIn(W).filter((r) => r.staffId === s.id);
      return {
        staffId: s.id,
        role: s.role,
        leads: mine.length,
        converted: conv,
        conversionRate: pct(conv, mine.length),
        tasksDue: due.length,
        tasksDone: done.length,
        onTimeRate: pct(done.filter((t) => ms(t.completedAt) <= ms(t.dueAt)).length, done.length),
        overdueOpen: tasks.filter((t) => t.assignedTo === s.id && t.status === "open" && ms(t.dueAt) < now).length,
        messagesSent: messages.filter((m) => m.direction === "out" && m.staffId === s.id && inW(ms(m.sentAt), W)).length,
        medianResponseMin: median(myReplies.map((r) => r.minutes)),
      };
    })
    .filter((r) => r.leads || r.tasksDue || r.messagesSent || r.overdueOpen)
    .sort((a, b) => b.converted - a.converted || b.tasksDone - a.tasksDone);

  /* ================= INBOX & AI ================= */
  const outIn = (w: Window) => messages.filter((m) => m.direction === "out" && inW(ms(m.sentAt), w));
  const inboundIn = (w: Window) => messages.filter((m) => m.direction === "in" && inW(ms(m.sentAt), w));
  const activeConvs = (w: Window) => new Set(messages.filter((m) => inW(ms(m.sentAt), w)).map((m) => m.conversationId));
  const aiShare = (w: Window) => {
    const o = outIn(w);
    return pct(o.filter((m) => m.aiAssisted).length, o.length);
  };
  const accepted = outIn(W).filter((m) => m.aiAssisted).length;
  const winConvs = conversations.filter((c) => activeConvs(W).has(c.id));
  const dismissed = sum(winConvs.map((c) => c.aiDismissed ?? 0));
  const pendingDrafts = conversations.filter((c) => c.aiDraft).length;
  const aiR = repliesIn(W).filter((r) => r.ai);
  const manualR = repliesIn(W).filter((r) => !r.ai);
  const CHANNELS: Channel[] = ["whatsapp", "instagram", "messenger", "website"];

  const inboxSection: AnalyticsResult["inbox"] = {
    kpis: {
      conversations: metric(activeConvs(W).size, prevOf("messages", (w) => activeConvs(w).size), "number"),
      inbound: metric(inboundIn(W).length, prevOf("messages", (w) => inboundIn(w).length), "number"),
      responseTime: responseKpi,
      aiShare: metric(aiShare(W), prevOf("messages", aiShare), "percent", { n: outIn(W).length }),
      aiAcceptance: metric(pct(accepted, accepted + dismissed), null, "percent", { n: accepted + dismissed }),
      // By design every AI draft needs a staff click before it's sent
      humanReview: metric(accepted ? 100 : null, null, "percent", { n: accepted }),
    },
    responseCompare: { ai: { median: median(aiR.map((r) => r.minutes)), n: aiR.length }, manual: { median: median(manualR.map((r) => r.minutes)), n: manualR.length } },
    byChannel: CHANNELS.map((channel) => {
      const ids = new Set(winConvs.filter((c) => c.channel === channel).map((c) => c.id));
      return {
        channel,
        conversations: ids.size,
        inbound: inboundIn(W).filter((m) => ids.has(m.conversationId)).length,
        medianResponseMin: median(repliesIn(W).filter((r) => r.channel === channel).map((r) => r.minutes)),
      };
    }).filter((c) => c.conversations > 0),
    byState: ranked(countBy(conversations, (c) => c.state)),
    drafts: { accepted, dismissed, pending: pendingDrafts },
    trend: trend({ inbound: (b) => inboundIn(b).length, ai: (b) => outIn(b).filter((m) => m.aiAssisted).length, manual: (b) => outIn(b).filter((m) => !m.aiAssisted).length }),
  };

  /* ================= FOLLOW-UPS ================= */
  const doneIn = (w: Window) => tasks.filter((t) => t.status === "done" && inW(ms(t.completedAt), w));
  const completionRateT = (w: Window) => {
    const due = tasks.filter((t) => inW(ms(t.dueAt), { start: w.start, end: nowEnd(w) }));
    return pct(due.filter((t) => t.status === "done").length, due.length);
  };
  const onTime = (w: Window) => {
    const d = doneIn(w);
    return pct(d.filter((t) => ms(t.completedAt) <= ms(t.dueAt)).length, d.length);
  };
  const avgHours = (w: Window) => avg(doneIn(w).map((t) => (ms(t.completedAt) - ms(t.createdAt)) / 3_600_000));
  const CATS: TaskCategory[] = ["call", "follow_up", "confirm_appointment", "reply_lead", "post_visit"];
  const overdueNow = tasks.filter((t) => t.status === "open" && ms(t.dueAt) < now);

  const followupsSection: AnalyticsResult["followups"] = {
    kpis: {
      due: metric(tasksDueIn(W).length, prevOf("tasks", (w) => tasksDueIn(w).length), "number"),
      completed: metric(doneIn(W).length, prevOf("tasks", (w) => doneIn(w).length), "number"),
      completionRate: metric(completionRateT(W), prevOf("tasks", completionRateT), "percent", { n: tasks.filter((t) => inW(ms(t.dueAt), { start: W.start, end: nowEnd(W) })).length }),
      onTimeRate: metric(onTime(W), prevOf("tasks", onTime), "percent", { n: doneIn(W).length }),
      overdue: metric(overdueNow.length, null, "number", { lowerIsBetter: true }),
      avgCompletionHours: metric(avgHours(W), prevOf("tasks", avgHours), "decimal", { lowerIsBetter: true, n: doneIn(W).length }),
    },
    trend: trend({ created: (b) => tasks.filter((t) => inW(ms(t.createdAt), b)).length, completed: (b) => doneIn(b).length }),
    byCategory: CATS.map((category) => {
      const due = tasksDueIn(W).filter((t) => t.category === category);
      return { category, due: due.length, done: due.filter((t) => t.status === "done").length, overdue: overdueNow.filter((t) => t.category === category).length };
    }).filter((c) => c.due || c.overdue),
    leadBacklog: leads.filter((l) => l.status === "open" && l.followUpAt && ms(l.followUpAt) <= now && !["booked", "converted"].includes(l.stage)).length,
    neverContacted: leads.filter((l) => l.status === "open" && !l.lastContactAt && l.stage === "new").length,
  };

  return {
    window: W,
    compareWindow: P,
    buckets,
    coverage,
    overview: { kpis: overviewKpis, trend: overviewTrend, movers },
    leads: leadsSection,
    patients: patientsSection,
    appointments: appointmentsSection,
    experience: experienceSection,
    marketing: marketingSection,
    team: { staff: staffRows, doctors },
    inbox: inboxSection,
    followups: followupsSection,
  };
}

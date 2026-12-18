/**
 * AI Business Analyst — demo engine.
 *
 * No language model: each question is matched to an analysis that runs on the
 * clinic's real dataset (the same rows the Analytics page uses). Every number
 * in an answer is computed here and carries its window and sample size, so
 * nothing is invented. Answers are split into Data / Insights / Recommendations.
 *
 * Scope: clinic operations, patient acquisition & retention, appointments,
 * staff productivity and patient experience. Financial questions get an
 * explicit "not tracked" answer — the analyst never estimates money.
 */
import { PIPELINE_STAGES, type Appointment, type ID, type LeadSource, type Locale, type PipelineStage, type Specialty } from "@/types";
import type { AnalyticsDataset } from "@/types/api";
import { closeHourFor, openHourFor } from "@/lib/clinic-settings";
import { createFormatters, translate, type TKey } from "@/i18n";
import { DAY, DETRACTOR_MAX, SATISFIED_MIN, computeAnalytics, type AnalyticsFilters, type Fmt, type Window } from "@/features/analytics/compute";

export type IntentKey =
  | "biggest_problems"
  | "bottlenecks"
  | "bookings_change"
  | "appointment_patterns"
  | "no_show"
  | "best_channel"
  | "improve_conversion"
  | "followup_leads"
  | "retention"
  | "satisfaction"
  | "doctor_utilization"
  | "team_performance"
  | "best_services"
  | "out_of_scope"
  | "unknown";

/** Shown as starter questions, roughly in the order a clinic owner would ask them */
export const SUGGESTED: Exclude<IntentKey, "unknown" | "out_of_scope">[] = [
  "biggest_problems",
  "bottlenecks",
  "bookings_change",
  "appointment_patterns",
  "no_show",
  "best_channel",
  "improve_conversion",
  "followup_leads",
  "retention",
  "satisfaction",
  "doctor_utilization",
  "team_performance",
  "best_services",
];

export interface Fact {
  label: string;
  value: string;
  /** Window / sample the value is based on */
  basis?: string;
}

export interface AnswerChart {
  title: string;
  kind: "bar" | "line";
  format: Fmt;
  rows: { label: string; a: number | null; b?: number | null }[];
  a: string;
  b?: string;
}

export interface Ref {
  label: string;
  href: string;
  detail: string;
}

export interface ListItem {
  label: string;
  sub: string;
  href: string;
  tone?: "danger" | "warning" | "neutral";
}

export interface Answer {
  intent: IntentKey;
  headline: string;
  facts: Fact[];
  chart?: AnswerChart;
  list?: ListItem[];
  insights: string[];
  recommendations: string[];
  references: Ref[];
  caveats: string[];
}

/* ------------------------------------------------------------------ */
/* Question matching (English + Egyptian Arabic keywords)              */
/* ------------------------------------------------------------------ */

const KEYWORDS: Record<Exclude<IntentKey, "unknown">, (string | RegExp)[]> = {
  bookings_change: ["booking", "bookings", "appointments decreas", "fewer appointments", "drop in", "حجز", "حجوزات", "الحجوزات", "قلت", "نزلت", "المواعيد قل"],
  appointment_patterns: ["pattern", "busiest day", "busiest time", "peak", "quiet", "which day", "what time", "cancellation", "cancel", "schedule", "أنهي يوم", "انهي يوم", "وقت الذروة", "زحمة", "الإلغاء", "الالغاء", "إلغاء", "الغاء", "المواعيد"],
  best_channel: ["channel", "marketing", "source", "ads", "campaign", "where do leads", "قناة", "قنوات", "تسويق", "التسويق", "مصدر", "المصادر", "إعلان", "اعلان", "حملة", "حملات"],
  followup_leads: ["follow-up", "follow up", "followup", "need follow", "leads need", "متابعة", "يتابع", "نتابع", "محتاجين متابعة"],
  biggest_problems: ["problem", "issues", "wrong", "biggest", "weak", "improve the clinic", "areas to improve", "health check", "مشاكل", "مشكلة", "أكبر", "اكبر", "غلط", "أحسن إيه", "احسن ايه"],
  bottlenecks: ["bottleneck", "stuck", "slow", "delay", "waiting", "backlog", "efficien", "flow", "اختناق", "متعطل", "واقف", "بطء", "تأخير", "مستني", "الكفاءة"],
  doctor_utilization: ["utilization", "utilisation", "doctor", "busiest doctor", "capacity", "دكتور", "الدكتور", "طبيب", "الأطباء", "الاطباء", "إشغال", "اشغال"],
  team_performance: ["receptionist", "staff", "team", "employee", "productiv", "coordinator", "who is performing", "الاستقبال", "الموظفين", "الفريق", "موظف", "إنتاجية", "انتاجية", "أداء الفريق"],
  retention: ["retention", "retain", "returning", "come back", "repeat", "loyal", "churn", "الاحتفاظ", "بيرجعوا", "راجعين", "يرجعوا", "تكرار", "ولاء"],
  satisfaction: ["satisf", "rating", "review", "feedback", "happy", "experience", "complain", "stars", "رضا", "تقييم", "التقييم", "مبسوطين", "شكاوى", "شكوى", "تجربة"],
  improve_conversion: ["conversion", "convert", "close more", "تحويل", "التحويل", "أحول", "احول"],
  best_services: ["service", "services", "best-performing", "best performing", "treatment", "demand", "خدمة", "خدمات", "الخدمات", "أفضل خدمة", "الطلب"],
  no_show: ["no-show", "no show", "noshow", "missed appointment", "didn't come", "عدم الحضور", "مش بيحضر", "ماجاش", "مجاش", "الغياب", "غياب"],
  out_of_scope: [/revenue|profit|income|money|earn|sales|payment|invoice|billing|price|pricing|cost|spend|budget|roi\b|margin|cash|financ|إيراد|ايراد|ربح|أرباح|ارباح|فلوس|مبيعات|دخل|فواتير|فاتورة|مدفوعات|سعر|أسعار|اسعار|تكلفة|ميزانية/i],
};
/** Extra weight when several intents match ("doctor" + "no-show" → no-show; any money word → out of scope) */
const PRIORITY: Partial<Record<IntentKey, number>> = { out_of_scope: 10, no_show: 3, satisfaction: 2.5, improve_conversion: 2, followup_leads: 2, bottlenecks: 1.5, team_performance: 1.5, retention: 1, appointment_patterns: 0.75, doctor_utilization: 0.5 };

export function matchIntent(q: string): IntentKey {
  const s = q.toLowerCase();
  let best: IntentKey = "unknown";
  let score = 0;
  for (const [intent, words] of Object.entries(KEYWORDS) as [Exclude<IntentKey, "unknown">, (string | RegExp)[]][]) {
    const hits = words.filter((w) => (typeof w === "string" ? s.includes(w) : w.test(s))).length;
    if (!hits) continue;
    const sc = hits + (PRIORITY[intent] ?? 0);
    if (sc > score) {
      score = sc;
      best = intent;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
const inW = (t: number, w: Window) => t >= w.start && t < w.end;
const sod = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const pct = (a: number, b: number) => (b ? (a / b) * 100 : null);
const base = (f: Partial<AnalyticsFilters> = {}): AnalyticsFilters => ({ preset: "30d", compare: "previous", doctorId: "all", source: "all", serviceId: "all", ...f });

function ctx(ds: AnalyticsDataset, locale: Locale, now: number) {
  const fmt = createFormatters(locale);
  const t = (k: TKey, p?: Record<string, string | number>) => translate(locale, k, p);
  const L = (en: string, ar: string) => (locale === "ar" ? ar : en);
  const name = (x: { en: string; ar: string } | undefined | null) => (x ? x[locale] || x.en : "—");
  const staff = new Map(ds.staff.map((s) => [s.id, s]));
  const services = new Map(ds.services.map((s) => [s.id, s]));
  const patients = new Map(ds.patients.map((p) => [p.id, p]));
  const range = (w: Window) => `${fmt.dateShort(w.start)} – ${fmt.dateShort(w.end - 1)}`;
  const n = (v: number) => fmt.number(v);
  const p0 = (v: number | null) => (v == null ? "—" : fmt.percent(v, 0));
  const p1 = (v: number | null) => (v == null ? "—" : fmt.percent(v, 1));
  const signed = (v: number, unit = "%") => `${v >= 0 ? "+" : "−"}${fmt.decimal(Math.abs(v))}${unit}`;
  const sample = (k: number) => L(`n = ${fmt.number(k)}`, `العدد = ${fmt.number(k)}`);
  const ref = (section: string, range: string, detail: string): Ref => ({
    label: `${t("nav.analytics")} › ${t(`analytics.sections.${section}` as TKey)}`,
    href: `/analytics?section=${section}${range === "30d" ? "" : `&range=${range}`}`,
    detail,
  });
  const src = (s: LeadSource) => t(`sources.${s}`);
  const spec = (s: Specialty) => t(`specialty.${s}`);
  return { fmt, t, L, name, staff, services, patients, range, n, p0, p1, signed, sample, ref, src, spec, now };
}
type Ctx = ReturnType<typeof ctx>;

const live = (a: Appointment) => a.status !== "cancelled";

/* ------------------------------------------------------------------ */
/* Analyses                                                            */
/* ------------------------------------------------------------------ */

function bookingsChange(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, signed, range, now } = c;
  const end = sod(now) + DAY;
  const W = { start: end - 30 * DAY, end };
  const P = { start: W.start - 30 * DAY, end: W.start };
  const booked = (w: Window) => ds.appointments.filter((a) => live(a) && inW(ms(a.startAt), w));
  const cur = booked(W);
  const prev = booked(P);
  const change = pct(cur.length - prev.length, prev.length);
  const fell = cur.length < prev.length;

  const diff = <K extends string>(key: (a: Appointment) => K | undefined, label: (k: K) => string) => {
    const m = new Map<K, [number, number]>();
    for (const a of cur) { const k = key(a); if (k) m.set(k, [(m.get(k)?.[0] ?? 0) + 1, m.get(k)?.[1] ?? 0]); }
    for (const a of prev) { const k = key(a); if (k) m.set(k, [m.get(k)?.[0] ?? 0, (m.get(k)?.[1] ?? 0) + 1]); }
    return [...m.entries()].map(([k, [a, b]]) => ({ key: k, label: label(k), cur: a, prev: b, delta: a - b }));
  };
  const bySpec = diff((a) => c.services.get(a.serviceId)?.specialty, c.spec);
  const byDoc = diff((a) => a.doctorId, (k) => c.name(c.staff.get(k)?.name));
  const bySrc = diff((a) => c.patients.get(a.patientId)?.source, c.src);
  const drivers = [...bySpec, ...byDoc, ...bySrc].sort((a, b) => (fell ? a.delta - b.delta : b.delta - a.delta)).filter((d) => (fell ? d.delta < 0 : d.delta > 0)).slice(0, 3);

  const firstVisit = new Map<ID, number>();
  for (const a of ds.appointments) if (a.status === "completed") firstVisit.set(a.patientId, Math.min(firstVisit.get(a.patientId) ?? Infinity, ms(a.startAt)));
  const newShare = (list: Appointment[], w: Window) => pct(list.filter((a) => (firstVisit.get(a.patientId) ?? Infinity) >= w.start).length, list.length);

  // weekly trend, last 12 weeks
  const rows = Array.from({ length: 12 }, (_, i) => {
    const w = { start: end - (12 - i) * 7 * DAY, end: end - (11 - i) * 7 * DAY };
    return { label: c.fmt.dateShort(w.start), a: booked(w).length };
  });
  const cancelled = (w: Window) => ds.appointments.filter((a) => a.status === "cancelled" && inW(ms(a.startAt), w)).length;

  return {
    intent: "bookings_change",
    headline: fell
      ? L(`Bookings fell ${p0(Math.abs(change ?? 0))} in the last 30 days — ${n(prev.length)} → ${n(cur.length)}.`, `الحجوزات نزلت ${p0(Math.abs(change ?? 0))} في آخر 30 يوم — من ${n(prev.length)} لـ ${n(cur.length)}.`)
      : L(`Bookings didn't decrease — they rose ${p0(change ?? 0)} in the last 30 days (${n(prev.length)} → ${n(cur.length)}).`, `الحجوزات ما قلتش — بالعكس زادت ${p0(change ?? 0)} في آخر 30 يوم (من ${n(prev.length)} لـ ${n(cur.length)}).`),
    facts: [
      { label: L("Bookings, last 30 days", "الحجوزات آخر 30 يوم"), value: n(cur.length), basis: range(W) },
      { label: L("Bookings, previous 30 days", "الحجوزات الـ 30 يوم اللي قبلها"), value: n(prev.length), basis: range(P) },
      { label: L("Change", "التغيير"), value: change == null ? "—" : signed(change) },
      { label: L("Cancellations (excluded)", "الإلغاءات (مش محسوبة)"), value: `${n(cancelled(W))} / ${n(cancelled(P))}`, basis: L("current / previous", "الحالية / السابقة") },
      { label: L("Share from first-time patients", "نسبة المرضى الجدد"), value: `${p0(newShare(cur, W))} / ${p0(newShare(prev, P))}`, basis: L("current / previous", "الحالية / السابقة") },
    ],
    chart: { title: L("Bookings per week (excl. cancelled)", "الحجوزات كل أسبوع (من غير الملغية)"), kind: "line", format: "number", rows, a: L("Bookings", "الحجوزات") },
    insights: drivers.length
      ? drivers.map((d) => L(`${d.label}: ${n(d.prev)} → ${n(d.cur)} (${d.delta > 0 ? "+" : "−"}${n(Math.abs(d.delta))}).`, `${d.label}: من ${n(d.prev)} لـ ${n(d.cur)} (${d.delta > 0 ? "+" : "−"}${n(Math.abs(d.delta))}).`))
      : [L("No single specialty, doctor or source explains the change — it's spread evenly.", "مفيش تخصص أو دكتور أو مصدر واحد يفسر التغيير — الفرق موزع بالتساوي.")],
    recommendations: fell
      ? [
          L("Open the drivers above in Appointments and check whether a doctor was on leave or a slot pattern changed.", "افتح الأسباب اللي فوق في المواعيد واتأكد لو في دكتور كان أجازة أو المواعيد المتاحة اتغيرت."),
          L("Re-engage patients due for a follow-up visit with a reactivation campaign.", "ابعت حملة إعادة تنشيط للمرضى اللي معاد زيارتهم الجاية جه."),
          L("Check the follow-up backlog — leads waiting past their follow-up date don't book.", "راجع العملاء اللي فات ميعاد متابعتهم — دول مش بيحجزوا لوحدهم."),
        ]
      : [
          L("Keep an eye on capacity: check doctor utilization so growth doesn't create long waits.", "خلي بالك من الطاقة: راجع إشغال الأطباء عشان الزيادة ماتعملش انتظار طويل."),
          L("Find out which source drove the growth and keep replies to its leads fast.", "اعرف أنهي مصدر جاب الزيادة وخلي الرد على عملائه سريع."),
          L("Confirm upcoming appointments 24 hours ahead so the extra bookings actually turn into visits.", "أكد المواعيد الجاية قبلها بـ 24 ساعة عشان الحجوزات الزيادة تتحول لزيارات فعلاً."),
        ],
    references: [c.ref("appointments", "30d", L(`${n(cur.length + prev.length)} appointments in 60 days`, `${n(cur.length + prev.length)} موعد في 60 يوم`))],
    caveats: [L("\"This month\" is read as the last 30 days vs the 30 days before.", "\"الشهر ده\" معناه آخر 30 يوم مقارنة بالـ 30 يوم اللي قبلها.")],
  };
}

function bestChannel(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, fmt } = c;
  const r = computeAnalytics(ds, base({ preset: "90d" }), c.now);
  const rows = r.marketing.sources;
  const eligible = rows.filter((s) => s.leads >= 5);
  const byConv = [...eligible].sort((a, b) => b.conversionRate - a.conversionRate)[0];
  const weakest = [...eligible].sort((a, b) => a.conversionRate - b.conversionRate)[0];
  const byVol = [...rows].sort((a, b) => b.leads - a.leads)[0];
  const fastest = [...eligible].filter((s) => s.daysToConvert != null && s.converted >= 3).sort((a, b) => a.daysToConvert! - b.daysToConvert!)[0];
  const lossy = [...eligible].map((s) => ({ ...s, lostRate: (s.lost / s.leads) * 100 })).sort((a, b) => b.lostRate - a.lostRate)[0];
  const total = rows.reduce((s, x) => s + x.leads, 0);
  const topShare = r.marketing.kpis.topSourceShare.value;
  const days = (v: number | null) => (v == null ? "—" : L(`${fmt.decimal(v)} days`, `${fmt.decimal(v)} يوم`));
  // Extra patients if the weakest high-volume channel converted at the clinic's average
  const avgConv = r.leads.kpis.conversionRate.value ?? 0;
  const upside = weakest && weakest !== byConv ? Math.max(0, Math.round((weakest.leads * avgConv) / 100 - weakest.converted)) : 0;
  return {
    intent: "best_channel",
    headline: byConv
      ? byConv.source === byVol.source
        ? L(`${c.src(byConv.source)} is your best channel: it brings the most leads and converts ${p0(byConv.conversionRate)} of them into patients.`, `${c.src(byConv.source)} أفضل قناة عندك: بيجيب أكبر عدد عملاء وبيحوّل ${p0(byConv.conversionRate)} منهم لمرضى.`)
        : L(`${c.src(byConv.source)} is your best channel: it converts ${p0(byConv.conversionRate)} of its leads into patients. ${c.src(byVol.source)} brings the most volume.`, `${c.src(byConv.source)} أفضل قناة عندك: بيحوّل ${p0(byConv.conversionRate)} من عملائه لمرضى. و${c.src(byVol.source)} بيجيب أكبر عدد.`)
      : L(`${c.src(byVol.source)} brings the most leads over the last 90 days.`, `${c.src(byVol.source)} بيجيب أكتر عملاء في آخر 90 يوم.`),
    facts: [
      ...(byConv ? [{ label: L("Best conversion", "أعلى تحويل"), value: `${c.src(byConv.source)} · ${p0(byConv.conversionRate)}`, basis: c.sample(byConv.leads) }] : []),
      { label: L("Most leads", "أكتر عملاء"), value: `${c.src(byVol.source)} · ${n(byVol.leads)}`, basis: L(`${p0(byVol.share)} of all leads`, `${p0(byVol.share)} من كل العملاء`) },
      ...(fastest ? [{ label: L("Fastest to convert", "أسرع تحويل"), value: `${c.src(fastest.source)} · ${days(fastest.daysToConvert)}`, basis: c.sample(fastest.converted) }] : []),
      ...(weakest && weakest !== byConv ? [{ label: L("Weakest conversion", "أضعف تحويل"), value: `${c.src(weakest.source)} · ${p0(weakest.conversionRate)}`, basis: c.sample(weakest.leads) }] : []),
      ...(lossy && lossy.lostRate >= 20 ? [{ label: L("Most leads lost", "أكتر عملاء ضايعين"), value: `${c.src(lossy.source)} · ${p0(lossy.lostRate)}`, basis: c.sample(lossy.leads) }] : []),
    ],
    chart: {
      title: L("Leads and conversions by source · 90 days", "العملاء والتحويلات حسب المصدر · 90 يوم"),
      kind: "bar",
      format: "number",
      rows: rows.map((s) => ({ label: c.src(s.source), a: s.leads, b: s.converted })),
      a: L("Leads", "العملاء"),
      b: L("Converted", "اتحولوا"),
    },
    insights: [
      ...(byConv ? [L(`${c.src(byConv.source)} turns ${p0(byConv.conversionRate)} of its leads into patients (${n(byConv.converted)} of ${n(byConv.leads)}).`, `${c.src(byConv.source)} بيحوّل ${p0(byConv.conversionRate)} من عملائه لمرضى (${n(byConv.converted)} من ${n(byConv.leads)}).`)] : []),
      ...(upside >= 2 ? [L(`If ${c.src(weakest!.source)} converted at your average rate (${p0(avgConv)}), that would be about ${n(upside)} more patients every 90 days.`, `لو ${c.src(weakest!.source)} حوّل بمتوسط العيادة (${p0(avgConv)})، ده معناه حوالي ${n(upside)} مريض زيادة كل 90 يوم.`)] : []),
      ...(topShare != null && topShare >= 40 ? [L(`${p0(topShare)} of leads come from one channel — a drop there would hit bookings hard.`, `${p0(topShare)} من العملاء جايين من قناة واحدة — لو قلت هتأثر على الحجوزات جامد.`)] : []),
      ...(fastest && byConv && fastest.source !== byConv.source ? [L(`${c.src(fastest.source)} leads decide fastest (${days(fastest.daysToConvert)}), so quick replies matter most there.`, `عملاء ${c.src(fastest.source)} بياخدوا قرار أسرع (${days(fastest.daysToConvert)})، فسرعة الرد أهم حاجة هناك.`)] : []),
    ],
    recommendations: [
      ...(byConv ? [L(`Put more effort into ${c.src(byConv.source)}: keep it staffed during peak hours and reply within 15 minutes.`, `ركّز مجهود أكتر على ${c.src(byConv.source)}: خلي فيه حد متاح في أوقات الذروة ورد خلال 15 دقيقة.`)] : []),
      ...(weakest && weakest !== byConv ? [L(`Review how ${c.src(weakest.source)} leads are handled — check reply speed and the first message they get.`, `راجع التعامل مع عملاء ${c.src(weakest.source)} — سرعة الرد وأول رسالة بتوصلهم.`)] : []),
      ...(topShare != null && topShare >= 40 ? [L("Grow a second channel (referrals are usually the strongest) so bookings don't depend on one source.", "كبّر قناة تانية (الترشيحات عادةً الأقوى) عشان الحجوزات ماتعتمدش على مصدر واحد.")] : []),
      L("Make sure every lead's source is recorded — the comparison is only as good as that field.", "اتأكد إن مصدر كل عميل بيتسجل — المقارنة كلها معتمدة على الخانة دي."),
    ],
    references: [c.ref("marketing", "90d", L(`${n(total)} leads in 90 days`, `${n(total)} عميل في 90 يوم`))],
    caveats: [L("Channels are compared on lead volume and conversion into patients. Sources with fewer than 5 leads are left out of the 'best' picks.", "القنوات متقارنة بعدد العملاء ونسبة تحويلهم لمرضى. المصادر اللي عندها أقل من 5 عملاء مش داخلة في اختيار الأفضل.")],
  };
}

function followupLeads(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, fmt, now } = c;
  const open = ds.leads.filter((l) => l.status === "open" && !["booked", "converted"].includes(l.stage));
  const overdue = open.filter((l) => l.followUpAt && ms(l.followUpAt) <= now).sort((a, b) => ms(a.followUpAt) - ms(b.followUpAt));
  const never = open.filter((l) => l.stage === "new" && !l.lastContactAt);
  const stale = open.filter((l) => !overdue.includes(l) && l.lastContactAt && now - ms(l.lastContactAt) > 5 * DAY && (!l.followUpAt || ms(l.followUpAt) <= now));
  const rank = { urgent: 0, high: 1, medium: 2, low: 3 } as const;
  const list: ListItem[] = [
    ...overdue.map((l) => ({ l, tone: "danger" as const, why: L(`Follow-up was due ${fmt.relative(l.followUpAt!, now)}`, `ميعاد المتابعة كان ${fmt.relative(l.followUpAt!, now)}`) })),
    ...never.map((l) => ({ l, tone: "warning" as const, why: L(`New lead, never contacted · ${fmt.relative(l.createdAt, now)}`, `عميل جديد محدش كلمه · ${fmt.relative(l.createdAt, now)}`) })),
    ...stale.map((l) => ({ l, tone: "neutral" as const, why: L(`Last contact ${fmt.relative(l.lastContactAt!, now)}`, `آخر تواصل ${fmt.relative(l.lastContactAt!, now)}`) })),
  ]
    .sort((a, b) => (a.tone === b.tone ? rank[a.l.priority] - rank[b.l.priority] : 0))
    .slice(0, 10)
    .map(({ l, tone, why }) => ({ label: c.name(l.name), sub: `${why} · ${c.src(l.source)} · ${c.name(c.services.get(l.serviceId)?.name)}`, href: `/leads?lead=${l.id}`, tone }));
  const total = overdue.length + never.length + stale.length;
  const unassigned = [...overdue, ...never, ...stale].filter((l) => !l.assignedTo).length;
  return {
    intent: "followup_leads",
    headline: total
      ? L(`${n(total)} open leads need follow-up now — ${n(overdue.length)} are past their follow-up date.`, `${n(total)} عميل مفتوح محتاجين متابعة دلوقتي — منهم ${n(overdue.length)} فات ميعاد متابعتهم.`)
      : L("No open lead is waiting on a follow-up right now.", "مفيش عميل مفتوح مستني متابعة دلوقتي."),
    facts: [
      { label: L("Past follow-up date", "فات ميعاد المتابعة"), value: n(overdue.length) },
      { label: L("New, never contacted", "جداد محدش كلمهم"), value: n(never.length) },
      { label: L("No contact for 5+ days", "من غير تواصل +5 أيام"), value: n(stale.length) },
      { label: L("Of these, unassigned", "منهم من غير مسؤول"), value: n(unassigned) },
    ],
    list,
    insights: [
      ...(overdue.length ? [L(`The oldest overdue follow-up is ${fmt.relative(overdue[0].followUpAt!, now)}.`, `أقدم متابعة متأخرة كانت ${fmt.relative(overdue[0].followUpAt!, now)}.`)] : []),
      ...(unassigned ? [L(`${n(unassigned)} of them have no owner, so nobody is responsible for calling them.`, `${n(unassigned)} منهم مالهمش مسؤول، يعني محدش هيكلمهم.`)] : []),
    ],
    recommendations: [
      L("Work the list top-down today: overdue first, then never-contacted.", "اشتغل على القايمة من فوق لتحت النهارده: المتأخرين الأول وبعدين اللي محدش كلمهم."),
      L("Turn on the 'Lead not booked' automation so a task is created after 24 hours.", "شغّل أتمتة 'العميل ماحجزش' عشان تتعمل مهمة بعد 24 ساعة."),
      ...(unassigned ? [L("Assign every open lead to an owner (round-robin works).", "عيّن مسؤول لكل عميل مفتوح (التوزيع بالدور ينفع).")] : []),
    ],
    references: [
      { label: t2(c, "nav.leads"), href: "/leads", detail: L(`${n(open.length)} open leads checked`, `اتفحص ${n(open.length)} عميل مفتوح`) },
      c.ref("followups", "30d", L("Follow-up backlog and overdue tasks", "المتابعات المتأخرة والمهام")),
    ],
    caveats: [],
  };
}
const t2 = (c: Ctx, k: TKey) => c.t(k);

function biggestProblems(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, p1, fmt, now } = c;
  const r30 = computeAnalytics(ds, base({ preset: "30d" }), now);
  const r90 = computeAnalytics(ds, base({ preset: "90d" }), now);
  type P = { score: number; title: string; detail: string; fix: string; href: string };
  const out: P[] = [];
  const ns = r30.overview.kpis.noShowRate;
  if (ns.change != null && ns.change > 1) out.push({ score: 50 + ns.change * 5, title: L("No-shows are rising", "عدم الحضور بيزيد"), detail: L(`${p1(ns.previous)} → ${p1(ns.value)} (30 days vs previous)`, `من ${p1(ns.previous)} لـ ${p1(ns.value)} (30 يوم مقابل اللي قبلها)`), fix: L("Send a reminder 24h before and confirm by phone the day before.", "ابعت تذكير قبلها بـ 24 ساعة وأكد بالتليفون اليوم اللي قبله."), href: "/analytics?section=appointments" });
  const backlog = r30.followups.leadBacklog;
  if (backlog) out.push({ score: 40 + backlog * 3, title: L("Leads waiting past their follow-up date", "عملاء فات ميعاد متابعتهم"), detail: L(`${n(backlog)} open leads`, `${n(backlog)} عميل مفتوح`), fix: L("Clear them today and turn on the follow-up automation.", "خلّصهم النهارده وشغّل أتمتة المتابعة."), href: "/leads" });
  const overdue = r30.followups.kpis.overdue.value ?? 0;
  if (overdue) out.push({ score: 30 + overdue * 3, title: L("Overdue tasks", "مهام متأخرة"), detail: L(`${n(overdue)} open tasks past due`, `${n(overdue)} مهمة فات ميعادها`), fix: L("Reassign or close them; review workload per person in Team.", "اعد توزيعها أو اقفلها؛ وراجع شغل كل واحد في الفريق."), href: "/tasks?view=overdue" });
  const waiting = ds.conversations.filter((x) => x.state === "waiting_staff" || x.state === "ai_pending");
  if (waiting.length) out.push({ score: 35 + waiting.length * 2, title: L("Patients waiting for a reply", "مرضى مستنيين رد"), detail: L(`${n(waiting.length)} conversations waiting on the team`, `${n(waiting.length)} محادثة مستنية الفريق`), fix: L("Review pending AI drafts — approving one takes a click.", "راجع مسودات الذكاء الاصطناعي المستنية — الموافقة بضغطة."), href: "/inbox" });
  const conv = r30.overview.kpis.conversionRate;
  if (conv.change != null && conv.change < -3) out.push({ score: 45 + Math.abs(conv.change) * 2, title: L("Conversion rate dropped", "معدل التحويل نزل"), detail: L(`${p1(conv.previous)} → ${p1(conv.value)}`, `من ${p1(conv.previous)} لـ ${p1(conv.value)}`), fix: L("Ask the analyst 'How can I improve conversion?' for the weak funnel step.", "اسأل 'إزاي أحسن التحويل؟' عشان تعرف أضعف مرحلة."), href: "/analytics?section=leads" });
  const lost = r90.leads.lostReasons[0];
  if (lost && lost.pct >= 30 && lost.count >= 5) out.push({ score: 20 + lost.pct / 3, title: L("One reason dominates lost leads", "سبب واحد ورا أغلب العملاء اللي خسرناهم"), detail: `${c.t(`lostReason.${lost.reason}`)} · ${p0(lost.pct)} (${n(lost.count)})`, fix: lost.reason === "availability" ? L("Leads can't find a slot that suits them: open more evening and weekend slots, and offer two concrete times in the first reply.", "العملاء مش لاقيين ميعاد مناسب: افتح مواعيد أكتر بالليل وفي الويك إند، واعرض ميعادين محددين في أول رد.") : L("Call back within the first hour — most of these go cold.", "كلمهم في أول ساعة — أغلبهم بيبردوا."), href: "/analytics?section=leads&range=90d" });
  // Patient experience
  const sat = r30.experience.kpis.satisfactionRate;
  if (sat.change != null && sat.change < -3 && (sat.n ?? 0) >= 20) out.push({ score: 45 + Math.abs(sat.change) * 2, title: L("Patient satisfaction is slipping", "رضا المرضى بيقل"), detail: L(`${p0(sat.previous)} → ${p0(sat.value)} rated 4–5 stars`, `من ${p0(sat.previous)} لـ ${p0(sat.value)} قيّموا 4–5 نجوم`), fix: L("Call every patient who rated 1–2 stars within 24 hours, and ask the analyst 'How satisfied are patients?' to find where it's coming from.", "كلم كل مريض قيّم بنجمة أو اتنين خلال 24 ساعة، واسأل 'المرضى راضيين قد إيه؟' عشان تعرف المشكلة منين."), href: "/analytics?section=experience" });
  const lowDoc = r90.team.doctors.filter((d) => d.ratings >= 10 && (d.avgRating ?? 5) < 4).sort((a, b) => (a.avgRating ?? 5) - (b.avgRating ?? 5))[0];
  if (lowDoc) out.push({ score: 30 + (4 - (lowDoc.avgRating ?? 4)) * 30, title: L(`Lower ratings for ${c.name(c.staff.get(lowDoc.doctorId)?.name)}`, `تقييمات أقل لـ ${c.name(c.staff.get(lowDoc.doctorId)?.name)}`), detail: L(`${fmt.rating(lowDoc.avgRating ?? 0)} average over 90 days (${c.sample(lowDoc.ratings)})`, `متوسط ${fmt.rating(lowDoc.avgRating ?? 0)} في 90 يوم (${c.sample(lowDoc.ratings)})`), fix: L("Review waiting times and slot lengths in this clinic — rushed or late visits are the usual cause.", "راجع وقت الانتظار ومدة المواعيد في العيادة دي — الزيارات المستعجلة أو المتأخرة هي السبب المعتاد."), href: "/analytics?section=experience&range=90d" });
  // Responsiveness
  const resp = r30.overview.kpis.responseTime;
  if (resp.value != null && resp.value >= 30) out.push({ score: 25 + Math.min(35, resp.value / 4), title: L("Slow replies to patients", "الرد على المرضى بطيء"), detail: L(`Median first reply: ${fmt.decimal(resp.value)} min`, `وسيط أول رد: ${fmt.decimal(resp.value)} دقيقة`), fix: L("Turn on AI draft replies in the inbox and set a 15-minute reply target during opening hours.", "شغّل مسودات الذكاء الاصطناعي في الإنبوكس وحدد هدف رد خلال 15 دقيقة في ساعات العمل."), href: "/analytics?section=inbox" });
  // Retention
  const ret = r30.patients.kpis.retentionRate;
  if (ret.change != null && ret.change < -3) out.push({ score: 35 + Math.abs(ret.change) * 2, title: L("Fewer patients are coming back", "مرضى أقل بيرجعوا"), detail: L(`90-day retention ${p0(ret.previous)} → ${p0(ret.value)}`, `الاحتفاظ خلال 90 يوم من ${p0(ret.previous)} لـ ${p0(ret.value)}`), fix: L("Book the next visit before patients leave, and run a reactivation campaign for patients not seen in 3+ months.", "احجز الزيارة الجاية قبل ما المريض يمشي، واعمل حملة إعادة تنشيط للي ما جوش من +3 شهور."), href: "/analytics?section=patients" });
  // Cancellations
  const canc = r30.appointments.kpis.cancellationRate;
  if (canc.value != null && canc.value >= 10) out.push({ score: 20 + canc.value, title: L("High cancellation rate", "نسبة إلغاء عالية"), detail: L(`${p1(canc.value)} of appointments in the last 30 days`, `${p1(canc.value)} من المواعيد في آخر 30 يوم`), fix: L("Ask the analyst about appointment patterns to see which days cancel most, and fill freed slots from the waiting list.", "اسأل عن أنماط المواعيد عشان تعرف أنهي أيام فيها إلغاء أكتر، واملأ المواعيد الفاضية من قايمة الانتظار."), href: "/analytics?section=appointments" });
  const docs = r90.team.doctors.filter((d) => (d.completed + d.noShow) >= 20 && (d.noShowRate ?? 0) >= 10);
  for (const d of docs) out.push({ score: 20 + (d.noShowRate ?? 0), title: L(`High no-show rate for ${c.name(c.staff.get(d.doctorId)?.name)}`, `عدم حضور عالي عند ${c.name(c.staff.get(d.doctorId)?.name)}`), detail: L(`${p0(d.noShowRate)} over 90 days`, `${p0(d.noShowRate)} في 90 يوم`), fix: L("Confirm this doctor's appointments by phone the day before.", "أكد مواعيد الدكتور ده بالتليفون اليوم اللي قبله."), href: "/analytics?section=appointments&range=90d" });

  const top = out.sort((a, b) => b.score - a.score).slice(0, 5);
  return {
    intent: "biggest_problems",
    headline: top.length ? L(`I found ${n(top.length)} problems worth your attention — the biggest is: ${top[0].title.toLowerCase()}.`, `لقيت ${n(top.length)} مشاكل محتاجة انتباهك — أكبرهم: ${top[0].title}.`) : L("Nothing stands out as a problem in the last 30–90 days.", "مفيش حاجة واضحة كمشكلة في آخر 30–90 يوم."),
    facts: top.map((p) => ({ label: p.title, value: p.detail })),
    list: top.map((p, i) => ({ label: `${fmt.number(i + 1)}. ${p.title}`, sub: p.detail, href: p.href, tone: i === 0 ? "danger" : "warning" })),
    insights: top.length ? [L("Ranked by how far each metric moved and how many patients or leads it affects.", "مترتبة حسب قد إيه الرقم اتحرك وكام مريض أو عميل متأثر.")] : [],
    recommendations: top.map((p) => p.fix),
    references: [c.ref("overview", "30d", L("30-day KPIs vs previous period", "مؤشرات 30 يوم مقابل اللي قبلها")), c.ref("experience", "30d", L("Patient ratings and engagement", "تقييمات المرضى والتفاعل"))],
    caveats: [],
  };
}

function doctorUtilization(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, fmt, now } = c;
  const end = Math.min(now, sod(now) + DAY);
  const W = { start: sod(now) - 30 * DAY, end };
  const docs = ds.staff.filter((s) => s.role === "doctor" && (ds.branchId === "all" || s.branchId === ds.branchId));
  const rows = docs
    .map((d) => {
      const mine = ds.appointments.filter((a) => a.doctorId === d.id && live(a) && inW(ms(a.startAt), W));
      const days = new Set(mine.map((a) => sod(ms(a.startAt))));
      const capacity = [...days].reduce((s, day) => s + (closeHourFor(new Date(day)) - openHourFor(new Date(day))) * 60, 0);
      const booked = mine.reduce((s, a) => s + a.durationMin, 0);
      const next7 = ds.appointments.filter((a) => a.doctorId === d.id && live(a) && inW(ms(a.startAt), { start: now, end: now + 7 * DAY })).length;
      return { d, days: days.size, booked, util: pct(booked, capacity), next7, visits: mine.length };
    })
    .filter((r) => r.visits > 0)
    .sort((a, b) => (b.util ?? 0) - (a.util ?? 0));
  const top = rows[0];
  const low = rows[rows.length - 1];
  return {
    intent: "doctor_utilization",
    headline: top ? L(`${c.name(top.d.name)} has the highest utilization: ${p0(top.util)} of clinic opening hours booked on the days they worked.`, `${c.name(top.d.name)} أعلى إشغال: ${p0(top.util)} من ساعات فتح العيادة محجوزة في الأيام اللي اشتغل فيها.`) : L("No appointments in the last 30 days to measure.", "مفيش مواعيد في آخر 30 يوم نقيس عليها."),
    facts: rows.slice(0, 6).map((r) => ({ label: c.name(r.d.name), value: p0(r.util), basis: L(`${fmt.decimal(r.booked / 60)} h booked · ${n(r.days)} days`, `${fmt.decimal(r.booked / 60)} ساعة محجوزة · ${n(r.days)} يوم`) })),
    chart: { title: L("Utilization by doctor · last 30 days", "الإشغال لكل دكتور · آخر 30 يوم"), kind: "bar", format: "percent", rows: rows.map((r) => ({ label: c.name(r.d.name), a: r.util == null ? null : Math.round(r.util) })), a: L("Utilization", "الإشغال") },
    insights: [
      ...(top && low && top !== low ? [L(`${c.name(low.d.name)} is the least booked at ${p0(low.util)} — about ${fmt.decimal(((top.util ?? 0) - (low.util ?? 0)) / 100 * (low.days * 12))} more hours could be filled.`, `${c.name(low.d.name)} الأقل حجزاً بـ ${p0(low.util)} — في حوالي ${fmt.decimal(((top.util ?? 0) - (low.util ?? 0)) / 100 * (low.days * 12))} ساعة ممكن تتملي.`)] : []),
      ...rows.filter((r) => r.next7 === 0).map((r) => L(`${c.name(r.d.name)} has no bookings in the next 7 days.`, `${c.name(r.d.name)} مالوش حجوزات في الـ 7 أيام الجاية.`)),
    ],
    recommendations: [
      ...(low ? [L(`Route new ${c.spec(low.d.specialty ?? "general")} leads to ${c.name(low.d.name)} first.`, `وجّه عملاء ${c.spec(low.d.specialty ?? "general")} الجداد لـ ${c.name(low.d.name)} الأول.`)] : []),
      L("Add real doctor schedules so utilization can be measured against actual shifts.", "سجّل جداول الأطباء الحقيقية عشان الإشغال يتقاس على الشيفتات الفعلية."),
    ],
    references: [c.ref("appointments", "30d", L(`${n(rows.reduce((s, r) => s + r.visits, 0))} appointments, last 30 days`, `${n(rows.reduce((s, r) => s + r.visits, 0))} موعد في آخر 30 يوم`))],
    caveats: [L("Doctor schedules aren't recorded yet, so capacity assumes full clinic hours (10 AM–10 PM, Friday from 2 PM) on each day the doctor had appointments.", "جداول الأطباء مش متسجلة لسه، فالطاقة محسوبة على إن الدكتور متاح طول ساعات العيادة (10 الصبح–10 بالليل، والجمعة من 2) في كل يوم كان عنده فيه مواعيد.")],
  };
}

function retention(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, fmt, now } = c;
  const r90 = computeAnalytics(ds, base({ preset: "90d" }), now);
  const visits = new Map<ID, number[]>();
  for (const a of ds.appointments) if (a.status === "completed" && ms(a.startAt) < now) (visits.get(a.patientId) ?? visits.set(a.patientId, []).get(a.patientId)!).push(ms(a.startAt));
  for (const v of visits.values()) v.sort((a, b) => a - b);
  const cohort = [...visits.values()].filter((v) => v[0] >= now - 365 * DAY && v[0] < now - 90 * DAY);
  const back90 = cohort.filter((v) => v.length > 1 && v[1] - v[0] <= 90 * DAY).length;
  const rate90 = pct(back90, cohort.length);
  const gaps = [...visits.values()].flatMap((v) => v.slice(1).map((t, i) => (t - v[i]) / DAY));
  const medianGap = gaps.length ? [...gaps].sort((a, b) => a - b)[gaps.length >> 1] : null;
  const rows = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    d.setMonth(d.getMonth() - (5 - i));
    const s = d.getTime();
    d.setMonth(d.getMonth() + 1);
    const w = { start: s, end: Math.min(d.getTime(), now) };
    const active = [...visits.entries()].filter(([, v]) => v.some((t) => inW(t, w)));
    const returning = active.filter(([, v]) => v[0] < w.start).length;
    return { label: fmt.month(s), a: active.length ? Math.round((returning / active.length) * 100) : null };
  });
  const k = r90.patients.kpis;
  return {
    intent: "retention",
    headline: L(`${p0(rate90)} of new patients come back within 90 days of their first visit.`, `${p0(rate90)} من المرضى الجداد بيرجعوا خلال 90 يوم من أول زيارة.`),
    facts: [
      { label: L("Return within 90 days", "رجوع خلال 90 يوم"), value: p0(rate90), basis: L(`patients first seen 3–12 months ago · ${c.sample(cohort.length)}`, `مرضى أول زيارة ليهم من 3–12 شهر · ${c.sample(cohort.length)}`) },
      { label: L("Returning share of visitors (90 days)", "نسبة الراجعين من الزوار (90 يوم)"), value: p0(k.returningRate.value), basis: c.sample(k.returningRate.n ?? 0) },
      { label: L("Patients with 2+ visits (all time)", "مرضى ليهم زيارتين أو أكتر (كل الوقت)"), value: p0(k.repeatRate.value), basis: c.sample(k.repeatRate.n ?? 0) },
      { label: L("Median days between visits", "وسيط الأيام بين الزيارات"), value: medianGap == null ? "—" : n(medianGap) },
      { label: L("Inactive 180+ days", "غير نشطين +180 يوم"), value: n(k.inactive.value ?? 0) },
    ],
    chart: { title: L("Returning patients as % of monthly visitors", "المرضى الراجعين كنسبة من زوار الشهر"), kind: "line", format: "percent", rows, a: L("Returning %", "% الراجعين") },
    insights: [
      L(`Patients typically return after about ${medianGap == null ? "—" : n(medianGap)} days — a natural moment for a reminder.`, `المرضى عادةً بيرجعوا بعد حوالي ${medianGap == null ? "—" : n(medianGap)} يوم — ده وقت مناسب للتذكير.`),
      ...((k.inactive.value ?? 0) > 0 ? [L(`${n(k.inactive.value ?? 0)} past patients haven't visited for 180+ days.`, `${n(k.inactive.value ?? 0)} مريض ما زاروش من +180 يوم.`)] : []),
    ],
    recommendations: [
      L("Schedule the next visit before the patient leaves the clinic.", "احجز الزيارة الجاية قبل ما المريض يمشي من العيادة."),
      L(`Send a check-in message around day ${medianGap == null ? 60 : Math.round(medianGap * 0.8)} after each visit.`, `ابعت رسالة متابعة حوالي يوم ${medianGap == null ? 60 : Math.round(medianGap * 0.8)} بعد كل زيارة.`),
      L("Use the reactivation campaign for patients inactive 180+ days.", "استخدم حملة إعادة التنشيط للمرضى غير النشطين +180 يوم."),
    ],
    references: [c.ref("patients", "90d", L(`${n(visits.size)} patients with completed visits`, `${n(visits.size)} مريض ليهم زيارات مكتملة`))],
    caveats: cohort.length < 20 ? [L("Small cohort — treat the 90-day rate as indicative.", "العينة صغيرة — اعتبر نسبة الـ 90 يوم مؤشر بس.")] : [],
  };
}

function improveConversion(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, fmt, now } = c;
  const r = computeAnalytics(ds, base({ preset: "90d" }), now);
  const f = r.leads.funnel;
  const steps = f.slice(1).map((s, i) => ({ from: f[i], to: s, rate: s.stepRate ?? 0 })).filter((s) => s.from.count >= 5);
  const weakest = [...steps].sort((a, b) => a.rate - b.rate)[0];
  const lost = r.leads.lostReasons[0];
  const ttc = r.leads.kpis.timeToConvert.value;
  const resp = r.overview.kpis.responseTime.value;
  const srcs = r.leads.sources.filter((s) => s.leads >= 5).sort((a, b) => b.conversionRate - a.conversionRate);
  const stage = (s: (typeof PIPELINE_STAGES)[number]) => c.t(`stages.${s}`);
  return {
    intent: "improve_conversion",
    headline: weakest
      ? L(`The biggest leak is ${stage(weakest.from.stage)} → ${stage(weakest.to.stage)}: only ${p0(weakest.rate)} move on.`, `أكبر تسريب بين ${stage(weakest.from.stage)} و${stage(weakest.to.stage)}: ${p0(weakest.rate)} بس بيكملوا.`)
      : L("Not enough leads in the last 90 days to analyse the funnel.", "مفيش عملاء كفاية في آخر 90 يوم لتحليل المسار."),
    facts: [
      { label: L("Conversion rate (90 days)", "معدل التحويل (90 يوم)"), value: p0(r.leads.kpis.conversionRate.value), basis: c.sample(r.leads.kpis.newLeads.value ?? 0) },
      { label: L("Median time to convert", "وسيط وقت التحويل"), value: ttc == null ? "—" : L(`${fmt.decimal(ttc)} days`, `${fmt.decimal(ttc)} يوم`) },
      { label: L("Median reply time", "وسيط وقت الرد"), value: resp == null ? "—" : L(`${fmt.decimal(resp)} min`, `${fmt.decimal(resp)} دقيقة`), basis: c.sample(r.overview.kpis.responseTime.n ?? 0) },
      ...(lost ? [{ label: L("Top lost reason", "أكتر سبب خسارة"), value: `${c.t(`lostReason.${lost.reason}`)} · ${p0(lost.pct)}`, basis: c.sample(r.leads.lostReasons.reduce((s, x) => s + x.count, 0)) }] : []),
      { label: L("New leads never contacted", "عملاء جداد محدش كلمهم"), value: n(r.followups.neverContacted) },
    ],
    chart: { title: L("Funnel step conversion · leads created in the last 90 days", "التحويل بين مراحل المسار · عملاء آخر 90 يوم"), kind: "bar", format: "number", rows: f.map((s) => ({ label: stage(s.stage), a: s.count })), a: L("Leads reaching stage", "العملاء اللي وصلوا المرحلة") },
    insights: [
      ...(srcs.length >= 2 ? [L(`${c.src(srcs[0].source)} converts at ${p0(srcs[0].conversionRate)} vs ${p0(srcs[srcs.length - 1].conversionRate)} for ${c.src(srcs[srcs.length - 1].source)}.`, `${c.src(srcs[0].source)} بيحوّل ${p0(srcs[0].conversionRate)} مقابل ${p0(srcs[srcs.length - 1].conversionRate)} لـ ${c.src(srcs[srcs.length - 1].source)}.`)] : []),
      ...(lost ? [L(`"${c.t(`lostReason.${lost.reason}`)}" explains ${p0(lost.pct)} of lost leads.`, `"${c.t(`lostReason.${lost.reason}`)}" ورا ${p0(lost.pct)} من العملاء اللي خسرناهم.`)] : []),
    ],
    recommendations: [
      ...(weakest && ["new", "contacted"].includes(weakest.from.stage) ? [L("Reply to every new lead within 15 minutes — speed matters most at the first step.", "رد على كل عميل جديد خلال 15 دقيقة — السرعة أهم حاجة في أول مرحلة.")] : []),
      ...(weakest && ["qualified", "booking_requested"].includes(weakest.from.stage) ? [L("Offer two concrete time slots in the same message instead of asking when they're free.", "اعرض ميعادين محددين في نفس الرسالة بدل ما تسأل إمتى فاضي.")] : []),
      ...(weakest && weakest.from.stage === "booked" ? [L("Booked leads aren't showing up: add a reminder 24h before and a confirmation call.", "العملاء اللي حجزوا مش بيحضروا: زوّد تذكير قبلها بـ 24 ساعة ومكالمة تأكيد.")] : []),
      ...(lost?.reason === "availability" ? [L("Leads are lost for lack of a suitable slot: open more evening/weekend capacity and keep a waiting list for cancellations.", "العملاء بيضيعوا عشان مفيش ميعاد مناسب: افتح مواعيد أكتر بالليل والويك إند، واعمل قايمة انتظار للمواعيد اللي بتتلغي.")] : []),
      ...(resp != null && resp > 15 ? [L(`Cut the median reply time (${fmt.decimal(resp)} min) to under 15 minutes — use AI draft replies for the first response.`, `قلّل وسيط وقت الرد (${fmt.decimal(resp)} دقيقة) لأقل من 15 دقيقة — استخدم مسودات الذكاء الاصطناعي لأول رد.`)] : []),
      ...(lost?.reason === "no_response" ? [L("Add a second and third follow-up attempt on different channels.", "زوّد محاولة متابعة تانية وتالتة على قنوات مختلفة.")] : []),
      ...(r.followups.neverContacted ? [L(`Contact the ${n(r.followups.neverContacted)} new leads nobody has called yet.`, `كلم الـ ${n(r.followups.neverContacted)} عملاء الجداد اللي محدش كلمهم.`)] : []),
    ],
    references: [c.ref("leads", "90d", L(`${n(f[0]?.count ?? 0)} leads created in 90 days`, `${n(f[0]?.count ?? 0)} عميل اتسجلوا في 90 يوم`))],
    caveats: [L("Recent leads may still convert, so the newest weeks look weaker than they'll end up.", "العملاء الجداد ممكن لسه يتحولوا، فآخر أسابيع بتبان أضعف من الحقيقة.")],
  };
}

function bestServices(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, fmt, now } = c;
  const end = sod(now) + DAY;
  const W = { start: end - 90 * DAY, end };
  const P = { start: W.start - 90 * DAY, end: W.start };
  const agg = (w: Window) => {
    const m = new Map<ID, { visits: number; ratings: number[]; leads: number; converted: number }>();
    const get = (id: ID) => m.get(id) ?? m.set(id, { visits: 0, ratings: [], leads: 0, converted: 0 }).get(id)!;
    for (const a of ds.appointments) {
      if (a.status !== "completed" || !inW(ms(a.startAt), w)) continue;
      const x = get(a.serviceId);
      x.visits++;
      if (a.rating != null) x.ratings.push(a.rating);
    }
    for (const l of ds.leads) {
      if (!inW(ms(l.createdAt), w)) continue;
      const x = get(l.serviceId);
      x.leads++;
      if (l.stage === "converted" || l.convertedAt) x.converted++;
    }
    return m;
  };
  const cur = agg(W);
  const prev = agg(P);
  const totalVisits = [...cur.values()].reduce((s, x) => s + x.visits, 0);
  const rows = [...cur.entries()]
    .map(([id, x]) => {
      const pv = prev.get(id)?.visits ?? 0;
      const rating = x.ratings.length ? x.ratings.reduce((s, r) => s + r, 0) / x.ratings.length : null;
      return { id, ...x, rating, conv: pct(x.converted, x.leads), growth: pv >= 5 ? ((x.visits - pv) / pv) * 100 : null };
    })
    .filter((r) => r.visits > 0 || r.leads > 0)
    .sort((a, b) => b.visits - a.visits);
  const top = rows[0];
  const growth = rows.filter((r) => r.growth != null && r.visits >= 5).sort((a, b) => b.growth! - a.growth!)[0];
  const loved = rows.filter((r) => r.ratings.length >= 8).sort((a, b) => b.rating! - a.rating!)[0];
  const leaky = rows.filter((r) => r.leads >= 8 && r.conv != null).sort((a, b) => a.conv! - b.conv!)[0];
  const svc = (id: ID) => c.name(c.services.get(id)?.name);
  return {
    intent: "best_services",
    headline: top?.visits
      ? L(`${svc(top.id)} is your most-delivered service — ${n(top.visits)} completed visits (${p0((top.visits / totalVisits) * 100)}) in the last 90 days.`, `${svc(top.id)} أكتر خدمة بتتقدم — ${n(top.visits)} زيارة مكتملة (${p0((top.visits / totalVisits) * 100)}) في آخر 90 يوم.`)
      : L("No completed visits in the last 90 days.", "مفيش زيارات مكتملة في آخر 90 يوم."),
    facts: rows.slice(0, 5).map((r) => ({
      label: svc(r.id),
      value: L(`${n(r.visits)} visits`, `${n(r.visits)} زيارة`),
      basis: [r.rating != null ? fmt.rating(r.rating) : null, r.leads ? L(`${n(r.leads)} leads · ${p0(r.conv)} converted`, `${n(r.leads)} عميل · ${p0(r.conv)} اتحولوا`) : null].filter(Boolean).join(" · "),
    })),
    chart: { title: L("Completed visits by service · last 90 days", "الزيارات المكتملة حسب الخدمة · آخر 90 يوم"), kind: "bar", format: "number", rows: rows.slice(0, 8).map((r) => ({ label: svc(r.id), a: r.visits })), a: L("Visits", "الزيارات") },
    insights: [
      ...(growth ? [L(`${svc(growth.id)} grew fastest: ${growth.growth! >= 0 ? "+" : "−"}${p0(Math.abs(growth.growth!))} more visits than the previous 90 days.`, `${svc(growth.id)} الأسرع نمواً: ${growth.growth! >= 0 ? "+" : "−"}${p0(Math.abs(growth.growth!))} زيارات أكتر من الـ 90 يوم اللي قبلها.`)] : []),
      ...(loved ? [L(`${svc(loved.id)} has the happiest patients: ${fmt.rating(loved.rating!)} (${c.sample(loved.ratings.length)}).`, `${svc(loved.id)} مرضاها الأكتر رضا: ${fmt.rating(loved.rating!)} (${c.sample(loved.ratings.length)}).`)] : []),
      ...(leaky ? [L(`${svc(leaky.id)} attracts ${n(leaky.leads)} leads but only ${p0(leaky.conv)} become patients — demand is there, conversion isn't.`, `${svc(leaky.id)} بتجيب ${n(leaky.leads)} عميل بس ${p0(leaky.conv)} بس بيبقوا مرضى — الطلب موجود والتحويل ضعيف.`)] : []),
    ],
    recommendations: [
      ...(top?.visits ? [L(`Protect doctor capacity for ${svc(top.id)} so demand doesn't turn into long waits.`, `احجز وقت أطباء كفاية لـ ${svc(top.id)} عشان الطلب مايتحولش لانتظار طويل.`)] : []),
      ...(growth ? [L(`Build on the momentum of ${svc(growth.id)} with a follow-up campaign to past patients.`, `استغل نمو ${svc(growth.id)} بحملة متابعة للمرضى القدام.`)] : []),
      ...(leaky ? [L(`Review how ${svc(leaky.id)} enquiries are answered — send a treatment overview and offer a consultation slot in the first reply.`, `راجع الرد على استفسارات ${svc(leaky.id)} — ابعت نبذة عن العلاج واعرض ميعاد كشف في أول رد.`)] : []),
    ],
    references: [c.ref("appointments", "90d", L(`${n(totalVisits)} completed visits in 90 days`, `${n(totalVisits)} زيارة مكتملة في 90 يوم`))],
    caveats: [L("Services are ranked by completed visits; ratings need at least 8 reviews to be compared.", "الخدمات مترتبة حسب الزيارات المكتملة؛ والتقييمات محتاجة 8 مراجعات على الأقل للمقارنة.")],
  };
}

function satisfaction(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, fmt, now } = c;
  const r30 = computeAnalytics(ds, base({ preset: "30d" }), now);
  const r90 = computeAnalytics(ds, base({ preset: "90d" }), now);
  const k = r30.experience.kpis;
  const docs = r90.experience.byDoctor;
  const clinicAvg = r90.experience.kpis.avgRating.value;
  const low = docs.filter((d) => (d.secondary ?? 0) >= 8 && clinicAvg != null && d.value <= clinicAvg - 0.3).sort((a, b) => a.value - b.value)[0];
  const high = docs.filter((d) => (d.secondary ?? 0) >= 8).sort((a, b) => b.value - a.value)[0];
  const specs = r90.experience.bySpecialty;
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    d.setMonth(d.getMonth() - (5 - i));
    const s = d.getTime();
    d.setMonth(d.getMonth() + 1);
    const w = { start: s, end: Math.min(d.getTime(), now) };
    const rated = ds.appointments.filter((a) => a.status === "completed" && a.rating != null && inW(ms(a.startAt), w));
    return { label: fmt.month(s), a: rated.length ? Math.round((rated.filter((a) => a.rating! >= SATISFIED_MIN).length / rated.length) * 100) : null };
  });
  const detractors: ListItem[] = ds.appointments
    .filter((a) => a.status === "completed" && a.rating != null && a.rating <= DETRACTOR_MAX && now - ms(a.startAt) < 30 * DAY)
    .sort((a, b) => b.startAt.localeCompare(a.startAt))
    .slice(0, 6)
    .map((a) => ({
      label: c.name(c.patients.get(a.patientId)?.name),
      sub: `${fmt.rating(a.rating!)} · ${c.name(c.services.get(a.serviceId)?.name)} · ${c.name(c.staff.get(a.doctorId)?.name)} · ${fmt.relative(a.startAt, now)}`,
      href: `/patients/${a.patientId}?tab=appointments`,
      tone: "danger" as const,
    }));
  const dropping = k.satisfactionRate.change != null && k.satisfactionRate.change < -2;
  return {
    intent: "satisfaction",
    headline:
      k.avgRating.value == null
        ? L("No patient ratings in the last 30 days yet.", "مفيش تقييمات من المرضى في آخر 30 يوم لسه.")
        : L(`Patients rate their visits ${fmt.rating(k.avgRating.value)} on average — ${p0(k.satisfactionRate.value)} gave 4 or 5 stars in the last 30 days.`, `المرضى بيقيّموا زياراتهم ${fmt.rating(k.avgRating.value)} في المتوسط — ${p0(k.satisfactionRate.value)} ادّوا 4 أو 5 نجوم في آخر 30 يوم.`),
    facts: [
      { label: L("Average rating (30 days)", "متوسط التقييم (30 يوم)"), value: k.avgRating.value == null ? "—" : fmt.rating(k.avgRating.value), basis: k.avgRating.previous != null ? L(`previous ${fmt.rating(k.avgRating.previous)}`, `السابق ${fmt.rating(k.avgRating.previous)}`) : c.sample(k.avgRating.n ?? 0) },
      { label: L("Satisfied (4–5 stars)", "راضيين (4–5 نجوم)"), value: p0(k.satisfactionRate.value), basis: c.sample(k.satisfactionRate.n ?? 0) },
      { label: L("Unhappy (1–2 stars)", "مش راضيين (1–2 نجمة)"), value: n(k.detractors.value ?? 0) },
      { label: L("Visits with feedback", "زيارات عليها تقييم"), value: p0(k.feedbackRate.value), basis: c.sample(k.feedbackRate.n ?? 0) },
      ...(high ? [{ label: L("Highest-rated doctor (90 days)", "أعلى دكتور في التقييم (90 يوم)"), value: `${c.name(c.staff.get(high.key)?.name)} · ${fmt.rating(high.value)}`, basis: c.sample(high.secondary ?? 0) }] : []),
      ...(low ? [{ label: L("Below clinic average", "أقل من متوسط العيادة"), value: `${c.name(c.staff.get(low.key)?.name)} · ${fmt.rating(low.value)}`, basis: c.sample(low.secondary ?? 0) }] : []),
    ],
    chart: { title: L("Satisfied patients (4–5 stars) by month", "المرضى الراضيين (4–5 نجوم) كل شهر"), kind: "line", format: "percent", rows: months, a: L("Satisfied %", "% الراضيين") },
    list: detractors.length ? detractors : undefined,
    insights: [
      ...(dropping ? [L(`Satisfaction fell ${fmt.decimal(Math.abs(k.satisfactionRate.change!))} points vs the previous 30 days.`, `الرضا نزل ${fmt.decimal(Math.abs(k.satisfactionRate.change!))} نقطة مقارنة بالـ 30 يوم اللي قبلها.`)] : []),
      ...(low && clinicAvg != null ? [L(`${c.name(c.staff.get(low.key)?.name)}'s patients rate ${fmt.rating(low.value)} vs ${fmt.rating(clinicAvg)} clinic-wide — the clearest gap.`, `مرضى ${c.name(c.staff.get(low.key)?.name)} بيقيّموا ${fmt.rating(low.value)} مقابل ${fmt.rating(clinicAvg)} للعيادة كلها — ده أوضح فرق.`)] : []),
      ...(specs.length >= 2 ? [L(`By specialty, ${c.spec(specs[0].key as Specialty)} rates highest (${fmt.rating(specs[0].value)}) and ${c.spec(specs[specs.length - 1].key as Specialty)} lowest (${fmt.rating(specs[specs.length - 1].value)}).`, `حسب التخصص، ${c.spec(specs[0].key as Specialty)} الأعلى (${fmt.rating(specs[0].value)}) و${c.spec(specs[specs.length - 1].key as Specialty)} الأقل (${fmt.rating(specs[specs.length - 1].value)}).`)] : []),
      ...((k.feedbackRate.value ?? 100) < 60 ? [L(`Only ${p0(k.feedbackRate.value)} of visits get rated, so the picture is partial.`, `${p0(k.feedbackRate.value)} بس من الزيارات عليها تقييم، فالصورة مش كاملة.`)] : []),
    ],
    recommendations: [
      ...(detractors.length ? [L(`Call the ${n(detractors.length)} unhappy patients listed above within 24 hours — a quick call often turns them around.`, `كلم الـ ${n(detractors.length)} مرضى اللي مش راضيين في القايمة خلال 24 ساعة — مكالمة سريعة كتير بتغيّر رأيهم.`)] : []),
      ...(low ? [L(`Review waiting times and slot lengths in ${c.name(c.staff.get(low.key)?.name)}'s clinic; rushed or delayed visits are the usual cause.`, `راجع وقت الانتظار ومدة المواعيد في عيادة ${c.name(c.staff.get(low.key)?.name)}؛ الزيارات المستعجلة أو المتأخرة هي السبب المعتاد.`)] : []),
      L("Send a one-question rating message after every visit (post-visit automation) to raise the feedback rate.", "ابعت رسالة تقييم بسؤال واحد بعد كل زيارة (أتمتة ما بعد الزيارة) عشان تزود نسبة التقييمات."),
      ...(high ? [L(`Share what works in ${c.name(c.staff.get(high.key)?.name)}'s clinic with the rest of the team.`, `شارك اللي ناجح في عيادة ${c.name(c.staff.get(high.key)?.name)} مع باقي الفريق.`)] : []),
    ],
    references: [c.ref("experience", "30d", L(`${n(k.avgRating.n ?? 0)} ratings in 30 days`, `${n(k.avgRating.n ?? 0)} تقييم في 30 يوم`))],
    caveats: [L("Ratings are the 1–5 star feedback patients give after completed visits. Doctors need at least 8 ratings to be compared.", "التقييمات هي النجوم (1–5) اللي المرضى بيدّوها بعد الزيارات المكتملة. الدكتور محتاج 8 تقييمات على الأقل للمقارنة.")],
  };
}

function teamPerformance(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, fmt, now } = c;
  const r = computeAnalytics(ds, base({ preset: "30d" }), now);
  const rows = r.team.staff.filter((s) => s.role !== "owner");
  const withLeads = rows.filter((s) => s.leads >= 5);
  const topConv = [...withLeads].sort((a, b) => (b.conversionRate ?? 0) - (a.conversionRate ?? 0))[0];
  const lowConv = [...withLeads].sort((a, b) => (a.conversionRate ?? 0) - (b.conversionRate ?? 0))[0];
  const responders = rows.filter((s) => s.medianResponseMin != null && s.messagesSent >= 5);
  const slowest = [...responders].sort((a, b) => b.medianResponseMin! - a.medianResponseMin!)[0];
  const fastest = [...responders].sort((a, b) => a.medianResponseMin! - b.medianResponseMin!)[0];
  const overdue = [...rows].sort((a, b) => b.overdueOpen - a.overdueOpen)[0];
  const loads = rows.filter((s) => s.leads > 0).map((s) => s.leads);
  const imbalance = loads.length >= 2 ? Math.max(...loads) / Math.max(1, Math.min(...loads)) : 1;
  const name = (id: ID) => c.name(c.staff.get(id)?.name);
  const mins = (v: number | null) => (v == null ? "—" : v >= 120 ? L(`${fmt.decimal(v / 60)} h`, `${fmt.decimal(v / 60)} ساعة`) : L(`${fmt.decimal(v)} min`, `${fmt.decimal(v)} دقيقة`));
  return {
    intent: "team_performance",
    headline: topConv
      ? L(`${name(topConv.staffId)} leads the front desk: ${p0(topConv.conversionRate)} of their leads became patients in the last 30 days.`, `${name(topConv.staffId)} الأفضل في الاستقبال: ${p0(topConv.conversionRate)} من عملائه بقوا مرضى في آخر 30 يوم.`)
      : L("Not enough lead activity in the last 30 days to compare the team.", "مفيش نشاط كفاية في آخر 30 يوم لمقارنة الفريق."),
    facts: rows.slice(0, 6).map((s) => ({
      label: name(s.staffId),
      value: L(`${n(s.leads)} leads · ${p0(s.conversionRate)} converted`, `${n(s.leads)} عميل · ${p0(s.conversionRate)} اتحولوا`),
      basis: L(`tasks ${n(s.tasksDone)}/${n(s.tasksDue)} · on time ${p0(s.onTimeRate)} · reply ${mins(s.medianResponseMin)}`, `مهام ${n(s.tasksDone)}/${n(s.tasksDue)} · في الميعاد ${p0(s.onTimeRate)} · الرد ${mins(s.medianResponseMin)}`),
    })),
    chart: { title: L("Leads handled and converted · last 30 days", "العملاء اللي اتعاملوا معاهم واتحولوا · آخر 30 يوم"), kind: "bar", format: "number", rows: rows.filter((s) => s.leads).map((s) => ({ label: name(s.staffId), a: s.leads, b: s.converted })), a: L("Leads", "العملاء"), b: L("Converted", "اتحولوا") },
    insights: [
      ...(topConv && lowConv && topConv !== lowConv ? [L(`Conversion ranges from ${p0(lowConv.conversionRate)} (${name(lowConv.staffId)}) to ${p0(topConv.conversionRate)} (${name(topConv.staffId)}).`, `التحويل من ${p0(lowConv.conversionRate)} (${name(lowConv.staffId)}) لحد ${p0(topConv.conversionRate)} (${name(topConv.staffId)}).`)] : []),
      ...(slowest && fastest && slowest !== fastest ? [L(`Reply speed: ${name(fastest.staffId)} answers in ${mins(fastest.medianResponseMin)}, ${name(slowest.staffId)} in ${mins(slowest.medianResponseMin)}.`, `سرعة الرد: ${name(fastest.staffId)} بيرد في ${mins(fastest.medianResponseMin)}، و${name(slowest.staffId)} في ${mins(slowest.medianResponseMin)}.`)] : []),
      ...(overdue && overdue.overdueOpen >= 2 ? [L(`${name(overdue.staffId)} has ${n(overdue.overdueOpen)} overdue tasks — the largest backlog.`, `${name(overdue.staffId)} عنده ${n(overdue.overdueOpen)} مهام متأخرة — أكبر تراكم.`)] : []),
      ...(imbalance >= 2.5 ? [L(`Workload is uneven: the busiest person handles ${fmt.decimal(imbalance)}× the leads of the quietest.`, `توزيع الشغل مش متوازن: أكتر واحد عنده ${fmt.decimal(imbalance)}× عملاء أقل واحد.`)] : []),
    ],
    recommendations: [
      ...(imbalance >= 2.5 ? [L("Switch lead assignment to round-robin (Settings → CRM) to even out the workload.", "خلي توزيع العملاء بالدور (الإعدادات ← CRM) عشان الشغل يتوزع بالتساوي.")] : []),
      ...(overdue && overdue.overdueOpen >= 2 ? [L(`Clear or reassign ${name(overdue.staffId)}'s overdue tasks today.`, `خلّص أو اعد توزيع مهام ${name(overdue.staffId)} المتأخرة النهارده.`)] : []),
      ...(topConv && lowConv && topConv !== lowConv ? [L(`Pair ${name(lowConv.staffId)} with ${name(topConv.staffId)} for a few calls to share what works.`, `خلي ${name(lowConv.staffId)} يحضر كام مكالمة مع ${name(topConv.staffId)} عشان يتعلم اللي بينجح.`)] : []),
      L("Set a shared target: first reply within 15 minutes and no task overdue by more than a day.", "حدد هدف للفريق: أول رد خلال 15 دقيقة ومفيش مهمة متأخرة أكتر من يوم."),
    ],
    references: [c.ref("team", "30d", L(`${n(rows.length)} front-desk team members`, `${n(rows.length)} من فريق الاستقبال`))],
    caveats: [L("Conversion is counted on leads assigned to each person; team members with fewer than 5 leads aren't ranked.", "التحويل محسوب على العملاء المتعيّنين لكل واحد؛ واللي عنده أقل من 5 عملاء مش داخل في الترتيب.")],
  };
}

function bottlenecks(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, fmt, now } = c;
  const r = computeAnalytics(ds, base({ preset: "30d" }), now);
  const staleDays = 5;
  const open = ds.leads.filter((l) => l.status === "open" && l.stage !== "converted");
  const stuck = open.filter((l) => now - ms(l.stageChangedAt) > staleDays * DAY);
  const byStage = (PIPELINE_STAGES.filter((s) => s !== "converted") as PipelineStage[]).map((s) => ({ stage: s, count: stuck.filter((l) => l.stage === s).length }));
  const worstStage = [...byStage].sort((a, b) => b.count - a.count)[0];
  const requested = ds.appointments.filter((a) => a.status === "requested" && ms(a.startAt) > now);
  const tomorrow0 = sod(now) + DAY;
  const unconfirmed = ds.appointments.filter((a) => a.status === "pending" && inW(ms(a.startAt), { start: tomorrow0, end: tomorrow0 + DAY }));
  const waiting = ds.conversations.filter((x) => x.state === "waiting_staff" || x.state === "ai_pending");
  const waitingLong = waiting.filter((x) => now - ms(x.lastMessageAt) > 60 * 60_000);
  const overdueTasks = r.followups.kpis.overdue.value ?? 0;
  const resp = r.overview.kpis.responseTime.value;
  const stage = (s: PipelineStage) => c.t(`stages.${s}`);
  type B = { score: number; title: string; detail: string; fix: string; href: string };
  const items: B[] = [];
  if (worstStage && worstStage.count) items.push({ score: 30 + worstStage.count * 2, title: L(`Leads stuck at "${stage(worstStage.stage)}"`, `عملاء واقفين عند "${stage(worstStage.stage)}"`), detail: L(`${n(worstStage.count)} open leads haven't moved in ${staleDays}+ days`, `${n(worstStage.count)} عميل ما اتحركوش من +${staleDays} أيام`), fix: L("Review the pipeline column and give each stuck lead a next step and an owner.", "راجع العمود ده في المسار وحدد لكل عميل خطوة جاية ومسؤول."), href: "/pipeline" });
  if (requested.length) items.push({ score: 35 + requested.length * 3, title: L("Booking requests not confirmed", "طلبات حجز مستنية تأكيد"), detail: L(`${n(requested.length)} upcoming appointments still "requested"`, `${n(requested.length)} موعد جاي لسه "مطلوب"`), fix: L("Confirm or reschedule each request today — unconfirmed requests are the most likely no-shows.", "أكد أو غيّر ميعاد كل طلب النهارده — الطلبات اللي مش متأكدة هي الأكتر غياباً."), href: "/appointments" });
  if (unconfirmed.length) items.push({ score: 30 + unconfirmed.length * 3, title: L("Tomorrow's visits not confirmed", "مواعيد بكرة مش متأكدة"), detail: L(`${n(unconfirmed.length)} pending appointments tomorrow`, `${n(unconfirmed.length)} موعد معلّق بكرة`), fix: L("Send the reminder template now and call anyone who hasn't replied by evening.", "ابعت رسالة التذكير دلوقتي وكلم اللي ما ردش لحد بالليل."), href: "/appointments" });
  if (waitingLong.length) items.push({ score: 35 + waitingLong.length * 3, title: L("Patients waiting over an hour for a reply", "مرضى مستنيين رد أكتر من ساعة"), detail: L(`${n(waitingLong.length)} of ${n(waiting.length)} waiting conversations`, `${n(waitingLong.length)} من ${n(waiting.length)} محادثة مستنية`), fix: L("Approve pending AI drafts and assign unowned conversations.", "وافق على مسودات الذكاء الاصطناعي المستنية وعيّن مسؤول للمحادثات اللي من غير صاحب."), href: "/inbox" });
  if (overdueTasks) items.push({ score: 25 + overdueTasks * 2, title: L("Overdue follow-up tasks", "مهام متابعة متأخرة"), detail: L(`${n(overdueTasks)} tasks past due`, `${n(overdueTasks)} مهمة فات ميعادها`), fix: L("Clear or reassign overdue tasks; check who is overloaded in Team.", "خلّص أو اعد توزيع المهام المتأخرة؛ وشوف مين عليه شغل كتير في الفريق."), href: "/tasks?view=overdue" });
  if (resp != null && resp > 20) items.push({ score: 20 + Math.min(30, resp / 3), title: L("Slow first replies", "أول رد بطيء"), detail: L(`Median ${fmt.decimal(resp)} min over 30 days`, `الوسيط ${fmt.decimal(resp)} دقيقة في 30 يوم`), fix: L("Use AI draft replies for first responses and keep someone on the inbox during peak hours.", "استخدم مسودات الذكاء الاصطناعي لأول رد وخلي حد على الإنبوكس في وقت الذروة."), href: "/analytics?section=inbox" });
  const top = items.sort((a, b) => b.score - a.score).slice(0, 5);
  return {
    intent: "bottlenecks",
    headline: top.length
      ? L(`The biggest operational bottleneck right now: ${top[0].title.toLowerCase()} (${top[0].detail}).`, `أكبر اختناق في الشغل دلوقتي: ${top[0].title} (${top[0].detail}).`)
      : L("No operational bottlenecks stand out right now — leads, bookings and replies are flowing.", "مفيش اختناقات واضحة دلوقتي — العملاء والحجوزات والردود ماشيين كويس."),
    facts: [
      { label: L(`Leads stuck ${staleDays}+ days`, `عملاء واقفين +${staleDays} أيام`), value: n(stuck.length), basis: L(`of ${n(open.length)} open`, `من ${n(open.length)} مفتوح`) },
      { label: L("Unconfirmed booking requests", "طلبات حجز مش متأكدة"), value: n(requested.length) },
      { label: L("Tomorrow, not confirmed", "بكرة، مش متأكد"), value: n(unconfirmed.length) },
      { label: L("Conversations waiting 1h+", "محادثات مستنية +1 ساعة"), value: n(waitingLong.length) },
      { label: L("Overdue tasks", "مهام متأخرة"), value: n(overdueTasks) },
    ],
    chart: { title: L(`Open leads with no movement for ${staleDays}+ days, by stage`, `عملاء مفتوحين ما اتحركوش +${staleDays} أيام، حسب المرحلة`), kind: "bar", format: "number", rows: byStage.map((s) => ({ label: stage(s.stage), a: s.count })), a: L("Stuck leads", "عملاء واقفين") },
    list: top.map((p, i) => ({ label: `${fmt.number(i + 1)}. ${p.title}`, sub: p.detail, href: p.href, tone: i === 0 ? ("danger" as const) : ("warning" as const) })),
    insights: top.length ? [L("Ranked by how many patients or leads are waiting at each step and for how long.", "مترتبة حسب عدد المرضى أو العملاء المستنيين في كل خطوة ومدة الانتظار.")] : [],
    recommendations: top.map((p) => p.fix),
    references: [{ label: c.t("nav.pipeline"), href: "/pipeline", detail: L(`${n(open.length)} open leads`, `${n(open.length)} عميل مفتوح`) }, c.ref("followups", "30d", L("Follow-up backlog", "المتابعات المتأخرة"))],
    caveats: [],
  };
}

function appointmentPatterns(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, p1, fmt, now } = c;
  const end = Math.min(now, sod(now) + DAY);
  const W = { start: end - 90 * DAY, end };
  const list = ds.appointments.filter((a) => inW(ms(a.startAt), W));
  const live = list.filter((a) => a.status !== "cancelled");
  const dayName = (d: number) => fmt.weekday(new Date(2026, 0, 4 + d));
  const hourLabel = (h: number) => fmt.time(new Date(2026, 0, 1, h));
  // Saturday-first week (Egypt)
  const ORDER = [6, 0, 1, 2, 3, 4, 5];
  const byDay = ORDER.map((d) => {
    const all = list.filter((a) => new Date(a.startAt).getDay() === d);
    const cancelled = all.filter((a) => a.status === "cancelled").length;
    return { d, total: all.length, live: all.length - cancelled, cancelRate: pct(cancelled, all.length) };
  });
  const byHour = new Map<number, number>();
  for (const a of live) byHour.set(new Date(a.startAt).getHours(), (byHour.get(new Date(a.startAt).getHours()) ?? 0) + 1);
  const hours = [...byHour.entries()].sort((a, b) => b[1] - a[1]);
  const busiest = [...byDay].sort((a, b) => b.live - a.live)[0];
  const quietest = [...byDay].filter((x) => x.total).sort((a, b) => a.live - b.live)[0];
  const worstCancel = [...byDay].filter((x) => x.total >= 15).sort((a, b) => (b.cancelRate ?? 0) - (a.cancelRate ?? 0))[0];
  const cancelAll = pct(list.filter((a) => a.status === "cancelled").length, list.length);
  const perDay = live.length / 90;
  const quietHours = hours.length >= 4 ? hours.slice(-2).map(([h]) => hourLabel(h)) : [];
  return {
    intent: "appointment_patterns",
    headline: busiest
      ? L(`${dayName(busiest.d)} is your busiest day and ${hours[0] ? hourLabel(hours[0][0]) : "—"} your busiest hour (last 90 days).`, `${dayName(busiest.d)} أزحم يوم و${hours[0] ? hourLabel(hours[0][0]) : "—"} أزحم ساعة (آخر 90 يوم).`)
      : L("No appointments in the last 90 days.", "مفيش مواعيد في آخر 90 يوم."),
    facts: [
      { label: L("Appointments per day", "مواعيد في اليوم"), value: fmt.decimal(perDay), basis: c.sample(live.length) },
      ...(busiest ? [{ label: L("Busiest day", "أزحم يوم"), value: `${dayName(busiest.d)} · ${n(busiest.live)}` }] : []),
      ...(quietest ? [{ label: L("Quietest day", "أهدى يوم"), value: `${dayName(quietest.d)} · ${n(quietest.live)}` }] : []),
      ...(hours[0] ? [{ label: L("Peak hour", "ساعة الذروة"), value: `${hourLabel(hours[0][0])} · ${n(hours[0][1])}` }] : []),
      { label: L("Cancellation rate", "نسبة الإلغاء"), value: p1(cancelAll), basis: c.sample(list.length) },
      ...(worstCancel ? [{ label: L("Most cancellations", "أكتر إلغاء"), value: `${dayName(worstCancel.d)} · ${p0(worstCancel.cancelRate)}`, basis: c.sample(worstCancel.total) }] : []),
    ],
    chart: { title: L("Appointments by weekday · last 90 days (excl. cancelled)", "المواعيد حسب اليوم · آخر 90 يوم (من غير الملغية)"), kind: "bar", format: "number", rows: byDay.map((x) => ({ label: dayName(x.d), a: x.live })), a: L("Appointments", "المواعيد") },
    insights: [
      ...(worstCancel && cancelAll != null && (worstCancel.cancelRate ?? 0) > cancelAll + 4 ? [L(`${dayName(worstCancel.d)} cancellations run at ${p0(worstCancel.cancelRate)} vs ${p0(cancelAll)} overall.`, `الإلغاء يوم ${dayName(worstCancel.d)} ${p0(worstCancel.cancelRate)} مقابل ${p0(cancelAll)} في المتوسط.`)] : []),
      ...(busiest && quietest && busiest !== quietest ? [L(`${dayName(busiest.d)} has ${fmt.decimal(busiest.live / Math.max(1, quietest.live))}× the bookings of ${dayName(quietest.d)}.`, `يوم ${dayName(busiest.d)} فيه ${fmt.decimal(busiest.live / Math.max(1, quietest.live))}× حجوزات يوم ${dayName(quietest.d)}.`)] : []),
      ...(quietHours.length ? [L(`The quietest hours are ${quietHours.join(" and ")} — open capacity to fill.`, `أهدى ساعات هي ${quietHours.join(" و")} — طاقة فاضية ممكن تتملي.`)] : []),
    ],
    recommendations: [
      ...(worstCancel ? [L(`Confirm ${dayName(worstCancel.d)} appointments by phone the day before and keep a short waiting list for that day.`, `أكد مواعيد يوم ${dayName(worstCancel.d)} بالتليفون اليوم اللي قبله وخلي في قايمة انتظار صغيرة لليوم ده.`)] : []),
      ...(quietest ? [L(`Offer ${dayName(quietest.d)} slots first to new leads and in follow-up campaigns to balance the week.`, `اعرض مواعيد يوم ${dayName(quietest.d)} الأول على العملاء الجداد وفي حملات المتابعة عشان الأسبوع يتوازن.`)] : []),
      ...(hours[0] ? [L(`Add front-desk cover around ${hourLabel(hours[0][0])} so check-in doesn't slow down at peak.`, `زوّد حد في الاستقبال حوالي ${hourLabel(hours[0][0])} عشان الاستقبال مايتأخرش وقت الذروة.`)] : []),
    ],
    references: [c.ref("appointments", "90d", L(`${n(list.length)} appointments in 90 days`, `${n(list.length)} موعد في 90 يوم`))],
    caveats: [L("Cancelled appointments are excluded from busy-day counts but included in cancellation rates.", "المواعيد الملغية مش محسوبة في زحمة الأيام بس محسوبة في نسبة الإلغاء.")],
  };
}

/** Money questions: say plainly it isn't tracked, then give the operational picture instead */
function outOfScope(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, n, p0, now } = c;
  const r = computeAnalytics(ds, base({ preset: "30d" }), now);
  const k = r.overview.kpis;
  return {
    intent: "out_of_scope",
    headline: L("MedMind doesn't track revenue, payments or other financial data — it focuses on how the clinic operates. Here's the operational picture instead.", "MedMind مش بيتابع الإيرادات أو المدفوعات أو أي بيانات مالية — تركيزه على تشغيل العيادة. دي الصورة التشغيلية بدلها."),
    facts: [
      { label: L("Completed visits (30 days)", "الزيارات المكتملة (30 يوم)"), value: n(k.completedVisits.value ?? 0) },
      { label: L("New patients (30 days)", "مرضى جداد (30 يوم)"), value: n(k.newPatients.value ?? 0) },
      { label: L("Lead conversion", "تحويل العملاء"), value: p0(k.conversionRate.value) },
      { label: L("90-day retention", "الاحتفاظ خلال 90 يوم"), value: p0(k.retentionRate.value) },
    ],
    insights: [L("Growth in visits, new patients and returning patients is the operational side of clinic performance — those I can measure exactly.", "زيادة الزيارات والمرضى الجداد والراجعين هي الجانب التشغيلي لأداء العيادة — ودي أقدر أقيسها بالظبط.")],
    recommendations: [
      L("Ask 'What are my biggest problems?' for a ranked list of what to fix first.", "اسأل 'إيه أكبر المشاكل عندي؟' عشان تاخد قايمة مترتبة باللي محتاج يتصلح الأول."),
      L("Ask 'Which marketing channel works best?' to compare sources by lead volume and conversion.", "اسأل 'أنهي قناة تسويق أحسن؟' عشان تقارن المصادر بعدد العملاء والتحويل."),
    ],
    references: [c.ref("overview", "30d", L("30-day operational KPIs", "مؤشرات التشغيل لآخر 30 يوم"))],
    caveats: [],
  };
}

function noShow(ds: AnalyticsDataset, c: Ctx): Answer {
  const { L, p1, p0, n, fmt, now } = c;
  const rate = (list: Appointment[]) => {
    const x = list.filter((a) => a.status === "completed" || a.status === "no_show");
    return { rate: pct(x.filter((a) => a.status === "no_show").length, x.length), n: x.length };
  };
  const end = Math.min(now, sod(now) + DAY);
  const W = { start: sod(now) - 29 * DAY, end };
  const P = { start: W.start - 30 * DAY, end: W.start };
  const inWin = (w: Window) => ds.appointments.filter((a) => inW(ms(a.startAt), w));
  const cur = rate(inWin(W));
  const prev = rate(inWin(P));
  const rising = cur.rate != null && prev.rate != null && cur.rate > prev.rate + 0.5;
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now);
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    d.setMonth(d.getMonth() - (5 - i));
    const s = d.getTime();
    d.setMonth(d.getMonth() + 1);
    const r = rate(inWin({ start: s, end: Math.min(d.getTime(), now) }));
    return { label: fmt.month(s), a: r.rate == null ? null : Math.round(r.rate * 10) / 10 };
  });
  const q90 = inWin({ start: end - 90 * DAY, end });
  const group = <K,>(key: (a: Appointment) => K) => {
    const m = new Map<K, Appointment[]>();
    for (const a of q90) (m.get(key(a)) ?? m.set(key(a), []).get(key(a))!).push(a);
    return [...m.entries()].map(([k, list]) => ({ k, ...rate(list) })).filter((x) => x.n >= 15 && x.rate != null).sort((a, b) => b.rate! - a.rate!);
  };
  const byDay = group((a) => new Date(a.startAt).getDay());
  const byDoc = group((a) => a.doctorId);
  const bySrc = group((a) => c.patients.get(a.patientId)?.source ?? "walk_in");
  const overall = rate(q90);
  const dayName = (d: number) => fmt.weekday(new Date(2026, 0, 4 + d));
  // What moved most between the two 30-day windows (only groups with enough appointments in both)
  const movers = (key: (a: Appointment) => string, label: (k: string) => string) => {
    const keys = new Set([...inWin(W), ...inWin(P)].map(key));
    return [...keys]
      .map((k) => {
        const x = rate(inWin(W).filter((a) => key(a) === k));
        const y = rate(inWin(P).filter((a) => key(a) === k));
        return { label: label(k), cur: x.rate, prev: y.rate, n: x.n, ok: x.n >= 15 && y.n >= 15 && x.rate != null && y.rate != null };
      })
      .filter((m) => m.ok)
      .map((m) => ({ ...m, delta: m.cur! - m.prev! }));
  };
  const drivers = rising
    ? [
        ...movers((a) => a.doctorId, (k) => c.name(c.staff.get(k)?.name)),
        ...movers((a) => c.patients.get(a.patientId)?.source ?? "walk_in", (k) => c.src(k as LeadSource)),
        ...movers((a) => String(new Date(a.startAt).getDay()), (k) => dayName(Number(k))),
      ]
        .filter((m) => m.delta > 2)
        .sort((a, b) => b.delta - a.delta)
        .slice(0, 3)
    : [];
  return {
    intent: "no_show",
    headline: rising
      ? L(`No-shows rose from ${p1(prev.rate)} to ${p1(cur.rate)} in the last 30 days.`, `عدم الحضور زاد من ${p1(prev.rate)} لـ ${p1(cur.rate)} في آخر 30 يوم.`)
      : L(`No-shows aren't increasing: ${p1(cur.rate)} in the last 30 days vs ${p1(prev.rate)} before.`, `عدم الحضور مش بيزيد: ${p1(cur.rate)} في آخر 30 يوم مقابل ${p1(prev.rate)} قبلها.`),
    facts: [
      { label: L("No-show rate, last 30 days", "عدم الحضور آخر 30 يوم"), value: p1(cur.rate), basis: c.sample(cur.n) },
      { label: L("Previous 30 days", "الـ 30 يوم اللي قبلها"), value: p1(prev.rate), basis: c.sample(prev.n) },
      { label: L("90-day average", "متوسط 90 يوم"), value: p1(overall.rate), basis: c.sample(overall.n) },
      ...(byDay[0] ? [{ label: L("Worst weekday (90 days)", "أسوأ يوم (90 يوم)"), value: `${dayName(byDay[0].k)} · ${p0(byDay[0].rate)}`, basis: c.sample(byDay[0].n) }] : []),
      ...(byDoc[0] ? [{ label: L("Highest by doctor", "الأعلى حسب الدكتور"), value: `${c.name(c.staff.get(byDoc[0].k)?.name)} · ${p0(byDoc[0].rate)}`, basis: c.sample(byDoc[0].n) }] : []),
    ],
    chart: { title: L("No-show rate by month", "نسبة عدم الحضور كل شهر"), kind: "line", format: "percent", rows: months, a: L("No-show %", "% عدم الحضور") },
    insights: [
      ...(byDay.length >= 2 ? [L(`${dayName(byDay[0].k)} has the most no-shows (${p0(byDay[0].rate)}) vs ${p0(byDay[byDay.length - 1].rate)} on ${dayName(byDay[byDay.length - 1].k)}.`, `${dayName(byDay[0].k)} أكتر يوم فيه غياب (${p0(byDay[0].rate)}) مقابل ${p0(byDay[byDay.length - 1].rate)} يوم ${dayName(byDay[byDay.length - 1].k)}.`)] : []),
      ...(bySrc[0] ? [L(`Patients from ${c.src(bySrc[0].k as LeadSource)} miss the most appointments (${p0(bySrc[0].rate)}).`, `مرضى ${c.src(bySrc[0].k as LeadSource)} أكتر ناس بتغيب (${p0(bySrc[0].rate)}).`)] : []),
      ...drivers.map((m) => L(`${m.label}: ${p1(m.prev)} → ${p1(m.cur)} (${c.sample(m.n)}) — one of the biggest increases.`, `${m.label}: من ${p1(m.prev)} لـ ${p1(m.cur)} (${c.sample(m.n)}) — من أكبر الزيادات.`)),
      ...(rising && !drivers.length ? [L("The increase is spread across doctors, sources and weekdays — no single group explains it.", "الزيادة موزعة على الأطباء والمصادر والأيام — مفيش فئة واحدة تفسرها.")] : []),
      ...(!rising ? [L("Since it isn't rising, there's no recent cause to find — focus on the weak days and groups above.", "بما إنه مش بيزيد، مفيش سبب جديد ندور عليه — ركز على الأيام والفئات الأضعف اللي فوق.")] : []),
    ],
    recommendations: [
      L("Turn on the 24-hour appointment reminder automation.", "شغّل أتمتة تذكير المواعيد قبلها بـ 24 ساعة."),
      ...(byDay[0] ? [L(`Call to confirm ${dayName(byDay[0].k)} appointments the day before.`, `كلم أكد مواعيد يوم ${dayName(byDay[0].k)} اليوم اللي قبله.`)] : []),
      L("Offer an easy reschedule link so patients cancel instead of not showing.", "اعمل لينك سهل لتغيير الميعاد عشان المريض يلغي بدل ما يغيب."),
    ],
    references: [c.ref("appointments", "90d", L(`${n(overall.n)} attended or missed appointments in 90 days`, `${n(overall.n)} موعد حضور أو غياب في 90 يوم`)), { label: c.t("nav.automations"), href: "/automations", detail: L("Reminder automation", "أتمتة التذكير") }],
    caveats: [L("Groups with fewer than 15 appointments are left out.", "الفئات اللي فيها أقل من 15 موعد مش محسوبة.")],
  };
}

function unknown(c: Ctx): Answer {
  const { L } = c;
  return {
    intent: "unknown",
    headline: L("I can't answer that one from your data yet.", "مقدرش أجاوب على ده من بياناتك لسه."),
    facts: [],
    insights: [L("I only answer questions I can calculate from your clinic records, so I don't guess. Try one of the questions below or rephrase using words like bookings, no-shows, cancellations, conversion, satisfaction, bottlenecks, team, doctors, retention or marketing channels.", "أنا بجاوب بس على الأسئلة اللي أقدر أحسبها من سجلات العيادة، فمش بخمّن. جرّب سؤال من اللي تحت أو اسأل بكلمات زي: الحجوزات، عدم الحضور، الإلغاء، التحويل، رضا المرضى، الاختناقات، الفريق، الأطباء، الاحتفاظ بالمرضى، أو قنوات التسويق.")],
    recommendations: [],
    references: [],
    caveats: [],
  };
}

/* ------------------------------------------------------------------ */

export function analyze(ds: AnalyticsDataset, intent: IntentKey, locale: Locale, now = Date.now()): Answer {
  const c = ctx(ds, locale, now);
  switch (intent) {
    case "bookings_change": return bookingsChange(ds, c);
    case "best_channel": return bestChannel(ds, c);
    case "followup_leads": return followupLeads(ds, c);
    case "biggest_problems": return biggestProblems(ds, c);
    case "doctor_utilization": return doctorUtilization(ds, c);
    case "retention": return retention(ds, c);
    case "improve_conversion": return improveConversion(ds, c);
    case "best_services": return bestServices(ds, c);
    case "no_show": return noShow(ds, c);
    case "satisfaction": return satisfaction(ds, c);
    case "team_performance": return teamPerformance(ds, c);
    case "bottlenecks": return bottlenecks(ds, c);
    case "appointment_patterns": return appointmentPatterns(ds, c);
    case "out_of_scope": return outOfScope(ds, c);
    default: return unknown(c);
  }
}

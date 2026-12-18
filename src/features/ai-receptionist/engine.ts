/**
 * AI receptionist — demo conversation engine (rule-based, deterministic).
 *
 * Understands Egyptian Arabic and English, answers from the clinic's own
 * configuration (services, durations, hours, doctors, FAQs), checks real free
 * slots against booked appointments, and prepares a booking request. It never
 * writes anything itself: creating a lead from a request is a staff action.
 */
import type { ID, Locale, ReceptionistCapability, ReceptionistConfig, ReceptionistHours, Service, Specialty, Staff } from "@/types";
import { createFormatters } from "@/i18n";

const DAY = 86_400_000;
const MIN = 60_000;

/* ------------------------------------------------------------------ */
/* Defaults (used until the clinic saves its own setup)                */
/* ------------------------------------------------------------------ */

export const CAPABILITIES: ReceptionistCapability[] = ["faqs", "collectInfo", "qualify", "suggestServices", "availability", "bookingRequests", "handoff"];

export function defaultHours(): ReceptionistHours[] {
  return Array.from({ length: 7 }, (_, weekday) => ({ weekday, open: true, from: weekday === 5 ? "14:00" : "10:00", to: "22:00" }));
}

export function defaultConfig(ref: { services: Service[]; staff: Staff[]; clinicName: { en: string; ar: string }; phone?: string; address?: { en: string; ar: string } }): ReceptionistConfig {
  return {
    enabled: true,
    clinicName: ref.clinicName,
    phone: ref.phone ?? "",
    address: ref.address ?? { en: "", ar: "" },
    about: { en: "", ar: "" },
    serviceIds: ref.services.map((s) => s.id),
    hours: defaultHours(),
    doctorIds: ref.staff.filter((s) => s.role === "doctor").map((s) => s.id),
    faqs: [
      {
        id: "faq_parking",
        q: { en: "Is there parking at the clinic?", ar: "فيه مكان أركن فيه عند العيادة؟" },
        a: { en: "Yes — there's free parking next to every branch.", ar: "أيوه — فيه باركينج جنب كل فرع." },
      },
      {
        id: "faq_first_visit",
        q: { en: "What should I bring to my first visit?", ar: "أجيب معايا إيه في أول زيارة؟" },
        a: { en: "Your ID and any previous reports or X-rays, if you have them.", ar: "البطاقة وأي تقارير أو أشعة قديمة لو موجودة." },
      },
      {
        id: "faq_cancel",
        q: { en: "Can I cancel or change my appointment?", ar: "ينفع ألغي أو أغير ميعادي؟" },
        a: { en: "Yes — just tell us at least a few hours before and the team will rearrange it.", ar: "أكيد — بس بلّغنا قبلها بكام ساعة والفريق هيظبطهولك." },
      },
    ],
    tone: "friendly",
    languages: ["ar", "en"],
    capabilities: Object.fromEntries(CAPABILITIES.map((c) => [c, true])) as Record<ReceptionistCapability, boolean>,
    updatedAt: null,
  };
}

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface Busy {
  doctorId: ID;
  start: number;
  end: number;
}

export interface Slot {
  doctorId: ID;
  start: number;
}

export type Intent =
  | "greeting"
  | "booking"
  | "duration"
  | "hours"
  | "location"
  | "services"
  | "doctors"
  | "faq"
  | "suggest"
  | "cancel"
  | "complaint"
  | "human"
  | "medical"
  | "emergency"
  | "thanks"
  | "provide_info"
  | "unclear"
  | "ai_off";

export type Stage = "idle" | "need_service" | "need_date" | "pick_slot" | "need_name" | "need_phone" | "done" | "handoff";

export interface BookingRequest {
  serviceId: ID | null;
  specialty: Specialty | null;
  doctorId: ID | null;
  start: number | null;
  /** Preferred time in words when availability checks are off */
  preference: string | null;
  name: string | null;
  phone: string | null;
}

export interface RxState {
  lang: Locale;
  stage: Stage;
  specialty: Specialty | null;
  serviceId: ID | null;
  doctorId: ID | null;
  day: number | null;
  hourPref: { from: number; to: number } | null;
  slots: Slot[];
  slot: Slot | null;
  name: string | null;
  phone: string | null;
  urgent: boolean;
  unclear: number;
  /** Everything the AI did, shown in the "what the AI understood" panel */
  log: { intent: Intent; action?: "checked_availability" | "booking_request" | "handoff" | "faq" | "suggested" }[];
  booking: BookingRequest | null;
  handoffReason: Intent | null;
}

export interface Reply {
  text: string;
  intent: Intent;
  chips?: string[];
  slots?: Slot[];
  booking?: BookingRequest;
  handoff?: { reason: Intent; summary: string };
  services?: ID[];
}

export interface Ctx {
  cfg: ReceptionistConfig;
  services: Service[];
  staff: Staff[];
  busy: Busy[];
  now: number;
  /** Settings → Appointments (defaults: 30-minute slots, 1 hour lead time) */
  stepMin?: number;
  noticeMin?: number;
}

export const initialState = (lang: Locale): RxState => ({
  lang,
  stage: "idle",
  specialty: null,
  serviceId: null,
  doctorId: null,
  day: null,
  hourPref: null,
  slots: [],
  slot: null,
  name: null,
  phone: null,
  urgent: false,
  unclear: 0,
  log: [],
  booking: null,
  handoffReason: null,
});

/* ------------------------------------------------------------------ */
/* Text normalisation & entity extraction                              */
/* ------------------------------------------------------------------ */

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
export function norm(s: string) {
  return s
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[ًٌٍَُِّْـ]/g, "")
    .replace(/[؟?!.,،]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const has = (s: string, words: string[]) => words.some((w) => s.includes(norm(w)));
const isArabic = (s: string) => /[؀-ۿ]/.test(s);

const SPECIALTY_WORDS: Record<Specialty, string[]> = {
  dentistry: ["اسنان", "سنان", "سنه", "ضرس", "ضروس", "dentist", "dental", "teeth", "tooth"],
  dermatology: ["جلديه", "جلد", "بشره", "derma", "skin"],
  orthopedics: ["عظام", "عضم", "مفاصل", "ركبه", "ضهر", "ظهر", "ortho", "bone", "joint", "knee", "back pain"],
  general: ["باطنه", "باطني", "عام", "general", "internal"],
};

/** Plain-language needs → words that appear in a service's English name */
const NEEDS: { words: string[]; service: string[] }[] = [
  { words: ["صفرا", "اصفر", "تبييض", "whitening", "yellow"], service: ["whitening"] },
  { words: ["بتوجعني", "وجع سنان", "toothache", "عصب", "root canal"], service: ["root canal", "dental consultation"] },
  { words: ["زراعه", "implant", "سنه واقعه", "missing tooth"], service: ["implant"] },
  { words: ["تقويم", "braces", "aligner"], service: ["aligner", "braces"] },
  { words: ["تنظيف", "جير", "cleaning", "scaling"], service: ["scaling", "cleaning"] },
  { words: ["حب الشباب", "حبوب", "acne", "pimples"], service: ["dermatology consultation"] },
  { words: ["شعر", "ليزر", "hair removal", "laser"], service: ["laser", "hair"] },
  { words: ["تجاعيد", "بوتوكس", "wrinkles", "botox"], service: ["botox"] },
  { words: ["فيلر", "filler", "شفايف"], service: ["filler"] },
  { words: ["نضاره", "هيدرا", "hydrafacial", "glow"], service: ["hydrafacial"] },
  { words: ["علاج طبيعي", "physio", "physiotherapy"], service: ["physio"] },
];

const WEEKDAYS: string[][] = [
  ["الحد", "الاحد", "sunday", "sun"],
  ["الاتنين", "الاثنين", "monday", "mon"],
  ["التلات", "الثلاثاء", "التلاتاء", "tuesday", "tue"],
  ["الاربع", "الاربعاء", "wednesday", "wed"],
  ["الخميس", "thursday", "thu"],
  ["الجمعه", "friday", "fri"],
  ["السبت", "saturday", "sat"],
];

const sod = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

function parseDay(s: string, now: number): number | null {
  const today = sod(now);
  if (has(s, ["بعد بكره", "بعد بكرا", "day after tomorrow"])) return today + 2 * DAY;
  if (has(s, ["بكره", "بكرا", "tomorrow"])) return today + DAY;
  if (has(s, ["النهارده", "النهاردة", "انهارده", "today", "tonight"])) return today;
  const words = s.split(" ");
  for (let wd = 0; wd < 7; wd++) {
    if (WEEKDAYS[wd].some((w) => words.includes(norm(w)) || words.includes("ال" + norm(w).replace(/^ال/, "")))) {
      const diff = (wd - new Date(today).getDay() + 7) % 7;
      return today + diff * DAY;
    }
  }
  return null;
}

function parseHour(s: string): { from: number; to: number } | null {
  const m = s.match(/(?:الساعه|الساعة|at|@)?\s*(\d{1,2})(?::(\d{2}))?\s*(pm|am|م|ص|مساء|المسا|بالليل|الصبح)?/);
  const word = (w: string[]) => has(s, w);
  if (m && /الساعه|at |@|pm|am|\d{1,2}:\d{2}| م\b|مساء|المسا|بالليل|الصبح/.test(s)) {
    let h = Number(m[1]);
    const suffix = m[3] ?? "";
    if (h >= 1 && h <= 24) {
      if (/pm|م|مساء|المسا|بالليل/.test(suffix) && h < 12) h += 12;
      else if (!suffix && h >= 1 && h <= 9) h += 12; // the clinic opens at 10, so "5" means 5 PM
      const mins = m[2] ? Number(m[2]) : 0;
      return { from: h * 60 + mins, to: h * 60 + mins + 59 };
    }
  }
  if (word(["الصبح", "صباحا", "بدري", "morning"])) return { from: 0, to: 13 * 60 };
  if (word(["بعد الضهر", "بعد الظهر", "afternoon"])) return { from: 13 * 60, to: 17 * 60 };
  if (word(["بالليل", "المسا", "مساء", "evening", "night"])) return { from: 17 * 60, to: 24 * 60 };
  return null;
}

export const PHONE_RE = /(?:\+?20|0)?1[0125]\d{8}/;
function parsePhone(raw: string) {
  const s = norm(raw).replace(/[\s-]/g, "");
  const m = s.match(PHONE_RE);
  if (!m) return null;
  const digits = m[0].replace(/^\+?20/, "0");
  return digits.startsWith("0") ? digits : `0${digits}`;
}

function parseName(raw: string): string | null {
  const m = raw.match(/(?:اسمي|إسمي|انا اسمي|أنا اسمي|my name is|i am|i'm|this is)\s+([^\d,.،\n]{2,40})/i);
  if (m) return m[1].trim().split(/\s+/).slice(0, 3).join(" ");
  return null;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
};

/* ------------------------------------------------------------------ */
/* Availability                                                        */
/* ------------------------------------------------------------------ */

export function freeSlots(ctx: Ctx, day: number, opts: { doctorIds: ID[]; durationMin: number; pref?: { from: number; to: number } | null; limit?: number }): Slot[] {
  const hours = ctx.cfg.hours.find((h) => h.weekday === new Date(day).getDay());
  if (!hours?.open) return [];
  const open = minutes(hours.from);
  const close = minutes(hours.to);
  const out: Slot[] = [];
  for (const doctorId of opts.doctorIds) {
    const busy = ctx.busy.filter((b) => b.doctorId === doctorId);
    for (let m = open; m + opts.durationMin <= close; m += ctx.stepMin ?? 30) {
      const start = day + m * MIN;
      const end = start + opts.durationMin * MIN;
      if (start < ctx.now + Math.max(60, ctx.noticeMin ?? 0) * MIN) continue;
      if (busy.some((b) => b.start < end && b.end > start)) continue;
      out.push({ doctorId, start });
    }
  }
  const pref = opts.pref;
  const score = (s: Slot) => {
    const m = (s.start - day) / MIN;
    if (!pref) return m;
    return m >= pref.from && m <= pref.to ? m - 10_000 : Math.abs(m - pref.from);
  };
  out.sort((a, b) => score(a) - score(b) || a.start - b.start);
  // Spread the suggestions across doctors and times
  const picked: Slot[] = [];
  for (const s of out) {
    if (picked.length >= (opts.limit ?? 3)) break;
    if (picked.some((p) => p.start === s.start || (p.doctorId === s.doctorId && Math.abs(p.start - s.start) < 90 * MIN))) continue;
    picked.push(s);
  }
  return picked.sort((a, b) => a.start - b.start);
}

/* ------------------------------------------------------------------ */
/* Wording (tone × language)                                           */
/* ------------------------------------------------------------------ */

type Tone = ReceptionistConfig["tone"];
type Lines = Record<Tone, { ar: string; en: string }>;
const T = (friendly: [string, string], professional: [string, string], concise: [string, string]): Lines => ({
  friendly: { ar: friendly[0], en: friendly[1] },
  professional: { ar: professional[0], en: professional[1] },
  concise: { ar: concise[0], en: concise[1] },
});

const LINES = {
  greeting: T(
    ["أهلاً بيك في {clinic}! 😊 أقدر أساعدك في الحجز أو أي استفسار.", "Hi, welcome to {clinic}! 😊 I can help you book or answer any question."],
    ["مرحباً بحضرتك في {clinic}. كيف يمكنني مساعدتك اليوم؟", "Welcome to {clinic}. How may I help you today?"],
    ["أهلاً. حجز ولا استفسار؟", "Hi. Booking or a question?"],
  ),
  askService: T(
    ["أهلاً بيك! تحب تحجز كشف ولا خدمة معينة؟", "Happy to help! Would you like a consultation or a specific treatment?"],
    ["بكل سرور. هل تود حجز كشف أم خدمة محددة؟", "Certainly. Would you like a consultation or a specific service?"],
    ["كشف ولا خدمة معينة؟", "Consultation or a specific service?"],
  ),
  askSpecialty: T(
    ["تمام! الحجز يكون في أنهي تخصص؟", "Sure! Which specialty is it for?"],
    ["بالتأكيد. ما التخصص المطلوب؟", "Certainly. Which specialty do you need?"],
    ["أنهي تخصص؟", "Which specialty?"],
  ),
  askDay: T(
    ["حلو! تحب تيجي يوم إيه؟", "Great! Which day suits you?"],
    ["ما اليوم المناسب لحضرتك؟", "Which day would suit you?"],
    ["يوم إيه؟", "Which day?"],
  ),
  offerSlots: T(
    ["دي أقرب مواعيد فاضية {day}، اختار اللي يناسبك:", "Here are the nearest free times {day} — pick one:"],
    ["المواعيد المتاحة {day} كالتالي، برجاء اختيار المناسب:", "The following times are available {day}. Please choose one:"],
    ["المتاح {day}:", "Available {day}:"],
  ),
  noSlots: T(
    ["للأسف {day} مفيش مواعيد فاضية. أقرب يوم فيه مواعيد هو {next}:", "Sorry, {day} is fully booked. The next day with free times is {next}:"],
    ["نعتذر، لا توجد مواعيد متاحة {day}. أقرب مواعيد متاحة {next}:", "Unfortunately there's nothing free {day}. The nearest availability is {next}:"],
    ["{day} محجوز. المتاح {next}:", "{day} is full. Available {next}:"],
  ),
  closed: T(
    ["العيادة مقفولة {day} للأسف.", "We're closed {day}, unfortunately."],
    ["العيادة مغلقة {day}.", "The clinic is closed {day}."],
    ["مقفولين {day}.", "Closed {day}."],
  ),
  askName: T(
    ["تمام، حجزتلك {slot} مبدئياً 👌 ممكن اسمك بالكامل؟", "Done, I've held {slot} for you 👌 May I have your full name?"],
    ["تم اختيار {slot}. برجاء إرسال الاسم بالكامل.", "{slot} selected. Could you please share your full name?"],
    ["{slot}. الاسم؟", "{slot}. Name?"],
  ),
  askPhone: T(
    ["متشكر يا {name}! ورقم موبايلك عشان نأكد معاك؟", "Thanks, {name}! And your mobile number so we can confirm?"],
    ["شكراً {name}. برجاء إرسال رقم الهاتف للتأكيد.", "Thank you, {name}. Please share a phone number for confirmation."],
    ["رقم الموبايل؟", "Mobile number?"],
  ),
  badPhone: T(
    ["الرقم ده مش واضح 🙏 ابعتهولي كده: 01xxxxxxxxx", "That number doesn't look right 🙏 please send it like 01xxxxxxxxx"],
    ["الرقم غير صحيح، برجاء إرساله بصيغة 01xxxxxxxxx.", "That number appears invalid. Please use the format 01xxxxxxxxx."],
    ["الرقم غلط. 01xxxxxxxxx", "Invalid number. 01xxxxxxxxx"],
  ),
  booked: T(
    ["تمام يا {name}! سجلت طلب الحجز: {summary}. حد من الفريق هيتصل يأكد معاك قريب 🌟", "All set, {name}! I've logged your booking request: {summary}. Someone from the team will call to confirm shortly 🌟"],
    ["تم تسجيل طلب الحجز: {summary}. سيتواصل معكم أحد أفراد الفريق للتأكيد.", "Your booking request has been recorded: {summary}. A team member will contact you to confirm."],
    ["اتسجل الطلب: {summary}. هنكلمك للتأكيد.", "Request logged: {summary}. We'll call to confirm."],
  ),
  handoff: T(
    ["هحوّلك لحد من الفريق دلوقتي يكمل معاك 🙏", "I'm passing you to a team member who'll take it from here 🙏"],
    ["سيتم تحويل حضرتك إلى أحد أفراد الفريق للمتابعة.", "I'll transfer you to a member of our team to continue."],
    ["هحولك للفريق.", "Passing you to the team."],
  ),
  handedOff: T(
    ["الفريق اتبلغ وهيرد عليك في أقرب وقت 🙏", "The team has been notified and will reply as soon as possible 🙏"],
    ["تم إبلاغ الفريق وسيتم الرد قريباً.", "The team has been notified and will respond shortly."],
    ["الفريق اتبلغ.", "Team notified."],
  ),
  unclear: T(
    ["معلش مش فاهم قصدك 😅 ممكن توضح؟ أقدر أساعدك في الحجز أو الخدمات أو المواعيد.", "Sorry, I didn't quite get that 😅 I can help with booking, services or opening hours."],
    ["عذراً، لم أتمكن من فهم الطلب. يمكنني المساعدة في الحجز أو الخدمات أو مواعيد العمل.", "I'm sorry, I didn't understand. I can help with bookings, services or opening hours."],
    ["مش واضح. حجز، خدمات، ولا مواعيد؟", "Unclear. Booking, services or hours?"],
  ),
  thanks: T(
    ["العفو! لو احتجت أي حاجة أنا موجود 😊", "You're welcome! I'm here if you need anything 😊"],
    ["العفو، نحن في خدمتكم دائماً.", "You're welcome. We're always happy to help."],
    ["العفو.", "You're welcome."],
  ),
};

/* ------------------------------------------------------------------ */
/* The engine                                                          */
/* ------------------------------------------------------------------ */

export function respond(ctx: Ctx, prev: RxState, message: string): { state: RxState; reply: Reply } {
  const { cfg } = ctx;
  const s = norm(message);
  const detected: Locale = isArabic(message) ? "ar" : /[a-z]/i.test(message) ? "en" : prev.lang;
  const lang: Locale = cfg.languages.includes(detected) ? detected : cfg.languages[0] ?? "ar";
  const st: RxState = { ...prev, lang, log: [...prev.log] };
  const fmt = createFormatters(lang);
  const can = (c: ReceptionistCapability) => cfg.capabilities[c] !== false;
  const say = (key: keyof typeof LINES, p: Record<string, string> = {}) => {
    let x = LINES[key][cfg.tone][lang];
    for (const [k, v] of Object.entries(p)) x = x.replaceAll(`{${k}}`, v);
    return x;
  };
  const L = (ar: string, en: string) => (lang === "ar" ? ar : en);
  const nm = (x: { en: string; ar: string } | undefined) => (x ? x[lang] || x.en : "");
  const clinic = nm(cfg.clinicName);
  const services = ctx.services.filter((x) => cfg.serviceIds.includes(x.id));
  const doctors = ctx.staff.filter((x) => x.role === "doctor" && cfg.doctorIds.includes(x.id));
  const svc = (id: ID | null) => services.find((x) => x.id === id);
  const dayLabel = (d: number) => {
    const today = sod(ctx.now);
    if (d === today) return L("النهارده", "today");
    if (d === today + DAY) return L("بكرة", "tomorrow");
    return `${L("يوم", "on")} ${fmt.weekday(d)} ${fmt.dateShort(d)}`;
  };
  const slotLabel = (x: Slot) => `${fmt.weekday(x.start)} ${fmt.time(x.start)} · ${nm(ctx.staff.find((d) => d.id === x.doctorId)?.name)}`;
  const durationText = (x: Service) => L(`حوالي ${x.durationMin} دقيقة`, `about ${x.durationMin} minutes`);
  const done = (reply: Omit<Reply, "intent"> & { intent?: Intent }, intent: Intent, action?: RxState["log"][number]["action"]) => {
    st.log.push({ intent, action });
    return { state: st, reply: { ...reply, intent } };
  };
  const summaryOf = () => {
    const parts = [
      st.name && `${L("الاسم", "Name")}: ${st.name}`,
      st.phone && `${L("الموبايل", "Phone")}: ${st.phone}`,
      svc(st.serviceId) && `${L("الخدمة", "Service")}: ${nm(svc(st.serviceId)!.name)}`,
      !st.serviceId && st.specialty && `${L("التخصص", "Specialty")}: ${st.specialty}`,
      st.slot && `${L("الميعاد", "Time")}: ${slotLabel(st.slot)}`,
      `${L("آخر رسالة", "Last message")}: "${message.slice(0, 120)}"`,
    ].filter(Boolean);
    return parts.join(" · ");
  };
  const handoff = (reason: Intent, lead?: string) => {
    st.stage = "handoff";
    st.handoffReason = reason;
    const text = [lead, can("handoff") ? say("handoff") : L(`تقدر تكلمنا على ${cfg.phone}.`, `You can call us on ${cfg.phone}.`)].filter(Boolean).join(" ");
    return done({ text, handoff: { reason, summary: summaryOf() } }, reason, "handoff");
  };

  /* ---------- AI switched off: everything goes to the team ---------- */
  if (!cfg.enabled) {
    st.stage = "handoff";
    st.handoffReason = "ai_off";
    return done({ text: L("الرد الآلي متوقف حالياً — رسالتك وصلت للفريق وهيرد عليك.", "Automatic replies are switched off — your message has gone to the team."), handoff: { reason: "ai_off", summary: summaryOf() } }, "ai_off", "handoff");
  }

  /* ---------- entities (always collected) ---------- */
  const phone = parsePhone(message);
  if (phone) st.phone = phone;
  const name = parseName(message);
  if (name) st.name = name;
  const day = parseDay(s, ctx.now);
  if (day != null) st.day = day;
  const hourPref = parseHour(s);
  if (hourPref) st.hourPref = hourPref;
  if (has(s, ["ضروري", "مستعجل", "حالا", "urgent", "asap"])) st.urgent = true;
  const docMention = doctors.find((d) => [d.name.en, d.name.ar].some((n) => n && s.includes(norm(n.replace(/^(dr\.?|د\.)\s*/i, "").split(" ")[0]))));
  if (docMention) {
    st.doctorId = docMention.id;
    st.specialty = docMention.specialty ?? st.specialty;
  }
  const spec = (Object.keys(SPECIALTY_WORDS) as Specialty[]).find((k) => has(s, SPECIALTY_WORDS[k]));
  if (spec) st.specialty = spec;
  const svcMention = services.find((x) => [x.name.en, x.name.ar].some((n) => n && n.length > 3 && s.includes(norm(n))));
  const need = can("suggestServices") ? NEEDS.find((n) => has(s, n.words)) : undefined;
  const needServices = need ? services.filter((x) => need.service.some((w) => x.name.en.toLowerCase().includes(w))) : [];
  const consult = has(s, ["كشف", "استشاره", "consultation", "checkup", "check-up"]);
  if (svcMention) st.serviceId = svcMention.id;
  if (svcMention || needServices[0]) st.specialty = (svcMention ?? needServices[0]).specialty;
  if (consult && st.specialty && !svcMention) {
    const c = services.find((x) => x.specialty === st.specialty && /consult/i.test(x.name.en));
    if (c) st.serviceId = c.id;
  }

  /* ---------- safety & hand-off intents first ---------- */
  if (has(s, ["نزيف", "طوارئ", "حادثه", "مش قادر اتنفس", "اغمي", "bleeding", "emergency", "can't breathe", "unconscious", "severe pain", "الم شديد", "وجع جامد"])) {
    return handoff("emergency", L("لو الحالة طارئة اتصل بالإسعاف على 123 أو روح أقرب طوارئ فوراً.", "If this is an emergency, call an ambulance on 123 or go to the nearest emergency room now."));
  }
  if (has(s, ["موظف", "حد يكلمني", "كلموني", "عايز اكلم حد", "انسان", "human", "agent", "real person", "call me", "talk to someone"])) return handoff("human");
  if (has(s, ["شكوي", "زعلان", "متضايق", "خدمه وحشه", "complaint", "complain", "unhappy", "terrible", "angry"])) return handoff("complaint", L("آسفين جداً على اللي حصل.", "I'm really sorry about that."));
  if (has(s, ["الغي", "الغاء", "اأجل", "اجل", "تأجيل", "تغيير الميعاد", "اغير الميعاد", "cancel", "reschedule", "change my appointment"]) && !can("faqs")) return handoff("cancel");
  if (has(s, ["دوا", "علاج ايه", "اخد ايه", "جرعه", "اعراض", "medicine", "dose", "dosage", "symptom", "prescription", "should i take"])) {
    return handoff("medical", L("مقدرش أدي نصايح طبية — الدكتور هو اللي يقدر يفيدك.", "I can't give medical advice — a doctor needs to answer that."));
  }

  if (st.stage === "handoff") return done({ text: say("handedOff") }, "human");

  /* ---------- FAQs from the clinic's own list ---------- */
  if (can("faqs")) {
    const words = s.split(" ").filter((w) => w.length > 2);
    let best: { score: number; i: number } | null = null;
    cfg.faqs.forEach((f, i) => {
      const q = norm(`${f.q.ar} ${f.q.en}`).split(" ").filter((w) => w.length > 2);
      const score = words.filter((w) => q.includes(w)).length / Math.max(3, Math.min(q.length, 6));
      if (score >= 0.5 && (!best || score > best.score)) best = { score, i };
    });
    if (best) {
      const f = cfg.faqs[(best as { i: number }).i];
      return done({ text: nm(f.a) || nm(f.q) }, "faq", "faq");
    }
  }
  if (has(s, ["الغي", "الغاء", "اأجل", "اجل", "تأجيل", "تغيير الميعاد", "اغير الميعاد", "cancel", "reschedule", "change my appointment"])) return handoff("cancel", L("الفريق هيظبطلك الميعاد.", "The team will sort out your appointment."));

  /* ---------- information questions ---------- */
  // Fees and payment questions are answered by the team, never by the AI
  if (has(s, ["بكام", "سعر", "اسعار", "تكلفه", "كام فلوس", "فلوس", "تقسيط", "دفع", "price", "cost", "how much", "fees", "payment", "pay ", "installment"])) {
    return handoff("human", L("الفريق هيرد عليك بالتفاصيل دي.", "A team member will get back to you on that."));
  }
  if (has(s, ["قد ايه", "مده", "المده", "بياخد وقت", "بتاخد وقت", "كام دقيقه", "how long", "duration", "take long"])) {
    const target = svc(st.serviceId) ?? needServices[0] ?? (st.specialty ? services.find((x) => x.specialty === st.specialty) : undefined);
    if (target) st.serviceId = st.serviceId ?? target.id;
    if (target) st.specialty = target.specialty;
    if (target) return done({ text: L(`${nm(target.name)} بياخد ${durationText(target)}. تحب أحجزلك؟`, `${nm(target.name)} takes ${durationText(target)}. Shall I book it for you?`), chips: [L("أيوه احجزلي", "Yes, book it")] }, "duration");
    return done({ text: L("تحب تعرف مدة أنهي خدمة؟", "Which service would you like to know about?"), services: services.slice(0, 6).map((x) => x.id) }, "duration");
  }
  if (has(s, ["بتفتحوا", "بتقفلوا", "مواعيد العمل", "مواعيدكم", "مواعيد الشغل", "الساعات", "مواعيد العياده", "شغالين", "opening hours", "open", "close", "working hours", "hours"]) && !has(s, ["احجز", "book"])) {
    const lines = cfg.hours.map((h) => `${fmt.weekday(sod(ctx.now) + ((h.weekday - new Date(ctx.now).getDay() + 7) % 7) * DAY)}: ${h.open ? `${h.from}–${h.to}` : L("مقفول", "closed")}`);
    return done({ text: `${L("مواعيدنا:", "Our hours:")}\n${lines.join("\n")}` }, "hours");
  }
  if (has(s, ["فين", "عنوان", "العنوان", "مكان", "لوكيشن", "where", "address", "location"])) {
    const addr = nm(cfg.address);
    return done({ text: addr ? L(`عنوانا: ${addr}${cfg.phone ? ` · تليفون ${cfg.phone}` : ""}`, `We're at ${addr}${cfg.phone ? ` · phone ${cfg.phone}` : ""}`) : L(`الفريق هيبعتلك اللوكيشن.${cfg.phone ? ` أو كلمنا على ${cfg.phone}` : ""}`, `The team will send you our location.${cfg.phone ? ` Or call ${cfg.phone}` : ""}`) }, "location");
  }
  if (has(s, ["دكاتره", "الدكاتره", "الاطباء", "مين الدكتور", "doctors", "which doctor", "who are your"])) {
    const list = doctors.map((d) => `${nm(d.name)}${d.specialty ? ` (${specialtyName(d.specialty, lang)})` : ""}`);
    return done({ text: `${L("الأطباء عندنا:", "Our doctors:")}\n${list.join("\n")}` }, "doctors");
  }
  if (has(s, ["خدمات", "بتعملوا ايه", "عندكم ايه", "services", "what do you offer", "treatments"])) {
    return done({ text: L("دي الخدمات اللي نقدر نحجزهالك:", "These are the services I can book for you:"), services: services.map((x) => x.id) }, "services");
  }

  /* ---------- booking flow ---------- */
  const wantsBooking = has(s, ["احجز", "حجز", "ميعاد", "معاد", "عايز اجي", "book", "appointment", "schedule", "visit"]) || has(s, ["ايوه احجزلي", "yes, book it", "yes book"]);
  const inFlow = ["need_service", "need_date", "pick_slot", "need_name", "need_phone"].includes(st.stage);

  if (needServices.length && !svcMention && !inFlow && !wantsBooking) {
    const list = needServices.slice(0, 3);
    st.specialty = list[0].specialty;
    st.serviceId = list[0].id;
    return done({ text: L(`ممكن ${list.map((x) => nm(x.name)).join(" أو ")} يناسبك — والدكتور هيحدد الأنسب في الكشف. تحب أحجزلك؟`, `${list.map((x) => nm(x.name)).join(" or ")} may help — the doctor will confirm what's right at your visit. Shall I book you in?`), services: list.map((x) => x.id), chips: [L("أيوه احجزلي", "Yes, book it")] }, "suggest", "suggested");
  }

  if (wantsBooking || inFlow || (st.stage === "idle" && (spec || svcMention || day != null))) {
    // pick a slot
    if (st.stage === "pick_slot" && st.slots.length) {
      const idx = s.match(/^\s*([1-3])\b/) ? Number(s.match(/^\s*([1-3])\b/)![1]) - 1 : has(s, ["الاول", "الاولي", "first"]) ? 0 : has(s, ["التاني", "التانيه", "second"]) ? 1 : has(s, ["التالت", "التالته", "third"]) ? 2 : -1;
      let chosen = idx >= 0 ? st.slots[idx] : st.slots.find((x) => slotLabel(x) === message.trim());
      if (!chosen && hourPref) chosen = st.slots.find((x) => { const m = (x.start - sod(x.start)) / MIN; return m >= hourPref.from && m <= hourPref.to; });
      if (chosen) {
        st.slot = chosen;
        st.doctorId = chosen.doctorId;
        st.stage = can("collectInfo") && !st.name ? "need_name" : can("collectInfo") && !st.phone ? "need_phone" : "done";
      } else if (day == null && !hourPref) {
        return done({ text: L("اختار رقم الميعاد (1 أو 2 أو 3) أو قولي يوم/ساعة تانية.", "Pick 1, 2 or 3 — or tell me another day or time."), slots: st.slots, chips: st.slots.map(slotLabel) }, "booking");
      } else {
        st.stage = "need_date";
      }
    }
    if (st.stage === "need_name") {
      const plain = message.trim();
      if (prev.stage === "need_name" && !st.name && !phone && /^[\p{L}\s.'-]{3,40}$/u.test(plain) && plain.split(/\s+/).length <= 4) st.name = plain;
      if (st.name) st.stage = st.phone ? "done" : "need_phone";
      else return done({ text: L("ممكن الاسم بالكامل؟", "Could I have your full name?") }, "provide_info");
    }
    if (st.stage === "need_phone") {
      if (st.phone) st.stage = "done";
      else return done({ text: phone === null && /\d{5,}/.test(norm(message)) ? say("badPhone") : say("askPhone", { name: st.name ?? "" }) }, "provide_info");
    }

    const finish = () => {
      const booking: BookingRequest = { serviceId: st.serviceId, specialty: st.specialty, doctorId: st.doctorId, start: st.slot?.start ?? null, preference: st.slot ? null : st.day != null ? dayLabel(st.day) : null, name: st.name, phone: st.phone };
      st.booking = booking;
      const summary = [svc(st.serviceId) ? nm(svc(st.serviceId)!.name) : st.specialty ? specialtyName(st.specialty, lang) : null, st.slot ? slotLabel(st.slot) : booking.preference].filter(Boolean).join(" · ");
      if (!can("bookingRequests")) return handoff("booking", L(`تمام، سجلت بياناتك (${summary}).`, `Got your details (${summary}).`));
      return done({ text: say("booked", { name: st.name ?? "", summary }), booking }, "booking", "booking_request");
    };
    if (st.stage === "done") return finish();

    // need service / specialty
    if (!st.serviceId) {
      if (!st.specialty) {
        st.stage = "need_service";
        const specs = [...new Set(doctors.map((d) => d.specialty).filter(Boolean))] as Specialty[];
        return done({ text: say("askSpecialty"), chips: specs.map((x) => specialtyName(x, lang)) }, "booking");
      }
      if (st.stage !== "need_service" || !consult) {
        st.stage = "need_service";
        const options = services.filter((x) => x.specialty === st.specialty);
        const c = options.find((x) => /consult/i.test(x.name.en));
        return done({ text: say("askService"), chips: [L("كشف", "Consultation"), ...options.filter((x) => x !== c).slice(0, 4).map((x) => nm(x.name))] }, "booking");
      }
    }
    // need day
    if (st.day == null) {
      st.stage = "need_date";
      return done({ text: say("askDay"), chips: [L("النهارده", "Today"), L("بكرة", "Tomorrow"), L("بعد بكرة", "Day after tomorrow")] }, "booking");
    }
    // availability
    const service = svc(st.serviceId);
    const duration = service?.durationMin ?? 30;
    const docIds = (st.doctorId ? [st.doctorId] : doctors.filter((d) => d.specialty === (service?.specialty ?? st.specialty)).map((d) => d.id)).filter((id) => cfg.doctorIds.includes(id));
    if (!can("availability")) {
      st.stage = can("collectInfo") && !st.name ? "need_name" : can("collectInfo") && !st.phone ? "need_phone" : "done";
      if (st.stage === "need_name") return done({ text: L(`تمام، هسجل إنك عايز ${dayLabel(st.day)}. الفريق هيأكد الساعة. ممكن اسمك؟`, `Noted — ${dayLabel(st.day)}. The team will confirm the exact time. May I have your name?`) }, "booking");
      if (st.stage === "need_phone") return done({ text: say("askPhone", { name: st.name ?? "" }) }, "provide_info");
      return finish();
    }
    const hours = cfg.hours.find((h) => h.weekday === new Date(st.day!).getDay());
    let slots = freeSlots(ctx, st.day, { doctorIds: docIds, durationMin: duration, pref: st.hourPref });
    let lead = "";
    if (!slots.length) {
      let next: number | null = null;
      for (let i = 1; i <= 14 && !slots.length; i++) {
        const d = st.day + i * DAY;
        slots = freeSlots(ctx, d, { doctorIds: docIds, durationMin: duration, pref: st.hourPref });
        if (slots.length) next = d;
      }
      if (!slots.length) return handoff("booking", L("مش لاقي مواعيد فاضية في الأسبوعين الجايين.", "I can't find a free time in the next two weeks."));
      lead = hours?.open ? say("noSlots", { day: dayLabel(st.day), next: dayLabel(next!) }) : `${say("closed", { day: dayLabel(st.day) })} ${say("offerSlots", { day: dayLabel(next!) })}`;
      st.day = next;
    }
    st.slots = slots;
    st.stage = "pick_slot";
    return done({ text: lead || say("offerSlots", { day: dayLabel(st.day!) }), slots, chips: slots.map(slotLabel) }, "booking", "checked_availability");
  }

  /* ---------- small talk ---------- */
  if (has(s, ["شكرا", "متشكر", "تسلم", "thanks", "thank you", "bye", "مع السلامه"])) return done({ text: say("thanks") }, "thanks");
  if (has(s, ["اهلا", "السلام", "سلام", "صباح", "مساء", "هاي", "hi", "hello", "hey", "good morning", "good evening"]) || !s) {
    return done({ text: say("greeting", { clinic }), chips: [L("عايز أحجز", "I'd like to book"), L("الخدمات", "Services"), L("مواعيد العمل", "Opening hours")] }, "greeting");
  }

  st.unclear += 1;
  if (st.unclear >= 2 && can("handoff")) return handoff("unclear");
  return done({ text: say("unclear"), chips: [L("عايز أحجز", "I'd like to book"), L("الخدمات", "Services"), L("مواعيد العمل", "Opening hours")] }, "unclear");
}

const SPEC_NAMES: Record<Specialty, { ar: string; en: string }> = {
  dentistry: { ar: "أسنان", en: "Dentistry" },
  dermatology: { ar: "جلدية", en: "Dermatology" },
  orthopedics: { ar: "عظام", en: "Orthopedics" },
  general: { ar: "باطنة", en: "General practice" },
};
export const specialtyName = (s: Specialty, lang: Locale) => SPEC_NAMES[s][lang];

/** Lead qualification shown next to the simulator (0–100) */
export function qualify(st: RxState): { score: number; label: "hot" | "warm" | "cold"; missing: ("service" | "day" | "name" | "phone")[] } {
  const missing: ("service" | "day" | "name" | "phone")[] = [];
  let score = 10;
  if (st.serviceId || st.specialty) score += 25;
  else missing.push("service");
  if (st.slot || st.day != null) score += 25;
  else missing.push("day");
  if (st.name) score += 10;
  else missing.push("name");
  if (st.phone) score += 20;
  else missing.push("phone");
  if (st.urgent) score += 10;
  score = Math.min(100, score);
  return { score, label: score >= 75 ? "hot" : score >= 45 ? "warm" : "cold", missing };
}

/**
 * Mock "AI assist" for the inbox.
 *
 * Rule-based and deterministic: it reads the conversation and produces
 * drafts, summaries and next-step suggestions. Nothing here ever sends a
 * message — every draft is returned to the composer for staff approval.
 * In production these become calls to an LLM endpoint with the same shapes.
 */
import type { Database, ID, Locale, LocalizedText, Message } from "@/types";
import type { AiDraftMode, AiDraftResult, AiNextAction, AiSummary, ConversationIntent, ReplyTemplate } from "@/types/api";
import { CLINIC } from "@/mock-data/seeds";
import { delay, getDb, mutate, newId } from "../db";
import { indexes, subjectFor } from "../derive";

/* ---------------- intent detection ---------------- */
const INTENTS: [ConversationIntent, RegExp][] = [
  ["urgent", /pain|hurt|urgent|emergency|severe|bleed|swell|وجع|ألم|طوارئ|ورم/i],
  ["reschedule", /reschedul|postpone|change (the|my) (time|appointment)|can't make|cannot make|أأجل|تأجيل|أغير الميعاد|مش هقدر/i],
  ["inquiry", /how long|how many sessions|more about|tell me about|details|steps|side effect|does it hurt|treatment plan|تفاصيل|خطوات|قد إيه|كام جلسة|بتاخد وقت|أعرف أكتر/i],
  ["booking", /slot|appointment|book|available|come (today|tomorrow)|this week|ميعاد|موعد|احجز|أحجز|متاح/i],
  ["results", /result|report|x-?ray|after (the )?(session|visit)|نتيجة|تقرير|أشعة|بعد الجلسة/i],
  ["thanks", /thank|great, see you|شكرا|متشكر|تمام شكرا/i],
];

function messageEn(m: Message, lang: Locale) {
  return lang === "en" ? m.body : m.bodyTranslation ?? m.body;
}

export function detectIntent(messages: Message[], lang: Locale): ConversationIntent {
  const incoming = messages.filter((m) => m.kind === "message" && m.direction === "in").slice(-3).reverse();
  for (const m of incoming) {
    const text = `${m.body} ${messageEn(m, lang)}`;
    for (const [intent, re] of INTENTS) if (re.test(text)) return intent;
  }
  return "general";
}

/* ---------------- reply templates ---------------- */
const REPLIES: Record<ConversationIntent, LocalizedText> = {
  inquiry: {
    en: "Hi {first}, thanks for reaching out! I'll send you an overview of the treatment now. The exact plan and number of sessions depend on your case, so the best next step is a quick consultation with the doctor. Would you like me to book one?",
    ar: "أهلاً يا {first}، شكراً لتواصلك معانا! هبعتلك نبذة عن العلاج حالاً. الخطة وعدد الجلسات بيتحددوا حسب حالتك، فالأفضل نحجزلك كشف سريع مع الدكتور. أحجزلك؟",
  },
  booking: {
    en: "Hi {first}, we have availability this week. Would Thursday at 6 PM or Saturday at 12 PM work better for you?",
    ar: "أهلاً يا {first}، عندنا مواعيد متاحة الأسبوع ده. يناسبك الخميس الساعة 6 مساءً ولا السبت الساعة 12 الظهر؟",
  },
  urgent: {
    en: "Sorry to hear that, {first}. We can see you today at 7 PM for an urgent check. Shall I book it for you now?",
    ar: "سلامتك يا {first}. نقدر نشوفك النهارده الساعة 7 مساءً كشف عاجل. أحجزهولك دلوقتي؟",
  },
  reschedule: {
    en: "No problem, {first}. I can move your appointment — which day and time suits you better?",
    ar: "ولا يهمك يا {first}. أقدر أغيّرلك الميعاد، تحب يوم وساعة إمتى؟",
  },
  results: {
    en: "Thanks {first}. I've shared this with the doctor and we'll get back to you with their feedback today.",
    ar: "شكراً يا {first}. بعت ده للدكتور وهنرد عليك برأيه النهارده.",
  },
  thanks: {
    en: "You're very welcome, {first}! We're always here if you need anything.",
    ar: "العفو يا {first}! إحنا دايماً موجودين لو احتجت أي حاجة.",
  },
  general: {
    en: "Hi {first}, thanks for your message! How can we help you today?",
    ar: "أهلاً يا {first}، شكراً لرسالتك! نقدر نساعدك إزاي النهارده؟",
  },
};

const TEMPLATES: ReplyTemplate[] = [
  { id: "greeting", title: { en: "Greeting", ar: "ترحيب" }, body: { en: "Hi {first}, welcome to {clinic}! How can we help you today?", ar: "أهلاً يا {first}، أهلاً بيك في {clinic}! نقدر نساعدك إزاي؟" } },
  { id: "treatment_info", title: { en: "Treatment overview", ar: "نبذة عن العلاج" }, body: { en: "Here's an overview of the treatment, {first}. The doctor will confirm your plan and the number of sessions at the consultation — would you like me to book one?", ar: "دي نبذة عن العلاج يا {first}. الدكتور هيحدد الخطة وعدد الجلسات في الكشف — تحب أحجزلك ميعاد؟" } },
  { id: "branches", title: { en: "Branches & hours", ar: "الفروع والمواعيد" }, body: { en: "We're open every day 10 AM–10 PM (Fridays from 2 PM) in Nasr City, Maadi and Sheikh Zayed. Which branch is closest to you?", ar: "إحنا فاتحين كل يوم من 10 الصبح لـ 10 بالليل (الجمعة من 2 الضهر) في مدينة نصر والمعادي والشيخ زايد. أنهي فرع أقرب ليك؟" } },
  { id: "confirm", title: { en: "Confirm appointment", ar: "تأكيد موعد" }, body: { en: "Hi {first}, just confirming your appointment tomorrow. Please reply YES to confirm or let us know if you need to change it.", ar: "أهلاً يا {first}، بنأكد مع حضرتك ميعادك بكرة. ابعت \"تمام\" للتأكيد أو قولنا لو محتاج تغيّره." } },
  { id: "reschedule", title: { en: "Reschedule", ar: "تغيير الموعد" }, body: { en: "No problem, {first}. Which day and time would suit you better? We'll do our best to fit you in.", ar: "ولا يهمك يا {first}. أنهي يوم وساعة يناسبوك أكتر؟ هنحاول نظبطلك." } },
  { id: "post_visit", title: { en: "Post-visit check-in", ar: "متابعة بعد الزيارة" }, body: { en: "Hi {first}, how are you feeling after your visit? Let us know if you have any questions.", ar: "أهلاً يا {first}، طمنا عليك بعد الزيارة؟ لو عندك أي سؤال إحنا موجودين." } },
  { id: "visit_prep", title: { en: "Before your visit", ar: "قبل الزيارة" }, body: { en: "Hi {first}, please arrive 10 minutes early and bring any previous X-rays or medical reports. See you soon!", ar: "أهلاً يا {first}، ياريت توصل قبل الميعاد بـ 10 دقايق ومعاك أي أشعة أو تقارير طبية قديمة. في انتظارك!" } },
];

function fill(text: string, first: string, lang: Locale) {
  return text.replaceAll("{first}", first).replaceAll("{clinic}", CLINIC.name[lang]);
}

function context(db: Database, conversationId: ID) {
  const c = db.conversations.find((x) => x.id === conversationId);
  if (!c) throw new Error("Conversation not found");
  const subject = subjectFor(indexes(db), c.patientId, c.leadId);
  const first: LocalizedText = { en: subject?.name.en.split(" ")[0] ?? "", ar: subject?.name.ar.split(" ")[0] ?? "" };
  const messages = db.messages.filter((m) => m.conversationId === c.id).sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  return { c, first, messages };
}

export function getReplyTemplates(): Promise<ReplyTemplate[]> {
  return delay(TEMPLATES, 80);
}

/* ---------------- drafts ---------------- */
const SENTENCE = /(?<=[.!?؟])\s+/;

function improve(text: string, first: string, lang: Locale) {
  let out = text.trim().replace(/\s+/g, " ");
  if (!out) return out;
  out = out.charAt(0).toUpperCase() + out.slice(1);
  if (!/[.!?؟]$/.test(out)) out += lang === "ar" ? "." : ".";
  const hasGreeting = lang === "ar" ? /^(أهلا|أهلاً|اهلا|مساء|صباح|السلام|وعليكم)/.test(out) : /^(hi|hello|dear|good (morning|afternoon|evening))/i.test(out);
  if (!hasGreeting && first) out = lang === "ar" ? `أهلاً يا ${first}، ${out}` : `Hi ${first}, ${out.charAt(0).toLowerCase()}${out.slice(1)}`;
  const hasClosing = lang === "ar" ? /(تحت أمرك|موجودين|شكراً لتواصلك)/.test(out) : /(happy to help|let us know|here if you need)/i.test(out);
  if (!hasClosing) out += lang === "ar" ? " ولو عندك أي استفسار تاني إحنا تحت أمرك." : " Let us know if there's anything else we can help with.";
  return out;
}

function shorten(text: string) {
  const parts = text.trim().split(SENTENCE).filter(Boolean);
  if (parts.length <= 1) return text.length > 140 ? `${text.slice(0, 137).trimEnd()}…` : text;
  // Keep the greeting-carrying first sentence plus the actual question/ask
  const ask = parts.slice(1).find((p) => /[?؟]$/.test(p)) ?? parts[1];
  return [parts[0], ask].join(" ");
}

export function aiDraft(conversationId: ID, mode: AiDraftMode, input?: { text?: string; lang?: Locale; source?: LocalizedText | null }): Promise<AiDraftResult> {
  const db = getDb();
  const { c, first, messages } = context(db, conversationId);
  const lang = input?.lang ?? c.language;
  let result: AiDraftResult;
  switch (mode) {
    case "generate": {
      const intent = detectIntent(messages, c.language);
      const pair: LocalizedText = c.aiDraft ?? { en: fill(REPLIES[intent].en, first.en, "en"), ar: fill(REPLIES[intent].ar, first.ar, "ar") };
      result = { text: pair[c.language], lang: c.language, pair, intent };
      break;
    }
    case "improve":
      result = { text: improve(input?.text ?? "", first[lang], lang), lang, pair: null };
      break;
    case "shorten":
      result = { text: shorten(input?.text ?? ""), lang, pair: null };
      break;
    case "translate": {
      // The demo can translate drafts it produced itself (it keeps both language versions)
      const target: Locale = lang === "ar" ? "en" : "ar";
      if (!input?.source) throw new Error("untranslatable");
      result = { text: input.source[target], lang: target, pair: input.source };
      break;
    }
  }
  return delay(result, 650 + Math.random() * 500);
}

/** Staff discarded the pending AI draft */
export function dismissAiDraft(conversationId: ID) {
  mutate((db) => {
    const c = db.conversations.find((x) => x.id === conversationId);
    if (c) {
      c.aiDraft = null;
      c.aiDismissed = (c.aiDismissed ?? 0) + 1;
      if (c.state === "ai_pending") c.state = "waiting_staff";
    }
  });
  return delay({ ok: true }, 80);
}

/* ---------------- summary & next action ---------------- */
export function aiSummarize(conversationId: ID): Promise<AiSummary> {
  const db = getDb();
  const { c, messages } = context(db, conversationId);
  const real = messages.filter((m) => m.kind === "message");
  const incoming = real.filter((m) => m.direction === "in");
  const lastIn = incoming[incoming.length - 1] ?? null;
  const lastOut = real.filter((m) => m.direction === "out").pop() ?? null;
  const intent = detectIntent(messages, c.language);
  const waitingOnUs = !!lastIn && (!lastOut || lastIn.sentAt > lastOut.sentAt) && c.state !== "resolved";
  const lastAsk: LocalizedText | null = lastIn
    ? c.language === "ar"
      ? { ar: lastIn.body, en: lastIn.bodyTranslation ?? lastIn.body }
      : { en: lastIn.body, ar: lastIn.bodyTranslation ?? lastIn.body }
    : null;
  return delay(
    {
      intent,
      messageCount: real.length,
      notesCount: messages.length - real.length,
      startedAt: real[0]?.sentAt ?? c.lastMessageAt,
      lastIncomingAt: lastIn?.sentAt ?? null,
      lastAsk,
      waitingOnUs,
      hasAttachments: real.some((m) => m.attachments?.length),
      language: c.language,
      next: nextActions(db, c.id, intent, waitingOnUs),
    },
    700 + Math.random() * 400,
  );
}

function nextActions(db: Database, conversationId: ID, intent: ConversationIntent, waitingOnUs: boolean): AiNextAction[] {
  const c = db.conversations.find((x) => x.id === conversationId)!;
  const out: AiNextAction[] = [];
  if (!c.assignedTo && c.state !== "resolved") out.push({ key: "assign_me" });
  if (intent === "urgent") out.push({ key: "book", urgent: true });
  else if (intent === "booking" || intent === "reschedule") out.push({ key: "book" });
  if (intent === "inquiry") out.push({ key: "template", templateId: "treatment_info" });
  if (waitingOnUs) out.push({ key: "reply" });
  if (intent === "thanks" && c.state !== "resolved") out.push({ key: "resolve" });
  if (!out.some((a) => a.key === "book") && c.leadId && !c.patientId) out.push({ key: "follow_up_task" });
  if (!out.length) out.push(c.state === "resolved" ? { key: "none" } : { key: "follow_up_task" });
  return out.slice(0, 3);
}

/* ---------------- demo: simulated contact reply ---------------- */
const CONTACT_REPLIES: Record<ConversationIntent, LocalizedText[]> = {
  inquiry: [{ en: "Thanks! How many sessions will I need?", ar: "تمام، هحتاج كام جلسة؟" }],
  booking: [{ en: "Saturday works for me 👍", ar: "السبت مناسب ليا 👍" }],
  urgent: [{ en: "Yes please, I'll be there at 7.", ar: "أيوه لو سمحت، هكون عندكم الساعة 7." }],
  reschedule: [{ en: "Sunday evening would be better.", ar: "الأحد بالليل يبقى أحسن." }],
  results: [{ en: "Thank you, waiting for the doctor's reply.", ar: "شكراً، مستني رد الدكتور." }],
  thanks: [{ en: "Thanks a lot!", ar: "شكراً جداً!" }],
  general: [{ en: "Thanks for the quick reply!", ar: "شكراً على الرد السريع!" }],
};

export function simulateContactReply(conversationId: ID): Promise<Message | null> {
  const msg = mutate((db) => {
    const { c, messages } = context(db, conversationId);
    const last = messages.filter((m) => m.kind === "message").pop();
    if (!last || last.direction !== "out" || c.state === "resolved") return null;
    const pair = CONTACT_REPLIES[detectIntent(messages, c.language)][0];
    const now = new Date().toISOString();
    last.status = "read";
    const m: Message = {
      id: newId("msg"),
      conversationId,
      direction: "in",
      kind: "message",
      author: "contact",
      body: pair[c.language],
      bodyTranslation: pair[c.language === "ar" ? "en" : "ar"],
      sentAt: now,
    };
    db.messages.push(m);
    c.lastMessageAt = now;
    c.unread += 1;
    c.state = "waiting_staff";
    db.activities.unshift({ id: newId("ac"), type: "message_received", at: now, patientId: c.patientId, leadId: c.leadId, actorId: null, meta: { preview: m.body.slice(0, 80), channel: c.channel } });
    return m;
  });
  return delay(msg, 50);
}

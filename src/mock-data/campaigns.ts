/**
 * The five example campaigns from the product brief. Completed ones carry a
 * recipient snapshot resolved from the demo data at their send time.
 */
import type { Campaign, Database, LocalizedText } from "@/types";
import { emptyAudience, resolveAudience } from "@/lib/mock-api/campaign-core";

const DAY = 86_400_000;
const HOUR = 3_600_000;

export const CAMPAIGN_TEMPLATES: Record<string, { message: LocalizedText; subject?: LocalizedText }> = {
  reminder: {
    message: {
      en: "Hi {first_name}, a friendly reminder of your appointment at {clinic} this week. Reply 1 to confirm or 2 to reschedule.",
      ar: "أهلاً يا {first_name}، بنفكّرك بميعادك في {clinic} الأسبوع ده. ابعت 1 للتأكيد أو 2 لتغيير الميعاد.",
    },
  },
  reactivation: {
    message: {
      en: "We miss you, {first_name}! It's been a while since your last visit to {clinic}. Reply here and we'll hold a priority check-up slot for you this month.",
      ar: "وحشتنا يا {first_name}! بقالك فترة ما زرتش {clinic}. رد علينا هنا وهنحجزلك ميعاد كشف بأولوية الشهر ده.",
    },
  },
  launch: {
    subject: { en: "New at {clinic}: HydraFacial is here", ar: "جديد في {clinic}: جلسات الهيدرافيشيال" },
    message: {
      en: "Hi {first_name}, we've just launched HydraFacial at {clinic} — a 45-minute deep-cleansing facial with instant glow. Reply to book your first session.",
      ar: "أهلاً يا {first_name}، بدأنا جلسات الهيدرافيشيال في {clinic} — تنظيف عميق للبشرة في 45 دقيقة ونتيجة فورية. رد علينا عشان تحجز أول جلسة.",
    },
  },
  promo: {
    message: {
      en: "{clinic}: new evening slots for teeth whitening this week. Reply YES and we'll call you to book.",
      ar: "{clinic}: مواعيد مسائية جديدة لتبييض الأسنان الأسبوع ده. ابعت نعم وهنكلمك نحجزلك.",
    },
  },
  follow_up: {
    message: {
      en: "Hi {first_name}, it's been a few weeks since your last treatment at {clinic}. How are you feeling? Reply here with any questions and the doctor will get back to you.",
      ar: "أهلاً يا {first_name}، عدّت كام أسبوع على آخر علاج ليك في {clinic}. طمّنا عليك؟ لو عندك أي سؤال ابعتلنا هنا والدكتور هيرد عليك.",
    },
  },
};

export function seedCampaigns(db: Database, now: number, ownerId: string): Campaign[] {
  const base = { extraPatientIds: [] as string[], createdBy: ownerId, scheduledAt: null as string | null, sentAt: null as string | null, recipientIds: [] as string[] };
  const iso = (t: number) => new Date(t).toISOString();
  const sentAt = (daysAgo: number, hour: number) => {
    const d = new Date(now - daysAgo * DAY);
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  };
  // Resolve the audience as it was when the campaign went out
  const snapshot = (c: Campaign, at: number) => resolveAudience(db, c, at).ids;

  const reactivationMembers = db.automationRuns.filter((r) => r.automationId === "au_reactivate" && r.patientId).map((r) => r.patientId!);
  const tomorrow11 = new Date(now + DAY);
  tomorrow11.setHours(11, 0, 0, 0);

  const list: Campaign[] = [
    {
      ...base,
      id: "cp_reminders",
      name: "Appointment reminders — this week",
      nameAr: "تذكير بمواعيد الأسبوع",
      channel: "whatsapp",
      status: "completed",
      audience: { ...emptyAudience(), appointmentWithinDays: 7 },
      message: CAMPAIGN_TEMPLATES.reminder.message,
      createdAt: iso(sentAt(4, 9)),
    },
    {
      ...base,
      id: "cp_hydrafacial",
      name: "New service: HydraFacial launch",
      nameAr: "خدمة جديدة: إطلاق الهيدرافيشيال",
      channel: "email",
      status: "completed",
      audience: { ...emptyAudience(), specialties: ["dermatology"] },
      message: CAMPAIGN_TEMPLATES.launch.message,
      subject: CAMPAIGN_TEMPLATES.launch.subject,
      createdAt: iso(sentAt(14, 10)),
    },
    {
      ...base,
      id: "cp_whitening",
      name: "Teeth whitening: new evening slots",
      nameAr: "تبييض الأسنان: مواعيد مسائية جديدة",
      channel: "sms",
      status: "completed",
      audience: { ...emptyAudience(), specialties: ["dentistry"], patientStatuses: ["active", "vip"] },
      message: CAMPAIGN_TEMPLATES.promo.message,
      createdAt: iso(sentAt(8, 11)),
    },
    {
      ...base,
      id: "cp_reactivation",
      name: "Reactivation — winter check-in",
      nameAr: "إعادة تنشيط — متابعة الشتاء",
      channel: "whatsapp",
      status: "scheduled",
      audience: { ...emptyAudience(), inactiveDays: 90 },
      extraPatientIds: Array.from(new Set(reactivationMembers)),
      message: CAMPAIGN_TEMPLATES.reactivation.message,
      scheduledAt: iso(tomorrow11.getTime()),
      createdAt: iso(now - 3 * DAY),
    },
    {
      ...base,
      id: "cp_vip_followup",
      name: "Treatment follow-up — VIP patients",
      nameAr: "متابعة العلاج — مرضى VIP",
      channel: "whatsapp",
      status: "draft",
      audience: { ...emptyAudience(), patientStatuses: ["vip"] },
      message: CAMPAIGN_TEMPLATES.follow_up.message,
      createdAt: iso(now - 1 * DAY - 2 * HOUR),
    },
  ];

  const sendTimes: Record<string, number> = { cp_reminders: sentAt(3, 10), cp_hydrafacial: sentAt(12, 11), cp_whitening: sentAt(6, 12) };
  for (const c of list) {
    const t = sendTimes[c.id];
    if (!t) continue;
    c.sentAt = iso(t);
    c.recipientIds = snapshot(c, t);
  }
  return list;
}

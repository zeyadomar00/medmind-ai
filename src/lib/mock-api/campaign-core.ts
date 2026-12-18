/**
 * Campaign logic shared by the mock API and the demo generator.
 * Mirrors backend/crm/services/campaigns.py.
 *
 * Nothing is sent. Delivery / read / reply are simulated deterministically from
 * a hash (same numbers in mock and Django). "Booked" is real: an engaged recipient
 * booked an appointment within 7 days of the send (and hadn't just booked before it).
 */
import type { Campaign, CampaignAudience, CampaignChannel, CampaignStatus, Database, ID } from "@/types";
import type { CampaignResults, RecipientStatus } from "@/types/api";

const DAY = 86_400_000;
export const BOOKING_WINDOW_DAYS = 7;

/** Per-channel simulated rates: delivered, read (null = not trackable), replied (of read) */
export const CHANNEL_RATES: Record<CampaignChannel, { delivered: number; read: number | null; replied: number }> = {
  whatsapp: { delivered: 0.97, read: 0.82, replied: 0.21 },
  sms: { delivered: 0.95, read: null, replied: 0.04 },
  email: { delivered: 0.96, read: 0.45, replied: 0.03 },
};

/** FNV-1a 32-bit → [0, 1). Implemented identically in Python. */
export function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h / 0x100000000;
}

export const emptyAudience = (): CampaignAudience => ({ patientStatuses: [], sources: [], branchId: "all", tags: [], specialties: [], inactiveDays: null, appointmentWithinDays: null });

export function resolveAudience(db: Database, c: Pick<Campaign, "audience" | "extraPatientIds" | "channel">, now = Date.now()) {
  const a = c.audience;
  const svc = new Map(db.services.map((s) => [s.id, s]));
  const lastVisit = new Map<ID, number>();
  const nextAppt = new Map<ID, number>();
  const specialties = new Map<ID, Set<string>>();
  for (const ap of db.appointments) {
    const t = new Date(ap.startAt).getTime();
    if (ap.status === "completed") {
      lastVisit.set(ap.patientId, Math.max(lastVisit.get(ap.patientId) ?? 0, t));
      const set = specialties.get(ap.patientId) ?? new Set();
      set.add(svc.get(ap.serviceId)?.specialty ?? "");
      specialties.set(ap.patientId, set);
    } else if (t > now && !["cancelled", "no_show"].includes(ap.status)) {
      nextAppt.set(ap.patientId, Math.min(nextAppt.get(ap.patientId) ?? Infinity, t));
    }
  }
  const matchesFilters = (p: Database["patients"][number]) => {
    if (a.patientStatuses.length && !a.patientStatuses.includes(p.status)) return false;
    if (a.sources.length && !a.sources.includes(p.source)) return false;
    if (a.branchId !== "all" && p.branchId !== a.branchId) return false;
    if (a.tags.length && !a.tags.some((t) => p.tags.includes(t))) return false;
    if (a.specialties.length && !a.specialties.some((s) => specialties.get(p.id)?.has(s))) return false;
    if (a.inactiveDays !== null && (lastVisit.get(p.id) ?? 0) > now - a.inactiveDays * DAY) return false;
    if (a.appointmentWithinDays !== null) {
      const n = nextAppt.get(p.id);
      if (!n || n - now > a.appointmentWithinDays * DAY) return false;
    }
    return true;
  };
  const extra = new Set(c.extraPatientIds);
  const segment = db.patients.filter((p) => matchesFilters(p) || extra.has(p.id));
  const reachable = segment.filter((p) => (c.channel === "email" ? !!p.email : !!p.phone));
  return { ids: reachable.map((p) => p.id), excluded: segment.length - reachable.length };
}

export function effectiveStatus(c: Pick<Campaign, "status" | "scheduledAt">, now = Date.now()): CampaignStatus {
  return c.status === "scheduled" && c.scheduledAt && new Date(c.scheduledAt).getTime() <= now ? "completed" : c.status;
}
export const effectiveSentAt = (c: Pick<Campaign, "status" | "scheduledAt" | "sentAt">, now = Date.now()) =>
  c.sentAt ?? (effectiveStatus(c, now) === "completed" ? c.scheduledAt : null);

/** Bookings already in progress this long before the send don't count as campaign-driven */
export const PRIOR_BOOKING_DAYS = 14;

/**
 * Attribution: a recipient "booked from the campaign" if they booked an appointment
 * within BOOKING_WINDOW_DAYS after the send and hadn't booked in the 14 days before it.
 * (Engagement is checked separately — they must have opened/received the message.)
 */
export function bookedAfter(db: Database, patientIds: Set<ID>, sentAt: string, specialties: string[] = []): Map<ID, string> {
  const from = new Date(sentAt).getTime();
  const to = from + BOOKING_WINDOW_DAYS * DAY;
  const priorFrom = from - PRIOR_BOOKING_DAYS * DAY;
  const apptStart = new Map(db.appointments.map((a) => [a.id, new Date(a.startAt).getTime()]));
  const specialtyOf = new Map(db.services.map((s) => [s.id, s.specialty as string]));
  const out = new Map<ID, string>();
  const excluded = new Set<ID>();
  for (const a of db.activities) {
    if (a.type !== "appointment_booked" || !a.patientId || !patientIds.has(a.patientId)) continue;
    const t = new Date(a.at).getTime();
    if (t <= from) {
      // Recently booked, or already holding an upcoming appointment at send time → not campaign-driven
      const start = apptStart.get(String(a.meta.appointmentId ?? ""));
      if (t > priorFrom || (start !== undefined && start > from)) excluded.add(a.patientId);
      continue;
    }
    if (t > to) continue;
    if (specialties.length && !specialties.includes(specialtyOf.get(String(a.meta.serviceId ?? "")) ?? "")) continue;
    if (!out.has(a.patientId) || a.at < out.get(a.patientId)!) out.set(a.patientId, a.at);
  }
  for (const id of excluded) out.delete(id);
  return out;
}

export function recipientStatus(c: Pick<Campaign, "id" | "channel">, patientId: ID, booked: boolean): RecipientStatus {
  const r = CHANNEL_RATES[c.channel];
  if (hash01(`${c.id}:${patientId}:d`) >= r.delivered) return "failed";
  if (r.read !== null && hash01(`${c.id}:${patientId}:r`) >= r.read) return "delivered";
  // Only engaged recipients (opened — or received, for SMS) can be credited with a booking
  if (booked) return "booked";
  // SMS can't report reads — replies come from delivered messages
  if (hash01(`${c.id}:${patientId}:p`) < r.replied) return "replied";
  return r.read === null ? "delivered" : "read";
}

/** Reminder-style campaigns (audience = patients already booked) aim for attendance, not new bookings */
export const creditsBookings = (c: Pick<Campaign, "audience">) => c.audience.appointmentWithinDays === null;

export function campaignResults(db: Database, c: Campaign, now = Date.now()): CampaignResults | null {
  const sentAt = effectiveSentAt(c, now);
  if (!sentAt) return null;
  const ids = c.recipientIds.length ? c.recipientIds : resolveAudience(db, c, now).ids;
  const booked = creditsBookings(c) ? bookedAfter(db, new Set(ids), sentAt, c.audience.specialties) : new Map<ID, string>();
  const counts = { failed: 0, delivered: 0, read: 0, replied: 0, booked: 0 };
  for (const id of ids) counts[recipientStatus(c, id, booked.has(id))]++;
  const trackRead = CHANNEL_RATES[c.channel].read !== null;
  const delivered = ids.length - counts.failed;
  return {
    recipients: ids.length,
    sent: ids.length,
    delivered,
    read: trackRead ? counts.read + counts.replied + counts.booked : null,
    replied: counts.replied,
    booked: counts.booked,
    conversionRate: ids.length ? (counts.booked / ids.length) * 100 : 0,
  };
}

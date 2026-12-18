/**
 * Clinic-wide settings: defaults + the one place the app reads working hours.
 *
 * Hours are held in a small module-level store so synchronous code (calendar
 * geometry, booking validation in the mock API) can read them. It is filled
 * from GET /settings/ on load (ClinicSettingsSync) and by the mock API from
 * its local DB. The Django API reads the same JSON server-side.
 */
import type { AiSettings, BookingSettings, ClinicHours, ClinicProfile, ClinicSettings, CrmSettings, NotificationKind, PipelineSettings } from "@/types";

export const DEFAULT_HOURS: ClinicHours[] = Array.from({ length: 7 }, (_, weekday) => ({ weekday, open: true, from: weekday === 5 ? 14 : 10, to: 22 }));
export const DEFAULT_BOOKING: BookingSettings = { slotMinutes: 30, minNoticeHours: 0 };
export const DEFAULT_CRM: CrmSettings = { autoAssign: "none", followUpHours: 0 };
export const DEFAULT_PIPELINE: PipelineSettings = { staleDays: 5 };
export const NOTIFICATION_KINDS: NotificationKind[] = ["new_lead", "overdue_task", "unassigned_conversation", "appointment_soon", "ai_draft"];
export const DEFAULT_AI: AiSettings = { inboxDrafts: true };

export interface ResolvedSettings {
  profile: ClinicProfile | null;
  hours: ClinicHours[];
  booking: BookingSettings;
  crm: CrmSettings;
  pipeline: PipelineSettings;
  notifications: Record<NotificationKind, boolean>;
  ai: AiSettings;
}

export function resolveSettings(s: Partial<ClinicSettings> | null | undefined): ResolvedSettings {
  const hours = DEFAULT_HOURS.map((d) => s?.hours?.find((h) => h.weekday === d.weekday) ?? d);
  return {
    profile: s?.profile ?? null,
    hours,
    booking: { ...DEFAULT_BOOKING, ...(s?.booking ?? {}) },
    crm: { ...DEFAULT_CRM, ...(s?.crm ?? {}) },
    pipeline: { ...DEFAULT_PIPELINE, ...(s?.pipeline ?? {}) },
    notifications: Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, s?.notifications?.[k] !== false])) as Record<NotificationKind, boolean>,
    ai: { ...DEFAULT_AI, ...(s?.ai ?? {}) },
  };
}

/* ---------------- working hours store ---------------- */
let current: ClinicHours[] = DEFAULT_HOURS;
let currentBooking: BookingSettings = DEFAULT_BOOKING;
const listeners = new Set<() => void>();

export function setClinicSchedule(hours: ClinicHours[] | null | undefined, booking?: BookingSettings | null) {
  const nextHours = resolveSettings({ hours: hours ?? null }).hours;
  const nextBooking = { ...DEFAULT_BOOKING, ...(booking ?? {}) };
  if (JSON.stringify(nextHours) === JSON.stringify(current) && JSON.stringify(nextBooking) === JSON.stringify(currentBooking)) return;
  current = nextHours;
  currentBooking = nextBooking;
  listeners.forEach((l) => l());
}
export const subscribeSchedule = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const getHours = () => current;
export const getBookingSettings = () => currentBooking;

export const hoursFor = (d: Date): ClinicHours => current.find((h) => h.weekday === d.getDay()) ?? DEFAULT_HOURS[d.getDay()];
/** Opening hour of that date (the closing hour when closed, so nothing fits) */
export const openHourFor = (d: Date) => (hoursFor(d).open ? hoursFor(d).from : hoursFor(d).to);
export const closeHourFor = (d: Date) => hoursFor(d).to;
export const isOpenDay = (d: Date) => hoursFor(d).open && hoursFor(d).to > hoursFor(d).from;
/** The hour span the calendar grid shows: earliest opening → latest closing */
export function gridRange() {
  const open = current.filter((h) => h.open);
  if (!open.length) return { open: 10, close: 22 };
  return { open: Math.min(...open.map((h) => h.from)), close: Math.max(...open.map((h) => h.to)) };
}

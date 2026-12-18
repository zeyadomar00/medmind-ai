import type { Appointment, AppointmentStatus } from "@/types";

export interface Transition {
  status: AppointmentStatus;
  labelKey: "confirm" | "arrived" | "start" | "complete" | "noShow" | "cancel";
  destructive?: boolean;
}

/** Status changes that make sense for this appointment right now (shared by calendar + profile). */
export function availableTransitions(a: Pick<Appointment, "status" | "startAt">, now = Date.now()): Transition[] {
  const start = new Date(a.startAt).getTime();
  const started = start <= now + 60 * 60_000; // within the hour or past
  const out: Transition[] = [];
  if (a.status === "requested" || a.status === "pending") out.push({ status: "confirmed", labelKey: "confirm" });
  if (a.status === "confirmed" && started) out.push({ status: "arrived", labelKey: "arrived" });
  if (a.status === "arrived") out.push({ status: "in_progress", labelKey: "start" });
  if (a.status === "arrived" || a.status === "in_progress" || (a.status === "confirmed" && started)) out.push({ status: "completed", labelKey: "complete" });
  if (["requested", "pending", "confirmed"].includes(a.status)) {
    if (start < now) out.push({ status: "no_show", labelKey: "noShow", destructive: true });
    out.push({ status: "cancelled", labelKey: "cancel", destructive: true });
  }
  return out;
}

/** Appointments that can still be moved to another time */
export const isReschedulable = (a: Pick<Appointment, "status">) => ["requested", "pending", "confirmed"].includes(a.status);

import type { Channel, ID, LocalizedText } from "@/types";
import type { AppointmentItem, PatientDetail } from "@/types/api";

/**
 * Rule-based "AI" patient summary. Every sentence is derived from the
 * patient's own records so nothing is invented; in production this is
 * replaced by an LLM endpoint that receives the same structured facts.
 */
export type SummaryFact =
  | { key: "headlineReturning"; visits: number; since: string }
  | { key: "headlineNew"; since: string }
  | { key: "topService"; service: LocalizedText; n: number; doctor: LocalizedText }
  | { key: "attendanceGood" }
  | { key: "attendanceIssues"; noShows: number; cancels: number; total: number }
  | { key: "nextAppt"; service: LocalizedText; date: string; status: AppointmentItem["status"] }
  | { key: "noNextAppt"; ago: string }
  | { key: "lowRating"; rating: number }
  | { key: "goodRating"; rating: number }
  | { key: "waiting"; channel: Channel };

export type NextAction =
  | { key: "actionTask"; title: string; titleAr?: string }
  | { key: "actionOpenTask"; title: string; titleAr?: string }
  | { key: "actionReply"; channel: Channel; conversationId: ID }
  | { key: "actionConfirm"; date: string }
  | { key: "actionFeedback"; rating: number }
  | { key: "actionRecall"; days: number }
  | { key: "actionFirstVisit" }
  | { key: "actionNone" };

export interface PatientSummary {
  facts: SummaryFact[];
  next: NextAction;
  records: number;
  stats: {
    noShows: number;
    cancels: number;
    attendanceRate: number | null;
    /** Average post-visit rating (1–5) and how many visits were rated */
    avgRating: number | null;
    ratings: number;
    /** Messages the patient sent us across all conversations */
    inboundMessages: number;
    upcoming: AppointmentItem | null;
    daysSinceVisit: number | null;
  };
}

const DAY = 86_400_000;

export function buildPatientSummary(d: PatientDetail, now = Date.now()): PatientSummary {
  const { patient, appointments, conversations, tasks } = d;
  const completed = appointments.filter((a) => a.status === "completed");
  const noShows = appointments.filter((a) => a.status === "no_show").length;
  const cancels = appointments.filter((a) => a.status === "cancelled").length;
  const decided = completed.length + noShows;
  const rated = completed.filter((a) => a.rating != null).sort((a, b) => b.startAt.localeCompare(a.startAt));
  const avgRating = rated.length ? rated.reduce((s, a) => s + a.rating!, 0) / rated.length : null;
  const lastRated = rated[0];
  /** An unhappy rating in the last 30 days deserves a call back */
  const recentLow = lastRated && lastRated.rating! <= 2 && now - new Date(lastRated.startAt).getTime() < 30 * DAY ? lastRated : null;
  const inboundMessages = conversations.reduce((s, c) => s + c.messages.filter((m) => m.kind === "message" && m.direction === "in").length, 0);
  const upcoming =
    [...appointments]
      .filter((a) => new Date(a.startAt).getTime() > now && !["cancelled", "no_show", "completed"].includes(a.status))
      .sort((a, b) => a.startAt.localeCompare(b.startAt))[0] ?? null;
  const daysSinceVisit = patient.lastVisitAt ? Math.floor((now - new Date(patient.lastVisitAt).getTime()) / DAY) : null;

  const facts: SummaryFact[] = [];
  if (completed.length) {
    const first = completed.reduce((m, a) => (a.startAt < m ? a.startAt : m), completed[0].startAt);
    facts.push({ key: "headlineReturning", visits: completed.length, since: first });
    // Most frequent service + its usual doctor
    const bySvc = new Map<string, AppointmentItem[]>();
    for (const a of completed) bySvc.set(a.serviceId, [...(bySvc.get(a.serviceId) ?? []), a]);
    const [, top] = [...bySvc.entries()].sort((a, b) => b[1].length - a[1].length)[0];
    const docCount = new Map<string, number>();
    for (const a of top) docCount.set(a.doctorId, (docCount.get(a.doctorId) ?? 0) + 1);
    const topDoc = [...docCount.entries()].sort((a, b) => b[1] - a[1])[0][0];
    facts.push({ key: "topService", service: top[0].serviceName, n: top.length, doctor: top.find((a) => a.doctorId === topDoc)!.doctorName });
  } else {
    facts.push({ key: "headlineNew", since: patient.createdAt });
  }
  if (appointments.length) {
    facts.push(noShows || cancels ? { key: "attendanceIssues", noShows, cancels, total: appointments.length } : { key: "attendanceGood" });
  }
  if (upcoming) facts.push({ key: "nextAppt", service: upcoming.serviceName, date: upcoming.startAt, status: upcoming.status });
  else if (patient.lastVisitAt) facts.push({ key: "noNextAppt", ago: patient.lastVisitAt });
  if (recentLow) facts.push({ key: "lowRating", rating: recentLow.rating! });
  else if (avgRating != null) facts.push({ key: "goodRating", rating: avgRating });
  const waiting = conversations.find((c) => c.state === "waiting_staff" || c.state === "ai_pending");
  if (waiting) facts.push({ key: "waiting", channel: waiting.channel });

  // Next best action — first rule that applies wins
  const overdueTask = tasks.find((t) => t.overdue);
  let next: NextAction = { key: "actionNone" };
  if (waiting) next = { key: "actionReply", channel: waiting.channel, conversationId: waiting.id };
  else if (overdueTask) next = { key: "actionTask", title: overdueTask.title, titleAr: overdueTask.titleAr };
  else if (upcoming && (upcoming.status === "pending" || upcoming.status === "requested")) next = { key: "actionConfirm", date: upcoming.startAt };
  else if (recentLow) next = { key: "actionFeedback", rating: recentLow.rating! };
  else if (!upcoming && daysSinceVisit !== null && daysSinceVisit > 45) next = { key: "actionRecall", days: daysSinceVisit };
  else if (!upcoming && !completed.length) next = { key: "actionFirstVisit" };
  else {
    const openTask = tasks.find((t) => t.status === "open");
    if (openTask) next = { key: "actionOpenTask", title: openTask.title, titleAr: openTask.titleAr };
  }

  return {
    facts,
    next,
    records: appointments.length + conversations.length + tasks.length + d.notes.length + d.documents.length,
    stats: { noShows, cancels, attendanceRate: decided ? completed.length / decided : null, avgRating, ratings: rated.length, inboundMessages, upcoming, daysSinceVisit },
  };
}

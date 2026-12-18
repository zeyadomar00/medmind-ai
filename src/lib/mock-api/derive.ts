import type { Appointment, Database, ID, LocalizedText, Patient } from "@/types";
import type {
  ActivityItem,
  AppointmentItem,
  ConversationSummary,
  LeadItem,
  PatientListItem,
  Subject,
  TaskItem,
} from "@/types/api";

/** Lightweight lookup indexes over the DB (rebuilt per request — cheap at demo scale). */
export function indexes(db: Database) {
  const patients = new Map(db.patients.map((p) => [p.id, p]));
  const leads = new Map(db.leads.map((l) => [l.id, l]));
  const staff = new Map(db.staff.map((s) => [s.id, s]));
  const services = new Map(db.services.map((s) => [s.id, s]));
  return { patients, leads, staff, services };
}
export type Indexes = ReturnType<typeof indexes>;

export function subjectFor(ix: Indexes, patientId: ID | null, leadId: ID | null): Subject | null {
  const p = patientId ? ix.patients.get(patientId) : undefined;
  if (p) return { name: p.name, patientId: p.id, leadId: p.leadId };
  const l = leadId ? ix.leads.get(leadId) : undefined;
  if (l) return { name: l.name, patientId: l.patientId, leadId: l.id };
  return null;
}

export function branchOfSubject(ix: Indexes, patientId: ID | null, leadId: ID | null): ID | null {
  const p = patientId ? ix.patients.get(patientId) : undefined;
  if (p) return p.branchId;
  const l = leadId ? ix.leads.get(leadId) : undefined;
  return l?.branchId ?? null;
}

const UNKNOWN: LocalizedText = { en: "Unknown", ar: "غير معروف" };

export function toActivityItem(ix: Indexes, a: Database["activities"][number]): ActivityItem {
  return {
    ...a,
    subject: subjectFor(ix, a.patientId, a.leadId),
    actorName: a.actorId ? ix.staff.get(a.actorId)?.name ?? null : null,
  };
}

export function toAppointmentItem(ix: Indexes, a: Appointment): AppointmentItem {
  return {
    ...a,
    patientName: ix.patients.get(a.patientId)?.name ?? UNKNOWN,
    doctorName: ix.staff.get(a.doctorId)?.name ?? UNKNOWN,
    serviceName: ix.services.get(a.serviceId)?.name ?? UNKNOWN,
  };
}

export function toTaskItem(ix: Indexes, t: Database["tasks"][number], now = Date.now()): TaskItem {
  return {
    ...t,
    subject: subjectFor(ix, t.patientId, t.leadId),
    overdue: t.status === "open" && new Date(t.dueAt).getTime() < now,
  };
}

export function toLeadItem(ix: Indexes, l: Database["leads"][number]): LeadItem {
  return { ...l, serviceName: ix.services.get(l.serviceId)?.name ?? UNKNOWN };
}

export function toConversationSummary(db: Database, ix: Indexes, c: Database["conversations"][number]): ConversationSummary {
  const msgs = db.messages.filter((m) => m.conversationId === c.id && m.kind === "message");
  const last = msgs.reduce<(typeof msgs)[number] | null>((acc, m) => (!acc || m.sentAt > acc.sentAt ? m : acc), null);
  return {
    ...c,
    contact: subjectFor(ix, c.patientId, c.leadId) ?? { name: UNKNOWN, patientId: null, leadId: null },
    lastMessage: last
      ? { body: last.body, direction: last.direction, author: last.author, kind: last.kind, sentAt: last.sentAt, attachments: last.attachments }
      : null,
  };
}

export function patientStats(db: Database, p: Patient, now = Date.now()): PatientListItem {
  let totalVisits = 0;
  let lastVisitAt: string | null = null;
  let nextAppointmentAt: string | null = null;
  let noShows = 0;
  for (const a of db.appointments) {
    if (a.patientId !== p.id) continue;
    const t = new Date(a.startAt).getTime();
    if (a.status === "completed") {
      totalVisits++;
      if (!lastVisitAt || a.startAt > lastVisitAt) lastVisitAt = a.startAt;
    } else if (a.status === "no_show") {
      noShows++;
    } else if (t > now && a.status !== "cancelled") {
      if (!nextAppointmentAt || a.startAt < nextAppointmentAt) nextAppointmentAt = a.startAt;
    }
  }
  const attendanceRate = totalVisits + noShows ? (totalVisits / (totalVisits + noShows)) * 100 : null;
  return { ...p, totalVisits, lastVisitAt, nextAppointmentAt, attendanceRate };
}

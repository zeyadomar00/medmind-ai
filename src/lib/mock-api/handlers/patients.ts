import type { Appointment, AppointmentStatus, Database, ID, Paginated, Patient, PatientDocument } from "@/types";
import { closeHourFor, openHourFor, resolveSettings, setClinicSchedule } from "@/lib/clinic-settings";
import { type AppointmentInput, type AppointmentItem, type AppointmentPatch, type AppointmentQuery, type PatientDetail, type PatientInput, type PatientListItem, type PatientQuery } from "@/types/api";
import { delay, getDb, mutate, newId } from "../db";
import { indexes, patientStats, toActivityItem, toAppointmentItem, toConversationSummary, toLeadItem, toTaskItem } from "../derive";
import { matches, paginate, sortBy } from "./util";
import { fireEvent } from "../automation-engine";

export function getPatients(q: PatientQuery = {}): Promise<Paginated<PatientListItem>> {
  const db = getDb();
  const now = Date.now();
  let list = db.patients
    .filter((p) => {
      if (q.branchId && q.branchId !== "all" && p.branchId !== q.branchId) return false;
      if (q.statuses?.length && !q.statuses.includes(p.status)) return false;
      if (q.sources?.length && !q.sources.includes(p.source)) return false;
      if (q.tags?.length && !q.tags.some((t) => p.tags.includes(t))) return false;
      if (q.assignedTo === "unassigned" && p.assignedTo) return false;
      if (q.assignedTo && q.assignedTo !== "unassigned" && p.assignedTo !== q.assignedTo) return false;
      if (q.search && !matches(q.search, p.name.en, p.name.ar, p.phone, p.email, p.code)) return false;
      return true;
    })
    .map((p) => patientStats(db, p, now));
  const sort = q.sort ?? { field: "lastVisitAt", dir: "desc" };
  list = sortBy(list, (p) => (sort.field === "name" ? p.name.en : (p[sort.field] as string | number | null) ?? ""), sort.dir);
  return delay(paginate(list, q.page, q.pageSize));
}

export function getPatientById(id: ID): Promise<PatientListItem | null> {
  const db = getDb();
  const p = db.patients.find((x) => x.id === id);
  return delay(p ? patientStats(db, p) : null);
}

/** All tags in use — feeds the tag filter */
export function getPatientTags(): Promise<string[]> {
  const db = getDb();
  return delay(Array.from(new Set(db.patients.flatMap((p) => p.tags))).sort(), 60);
}

/** Emulates GET /api/patients/:id/detail/ — everything the profile page needs */
export function getPatientDetail(id: ID): Promise<PatientDetail | null> {
  const db = getDb();
  const ix = indexes(db);
  const p = db.patients.find((x) => x.id === id);
  if (!p) return delay(null);
  const lead = p.leadId ? db.leads.find((l) => l.id === p.leadId) : undefined;
  const related = (x: { leadId: ID | null; patientId: ID | null }) => x.patientId === id || (!!p.leadId && x.leadId === p.leadId);
  return delay({
    patient: patientStats(db, p),
    lead: lead ? toLeadItem(ix, lead) : null,
    appointments: db.appointments
      .filter((a) => a.patientId === id)
      .sort((a, b) => b.startAt.localeCompare(a.startAt))
      .map((a) => toAppointmentItem(ix, a)),
    conversations: db.conversations
      .filter(related)
      .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
      .map((c) => ({
        ...toConversationSummary(db, ix, c),
        messages: db.messages.filter((m) => m.conversationId === c.id).sort((a, b) => a.sentAt.localeCompare(b.sentAt)),
      })),
    notes: db.notes.filter(related).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    tasks: db.tasks
      .filter(related)
      .sort((a, b) => (a.status === b.status ? a.dueAt.localeCompare(b.dueAt) : a.status === "open" ? -1 : 1))
      .map((t) => toTaskItem(ix, t)),
    activities: db.activities.filter(related).slice(0, 80).map((a) => toActivityItem(ix, a)),
    documents: db.documents.filter((d) => d.patientId === id).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)),
  });
}

export function createPatient(input: PatientInput): Promise<Patient> {
  const patient = mutate((db) => {
    const now = new Date().toISOString();
    const maxCode = db.patients.reduce((m, p) => Math.max(m, Number(p.code.split("-")[1]) || 0), 10240);
    const patient: Patient = {
      id: newId("pt"),
      code: `CMC-${maxCode + 1}`,
      city: { en: "Cairo", ar: "القاهرة" },
      leadId: null,
      createdAt: now,
      ...input,
    };
    db.patients.push(patient);
    db.activities.unshift({ id: newId("ac"), type: "patient_created", at: now, patientId: patient.id, leadId: null, actorId: "st_omar", meta: {} });
    return patient;
  });
  return delay(patient);
}

export function updatePatient(id: ID, patch: Partial<PatientInput>): Promise<Patient> {
  const patient = mutate((db) => {
    const p = db.patients.find((x) => x.id === id);
    if (!p) throw new Error("Patient not found");
    if (patch.assignedTo && patch.assignedTo !== p.assignedTo) {
      db.activities.unshift({ id: newId("ac"), type: "assigned", at: new Date().toISOString(), patientId: p.id, leadId: p.leadId, actorId: "st_omar", meta: { staffId: patch.assignedTo } });
    }
    Object.assign(p, patch);
    return { ...p };
  });
  return delay(patient);
}

export function bulkUpdatePatients(ids: ID[], patch: Partial<Pick<Patient, "status" | "assignedTo">>): Promise<{ updated: number }> {
  const updated = mutate((db) => {
    let n = 0;
    for (const p of db.patients) if (ids.includes(p.id)) { Object.assign(p, patch); n++; }
    return n;
  });
  return delay({ updated });
}

export function deletePatients(ids: ID[]): Promise<{ deleted: number }> {
  const deleted = mutate((db) => {
    const before = db.patients.length;
    const set = new Set(ids);
    db.patients = db.patients.filter((p) => !set.has(p.id));
    for (const l of db.leads) if (l.patientId && set.has(l.patientId)) l.patientId = null;
    // Clinical records belong to the patient and go with it
    db.appointments = db.appointments.filter((a) => !set.has(a.patientId));
    db.documents = db.documents.filter((d) => !set.has(d.patientId));
    // Shared records stay attached to the lead when there is one
    const detach = <T extends { patientId: ID | null; leadId: ID | null }>(list: T[]) =>
      list.filter((x) => !(x.patientId && set.has(x.patientId) && !x.leadId)).map((x) => (x.patientId && set.has(x.patientId) ? { ...x, patientId: null } : x));
    const removedConvs = new Set(db.conversations.filter((c) => c.patientId && set.has(c.patientId) && !c.leadId).map((c) => c.id));
    db.conversations = detach(db.conversations);
    db.messages = db.messages.filter((m) => !removedConvs.has(m.conversationId));
    db.tasks = detach(db.tasks);
    db.notes = detach(db.notes);
    db.activities = detach(db.activities);
    return before - db.patients.length;
  });
  return delay({ deleted });
}

/* ---------------- documents ---------------- */

export function addPatientDocument(patientId: ID, input: Pick<PatientDocument, "name" | "kind" | "sizeKb">): Promise<PatientDocument> {
  const doc = mutate((db) => {
    const doc: PatientDocument = { id: newId("doc"), patientId, ...input, uploadedAt: new Date().toISOString(), uploadedBy: "st_omar" };
    db.documents.push(doc);
    return doc;
  });
  return delay(doc, 500);
}

export function deletePatientDocument(id: ID): Promise<{ deleted: number }> {
  const deleted = mutate((db) => {
    const before = db.documents.length;
    db.documents = db.documents.filter((d) => d.id !== id);
    return before - db.documents.length;
  });
  return delay({ deleted });
}

/* ---------------- appointments (minimal — full module is Phase 2) ---------------- */

/** Returns the conflicting appointment for a doctor/time slot, if any */
function findConflict(appointments: Appointment[], doctorId: ID, start: number, durationMin: number, ignoreId?: ID) {
  const end = start + durationMin * 60_000;
  return appointments.find((a) => {
    if (a.id === ignoreId || a.doctorId !== doctorId || a.status === "cancelled" || a.status === "no_show") return false;
    const s = new Date(a.startAt).getTime();
    return s < end && start < s + a.durationMin * 60_000;
  });
}

export function getAppointments(q: AppointmentQuery): Promise<AppointmentItem[]> {
  const db = getDb();
  const ix = indexes(db);
  const from = new Date(q.from).getTime();
  const to = new Date(q.to).getTime();
  const list = db.appointments
    .filter((a) => {
      const t = new Date(a.startAt).getTime();
      if (t < from || t >= to) return false;
      if (q.branchId && q.branchId !== "all" && a.branchId !== q.branchId) return false;
      if (q.doctorIds?.length && !q.doctorIds.includes(a.doctorId)) return false;
      if (q.serviceIds?.length && !q.serviceIds.includes(a.serviceId)) return false;
      if (q.statuses?.length && !q.statuses.includes(a.status)) return false;
      if (q.search) {
        const p = ix.patients.get(a.patientId);
        if (!p || !matches(q.search, p.name.en, p.name.ar, p.phone, p.code)) return false;
      }
      return true;
    })
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .map((a) => toAppointmentItem(ix, a));
  return delay(list, 180);
}

function checkSlot(db: Database, doctorId: ID, startIso: string, durationMin: number, ignoreId?: ID, newTime = true) {
  const s = resolveSettings(db.settings);
  setClinicSchedule(s.hours, s.booking);
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) throw new Error("invalid");
  const end = new Date(start.getTime() + durationMin * 60_000);
  const open = new Date(start);
  open.setHours(openHourFor(start), 0, 0, 0);
  const close = new Date(start);
  close.setHours(closeHourFor(start), 0, 0, 0);
  if (start < open || end > close) throw new Error("outside_hours");
  if (newTime && s.booking.minNoticeHours > 0 && start.getTime() < Date.now() + s.booking.minNoticeHours * 3_600_000) throw new Error("too_soon");
  if (findConflict(db.appointments, doctorId, start.getTime(), durationMin, ignoreId)) throw new Error("conflict");
}

/** Edit / reschedule — re-checks the slot (ignoring itself) */
export function updateAppointment(id: ID, patch: AppointmentPatch): Promise<Appointment> {
  try {
    const appt = mutate((db) => {
      const a = db.appointments.find((x) => x.id === id);
      if (!a) throw new Error("Appointment not found");
      const next = { ...a, ...patch };
      if (patch.serviceId && patch.serviceId !== a.serviceId) {
        const svc = db.services.find((s) => s.id === patch.serviceId);
        if (svc && !patch.durationMin) next.durationMin = svc.durationMin;
      }
      if (patch.startAt || patch.doctorId || patch.durationMin || patch.serviceId) {
        if (!["cancelled", "no_show", "completed"].includes(next.status)) checkSlot(db, next.doctorId, next.startAt, next.durationMin, a.id, !!patch.startAt && patch.startAt !== a.startAt);
      }
      Object.assign(a, next, { notes: patch.notes ?? a.notes });
      return { ...a };
    });
    return delay(appt, 250);
  } catch (e) {
    return Promise.reject(e);
  }
}

export function createAppointment(input: AppointmentInput): Promise<Appointment> {
  try {
    const appt = mutate((db) => {
      const service = db.services.find((s) => s.id === input.serviceId);
      if (!service) throw new Error("Service not found");
      const durationMin = input.durationMin || service.durationMin;
      checkSlot(db, input.doctorId, input.startAt, durationMin);
      const appt: Appointment = {
        id: newId("ap"),
        ...input,
        durationMin,
        status: input.status && ["requested", "pending", "confirmed"].includes(input.status) ? input.status : "pending",
      };
      db.appointments.push(appt);
      const now = new Date().toISOString();
      db.activities.unshift({ id: newId("ac"), type: "appointment_booked", at: now, patientId: input.patientId, leadId: null, actorId: "st_omar", meta: { serviceId: input.serviceId, appointmentId: appt.id } });
      const p = db.patients.find((x) => x.id === input.patientId);
      if (p?.leadId) {
        const lead = db.leads.find((l) => l.id === p.leadId);
        if (lead && lead.status === "open" && ["new", "contacted", "qualified", "booking_requested"].includes(lead.stage)) {
          lead.stage = "booked";
          lead.stageChangedAt = now;
        }
      }
      return appt;
    });
    return delay(appt, 300);
  } catch (e) {
    return Promise.reject(e);
  }
}

export function setAppointmentStatus(id: ID, status: AppointmentStatus): Promise<Appointment> {
  try {
    const appt = mutate((db) => {
      const a = db.appointments.find((x) => x.id === id);
      if (!a) throw new Error("Appointment not found");
      const now = new Date().toISOString();
      a.status = status;
      if (status === "completed") {
        db.activities.unshift({ id: newId("ac"), type: "appointment_completed", at: now, patientId: a.patientId, leadId: null, actorId: "st_omar", meta: { serviceId: a.serviceId } });
        const p = db.patients.find((x) => x.id === a.patientId);
        if (p && p.status === "new") p.status = "active";
        const lead = p?.leadId ? db.leads.find((l) => l.id === p.leadId) : undefined;
        if (lead && lead.stage !== "converted") {
          lead.stage = "converted";
          lead.status = "open";
          lead.convertedAt = now;
          lead.stageChangedAt = now;
        }
        if (!db.automationRuns.some((r) => r.appointmentId === a.id)) fireEvent(db, "appointment_completed", { leadId: null, patientId: a.patientId, appointmentId: a.id });
      }
      if (status === "cancelled") {
        db.activities.unshift({ id: newId("ac"), type: "appointment_cancelled", at: now, patientId: a.patientId, leadId: null, actorId: "st_omar", meta: { serviceId: a.serviceId } });
      }
      if (status !== "completed") a.rating = null;
      return { ...a };
    });
    return delay(appt);
  } catch (e) {
    return Promise.reject(e);
  }
}

/** Records the patient's post-visit rating (1–5) on a completed visit; null clears it */
export function rateAppointment(id: ID, rating: number | null): Promise<Appointment> {
  try {
    const appt = mutate((db) => {
      const a = db.appointments.find((x) => x.id === id);
      if (!a) throw new Error("Appointment not found");
      if (a.status !== "completed") throw new Error("not_completed");
      if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) throw new Error("invalid");
      a.rating = rating;
      if (rating !== null) {
        db.activities.unshift({ id: newId("ac"), type: "feedback_received", at: new Date().toISOString(), patientId: a.patientId, leadId: null, actorId: "st_omar", meta: { appointmentId: a.id, rating, doctorId: a.doctorId, serviceId: a.serviceId } });
      }
      return { ...a };
    });
    return delay(appt, 200);
  } catch (e) {
    return Promise.reject(e);
  }
}

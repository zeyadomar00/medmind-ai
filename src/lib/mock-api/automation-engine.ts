/**
 * Automation engine (mock backend). The Django backend has the same rules in
 * backend/crm/services/automations.py.
 *
 * - Event triggers (lead_created, appointment_completed) run right after the change.
 * - Time-based triggers run on "Run now" (in production: a scheduled job).
 * - Messages are never sent: send_message is recorded as "simulated".
 * - A subject is processed once per automation (runs are the dedupe log).
 */
import type { Automation, AutomationCondition, AutomationRun, AutomationRunStep, Database, ID, Lead, Patient } from "@/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const OPEN_STAGES = ["new", "contacted", "qualified", "booking_requested"];

export interface RunSubject {
  leadId: ID | null;
  patientId: ID | null;
  appointmentId: ID | null;
}

let seq = 0;
const rid = (p: string) => `${p}_${Date.now().toString(36)}${(++seq).toString(36)}`;

function context(db: Database, s: RunSubject) {
  const appt = s.appointmentId ? db.appointments.find((a) => a.id === s.appointmentId) : undefined;
  const patient = (s.patientId ?? appt?.patientId) ? db.patients.find((p) => p.id === (s.patientId ?? appt?.patientId)) : undefined;
  const lead = (s.leadId ?? patient?.leadId) ? db.leads.find((l) => l.id === (s.leadId ?? patient?.leadId)) : undefined;
  return { appt, patient, lead };
}

/* ---------------- conditions ---------------- */
export function conditionsMatch(db: Database, conditions: AutomationCondition[], s: RunSubject): boolean {
  const { appt, patient, lead } = context(db, s);
  const value = (c: AutomationCondition): string[] => {
    switch (c.field) {
      case "source": return [lead?.source ?? patient?.source ?? ""];
      case "branchId": return [appt?.branchId ?? lead?.branchId ?? patient?.branchId ?? ""];
      case "serviceId": return [appt?.serviceId ?? lead?.serviceId ?? ""];
      case "priority": return [lead?.priority ?? ""];
      case "patientStatus": return [patient?.status ?? ""];
      case "tag": return [...(lead?.tags ?? []), ...(patient?.tags ?? [])];
    }
  };
  return conditions.every((c) => (c.op === "is" ? value(c).includes(c.value) : !value(c).includes(c.value)));
}

/* ---------------- candidates for time-based (or catch-up) runs ---------------- */
export function candidates(db: Database, a: Automation, now = Date.now()): RunSubject[] {
  const done = new Set(db.automationRuns.filter((r) => r.automationId === a.id).map((r) => r.appointmentId ?? r.patientId ?? r.leadId));
  const t = a.trigger;
  const out: RunSubject[] = [];
  const ms = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : NaN);
  switch (t.type) {
    case "lead_created":
      for (const l of db.leads) if (now - ms(l.createdAt) < DAY && !done.has(l.id)) out.push({ leadId: l.id, patientId: l.patientId, appointmentId: null });
      break;
    case "lead_no_booking":
      for (const l of db.leads)
        if (l.status === "open" && OPEN_STAGES.includes(l.stage) && now - ms(l.createdAt) > t.hours * HOUR && !done.has(l.id))
          out.push({ leadId: l.id, patientId: l.patientId, appointmentId: null });
      break;
    case "appointment_upcoming":
      for (const ap of db.appointments) {
        const start = ms(ap.startAt);
        if (start > now && start - now <= t.hours * HOUR && ["requested", "pending", "confirmed"].includes(ap.status) && !done.has(ap.id))
          out.push({ leadId: null, patientId: ap.patientId, appointmentId: ap.id });
      }
      break;
    case "appointment_completed":
      for (const ap of db.appointments)
        if (ap.status === "completed" && now - ms(ap.startAt) < 2 * DAY && ms(ap.startAt) <= now && !done.has(ap.id))
          out.push({ leadId: null, patientId: ap.patientId, appointmentId: ap.id });
      break;
    case "patient_inactive": {
      const lastVisit = new Map<string, number>();
      const upcoming = new Set<string>();
      for (const ap of db.appointments) {
        const s = ms(ap.startAt);
        if (ap.status === "completed") lastVisit.set(ap.patientId, Math.max(lastVisit.get(ap.patientId) ?? 0, s));
        if (s > now && !["cancelled", "no_show"].includes(ap.status)) upcoming.add(ap.patientId);
      }
      for (const p of db.patients) {
        const last = lastVisit.get(p.id) ?? ms(p.createdAt);
        if (now - last > t.days * DAY && !upcoming.has(p.id) && !done.has(p.id)) out.push({ leadId: null, patientId: p.id, appointmentId: null });
      }
      break;
    }
  }
  return out.filter((s) => conditionsMatch(db, a.conditions, s));
}

/* ---------------- actions ---------------- */
function receptionistFor(db: Database, branchId: string) {
  const team = db.staff.filter((s) => s.branchId === branchId && (s.role === "receptionist" || s.role === "coordinator") && s.active !== false);
  // Round robin ≈ whoever has the fewest open leads
  const load = (id: string) => db.leads.filter((l) => l.assignedTo === id && l.status === "open").length;
  return [...team].sort((a, b) => load(a.id) - load(b.id))[0] ?? db.staff.find((s) => s.role === "manager")!;
}

const fill = (s: string, name: string) => s.replaceAll("{name}", name);

export function execute(db: Database, a: Automation, s: RunSubject, source: AutomationRun["source"], now = Date.now()): AutomationRun {
  const { appt, patient, lead } = context(db, s);
  const owner: Lead | Patient | undefined = patient ?? lead;
  const name = owner?.name.en ?? "";
  const nowIso = new Date(now).toISOString();
  const branchId = appt?.branchId ?? owner?.branchId ?? db.branches[0].id;
  const steps: AutomationRunStep[] = a.actions.map((act): AutomationRunStep => {
    switch (act.type) {
      case "assign_staff": {
        const target = act.staffId === "round_robin" ? receptionistFor(db, branchId).id : act.staffId;
        if (lead) lead.assignedTo = target;
        else if (patient) patient.assignedTo = target;
        else return { type: act.type, status: "skipped", detail: { reason: "no_subject" } };
        return { type: act.type, status: "done", detail: { staffId: target } };
      }
      case "create_task": {
        // Don't pile up duplicates: one open task of this kind per record
        const existing = db.tasks.find((x) => x.status === "open" && x.category === act.category && ((lead && x.leadId === lead.id) || (patient && x.patientId === patient.id)));
        if (existing) return { type: act.type, status: "skipped", detail: { reason: "already_has_task", taskId: existing.id } };
        const assignee = act.assignee === "owner" ? owner?.assignedTo ?? receptionistFor(db, branchId).id : act.assignee;
        const id = rid("tk");
        db.tasks.push({
          id,
          title: fill(act.title, name),
          category: act.category,
          patientId: patient?.id ?? null,
          leadId: lead?.id ?? null,
          assignedTo: assignee,
          dueAt: new Date(now + act.dueInHours * HOUR).toISOString(),
          priority: act.priority,
          status: "open",
          createdAt: nowIso,
          completedAt: null,
        });
        db.activities.unshift({ id: rid("ac"), type: "task_created", at: nowIso, patientId: patient?.id ?? null, leadId: lead?.id ?? null, actorId: null, meta: { taskId: id, title: fill(act.title, name), automationId: a.id } });
        return { type: act.type, status: "done", detail: { taskId: id } };
      }
      case "send_message": {
        const phone = owner?.phone;
        if (!phone) return { type: act.type, status: "failed", detail: { reason: "no_phone" } };
        return { type: act.type, status: "simulated", detail: { channel: act.channel, template: act.template } };
      }
      case "add_tag": {
        const target = patient ?? lead;
        if (!target) return { type: act.type, status: "skipped", detail: { reason: "no_subject" } };
        if (target.tags.includes(act.tag)) return { type: act.type, status: "skipped", detail: { reason: "already_tagged", tag: act.tag } };
        target.tags = [...target.tags, act.tag];
        return { type: act.type, status: "done", detail: { tag: act.tag } };
      }
      case "move_stage": {
        if (!lead || lead.status !== "open") return { type: act.type, status: "skipped", detail: { reason: "no_open_lead" } };
        lead.stage = act.stage;
        lead.stageChangedAt = nowIso;
        db.activities.unshift({ id: rid("ac"), type: "stage_changed", at: nowIso, leadId: lead.id, patientId: lead.patientId, actorId: null, meta: { stage: act.stage, automationId: a.id } });
        return { type: act.type, status: "done", detail: { stage: act.stage } };
      }
      case "add_to_campaign": {
        // Joins the audience of an unsent campaign with that name
        const target = patient;
        const camp = db.campaigns.find((c) => c.name.trim().toLowerCase() === act.campaign.trim().toLowerCase() && c.status !== "completed" && !c.sentAt);
        if (!target) return { type: act.type, status: "skipped", detail: { reason: "no_subject", campaign: act.campaign } };
        if (!camp) return { type: act.type, status: "failed", detail: { reason: "no_campaign", campaign: act.campaign } };
        if (!camp.extraPatientIds.includes(target.id)) camp.extraPatientIds = [...camp.extraPatientIds, target.id];
        return { type: act.type, status: "done", detail: { campaign: act.campaign, campaignId: camp.id } };
      }
    }
  });
  const ok = steps.filter((x) => x.status === "done" || x.status === "simulated").length;
  const run: AutomationRun = {
    id: rid("ar"),
    automationId: a.id,
    at: nowIso,
    status: ok === steps.length ? "success" : ok === 0 ? "failed" : "partial",
    leadId: lead?.id ?? null,
    patientId: patient?.id ?? null,
    appointmentId: appt?.id ?? null,
    source,
    steps,
  };
  db.automationRuns.unshift(run);
  return run;
}

/** Called by the mock API right after an in-app change */
export function fireEvent(db: Database, type: "lead_created" | "appointment_completed", s: RunSubject) {
  for (const a of db.automations) {
    if (!a.enabled || a.trigger.type !== type) continue;
    if (!conditionsMatch(db, a.conditions, s)) continue;
    execute(db, a, s, "event");
  }
}

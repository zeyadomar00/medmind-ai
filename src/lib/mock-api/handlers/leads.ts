import { PIPELINE_STAGES, type ID, type Lead, type PipelineStage } from "@/types";
import type { ActivityItem, ConversationSummary, LeadInput, LeadItem, LeadQuery, TaskItem } from "@/types/api";
import type { Database, LostReason, Message, Note, Patient } from "@/types";
import type { Paginated } from "@/types";
import { delay, getDb, mutate, newId } from "../db";
import { indexes, toActivityItem, toConversationSummary, toLeadItem, toTaskItem } from "../derive";
import { matches, paginate, sortBy } from "./util";
import { fireEvent } from "../automation-engine";
import { resolveSettings } from "@/lib/clinic-settings";

/** When a lead reaches "converted", make sure it has a patient record (mirrors the backend signal). */
function ensurePatient(db: Database, lead: Lead, now: string) {
  if (lead.patientId && db.patients.some((p) => p.id === lead.patientId)) return;
  const maxCode = db.patients.reduce((m, p) => Math.max(m, Number(p.code.split("-")[1]) || 0), 10240);
  const birth = new Date(now);
  birth.setFullYear(birth.getFullYear() - 30);
  const patient: Patient = {
    id: newId("pt"),
    code: `CMC-${maxCode + 1}`,
    name: { ...lead.name },
    phone: lead.phone,
    email: lead.email,
    gender: lead.gender,
    birthDate: birth.toISOString(),
    city: { en: "Cairo", ar: "القاهرة" },
    status: "new",
    tags: [...lead.tags],
    source: lead.source,
    branchId: lead.branchId,
    assignedTo: lead.assignedTo,
    leadId: lead.id,
    createdAt: now,
  };
  db.patients.push(patient);
  lead.patientId = patient.id;
  db.activities.unshift({ id: newId("ac"), type: "patient_created", at: now, patientId: patient.id, leadId: lead.id, actorId: "st_omar", meta: {} });
}

export function getLeads(q: LeadQuery = {}): Promise<Paginated<LeadItem>> {
  const db = getDb();
  const ix = indexes(db);
  let list = db.leads.filter((l) => {
    if (q.branchId && q.branchId !== "all" && l.branchId !== q.branchId) return false;
    if (q.status && q.status !== "all" && l.status !== q.status) return false;
    if (q.stages?.length && !q.stages.includes(l.stage)) return false;
    if (q.sources?.length && !q.sources.includes(l.source)) return false;
    if (q.serviceId && l.serviceId !== q.serviceId) return false;
    if (q.assignedTo === "unassigned" && l.assignedTo) return false;
    if (q.assignedTo && q.assignedTo !== "unassigned" && l.assignedTo !== q.assignedTo) return false;
    if (q.search && !matches(q.search, l.name.en, l.name.ar, l.phone, l.email)) return false;
    return true;
  });
  const sort = q.sort ?? { field: "createdAt", dir: "desc" };
  list = sortBy(list, (l) => {
    if (sort.field === "name") return l.name.en;
    if (sort.field === "stage") return PIPELINE_STAGES.indexOf(l.stage);
    return (l[sort.field] as string | null) ?? "";
  }, sort.dir);
  return delay(paginate(list.map((l) => toLeadItem(ix, l)), q.page, q.pageSize));
}

export function getLeadById(id: ID): Promise<LeadItem | null> {
  const db = getDb();
  const lead = db.leads.find((l) => l.id === id);
  return delay(lead ? toLeadItem(indexes(db), lead) : null);
}

export function createLead(input: LeadInput): Promise<Lead> {
  const lead = mutate((db) => {
    const now = new Date().toISOString();
    // Settings → CRM: auto-assign unowned leads and give them a default follow-up
    const crm = resolveSettings(db.settings).crm;
    let assignedTo = input.assignedTo;
    if (!assignedTo && crm.autoAssign === "round_robin") {
      const team = db.staff.filter((s) => s.branchId === input.branchId && (s.role === "receptionist" || s.role === "coordinator") && s.active !== false);
      const load = (id: string) => db.leads.filter((l) => l.assignedTo === id && l.status === "open").length;
      assignedTo = team.sort((a, b) => load(a.id) - load(b.id) || a.id.localeCompare(b.id))[0]?.id ?? null;
    }
    const followUpAt = input.followUpAt ?? (crm.followUpHours && !["booked", "converted"].includes(input.stage) ? new Date(Date.now() + crm.followUpHours * 3_600_000).toISOString() : null);
    const lead: Lead = {
      id: newId("ld"),
      ...input,
      assignedTo,
      followUpAt,
      status: "open",
      patientId: null,
      createdAt: now,
      lastContactAt: null,
      convertedAt: input.stage === "converted" ? now : null,
      stageChangedAt: now,
    };
    db.leads.push(lead);
    db.activities.unshift({ id: newId("ac"), type: "lead_created", at: now, leadId: lead.id, patientId: null, actorId: "st_omar", meta: { source: lead.source, serviceId: lead.serviceId } });
    fireEvent(db, "lead_created", { leadId: lead.id, patientId: null, appointmentId: null });
    return lead;
  });
  return delay(lead);
}

export function updateLead(id: ID, patch: Partial<LeadInput & Pick<Lead, "status" | "lostReason">>): Promise<Lead> {
  const lead = mutate((db) => {
    const lead = db.leads.find((l) => l.id === id);
    if (!lead) throw new Error("Lead not found");
    if (patch.assignedTo !== undefined && patch.assignedTo !== lead.assignedTo && patch.assignedTo) {
      db.activities.unshift({ id: newId("ac"), type: "assigned", at: new Date().toISOString(), leadId: lead.id, patientId: lead.patientId, actorId: "st_omar", meta: { staffId: patch.assignedTo } });
    }
    Object.assign(lead, patch);
    return { ...lead };
  });
  return delay(lead);
}

export function updateLeadStage(id: ID, stage: PipelineStage | "lost", lostReason?: LostReason): Promise<Lead> {
  const lead = mutate((db) => {
    const lead = db.leads.find((l) => l.id === id);
    if (!lead) throw new Error("Lead not found");
    const now = new Date().toISOString();
    if (stage === "lost") {
      lead.status = "lost";
      lead.lostReason = lostReason ?? lead.lostReason ?? "not_interested";
    } else {
      lead.status = "open";
      lead.stage = stage;
      lead.lostReason = undefined;
      if (stage === "converted" && !lead.convertedAt) lead.convertedAt = now;
      if (stage !== "converted") lead.convertedAt = null;
      if (stage === "converted") ensurePatient(db, lead, now);
    }
    lead.stageChangedAt = now;
    lead.lastContactAt = now;
    db.activities.unshift({ id: newId("ac"), type: "stage_changed", at: now, leadId: lead.id, patientId: lead.patientId, actorId: "st_omar", meta: { stage } });
    return { ...lead };
  });
  return delay(lead, 160);
}

export function deleteLeads(ids: ID[]): Promise<{ deleted: number }> {
  const deleted = mutate((db) => {
    const before = db.leads.length;
    db.leads = db.leads.filter((l) => !ids.includes(l.id));
    // Clean up records that only belonged to the deleted leads
    const orphan = (x: { leadId: ID | null; patientId: ID | null }) => !!x.leadId && ids.includes(x.leadId) && !x.patientId;
    const removedConvs = new Set(db.conversations.filter(orphan).map((c) => c.id));
    db.conversations = db.conversations.filter((c) => !removedConvs.has(c.id));
    db.messages = db.messages.filter((m) => !removedConvs.has(m.conversationId));
    db.tasks = db.tasks.filter((t) => !orphan(t));
    db.notes = db.notes.filter((n) => !orphan(n));
    db.activities = db.activities.filter((a) => !orphan(a));
    return before - db.leads.length;
  });
  return delay({ deleted });
}

export function bulkAssignLeads(ids: ID[], staffId: ID | null): Promise<{ updated: number }> {
  const updated = mutate((db) => {
    let n = 0;
    for (const l of db.leads) if (ids.includes(l.id)) { l.assignedTo = staffId; n++; }
    return n;
  });
  return delay({ updated });
}

export function bulkUpdateLeadStage(ids: ID[], stage: PipelineStage | "lost"): Promise<{ updated: number }> {
  const updated = mutate((db) => {
    const now = new Date().toISOString();
    let n = 0;
    for (const l of db.leads) {
      if (!ids.includes(l.id)) continue;
      if (stage === "lost") {
        l.status = "lost";
        l.lostReason = l.lostReason ?? "not_interested";
      } else {
        l.status = "open";
        l.stage = stage;
        l.lostReason = undefined;
        l.convertedAt = stage === "converted" ? l.convertedAt ?? now : null;
        if (stage === "converted") ensurePatient(db, l, now);
      }
      l.stageChangedAt = now;
      db.activities.unshift({ id: newId("ac"), type: "stage_changed", at: now, leadId: l.id, patientId: l.patientId, actorId: "st_omar", meta: { stage } });
      n++;
    }
    return n;
  });
  return delay({ updated });
}

export interface LeadDetail {
  lead: LeadItem;
  conversations: (ConversationSummary & { messages: Message[] })[];
  notes: Note[];
  tasks: TaskItem[];
  activities: ActivityItem[];
}

/** Emulates GET /api/leads/:id/detail/ — everything the lead drawer needs in one call */
export function getLeadDetail(id: ID): Promise<LeadDetail | null> {
  const db = getDb();
  const ix = indexes(db);
  const lead = db.leads.find((l) => l.id === id);
  if (!lead) return delay(null);
  const related = (x: { leadId: ID | null; patientId: ID | null }) => x.leadId === id || (!!lead.patientId && x.patientId === lead.patientId);
  const conversations = db.conversations
    .filter(related)
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt))
    .map((c) => ({
      ...toConversationSummary(db, ix, c),
      messages: db.messages.filter((m) => m.conversationId === c.id).sort((a, b) => a.sentAt.localeCompare(b.sentAt)),
    }));
  return delay({
    lead: toLeadItem(ix, lead),
    conversations,
    notes: db.notes.filter(related).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    tasks: db.tasks.filter(related).sort((a, b) => (a.status === b.status ? a.dueAt.localeCompare(b.dueAt) : a.status === "open" ? -1 : 1)).map((t) => toTaskItem(ix, t)),
    activities: db.activities.filter(related).slice(0, 60).map((a) => toActivityItem(ix, a)),
  });
}
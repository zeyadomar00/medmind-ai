import type { ClinicSettings, ID } from "@/types";
import type { AnalyticsDataset } from "@/types/api";
import { delay, getDb, mutate } from "../db";
import { indexes, branchOfSubject } from "../derive";
import { getCampaigns } from "./campaigns";

/** Emulates GET /api/analytics/dataset/?branchId= */
export async function getAnalyticsDataset(branchId: ID | "all"): Promise<AnalyticsDataset> {
  const db = getDb();
  const ix = indexes(db);
  const inBranch = (b: string | null | undefined) => branchId === "all" || b === branchId;
  const conversations = db.conversations.filter((c) => inBranch(branchOfSubject(ix, c.patientId, c.leadId)));
  const convIds = new Set(conversations.map((c) => c.id));
  const patients = db.patients.filter((p) => inBranch(p.branchId));
  const campaigns = await getCampaigns();
  return delay(
    {
      generatedAt: new Date().toISOString(),
      branchId,
      branches: db.branches,
      staff: db.staff,
      services: db.services,
      leads: db.leads.filter((l) => inBranch(l.branchId)),
      patients,
      appointments: db.appointments.filter((a) => inBranch(a.branchId)),
      conversations,
      messages: db.messages
        .filter((m) => convIds.has(m.conversationId))
        .map(({ conversationId, direction, kind, author, staffId, sentAt, aiAssisted }) => ({ conversationId, direction, kind, author, staffId, sentAt, aiAssisted })),
      tasks: db.tasks.filter((t) => inBranch(branchOfSubject(ix, t.patientId, t.leadId) ?? ix.staff.get(t.assignedTo)?.branchId)),
      campaigns,
      settings: db.settings,
    },
    350,
  );
}

export function getClinicSettings(): Promise<ClinicSettings> {
  const db = getDb();
  return delay({ receptionist: null, ...db.settings }, 150);
}

export function updateClinicSettings(patch: Partial<ClinicSettings>): Promise<ClinicSettings> {
  const s = mutate((db) => {
    const receptionist = patch.receptionist ? { ...patch.receptionist, updatedAt: new Date().toISOString() } : db.settings.receptionist ?? null;
    db.settings = { ...db.settings, ...patch, receptionist };
    return db.settings;
  });
  return delay(s, 200);
}

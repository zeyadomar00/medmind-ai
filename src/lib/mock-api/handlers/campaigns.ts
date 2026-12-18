import type { Campaign, Database, ID, Paginated } from "@/types";
import type { AudiencePreview, CampaignInput, CampaignItem, CampaignRecipient, RecipientStatus } from "@/types/api";
import { CURRENT_USER_ID } from "@/mock-data/seeds";
import { delay, getDb, mutate, newId } from "../db";
import { bookedAfter, campaignResults, creditsBookings, effectiveSentAt, effectiveStatus, recipientStatus, resolveAudience } from "../campaign-core";
import { paginate } from "./util";

function toItem(db: Database, c: Campaign, now = Date.now()): CampaignItem {
  const { recipientIds, ...rest } = c;
  const status = effectiveStatus(c, now);
  return {
    ...rest,
    status,
    sentAt: effectiveSentAt(c, now),
    audienceSize: recipientIds.length || resolveAudience(db, c, now).ids.length,
    results: campaignResults(db, c, now),
  };
}

export function getCampaigns(): Promise<CampaignItem[]> {
  const db = getDb();
  return delay([...db.campaigns].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((c) => toItem(db, c)), 200);
}

export function getCampaign(id: ID): Promise<CampaignItem | null> {
  const db = getDb();
  const c = db.campaigns.find((x) => x.id === id);
  return delay(c ? toItem(db, c) : null, 150);
}

export function previewAudience(input: Pick<Campaign, "audience" | "channel"> & { extraPatientIds?: ID[] }): Promise<AudiencePreview> {
  const db = getDb();
  const r = resolveAudience(db, { ...input, extraPatientIds: input.extraPatientIds ?? [] });
  const byId = new Map(db.patients.map((p) => [p.id, p]));
  return delay({ count: r.ids.length, excluded: r.excluded, sample: r.ids.slice(0, 6).map((id) => ({ id, name: byId.get(id)!.name })) }, 200);
}

export function createCampaign(input: CampaignInput): Promise<Campaign> {
  const c = mutate((db) => {
    const c: Campaign = {
      id: newId("cp"),
      ...input,
      status: input.status === "scheduled" && input.scheduledAt ? "scheduled" : "draft",
      extraPatientIds: [],
      sentAt: null,
      recipientIds: [],
      createdAt: new Date().toISOString(),
      createdBy: CURRENT_USER_ID,
    };
    db.campaigns.push(c);
    return c;
  });
  return delay(c);
}

export function updateCampaign(id: ID, patch: Partial<CampaignInput>): Promise<Campaign> {
  try {
    const c = mutate((db) => {
      const c = db.campaigns.find((x) => x.id === id);
      if (!c) throw new Error("Campaign not found");
      if (effectiveStatus(c) === "completed") throw new Error("already_sent");
      Object.assign(c, patch);
      if (patch.name !== undefined) c.nameAr = undefined;
      if (patch.status === "draft") c.scheduledAt = patch.scheduledAt ?? null;
      if (c.status === "scheduled" && !c.scheduledAt) c.status = "draft";
      return { ...c };
    });
    return delay(c);
  } catch (e) {
    return Promise.reject(e);
  }
}

export function deleteCampaign(id: ID): Promise<{ deleted: number }> {
  const n = mutate((db) => {
    const before = db.campaigns.length;
    db.campaigns = db.campaigns.filter((c) => c.id !== id);
    return before - db.campaigns.length;
  });
  return delay({ deleted: n });
}

/** "Send now" — simulated: snapshots the audience and marks the campaign sent */
export function sendCampaign(id: ID): Promise<Campaign> {
  try {
    const c = mutate((db) => {
      const c = db.campaigns.find((x) => x.id === id);
      if (!c) throw new Error("Campaign not found");
      if (effectiveStatus(c) === "completed") throw new Error("already_sent");
      const now = new Date().toISOString();
      c.recipientIds = resolveAudience(db, c).ids;
      if (!c.recipientIds.length) throw new Error("empty_audience");
      c.status = "completed";
      c.sentAt = now;
      c.scheduledAt = c.scheduledAt && c.scheduledAt < now ? c.scheduledAt : now;
      return { ...c };
    });
    return delay(c, 700);
  } catch (e) {
    return Promise.reject(e);
  }
}

export function getCampaignRecipients(id: ID, q: { status?: RecipientStatus; page?: number; pageSize?: number }): Promise<Paginated<CampaignRecipient>> {
  const db = getDb();
  const c = db.campaigns.find((x) => x.id === id);
  const sentAt = c ? effectiveSentAt(c) : null;
  if (!c || !sentAt) return delay(paginate([], 1, 20));
  const ids = c.recipientIds.length ? c.recipientIds : resolveAudience(db, c).ids;
  const booked = creditsBookings(c) ? bookedAfter(db, new Set(ids), sentAt, c.audience.specialties) : new Map<ID, string>();
  const byId = new Map(db.patients.map((p) => [p.id, p]));
  const rows: CampaignRecipient[] = ids
    .filter((pid) => byId.has(pid))
    .map((pid) => {
      const p = byId.get(pid)!;
      return { patientId: pid, name: p.name, phone: p.phone, status: recipientStatus(c, pid, booked.has(pid)), bookedAt: booked.get(pid) ?? null };
    })
    .filter((r) => !q.status || r.status === q.status);
  const order: Record<RecipientStatus, number> = { booked: 0, replied: 1, read: 2, delivered: 3, failed: 4 };
  rows.sort((a, b) => order[a.status] - order[b.status] || a.name.en.localeCompare(b.name.en));
  return delay(paginate(rows, q.page, q.pageSize ?? 20), 180);
}

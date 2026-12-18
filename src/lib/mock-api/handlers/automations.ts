import type { Automation, AutomationRun, Database, ID, Paginated } from "@/types";
import type { AutomationInput, AutomationItem, AutomationRunItem, AutomationRunResult } from "@/types/api";
import { CURRENT_USER_ID } from "@/mock-data/seeds";
import { delay, getDb, mutate, newId } from "../db";
import { indexes, subjectFor } from "../derive";
import { candidates, execute } from "../automation-engine";
import { paginate } from "./util";

const DAY = 86_400_000;

function toItem(db: Database, a: Automation, now = Date.now()): AutomationItem {
  const runs = db.automationRuns.filter((r) => r.automationId === a.id);
  const recent = runs.filter((r) => now - new Date(r.at).getTime() < 30 * DAY);
  return {
    ...a,
    stats: {
      runs30d: recent.length,
      success30d: recent.filter((r) => r.status === "success").length,
      lastRunAt: runs.reduce<string | null>((m, r) => (!m || r.at > m ? r.at : m), null),
    },
  };
}

function toRunItem(db: Database, ix: ReturnType<typeof indexes>, r: AutomationRun): AutomationRunItem {
  const a = db.automations.find((x) => x.id === r.automationId);
  return { ...r, subject: subjectFor(ix, r.patientId, r.leadId), automationName: a?.name ?? "—" };
}

export function getAutomations(): Promise<AutomationItem[]> {
  const db = getDb();
  return delay(db.automations.map((a) => toItem(db, a)), 160);
}

export function getAutomation(id: ID): Promise<AutomationItem | null> {
  const db = getDb();
  const a = db.automations.find((x) => x.id === id);
  return delay(a ? toItem(db, a) : null, 120);
}

export function createAutomation(input: AutomationInput): Promise<Automation> {
  const a = mutate((db) => {
    const now = new Date().toISOString();
    const a: Automation = { id: newId("au"), ...input, createdAt: now, updatedAt: now, createdBy: CURRENT_USER_ID };
    db.automations.push(a);
    return a;
  });
  return delay(a);
}

export function updateAutomation(id: ID, patch: Partial<AutomationInput>): Promise<Automation> {
  const a = mutate((db) => {
    const a = db.automations.find((x) => x.id === id);
    if (!a) throw new Error("Automation not found");
    Object.assign(a, patch, { updatedAt: new Date().toISOString() });
    if (patch.name !== undefined) a.nameAr = undefined; // edited name replaces the built-in translation
    return { ...a };
  });
  return delay(a, 180);
}

export function deleteAutomation(id: ID): Promise<{ deleted: number }> {
  const n = mutate((db) => {
    const before = db.automations.length;
    db.automations = db.automations.filter((a) => a.id !== id);
    db.automationRuns = db.automationRuns.filter((r) => r.automationId !== id);
    return before - db.automations.length;
  });
  return delay({ deleted: n });
}

/** Dry run: how many records would this automation act on right now? */
export function previewAutomation(input: Pick<AutomationInput, "trigger" | "conditions">, id?: ID): Promise<{ matched: number }> {
  const db = getDb();
  const probe: Automation = { id: id ?? "__preview__", name: "", enabled: true, actions: [], createdAt: "", updatedAt: "", createdBy: "", ...input };
  return delay({ matched: candidates(db, probe).length }, 250);
}

/** "Run now": process every matching record that hasn't been handled yet */
export function runAutomation(id: ID): Promise<AutomationRunResult> {
  const result = mutate((db) => {
    const a = db.automations.find((x) => x.id === id);
    if (!a) throw new Error("Automation not found");
    const subjects = candidates(db, a).slice(0, 50); // safety cap per run
    const runs = subjects.map((s) => execute(db, a, s, "manual"));
    const ix = indexes(db);
    return { matched: subjects.length, executed: runs.length, runs: runs.map((r) => toRunItem(db, ix, r)) };
  });
  return delay(result, 600);
}

export function getAutomationRuns(q: { automationId?: ID; status?: AutomationRun["status"]; page?: number; pageSize?: number }): Promise<Paginated<AutomationRunItem>> {
  const db = getDb();
  const ix = indexes(db);
  const list = db.automationRuns.filter((r) => (!q.automationId || r.automationId === q.automationId) && (!q.status || r.status === q.status)).sort((a, b) => b.at.localeCompare(a.at));
  return delay(paginate(list, q.page, q.pageSize ?? 20)).then((p) => ({ ...p, results: p.results.map((r) => toRunItem(db, ix, r)) }));
}

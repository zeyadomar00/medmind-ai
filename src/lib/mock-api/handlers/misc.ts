import type { Branch, ID, Note, Paginated, Service, Staff, Task } from "@/types";
import type { NotificationItem, SearchResult, TaskCounts, TaskInput, TaskItem, TaskPatch, TaskQuery, TaskView } from "@/types/api";
import { CURRENT_USER_ID } from "@/mock-data/seeds";
import { delay, getDb, mutate, newId, resetDb } from "../db";
import { branchOfSubject, indexes, subjectFor, toConversationSummary, toTaskItem } from "../derive";
import { matches, paginate } from "./util";

/* ---------------- reference data ---------------- */
export interface ReferenceData {
  branches: Branch[];
  staff: Staff[];
  services: Service[];
  currentUserId: ID;
}
export function getReferenceData(): Promise<ReferenceData> {
  const db = getDb();
  return delay({ branches: db.branches, staff: db.staff, services: db.services, currentUserId: CURRENT_USER_ID }, 120);
}

/* ---------------- tasks ---------------- */
export function getTasks(q: { patientId?: ID; leadId?: ID; status?: "open" | "done" } = {}): Promise<TaskItem[]> {
  const db = getDb();
  const ix = indexes(db);
  const list = db.tasks
    .filter((t) => (!q.patientId || t.patientId === q.patientId) && (!q.leadId || t.leadId === q.leadId) && (!q.status || t.status === q.status))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .map((t) => toTaskItem(ix, t));
  return delay(list);
}

export function createTask(input: TaskInput): Promise<Task> {
  const task = mutate((db) => {
    const now = new Date().toISOString();
    const task: Task = { id: newId("tk"), ...input, status: "open", createdAt: now, completedAt: null };
    db.tasks.push(task);
    db.activities.unshift({ id: newId("ac"), type: "task_created", at: now, patientId: input.patientId, leadId: input.leadId, actorId: CURRENT_USER_ID, meta: { taskId: task.id, title: task.title } });
    return task;
  });
  return delay(task);
}

export function setTaskStatus(id: ID, status: "open" | "done"): Promise<Task> {
  const task = mutate((db) => {
    const t = db.tasks.find((x) => x.id === id);
    if (!t) throw new Error("Task not found");
    t.status = status;
    t.completedAt = status === "done" ? new Date().toISOString() : null;
    if (status === "done") db.activities.unshift({ id: newId("ac"), type: "task_completed", at: t.completedAt!, patientId: t.patientId, leadId: t.leadId, actorId: CURRENT_USER_ID, meta: { taskId: t.id, title: t.title } });
    return { ...t };
  });
  return delay(task, 150);
}

/* ---------------- tasks module ---------------- */
const TASK_VIEWS: TaskView[] = ["all", "mine", "today", "upcoming", "overdue", "completed"];

function taskInView(t: Task, view: TaskView, now: number): boolean {
  const due = new Date(t.dueAt).getTime();
  const sod = new Date(now);
  sod.setHours(0, 0, 0, 0);
  const eod = sod.getTime() + 86_400_000;
  if (view === "completed") return t.status === "done";
  if (t.status !== "open") return false;
  switch (view) {
    case "mine": return t.assignedTo === CURRENT_USER_ID;
    case "today": return due >= sod.getTime() && due < eod;
    case "upcoming": return due >= eod;
    case "overdue": return due < now;
    default: return true;
  }
}

function scopedTasks(branchId: TaskQuery["branchId"]) {
  const db = getDb();
  const ix = indexes(db);
  return { db, ix, tasks: db.tasks.filter((t) => !branchId || branchId === "all" || branchOfSubject(ix, t.patientId, t.leadId) === branchId || (!t.patientId && !t.leadId && ix.staff.get(t.assignedTo)?.branchId === branchId)) };
}

export function getTaskList(q: TaskQuery): Promise<Paginated<TaskItem>> {
  const { ix, tasks } = scopedTasks(q.branchId);
  const now = Date.now();
  let list = tasks.filter((t) => {
    if (!taskInView(t, q.view, now)) return false;
    if (q.assignedTo && t.assignedTo !== q.assignedTo) return false;
    if (q.categories?.length && !q.categories.includes(t.category)) return false;
    if (q.priorities?.length && !q.priorities.includes(t.priority)) return false;
    if (q.search) {
      const s = subjectFor(ix, t.patientId, t.leadId);
      if (!matches(q.search, t.title, t.titleAr, s?.name.en, s?.name.ar)) return false;
    }
    return true;
  });
  list =
    q.view === "completed"
      ? list.sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
      : list.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return delay(paginate(list.map((t) => toTaskItem(ix, t, now)), q.page, q.pageSize ?? 25));
}

export function getTaskCounts(q: Pick<TaskQuery, "branchId">): Promise<TaskCounts> {
  const { tasks } = scopedTasks(q.branchId);
  const now = Date.now();
  return delay(Object.fromEntries(TASK_VIEWS.map((v) => [v, tasks.filter((t) => taskInView(t, v, now)).length])) as TaskCounts, 100);
}

export function updateTask(id: ID, patch: TaskPatch): Promise<Task> {
  const task = mutate((db) => {
    const t = db.tasks.find((x) => x.id === id);
    if (!t) throw new Error("Task not found");
    const wasDone = t.status === "done";
    Object.assign(t, patch);
    if (patch.title !== undefined) t.titleAr = undefined; // a hand-edited title replaces the generated translation
    if (patch.status === "done" && !wasDone) {
      t.completedAt = new Date().toISOString();
      db.activities.unshift({ id: newId("ac"), type: "task_completed", at: t.completedAt, patientId: t.patientId, leadId: t.leadId, actorId: CURRENT_USER_ID, meta: { taskId: t.id, title: t.title } });
    }
    if (patch.status === "open") t.completedAt = null;
    return { ...t };
  });
  return delay(task, 200);
}

export function bulkUpdateTasks(ids: ID[], patch: Pick<TaskPatch, "status" | "assignedTo">): Promise<{ updated: number }> {
  const n = mutate((db) => {
    const now = new Date().toISOString();
    let n = 0;
    for (const t of db.tasks) {
      if (!ids.includes(t.id)) continue;
      if (patch.assignedTo) t.assignedTo = patch.assignedTo;
      if (patch.status === "done" && t.status !== "done") {
        t.status = "done";
        t.completedAt = now;
        db.activities.unshift({ id: newId("ac"), type: "task_completed", at: now, patientId: t.patientId, leadId: t.leadId, actorId: CURRENT_USER_ID, meta: { taskId: t.id, title: t.title } });
      } else if (patch.status === "open") {
        t.status = "open";
        t.completedAt = null;
      }
      n++;
    }
    return n;
  });
  return delay({ updated: n });
}

/* ---------------- notes ---------------- */
export function getNotes(q: { patientId?: ID; leadId?: ID }): Promise<Note[]> {
  const db = getDb();
  return delay(
    db.notes
      .filter((n) => (q.patientId && n.patientId === q.patientId) || (q.leadId && n.leadId === q.leadId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
}

export function addNote(input: { patientId: ID | null; leadId: ID | null; body: string }): Promise<Note> {
  const note = mutate((db) => {
    const now = new Date().toISOString();
    const note: Note = { id: newId("nt"), ...input, authorId: CURRENT_USER_ID, createdAt: now };
    db.notes.push(note);
    db.activities.unshift({ id: newId("ac"), type: "note_added", at: now, patientId: input.patientId, leadId: input.leadId, actorId: CURRENT_USER_ID, meta: { noteId: note.id } });
    return note;
  });
  return delay(note);
}

/* ---------------- global search ---------------- */
export function globalSearch(query: string): Promise<SearchResult> {
  const db = getDb();
  const ix = indexes(db);
  if (!query.trim()) return delay({ patients: [], leads: [], conversations: [] }, 60);
  const patients = db.patients
    .filter((p) => matches(query, p.name.en, p.name.ar, p.phone, p.code, p.email))
    .slice(0, 6)
    .map((p) => ({ id: p.id, name: p.name, phone: p.phone, code: p.code }));
  const leads = db.leads
    .filter((l) => !l.patientId && matches(query, l.name.en, l.name.ar, l.phone, l.email))
    .slice(0, 6)
    .map((l) => ({ id: l.id, name: l.name, phone: l.phone, stage: l.stage }));
  const conversations = db.conversations
    .map((c) => toConversationSummary(db, ix, c))
    .filter((c) => matches(query, c.contact.name.en, c.contact.name.ar, c.lastMessage?.body))
    .slice(0, 5)
    .map((c) => ({ id: c.id, name: c.contact.name, channel: c.channel, preview: c.lastMessage?.body ?? "" }));
  return delay({ patients, leads, conversations }, 120);
}

/* ---------------- notifications ---------------- */
export function getNotifications(): Promise<NotificationItem[]> {
  const db = getDb();
  const ix = indexes(db);
  const now = Date.now();
  const items: NotificationItem[] = [];
  db.leads
    .filter((l) => now - new Date(l.createdAt).getTime() < 24 * 3_600_000)
    .forEach((l) => items.push({ id: `n_lead_${l.id}`, kind: "new_lead", at: l.createdAt, name: l.name, params: { source: l.source }, href: `/leads?lead=${l.id}` }));
  db.conversations
    .filter((c) => c.state === "ai_pending")
    .forEach((c) => items.push({ id: `n_ai_${c.id}`, kind: "ai_draft", at: c.lastMessageAt, name: subjectFor(ix, c.patientId, c.leadId)?.name, params: {}, href: `/inbox?c=${c.id}` }));
  db.conversations
    .filter((c) => !c.assignedTo && c.state === "waiting_staff")
    .forEach((c) => items.push({ id: `n_conv_${c.id}`, kind: "unassigned_conversation", at: c.lastMessageAt, name: subjectFor(ix, c.patientId, c.leadId)?.name, params: { channel: c.channel }, href: `/inbox?c=${c.id}` }));
  // Tasks & appointments open where they live until their own modules ship (Phase 2)
  db.tasks
    .filter((t) => t.status === "open" && new Date(t.dueAt).getTime() < now && now - new Date(t.dueAt).getTime() < 3 * 86_400_000)
    .forEach((t) =>
      items.push({
        id: `n_task_${t.id}`,
        kind: "overdue_task",
        at: t.dueAt,
        name: subjectFor(ix, t.patientId, t.leadId)?.name,
        params: { title: t.title },
        href: `/tasks?view=overdue&task=${t.id}`,
      }),
    );
  db.appointments
    .filter((a) => { const d = new Date(a.startAt).getTime() - now; return d > 0 && d < 90 * 60_000 && a.status !== "cancelled"; })
    .forEach((a) => items.push({ id: `n_appt_${a.id}`, kind: "appointment_soon", at: a.startAt, name: ix.patients.get(a.patientId)?.name, params: { startAt: a.startAt }, href: `/patients/${a.patientId}?tab=appointments` }));
  items.sort((a, b) => b.at.localeCompare(a.at));
  return delay(items.slice(0, 20), 150);
}

/* ---------------- sidebar counters ---------------- */
export function getNavCounts(branchId: ID | "all"): Promise<{ inbox: number; leads: number }> {
  const db = getDb();
  const ix = indexes(db);
  const ok = (b: string | null | undefined) => branchId === "all" || b === branchId;
  const inbox = db.conversations.filter((c) => c.state !== "resolved" && c.unread > 0 && ok(c.patientId ? ix.patients.get(c.patientId)?.branchId : c.leadId ? ix.leads.get(c.leadId)?.branchId : null)).length;
  const leads = db.leads.filter((l) => l.status === "open" && l.stage === "new" && ok(l.branchId)).length;
  return delay({ inbox, leads }, 100);
}

/* ---------------- demo admin ---------------- */
export function resetDemoData(): Promise<{ ok: true }> {
  resetDb();
  return delay({ ok: true as const }, 500);
}

import type { Conversation, ID, Message } from "@/types";
import type { ConversationQuery, ConversationSummary, InboxCounts, InboxView } from "@/types/api";
import { CURRENT_USER_ID } from "@/mock-data/seeds";
import { delay, getDb, mutate, newId } from "../db";
import { branchOfSubject, indexes, toConversationSummary } from "../derive";
import { matches } from "./util";

function inView(c: Conversation, view: InboxView | undefined) {
  switch (view) {
    case "unassigned": return !c.assignedTo && c.state !== "resolved";
    case "mine": return c.assignedTo === CURRENT_USER_ID && c.state !== "resolved";
    case "ai_pending": case "waiting_patient": case "waiting_staff": case "resolved": return c.state === view;
    case "all": return c.state !== "resolved";
    default: return true;
  }
}

const VIEWS: InboxView[] = ["all", "unassigned", "mine", "ai_pending", "waiting_staff", "waiting_patient", "resolved"];

export function getInboxCounts(q: Pick<ConversationQuery, "branchId" | "channel"> = {}): Promise<InboxCounts> {
  const db = getDb();
  const ix = indexes(db);
  const scoped = db.conversations.filter(
    (c) => (!q.branchId || q.branchId === "all" || branchOfSubject(ix, c.patientId, c.leadId) === q.branchId) && (!q.channel || c.channel === q.channel),
  );
  const counts = Object.fromEntries(VIEWS.map((v) => [v, scoped.filter((c) => inView(c, v)).length])) as InboxCounts;
  return delay(counts, 120);
}

export function getConversations(q: ConversationQuery = {}): Promise<ConversationSummary[]> {
  const db = getDb();
  const ix = indexes(db);
  const list = db.conversations
    .filter((c) => {
      if (q.branchId && q.branchId !== "all" && branchOfSubject(ix, c.patientId, c.leadId) !== q.branchId) return false;
      if (q.channel && c.channel !== q.channel) return false;
      return inView(c, q.view);
    })
    .map((c) => toConversationSummary(db, ix, c))
    .filter((c) => !q.search || matches(q.search, c.contact.name.en, c.contact.name.ar, c.lastMessage?.body))
    .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
  return delay(list, 200);
}

export function getConversationById(id: ID): Promise<{ conversation: ConversationSummary; messages: Message[] } | null> {
  const db = getDb();
  const c = db.conversations.find((x) => x.id === id);
  if (!c) return delay(null);
  const messages = db.messages.filter((m) => m.conversationId === id).sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  return delay({ conversation: toConversationSummary(db, indexes(db), c), messages }, 180);
}

export function sendMessage(conversationId: ID, input: { body: string; kind: "message" | "note"; aiAssisted?: boolean }): Promise<Message> {
  const msg = mutate((db) => {
    const c = db.conversations.find((x) => x.id === conversationId);
    if (!c) throw new Error("Conversation not found");
    const now = new Date().toISOString();
    const message: Message = {
      id: newId("msg"),
      conversationId,
      direction: "out",
      kind: input.kind,
      author: "staff",
      staffId: CURRENT_USER_ID,
      body: input.body,
      sentAt: now,
      status: input.kind === "message" ? "sent" : undefined,
      aiAssisted: input.kind === "message" && input.aiAssisted ? true : undefined,
    };
    db.messages.push(message);
    if (input.kind === "message") {
      c.lastMessageAt = now;
      c.unread = 0;
      c.aiDraft = null;
      if (c.state !== "resolved") c.state = "waiting_patient";
      if (!c.assignedTo) c.assignedTo = CURRENT_USER_ID;
    }
    return message;
  });
  return delay(msg, 260);
}

export function markConversationRead(id: ID) {
  mutate((db) => {
    const c = db.conversations.find((x) => x.id === id);
    if (c) c.unread = 0;
  });
  return delay({ ok: true }, 60);
}

export function assignConversation(id: ID, staffId: ID | null): Promise<Conversation> {
  const c = mutate((db) => {
    const c = db.conversations.find((x) => x.id === id);
    if (!c) throw new Error("Conversation not found");
    c.assignedTo = staffId;
    if (c.state === "ai_pending" && staffId) c.state = "waiting_staff";
    return { ...c };
  });
  return delay(c);
}

export function resolveConversation(id: ID, resolved = true): Promise<Conversation> {
  const c = mutate((db) => {
    const c = db.conversations.find((x) => x.id === id);
    if (!c) throw new Error("Conversation not found");
    c.state = resolved ? "resolved" : "waiting_staff";
    c.unread = 0;
    return { ...c };
  });
  return delay(c);
}

export function setConversationPriority(id: ID, priority: Conversation["priority"]): Promise<Conversation> {
  const c = mutate((db) => {
    const c = db.conversations.find((x) => x.id === id);
    if (!c) throw new Error("Conversation not found");
    c.priority = priority;
    return { ...c };
  });
  return delay(c);
}

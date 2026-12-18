"use client";

/**
 * Record panels shared by the lead drawer and the patient profile:
 * activity timeline, conversations, notes, tasks and tag editing.
 */
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowUpRight,
  CalendarCheck,
  CalendarPlus,
  CalendarX,
  Check,
  CheckCircle2,
  Circle,
  GitBranch,
  MessageSquare,
  Paperclip,
  Plus,
  Star,
  StickyNote,
  UserPlus,
  UserRound,
  X,
  type LucideIcon,
} from "lucide-react";
import type { ActivityType, ID, Message, Note } from "@/types";
import type { ActivityItem, ConversationSummary, TaskItem } from "@/types/api";
import { useI18n } from "@/i18n";
import { useReference, useSetTaskStatus } from "@/hooks/queries";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Avatar, Input, Textarea } from "@/components/ui/primitives";
import { ChannelIcon, PriorityIcon } from "@/components/shared/domain";
import { EmptyState } from "@/components/shared/states";
import { useAddNote } from "@/features/leads/api";

export type ConversationWithMessages = ConversationSummary & { messages: Message[] };

export function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-[11.5px] font-semibold text-subtle-foreground">{label}</div>
      <div className="min-w-0 truncate text-[13px]">{children}</div>
    </div>
  );
}
export const Muted = ({ children }: { children: React.ReactNode }) => <span className="text-subtle-foreground">{children}</span>;
export const Count = ({ n }: { n: number }) => (n > 0 ? <span className="rounded bg-foreground/10 px-1 text-[10.5px] tabular">{n}</span> : null);

/* ---------------- Tags ---------------- */
export function TagEditor({ tags, onChange, label }: { tags: string[]; onChange: (tags: string[]) => void; label?: string | null }) {
  const { t } = useI18n();
  const [adding, setAdding] = React.useState(false);
  const [value, setValue] = React.useState("");
  const commit = () => {
    const v = value.trim();
    if (v && !tags.includes(v)) onChange([...tags, v]);
    setValue("");
    setAdding(false);
  };
  return (
    <div>
      {label !== null && <div className="mb-1.5 text-[11.5px] font-semibold text-subtle-foreground">{label ?? t("leads.drawer.tags")}</div>}
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map((tag) => (
          <span key={tag} className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-muted ps-2 pe-1 text-[12px] font-medium">
            {tag}
            <button onClick={() => onChange(tags.filter((x) => x !== tag))} className="grid size-4 place-items-center rounded text-subtle-foreground hover:bg-accent hover:text-foreground" aria-label={`Remove ${tag}`}>
              <X className="size-3" />
            </button>
          </span>
        ))}
        {adding ? (
          <Input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") setAdding(false);
            }}
            onBlur={commit}
            placeholder={t("leads.drawer.tagPlaceholder")}
            className="h-6 w-52 text-[12px]"
          />
        ) : (
          <button onClick={() => setAdding(true)} className="inline-flex h-6 items-center gap-1 rounded-md border border-dashed border-border-strong px-2 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground">
            <Plus className="size-3" /> {t("leads.drawer.addTag")}
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------- Activity timeline ---------------- */
const ICONS: Record<ActivityType, LucideIcon> = {
  lead_created: UserPlus,
  stage_changed: GitBranch,
  conversation_started: MessageSquare,
  message_received: MessageSquare,
  appointment_booked: CalendarPlus,
  appointment_completed: CalendarCheck,
  appointment_cancelled: CalendarX,
  task_created: Circle,
  task_completed: CheckCircle2,
  feedback_received: Star,
  note_added: StickyNote,
  patient_created: UserRound,
  assigned: UserRound,
};

export function Timeline({ items, tasks = [], limit }: { items: ActivityItem[]; tasks?: TaskItem[]; limit?: number }) {
  const { t, l, fmt, locale } = useI18n();
  const taskById = new Map(tasks.map((x) => [x.id, x]));
  const { serviceById, staffById } = useReference();
  if (!items.length) return <EmptyState compact title={t("leads.drawer.noActivity")} />;
  return (
    <ol className="relative space-y-0 before:absolute before:start-[13px] before:top-2 before:bottom-2 before:w-px before:bg-border">
      {items.slice(0, limit).map((a) => {
        const Icon = ICONS[a.type];
        const p: Record<string, string> = { name: a.subject ? l(a.subject.name) : "" };
        if (a.meta.serviceId) p.service = l(serviceById.get(String(a.meta.serviceId))?.name);
        if (a.meta.stage) p.stage = t(`stages.${a.meta.stage as "new"}`);
        if (a.meta.rating) p.rating = String(a.meta.rating);
        let text = t(`activity.${a.type}`, p);
        if (a.type === "assigned" && a.meta.staffId) text = t("leads.assignedTo", { name: l(staffById.get(String(a.meta.staffId))?.name) });
        if ((a.type === "task_created" || a.type === "task_completed") && a.meta.title) {
          const task = taskById.get(String(a.meta.taskId));
          text = `${text}: ${locale === "ar" && task?.titleAr ? task.titleAr : a.meta.title}`;
        }
        return (
          <li key={a.id} className="relative flex gap-3 pb-4">
            <span className={cn("relative z-10 grid size-7 shrink-0 place-items-center rounded-full border border-border bg-card", a.type === "feedback_received" ? "text-warning" : a.type === "stage_changed" ? "text-primary" : "text-muted-foreground")}>
              <Icon className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1 pt-1">
              <p className="text-[13px] leading-snug">{text}</p>
              {a.type === "message_received" && a.meta.preview && (
                <p className="mt-1 truncate rounded-md bg-muted px-2 py-1 text-[12px] text-muted-foreground" dir="auto">
                  {String(a.meta.preview)}
                </p>
              )}
              <p className="mt-0.5 text-[11.5px] text-subtle-foreground">
                {fmt.dateTime(a.at)}
                {a.actorName && ` · ${t("activity.by", { actor: l(a.actorName) })}`}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------------- Conversations ---------------- */
export function ConversationList({ conversations, maxMessages = 6 }: { conversations: ConversationWithMessages[]; maxMessages?: number }) {
  const { t, l, fmt } = useI18n();
  const { staffById } = useReference();
  if (!conversations.length) return <EmptyState compact icon={<MessageSquare />} title={t("leads.drawer.noConversations")} />;
  return (
    <div className="space-y-4">
      {conversations.map((c) => {
        const msgs = c.messages.filter((m) => m.kind === "message");
        const shown = msgs.slice(-maxMessages);
        return (
          <div key={c.id} className="overflow-hidden rounded-lg border border-border">
            <div className="flex items-center gap-2 border-b border-border bg-muted/50 px-3 py-2">
              <ChannelIcon channel={c.channel} size={18} />
              <span className="text-[12.5px] font-semibold">{t(`channels.${c.channel}`)}</span>
              <span className="truncate text-[12px] text-muted-foreground">· {c.subject}</span>
              <Button asChild variant="link" size="xs" className="ms-auto text-[12px]">
                <Link href={`/inbox?c=${c.id}`}>
                  {t("leads.drawer.openInbox")} <ArrowUpRight className="size-3 rtl:-scale-x-100" />
                </Link>
              </Button>
            </div>
            <div className="space-y-2 bg-background/50 p-3">
              {msgs.length > shown.length && <p className="text-center text-[11.5px] text-subtle-foreground">{t("leads.drawer.earlier", { n: msgs.length - shown.length })}</p>}
              {shown.map((m) => (
                <div key={m.id} className={cn("flex", m.direction === "out" ? "justify-end" : "justify-start")}>
                  <div className={cn("max-w-[85%] rounded-xl px-3 py-2 text-[13px] leading-relaxed", m.direction === "out" ? "rounded-ee-sm bg-primary text-primary-foreground" : "rounded-es-sm border border-border bg-card")}>
                    <p dir="auto">{m.body}</p>
                    {m.attachments?.map((a) => (
                      <span key={a.id} className={cn("mt-1.5 flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px]", m.direction === "out" ? "bg-white/15" : "bg-muted")}>
                        <Paperclip className="size-3" /> {a.name} · {a.sizeKb} KB
                      </span>
                    ))}
                    <p className={cn("mt-1 text-[10.5px]", m.direction === "out" ? "text-primary-foreground/75" : "text-subtle-foreground")}>
                      {fmt.dateTime(m.sentAt)}
                      {m.direction === "out" && m.staffId && ` · ${l(staffById.get(m.staffId)?.name)}`}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Notes ---------------- */
export function NotesPanel({ notes, leadId, patientId }: { notes: Note[]; leadId: ID | null; patientId: ID | null }) {
  const { t, l, fmt } = useI18n();
  const { staffById } = useReference();
  const add = useAddNote();
  const [body, setBody] = React.useState("");
  const submit = async () => {
    if (!body.trim()) return;
    await add.mutateAsync({ leadId, patientId, body: body.trim() });
    setBody("");
    toast.success(t("leads.drawer.noteAdded"));
  };
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-warning/30 bg-warning-soft/50 p-2">
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
          }}
          placeholder={t("leads.drawer.notePlaceholder")}
          className="min-h-16 border-0 bg-transparent shadow-none focus-visible:ring-0"
        />
        <div className="flex justify-end">
          <Button size="sm" variant="primary" disabled={!body.trim() || add.isPending} onClick={submit}>
            {t("leads.drawer.addNote")}
          </Button>
        </div>
      </div>
      {notes.length === 0 ? (
        <EmptyState compact icon={<StickyNote />} title={t("leads.drawer.noNotes")} />
      ) : (
        notes.map((n) => {
          const author = staffById.get(n.authorId);
          return (
            <div key={n.id} className="rounded-lg border border-border bg-card p-3">
              <p className="text-[13px] leading-relaxed whitespace-pre-wrap" dir="auto">
                {n.body}
              </p>
              <div className="mt-2 flex items-center gap-1.5 text-[11.5px] text-subtle-foreground">
                {author && <Avatar name={author.name} hue={author.avatarHue} size={16} />}
                {author && l(author.name)} · {fmt.dateTime(n.createdAt)}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

/* ---------------- Tasks ---------------- */
export function TasksPanel({ tasks, onNew, hideNew }: { tasks: TaskItem[]; onNew?: () => void; hideNew?: boolean }) {
  const { t, l, fmt, locale } = useI18n();
  const { staffById } = useReference();
  const setStatus = useSetTaskStatus();
  return (
    <div className="space-y-2">
      {!hideNew && onNew && (
        <div className="flex justify-end">
          <Button size="sm" onClick={onNew}>
            <Plus /> {t("leads.drawer.newTask")}
          </Button>
        </div>
      )}
      {tasks.length === 0 ? (
        <EmptyState compact title={t("leads.drawer.noTasks")} />
      ) : (
        tasks.map((task) => {
          const done = task.status === "done";
          const staff = staffById.get(task.assignedTo);
          return (
            <div key={task.id} className="flex items-start gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
              <button
                onClick={() => setStatus.mutate({ id: task.id, status: done ? "open" : "done" })}
                className={cn("mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full border-2 transition-colors", done ? "border-success bg-success text-white" : "border-border-strong hover:border-success")}
                aria-label={t("dashboard.widgets.markDone")}
              >
                {done && <Check className="size-3" strokeWidth={3} />}
              </button>
              <div className="min-w-0 flex-1">
                <p className={cn("text-[13px] font-medium", done && "text-subtle-foreground line-through")}>{locale === "ar" && task.titleAr ? task.titleAr : task.title}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted-foreground">
                  <span className={cn(task.overdue && "font-semibold text-danger")}>{done ? t("leads.drawer.done") : t("leads.drawer.due", { when: fmt.relative(task.dueAt) })}</span>
                  <span>· {t(`taskCategory.${task.category}`)}</span>
                  {staff && <span>· {l(staff.name)}</span>}
                </div>
              </div>
              <PriorityIcon priority={task.priority} />
            </div>
          );
        })
      )}
    </div>
  );
}

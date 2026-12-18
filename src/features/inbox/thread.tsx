"use client";

import { useClinicSettings } from "@/hooks/use-clinic-settings";
import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Languages,
  ListChecks,
  Loader2,
  MessageSquareText,
  Minimize2,
  PanelRight,
  Paperclip,
  RotateCcw,
  Send,
  Sparkles,
  StickyNote,
  UserRound,
  Wand2,
  X,
  Zap,
  AlertCircle,
  Clock,
  FlaskConical,
} from "lucide-react";
import type { LocalizedText, Message, Priority } from "@/types";
import type { AiNextAction, AiSummary, ConversationSummary } from "@/types/api";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useInvalidateAll, useReference } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/display";
import { Avatar, Popover, PopoverContent, PopoverTrigger, Skeleton, Textarea, Tooltip } from "@/components/ui/primitives";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SheetContent,
  SheetTitle,
} from "@/components/ui/overlays";
import { ChannelIcon, ConversationStateBadge, PriorityIcon } from "@/components/shared/domain";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { useAssignableStaff } from "@/features/leads/lead-actions";
import { useUpdateLeadStage } from "@/features/leads/api";
import { useAssignConversation, useConversation, useDismissAiDraft, useMarkRead, useReplyTemplates, useResolveConversation, useSendMessage, useSetConversationPriority } from "./api";
import { ContextPanel } from "./context-panel";

/* Drafts survive switching conversations during the session */
const drafts = new Map<string, { text: string; mode: "reply" | "note"; ai: LocalizedText | null; aiAssisted: boolean }>();
/* Each conversation gets at most one simulated contact reply per session */
const simulated = new Set<string>();

export function Thread({ id, onBack, onSelect }: { id: string; onBack: () => void; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const { data, isLoading, isError, refetch } = useConversation(id);
  const markRead = useMarkRead();
  const [infoOpen, setInfoOpen] = React.useState(false);

  // Opening a conversation marks it read
  const unread = data?.conversation.unread ?? 0;
  React.useEffect(() => {
    if (unread > 0) markRead.mutate(id);
  }, [id, unread]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading)
    return (
      <div className="flex flex-1 flex-col">
        <div className="flex h-16 items-center gap-3 border-b border-border px-4">
          <Skeleton className="size-9 rounded-full" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="flex-1 space-y-4 p-6">
          <Skeleton className="h-14 w-2/3" />
          <Skeleton className="ms-auto h-14 w-1/2" />
          <Skeleton className="h-10 w-1/2" />
        </div>
      </div>
    );
  if (isError) return <ErrorState className="flex-1" onRetry={() => refetch()} />;
  if (!data)
    return (
      <div className="grid flex-1 place-items-center">
        <EmptyState title={t("common.empty")} action={<Button size="sm" onClick={onBack}>{t("inbox.back")}</Button>} />
      </div>
    );

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col bg-background">
        <ThreadHeader c={data.conversation} onBack={onBack} onInfo={() => setInfoOpen(true)} />
        <ThreadBody c={data.conversation} messages={data.messages} />
      </div>
      <aside className="scrollbar-thin hidden w-[300px] shrink-0 overflow-y-auto border-s border-border bg-card min-[1440px]:block">
        <ContextPanel c={data.conversation} onSelect={onSelect} />
      </aside>
      <DialogPrimitive.Root open={infoOpen} onOpenChange={setInfoOpen}>
        <SheetContent className="w-full max-w-[360px] overflow-y-auto" aria-describedby={undefined}>
          <SheetTitle className="sr-only">{t("inbox.details")}</SheetTitle>
          <div className="flex justify-end p-2">
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("common.close")}>
                <X />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <ContextPanel c={data.conversation} onSelect={(cid) => { setInfoOpen(false); onSelect(cid); }} />
        </SheetContent>
      </DialogPrimitive.Root>
    </>
  );
}

/* ---------------- header ---------------- */
function ThreadHeader({ c, onBack, onInfo }: { c: ConversationSummary; onBack: () => void; onInfo: () => void }) {
  const { t, l } = useI18n();
  const { staffById, currentUser } = useReference();
  const staff = useAssignableStaff();
  const assign = useAssignConversation();
  const resolve = useResolveConversation();
  const prio = useSetConversationPriority();
  const owner = c.assignedTo ? staffById.get(c.assignedTo) : undefined;
  const isResolved = c.state === "resolved";

  const doAssign = async (staffId: string | null) => {
    await assign.mutateAsync({ id: c.id, staffId });
    toast.success(staffId ? t("inbox.assignedTo", { name: l(staffById.get(staffId)?.name) }) : t("inbox.unassigned"));
  };
  const doResolve = async () => {
    await resolve.mutateAsync({ id: c.id, resolved: !isResolved });
    toast.success(isResolved ? t("inbox.reopened") : t("inbox.resolved"), { description: l(c.contact.name) });
  };

  return (
    <header className="flex h-16 shrink-0 items-center gap-3 border-b border-border bg-card px-3 sm:px-4">
      <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onBack} aria-label={t("inbox.back")}>
        <ArrowLeft className="rtl:-scale-x-100" />
      </Button>
      <span className="relative shrink-0">
        <Avatar name={c.contact.name} size={36} />
        <ChannelIcon channel={c.channel} size={15} className="absolute -end-0.5 -bottom-0.5 ring-2 ring-card" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h2 className="truncate text-[14.5px] font-bold">{l(c.contact.name)}</h2>
          <span className="hidden shrink-0 sm:inline-flex">
            <ConversationStateBadge state={c.state} />
          </span>
        </div>
        <div className="truncate text-[12px] text-muted-foreground">
          {t(`channels.${c.channel}`)} · {c.subject}
        </div>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="subtle" className="hidden gap-1.5 md:inline-flex" aria-label={t("inbox.priority")}>
            <PriorityIcon priority={c.priority} />
            <ChevronDown className="size-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          <DropdownMenuLabel>{t("inbox.priority")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={c.priority} onValueChange={(v) => prio.mutate({ id: c.id, priority: v as Priority })}>
            {(["urgent", "high", "medium", "low"] as const).map((p) => (
              <DropdownMenuRadioItem key={p} value={p}>
                <PriorityIcon priority={p} /> {t(`priority.${p}`)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="subtle" className="max-w-44 gap-1.5">
            {owner ? <Avatar name={owner.name} hue={owner.avatarHue} size={18} /> : <UserRound />}
            <span className="hidden truncate sm:max-[1439px]:inline min-[1700px]:inline">{owner ? l(owner.name) : t("inbox.assign")}</span>
            <ChevronDown className="size-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {currentUser && c.assignedTo !== currentUser.id && (
            <>
              <DropdownMenuItem onSelect={() => doAssign(currentUser.id)}>
                <Zap /> {t("inbox.assignMe")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuRadioGroup value={c.assignedTo ?? ""} onValueChange={(v) => doAssign(v || null)}>
            <DropdownMenuRadioItem value="">{t("common.unassigned")}</DropdownMenuRadioItem>
            {staff.map((s) => (
              <DropdownMenuRadioItem key={s.id} value={s.id}>
                <Avatar name={s.name} hue={s.avatarHue} size={18} />
                <span className="truncate">{l(s.name)}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <Button size="sm" variant={isResolved ? "secondary" : "subtle"} onClick={doResolve} disabled={resolve.isPending} aria-label={isResolved ? t("inbox.reopen") : t("inbox.resolve")} title={isResolved ? t("inbox.reopen") : t("inbox.resolve")}>
        {isResolved ? <RotateCcw /> : <CheckCircle2 />}
        <span className="hidden sm:max-[1439px]:inline min-[1700px]:inline">{isResolved ? t("inbox.reopen") : t("inbox.resolve")}</span>
      </Button>
      <Tooltip content={t("inbox.details")}>
        <Button size="icon-sm" variant="ghost" className="min-[1440px]:hidden" onClick={onInfo} aria-label={t("inbox.details")}>
          <PanelRight className="rtl:-scale-x-100" />
        </Button>
      </Tooltip>
    </header>
  );
}

/* ---------------- body: messages + AI + composer ---------------- */
function ThreadBody({ c, messages }: { c: ConversationSummary; messages: Message[] }) {
  const { t, l, fmt } = useI18n();
  const invalidate = useInvalidateAll();
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [showTranslation, setShowTranslation] = React.useState(false);
  const [typing, setTyping] = React.useState(false);
  const [insight, setInsight] = React.useState<{ mode: "summary" | "next"; data: AiSummary | null } | null>(null);
  const composerRef = React.useRef<ComposerHandle>(null);

  // Keep the newest message in view
  React.useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, typing]);

  const openInsight = async (mode: "summary" | "next") => {
    setInsight({ mode, data: null });
    const data = await api.aiSummarize(c.id);
    setInsight({ mode, data });
  };

  // Demo: after the first staff reply the contact answers, so the thread feels alive
  const onSent = (kind: "message" | "note") => {
    // Real backends get real replies via the channel webhooks — simulate only in the mock demo
    if (api.API_MODE !== "mock" || kind !== "message" || simulated.has(c.id) || c.state === "resolved") return;
    simulated.add(c.id);
    const tTyping = setTimeout(() => setTyping(true), 1800);
    const tReply = setTimeout(async () => {
      setTyping(false);
      const m = await api.simulateContactReply(c.id);
      if (m) {
        invalidate();
        toast(l(c.contact.name), { description: m.body, icon: <ChannelIcon channel={c.channel} size={16} /> });
      }
    }, 5200);
    return () => {
      clearTimeout(tTyping);
      clearTimeout(tReply);
    };
  };

  const grouped = React.useMemo(() => {
    const out: { day: string; items: Message[] }[] = [];
    for (const m of messages) {
      const day = m.sentAt.slice(0, 10);
      const g = out[out.length - 1];
      if (g && g.day === day) g.items.push(m);
      else out.push({ day, items: [m] });
    }
    return out;
  }, [messages]);

  const dayLabel = (iso: string) => {
    const d = new Date(iso);
    const today = new Date();
    const y = new Date(Date.now() - 86_400_000);
    if (d.toDateString() === today.toDateString()) return t("inbox.today");
    if (d.toDateString() === y.toDateString()) return t("inbox.yesterday");
    return fmt.date(d);
  };
  const lastOutId = [...messages].reverse().find((m) => m.kind === "message" && m.direction === "out")?.id;
  const hasTranslations = messages.some((m) => m.bodyTranslation);

  return (
    <>
      {/* AI toolbar */}
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border bg-card/60 px-3 py-1.5 sm:px-4">
        <span className="me-1 inline-flex shrink-0 items-center gap-1 text-[11.5px] font-semibold text-ai">
          <Sparkles className="size-3.5" /> {t("inbox.ai.title")}
        </span>
        <Button size="xs" variant="ghost" className="shrink-0" onClick={() => openInsight("summary")}>
          <ListChecks /> {t("inbox.ai.summarize")}
        </Button>
        <Button size="xs" variant="ghost" className="shrink-0" onClick={() => openInsight("next")}>
          <Zap /> {t("inbox.ai.nextAction")}
        </Button>
        {hasTranslations && (
          <Button size="xs" variant="ghost" className="ms-auto shrink-0" onClick={() => setShowTranslation((v) => !v)} aria-pressed={showTranslation}>
            <Languages /> {showTranslation ? t("inbox.hideTranslation") : t("inbox.showTranslation")}
          </Button>
        )}
      </div>

      <div ref={scrollRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-6">
        {insight && (
          <InsightCard
            c={c}
            mode={insight.mode}
            data={insight.data}
            onClose={() => setInsight(null)}
            onInsertTemplate={(id) => composerRef.current?.insertTemplate(id)}
            onReply={() => composerRef.current?.generate()}
          />
        )}
        <div className="mx-auto max-w-3xl space-y-1">
          {grouped.map((g) => (
            <React.Fragment key={g.day}>
              <div className="sticky top-0 z-10 flex justify-center py-2">
                <span className="rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-xs">{dayLabel(g.items[0].sentAt)}</span>
              </div>
              {g.items.map((m) => (
                <MessageBubble key={m.id} m={m} showTranslation={showTranslation} isLastOut={m.id === lastOutId} />
              ))}
            </React.Fragment>
          ))}
          {typing && (
            <div className="flex items-center gap-2 pt-1 text-[12px] text-muted-foreground">
              <span className="flex gap-1 rounded-2xl rounded-es-sm border border-border bg-card px-3 py-2.5">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="size-1.5 animate-bounce rounded-full bg-subtle-foreground" style={{ animationDelay: `${i * 150}ms` }} />
                ))}
              </span>
              {t("inbox.typing", { name: l(c.contact.name).split(" ")[0] })}
            </div>
          )}
        </div>
      </div>

      <Composer ref={composerRef} c={c} onSent={onSent} />
    </>
  );
}

function MessageBubble({ m, showTranslation, isLastOut }: { m: Message; showTranslation: boolean; isLastOut: boolean }) {
  const qc = useQueryClient();
  const { t, l, fmt } = useI18n();
  const { staffById } = useReference();
  const staff = m.staffId ? staffById.get(m.staffId) : undefined;

  if (m.kind === "note") {
    return (
      <div className="my-2 flex justify-center">
        <div className="w-full max-w-xl rounded-lg border border-warning/30 bg-warning-soft/70 px-3 py-2">
          <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-semibold text-warning">
            <StickyNote className="size-3" /> {t("inbox.internalNote", { name: l(staff?.name) })}
            <span className="ms-auto font-normal tabular">{fmt.time(m.sentAt)}</span>
          </div>
          <p className="text-[13px] leading-relaxed whitespace-pre-wrap text-foreground" dir="auto">
            {m.body}
          </p>
        </div>
      </div>
    );
  }

  const out = m.direction === "out";
  return (
    <div className={cn("flex py-0.5", out ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[80%] sm:max-w-[70%]", out && "flex flex-col items-end")}>
        <div className={cn("rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed shadow-xs", out ? "rounded-ee-sm bg-primary text-primary-foreground" : "rounded-es-sm border border-border bg-card text-foreground")}>
          {m.body && (
            <p className="whitespace-pre-wrap" dir="auto">
              {m.body}
            </p>
          )}
          {m.attachments?.map((a) => (
            <span key={a.id} className={cn("mt-1.5 flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px]", out ? "bg-white/15" : "bg-muted")}>
              <Paperclip className="size-3.5 shrink-0" />
              <span className="truncate font-medium">{a.name}</span>
              <span className="shrink-0 opacity-70">{fmt.number(a.sizeKb)} KB</span>
            </span>
          ))}
          {showTranslation && m.bodyTranslation && (
            <p className={cn("mt-1.5 border-t pt-1.5 text-[12.5px] italic", out ? "border-white/25 text-primary-foreground/85" : "border-border text-muted-foreground")} dir="auto">
              {m.bodyTranslation}
            </p>
          )}
        </div>
        <div className={cn("mt-0.5 flex items-center gap-1 px-1 text-[10.5px] text-subtle-foreground", out && "justify-end")}>
          {m.aiAssisted && (
            <span className="inline-flex items-center gap-0.5 text-ai">
              <Sparkles className="size-2.5" /> {t("inbox.aiAssisted", { name: l(staff?.name) })} ·
            </span>
          )}
          {out && !m.aiAssisted && staff && <span>{l(staff.name)} ·</span>}
          <span className="tabular">{fmt.time(m.sentAt)}</span>
          {out && m.status === "failed" && (
            <Tooltip content={`${t("inbox.statusFailed")}${m.error ? ` (${m.error})` : ""}`}>
              <span className="inline-flex items-center gap-1 text-danger">
                <AlertCircle className="size-3" />
                <button type="button" className="underline" onClick={() => void api.retryMessage(m.id).then(() => qc.invalidateQueries({ queryKey: ["conversations", "detail", m.conversationId] }))}>
                  {t("inbox.retry")}
                </button>
              </span>
            </Tooltip>
          )}
          {out && isLastOut && m.status && m.status !== "failed" && (
            <Tooltip content={t(m.status === "read" ? "inbox.statusRead" : m.status === "delivered" ? "inbox.statusDelivered" : m.status === "queued" || m.status === "sending" ? "inbox.statusQueued" : m.status === "simulated" ? "inbox.statusSimulated" : "inbox.statusSent")}>
              <span className={cn(m.status === "read" && "text-info")}>
                {m.status === "queued" || m.status === "sending" ? <Clock className="size-3" /> : m.status === "simulated" ? <FlaskConical className="size-3" /> : m.status === "sent" ? <Check className="size-3" /> : <CheckCheck className="size-3" />}
              </span>
            </Tooltip>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------- AI insight (summary / next action) ---------------- */
function InsightCard({
  c,
  mode,
  data,
  onClose,
  onInsertTemplate,
  onReply,
}: {
  c: ConversationSummary;
  mode: "summary" | "next";
  data: AiSummary | null;
  onClose: () => void;
  onInsertTemplate: (id: string) => void;
  onReply: () => void;
}) {
  const { t, l, fmt } = useI18n();
  const show = useDialogs((s) => s.show);
  const { currentUser } = useReference();
  const assign = useAssignConversation();
  const resolve = useResolveConversation();
  const stage = useUpdateLeadStage();

  const run = async (a: AiNextAction) => {
    switch (a.key) {
      case "assign_me":
        if (currentUser) {
          await assign.mutateAsync({ id: c.id, staffId: currentUser.id });
          toast.success(t("inbox.assignedTo", { name: l(currentUser.name) }));
        }
        break;
      case "book":
        if (c.patientId) show("appointment", { patientId: c.patientId });
        else if (c.leadId) {
          await stage.mutateAsync({ id: c.leadId, stage: "booking_requested" });
          toast.success(t("leads.stageUpdated", { stage: t("stages.booking_requested") }), { description: l(c.contact.name) });
        }
        break;
      case "template":
        onInsertTemplate(a.templateId);
        break;
      case "reply":
        onReply();
        break;
      case "resolve":
        await resolve.mutateAsync({ id: c.id, resolved: true });
        toast.success(t("inbox.resolved"));
        break;
      case "follow_up_task":
        show("task", { leadId: c.leadId, patientId: c.patientId });
        break;
    }
  };

  const label = (a: AiNextAction) => (a.key === "book" && a.urgent ? t("inbox.ai.next.bookUrgent") : t(`inbox.ai.next.${a.key}`));

  return (
    <div className="mx-auto mb-4 max-w-3xl animate-in rounded-xl border border-ai/25 bg-card shadow-card">
      <div className="flex items-center gap-2 border-b border-ai/15 bg-ai-soft/50 px-4 py-2.5">
        <Sparkles className="size-4 text-ai" />
        <span className="text-[13px] font-bold">{mode === "summary" ? t("inbox.ai.summaryTitle") : t("inbox.ai.nextAction")}</span>
        <Button variant="ghost" size="icon-xs" className="ms-auto" onClick={onClose} aria-label={t("inbox.ai.summaryClose")}>
          <X />
        </Button>
      </div>
      {!data ? (
        <div className="flex items-center gap-2 px-4 py-4 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-ai" /> {t("inbox.ai.thinking")}
        </div>
      ) : (
        <div className="space-y-3 px-4 py-3">
          {mode === "summary" && (
            <div className="space-y-2 text-[13px]">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="ai">{t(`inbox.ai.intent.${data.intent}`)}</Badge>
                <Badge tone={data.waitingOnUs ? "warning" : "neutral"}>{data.waitingOnUs ? t("inbox.ai.sumWaiting") : t("inbox.ai.sumNotWaiting")}</Badge>
                {data.hasAttachments && <Badge tone="outline">{t("inbox.ai.sumAttachments")}</Badge>}
              </div>
              <p className="text-muted-foreground">{t("inbox.ai.sumStarted", { when: fmt.relative(data.startedAt), n: fmt.number(data.messageCount) })}</p>
              {data.lastAsk && data.lastIncomingAt && (
                <div>
                  <p className="text-[12px] text-muted-foreground">{t("inbox.ai.sumLastAsk", { when: fmt.ago(data.lastIncomingAt) })}</p>
                  <p className="mt-1 rounded-lg bg-muted px-3 py-2 text-[13px]" dir="auto">
                    “{l(data.lastAsk)}”
                  </p>
                </div>
              )}
            </div>
          )}
          <div className="space-y-1.5">
            {mode === "summary" && <div className="text-[11px] font-semibold tracking-wide text-ai uppercase">{t("inbox.ai.nextAction")}</div>}
            {data.next.map((a, i) => (
              <div key={i} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-ai-soft text-[11px] font-bold text-ai">{i + 1}</span>
                <span className="min-w-0 flex-1 text-[13px] font-medium">{label(a)}</span>
                {a.key !== "none" && (
                  <Button size="xs" variant="ai" onClick={() => run(a)}>
                    {t("inbox.ai.doIt")}
                  </Button>
                )}
              </div>
            ))}
          </div>
          <p className="text-[11px] text-subtle-foreground">{t("inbox.ai.basis", { n: fmt.number(data.messageCount) })}</p>
        </div>
      )}
    </div>
  );
}

/* ---------------- composer ---------------- */
interface ComposerHandle {
  insertTemplate: (id: string) => void;
  generate: () => void;
}

const Composer = React.forwardRef<ComposerHandle, { c: ConversationSummary; onSent: (kind: "message" | "note") => void }>(function Composer({ c, onSent }, ref) {
  const { t, l } = useI18n();
  const showDrafts = useClinicSettings().resolved.ai.inboxDrafts;
  const send = useSendMessage();
  const dismiss = useDismissAiDraft();
  const { data: templates } = useReplyTemplates();
  const saved = drafts.get(c.id);
  const [text, setText] = React.useState(saved?.text ?? "");
  const [mode, setMode] = React.useState<"reply" | "note">(saved?.mode ?? "reply");
  const [ai, setAi] = React.useState<LocalizedText | null>(saved?.ai ?? null);
  const [aiAssisted, setAiAssisted] = React.useState(saved?.aiAssisted ?? false);
  const [lang, setLang] = React.useState(c.language);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [tplOpen, setTplOpen] = React.useState(false);
  const [tplQuery, setTplQuery] = React.useState("");
  const areaRef = React.useRef<HTMLTextAreaElement>(null);
  const first: LocalizedText = { en: c.contact.name.en.split(" ")[0], ar: c.contact.name.ar.split(" ")[0] };

  React.useEffect(() => {
    drafts.set(c.id, { text, mode, ai, aiAssisted });
  }, [c.id, text, mode, ai, aiAssisted]);

  const setDraft = (value: string, opts: { ai?: LocalizedText | null; aiAssisted?: boolean; lang?: "en" | "ar" } = {}) => {
    setText(value);
    if (opts.ai !== undefined) setAi(opts.ai);
    if (opts.aiAssisted !== undefined) setAiAssisted(opts.aiAssisted);
    if (opts.lang) setLang(opts.lang);
    setMode("reply");
    requestAnimationFrame(() => {
      areaRef.current?.focus();
      areaRef.current?.setSelectionRange(value.length, value.length);
    });
  };

  const runAi = async (action: "generate" | "improve" | "shorten" | "translate") => {
    if (action !== "generate" && !text.trim()) return toast.error(t("inbox.ai.needsText"));
    if (action === "translate" && !ai) return toast.error(t("inbox.ai.cantTranslate"));
    setBusy(action);
    try {
      const r = await api.aiDraft(c.id, action, { text, lang, source: ai });
      setDraft(r.text, { ai: action === "generate" || action === "translate" ? r.pair : null, aiAssisted: true, lang: r.lang });
      if (action === "translate") toast.success(t("inbox.ai.translatedTo", { lang: t(`inbox.lang.${r.lang}`) }));
    } catch {
      toast.error(t("common.errorTitle"));
    } finally {
      setBusy(null);
    }
  };

  const insertTemplate = (id: string) => {
    const tpl = templates?.find((x) => x.id === id);
    if (!tpl) return;
    const fill = (s: string, lg: "en" | "ar") => s.replaceAll("{first}", first[lg]).replaceAll("{clinic}", lg === "ar" ? "مركز القاهرة الطبي" : "Cairo Medical Center");
    const pair = { en: fill(tpl.body.en, "en"), ar: fill(tpl.body.ar, "ar") };
    setDraft(pair[c.language], { ai: pair, aiAssisted: false, lang: c.language });
    setTplOpen(false);
  };

  React.useImperativeHandle(ref, () => ({ insertTemplate, generate: () => (text.trim() ? areaRef.current?.focus() : runAi("generate")) }));

  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    await send.mutateAsync({ id: c.id, body, kind: mode === "note" ? "note" : "message", aiAssisted: mode === "reply" && aiAssisted });
    toast.success(mode === "note" ? t("inbox.composer.noteAdded") : t("inbox.composer.sent"));
    setText("");
    setAi(null);
    setAiAssisted(false);
    setLang(c.language);
    drafts.delete(c.id);
    onSent(mode === "note" ? "note" : "message");
  };

  const isNote = mode === "note";
  const showPending = showDrafts && !!c.aiDraft && !text && !isNote && c.state !== "resolved";
  const filteredTpl = (templates ?? []).filter((x) => !tplQuery || `${x.title.en} ${x.title.ar} ${x.body.en} ${x.body.ar}`.toLowerCase().includes(tplQuery.toLowerCase()));

  return (
    <div className="shrink-0 border-t border-border bg-card px-3 pt-2 pb-3 sm:px-4">
      <div className="mx-auto max-w-3xl">
        {showPending && (
          <div className="mb-2 animate-in rounded-xl border border-ai/30 bg-ai-soft/60 p-3">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ai">
              <Sparkles className="size-3.5" /> {t("inbox.ai.draftReady")}
            </div>
            <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-foreground" dir="auto">
              {c.aiDraft![c.language]}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="xs" variant="ai" onClick={() => setDraft(c.aiDraft![c.language], { ai: c.aiDraft!, aiAssisted: true, lang: c.language })}>
                <Wand2 /> {t("inbox.ai.useDraft")}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={async () => {
                  await dismiss.mutateAsync(c.id);
                  toast(t("inbox.ai.dismissed"));
                }}
              >
                {t("inbox.ai.dismiss")}
              </Button>
              <span className="text-[11px] text-muted-foreground">{t("inbox.ai.draftReadyHint")}</span>
            </div>
          </div>
        )}

        {/* mode tabs */}
        <div className="mb-1.5 flex items-center gap-1">
          {(["reply", "note"] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-semibold transition-colors",
                mode === m ? (m === "note" ? "bg-warning-soft text-warning" : "bg-primary-soft text-primary-soft-foreground") : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {m === "note" ? <StickyNote className="size-3.5" /> : <MessageSquareText className="size-3.5" />}
              {t(`inbox.composer.${m}`)}
            </button>
          ))}
          {!isNote && <span className="ms-auto hidden text-[11px] text-subtle-foreground sm:inline">{t("inbox.composer.replyingIn", { lang: t(`inbox.lang.${c.language}`) })}</span>}
        </div>

        <div
          className={cn(
            "rounded-xl border bg-background transition-colors focus-within:ring-2",
            isNote ? "border-warning/40 bg-warning-soft/40 focus-within:ring-warning/30" : aiAssisted && text ? "border-ai/40 focus-within:ring-ai/25" : "border-input focus-within:ring-ring/25",
          )}
        >
          {aiAssisted && text && !isNote && (
            <div className="flex items-center gap-1.5 border-b border-ai/20 px-3 py-1.5 text-[11.5px] font-semibold text-ai">
              <Sparkles className="size-3" /> {t("inbox.composer.aiBadge")}
              <button
                className="ms-auto text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setText("");
                  setAi(null);
                  setAiAssisted(false);
                }}
              >
                {t("inbox.composer.discard")}
              </button>
            </div>
          )}
          {c.state === "resolved" && !isNote && <div className="border-b border-border px-3 py-1.5 text-[11.5px] text-muted-foreground">{t("inbox.composer.resolvedHint")}</div>}
          <Textarea
            ref={areaRef}
            value={text}
            dir="auto"
            onChange={(e) => {
              setText(e.target.value);
              if (!e.target.value) {
                setAi(null);
                setAiAssisted(false);
              } else if (ai && e.target.value !== ai.en && e.target.value !== ai.ar) setAi(null); // edited → no longer translatable
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={isNote ? t("inbox.composer.notePlaceholder") : t("inbox.composer.replyPlaceholder", { lang: t(`inbox.lang.${c.language}`) })}
            className="max-h-48 min-h-[52px] resize-none sm:min-h-[72px] border-0 bg-transparent shadow-none focus-visible:ring-0"
            disabled={!!busy}
          />
          <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
            {!isNote && (
              <>
                <Button size="xs" variant="ghost" className="text-ai hover:text-ai" onClick={() => runAi("generate")} disabled={!!busy}>
                  {busy === "generate" ? <Loader2 className="animate-spin" /> : <Sparkles />} {t("inbox.ai.generate")}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => runAi("improve")} disabled={!!busy || !text.trim()}>
                  {busy === "improve" ? <Loader2 className="animate-spin" /> : <Wand2 />} {t("inbox.ai.improve")}
                </Button>
                <Button size="xs" variant="ghost" onClick={() => runAi("shorten")} disabled={!!busy || !text.trim()}>
                  {busy === "shorten" ? <Loader2 className="animate-spin" /> : <Minimize2 />} {t("inbox.ai.shorten")}
                </Button>
                <Tooltip content={ai ? `${t("inbox.ai.translate")} → ${t(`inbox.lang.${lang === "ar" ? "en" : "ar"}`)}` : t("inbox.ai.cantTranslate")}>
                  <span>
                    <Button size="xs" variant="ghost" onClick={() => runAi("translate")} disabled={!!busy || !ai}>
                      {busy === "translate" ? <Loader2 className="animate-spin" /> : <Languages />} {t("inbox.ai.translate")}
                    </Button>
                  </span>
                </Tooltip>
                <Popover open={tplOpen} onOpenChange={setTplOpen}>
                  <PopoverTrigger asChild>
                    <Button size="xs" variant="ghost">
                      <MessageSquareText /> {t("inbox.composer.templates")}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" side="top" className="w-80 p-0">
                    <div className="border-b border-border p-2">
                      <input
                        autoFocus
                        value={tplQuery}
                        onChange={(e) => setTplQuery(e.target.value)}
                        placeholder={t("inbox.composer.templatesSearch")}
                        className="h-8 w-full rounded-md bg-muted px-2.5 text-[13px] outline-none placeholder:text-subtle-foreground"
                      />
                    </div>
                    <div className="scrollbar-thin max-h-72 overflow-y-auto p-1">
                      {filteredTpl.length === 0 && <p className="px-3 py-4 text-center text-[12.5px] text-muted-foreground">{t("inbox.composer.noTemplates")}</p>}
                      {filteredTpl.map((tpl) => (
                        <button key={tpl.id} onClick={() => insertTemplate(tpl.id)} className="block w-full rounded-md px-2.5 py-2 text-start hover:bg-accent">
                          <div className="text-[12.5px] font-semibold">{l(tpl.title)}</div>
                          <div className="mt-0.5 line-clamp-2 text-[12px] text-muted-foreground" dir="auto">
                            {tpl.body[c.language].replaceAll("{first}", first[c.language]).replaceAll("{clinic}", c.language === "ar" ? "مركز القاهرة الطبي" : "Cairo Medical Center")}
                          </div>
                        </button>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              </>
            )}
            <Button
              size="sm"
              variant={isNote ? "secondary" : aiAssisted && text ? "ai" : "primary"}
              className={cn("ms-auto", isNote && "border-warning/50 text-warning hover:bg-warning-soft")}
              onClick={submit}
              disabled={!text.trim() || send.isPending || !!busy}
            >
              {send.isPending ? <Loader2 className="animate-spin" /> : isNote ? <StickyNote /> : <Send className="rtl:-scale-x-100" />}
              {isNote ? t("inbox.composer.addNote") : aiAssisted ? t("inbox.composer.approveSend") : t("inbox.composer.send")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
});

"use client";

import { useClinicSettings } from "@/hooks/use-clinic-settings";
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CheckCheck, Inbox, Sparkles, StickyNote } from "lucide-react";
import type { Channel } from "@/types";
import type { ConversationSummary, InboxView } from "@/types/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { cn } from "@/lib/utils";
import { Avatar, Skeleton, Tooltip } from "@/components/ui/primitives";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/overlays";
import { SearchInput, useDebouncedValue } from "@/components/shared/filters";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { ChannelIcon, PriorityIcon } from "@/components/shared/domain";
import { useConversations, useInboxCounts } from "./api";
import { Thread } from "./thread";

const VIEWS: InboxView[] = ["all", "unassigned", "mine", "ai_pending", "waiting_staff", "waiting_patient", "resolved"];
const CHANNELS: Channel[] = ["whatsapp", "instagram", "messenger", "website"];

export function InboxView() {
  const { t, fmt } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selectedId = params.get("c");

  const [view, setView] = React.useState<InboxView>(() => {
    try {
      const v = localStorage.getItem("medmind.inbox.view") as InboxView | null;
      return v && VIEWS.includes(v) ? v : "all";
    } catch {
      return "all";
    }
  });
  const [channel, setChannel] = React.useState<Channel | "">("");
  const [search, setSearch] = React.useState("");
  const debounced = useDebouncedValue(search);

  React.useEffect(() => {
    try {
      localStorage.setItem("medmind.inbox.view", view);
    } catch {
      /* storage blocked */
    }
  }, [view]);

  const { data, isLoading, isError, refetch } = useConversations({ view, channel: channel || undefined, search: debounced || undefined });
  const counts = useInboxCounts(channel || undefined);

  const select = (id: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set("c", id);
    else next.delete("c");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  // Keyboard: J/K or ↑/↓ moves through the list when focus isn't in a field
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, [contenteditable], [role=menu], [role=listbox], [role=dialog]")) return;
      if (!data?.length) return;
      const idx = data.findIndex((c) => c.id === selectedId);
      if (e.key === "j" || (e.key === "ArrowDown" && e.altKey)) select(data[Math.min(data.length - 1, idx + 1)].id);
      if (e.key === "k" || (e.key === "ArrowUp" && e.altKey)) select(data[Math.max(0, idx - 1)].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex h-[calc(100dvh-4rem)] min-h-0">
      {/* Views rail (desktop) */}
      <nav className="scrollbar-thin hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-e border-border bg-card p-3 min-[1800px]:flex" aria-label={t("inbox.title")}>
        <h1 className="mb-2 px-2 text-[17px] font-bold tracking-[-0.01em]">{t("inbox.title")}</h1>
        {VIEWS.map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={cn(
              "flex h-8 items-center gap-2 rounded-lg px-2 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              view === v && "bg-primary-soft font-semibold text-primary-soft-foreground hover:bg-primary-soft",
              v === "resolved" && "mt-2",
            )}
          >
            {v === "ai_pending" ? <Sparkles className="size-3.5 text-ai" /> : v === "resolved" ? <CheckCheck className="size-3.5" /> : <Inbox className="size-3.5" />}
            <span className="truncate">{t(`inbox.views.${v}`)}</span>
            {counts.data && v !== "resolved" && counts.data[v] > 0 && <span className="ms-auto text-[11.5px] font-semibold tabular">{fmt.number(counts.data[v])}</span>}
          </button>
        ))}
        <div className="mt-4 mb-1 px-2 text-[11px] font-semibold tracking-wide text-subtle-foreground uppercase">{t("leads.columns.source")}</div>
        {(["", ...CHANNELS] as const).map((ch) => (
          <button
            key={ch || "all"}
            onClick={() => setChannel(ch)}
            className={cn(
              "flex h-8 items-center gap-2 rounded-lg px-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
              channel === ch && "bg-accent font-semibold text-foreground",
            )}
          >
            {ch ? <ChannelIcon channel={ch} size={16} /> : <span className="size-4 rounded-full border border-dashed border-border-strong" />}
            {ch ? t(`channels.${ch}`) : t("inbox.allChannels")}
          </button>
        ))}
      </nav>

      {/* Conversation list */}
      <section className={cn("flex w-full min-w-0 flex-col border-e border-border bg-card lg:w-[340px] lg:shrink-0", selectedId && "hidden lg:flex")}>
        <div className="space-y-2 border-b border-border p-3">
          <div className="flex items-center gap-2 min-[1800px]:hidden">
            <h1 className="text-[17px] font-bold">{t("inbox.title")}</h1>
            {counts.data && counts.data.waiting_staff > 0 && <span className="text-[12px] text-muted-foreground">· {fmt.number(counts.data.waiting_staff)} {t("inbox.views.waiting_staff")}</span>}
          </div>
          <div className="flex gap-2 min-[1800px]:hidden">
            <Select value={view} onValueChange={(v) => setView(v as InboxView)}>
              <SelectTrigger className="h-8 flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VIEWS.map((v) => (
                  <SelectItem key={v} value={v}>
                    {t(`inbox.views.${v}`)}
                    {counts.data && v !== "resolved" ? ` (${fmt.number(counts.data[v])})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={channel || "all"} onValueChange={(v) => setChannel(v === "all" ? "" : (v as Channel))}>
              <SelectTrigger className="h-8 w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("inbox.allChannels")}</SelectItem>
                {CHANNELS.map((c) => (
                  <SelectItem key={c} value={c}>
                    {t(`channels.${c}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <SearchInput value={search} onChange={setSearch} placeholder={t("inbox.search")} className="w-full" />
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto" role="listbox" aria-label={t(`inbox.views.${view}`)}>
          {isError ? (
            <ErrorState onRetry={() => refetch()} />
          ) : isLoading ? (
            Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex gap-3 border-b border-border px-3 py-3">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3.5 w-full" />
                </div>
              </div>
            ))
          ) : !data?.length ? (
            <EmptyState icon={<Inbox />} title={debounced ? t("inbox.empty.title") : view === "waiting_staff" || view === "all" ? t("inbox.empty.inbox") : t("inbox.empty.title")} hint={t("inbox.empty.hint")} />
          ) : (
            data.map((c) => <ConversationItem key={c.id} c={c} active={c.id === selectedId} onSelect={() => select(c.id)} />)
          )}
        </div>
      </section>

      {/* Thread + context */}
      <section className={cn("flex min-w-0 flex-1", !selectedId && "hidden lg:flex")}>
        {selectedId ? (
          <Thread key={selectedId} id={selectedId} onBack={() => select(null)} onSelect={select} />
        ) : (
          <div className="grid flex-1 place-items-center bg-background">
            <EmptyState icon={<Inbox />} title={t("inbox.select.title")} hint={t("inbox.select.hint")} />
          </div>
        )}
      </section>
    </div>
  );
}

function ConversationItem({ c, active, onSelect }: { c: ConversationSummary; active: boolean; onSelect: () => void }) {
  const { t, l, fmt } = useI18n();
  const showDrafts = useClinicSettings().resolved.ai.inboxDrafts;
  const { staffById } = useReference();
  const owner = c.assignedTo ? staffById.get(c.assignedTo) : undefined;
  const unread = c.unread > 0;
  const last = c.lastMessage;
  return (
    <button
      role="option"
      aria-selected={active}
      onClick={onSelect}
      className={cn(
        "relative flex w-full gap-3 border-b border-border px-3 py-3 text-start transition-colors hover:bg-accent/60",
        active && "bg-primary-soft/60 hover:bg-primary-soft/70",
      )}
    >
      {active && <span className="absolute inset-y-0 start-0 w-0.5 bg-primary" />}
      <span className="relative shrink-0">
        <Avatar name={c.contact.name} size={40} />
        <ChannelIcon channel={c.channel} size={16} className="absolute -end-0.5 -bottom-0.5 ring-2 ring-card" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className={cn("truncate text-[13.5px]", unread ? "font-bold text-foreground" : "font-semibold text-foreground/90")}>{l(c.contact.name)}</span>
          {(c.priority === "urgent" || c.priority === "high") && <PriorityIcon priority={c.priority} />}
          <span className={cn("ms-auto shrink-0 text-[11.5px] tabular", unread ? "font-semibold text-primary" : "text-subtle-foreground")}>{fmt.ago(c.lastMessageAt)}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          {showDrafts && c.aiDraft && c.state !== "resolved" ? (
            <span className="inline-flex min-w-0 items-center gap-1 truncate text-[12.5px] font-medium text-ai">
              <Sparkles className="size-3 shrink-0" /> {t("inbox.aiDraftPreview")}
            </span>
          ) : (
            <span className={cn("flex min-w-0 items-center gap-1 text-[12.5px]", unread ? "text-foreground" : "text-muted-foreground")}>
              {last?.kind === "note" && <StickyNote className="size-3 shrink-0" />}
              {last?.direction === "out" && <span className="shrink-0 text-subtle-foreground">{t("inbox.you")}:</span>}
              <span className="truncate" dir="auto">
                {last?.attachments?.length && !last.body ? "📎" : last?.body}
              </span>
            </span>
          )}
          {unread && <span className="ms-auto grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-primary px-1 text-[10.5px] font-bold text-primary-foreground tabular">{fmt.number(c.unread)}</span>}
        </span>
        <span className="mt-1.5 flex items-center gap-1.5 text-[11px] text-subtle-foreground">
          <StateDot state={c.state} />
          <span className="truncate">{t(`convState.${c.state}`)}</span>
          <span className="ms-auto shrink-0">
            {owner ? (
              <Tooltip content={l(owner.name)}>
                <span>
                  <Avatar name={owner.name} hue={owner.avatarHue} size={16} />
                </span>
              </Tooltip>
            ) : (
              <span className="rounded-full border border-dashed border-border-strong px-1.5 py-px text-[10.5px]">{t("inbox.unassigned")}</span>
            )}
          </span>
        </span>
      </span>
    </button>
  );
}

export function StateDot({ state }: { state: ConversationSummary["state"] }) {
  const color = { ai_pending: "var(--ai)", waiting_staff: "var(--warning)", waiting_patient: "var(--info)", resolved: "var(--success)" }[state];
  return <span className="size-1.5 shrink-0 rounded-full" style={{ background: color }} />;
}

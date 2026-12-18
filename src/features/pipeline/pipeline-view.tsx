"use client";

import { useClinicSettings } from "@/hooks/use-clinic-settings";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { AlarmClock, BellRing, CalendarCheck2, Clock3, Hourglass, Inbox, List, MessageCircle, Plus, Trophy, UserRound, XCircle } from "lucide-react";
import { PIPELINE_STAGES, type LeadSource, type LostReason, type PipelineStage, type Priority } from "@/types";
import type { LeadItem } from "@/types/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/display";
import { Avatar, Label, Skeleton, Switch, Tooltip } from "@/components/ui/primitives";
import { MultiFilter, SearchInput, SingleFilter, triggerCls, useDebouncedValue } from "@/components/shared/filters";
import { ErrorState } from "@/components/shared/states";
import { PriorityIcon, SourceIcon } from "@/components/shared/domain";
import { useLeads, useUpdateLeadStage } from "@/features/leads/api";
import { LeadRowMenu, LostDialog, useAssignableStaff } from "@/features/leads/lead-actions";
import { LeadDrawer } from "@/features/leads/lead-drawer";

type Column = PipelineStage | "lost";
const COLUMNS: Column[] = [...PIPELINE_STAGES, "lost"];
const SOURCES: LeadSource[] = ["whatsapp", "instagram", "facebook", "website", "google", "referral", "walk_in"];
const PRIORITIES: Priority[] = ["urgent", "high", "medium", "low"];
const PAGE = 30;
const DAY = 86_400_000;
const RECENT_DAYS = 30;

const PRIORITY_WEIGHT = { urgent: 4, high: 3, medium: 2, low: 1 } as const;

const STAGE_COLOR: Record<Column, string> = {
  new: "var(--info)",
  contacted: "var(--subtle-foreground)",
  qualified: "var(--chart-3)",
  booking_requested: "var(--warning)",
  booked: "var(--ai)",
  converted: "var(--success)",
  lost: "var(--danger)",
};

const columnOf = (l: Pick<LeadItem, "status" | "stage">): Column => (l.status === "lost" ? "lost" : l.stage);
const isOverdue = (l: LeadItem, now: number) =>
  !!l.followUpAt && new Date(l.followUpAt).getTime() < now && l.status === "open" && !["booked", "converted"].includes(l.stage);

/** pointer first (precise for mouse/touch), rect fallback for keyboard dragging */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  return hits.length ? hits : rectIntersection(args);
};

const stop = (e: React.SyntheticEvent) => e.stopPropagation();

type Override ={ stage: PipelineStage; status: LeadItem["status"] };

export function PipelineView() {
  const { t, l, fmt } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("lead");
  const show = useDialogs((s) => s.show);
  const { data: ref } = useReference();
  const staff = useAssignableStaff();
  const stageMutation = useUpdateLeadStage();

  // ----- filters -----
  const [search, setSearch] = React.useState("");
  const debounced = useDebouncedValue(search);
  const [sources, setSources] = React.useState<LeadSource[]>([]);
  const [assignee, setAssignee] = React.useState("");
  const [serviceId, setServiceId] = React.useState("");
  const [priorities, setPriorities] = React.useState<Priority[]>([]);
  const [overdueOnly, setOverdueOnly] = React.useState(false);
  const [compact, setCompact] = React.useState(false);
  const hasFilters = !!(debounced || sources.length || assignee || serviceId || priorities.length || overdueOnly);
  const clearFilters = () => {
    setSearch("");
    setSources([]);
    setAssignee("");
    setServiceId("");
    setPriorities([]);
    setOverdueOnly(false);
  };

  const { data, isLoading, isError, refetch } = useLeads({
    status: "all",
    search: debounced || undefined,
    sources,
    assignedTo: assignee || undefined,
    serviceId: serviceId || undefined,
    sort: { field: "createdAt", dir: "desc" },
    pageSize: 100_000,
  });

  // ----- optimistic stage overrides while a move is saving -----
  const [overrides, setOverrides] = React.useState<Record<string, Override>>({});
  const leads = React.useMemo(() => {
    const t0 = Date.now();
    return (data?.results ?? [])
      .filter((ld) => (!priorities.length || priorities.includes(ld.priority)) && (!overdueOnly || isOverdue(ld, t0)))
      .map((ld) => (overrides[ld.id] ? { ...ld, ...overrides[ld.id] } : ld));
  }, [data, overrides, priorities, overdueOnly]);

  const now = Date.now();
  const recentCutoff = now - RECENT_DAYS * DAY;

  const byColumn = React.useMemo(() => {
    const map = Object.fromEntries(COLUMNS.map((c) => [c, [] as LeadItem[]])) as Record<Column, LeadItem[]>;
    for (const ld of leads) {
      const col = columnOf(ld);
      // Closed columns only show recent activity, otherwise they'd hold the whole history
      if ((col === "converted" || col === "lost") && new Date(ld.convertedAt ?? ld.stageChangedAt).getTime() < recentCutoff) continue;
      map[col].push(ld);
    }
    for (const col of COLUMNS) {
      if (col === "converted" || col === "lost") map[col].sort((a, b) => b.stageChangedAt.localeCompare(a.stageChangedAt));
      else map[col].sort((a, b) => PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority] || b.createdAt.localeCompare(a.createdAt));
    }
    return map;
  }, [leads, recentCutoff]);

  /** Open lead whose follow-up date has passed */

  // ----- summary -----
  const staleDays = useClinicSettings().resolved.pipeline.staleDays;
  const summary = React.useMemo(() => {
    const open = leads.filter((ld) => ld.status === "open" && ld.stage !== "converted");
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const booked = leads.filter((ld) => ld.status === "open" && (ld.stage === "booked" || ld.stage === "converted") && new Date(ld.stageChangedAt) >= monthStart);
    const cutoff90 = now - 90 * DAY;
    const won = leads.filter((ld) => ld.status === "open" && ld.stage === "converted" && new Date(ld.convertedAt ?? ld.stageChangedAt).getTime() >= cutoff90).length;
    const lost = leads.filter((ld) => ld.status === "lost" && new Date(ld.stageChangedAt).getTime() >= cutoff90).length;
    const stale = open.filter((ld) => ld.stage !== "booked" && now - new Date(ld.lastContactAt ?? ld.createdAt).getTime() > staleDays * DAY);
    return {
      open: open.length,
      newCount: open.filter((ld) => ld.stage === "new").length,
      followUpsDue: open.filter((ld) => isOverdue(ld, now)).length,
      booked: booked.length,
      bookedConverted: booked.filter((ld) => ld.stage === "converted").length,
      winRate: won + lost ? won / (won + lost) : 0,
      stale: stale.length,
    };
  }, [leads, now, staleDays]);

  // ----- drawer -----
  const setOpenLead = (id: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set("lead", id);
    else next.delete("lead");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  // ----- moving -----
  const [lostLead, setLostLead] = React.useState<LeadItem | null>(null);

  const move = React.useCallback(
    async (lead: LeadItem, to: PipelineStage | "lost", opts: { lostReason?: LostReason; silent?: boolean } = {}) => {
      const prev: Override & { lostReason?: LostReason } = { stage: lead.stage, status: lead.status, lostReason: lead.lostReason };
      setOverrides((o) => ({ ...o, [lead.id]: to === "lost" ? { stage: lead.stage, status: "lost" } : { stage: to, status: "open" } }));
      try {
        await stageMutation.mutateAsync({ id: lead.id, stage: to, lostReason: opts.lostReason });
        if (opts.silent) return;
        const name = l(lead.name);
        const msg = lead.status === "lost" && to !== "lost" ? t("pipeline.reopened", { name, stage: t(`stages.${to}`) }) : t("pipeline.moved", { name, stage: t(`stages.${to}`) });
        toast.success(msg, {
          description: to === "converted" && !lead.patientId ? t("pipeline.convertedPatient") : undefined,
          duration: 8000,
          action: {
            label: t("pipeline.undo"),
            onClick: async () => {
              await move({ ...lead, stage: to === "lost" ? lead.stage : to, status: to === "lost" ? "lost" : "open" }, prev.status === "lost" ? "lost" : prev.stage, { lostReason: prev.lostReason, silent: true });
              toast(t("pipeline.undone"), { description: name });
            },
          },
        });
      } catch {
        toast.error(t("pipeline.failed"));
      } finally {
        setOverrides((o) => {
          const rest = { ...o };
          delete rest[lead.id];
          return rest;
        });
      }
    },
    [stageMutation, l, t],
  );

  // ----- dnd -----
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    // Space picks up / drops; Enter is kept for opening the card
    useSensor(KeyboardSensor, { keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] } }),
  );
  const [active, setActive] = React.useState<LeadItem | null>(null);
  const onDragStart = (e: DragStartEvent) => setActive((e.active.data.current?.lead as LeadItem) ?? null);
  const onDragEnd = (e: DragEndEvent) => {
    setActive(null);
    const lead = e.active.data.current?.lead as LeadItem | undefined;
    const to = e.over?.id as Column | undefined;
    if (!lead || !to || columnOf(lead) === to) return;
    if (to === "lost") setLostLead(lead);
    else void move(lead, to);
  };

  const staffOptions = [{ value: "unassigned", label: t("leads.filters.unassigned") }, ...staff.map((s) => ({ value: s.id, label: l(s.name) }))];

  return (
    <div className="mx-auto max-w-[1680px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("pipeline.title")}
        description={t("pipeline.subtitle")}
        actions={
          <>
            <Button asChild>
              <Link href="/leads">
                <List /> {t("nav.leads")}
              </Link>
            </Button>
            <Button variant="primary" onClick={() => show("lead")}>
              <Plus /> {t("leads.actions.new")}
            </Button>
          </>
        }
      />

      {/* Summary strip */}
      <Card className="scrollbar-thin flex overflow-x-auto">
        <SummaryTile icon={<Inbox />} label={t("pipeline.summary.open")} value={fmt.number(summary.open)} hint={t("pipeline.summary.openHint", { n: fmt.number(summary.newCount) })} loading={isLoading} />
        <SummaryTile icon={<BellRing />} label={t("pipeline.summary.followUps")} value={fmt.number(summary.followUpsDue)} hint={t("pipeline.summary.followUpsHint")} loading={isLoading} tone={summary.followUpsDue > 0 ? "warning" : undefined} />
        <SummaryTile icon={<CalendarCheck2 />} label={t("pipeline.summary.booked")} value={fmt.number(summary.booked)} hint={t("pipeline.summary.bookedHint", { n: fmt.number(summary.bookedConverted) })} loading={isLoading} />
        <SummaryTile icon={<Trophy />} label={t("pipeline.summary.conversion")} value={fmt.percent(summary.winRate * 100, 0)} hint={t("pipeline.summary.conversionHint")} loading={isLoading} />
        <SummaryTile
          icon={<Hourglass />}
          label={t("pipeline.summary.stale")}
          value={fmt.number(summary.stale)}
          hint={t("pipeline.summary.staleHint", { n: staleDays })}
          loading={isLoading}
          tone={summary.stale > 0 ? "warning" : undefined}
        />
      </Card>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder={t("leads.search")} className="w-full sm:w-72" />
        <MultiFilter
          label={t("leads.filters.source")}
          clearLabel={t("leads.filters.clear")}
          value={sources}
          onChange={setSources}
          options={SOURCES.map((s) => ({ value: s, label: <span className="inline-flex items-center gap-2"><SourceIcon source={s} size={16} />{t(`sources.${s}`)}</span> }))}
        />
        <SingleFilter label={t("leads.filters.assignee")} anyLabel={t("leads.filters.anyone")} value={assignee} onChange={setAssignee} options={staffOptions} />
        <SingleFilter label={t("leads.filters.service")} anyLabel={t("leads.filters.anyService")} value={serviceId} onChange={setServiceId} options={(ref?.services ?? []).map((s) => ({ value: s.id, label: l(s.name) }))} />
        <MultiFilter
          label={t("leads.drawer.priority")}
          clearLabel={t("leads.filters.clear")}
          value={priorities}
          onChange={setPriorities}
          options={PRIORITIES.map((p) => ({ value: p, label: <span className="inline-flex items-center gap-2"><PriorityIcon priority={p} />{t(`priority.${p}`)}</span> }))}
        />
        <button className={cn(triggerCls, "[&_svg]:size-3.5")} data-active={overdueOnly} aria-pressed={overdueOnly} onClick={() => setOverdueOnly((v) => !v)}>
          <AlarmClock /> {t("pipeline.overdueOnly")}
        </button>
        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            {t("leads.filters.clear")}
          </Button>
        )}
        <div className="ms-auto flex items-center gap-2">
          <Switch id="pl-compact" checked={compact} onCheckedChange={setCompact} />
          <Label htmlFor="pl-compact" className="cursor-pointer text-[12.5px] font-medium text-muted-foreground">
            {t("pipeline.compact")}
          </Label>
        </div>
      </div>

      {isError ? (
        <Card>
          <ErrorState onRetry={() => refetch()} />
        </Card>
      ) : (
        <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActive(null)}>
          <div className="scrollbar-thin -mx-3 flex snap-x gap-3 overflow-x-auto px-3 pb-3 sm:-mx-5 sm:px-5 lg:-mx-6 lg:px-6">
            {COLUMNS.map((col) => (
              <BoardColumn
                key={col}
                column={col}
                leads={byColumn[col]}
                loading={isLoading}
                dragging={!!active}
                draggingFrom={active ? columnOf(active) : null}
                overdue={col === "lost" || col === "converted" ? 0 : byColumn[col].filter(isOverdue).length}
                compact={compact}
                activeId={openId}
                onOpen={setOpenLead}
              />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>{active ? <LeadCardBody lead={active} compact={compact} overlay /> : null}</DragOverlay>
        </DndContext>
      )}
      <p className="text-[12px] text-subtle-foreground">{t("pipeline.dragHint")}</p>

      <LostDialog lead={lostLead} open={!!lostLead} onOpenChange={(o) => !o && setLostLead(null)} />
      <LeadDrawer leadId={openId} onClose={() => setOpenLead(null)} />
    </div>
  );
}

function SummaryTile({
  icon,
  label,
  value,
  hint,
  title,
  loading,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
  title?: string;
  loading?: boolean;
  tone?: "warning";
}) {
  return (
    <div className="flex min-w-[168px] flex-1 items-center gap-3 border-e border-border px-4 py-3 last:border-e-0">
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4", tone === "warning" && "bg-warning-soft text-warning")}>{icon}</span>
      <div className="min-w-0">
        <div className="truncate text-[12px] font-medium text-muted-foreground">{label}</div>
        {loading ? (
          <Skeleton className="my-1 h-5 w-16" />
        ) : (
          <div className="truncate text-[18px] leading-tight font-bold tracking-tight whitespace-nowrap text-foreground tabular" title={title}>
            {value}
          </div>
        )}
        <div className="truncate text-[11px] text-subtle-foreground" title={hint}>{hint}</div>
      </div>
    </div>
  );
}

function BoardColumn({
  column,
  leads,
  loading,
  dragging,
  draggingFrom,
  overdue,
  compact,
  activeId,
  onOpen,
}: {
  column: Column;
  leads: LeadItem[];
  loading: boolean;
  dragging: boolean;
  draggingFrom: Column | null;
  /** Open leads in this column past their follow-up date */
  overdue: number;
  compact: boolean;
  activeId: string | null;
  onOpen: (id: string) => void;
}) {
  const { t, fmt } = useI18n();
  const { setNodeRef, isOver } = useDroppable({ id: column });
  const show = useDialogs((s) => s.show);
  const [limit, setLimit] = React.useState(PAGE);
  const isLost = column === "lost";
  const closed = isLost || column === "converted";
  const canDrop = dragging && draggingFrom !== column;
  const visible = leads.slice(0, limit);

  return (
    <section
      ref={setNodeRef}
      aria-label={t(`stages.${column}`)}
      className={cn(
        "flex w-[284px] shrink-0 snap-start flex-col rounded-xl border bg-muted/60 transition-colors",
        isLost ? "border-dashed border-border-strong bg-transparent" : "border-border",
        canDrop && "border-primary/40",
        isOver && canDrop && (isLost ? "border-danger bg-danger-soft/60" : "border-primary bg-primary-soft/60"),
      )}
    >
      <header className="flex items-center gap-2 px-3 pt-3 pb-2">
        <span className="size-2 shrink-0 rounded-full" style={{ background: STAGE_COLOR[column] }} />
        <h2 className="truncate text-[13px] font-bold text-foreground">{isLost ? t("pipeline.lostColumn") : t(`stages.${column}`)}</h2>
        <span className="rounded-full bg-card px-1.5 py-px text-[11.5px] font-semibold text-muted-foreground tabular shadow-[inset_0_0_0_1px_var(--border)]">{loading ? "…" : fmt.number(leads.length)}</span>
        <span className="ms-auto truncate text-[11.5px] text-subtle-foreground tabular">
          {closed ? t("pipeline.recent") : overdue > 0 ? <span className="text-warning">{t("pipeline.columnOverdue", { n: fmt.number(overdue) })}</span> : ""}
        </span>
        {!isLost && (
          <Tooltip content={t("pipeline.addHere", { stage: t(`stages.${column}`) })}>
            <Button variant="ghost" size="icon-xs" className="-me-1 shrink-0" aria-label={t("pipeline.addHere", { stage: t(`stages.${column}`) })} onClick={() => show("lead", { stage: column })}>
              <Plus />
            </Button>
          </Tooltip>
        )}
      </header>
      {/* stage accent */}
      <div className="mx-3 h-0.5 rounded-full opacity-70" style={{ background: STAGE_COLOR[column] }} />

      <div className="scrollbar-thin flex max-h-[calc(100dvh-360px)] min-h-[380px] flex-1 flex-col gap-2 overflow-y-auto p-2">
        {loading ? (
          Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-[104px] w-full rounded-lg" />)
        ) : (
          <>
            {isLost && dragging && (
              <div className={cn("grid place-items-center rounded-lg border border-dashed border-danger/50 px-3 py-6 text-center text-[12px] font-medium text-danger", isOver && "bg-card")}>
                <XCircle className="mb-1 size-4" />
                {t("pipeline.dropLost")}
              </div>
            )}
            {visible.map((ld) => (
              <DraggableCard key={ld.id} lead={ld} compact={compact} active={activeId === ld.id} onOpen={() => onOpen(ld.id)} />
            ))}
            {leads.length === 0 && !(isLost && dragging) && (
              <div className={cn("grid flex-1 place-items-center rounded-lg border border-dashed border-border px-3 py-8 text-center text-[12px] text-subtle-foreground", canDrop && "border-primary/40 text-primary")}>
                {canDrop ? t("pipeline.dropHere") : t("pipeline.empty")}
              </div>
            )}
            {leads.length > limit && (
              <Button variant="ghost" size="sm" className="w-full" onClick={() => setLimit((n) => n + PAGE)}>
                {t("pipeline.showMore", { n: fmt.number(Math.min(PAGE, leads.length - limit)) })}
              </Button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function DraggableCard({ lead, compact, active, onOpen }: { lead: LeadItem; compact: boolean; active: boolean; onOpen: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: lead.id, data: { lead } });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={onOpen}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (e.key === "Enter" && !isDragging) onOpen();
      }}
      className={cn("touch-manipulation rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring", isDragging && "opacity-35")}
    >
      <LeadCardBody lead={lead} compact={compact} active={active} />
    </div>
  );
}

function LeadCardBody({ lead, compact, active, overlay }: { lead: LeadItem; compact: boolean; active?: boolean; overlay?: boolean }) {
  const { t, l, fmt } = useI18n();
  const { staffById } = useReference();
  const owner = lead.assignedTo ? staffById.get(lead.assignedTo) : undefined;
  const now = Date.now();
  const overdue = isOverdue(lead, now);
  const days = Math.floor((now - new Date(lead.stageChangedAt).getTime()) / DAY);
  const isLost = lead.status === "lost";

  return (
    <article
      className={cn(
        "group cursor-grab rounded-lg border border-border bg-card p-3 shadow-card transition-[box-shadow,border-color] select-none hover:border-border-strong active:cursor-grabbing",
        active && "border-primary ring-1 ring-primary",
        overlay && "w-[268px] rotate-[1.5deg] cursor-grabbing border-primary/50 shadow-xl",
        isLost && "bg-card/70",
      )}
    >
      <div className="flex items-start gap-2">
        <Avatar name={lead.name} size={26} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className={cn("truncate text-[13px] font-semibold text-foreground", isLost && "text-muted-foreground")}>{l(lead.name)}</span>
            <PriorityIcon priority={lead.priority} />
          </div>
          <div className="truncate text-[12px] text-muted-foreground">{l(lead.serviceName)}</div>
        </div>
        {!overlay && (
          // Isolate the menu (and the dialogs it portals) from the card's drag + click handlers
          <span
            className="-me-1 -mt-1 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100"
            onPointerDown={stop}
            onMouseDown={stop}
            onTouchStart={stop}
            onKeyDown={stop}
            onClick={stop}
          >
            <LeadRowMenu lead={lead} />
          </span>
        )}
      </div>

      <div className="mt-2.5 flex items-center gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <SourceIcon source={lead.source} size={15} />
          <span className="truncate">{t(`sources.${lead.source}`)}</span>
        </span>
        {overdue && (
          <Tooltip content={fmt.dateTime(lead.followUpAt!)}>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-danger-soft px-1.5 py-px text-[11px] font-semibold text-danger">
              <AlarmClock className="size-3" /> {fmt.relative(lead.followUpAt!)}
            </span>
          </Tooltip>
        )}
        <span className="ms-auto shrink-0">
          {owner ? (
            <Tooltip content={l(owner.name)}>
              <span>
                <Avatar name={owner.name} hue={owner.avatarHue} size={20} />
              </span>
            </Tooltip>
          ) : (
            <Tooltip content={t("common.unassigned")}>
              <span className="grid size-5 place-items-center rounded-full border border-dashed border-border-strong text-subtle-foreground">
                <UserRound className="size-3" />
              </span>
            </Tooltip>
          )}
        </span>
      </div>

      {!compact && (
        <>
          {lead.tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1">
              {lead.tags.slice(0, 2).map((tag) => (
                <span key={tag} className="max-w-full truncate rounded bg-muted px-1.5 py-px text-[10.5px] font-medium text-muted-foreground">
                  {tag}
                </span>
              ))}
              {lead.tags.length > 2 && <span className="px-0.5 text-[10.5px] text-subtle-foreground">+{fmt.number(lead.tags.length - 2)}</span>}
            </div>
          )}
          <div className="mt-2.5 flex items-center gap-3 border-t border-border pt-2 text-[11px] text-subtle-foreground tabular">
            <Tooltip content={`${t("leads.columns.created")}: ${fmt.dateTime(lead.createdAt)}`}>
              <span className="inline-flex items-center gap-1">
                <Clock3 className="size-3" /> {fmt.dateShort(lead.createdAt)}
              </span>
            </Tooltip>
            <Tooltip content={`${t("leads.columns.lastContact")}: ${lead.lastContactAt ? fmt.dateTime(lead.lastContactAt) : t("leads.never")}`}>
              <span className="inline-flex min-w-0 items-center gap-1">
                <MessageCircle className="size-3 shrink-0" /> <span className="truncate">{lead.lastContactAt ? fmt.ago(lead.lastContactAt) : t("leads.never")}</span>
              </span>
            </Tooltip>
            <span className="ms-auto shrink-0">{days <= 0 ? t("pipeline.today") : t("pipeline.inStage", { n: fmt.number(days) })}</span>
          </div>
        </>
      )}
    </article>
  );
}

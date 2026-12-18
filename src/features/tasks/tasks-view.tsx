"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlarmClock, ArrowUpRight, Check, CheckCheck, CheckSquare, MoreHorizontal, Pencil, Plus, RotateCcw, UserRound } from "lucide-react";
import type { Priority, TaskCategory } from "@/types";
import type { TaskItem, TaskView } from "@/types/api";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/display";
import { Avatar, Checkbox, Skeleton, Tooltip } from "@/components/ui/primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/overlays";
import { BulkBar, Pagination, Table, Td, Th } from "@/components/tables/table";
import { MultiFilter, SearchInput, SingleFilter, useDebouncedValue } from "@/components/shared/filters";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { PersonChip, PriorityIcon } from "@/components/shared/domain";
import { useAssignableStaff } from "@/features/leads/lead-actions";
import { useBulkUpdateTasks, useTaskCounts, useTaskList, useUpdateTask } from "./api";
import { TASK_CATEGORIES, TASK_PRIORITIES } from "./task-dialog";

const VIEWS: TaskView[] = ["all", "mine", "today", "upcoming", "overdue", "completed"];
const PAGE_SIZE = 25;

const titleOf = (task: TaskItem, locale: string) => (locale === "ar" && task.titleAr ? task.titleAr : task.title);
const relatedHref = (task: TaskItem) => (task.patientId ? `/patients/${task.patientId}?tab=tasks` : task.leadId ? `/leads?lead=${task.leadId}` : null);

function useTaskActions() {
  const { t, l, locale } = useI18n();
  const { staffById } = useReference();
  const update = useUpdateTask();
  return {
    pending: update.isPending,
    toggle: async (task: TaskItem) => {
      const done = task.status === "done";
      await update.mutateAsync({ id: task.id, patch: { status: done ? "open" : "done" } });
      toast.success(done ? t("tasks.reopened") : t("tasks.completed"), {
        description: titleOf(task, locale),
        action: done ? undefined : { label: t("pipeline.undo"), onClick: () => update.mutate({ id: task.id, patch: { status: "open" } }) },
      });
    },
    reassign: async (task: TaskItem, staffId: string) => {
      await update.mutateAsync({ id: task.id, patch: { assignedTo: staffId } });
      toast.success(t("tasks.reassignedTo", { name: l(staffById.get(staffId)?.name) }), { description: titleOf(task, locale) });
    },
  };
}

export function TasksView() {
  const { t, l, fmt } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const show = useDialogs((s) => s.show);
  const { staffById } = useReference();
  const staff = useAssignableStaff();

  const view = (VIEWS.includes(params.get("view") as TaskView) ? params.get("view") : "all") as TaskView;
  const openId = params.get("task");
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const [search, setSearch] = React.useState("");
  const debounced = useDebouncedValue(search);
  const [assignee, setAssignee] = React.useState("");
  const [categories, setCategories] = React.useState<TaskCategory[]>([]);
  const [priorities, setPriorities] = React.useState<Priority[]>([]);
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());

  const { data, isLoading, isError, refetch, isFetching } = useTaskList({ view, search: debounced || undefined, assignedTo: assignee || undefined, categories, priorities, page, pageSize: PAGE_SIZE });
  const counts = useTaskCounts();
  const filterKey = JSON.stringify([view, debounced, assignee, categories, priorities]);
  React.useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [filterKey]);

  const rows = data?.results ?? [];
  const hasFilters = !!(debounced || assignee || categories.length || priorities.length);
  const clearFilters = () => {
    setSearch("");
    setAssignee("");
    setCategories([]);
    setPriorities([]);
  };

  // Detail modal: from the current page, or fetched (deep links from notifications)
  const fromPage = rows.find((x) => x.id === openId);
  const fallback = useQuery({ queryKey: ["tasks", "all-for-detail"], queryFn: () => api.getTasks({}), enabled: !!openId && !fromPage && !isLoading });
  const openTask = fromPage ?? fallback.data?.find((x) => x.id === openId) ?? null;

  const bulk = useBulkUpdateTasks();
  const ids = [...selected];
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const someOnPage = rows.some((r) => selected.has(r.id));
  const toggleAll = () => {
    const next = new Set(selected);
    if (allOnPage) rows.forEach((r) => next.delete(r.id));
    else rows.forEach((r) => next.add(r.id));
    setSelected(next);
  };
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const doBulk = async (patch: { status?: "open" | "done"; assignedTo?: string }) => {
    const r = await bulk.mutateAsync({ ids, patch });
    toast.success(
      patch.assignedTo
        ? t("tasks.bulk.reassigned", { n: fmt.number(r.updated), name: l(staffById.get(patch.assignedTo)?.name) })
        : patch.status === "done"
          ? t("tasks.bulk.done", { n: fmt.number(r.updated) })
          : t("tasks.bulk.reopened", { n: fmt.number(r.updated) }),
    );
    setSelected(new Set());
  };

  const c = counts.data;
  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("tasks.title")}
        description={c ? t("tasks.subtitle", { open: fmt.number(c.all), overdue: fmt.number(c.overdue), today: fmt.number(c.today) }) : undefined}
        actions={
          <Button variant="primary" onClick={() => show("task")}>
            <Plus /> {t("tasks.actions.new")}
          </Button>
        }
      />

      {/* Views */}
      <div className="scrollbar-thin -mx-1 flex gap-1 overflow-x-auto px-1">
        {VIEWS.map((v) => (
          <button
            key={v}
            onClick={() => setParam("view", v === "all" ? null : v)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-[13px] font-semibold transition-colors",
              view === v ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {t(`tasks.views.${v}`)}
            {c && (
              <span
                className={cn(
                  "rounded-full px-1.5 text-[11px] tabular",
                  view === v ? "bg-white/20" : v === "overdue" && c.overdue > 0 ? "bg-danger-soft text-danger" : "bg-muted",
                )}
              >
                {fmt.number(c[v])}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder={t("tasks.search")} className="w-full sm:w-80" />
        {view !== "mine" && (
          <SingleFilter label={t("tasks.filters.assignee")} anyLabel={t("tasks.filters.anyone")} value={assignee} onChange={setAssignee} options={staff.map((s) => ({ value: s.id, label: l(s.name) }))} />
        )}
        <MultiFilter label={t("tasks.filters.category")} clearLabel={t("leads.filters.clear")} value={categories} onChange={setCategories} options={TASK_CATEGORIES.map((x) => ({ value: x, label: t(`taskCategory.${x}`) }))} />
        <MultiFilter
          label={t("tasks.filters.priority")}
          clearLabel={t("leads.filters.clear")}
          value={priorities}
          onChange={setPriorities}
          options={TASK_PRIORITIES.map((p) => ({ value: p, label: <span className="inline-flex items-center gap-2"><PriorityIcon priority={p} />{t(`priority.${p}`)}</span> }))}
        />
        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            {t("leads.filters.clear")}
          </Button>
        )}
      </div>

      <Card className={cn("overflow-hidden transition-opacity", isFetching && !isLoading && "opacity-80")}>
        {isError ? (
          <ErrorState onRetry={() => refetch()} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th className="w-10 pe-0">
                    <Checkbox checked={allOnPage ? true : someOnPage ? "indeterminate" : false} onCheckedChange={toggleAll} aria-label={t("table.selectAll")} />
                  </Th>
                  <Th className="w-8 px-0" aria-label={t("tasks.actions.markDone")} />
                  <Th>{t("tasks.columns.task")}</Th>
                  <Th>{t("tasks.columns.category")}</Th>
                  <Th>{t("tasks.columns.assignee")}</Th>
                  <Th>{t("tasks.columns.due")}</Th>
                  <Th className="w-10" aria-label={t("tasks.columns.priority")} />
                  <Th className="w-10" aria-label={t("table.actions")} />
                </tr>
              </thead>
              <tbody>
                {isLoading
                  ? Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i}>
                        {Array.from({ length: 8 }).map((__, j) => (
                          <Td key={j}>
                            <Skeleton className={cn("h-4", j === 2 ? "w-56" : j < 2 ? "w-4" : "w-20")} />
                          </Td>
                        ))}
                      </tr>
                    ))
                  : rows.map((task) => <TaskRow key={task.id} task={task} selected={selected.has(task.id)} onToggle={() => toggle(task.id)} onOpen={() => setParam("task", task.id)} />)}
              </tbody>
            </Table>
            {!isLoading && rows.length === 0 && (
              <EmptyState
                icon={<CheckSquare />}
                title={!hasFilters && (view === "overdue" || view === "today" || view === "mine") ? t("tasks.empty.allDone") : t("tasks.empty.title")}
                hint={t("tasks.empty.hint")}
                action={hasFilters ? <Button size="sm" onClick={clearFilters}>{t("tasks.empty.clear")}</Button> : undefined}
              />
            )}
            {!!data && data.count > 0 && <Pagination page={page} pageSize={PAGE_SIZE} total={data.count} onPage={setPage} />}
          </>
        )}
      </Card>

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        {view === "completed" ? (
          <Button size="sm" variant="ghost" onClick={() => doBulk({ status: "open" })}>
            <RotateCcw /> {t("tasks.actions.reopen")}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => doBulk({ status: "done" })}>
            <CheckCheck /> {t("tasks.actions.markDone")}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              <UserRound /> {t("tasks.actions.reassign")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" side="top" className="w-56">
            {staff.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => doBulk({ assignedTo: s.id })}>
                <Avatar name={s.name} hue={s.avatarHue} size={18} /> {l(s.name)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </BulkBar>

      <TaskDetailDialog task={openId ? openTask : null} onClose={() => setParam("task", null)} />
    </div>
  );
}

/* ---------------- row ---------------- */
function TaskRow({ task, selected, onToggle, onOpen }: { task: TaskItem; selected: boolean; onToggle: () => void; onOpen: () => void }) {
  const { t, l, fmt, locale } = useI18n();
  const { staffById } = useReference();
  const act = useTaskActions();
  const owner = staffById.get(task.assignedTo);
  const done = task.status === "done";
  const href = relatedHref(task);
  const dueToday = new Date(task.dueAt).toDateString() === new Date().toDateString();
  return (
    <tr onClick={onOpen} className={cn("group cursor-pointer transition-colors hover:bg-accent/50", selected && "bg-primary-soft/50", task.overdue && !selected && "bg-danger-soft/25")}>
      <Td className="w-10 pe-0" onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={selected} onCheckedChange={onToggle} aria-label={t("table.selectRow")} />
      </Td>
      <Td className="w-8 px-0" onClick={(e) => e.stopPropagation()}>
        <Tooltip content={done ? t("tasks.actions.reopen") : t("tasks.actions.complete")}>
          <button
            onClick={() => act.toggle(task)}
            disabled={act.pending}
            className={cn("grid size-5 place-items-center rounded-full border-2 transition-colors", done ? "border-success bg-success text-white" : "border-border-strong hover:border-success hover:bg-success-soft")}
            aria-label={done ? t("tasks.actions.reopen") : t("tasks.actions.complete")}
          >
            {done && <Check className="size-3" strokeWidth={3} />}
          </button>
        </Tooltip>
      </Td>
      <Td className="max-w-[420px]">
        <div className={cn("truncate font-semibold text-foreground", done && "text-subtle-foreground line-through")}>{titleOf(task, locale)}</div>
        {task.subject && (
          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <Avatar name={task.subject.name} size={16} />
            {href ? (
              <Link href={href} onClick={(e) => e.stopPropagation()} className="truncate hover:text-foreground hover:underline">
                {l(task.subject.name)}
              </Link>
            ) : (
              <span className="truncate">{l(task.subject.name)}</span>
            )}
          </div>
        )}
      </Td>
      <Td>
        <Badge tone="outline">{t(`taskCategory.${task.category}`)}</Badge>
      </Td>
      <Td>{owner ? <PersonChip name={l(owner.name)} hue={owner.avatarHue} /> : "—"}</Td>
      <Td>
        <Tooltip content={fmt.dateTime(task.dueAt)}>
          <span className={cn("inline-flex items-center gap-1 tabular", task.overdue ? "font-semibold text-danger" : dueToday && !done ? "font-semibold text-foreground" : "text-muted-foreground")}>
            {task.overdue && <AlarmClock className="size-3.5" />}
            {done && task.completedAt ? t("tasks.completedAt", { when: fmt.relative(task.completedAt) }) : task.overdue ? t("tasks.overdueBy", { when: fmt.relative(task.dueAt) }) : fmt.relative(task.dueAt)}
          </span>
        </Tooltip>
      </Td>
      <Td className="w-10">
        <PriorityIcon priority={task.priority} />
      </Td>
      <Td className="w-10 text-end" onClick={(e) => e.stopPropagation()}>
        <span className="opacity-60 group-hover:opacity-100">
          <TaskMenu task={task} />
        </span>
      </Td>
    </tr>
  );
}

function TaskMenu({ task, trigger }: { task: TaskItem; trigger?: React.ReactNode }) {
  const { t, l } = useI18n();
  const show = useDialogs((s) => s.show);
  const router = useRouter();
  const staff = useAssignableStaff();
  const act = useTaskActions();
  const href = relatedHref(task);
  const done = task.status === "done";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {trigger ?? (
          <Button variant="ghost" size="icon-sm" aria-label={t("table.actions")}>
            <MoreHorizontal />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => act.toggle(task)}>
          {done ? <RotateCcw /> : <Check />} {done ? t("tasks.actions.reopen") : t("tasks.actions.complete")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => show("task", { task })}>
          <Pencil /> {t("tasks.actions.edit")}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <UserRound /> {t("tasks.actions.reassign")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-56">
            <DropdownMenuRadioGroup value={task.assignedTo} onValueChange={(v) => act.reassign(task, v)}>
              {staff.map((s) => (
                <DropdownMenuRadioItem key={s.id} value={s.id}>
                  <Avatar name={s.name} hue={s.avatarHue} size={18} />
                  <span className="truncate">{l(s.name)}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {href && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => router.push(href)}>
              <ArrowUpRight className="rtl:-scale-x-100" /> {t("tasks.actions.openRelated")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ---------------- detail ---------------- */
function TaskDetailDialog({ task, onClose }: { task: TaskItem | null; onClose: () => void }) {
  const { t, l, fmt, locale } = useI18n();
  const { staffById } = useReference();
  const show = useDialogs((s) => s.show);
  const staff = useAssignableStaff();
  const act = useTaskActions();
  if (!task) return null;
  const done = task.status === "done";
  const owner = staffById.get(task.assignedTo);
  const href = relatedHref(task);


  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="md">
        <DialogHeader icon={<CheckSquare className="size-4" />} title={t("tasks.detail.title")} description={t(`taskCategory.${task.category}`)} />
        <DialogBody className="space-y-3">
          <div className="flex items-start gap-3">
            <h3 className={cn("min-w-0 flex-1 text-[16px] leading-snug font-bold", done && "text-subtle-foreground line-through")}>{titleOf(task, locale)}</h3>
            <PriorityIcon priority={task.priority} withLabel />
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone={done ? "success" : task.overdue ? "danger" : "info"}>{done ? t("tasks.detail.done") : task.overdue ? t("common.overdue") : t("tasks.detail.open")}</Badge>
            <Badge tone="outline">{t(`taskCategory.${task.category}`)}</Badge>
          </div>
          <div className="divide-y divide-border">
            <TaskDetailRow label={t("tasks.detail.related")}>
              {task.subject ? (
                href ? (
                  <Link href={href} onClick={onClose} className="inline-flex items-center gap-2 hover:underline">
                    <Avatar name={task.subject.name} size={20} /> {l(task.subject.name)}
                    <ArrowUpRight className="size-3.5 text-muted-foreground rtl:-scale-x-100" />
                  </Link>
                ) : (
                  l(task.subject.name)
                )
              ) : (
                <span className="font-normal text-subtle-foreground">{t("tasks.detail.none")}</span>
              )}
            </TaskDetailRow>
            <TaskDetailRow label={t("tasks.columns.assignee")}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="inline-flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-accent">
                    {owner ? <PersonChip name={l(owner.name)} hue={owner.avatarHue} /> : "—"}
                    <Pencil className="size-3 text-subtle-foreground" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  <DropdownMenuRadioGroup value={task.assignedTo} onValueChange={(v) => act.reassign(task, v)}>
                    {staff.map((s) => (
                      <DropdownMenuRadioItem key={s.id} value={s.id}>
                        <Avatar name={s.name} hue={s.avatarHue} size={18} />
                        <span className="truncate">{l(s.name)}</span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </TaskDetailRow>
            <TaskDetailRow label={t("tasks.detail.due")}>
              <span className={cn("tabular", task.overdue && "text-danger")}>
                {fmt.dateTime(task.dueAt)} · {fmt.relative(task.dueAt)}
              </span>
            </TaskDetailRow>
            <TaskDetailRow label={t("tasks.detail.created")}>
              <span className="font-normal tabular">{fmt.dateTime(task.createdAt)}</span>
            </TaskDetailRow>
            {done && task.completedAt && (
              <TaskDetailRow label={t("tasks.detail.completed")}>
                <span className="font-normal tabular">{fmt.dateTime(task.completedAt)}</span>
              </TaskDetailRow>
            )}
          </div>
        </DialogBody>
        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            onClick={() => {
              onClose();
              show("task", { task });
            }}
          >
            <Pencil /> {t("tasks.actions.edit")}
          </Button>
          <Button variant={done ? "secondary" : "primary"} disabled={act.pending} onClick={() => act.toggle(task).then(onClose)}>
            {done ? <RotateCcw /> : <Check />} {done ? t("tasks.actions.reopen") : t("tasks.actions.complete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Label/value row (module level so React keeps it mounted between renders). */
function TaskDetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-2.5 text-[13px]">
      <div className="w-28 shrink-0 text-muted-foreground">{label}</div>
      <div className="min-w-0 flex-1 font-medium">{children}</div>
    </div>
  );
}

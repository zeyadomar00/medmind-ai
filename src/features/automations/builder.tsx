"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowDown, ArrowLeft, ArrowUp, Info, Loader2, Play, Plus, Save, Trash2, X } from "lucide-react";
import {
  PIPELINE_STAGES,
  type AutomationAction,
  type AutomationActionType,
  type AutomationCondition,
  type AutomationTrigger,
  type AutomationTriggerType,
  type ConditionField,
  type LocalizedText,
} from "@/types";
import type { AutomationRunItem } from "@/types/api";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/display";
import { Input, Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/overlays";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Pagination, Table, Td, Th } from "@/components/tables/table";
import { useDebouncedValue } from "@/components/shared/filters";
import { TASK_CATEGORIES, TASK_PRIORITIES } from "@/features/tasks/task-dialog";
import { useAssignableStaff } from "@/features/leads/lead-actions";
import { useAutomation, useAutomationRuns, useDeleteAutomation, useRunAutomation, useSaveAutomation } from "./api";
import { ACTION_ICON, TRIGGER_ICON, isEventTrigger, useDescribe } from "./describe";
import { automationName, useCanEditAutomations } from "./automations-view";

const TRIGGERS: AutomationTriggerType[] = ["lead_created", "lead_no_booking", "appointment_upcoming", "appointment_completed", "patient_inactive"];
const FIELDS: ConditionField[] = ["source", "branchId", "serviceId", "priority", "patientStatus", "tag"];
const ACTIONS: AutomationActionType[] = ["assign_staff", "create_task", "send_message", "add_tag", "move_stage", "add_to_campaign"];
const SOURCES = ["whatsapp", "instagram", "facebook", "website", "google", "referral", "walk_in"] as const;

interface Draft {
  name: string;
  description?: LocalizedText;
  enabled: boolean;
  trigger: AutomationTrigger;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
}

const defaultTrigger = (type: AutomationTriggerType): AutomationTrigger =>
  type === "lead_no_booking" ? { type, hours: 24 } : type === "appointment_upcoming" ? { type, hours: 24 } : type === "patient_inactive" ? { type, days: 90 } : { type };

const defaultAction = (type: AutomationActionType): AutomationAction => {
  switch (type) {
    case "assign_staff": return { type, staffId: "round_robin" };
    case "create_task": return { type, title: "Follow up with {name}", category: "follow_up", dueInHours: 24, priority: "medium", assignee: "owner" };
    case "send_message": return { type, channel: "whatsapp", template: "reminder" };
    case "add_tag": return { type, tag: "" };
    case "move_stage": return { type, stage: "contacted" };
    case "add_to_campaign": return { type, campaign: "" };
  }
};

/* Small labelled select */
function Pick<T extends string>({ value, onChange, options, className, disabled }: { value: T; onChange: (v: T) => void; options: { value: T; label: React.ReactNode }[]; className?: string; disabled?: boolean }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
      <SelectTrigger className={cn("h-9", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function AutomationBuilder({ id }: { id: string }) {
  const isNew = id === "new";
  const { data, isLoading, isError, refetch } = useAutomation(isNew ? null : id);
  if (!isNew && isLoading)
    return (
      <div className="mx-auto max-w-[1280px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  if (!isNew && (isError || !data))
    return (
      <div className="mx-auto max-w-[1280px] px-3 py-5">
        <Card>
          <ErrorState onRetry={() => refetch()} />
        </Card>
      </div>
    );
  return <BuilderBody key={id} id={isNew ? null : id} initial={data ?? null} />;
}

function BuilderBody({ id, initial }: { id: string | null; initial: (Draft & { nameAr?: string; stats?: { runs30d: number } }) | null }) {
  const { t, fmt, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const canEdit = useCanEditAutomations();
  const save = useSaveAutomation();
  const run = useRunAutomation();
  const del = useDeleteAutomation();
  const d = useDescribe();
  const [delOpen, setDelOpen] = React.useState(false);

  const [draft, setDraft] = React.useState<Draft>(() =>
    initial
      ? { name: automationName(initial, locale), description: initial.description, enabled: initial.enabled, trigger: initial.trigger, conditions: initial.conditions, actions: initial.actions }
      : { name: "", enabled: true, trigger: { type: "lead_created" }, conditions: [], actions: [defaultAction("create_task")] },
  );
  const [original, setOriginal] = React.useState(() => JSON.stringify(draft));
  const dirty = JSON.stringify(draft) !== original;
  const patch = (p: Partial<Draft>) => setDraft((x) => ({ ...x, ...p }));

  const tab = params.get("tab") === "history" && id ? "history" : "builder";
  const setTab = (v: string) => {
    const next = new URLSearchParams(params.toString());
    if (v === "history") next.set("tab", "history");
    else next.delete("tab");
    router.replace(next.toString() ? `${pathname}?${next}` : pathname, { scroll: false });
  };

  // Live "how many records match now" (dry run)
  const probe = useDebouncedValue(JSON.stringify({ trigger: draft.trigger, conditions: draft.conditions.filter((c) => c.value) }), 400);
  const preview = useQuery({ queryKey: ["automations", "preview", id, probe], queryFn: () => api.previewAutomation(JSON.parse(probe), id ?? undefined) });

  const onSave = async () => {
    if (!draft.name.trim()) return toast.error(t("automations.builder.namePlaceholder"));
    if (!draft.actions.length) return toast.error(t("automations.builder.noActions"));
    const nameUnchanged = initial && draft.name === automationName(initial, locale);
    const input = { ...draft, conditions: draft.conditions.filter((c) => c.value), ...(nameUnchanged ? { name: undefined } : {}) };
    if (nameUnchanged) delete (input as Partial<Draft>).name;
    const saved = await save.mutateAsync({ id: id ?? undefined, input });
    setOriginal(JSON.stringify(draft));
    toast.success(id ? t("automations.builder.saved") : t("automations.builder.created"), { description: draft.name });
    if (!id) router.replace(`/automations/${saved.id}`);
  };
  const runNow = async () => {
    if (!id) return;
    const r = await run.mutateAsync(id);
    toast.success(r.executed ? t("automations.builder.runDone", { n: fmt.number(r.executed) }) : t("automations.builder.runNone"));
    if (r.executed) setTab("history");
  };

  const event = isEventTrigger(draft.trigger.type);
  const hasSend = draft.actions.some((a) => a.type === "send_message");
  const ro = !canEdit;

  return (
    <div className="mx-auto max-w-[1280px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <Link href="/automations" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5 rtl:-scale-x-100" /> {t("automations.builder.back")}
      </Link>

      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={draft.name}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder={t("automations.builder.namePlaceholder")}
          aria-label={t("automations.builder.name")}
          disabled={ro}
          className="h-11 min-w-0 flex-1 border-transparent bg-transparent px-1 text-[22px] font-bold shadow-none hover:border-border focus-visible:border-input sm:max-w-xl"
        />
        <label className="inline-flex items-center gap-2 text-[13px] font-medium">
          <Switch checked={draft.enabled} onCheckedChange={(v) => patch({ enabled: v })} disabled={ro} />
          {draft.enabled ? t("automations.active") : t("automations.paused")}
        </label>
        {id && !event && canEdit && (
          <Button onClick={runNow} disabled={run.isPending || dirty || !draft.enabled}>
            {run.isPending ? <Loader2 className="animate-spin" /> : <Play />} {t("automations.builder.runNow")}
          </Button>
        )}
        {id && canEdit && (
          <Button variant="ghost" size="icon-sm" className="text-danger hover:text-danger" aria-label={t("common.delete")} onClick={() => setDelOpen(true)}>
            <Trash2 />
          </Button>
        )}
        {canEdit && (
          <Button variant="primary" onClick={onSave} disabled={save.isPending || (!!id && !dirty)}>
            {save.isPending ? <Loader2 className="animate-spin" /> : <Save />} {id ? t("automations.builder.save") : t("automations.builder.create")}
          </Button>
        )}
      </div>
      {ro && <p className="rounded-lg bg-muted px-3 py-2 text-[12.5px] text-muted-foreground">{t("automations.builder.onlyManagers")}</p>}

      <Tabs value={tab} onValueChange={setTab}>
        {id && (
          <TabsList>
            <TabsTrigger value="builder">{t("automations.builder.tabs.builder")}</TabsTrigger>
            <TabsTrigger value="history">{t("automations.builder.tabs.history")}</TabsTrigger>
          </TabsList>
        )}

        <TabsContent value="builder" className="pt-4">
          <div className="grid gap-5 lg:grid-cols-3">
            {/* Flow */}
            <div className="lg:col-span-2">
              <Step n={1} label={t("automations.when")} tone="primary">
                <div className="flex flex-wrap items-center gap-2">
                  <Pick
                    value={draft.trigger.type}
                    onChange={(v) => patch({ trigger: defaultTrigger(v) })}
                    disabled={ro}
                    className="w-full sm:w-72"
                    options={TRIGGERS.map((x) => {
                      const Icon = TRIGGER_ICON[x];
                      return { value: x, label: <span className="inline-flex items-center gap-2"><Icon className="size-4" />{t(`automations.triggerNames.${x}`)}</span> };
                    })}
                  />
                  {"hours" in draft.trigger && (
                    <NumberField label={t("automations.builder.hours")} value={draft.trigger.hours} min={1} max={720} disabled={ro} onChange={(n) => patch({ trigger: { ...draft.trigger, hours: n } as AutomationTrigger })} />
                  )}
                  {"days" in draft.trigger && (
                    <NumberField label={t("automations.builder.days")} value={draft.trigger.days} min={7} max={730} disabled={ro} onChange={(n) => patch({ trigger: { ...draft.trigger, days: n } as AutomationTrigger })} />
                  )}
                </div>
                <p className="mt-2 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <Info className="size-3.5 shrink-0" /> {event ? t("automations.builder.eventNote") : t("automations.builder.scheduleNote")}
                </p>
              </Step>

              <Connector />

              <Step n={2} label={t("automations.if")} tone="neutral">
                <div className="space-y-2">
                  {draft.conditions.length === 0 && <p className="text-[12.5px] text-muted-foreground">{t("automations.noConditions")}</p>}
                  {draft.conditions.map((c, i) => (
                    <ConditionRow
                      key={i}
                      c={c}
                      disabled={ro}
                      onChange={(nc) => patch({ conditions: draft.conditions.map((x, j) => (j === i ? nc : x)) })}
                      onRemove={() => patch({ conditions: draft.conditions.filter((_, j) => j !== i) })}
                    />
                  ))}
                  {!ro && (
                    <Button size="sm" variant="ghost" onClick={() => patch({ conditions: [...draft.conditions, { field: "source", op: "is", value: "whatsapp" }] })}>
                      <Plus /> {t("automations.builder.addCondition")}
                    </Button>
                  )}
                </div>
              </Step>

              <Connector />

              <Step n={3} label={t("automations.then")} tone="ai">
                <div className="space-y-3">
                  {draft.actions.map((a, i) => (
                    <ActionCard
                      key={i}
                      a={a}
                      index={i}
                      count={draft.actions.length}
                      disabled={ro}
                      onChange={(na) => patch({ actions: draft.actions.map((x, j) => (j === i ? na : x)) })}
                      onRemove={() => patch({ actions: draft.actions.filter((_, j) => j !== i) })}
                      onMove={(dir) => {
                        const next = [...draft.actions];
                        const j = i + dir;
                        [next[i], next[j]] = [next[j], next[i]];
                        patch({ actions: next });
                      }}
                    />
                  ))}
                  {!ro && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="secondary">
                          <Plus /> {t("automations.builder.addAction")}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-56">
                        {ACTIONS.map((x) => {
                          const Icon = ACTION_ICON[x];
                          return (
                            <DropdownMenuItem key={x} onSelect={() => patch({ actions: [...draft.actions, defaultAction(x)] })}>
                              <Icon /> {t(`automations.actionNames.${x}`)}
                            </DropdownMenuItem>
                          );
                        })}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </Step>
            </div>

            {/* Summary */}
            <div className="space-y-4">
              <Card className="p-4 lg:sticky lg:top-4">
                <h3 className="text-[12px] font-bold tracking-wide text-subtle-foreground uppercase">{t("automations.builder.summary")}</h3>
                <p className="mt-2 text-[14px] leading-relaxed">
                  <b>{t("automations.when")}</b> {d.trigger(draft.trigger)}
                  {draft.conditions.filter((c) => c.value).length > 0 && (
                    <>
                      {" "}
                      <b>{t("automations.if")}</b> {draft.conditions.filter((c) => c.value).map(d.condition).join(` ${t("automations.andJoin")} `)}
                    </>
                  )}
                  {locale === "ar" ? "، " : ", "}
                  <b>{t("automations.then")}</b>:
                </p>
                <ol className="mt-2 space-y-1.5">
                  {draft.actions.map((a, i) => {
                    const Icon = ACTION_ICON[a.type];
                    return (
                      <li key={i} className="flex items-start gap-2 text-[13px]">
                        <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-ai-soft text-[10.5px] font-bold text-ai">{i + 1}</span>
                        <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                        <span>{d.action(a)}</span>
                      </li>
                    );
                  })}
                </ol>
                <div className="mt-4 rounded-lg border border-border bg-muted/50 px-3 py-2 text-[12.5px]">
                  {preview.isFetching && !preview.data ? (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <Loader2 className="size-3.5 animate-spin" /> {t("automations.builder.previewing")}
                    </span>
                  ) : (
                    <span className="font-semibold">{t("automations.builder.preview", { n: fmt.number(preview.data?.matched ?? 0) })}</span>
                  )}
                </div>
                {hasSend && <p className="mt-3 text-[12px] text-muted-foreground">{t("automations.builder.sendNote")}</p>}
              </Card>
            </div>
          </div>
        </TabsContent>

        {id && (
          <TabsContent value="history" className="pt-4">
            <RunHistory automationId={id} />
          </TabsContent>
        )}
      </Tabs>

      {id && (
        <ConfirmDialog
          open={delOpen}
          onOpenChange={setDelOpen}
          title={t("automations.builder.deleteTitle")}
          description={t("automations.builder.deleteDescription", { name: draft.name })}
          confirmLabel={t("common.delete")}
          onConfirm={async () => {
            await del.mutateAsync(id);
            toast.success(t("automations.builder.deleted"), { description: draft.name });
            router.push("/automations");
          }}
        />
      )}
    </div>
  );
}

/* ---------------- flow pieces ---------------- */
function Step({ n, label, tone, children }: { n: number; label: string; tone: "primary" | "neutral" | "ai"; children: React.ReactNode }) {
  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center gap-2">
        <span className={cn("grid size-6 place-items-center rounded-full text-[11px] font-bold", tone === "primary" ? "bg-primary text-primary-foreground" : tone === "ai" ? "bg-ai text-white" : "bg-foreground/80 text-background")}>{n}</span>
        <span className="text-[13px] font-bold tracking-wide uppercase">{label}</span>
      </div>
      {children}
    </Card>
  );
}

const Connector = () => (
  <div className="flex justify-center py-1.5" aria-hidden>
    <div className="flex flex-col items-center text-border-strong">
      <span className="h-4 w-px bg-border-strong" />
      <ArrowDown className="size-4" />
    </div>
  </div>
);

function NumberField({ label, value, onChange, min, max, disabled }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; disabled?: boolean }) {
  return (
    <label className="inline-flex items-center gap-2 text-[12.5px] text-muted-foreground">
      <Input type="number" dir="ltr" min={min} max={max} value={value} disabled={disabled} onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || min)))} className="h-9 w-24" />
      {label}
    </label>
  );
}

function ConditionRow({ c, onChange, onRemove, disabled }: { c: AutomationCondition; onChange: (c: AutomationCondition) => void; onRemove: () => void; disabled?: boolean }) {
  const { t, l } = useI18n();
  const { data: ref } = useReference();
  const valueOptions: Record<Exclude<ConditionField, "tag">, { value: string; label: React.ReactNode }[]> = {
    source: SOURCES.map((s) => ({ value: s, label: t(`sources.${s}`) })),
    branchId: (ref?.branches ?? []).map((b) => ({ value: b.id, label: l(b.name) })),
    serviceId: (ref?.services ?? []).map((s) => ({ value: s.id, label: l(s.name) })),
    priority: TASK_PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) })),
    patientStatus: (["new", "active", "inactive", "vip"] as const).map((s) => ({ value: s, label: t(`patientStatus.${s}`) })),
  };
  const firstValue = (f: ConditionField) => (f === "tag" ? "" : valueOptions[f][0]?.value ?? "");
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 p-2">
      <Pick value={c.field} disabled={disabled} className="w-40" onChange={(f) => onChange({ field: f, op: c.op, value: firstValue(f) })} options={FIELDS.map((f) => ({ value: f, label: t(`automations.fields.${f}`) }))} />
      <Pick value={c.op} disabled={disabled} className="w-24" onChange={(op) => onChange({ ...c, op })} options={(["is", "is_not"] as const).map((o) => ({ value: o, label: t(`automations.ops.${o}`) }))} />
      {c.field === "tag" ? (
        <Input value={c.value} disabled={disabled} onChange={(e) => onChange({ ...c, value: e.target.value })} placeholder={t("automations.builder.value")} className="h-9 min-w-0 flex-1" />
      ) : (
        <Pick value={c.value} disabled={disabled} className="min-w-0 flex-1" onChange={(v) => onChange({ ...c, value: v })} options={valueOptions[c.field]} />
      )}
      {!disabled && (
        <Button size="icon-sm" variant="ghost" onClick={onRemove} aria-label={t("automations.builder.remove")}>
          <X />
        </Button>
      )}
    </div>
  );
}

function ActionCard({ a, index, count, onChange, onRemove, onMove, disabled }: { a: AutomationAction; index: number; count: number; onChange: (a: AutomationAction) => void; onRemove: () => void; onMove: (dir: -1 | 1) => void; disabled?: boolean }) {
  const { t, l } = useI18n();
  const staff = useAssignableStaff();
  const Icon = ACTION_ICON[a.type];
  const field = (label: string, node: React.ReactNode, wide?: boolean) => (
    <label className={cn("space-y-1", wide && "sm:col-span-2")}>
      <span className="text-[11.5px] font-semibold text-muted-foreground">{label}</span>
      {node}
    </label>
  );
  return (
    <div className="rounded-lg border border-ai/25 bg-ai-soft/30 p-3">
      <div className="mb-2.5 flex items-center gap-2">
        <span className="grid size-6 place-items-center rounded-md bg-ai/15 text-ai">
          <Icon className="size-3.5" />
        </span>
        <span className="text-[13px] font-semibold">{t(`automations.actionNames.${a.type}`)}</span>
        {!disabled && (
          <span className="ms-auto flex items-center gap-0.5">
            <Button size="icon-xs" variant="ghost" disabled={index === 0} onClick={() => onMove(-1)} aria-label={t("automations.builder.moveUp")}>
              <ArrowUp />
            </Button>
            <Button size="icon-xs" variant="ghost" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={t("automations.builder.moveDown")}>
              <ArrowDown />
            </Button>
            <Button size="icon-xs" variant="ghost" onClick={onRemove} aria-label={t("automations.builder.remove")}>
              <X />
            </Button>
          </span>
        )}
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {a.type === "assign_staff" &&
          field(
            t("automations.builder.who"),
            <Pick value={a.staffId} disabled={disabled} onChange={(v) => onChange({ ...a, staffId: v })} options={[{ value: "round_robin", label: t("automations.roundRobin") }, ...staff.map((s) => ({ value: s.id, label: l(s.name) }))]} />,
            true,
          )}
        {a.type === "create_task" && (
          <>
            {field(
              t("automations.builder.title"),
              <>
                <Input value={a.title} disabled={disabled} onChange={(e) => onChange({ ...a, title: e.target.value })} />
                <span className="text-[11px] text-subtle-foreground">{t("automations.builder.titleHint")}</span>
              </>,
              true,
            )}
            {field(t("forms.fields.category"), <Pick value={a.category} disabled={disabled} onChange={(v) => onChange({ ...a, category: v })} options={TASK_CATEGORIES.map((x) => ({ value: x, label: t(`taskCategory.${x}`) }))} />)}
            {field(t("forms.fields.priority"), <Pick value={a.priority} disabled={disabled} onChange={(v) => onChange({ ...a, priority: v })} options={TASK_PRIORITIES.map((x) => ({ value: x, label: t(`priority.${x}`) }))} />)}
            {field(
              t("forms.fields.assignee"),
              <Pick value={a.assignee} disabled={disabled} onChange={(v) => onChange({ ...a, assignee: v })} options={[{ value: "owner", label: t("automations.recordOwner") }, ...staff.map((s) => ({ value: s.id, label: l(s.name) }))]} />,
            )}
            {field(t("automations.builder.dueIn"), <Input type="number" dir="ltr" min={1} max={720} value={a.dueInHours} disabled={disabled} onChange={(e) => onChange({ ...a, dueInHours: Math.max(1, Number(e.target.value) || 1) })} />)}
          </>
        )}
        {a.type === "send_message" && (
          <>
            {field(t("automations.builder.channel"), <Pick value={a.channel} disabled={disabled} onChange={(v) => onChange({ ...a, channel: v })} options={(["whatsapp", "sms", "email"] as const).map((x) => ({ value: x, label: t(`automations.channels.${x}`) }))} />)}
            {field(
              t("automations.builder.template"),
              <Pick value={a.template} disabled={disabled} onChange={(v) => onChange({ ...a, template: v })} options={(["reminder", "follow_up", "reactivation", "welcome"] as const).map((x) => ({ value: x, label: t(`automations.templates.${x}`) }))} />,
            )}
          </>
        )}
        {a.type === "add_tag" && field(t("automations.builder.tag"), <Input value={a.tag} disabled={disabled} onChange={(e) => onChange({ ...a, tag: e.target.value })} />, true)}
        {a.type === "move_stage" && field(t("automations.builder.stage"), <Pick value={a.stage} disabled={disabled} onChange={(v) => onChange({ ...a, stage: v })} options={PIPELINE_STAGES.map((s) => ({ value: s, label: t(`stages.${s}`) }))} />, true)}
        {a.type === "add_to_campaign" && field(t("automations.builder.campaign"), <Input value={a.campaign} disabled={disabled} onChange={(e) => onChange({ ...a, campaign: e.target.value })} />, true)}
      </div>
    </div>
  );
}

/* ---------------- run history ---------------- */
const RUN_TONE = { success: "success", partial: "warning", failed: "danger", skipped: "neutral" } as const;
const STEP_TONE = { done: "success", simulated: "info", skipped: "neutral", failed: "danger" } as const;

function RunHistory({ automationId }: { automationId: string }) {
  const { t, l, fmt } = useI18n();
  const [page, setPage] = React.useState(1);
  const { data, isLoading, isError, refetch } = useAutomationRuns({ automationId, page, pageSize: 20 });
  const rows = data?.results ?? [];
  const href = (r: AutomationRunItem) => (r.patientId ? `/patients/${r.patientId}` : r.leadId ? `/leads?lead=${r.leadId}` : null);
  return (
    <Card className="overflow-hidden">
      {isError ? (
        <ErrorState onRetry={() => refetch()} />
      ) : isLoading ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : !rows.length ? (
        <EmptyState title={t("automations.history.empty")} hint={t("automations.history.emptyHint")} />
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>{t("automations.history.columns.when")}</Th>
                <Th>{t("automations.history.columns.record")}</Th>
                <Th>{t("automations.history.columns.result")}</Th>
                <Th>{t("automations.history.columns.steps")}</Th>
                <Th>{t("automations.history.columns.source")}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const link = href(r);
                return (
                  <tr key={r.id} className="align-top">
                    <Td className="text-muted-foreground tabular">
                      <span title={fmt.dateTime(r.at)}>{fmt.relative(r.at)}</span>
                    </Td>
                    <Td>
                      {r.subject ? (
                        link ? (
                          <Link href={link} className="font-medium hover:underline">
                            {l(r.subject.name)}
                          </Link>
                        ) : (
                          l(r.subject.name)
                        )
                      ) : (
                        <span className="text-subtle-foreground">—</span>
                      )}
                    </Td>
                    <Td>
                      <Badge tone={RUN_TONE[r.status]}>{t(`automations.history.status.${r.status}`)}</Badge>
                    </Td>
                    <Td className="whitespace-normal">
                      <ul className="space-y-1">
                        {r.steps.map((s, i) => (
                          <li key={i} className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                            <span className="font-medium">{t(`automations.actionNames.${s.type}`)}</span>
                            <Badge tone={STEP_TONE[s.status]}>{t(`automations.history.step.${s.status}`)}</Badge>
                            {s.detail?.reason && <span className="text-muted-foreground">· {t(`automations.history.reasons.${s.detail.reason as "no_phone"}`)}</span>}                            {s.detail?.taskId && (
                              <Link href={`/tasks?task=${s.detail.taskId}`} className="text-primary hover:underline">
                                {t("automations.history.viewTask")}
                              </Link>
                            )}
                            {s.detail?.tag && <span className="text-muted-foreground">· {s.detail.tag}</span>}
                            {s.detail?.campaign && <span className="text-muted-foreground">· {s.detail.campaign}</span>}
                          </li>
                        ))}
                      </ul>
                    </Td>
                    <Td className="text-muted-foreground">{t(`automations.history.sources.${r.source}`)}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <Pagination page={page} pageSize={20} total={data?.count ?? 0} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

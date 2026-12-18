"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, History, Loader2, MoreHorizontal, Pencil, Play, Plus, Trash2, Workflow, Zap } from "lucide-react";
import type { AutomationAction } from "@/types";
import type { AutomationItem } from "@/types/api";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/display";
import { Skeleton, Switch, Tooltip } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlays";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { useAutomations, useDeleteAutomation, useRunAutomation, useSaveAutomation } from "./api";
import { ACTION_ICON, TRIGGER_ICON, isEventTrigger, useDescribe } from "./describe";

export const useCanEditAutomations = () => {
  const { currentUser } = useReference();
  return api.API_MODE === "mock" || currentUser?.role === "owner" || currentUser?.role === "manager";
};

export function automationName(a: Pick<AutomationItem, "name" | "nameAr">, locale: string) {
  return locale === "ar" && a.nameAr ? a.nameAr : a.name;
}

export function AutomationsView() {
  const { t, fmt } = useI18n();
  const { data, isLoading, isError, refetch } = useAutomations();
  const canEdit = useCanEditAutomations();
  const list = data ?? [];
  const active = list.filter((a) => a.enabled).length;
  const runs = list.reduce((s, a) => s + a.stats.runs30d, 0);

  return (
    <div className="mx-auto max-w-[1280px] space-y-5 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("automations.title")}
        description={data ? t("automations.subtitle", { active: fmt.number(active), runs: fmt.number(runs) }) : undefined}
        actions={
          canEdit ? (
            <Button variant="primary" asChild>
              <Link href="/automations/new">
                <Plus /> {t("automations.new")}
              </Link>
            </Button>
          ) : undefined
        }
      />
      {isError ? (
        <Card>
          <ErrorState onRetry={() => refetch()} />
        </Card>
      ) : isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-56 rounded-xl" />
          ))}
        </div>
      ) : !list.length ? (
        <Card>
          <EmptyState icon={<Workflow />} title={t("automations.empty")} hint={t("automations.emptyHint")} />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((a) => (
            <AutomationCard key={a.id} a={a} canEdit={canEdit} />
          ))}
        </div>
      )}
    </div>
  );
}

function AutomationCard({ a, canEdit }: { a: AutomationItem; canEdit: boolean }) {
  const { t, l, fmt, locale } = useI18n();
  const router = useRouter();
  const d = useDescribe();
  const save = useSaveAutomation();
  const run = useRunAutomation();
  const del = useDeleteAutomation();
  const [delOpen, setDelOpen] = React.useState(false);
  const TriggerIcon = TRIGGER_ICON[a.trigger.type];
  const event = isEventTrigger(a.trigger.type);
  const rate = a.stats.runs30d ? (a.stats.success30d / a.stats.runs30d) * 100 : null;
  const name = automationName(a, locale);

  const toggle = async (on: boolean) => {
    await save.mutateAsync({ id: a.id, input: { enabled: on } });
    toast.success(on ? t("automations.enabled") : t("automations.disabled"), { description: name });
  };
  const runNow = async () => {
    const r = await run.mutateAsync(a.id);
    toast.success(r.executed ? t("automations.builder.runDone", { n: fmt.number(r.executed) }) : t("automations.builder.runNone"), { description: name });
  };
  const duplicate = async () => {
    const copy = await save.mutateAsync({
      input: { name: t("automations.builder.copyOf", { name }), enabled: false, trigger: a.trigger, conditions: a.conditions, actions: a.actions, description: a.description },
    });
    router.push(`/automations/${copy.id}`);
  };

  return (
    <Card className={cn("flex flex-col p-5 transition-opacity", !a.enabled && "opacity-75")}>
      <div className="flex items-start gap-3">
        <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", a.enabled ? "bg-primary-soft text-primary" : "bg-muted text-muted-foreground")}>
          <Workflow className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <Link href={`/automations/${a.id}`} className="block truncate text-[15px] font-bold hover:underline">
            {name}
          </Link>
          {a.description && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted-foreground">{l(a.description)}</p>}
        </div>
        <Tooltip content={a.enabled ? t("automations.active") : t("automations.paused")}>
          <span>
            <Switch checked={a.enabled} onCheckedChange={toggle} disabled={!canEdit || save.isPending} aria-label={a.enabled ? t("automations.active") : t("automations.paused")} />
          </span>
        </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t("table.actions")}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onSelect={() => router.push(`/automations/${a.id}`)}>
              <Pencil /> {t("common.edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push(`/automations/${a.id}?tab=history`)}>
              <History /> {t("automations.builder.tabs.history")}
            </DropdownMenuItem>
            {canEdit && (
              <>
                {!event && (
                  <DropdownMenuItem onSelect={runNow}>
                    <Play /> {t("automations.builder.runNow")}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={duplicate}>
                  <Copy /> {t("automations.builder.duplicate")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem destructive onSelect={() => setDelOpen(true)}>
                  <Trash2 /> {t("common.delete")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Mini flow */}
      <div className="mt-4 space-y-1.5">
        <FlowLine label={t("automations.when")} icon={<TriggerIcon className="size-3.5" />} tone="primary">
          {d.trigger(a.trigger)}
        </FlowLine>
        {a.conditions.length > 0 && (
          <FlowLine label={t("automations.if")} tone="neutral">
            {a.conditions.map(d.condition).join(` ${t("automations.andJoin")} `)}
          </FlowLine>
        )}
        {a.actions.map((act: AutomationAction, i) => {
          const Icon = ACTION_ICON[act.type];
          return (
            <FlowLine key={i} label={i === 0 ? t("automations.then") : ""} icon={<Icon className="size-3.5" />} tone="ai">
              {d.action(act)}
            </FlowLine>
          );
        })}
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-[12px] text-muted-foreground" style={{ marginTop: 16 }}>
        <span className="inline-flex items-center gap-1">
          <Zap className="size-3.5" /> {event ? t("automations.instant") : t("automations.scheduled")}
        </span>
        <span className="tabular">{t("automations.runs30d", { n: fmt.number(a.stats.runs30d) })}</span>
        {rate !== null && <Badge tone={rate >= 90 ? "success" : rate >= 70 ? "warning" : "danger"}>{t("automations.success", { pct: fmt.percent(rate, 0) })}</Badge>}
        <span className="ms-auto">{a.stats.lastRunAt ? t("automations.lastRun", { when: fmt.relative(a.stats.lastRunAt) }) : t("automations.never")}</span>
        {canEdit && !event && (
          <Button size="xs" variant="secondary" onClick={runNow} disabled={run.isPending || !a.enabled}>
            {run.isPending ? <Loader2 className="animate-spin" /> : <Play />} {t("automations.builder.runNow")}
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={delOpen}
        onOpenChange={setDelOpen}
        title={t("automations.builder.deleteTitle")}
        description={t("automations.builder.deleteDescription", { name })}
        confirmLabel={t("common.delete")}
        onConfirm={async () => {
          await del.mutateAsync(a.id);
          toast.success(t("automations.builder.deleted"), { description: name });
        }}
      />
    </Card>
  );
}

function FlowLine({ label, icon, tone, children }: { label: string; icon?: React.ReactNode; tone: "primary" | "ai" | "neutral"; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-[12.5px]">
      <span className="w-14 shrink-0 pt-0.5 text-[10.5px] font-bold tracking-wide text-subtle-foreground uppercase">{label}</span>
      <span
        className={cn(
          "inline-flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1 font-medium",
          tone === "primary" && "bg-primary-soft text-primary-soft-foreground",
          tone === "ai" && "bg-ai-soft text-ai",
          tone === "neutral" && "bg-muted text-foreground",
        )}
      >
        {icon}
        <span className="min-w-0">{children}</span>
      </span>
    </div>
  );
}

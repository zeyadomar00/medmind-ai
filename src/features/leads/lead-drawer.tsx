"use client";

import Link from "next/link";
import { toast } from "sonner";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowUpRight, CheckCircle2, Copy, MessageSquare, MoreHorizontal, Pencil, Phone, Plus, X } from "lucide-react";
import { PIPELINE_STAGES, type Priority } from "@/types";
import type { LeadDetail } from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/display";
import { Avatar, Input, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger, Tooltip } from "@/components/ui/primitives";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/overlays";
import { SourceLabel, StageBadge } from "@/components/shared/domain";
import { EmptyState } from "@/components/shared/states";
import { toLocalInput } from "@/components/forms/fields";
import { ConversationList, Count, Detail, Muted, NotesPanel, TagEditor, TasksPanel, Timeline } from "@/features/records/panels";
import { useLeadDetail, useUpdateLead } from "./api";
import { LeadRowMenu, useAssignableStaff, useLeadMutations } from "./lead-actions";

export { Timeline };

export function LeadDrawer({ leadId, onClose }: { leadId: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const { data, isLoading } = useLeadDetail(leadId);
  return (
    <DialogPrimitive.Root open={!!leadId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full max-w-[600px]" aria-describedby={undefined}>
        <SheetTitle className="sr-only">{t("leads.actions.open")}</SheetTitle>
        {isLoading || (leadId && data === undefined) ? (
          <DrawerSkeleton />
        ) : !data ? (
          <div className="flex flex-1 flex-col">
            <DrawerClose />
            <EmptyState title={t("leads.drawer.notFound")} className="flex-1" />
          </div>
        ) : (
          <DrawerBody detail={data} onClose={onClose} />
        )}
      </SheetContent>
    </DialogPrimitive.Root>
  );
}

function DrawerClose() {
  const { t } = useI18n();
  return (
    <DialogPrimitive.Close asChild>
      <Button variant="ghost" size="icon-sm" className="absolute end-3 top-3" aria-label={t("common.close")}>
        <X />
      </Button>
    </DialogPrimitive.Close>
  );
}

function DrawerSkeleton() {
  return (
    <div className="space-y-5 p-6">
      <div className="flex items-center gap-3">
        <Skeleton className="size-11 rounded-full" />
        <div className="space-y-2">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-3.5 w-28" />
        </div>
      </div>
      <Skeleton className="h-8 w-full" />
      <div className="grid grid-cols-2 gap-3">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

function DrawerBody({ detail, onClose }: { detail: LeadDetail; onClose: () => void }) {
  const { t, l, fmt, locale } = useI18n();
  const { lead } = detail;
  const show = useDialogs((s) => s.show);
  const { branchById } = useReference();
  const staff = useAssignableStaff();
  const update = useUpdateLead();
  const m = useLeadMutations();
  const isLost = lead.status === "lost";
  const altName = locale === "ar" ? lead.name.en : lead.name.ar;

  const copyPhone = async () => {
    try {
      await navigator.clipboard.writeText(fmt.phone(lead.phone));
    } catch {
      /* clipboard may be blocked */
    }
    toast.success(t("leads.drawer.copied"), { description: fmt.phone(lead.phone) });
  };

  const save = async (patch: Parameters<typeof update.mutateAsync>[0]["patch"]) => {
    await update.mutateAsync({ id: lead.id, patch });
    toast.success(t("leads.updated"));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header */}
      <div className="border-b border-border px-5 pt-5 pb-4">
        <div className="flex items-start gap-3">
          <Avatar name={lead.name} size={44} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-[18px] font-bold tracking-[-0.02em]">{l(lead.name)}</h2>
              <StageBadge stage={isLost ? "lost" : lead.stage} />
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted-foreground">
              {altName && altName !== l(lead.name) && <span>{altName}</span>}
              <span className="text-border-strong">·</span>
              <span>{t("leads.drawer.created")} {fmt.relative(lead.createdAt)}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Tooltip content={t("leads.actions.edit")}>
              <Button variant="ghost" size="icon-sm" onClick={() => show("lead", { editId: lead.id })} aria-label={t("leads.actions.edit")}>
                <Pencil />
              </Button>
            </Tooltip>
            <LeadRowMenu
              lead={lead}
              onDeleted={onClose}
              trigger={
                <Button variant="ghost" size="icon-sm" aria-label={t("table.actions")}>
                  <MoreHorizontal />
                </Button>
              }
            />
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t("common.close")}>
                <X />
              </Button>
            </DialogPrimitive.Close>
          </div>
        </div>

        {/* Quick actions */}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" asChild>
            <a href={`tel:${lead.phone}`}>
              <Phone /> {t("leads.drawer.call")}
            </a>
          </Button>
          <Button size="sm" onClick={copyPhone}>
            <Copy /> <span dir="ltr">{fmt.phone(lead.phone)}</span>
          </Button>
          {detail.conversations[0] && (
            <Button size="sm" asChild>
              <Link href={`/inbox?c=${detail.conversations[0].id}`}>
                <MessageSquare /> {t("leads.drawer.openInbox")}
              </Link>
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => show("task", { leadId: lead.id, patientId: lead.patientId })}>
            <Plus /> {t("leads.drawer.newTask")}
          </Button>
        </div>

        {/* Stage stepper */}
        <StageStepper current={lead.stage} lost={isLost} onSelect={(s) => m.moveTo(lead, s)} />

        {lead.patientId && (
          <Link href={`/patients/${lead.patientId}`} className="mt-3 flex items-center gap-2 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-[12.5px] font-semibold text-success hover:brightness-[0.98]">
            <CheckCircle2 className="size-4" />
            {t("leads.drawer.converted")}
            <span className="ms-auto inline-flex items-center gap-1 font-medium">
              {t("leads.drawer.viewPatient")}
              <ArrowUpRight className="size-3.5 rtl:-scale-x-100" />
            </span>
          </Link>
        )}
      </div>

      {/* Scrollable content */}
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        <section className="grid grid-cols-1 gap-x-6 gap-y-3.5 border-b border-border px-5 py-4 sm:grid-cols-2">
          <Detail label={t("leads.columns.source")}>
            <SourceLabel source={lead.source} />
          </Detail>
          <Detail label={t("leads.columns.service")}>{l(lead.serviceName)}</Detail>
          <Detail label={t("leads.drawer.email")}>{lead.email ? <span dir="ltr">{lead.email}</span> : <Muted>—</Muted>}</Detail>
          <Detail label={t("leads.drawer.branch")}>{l(branchById.get(lead.branchId)?.name)}</Detail>
          <Detail label={t("leads.columns.assignee")}>
            <Select value={lead.assignedTo ?? "none"} onValueChange={(v) => m.assign(lead, v === "none" ? null : v)}>
              <SelectTrigger className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t("common.unassigned")}</SelectItem>
                {staff.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {l(s.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Detail>
          <Detail label={t("leads.drawer.priority")}>
            <Select value={lead.priority} onValueChange={(v) => save({ priority: v as Priority })}>
              <SelectTrigger className="h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["low", "medium", "high", "urgent"] as const).map((p) => (
                  <SelectItem key={p} value={p}>
                    {t(`priority.${p}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Detail>
          <Detail label={t("leads.drawer.followUp")}>
            <Input
              key={lead.followUpAt ?? "none"}
              type="datetime-local"
              dir="ltr"
              className="h-8"
              defaultValue={lead.followUpAt ? toLocalInput(new Date(lead.followUpAt)) : ""}
              onBlur={(e) => {
                const v = e.target.value ? new Date(e.target.value).toISOString() : null;
                if (v !== lead.followUpAt) save({ followUpAt: v });
              }}
            />
          </Detail>
          <Detail label={t("leads.drawer.lastContact")}>{lead.lastContactAt ? fmt.dateTime(lead.lastContactAt) : <Muted>{t("leads.never")}</Muted>}</Detail>
          {isLost && lead.lostReason && (
            <Detail label={t("leads.drawer.lostReason")}>
              <Badge tone="danger">{t(`lostReason.${lead.lostReason}`)}</Badge>
            </Detail>
          )}
          <div className="sm:col-span-2">
            <TagEditor tags={lead.tags} onChange={(tags) => save({ tags })} />
          </div>
        </section>

        <Tabs defaultValue="activity" className="px-5 py-4">
          <TabsList className="w-full justify-start overflow-x-auto">
            <TabsTrigger value="activity">{t("leads.drawer.tabs.activity")}</TabsTrigger>
            <TabsTrigger value="conversations">
              {t("leads.drawer.tabs.conversations")} <Count n={detail.conversations.length} />
            </TabsTrigger>
            <TabsTrigger value="notes">
              {t("leads.drawer.tabs.notes")} <Count n={detail.notes.length} />
            </TabsTrigger>
            <TabsTrigger value="tasks">
              {t("leads.drawer.tabs.tasks")} <Count n={detail.tasks.filter((x) => x.status === "open").length} />
            </TabsTrigger>
          </TabsList>
          <TabsContent value="activity" className="pt-4">
            <Timeline items={detail.activities} tasks={detail.tasks} />
          </TabsContent>
          <TabsContent value="conversations" className="pt-4">
            <ConversationList conversations={detail.conversations} />
          </TabsContent>
          <TabsContent value="notes" className="pt-4">
            <NotesPanel notes={detail.notes} leadId={lead.id} patientId={lead.patientId} />
          </TabsContent>
          <TabsContent value="tasks" className="pt-4">
            <TasksPanel tasks={detail.tasks} onNew={() => show("task", { leadId: lead.id, patientId: lead.patientId })} />
          </TabsContent>
        </Tabs>
      </div>
      <SheetDescription className="sr-only">{l(lead.name)}</SheetDescription>
    </div>
  );
}


function StageStepper({ current, lost, onSelect }: { current: (typeof PIPELINE_STAGES)[number]; lost: boolean; onSelect: (s: (typeof PIPELINE_STAGES)[number]) => void }) {
  const { t } = useI18n();
  const idx = PIPELINE_STAGES.indexOf(current);
  return (
    <div className="mt-4">
      <div className="flex gap-1">
        {PIPELINE_STAGES.map((s, i) => (
          <Tooltip key={s} content={t(`stages.${s}`)}>
            <button
              onClick={() => s !== current || lost ? onSelect(s) : undefined}
              className={cn(
                "group relative h-2 flex-1 rounded-full transition-colors",
                lost ? (i <= idx ? "bg-danger/40" : "bg-muted") : i <= idx ? "bg-primary" : "bg-muted hover:bg-primary/30",
              )}
              aria-label={t(`stages.${s}`)}
            />
          </Tooltip>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-subtle-foreground">
        <span>{t(`stages.${PIPELINE_STAGES[0]}`)}</span>
        <span className={cn("font-semibold", lost ? "text-danger" : "text-foreground")}>{lost ? t("stages.lost") : t(`stages.${current}`)}</span>
        <span>{t(`stages.${PIPELINE_STAGES[PIPELINE_STAGES.length - 1]}`)}</span>
      </div>
    </div>
  );
}

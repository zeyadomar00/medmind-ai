"use client";

import * as React from "react";
import { toast } from "sonner";
import { CheckSquare, ExternalLink, GitBranch, MoreHorizontal, Pencil, RotateCcw, Trash2, UserRound, XCircle } from "lucide-react";
import { PIPELINE_STAGES, type LostReason, type PipelineStage } from "@/types";
import type { LeadItem } from "@/types/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/primitives";
import {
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/overlays";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { StageBadge } from "@/components/shared/domain";
import { useDeleteLeads, useUpdateLead, useUpdateLeadStage } from "./api";

const LOST_REASONS: LostReason[] = ["availability", "no_response", "competitor", "timing", "not_interested"];

/** Front-desk staff who can own leads */
export function useAssignableStaff() {
  const { data } = useReference();
  return (data?.staff ?? []).filter((s) => s.role !== "doctor" && s.active !== false);
}

export function useLeadMutations() {
  const { t, l } = useI18n();
  const { staffById } = useReference();
  const stage = useUpdateLeadStage();
  const update = useUpdateLead();
  return {
    moveTo: async (lead: LeadItem, s: PipelineStage) => {
      await stage.mutateAsync({ id: lead.id, stage: s });
      toast.success(t("leads.stageUpdated", { stage: t(`stages.${s}`) }), { description: l(lead.name) });
    },
    reopen: async (lead: LeadItem) => {
      await stage.mutateAsync({ id: lead.id, stage: lead.stage });
      toast.success(t("leads.updated"), { description: l(lead.name) });
    },
    assign: async (lead: LeadItem, staffId: string | null) => {
      await update.mutateAsync({ id: lead.id, patch: { assignedTo: staffId } });
      toast.success(staffId ? t("leads.assignedTo", { name: l(staffById.get(staffId)?.name) }) : t("leads.bulk.unassigned", { n: 1 }), { description: l(lead.name) });
    },
  };
}

export function LostDialog({ lead, open, onOpenChange }: { lead: LeadItem | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t, l } = useI18n();
  const [reason, setReason] = React.useState<LostReason>("availability");
  const stage = useUpdateLeadStage();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("leads.lost.title")}
      description={t("leads.lost.description")}
      confirmLabel={t("leads.lost.confirm")}
      onConfirm={async () => {
        if (!lead) return;
        await stage.mutateAsync({ id: lead.id, stage: "lost", lostReason: reason });
        toast.success(t("leads.lost.done"), { description: l(lead.name) });
      }}
    >
      <Select value={reason} onValueChange={(v) => setReason(v as LostReason)}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {LOST_REASONS.map((r) => (
            <SelectItem key={r} value={r}>
              {t(`lostReason.${r}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </ConfirmDialog>
  );
}

export function DeleteLeadsDialog({ ids, open, onOpenChange, onDone }: { ids: string[]; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
  const { t, fmt } = useI18n();
  const del = useDeleteLeads();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("leads.del.title", { n: fmt.number(ids.length) })}
      description={t("leads.del.description")}
      confirmLabel={t("leads.del.confirm")}
      onConfirm={async () => {
        const r = await del.mutateAsync(ids);
        toast.success(t("leads.del.done", { n: fmt.number(r.deleted) }));
        onDone?.();
      }}
    />
  );
}

/** "⋯" menu used on table rows and in the drawer header */
export function LeadRowMenu({ lead, onOpen, onDeleted, trigger }: { lead: LeadItem; onOpen?: () => void; onDeleted?: () => void; trigger?: React.ReactNode }) {
  const { t, l } = useI18n();
  const show = useDialogs((s) => s.show);
  const staff = useAssignableStaff();
  const m = useLeadMutations();
  const [lostOpen, setLostOpen] = React.useState(false);
  const [delOpen, setDelOpen] = React.useState(false);
  const isLost = lead.status === "lost";

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
          {trigger ?? (
            <Button variant="ghost" size="icon-sm" aria-label={t("table.actions")}>
              <MoreHorizontal />
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-56" onClick={(e) => e.stopPropagation()}>
          {onOpen && (
            <DropdownMenuItem onSelect={onOpen}>
              <ExternalLink /> {t("leads.actions.open")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => show("lead", { editId: lead.id })}>
            <Pencil /> {t("leads.actions.edit")}
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <UserRound /> {t("leads.actions.assign")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-56">
              <DropdownMenuRadioGroup value={lead.assignedTo ?? ""} onValueChange={(v) => m.assign(lead, v || null)}>
                <DropdownMenuRadioItem value="">{t("common.unassigned")}</DropdownMenuRadioItem>
                <DropdownMenuSeparator />
                {staff.map((s) => (
                  <DropdownMenuRadioItem key={s.id} value={s.id}>
                    <Avatar name={s.name} hue={s.avatarHue} size={18} />
                    <span className="truncate">{l(s.name)}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <GitBranch /> {t("leads.actions.stage")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              <DropdownMenuRadioGroup value={isLost ? "" : lead.stage} onValueChange={(v) => m.moveTo(lead, v as PipelineStage)}>
                {PIPELINE_STAGES.map((s) => (
                  <DropdownMenuRadioItem key={s} value={s}>
                    <StageBadge stage={s} />
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuItem onSelect={() => show("task", { leadId: lead.id, patientId: lead.patientId })}>
            <CheckSquare /> {t("leads.actions.createTask")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {isLost ? (
            <DropdownMenuItem onSelect={() => m.reopen(lead)}>
              <RotateCcw /> {t("leads.actions.reopen")}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => setLostOpen(true)}>
              <XCircle /> {t("leads.actions.markLost")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem destructive onSelect={() => setDelOpen(true)}>
            <Trash2 /> {t("leads.actions.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <LostDialog lead={lead} open={lostOpen} onOpenChange={setLostOpen} />
      <DeleteLeadsDialog ids={[lead.id]} open={delOpen} onOpenChange={setDelOpen} onDone={onDeleted} />
    </>
  );
}

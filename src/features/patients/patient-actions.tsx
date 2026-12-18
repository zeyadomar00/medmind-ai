"use client";

import * as React from "react";
import { toast } from "sonner";
import { CalendarPlus, CheckSquare, ExternalLink, MoreHorizontal, Pencil, Tag, Trash2, UserRound } from "lucide-react";
import type { Patient, PatientStatus } from "@/types";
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
} from "@/components/ui/overlays";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { PatientStatusBadge } from "@/components/shared/domain";
import { useAssignableStaff } from "@/features/leads/lead-actions";
import { useDeletePatients, useUpdatePatient } from "./api";

export const PATIENT_STATUSES: PatientStatus[] = ["new", "active", "vip", "inactive"];

export function usePatientMutations() {
  const { t, l } = useI18n();
  const { staffById } = useReference();
  const update = useUpdatePatient();
  return {
    setStatus: async (p: Pick<Patient, "id" | "name">, status: PatientStatus) => {
      await update.mutateAsync({ id: p.id, patch: { status } });
      toast.success(t("patients.updated"), { description: `${l(p.name)} · ${t(`patientStatus.${status}`)}` });
    },
    assign: async (p: Pick<Patient, "id" | "name">, staffId: string | null) => {
      await update.mutateAsync({ id: p.id, patch: { assignedTo: staffId } });
      toast.success(staffId ? t("leads.assignedTo", { name: l(staffById.get(staffId)?.name) }) : t("patients.bulk.unassigned", { n: 1 }), { description: l(p.name) });
    },
    setTags: async (p: Pick<Patient, "id" | "name">, tags: string[]) => {
      await update.mutateAsync({ id: p.id, patch: { tags } });
      toast.success(t("patients.updated"), { description: l(p.name) });
    },
  };
}

export function DeletePatientsDialog({ ids, open, onOpenChange, onDone }: { ids: string[]; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
  const { t, fmt } = useI18n();
  const del = useDeletePatients();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("patients.del.title", { n: fmt.number(ids.length) })}
      description={t("patients.del.description")}
      confirmLabel={t("patients.del.confirm")}
      onConfirm={async () => {
        const r = await del.mutateAsync(ids);
        toast.success(t("patients.del.done", { n: fmt.number(r.deleted) }));
        onDone?.();
      }}
    />
  );
}

/** "⋯" menu for table rows and the profile header */
export function PatientRowMenu({ patient, onOpen, onDeleted, trigger }: { patient: Patient; onOpen?: () => void; onDeleted?: () => void; trigger?: React.ReactNode }) {
  const { t, l } = useI18n();
  const show = useDialogs((s) => s.show);
  const staff = useAssignableStaff();
  const m = usePatientMutations();
  const [delOpen, setDelOpen] = React.useState(false);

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
              <ExternalLink /> {t("patients.actions.open")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => show("patient", { editId: patient.id })}>
            <Pencil /> {t("patients.actions.edit")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => show("appointment", { patientId: patient.id })}>
            <CalendarPlus /> {t("patients.actions.book")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => show("task", { patientId: patient.id, leadId: patient.leadId })}>
            <CheckSquare /> {t("patients.actions.newTask")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Tag /> {t("patients.actions.status")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-44">
              <DropdownMenuRadioGroup value={patient.status} onValueChange={(v) => m.setStatus(patient, v as PatientStatus)}>
                {PATIENT_STATUSES.map((s) => (
                  <DropdownMenuRadioItem key={s} value={s}>
                    <PatientStatusBadge status={s} />
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <UserRound /> {t("patients.actions.assign")}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-56">
              <DropdownMenuRadioGroup value={patient.assignedTo ?? ""} onValueChange={(v) => m.assign(patient, v || null)}>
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
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => setDelOpen(true)}>
            <Trash2 /> {t("patients.actions.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeletePatientsDialog ids={[patient.id]} open={delOpen} onOpenChange={setDelOpen} onDone={onDeleted} />
    </>
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowUpRight, CalendarClock, Clock3, MapPin, Star, Stethoscope, Tag } from "lucide-react";
import type { AppointmentStatus } from "@/types";
import type { AppointmentItem } from "@/types/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/overlays";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { AppointmentStatusBadge, apptStatusColor } from "@/components/shared/domain";
import { useSetAppointmentStatus } from "@/features/patients/api";
import { availableTransitions, isReschedulable } from "./status";
import { RatingInput } from "./rating-input";

export function AppointmentDetailsDialog({ appointment: a, onClose }: { appointment: AppointmentItem | null; onClose: () => void }) {
  const { t, l, fmt } = useI18n();
  const { branchById } = useReference();
  const show = useDialogs((s) => s.show);
  const setStatus = useSetAppointmentStatus();
  const [cancelOpen, setCancelOpen] = React.useState(false);

  if (!a) return null;
  const start = new Date(a.startAt);
  const end = new Date(start.getTime() + a.durationMin * 60_000);
  const transitions = availableTransitions(a).filter((x) => x.status !== "cancelled");
  const canCancel = availableTransitions(a).some((x) => x.status === "cancelled");

  const change = async (status: AppointmentStatus) => {
    await setStatus.mutateAsync({ id: a.id, status });
    toast.success(t("patients.profile.apptUpdated", { status: t(`apptStatus.${status}`) }), {
      description: status === "completed" ? t("patients.profile.visitCompleted") : `${l(a.patientName)} · ${fmt.dateTime(a.startAt)}`,
    });
    onClose();
  };


  return (
    <>
      <Dialog open={!!a && !cancelOpen} onOpenChange={(o) => !o && onClose()}>
        <DialogContent size="md">
          <DialogHeader icon={<CalendarClock className="size-4" />} title={t("appointments.details.title")} description={`${fmt.weekday(start)} · ${fmt.date(start)}`} />
          <DialogBody className="space-y-4">
            <Link href={`/patients/${a.patientId}`} className="flex items-center gap-3 rounded-lg border border-border p-3 hover:bg-accent" onClick={onClose}>
              <Avatar name={a.patientName} size={36} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold">{l(a.patientName)}</div>
                <div className="text-[12px] text-muted-foreground">{t("appointments.details.openPatient")}</div>
              </div>
              <ArrowUpRight className="size-4 text-muted-foreground rtl:-scale-x-100" />
            </Link>
            <div className="flex items-center gap-2">
              <span className="size-2.5 rounded-full" style={{ background: apptStatusColor[a.status] }} />
              <AppointmentStatusBadge status={a.status} />
            </div>
            <div className="divide-y divide-border">
              <DetailRow icon={Clock3} label={t("appointments.details.when")}>
                <span className="tabular">
                  {fmt.time(start)} – {fmt.time(end)}
                </span>
                <span className="ms-2 text-muted-foreground">({t("forms.appointment.duration", { n: a.durationMin })})</span>
              </DetailRow>
              <DetailRow icon={Stethoscope} label={t("appointments.details.doctor")}>{l(a.doctorName)}</DetailRow>
              <DetailRow icon={Tag} label={t("appointments.details.service")}>{l(a.serviceName)}</DetailRow>
              <DetailRow icon={MapPin} label={t("appointments.details.branch")}>{l(branchById.get(a.branchId)?.name)}</DetailRow>
              <DetailRow icon={Star} label={t("appointments.details.feedback")}>
                {a.status === "completed" ? <RatingInput appointmentId={a.id} value={a.rating} /> : <span className="font-normal text-subtle-foreground">{t("patients.profile.notRated")}</span>}
              </DetailRow>
              <DetailRow icon={CalendarClock} label={t("appointments.details.notes")}>
                {a.notes ? <span className="font-normal whitespace-pre-wrap">{a.notes}</span> : <span className="font-normal text-subtle-foreground">{t("appointments.details.noNotes")}</span>}
              </DetailRow>
            </div>
            {transitions.length > 0 && (
              <div>
                <div className="mb-2 text-[11.5px] font-semibold tracking-wide text-subtle-foreground uppercase">{t("appointments.details.status")}</div>
                <div className="flex flex-wrap gap-2">
                  {transitions.map((x) => (
                    <Button key={x.status} size="sm" variant={x.status === "completed" || x.status === "confirmed" ? "primary" : x.destructive ? "ghost" : "secondary"} disabled={setStatus.isPending} onClick={() => change(x.status)} className={x.destructive ? "text-danger hover:text-danger" : undefined}>
                      {t(`patients.profile.apptActions.${x.labelKey}`)}
                    </Button>
                  ))}
                </div>
              </div>
            )}
          </DialogBody>
          <DialogFooter className="sm:justify-between">
            {canCancel ? (
              <Button variant="ghost" className="text-danger hover:text-danger" onClick={() => setCancelOpen(true)}>
                {t("patients.profile.apptActions.cancel")}
              </Button>
            ) : (
              <span />
            )}
            {isReschedulable(a) && (
              <Button
                variant="secondary"
                onClick={() => {
                  onClose();
                  show("appointment", { appointment: a });
                }}
              >
                <CalendarClock /> {t("appointments.details.edit")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={(o) => {
          setCancelOpen(o);
          if (!o) onClose();
        }}
        title={t("appointments.details.cancelTitle")}
        description={t("appointments.details.cancelDescription", { name: l(a.patientName), when: fmt.dateTime(a.startAt) })}
        confirmLabel={t("appointments.details.cancelConfirm")}
        onConfirm={() => change("cancelled")}
      />
    </>
  );
}

/** Label/value row (module level so React keeps it mounted between renders). */
function DetailRow({ icon: Icon, label, children }: { icon: typeof Clock3; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-subtle-foreground" />
      <div className="w-24 shrink-0 text-[12.5px] text-muted-foreground">{label}</div>
      <div className="min-w-0 flex-1 text-[13px] font-medium">{children}</div>
    </div>
  );
}

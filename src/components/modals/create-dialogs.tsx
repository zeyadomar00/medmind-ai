"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { RotateCcw, UserPlus, UserRound } from "lucide-react";
import { PIPELINE_STAGES, type LeadSource, type Patient, type Priority, type TaskCategory } from "@/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";
import { useUpdatePatient } from "@/features/patients/api";
import { AppointmentDialog } from "@/features/appointments/booking-dialog";
import { TaskDialog } from "@/features/tasks/task-dialog";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader } from "@/components/ui/overlays";
import { Field, Segmented, SelectField, normalizePhone, toLocalDate, toLocalInput, zName, zOptionalEmail, zPhone, zRequired } from "@/components/forms/fields";
import { useI18n } from "@/i18n";
import { useCreateLead, useCreatePatient, useInvalidateAll, useReference, useResetDemo } from "@/hooks/queries";
import { useQuery } from "@tanstack/react-query";
import { getLeadById, getPatientById, updateLeadStage } from "@/lib/api";
import { useUpdateLead } from "@/features/leads/api";
import type { LeadItem } from "@/types/api";
import { Skeleton } from "@/components/ui/primitives";
import { useDialogs, useUi } from "@/stores/ui";
import { SourceIcon } from "@/components/shared/domain";

const SOURCES: LeadSource[] = ["whatsapp", "instagram", "facebook", "website", "google", "referral", "walk_in"];
const PRIORITIES: Priority[] = ["low", "medium", "high", "urgent"];
const CATEGORIES: TaskCategory[] = ["call", "follow_up", "confirm_appointment", "reply_lead", "post_visit"];

function useOptions() {
  const { t, l } = useI18n();
  const { data } = useReference();
  return {
    sources: SOURCES.map((s) => ({ value: s, label: <span className="inline-flex items-center gap-2"><SourceIcon source={s} size={16} />{t(`sources.${s}`)}</span> })),
    services: (data?.services ?? []).map((s) => ({ value: s.id, label: l(s.name) })),
    branches: (data?.branches ?? []).map((b) => ({ value: b.id, label: l(b.name) })),
    staff: (data?.staff ?? []).filter((s) => s.role !== "doctor" && s.active !== false).map((s) => ({ value: s.id, label: `${l(s.name)} · ${t(`roles.${s.role}`)}` })),
    stages: PIPELINE_STAGES.map((s) => ({ value: s, label: t(`stages.${s}`) })),
    priorities: PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) })),
    categories: CATEGORIES.map((c) => ({ value: c, label: t(`taskCategory.${c}`) })),
  };
}

/* ======================= Lead ======================= */
const leadSchema = z.object({
  nameEn: zName,
  nameAr: z.string().optional(),
  phone: zPhone,
  email: zOptionalEmail,
  gender: z.enum(["male", "female"]),
  source: zRequired,
  serviceId: zRequired,
  branchId: zRequired,
  stage: zRequired,
  priority: zRequired,
  assignedTo: z.string().optional(),
  followUpAt: z.string().optional(),
});
type LeadForm = z.input<typeof leadSchema>;

function LeadDialog() {
  const editId = useDialogs((s) => s.context.editId);
  const { data: lead, isLoading } = useQuery({ queryKey: ["leads", "byId", editId], queryFn: () => getLeadById(editId!), enabled: !!editId });
  if (editId && (isLoading || !lead)) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  return <LeadFormBody lead={editId ? lead ?? undefined : undefined} />;
}

function LeadFormBody({ lead }: { lead?: LeadItem }) {
  const { t } = useI18n();
  const opts = useOptions();
  const close = useDialogs((s) => s.close);
  const branchId = useUi((s) => s.branchId);
  const create = useCreateLead();
  const update = useUpdateLead();
  const router = useRouter();
  const tomorrow = new Date(Date.now() + 86_400_000);
  tomorrow.setHours(11, 0, 0, 0);
  const presetStage = useDialogs((s) => s.context.stage);
  const isEdit = !!lead;
  const invalidate = useInvalidateAll();

  const { register, control, handleSubmit, formState } = useForm<LeadForm, unknown, z.output<typeof leadSchema>>({
    resolver: zodResolver(leadSchema),
    defaultValues: lead
      ? { nameEn: lead.name.en, nameAr: lead.name.ar, phone: lead.phone.replace(/^\+20/, "0"), email: lead.email ?? "", gender: lead.gender, source: lead.source, serviceId: lead.serviceId, branchId: lead.branchId, stage: lead.stage, priority: lead.priority, assignedTo: lead.assignedTo ?? "", followUpAt: lead.followUpAt ? toLocalInput(new Date(lead.followUpAt)) : "" }
      : { nameEn: "", nameAr: "", phone: "", email: "", gender: "female", source: "whatsapp", serviceId: "", branchId: branchId === "all" ? "br_nasr" : branchId, stage: presetStage ?? "new", priority: "medium", assignedTo: "", followUpAt: toLocalInput(tomorrow) },
  });

  const onSubmit = handleSubmit(async (v) => {
    if (lead) {
      await update.mutateAsync({
        id: lead.id,
        patch: {
          name: { en: v.nameEn.trim(), ar: v.nameAr?.trim() || v.nameEn.trim() },
          phone: normalizePhone(v.phone),
          email: v.email || undefined,
          gender: v.gender,
          source: v.source as LeadSource,
          serviceId: v.serviceId,
          branchId: v.branchId,
          priority: v.priority as Priority,
          assignedTo: v.assignedTo || null,
          followUpAt: v.followUpAt ? new Date(v.followUpAt).toISOString() : null,
        },
      });
      if (v.stage !== lead.stage) await updateLeadStage(lead.id, v.stage as (typeof PIPELINE_STAGES)[number]);
      await invalidate();
      toast.success(t("leads.updated"), { description: v.nameEn });
      close();
      return;
    }
    await create.mutateAsync({
      name: { en: v.nameEn.trim(), ar: v.nameAr?.trim() || v.nameEn.trim() },
      phone: normalizePhone(v.phone),
      email: v.email || undefined,
      gender: v.gender,
      source: v.source as LeadSource,
      serviceId: v.serviceId,
      branchId: v.branchId,
      stage: v.stage as (typeof PIPELINE_STAGES)[number],
      priority: v.priority as Priority,
      assignedTo: v.assignedTo || null,
      followUpAt: v.followUpAt ? new Date(v.followUpAt).toISOString() : null,
      tags: [],
    });
    toast.success(t("forms.lead.created"), { description: v.nameEn, action: { label: t("nav.leads"), onClick: () => router.push("/leads") } });
    close();
  });

  const e = formState.errors;
  return (
    <form onSubmit={onSubmit} className="contents" noValidate>
      <DialogHeader icon={<UserPlus className="size-4" />} title={isEdit ? t("forms.lead.editTitle") : t("forms.lead.title")} description={isEdit ? t("forms.lead.editDescription") : t("forms.lead.description")} />
      <DialogBody className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label={t("forms.fields.nameEn")} error={e.nameEn?.message}>
          <Input autoFocus placeholder="Nour Ibrahim" aria-invalid={!!e.nameEn} {...register("nameEn")} />
        </Field>
        <Field label={t("forms.fields.nameAr")} optional>
          <Input dir="rtl" placeholder="نور إبراهيم" {...register("nameAr")} />
        </Field>
        <Field label={t("forms.fields.phone")} error={e.phone?.message}>
          <Input dir="ltr" inputMode="tel" placeholder="010 1234 5678" aria-invalid={!!e.phone} {...register("phone")} />
        </Field>
        <Field label={t("forms.fields.email")} error={e.email?.message} optional>
          <Input dir="ltr" type="email" placeholder="name@example.com" aria-invalid={!!e.email} {...register("email")} />
        </Field>
        <Field label={t("forms.fields.source")} error={e.source?.message}>
          <SelectField control={control} name="source" options={opts.sources} />
        </Field>
        <Field label={t("forms.fields.service")} error={e.serviceId?.message}>
          <SelectField control={control} name="serviceId" options={opts.services} />
        </Field>
        <Field label={t("forms.fields.branch")} error={e.branchId?.message}>
          <SelectField control={control} name="branchId" options={opts.branches} />
        </Field>
        <Field label={t("forms.fields.gender")}>
          <Segmented control={control} name="gender" options={[{ value: "female", label: t("forms.fields.female") }, { value: "male", label: t("forms.fields.male") }]} />
        </Field>
        <Field label={t("forms.fields.stage")}>
          <SelectField control={control} name="stage" options={opts.stages} />
        </Field>
        <Field label={t("forms.fields.priority")}>
          <SelectField control={control} name="priority" options={opts.priorities} />
        </Field>
        <Field label={t("forms.fields.assignee")} optional>
          <SelectField control={control} name="assignedTo" options={opts.staff} placeholder={t("common.unassigned")} />
        </Field>
        <Field label={t("forms.fields.followUp")} optional>
          <Input type="datetime-local" dir="ltr" {...register("followUpAt")} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>{t("common.cancel")}</Button>
        <Button variant="primary" type="submit" disabled={create.isPending || update.isPending}>{isEdit ? t("common.save") : t("common.create")}</Button>
      </DialogFooter>
    </form>
  );
}

/* ======================= Patient ======================= */
const patientSchema = z.object({
  nameEn: zName,
  nameAr: z.string().optional(),
  phone: zPhone,
  email: zOptionalEmail,
  gender: z.enum(["male", "female"]),
  birthDate: zRequired,
  status: zRequired,
  source: zRequired,
  branchId: zRequired,
  assignedTo: z.string().optional(),
});
type PatientForm = z.input<typeof patientSchema>;

function PatientDialog() {
  const editId = useDialogs((s) => s.context.editId);
  const { data: patient, isLoading } = useQuery({ queryKey: ["patients", "byId", editId], queryFn: () => getPatientById(editId!), enabled: !!editId });
  if (editId && (isLoading || !patient)) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  return <PatientFormBody patient={editId ? patient ?? undefined : undefined} />;
}

function PatientFormBody({ patient }: { patient?: Patient }) {
  const { t } = useI18n();
  const opts = useOptions();
  const close = useDialogs((s) => s.close);
  const branchId = useUi((s) => s.branchId);
  const create = useCreatePatient();
  const update = useUpdatePatient();
  const router = useRouter();
  const isEdit = !!patient;

  const { register, control, handleSubmit, formState } = useForm<PatientForm, unknown, z.output<typeof patientSchema>>({
    resolver: zodResolver(patientSchema),
    defaultValues: patient
      ? { nameEn: patient.name.en, nameAr: patient.name.ar, phone: patient.phone.replace(/^\+20/, "0"), email: patient.email ?? "", gender: patient.gender, birthDate: toLocalDate(new Date(patient.birthDate)), status: patient.status, source: patient.source, branchId: patient.branchId, assignedTo: patient.assignedTo ?? "" }
      : { nameEn: "", nameAr: "", phone: "", email: "", gender: "male", birthDate: "1990-01-01", status: "new", source: "walk_in", branchId: branchId === "all" ? "br_nasr" : branchId, assignedTo: "" },
  });

  const onSubmit = handleSubmit(async (v) => {
    const input = {
      name: { en: v.nameEn.trim(), ar: v.nameAr?.trim() || v.nameEn.trim() },
      phone: normalizePhone(v.phone),
      email: v.email || undefined,
      gender: v.gender,
      birthDate: new Date(v.birthDate).toISOString(),
      status: v.status as Patient["status"],
      source: v.source as LeadSource,
      branchId: v.branchId,
      assignedTo: v.assignedTo || null,
    };
    if (patient) {
      await update.mutateAsync({ id: patient.id, patch: input });
      toast.success(t("forms.patient.updated"), { description: v.nameEn });
    } else {
      const p = await create.mutateAsync({ ...input, tags: [] });
      toast.success(t("forms.patient.created"), { description: `${v.nameEn} · ${p.code}`, action: { label: t("patients.actions.open"), onClick: () => router.push(`/patients/${p.id}`) } });
    }
    close();
  });

  const e = formState.errors;
  return (
    <form onSubmit={onSubmit} className="contents" noValidate>
      <DialogHeader icon={<UserRound className="size-4" />} title={isEdit ? t("forms.patient.editTitle") : t("forms.patient.title")} description={isEdit ? t("forms.patient.editDescription") : t("forms.patient.description")} />
      <DialogBody className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label={t("forms.fields.nameEn")} error={e.nameEn?.message}>
          <Input autoFocus placeholder="Mahmoud Ali" aria-invalid={!!e.nameEn} {...register("nameEn")} />
        </Field>
        <Field label={t("forms.fields.nameAr")} optional>
          <Input dir="rtl" placeholder="محمود علي" {...register("nameAr")} />
        </Field>
        <Field label={t("forms.fields.phone")} error={e.phone?.message}>
          <Input dir="ltr" inputMode="tel" placeholder="011 2345 6789" aria-invalid={!!e.phone} {...register("phone")} />
        </Field>
        <Field label={t("forms.fields.email")} error={e.email?.message} optional>
          <Input dir="ltr" type="email" placeholder="name@example.com" {...register("email")} />
        </Field>
        <Field label={t("forms.fields.gender")}>
          <Segmented control={control} name="gender" options={[{ value: "male", label: t("forms.fields.male") }, { value: "female", label: t("forms.fields.female") }]} />
        </Field>
        <Field label={t("forms.fields.birthDate")} error={e.birthDate?.message}>
          <Input type="date" dir="ltr" max={toLocalDate(new Date())} {...register("birthDate")} />
        </Field>
        <Field label={t("forms.fields.status")}>
          <SelectField control={control} name="status" options={(["new", "active", "inactive", "vip"] as const).map((s) => ({ value: s, label: t(`patientStatus.${s}`) }))} />
        </Field>
        <Field label={t("forms.fields.source")}>
          <SelectField control={control} name="source" options={opts.sources} />
        </Field>
        <Field label={t("forms.fields.branch")}>
          <SelectField control={control} name="branchId" options={opts.branches} />
        </Field>
        <Field label={t("forms.fields.assignee")} optional>
          <SelectField control={control} name="assignedTo" options={opts.staff} placeholder={t("common.unassigned")} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>{t("common.cancel")}</Button>
        <Button variant="primary" type="submit" disabled={create.isPending || update.isPending}>{isEdit ? t("common.save") : t("common.create")}</Button>
      </DialogFooter>
    </form>
  );
}

/* ======================= Reset ======================= */
function ResetDialog() {
  const { t } = useI18n();
  const close = useDialogs((s) => s.close);
  const reset = useResetDemo();
  return (
    <>
      <DialogHeader icon={<RotateCcw className="size-4" />} title={t("reset.title")} description={t("reset.description")} />
      <DialogFooter>
        <Button variant="ghost" onClick={close}>{t("common.cancel")}</Button>
        <Button
          variant="danger"
          disabled={reset.isPending}
          onClick={async () => {
            try {
              await reset.mutateAsync();
              toast.success(t("reset.done"));
            } catch {
              // Django mode: only owners/managers may reset
              toast.error(t("common.errorTitle"));
            }
            close();
          }}
        >
          {t("reset.confirm")}
        </Button>
      </DialogFooter>
    </>
  );
}

/* ======================= Host ======================= */
export function GlobalDialogs() {
  const open = useDialogs((s) => s.open);
  const close = useDialogs((s) => s.close);
  const kind = open === "search" ? null : open;
  return (
    <Dialog open={!!kind} onOpenChange={(o) => !o && close()}>
      {kind && (
        <DialogContent size={kind === "reset" ? "sm" : kind === "task" ? "md" : "lg"}>
          {kind === "lead" && <LeadDialog />}
          {kind === "patient" && <PatientDialog />}
          {kind === "task" && <TaskDialog />}
          {kind === "appointment" && <AppointmentDialog />}
          {kind === "reset" && <ResetDialog />}
        </DialogContent>
      )}
    </Dialog>
  );
}

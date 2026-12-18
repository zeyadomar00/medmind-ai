"use client";

import * as React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { CalendarClock, CalendarPlus, Loader2 } from "lucide-react";
import type { AppointmentStatus, Patient } from "@/types";
import type { AppointmentItem } from "@/types/api";
import { closeHourFor, hoursFor, isOpenDay, openHourFor } from "@/lib/clinic-settings";
import { useClinicSchedule } from "@/hooks/use-clinic-settings";
import { getPatientById, getPatients } from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs, useUi } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Avatar, Input, Skeleton } from "@/components/ui/primitives";
import { DialogBody, DialogFooter, DialogHeader } from "@/components/ui/overlays";
import { Field, Segmented, SelectField, toLocalDate, zRequired } from "@/components/forms/fields";
import { useCreateAppointment } from "@/features/patients/api";
import { useAppointments, useUpdateAppointment } from "./api";

const MIN = 60_000;
const DURATIONS = [15, 30, 45, 60, 90, 120, 150, 180];
const INITIAL_STATUSES: AppointmentStatus[] = ["requested", "pending", "confirmed"];

/** Slots across the day's opening hours at the configured step, e.g. "10:00" … "21:30" */
function slotsFor(day: Date | null, step: number) {
  if (!day || !isOpenDay(day)) return [];
  const from = openHourFor(day) * 60;
  const to = closeHourFor(day) * 60;
  const out: string[] = [];
  for (let mins = from; mins < to; mins += step) out.push(`${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`);
  return out;
}

const toLocalTime = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const atLocal = (date: string, time: string) => new Date(`${date}T${time}`);

/* ---------------- entry point (from the global dialog host) ---------------- */
export function AppointmentDialog() {
  const ctx = useDialogs((s) => s.context);
  const [picked, setPicked] = React.useState<string | null>(null);
  const patientId = ctx.appointment?.patientId ?? ctx.patientId ?? picked;
  const { data: patient, isLoading } = useQuery({ queryKey: ["patients", "byId", patientId], queryFn: () => getPatientById(patientId!), enabled: !!patientId });
  if (!patientId) return <PatientPicker onPick={setPicked} />;
  if (isLoading || !patient) {
    return (
      <div className="space-y-3 p-6">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  return <BookingForm patient={patient} appointment={ctx.appointment} prefill={{ startAt: ctx.startAt, doctorId: ctx.doctorId }} onChangePatient={!ctx.patientId && !ctx.appointment ? () => setPicked(null) : undefined} />;
}

/** First step of quick-create: choose who the appointment is for */
function PatientPicker({ onPick }: { onPick: (id: string) => void }) {
  const { t, l, fmt } = useI18n();
  const close = useDialogs((s) => s.close);
  const branchId = useUi((s) => s.branchId);
  const [q, setQ] = React.useState("");
  const { data, isFetching } = useQuery({
    queryKey: ["patients", "picker", q, branchId],
    queryFn: () => getPatients({ search: q || undefined, branchId, pageSize: 8, sort: { field: "lastVisitAt", dir: "desc" } }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <DialogHeader icon={<CalendarPlus className="size-4" />} title={t("forms.appointment.title")} description={t("forms.appointment.pickPatient")} />
      <DialogBody className="space-y-3">
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("patients.search")} />
        <div className={cn("max-h-80 space-y-1 overflow-y-auto transition-opacity", isFetching && "opacity-70")}>
          {data?.results.length === 0 && <p className="py-6 text-center text-[13px] text-muted-foreground">{t("patients.empty.title")}</p>}
          {data?.results.map((p) => (
            <button key={p.id} onClick={() => onPick(p.id)} className="flex w-full items-center gap-3 rounded-lg border border-transparent px-2.5 py-2 text-start hover:border-border hover:bg-accent">
              <Avatar name={p.name} size={30} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-semibold">{l(p.name)}</div>
                <div className="truncate text-[11.5px] text-muted-foreground tabular">
                  {p.code} · <span dir="ltr">{fmt.phone(p.phone)}</span>
                </div>
              </div>
              {p.nextAppointmentAt && <span className="shrink-0 text-[11px] text-info">{fmt.dateShort(p.nextAppointmentAt)}</span>}
            </button>
          ))}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          {t("common.cancel")}
        </Button>
      </DialogFooter>
    </>
  );
}

/* ---------------- the form ---------------- */
const schema = z.object({
  serviceId: zRequired,
  branchId: zRequired,
  doctorId: zRequired,
  date: zRequired,
  time: z.string().min(1, "forms.appointment.pickTime"),
  durationMin: z.string(),
  status: z.string(),
  notes: z.string().optional(),
});
type Form = z.input<typeof schema>;

const ERROR_KEYS: Record<string, string> = {
  conflict: "forms.appointment.conflictShort",
  closed: "forms.appointment.closedFriday",
  outside_hours: "forms.appointment.outsideHours",
  too_soon: "forms.appointment.tooSoon",
  past: "forms.appointment.past",
};

function BookingForm({
  patient,
  appointment,
  prefill,
  onChangePatient,
}: {
  patient: Patient;
  appointment?: AppointmentItem;
  prefill: { startAt?: string; doctorId?: string };
  onChangePatient?: () => void;
}) {
  const { t, l, fmt } = useI18n();
  const { data: ref, serviceById, staffById } = useReference();
  const close = useDialogs((s) => s.close);
  const create = useCreateAppointment();
  const update = useUpdateAppointment();
  const isEdit = !!appointment;

  const initial = React.useMemo(() => {
    if (appointment) {
      const d = new Date(appointment.startAt);
      return { date: toLocalDate(d), time: toLocalTime(d) };
    }
    if (prefill.startAt) {
      const d = new Date(prefill.startAt);
      return { date: toLocalDate(d), time: toLocalTime(d) };
    }
    const d = new Date(Date.now() + 86_400_000);
    return { date: toLocalDate(d), time: "" };
  }, [appointment, prefill.startAt]);

  const prefillDoctor = prefill.doctorId ? staffById.get(prefill.doctorId) : undefined;
  const { register, control, handleSubmit, formState, setValue, setError } = useForm<Form, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      serviceId: appointment?.serviceId ?? "",
      branchId: appointment?.branchId ?? prefillDoctor?.branchId ?? patient.branchId,
      doctorId: appointment?.doctorId ?? prefill.doctorId ?? "",
      date: initial.date,
      time: initial.time,
      durationMin: String(appointment?.durationMin ?? ""),
      status: "pending",
      notes: appointment?.notes ?? "",
    },
  });
  const [serviceId, branchId, doctorId, date, time, durationRaw] = useWatch({ control, name: ["serviceId", "branchId", "doctorId", "date", "time", "durationMin"] });
  const service = serviceById.get(serviceId);
  const duration = Number(durationRaw) || service?.durationMin || 30;

  // Doctors who offer this service at the branch
  const doctors = (ref?.staff ?? []).filter((s) => s.role === "doctor" && s.active !== false && s.branchId === branchId && (!service || service.specialty === "general" || s.specialty === service.specialty));
  React.useEffect(() => {
    if (doctors.length && !doctors.some((d) => d.id === doctorId)) setValue("doctorId", doctors[0].id);
  }, [doctors.map((d) => d.id).join(), doctorId, setValue]); // eslint-disable-line react-hooks/exhaustive-deps
  // Service change → its default duration
  const lastService = React.useRef(serviceId);
  React.useEffect(() => {
    if (service && (lastService.current !== serviceId || !durationRaw)) setValue("durationMin", String(service.durationMin));
    lastService.current = serviceId;
  }, [serviceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Availability: the doctor's other appointments that day
  const dayStart = date ? new Date(`${date}T00:00`) : null;
  const range = dayStart && doctorId ? { from: dayStart.toISOString(), to: new Date(dayStart.getTime() + 86_400_000).toISOString(), doctorIds: [doctorId] } : null;
  const { data: dayAppts, isFetching: loadingSlots } = useAppointments(range, { branchAware: false });
  const busy = (dayAppts ?? [])
    .filter((a) => a.id !== appointment?.id && a.status !== "cancelled" && a.status !== "no_show")
    .map((a) => [new Date(a.startAt).getTime(), new Date(a.startAt).getTime() + a.durationMin * MIN] as const);
  const { booking } = useClinicSchedule();
  const SLOTS = slotsFor(dayStart, booking.slotMinutes);
  const dayHours = dayStart ? hoursFor(dayStart) : null;
  const earliest = Date.now() + booking.minNoticeHours * 3_600_000;
  const slotState = (s: string): "free" | "booked" | "past" | "late" => {
    const start = atLocal(date, s).getTime();
    const end = start + duration * MIN;
    if (start < earliest) return "past";
    if (dayStart && end > atLocal(date, `${String(closeHourFor(dayStart)).padStart(2, "0")}:00`).getTime()) return "late";
    return busy.some(([a, b]) => start < b && end > a) ? "booked" : "free";
  };
  const freeCount = SLOTS.filter((s) => slotState(s) === "free").length;

  const onSubmit = handleSubmit(async (v) => {
    const start = atLocal(v.date, v.time);
    const payload = { doctorId: v.doctorId, serviceId: v.serviceId, branchId: v.branchId, startAt: start.toISOString(), durationMin: Number(v.durationMin) || undefined, notes: v.notes || "" };
    try {
      if (appointment) {
        await update.mutateAsync({ id: appointment.id, patch: payload });
        toast.success(t("forms.appointment.updated"), { description: `${l(patient.name)} · ${fmt.dateTime(start)}` });
      } else {
        await create.mutateAsync({ ...payload, patientId: patient.id, status: v.status as AppointmentStatus, notes: v.notes || undefined });
        toast.success(t("forms.appointment.created"), { description: `${l(patient.name)} · ${fmt.dateTime(start)}` });
      }
      close();
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (ERROR_KEYS[code]) setError("time", { message: code === "conflict" ? t("forms.appointment.conflict", { doctor: l(staffById.get(v.doctorId)?.name) }) : ERROR_KEYS[code] });
      else toast.error(t("common.errorTitle"));
    }
  });

  const e = formState.errors;
  const pending = create.isPending || update.isPending;
  return (
    <form onSubmit={onSubmit} className="contents" noValidate>
      <DialogHeader
        icon={isEdit ? <CalendarClock className="size-4" /> : <CalendarPlus className="size-4" />}
        title={isEdit ? t("forms.appointment.editTitle") : t("forms.appointment.title")}
        description={isEdit ? t("forms.appointment.editDescription") : t("forms.appointment.description")}
      />
      <DialogBody className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/50 px-3 py-2 sm:col-span-2">
          <Avatar name={patient.name} size={28} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold">{l(patient.name)}</div>
            <div className="text-[11.5px] text-muted-foreground tabular">
              {patient.code} · <span dir="ltr">{fmt.phone(patient.phone)}</span>
            </div>
          </div>
          {onChangePatient && (
            <Button size="xs" variant="ghost" onClick={onChangePatient}>
              {t("forms.appointment.changePatient")}
            </Button>
          )}
        </div>
        <Field label={t("forms.appointment.service")} error={e.serviceId?.message} className="sm:col-span-2">
          <SelectField
            control={control}
            name="serviceId"
            placeholder={t("forms.fields.select")}
            options={(ref?.services ?? []).map((s) => ({ value: s.id, label: `${l(s.name)} · ${t("forms.appointment.duration", { n: s.durationMin })}` }))}
          />
        </Field>
        <Field label={t("forms.fields.branch")}>
          <SelectField control={control} name="branchId" options={(ref?.branches ?? []).map((b) => ({ value: b.id, label: l(b.name) }))} />
        </Field>
        <Field label={t("forms.appointment.doctor")} error={e.doctorId?.message ?? (serviceId && !doctors.length ? "forms.appointment.noDoctor" : undefined)}>
          <SelectField control={control} name="doctorId" placeholder={t("forms.fields.select")} options={doctors.map((d) => ({ value: d.id, label: l(d.name) }))} />
        </Field>
        <Field label={t("forms.appointment.date")} error={e.date?.message}>
          <Input type="date" dir="ltr" min={toLocalDate(new Date())} {...register("date")} />
        </Field>
        <Field label={t("forms.appointment.durationLabel")}>
          <SelectField control={control} name="durationMin" options={DURATIONS.map((n) => ({ value: String(n), label: t("forms.appointment.duration", { n }) }))} />
        </Field>

        {/* Time slots with availability */}
        <div className="space-y-1.5 sm:col-span-2">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold">
            {t("forms.appointment.time")}
            {loadingSlots && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
            {doctorId && !loadingSlots && <span className="text-[11.5px] font-normal text-muted-foreground">{t("forms.appointment.freeSlots", { n: fmt.number(freeCount) })}</span>}
            <span className="ms-auto inline-flex items-center gap-1 text-[11px] font-normal text-muted-foreground">
              <span className="size-2.5 rounded-sm bg-muted ring-1 ring-border-strong ring-inset" /> {t("forms.appointment.booked")}
            </span>
          </div>
          {dayHours && (
            <p className="text-[11.5px] text-muted-foreground">
              {isOpenDay(dayStart!) ? t("forms.appointment.dayHours", { from: fmt.time(new Date(2000, 0, 1, dayHours.from)), to: fmt.time(new Date(2000, 0, 1, dayHours.to % 24)) }) : t("forms.appointment.dayClosed")}
              {booking.minNoticeHours > 0 && ` · ${t("forms.appointment.minNotice", { n: booking.minNoticeHours })}`}
            </p>
          )}
          {(
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
              {SLOTS.map((s) => {
                const state = slotState(s);
                const active = time === s;
                return (
                  <button
                    key={s}
                    type="button"
                    disabled={state !== "free" && !active}
                    onClick={() => setValue("time", s, { shouldValidate: true })}
                    className={cn(
                      "h-8 rounded-md border text-[12px] font-medium tabular transition-colors",
                      active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:border-primary/50 hover:bg-primary-soft",
                      state === "booked" && !active && "cursor-not-allowed border-border-strong bg-muted text-subtle-foreground line-through",
                      (state === "past" || state === "late") && !active && "cursor-not-allowed opacity-40",
                    )}
                    title={state === "booked" ? t("forms.appointment.booked") : undefined}
                  >
                    {fmt.time(atLocal("2000-01-01", s))}
                  </button>
                );
              })}
            </div>
          )}
          {e.time?.message && <p className="text-[11.5px] text-danger">{t(e.time.message as "forms.appointment.past")}</p>}
        </div>

        {!isEdit && (
          <Field label={t("forms.appointment.initialStatus")} className="sm:col-span-2">
            <Segmented control={control} name="status" options={INITIAL_STATUSES.map((s) => ({ value: s, label: t(`apptStatus.${s}`) }))} />
          </Field>
        )}
        <Field label={t("forms.appointment.notes")} optional className="sm:col-span-2">
          <Input placeholder={t("forms.appointment.notesPlaceholder")} {...register("notes")} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          {t("common.cancel")}
        </Button>
        <Button variant="primary" type="submit" disabled={pending}>
          {pending && <Loader2 className="animate-spin" />}
          {isEdit ? t("common.save") : t("forms.appointment.title")}
        </Button>
      </DialogFooter>
    </form>
  );
}

"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { CheckSquare, Link2, Search, X } from "lucide-react";
import type { ID, LocalizedText, Priority, TaskCategory } from "@/types";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useCreateTask, useReference } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Avatar, Input, Popover, PopoverContent, PopoverTrigger } from "@/components/ui/primitives";
import { DialogBody, DialogFooter, DialogHeader } from "@/components/ui/overlays";
import { Field, SelectField, toLocalInput, zRequired } from "@/components/forms/fields";
import { useDebouncedValue } from "@/components/shared/filters";
import { StageBadge } from "@/components/shared/domain";
import { useUpdateTask } from "./api";

export const TASK_CATEGORIES: TaskCategory[] = ["call", "follow_up", "confirm_appointment", "reply_lead", "post_visit"];
export const TASK_PRIORITIES: Priority[] = ["urgent", "high", "medium", "low"];

const schema = z.object({
  title: z.string().trim().min(3, "forms.errors.name"),
  category: zRequired,
  assignedTo: zRequired,
  dueAt: zRequired,
  priority: zRequired,
});
type Form = z.input<typeof schema>;

interface Subject {
  patientId: ID | null;
  leadId: ID | null;
  name: LocalizedText | null;
}

export function TaskDialog() {
  const { t, l, locale } = useI18n();
  const { data: ref, currentUser } = useReference();
  const ctx = useDialogs((s) => s.context);
  const close = useDialogs((s) => s.close);
  const create = useCreateTask();
  const update = useUpdateTask();
  const editing = ctx.task;

  const due = new Date(Date.now() + 86_400_000);
  due.setHours(12, 0, 0, 0);
  const { register, control, handleSubmit, formState } = useForm<Form, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: editing
      ? {
          title: locale === "ar" && editing.titleAr ? editing.titleAr : editing.title,
          category: editing.category,
          assignedTo: editing.assignedTo,
          dueAt: toLocalInput(new Date(editing.dueAt)),
          priority: editing.priority,
        }
      : { title: "", category: "follow_up", assignedTo: currentUser?.id ?? "", dueAt: toLocalInput(due), priority: "medium" },
  });

  // Linked patient / lead (prefilled from where the dialog was opened)
  const [subject, setSubject] = React.useState<Subject>(() =>
    editing ? { patientId: editing.patientId, leadId: editing.leadId, name: editing.subject?.name ?? null } : { patientId: ctx.patientId ?? null, leadId: ctx.leadId ?? null, name: null },
  );
  const needsName = !subject.name && (subject.patientId || subject.leadId);
  const { data: resolved } = useQuery({
    queryKey: ["task-subject", subject.patientId, subject.leadId],
    queryFn: async () => (subject.patientId ? (await api.getPatientById(subject.patientId))?.name : (await api.getLeadById(subject.leadId!))?.name) ?? null,
    enabled: !!needsName,
  });
  const subjectName = subject.name ?? resolved ?? null;

  const staffOptions = (ref?.staff ?? []).filter((s) => s.role !== "doctor" && s.active !== false).map((s) => ({ value: s.id, label: `${l(s.name)} · ${t(`roles.${s.role}`)}` }));

  const onSubmit = handleSubmit(async (v) => {
    const payload = {
      title: v.title.trim(),
      category: v.category as TaskCategory,
      assignedTo: v.assignedTo,
      dueAt: new Date(v.dueAt).toISOString(),
      priority: v.priority as Priority,
      patientId: subject.patientId,
      leadId: subject.leadId,
    };
    if (editing) {
      // Keep the generated translation unless the title actually changed
      const original = locale === "ar" && editing.titleAr ? editing.titleAr : editing.title;
      const { title, ...rest } = payload;
      await update.mutateAsync({ id: editing.id, patch: title !== original ? payload : rest });
      toast.success(t("forms.task.updated"), { description: title });
    } else {
      await create.mutateAsync(payload);
      toast.success(t("forms.task.created"), { description: v.title });
    }
    close();
  });

  const e = formState.errors;
  return (
    <form onSubmit={onSubmit} className="contents" noValidate>
      <DialogHeader
        icon={<CheckSquare className="size-4" />}
        title={editing ? t("forms.task.editTitle") : t("forms.task.title")}
        description={editing ? t("forms.task.editDescription") : t("forms.task.description")}
      />
      <DialogBody className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field label={t("forms.fields.title")} error={e.title?.message} className="sm:col-span-2">
          <Input autoFocus placeholder={t("taskCategory.follow_up")} aria-invalid={!!e.title} {...register("title")} />
        </Field>
        <Field label={t("forms.task.relatedTo")} optional className="sm:col-span-2">
          <SubjectPicker value={subject} name={subjectName} onChange={setSubject} />
        </Field>
        <Field label={t("forms.fields.category")}>
          <SelectField control={control} name="category" options={TASK_CATEGORIES.map((c) => ({ value: c, label: t(`taskCategory.${c}`) }))} />
        </Field>
        <Field label={t("forms.fields.priority")}>
          <SelectField control={control} name="priority" options={TASK_PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) }))} />
        </Field>
        <Field label={t("forms.fields.assignee")} error={e.assignedTo?.message}>
          <SelectField control={control} name="assignedTo" options={staffOptions} />
        </Field>
        <Field label={t("forms.fields.dueDate")} error={e.dueAt?.message}>
          <Input type="datetime-local" dir="ltr" {...register("dueAt")} />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="ghost" onClick={close}>
          {t("common.cancel")}
        </Button>
        <Button variant="primary" type="submit" disabled={create.isPending || update.isPending}>
          {editing ? t("common.save") : t("common.create")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Search patients & leads (uses the global search endpoint) */
function SubjectPicker({ value, name, onChange }: { value: Subject; name: LocalizedText | null; onChange: (s: Subject) => void }) {
  const { t, l, fmt } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const debounced = useDebouncedValue(q, 200);
  const { data, isFetching } = useQuery({ queryKey: ["search", debounced], queryFn: () => api.globalSearch(debounced), enabled: open && debounced.trim().length > 0 });
  const linked = !!(value.patientId || value.leadId);

  return (
    <div className="flex items-center gap-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              "flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-input bg-card px-3 text-start text-[13px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              !linked && "text-subtle-foreground",
            )}
          >
            {linked && name ? <Avatar name={name} size={20} /> : <Link2 className="size-4 shrink-0" />}
            <span className="truncate">{linked ? (name ? l(name) : "…") : t("forms.task.noSubject")}</span>
            {linked && <span className="ms-auto shrink-0 text-[11px] text-muted-foreground">{value.patientId ? t("inbox.context.patient") : t("inbox.context.lead")}</span>}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-72 p-0">
          <div className="flex items-center gap-2 border-b border-border px-2.5">
            <Search className="size-4 text-subtle-foreground" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("forms.task.relatedSearch")} className="h-9 flex-1 bg-transparent text-[13px] outline-none placeholder:text-subtle-foreground" />
          </div>
          <div className={cn("max-h-64 overflow-y-auto p-1 transition-opacity", isFetching && "opacity-70")}>
            {!debounced.trim() && <p className="px-3 py-4 text-center text-[12px] text-muted-foreground">{t("search.hint")}</p>}
            {debounced.trim() && data && !data.patients.length && !data.leads.length && <p className="px-3 py-4 text-center text-[12px] text-muted-foreground">{t("search.empty", { q: debounced })}</p>}
            {data?.patients.map((p) => (
              <button key={p.id} type="button" onClick={() => (onChange({ patientId: p.id, leadId: null, name: p.name }), setOpen(false))} className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-start hover:bg-accent">
                <Avatar name={p.name} size={24} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{l(p.name)}</span>
                  <span className="block truncate text-[11px] text-muted-foreground tabular">
                    {p.code} · <span dir="ltr">{fmt.phone(p.phone)}</span>
                  </span>
                </span>
                <span className="text-[11px] text-muted-foreground">{t("inbox.context.patient")}</span>
              </button>
            ))}
            {data?.leads.map((ld) => (
              <button key={ld.id} type="button" onClick={() => (onChange({ patientId: null, leadId: ld.id, name: ld.name }), setOpen(false))} className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-start hover:bg-accent">
                <Avatar name={ld.name} size={24} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{l(ld.name)}</span>
                  <span className="block truncate text-[11px] text-muted-foreground tabular" dir="ltr">
                    {fmt.phone(ld.phone)}
                  </span>
                </span>
                <StageBadge stage={ld.stage} />
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      {linked && (
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("forms.task.clearSubject")} title={t("forms.task.clearSubject")} onClick={() => onChange({ patientId: null, leadId: null, name: null })}>
          <X />
        </Button>
      )}
    </div>
  );
}

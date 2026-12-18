"use client";

import * as React from "react";
import { Controller, type Control, type FieldValues, type Path } from "react-hook-form";
import { z } from "zod";
import { Label } from "@/components/ui/primitives";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/overlays";
import { useI18n, type TKey } from "@/i18n";
import { cn } from "@/lib/utils";

/* ---------------- shared validation ---------------- */
export const EG_PHONE = /^(\+20|0020|0)?1[0125]\d{8}$/;
export const normalizePhone = (raw: string) => {
  const digits = raw.replace(/[\s\-()]/g, "");
  const m = digits.match(/1[0125]\d{8}$/);
  return m ? `+20${m[0]}` : digits;
};
export const zPhone = z.string().transform((s) => s.replace(/[\s\-()]/g, "")).pipe(z.string().regex(EG_PHONE, "forms.errors.phone"));
export const zName = z.string().trim().min(3, "forms.errors.name");
export const zOptionalEmail = z.union([z.literal(""), z.email("forms.errors.email")]).optional();
export const zRequired = z.string().min(1, "forms.errors.required");

/* ---------------- field shell ---------------- */
export function Field({ label, error, hint, children, className, optional }: { label: string; error?: string; hint?: string; children: React.ReactNode; className?: string; optional?: boolean }) {
  const { t } = useI18n();
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label className="flex items-center gap-1">
        {label}
        {optional && <span className="text-[11px] font-normal text-subtle-foreground">· {t("common.optional")}</span>}
      </Label>
      {children}
      {error ? <p className="text-[11.5px] text-danger">{t(error as TKey)}</p> : hint ? <p className="text-[11.5px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function SelectField<T extends FieldValues>({
  control,
  name,
  options,
  placeholder,
}: {
  control: Control<T>;
  name: Path<T>;
  options: { value: string; label: React.ReactNode }[];
  placeholder?: string;
}) {
  const { t } = useI18n();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <Select value={(field.value as string) ?? ""} onValueChange={field.onChange}>
          <SelectTrigger aria-invalid={!!fieldState.error} onBlur={field.onBlur}>
            <SelectValue placeholder={placeholder ?? t("forms.fields.select")} />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    />
  );
}

/** Two-option segmented control bound to a form field */
export function Segmented<T extends FieldValues>({ control, name, options }: { control: Control<T>; name: Path<T>; options: { value: string; label: string }[] }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="inline-flex h-8 w-full rounded-md border border-input bg-muted p-0.5">
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => field.onChange(o.value)}
              className={cn("flex-1 rounded-[5px] text-[12.5px] font-medium transition-colors", field.value === o.value ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    />
  );
}

/** Local datetime-input helpers */
export const toLocalInput = (d: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const toLocalDate = (d: Date) => toLocalInput(d).slice(0, 10);

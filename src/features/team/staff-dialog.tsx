"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Specialty, Staff, StaffRole } from "@/types";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/overlays";

export const ROLES: StaffRole[] = ["owner", "manager", "receptionist", "coordinator", "doctor"];
export const SPECIALTIES: Specialty[] = ["dentistry", "dermatology", "orthopedics", "general"];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Refresh everything that shows staff/branches/services */
export function useInvalidateSetup() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["reference"] });
    qc.invalidateQueries({ queryKey: ["analytics"] });
    qc.invalidateQueries({ queryKey: ["auth"] });
  };
}

export function StaffDialog({ open, onOpenChange, staff, presetRole }: { open: boolean; onOpenChange: (v: boolean) => void; staff?: Staff | null; presetRole?: StaffRole }) {
  const { t, l } = useI18n();
  const { data: ref, currentUser } = useReference();
  const invalidate = useInvalidateSetup();
  const blank = { nameEn: "", nameAr: "", role: presetRole ?? ("receptionist" as StaffRole), branchId: ref?.branches[0]?.id ?? "", email: "", phone: "", specialty: "" as Specialty | "" };
  const [f, setF] = React.useState(blank);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (!open) return;
    setErrors({});
    setF(staff ? { nameEn: staff.name.en, nameAr: staff.name.ar, role: staff.role, branchId: staff.branchId, email: staff.email, phone: staff.phone, specialty: staff.specialty ?? "" } : blank);
  }, [open, staff?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useMutation({
    mutationFn: () => {
      const input = { name: { en: f.nameEn.trim(), ar: f.nameAr.trim() }, role: f.role, branchId: f.branchId, email: f.email.trim(), phone: f.phone.trim(), specialty: f.role === "doctor" ? f.specialty : "" };
      return staff ? api.updateStaff(staff.id, input) : api.createStaff(input);
    },
    onSuccess: (s) => {
      invalidate();
      toast.success(staff ? t("team.updated") : t("team.created", { name: l(s.name) }));
      onOpenChange(false);
    },
    onError: (e: Error) => {
      const code = e.message;
      if (code === "duplicate_email") setErrors({ email: t("team.errors.duplicate_email") });
      else toast.error(code === "forbidden" ? t("team.errors.forbidden") : t("common.errorTitle"));
    },
  });

  const submit = () => {
    const e: Record<string, string> = {};
    if (!f.nameEn.trim() && !f.nameAr.trim()) e.name = t("team.errors.name");
    if (f.email.trim() && !EMAIL.test(f.email.trim())) e.email = t("team.errors.email");
    setErrors(e);
    if (!Object.keys(e).length) save.mutate();
  };
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  // Only the owner can hand out (or edit) the owner role
  const roles = ROLES.filter((r) => r !== "owner" || currentUser?.role === "owner" || staff?.role === "owner");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader title={staff ? t("team.edit") : t("team.add")} />
        <DialogBody className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <L label={t("team.fields.nameEn")} error={errors.name}>
              <Input value={f.nameEn} onChange={(e) => set({ nameEn: e.target.value })} />
            </L>
            <L label={t("team.fields.nameAr")}>
              <Input dir="rtl" value={f.nameAr} onChange={(e) => set({ nameAr: e.target.value })} />
            </L>
            <L label={t("team.fields.role")}>
              <Select value={f.role} onValueChange={(v) => set({ role: v as StaffRole })} disabled={staff?.role === "owner"}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((r) => (
                    <SelectItem key={r} value={r}>
                      {t(`roles.${r}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </L>
            <L label={t("team.fields.branch")}>
              <Select value={f.branchId} onValueChange={(v) => set({ branchId: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(ref?.branches ?? []).map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {l(b.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </L>
            {f.role === "doctor" && (
              <L label={t("team.fields.specialty")}>
                <Select value={f.specialty || "general"} onValueChange={(v) => set({ specialty: v as Specialty })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SPECIALTIES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {t(`specialty.${s}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </L>
            )}
            <L label={t("team.fields.email")} error={errors.email}>
              <Input dir="ltr" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} />
            </L>
            <L label={t("team.fields.phone")}>
              <Input dir="ltr" value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
            </L>
          </div>
          {!staff && <p className="rounded-lg bg-muted px-3 py-2 text-[12px] text-muted-foreground">{t("team.loginNote")}</p>}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={submit} disabled={save.isPending}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function L({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[12px] font-medium text-muted-foreground">{label}</span>
      {children}
      {error && <span className="block text-[11.5px] text-danger">{error}</span>}
    </label>
  );
}

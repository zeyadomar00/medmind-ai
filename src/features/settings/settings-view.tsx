"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import {
  Bell,
  Bot,
  Building2,
  CalendarClock,
  Check,
  Clock,
  Columns3,
  Globe,
  Hospital,
  Languages,
  Lock,
  Minus,
  Palette,
  Pencil,
  Plug,
  Plus,
  ShieldCheck,
  Stethoscope,
  Tags,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import type { Branch, ClinicHours, ClinicSettings, NotificationKind, Service, Specialty, Staff, StaffRole } from "@/types";
import * as api from "@/lib/api";
import { NOTIFICATION_KINDS, resolveSettings } from "@/lib/clinic-settings";
import { useI18n, type TKey } from "@/i18n";
import { useDemoMode, useReference } from "@/hooks/queries";
import { SETTINGS_KEY, useClinicSettings } from "@/hooks/use-clinic-settings";
import { CLINIC } from "@/mock-data/seeds";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardHeader } from "@/components/ui/display";
import { Input, Skeleton, Switch } from "@/components/ui/primitives";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/overlays";
import { Table, Td, Th } from "@/components/tables/table";
import { cn } from "@/lib/utils";
import { L, SPECIALTIES, StaffDialog, useInvalidateSetup } from "@/features/team/staff-dialog";

type SectionKey =
  | "profile"
  | "branches"
  | "doctors"
  | "services"
  | "hours"
  | "appointments"
  | "crm"
  | "pipeline"
  | "ai"
  | "notifications"
  | "integrations"
  | "team"
  | "roles"
  | "language"
  | "appearance";

const GROUPS: { key: "clinic" | "operations" | "automation" | "people" | "personal"; items: { key: SectionKey; icon: LucideIcon }[] }[] = [
  { key: "clinic", items: [{ key: "profile", icon: Hospital }, { key: "branches", icon: Building2 }, { key: "doctors", icon: Stethoscope }, { key: "services", icon: Tags }, { key: "hours", icon: Clock }] },
  { key: "operations", items: [{ key: "appointments", icon: CalendarClock }, { key: "crm", icon: UsersRound }, { key: "pipeline", icon: Columns3 }] },
  { key: "automation", items: [{ key: "ai", icon: Bot }, { key: "notifications", icon: Bell }, { key: "integrations", icon: Plug }] },
  { key: "people", items: [{ key: "team", icon: UsersRound }, { key: "roles", icon: ShieldCheck }] },
  { key: "personal", items: [{ key: "language", icon: Languages }, { key: "appearance", icon: Palette }] },
];
const ALL = GROUPS.flatMap((g) => g.items.map((i) => i.key));
const PERSONAL: SectionKey[] = ["language", "appearance"];
const MANAGERS: StaffRole[] = ["owner", "manager"];

export function SettingsView() {
  const { t } = useI18n();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { currentUser } = useReference();
  const settings = useClinicSettings();
  const section = (ALL as string[]).includes(params.get("section") ?? "") ? (params.get("section") as SectionKey) : "profile";
  const go = (s: SectionKey) => router.replace(s === "profile" ? pathname : `${pathname}?section=${s}`, { scroll: false });
  const canManage = !!currentUser && MANAGERS.includes(currentUser.role);
  const readOnly = !canManage && !PERSONAL.includes(section);

  return (
    <div className="mx-auto max-w-[1280px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader title={t("settings.title")} description={t("settings.subtitle")} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[230px_1fr]">
        {/* Section nav: list on desktop, select on mobile */}
        <div className="lg:hidden">
          <Select value={section} onValueChange={(v) => go(v as SectionKey)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ALL.map((k) => (
                <SelectItem key={k} value={k}>
                  {t(`settings.sections.${k}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <nav className="sticky top-20 hidden space-y-4 self-start lg:block">
          {GROUPS.map((g) => (
            <div key={g.key}>
              <div className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-subtle-foreground uppercase">{t(`settings.groups.${g.key}`)}</div>
              {g.items.map(({ key, icon: Icon }) => (
                <button
                  key={key}
                  onClick={() => go(key)}
                  className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[13px] transition-colors", section === key ? "bg-primary-soft font-semibold text-primary-soft-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}
                >
                  <Icon className="size-4 shrink-0" />
                  {t(`settings.sections.${key}`)}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="min-w-0 space-y-4">
          {readOnly && (
            <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-[12.5px] text-muted-foreground">
              <Lock className="size-3.5" />
              {t("settings.readOnly")}
            </p>
          )}
          {!settings.data && !PERSONAL.includes(section) ? (
            <Card className="space-y-3 p-5">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-40 w-full" />
            </Card>
          ) : (
            <Section key={section} section={section} settings={settings.data ?? {}} disabled={readOnly} />
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ section, settings, disabled }: { section: SectionKey; settings: Partial<ClinicSettings>; disabled: boolean }) {
  const props = { settings, disabled };
  switch (section) {
    case "profile": return <ProfileSection {...props} />;
    case "branches": return <BranchesSection disabled={disabled} />;
    case "doctors": return <DoctorsSection disabled={disabled} />;
    case "services": return <ServicesSection disabled={disabled} />;
    case "hours": return <HoursSection {...props} />;
    case "appointments": return <AppointmentsSection {...props} />;
    case "crm": return <CrmSection {...props} />;
    case "pipeline": return <PipelineSection {...props} />;
    case "ai": return <AiSection {...props} />;
    case "notifications": return <NotificationsSection {...props} />;
    case "integrations": return <IntegrationsSection />;
    case "team": return <TeamSection />;
    case "roles": return <RolesSection />;
    case "language": return <LanguageSection />;
    case "appearance": return <AppearanceSection />;
  }
}

/* ---------------- shared bits ---------------- */
function Panel({ section, children, action, footer }: { section: SectionKey; children: React.ReactNode; action?: React.ReactNode; footer?: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <Card>
      <CardHeader title={t(`settings.sections.${section}`)} description={t(`settings.hints.${section}`)} action={action} />
      <div className="space-y-4 px-5 pt-2 pb-5">{children}</div>
      {footer && <div className="flex justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>}
    </Card>
  );
}

function useSaveSection<K extends keyof ClinicSettings>(key: K) {
  const { t } = useI18n();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (value: ClinicSettings[K]) => api.updateClinicSettings({ [key]: value } as Partial<ClinicSettings>),
    onSuccess: (s) => {
      qc.setQueryData(SETTINGS_KEY, s);
      toast.success(t("settings.saved"));
    },
    onError: (e: Error) => toast.error(e.message === "invalid_hours" ? t("settings.hours.invalid") : t("common.errorTitle")),
  });
}

function SaveButton({ onClick, pending, disabled, dirty }: { onClick: () => void; pending: boolean; disabled: boolean; dirty: boolean }) {
  const { t } = useI18n();
  return (
    <Button onClick={onClick} disabled={disabled || pending || !dirty}>
      {t("settings.save")}
    </Button>
  );
}

function Segmented<T extends string | number>({ value, options, onChange, disabled }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className={cn("inline-flex flex-wrap rounded-lg bg-muted p-0.5", disabled && "pointer-events-none opacity-60")}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" onClick={() => onChange(o.value)} className={cn("rounded-md px-3 py-1.5 text-[12.5px] font-semibold transition-colors", value === o.value ? "bg-card text-foreground shadow-card" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function NumberSelect({ value, options, onChange, disabled, label }: { value: number; options: { value: number; label: string }[]; onChange: (v: number) => void; disabled?: boolean; label?: string }) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))} disabled={disabled}>
      <SelectTrigger className="w-full sm:w-72" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={String(o.value)}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function useDraft<T>(initial: T) {
  const [draft, setDraft] = React.useState(initial);
  const key = JSON.stringify(initial);
  React.useEffect(() => setDraft(initial), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [draft, setDraft, JSON.stringify(draft) !== key] as const;
}

/* ---------------- Clinic profile ---------------- */
function ProfileSection({ settings, disabled }: { settings: Partial<ClinicSettings>; disabled: boolean }) {
  const { t } = useI18n();
  const { data: ref } = useReference();
  const b = ref?.branches[0];
  const initial = settings.profile ?? { name: api.API_MODE === "mock" ? CLINIC.name : { en: "", ar: "" }, phone: b?.phone ?? "", email: "", website: "", address: b?.address ?? { en: "", ar: "" } };
  const [d, setD, dirty] = useDraft(initial);
  const save = useSaveSection("profile");
  return (
    <Panel section="profile" footer={<SaveButton onClick={() => save.mutate(d)} pending={save.isPending} disabled={disabled} dirty={dirty} />}>
      <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
        <L label={t("settings.profile.nameEn")}>
          <Input value={d.name.en} onChange={(e) => setD({ ...d, name: { ...d.name, en: e.target.value } })} />
        </L>
        <L label={t("settings.profile.nameAr")}>
          <Input dir="rtl" value={d.name.ar} onChange={(e) => setD({ ...d, name: { ...d.name, ar: e.target.value } })} />
        </L>
        <L label={t("settings.profile.phone")}>
          <Input dir="ltr" value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} />
        </L>
        <L label={t("settings.profile.email")}>
          <Input dir="ltr" type="email" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} />
        </L>
        <L label={t("settings.profile.website")}>
          <Input dir="ltr" value={d.website} onChange={(e) => setD({ ...d, website: e.target.value })} placeholder="https://" />
        </L>
        <span className="hidden sm:block" />
        <L label={t("settings.profile.addressEn")}>
          <Input value={d.address.en} onChange={(e) => setD({ ...d, address: { ...d.address, en: e.target.value } })} />
        </L>
        <L label={t("settings.profile.addressAr")}>
          <Input dir="rtl" value={d.address.ar} onChange={(e) => setD({ ...d, address: { ...d.address, ar: e.target.value } })} />
        </L>
      </fieldset>
    </Panel>
  );
}

/* ---------------- Branches ---------------- */
function BranchesSection({ disabled }: { disabled: boolean }) {
  const { t, l, fmt } = useI18n();
  const { data: ref } = useReference();
  const [editing, setEditing] = React.useState<Branch | null | "new">(null);
  return (
    <Panel
      section="branches"
      action={
        !disabled && (
          <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
            <Plus />
            {t("settings.branches.add")}
          </Button>
        )
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {(ref?.branches ?? []).map((b) => (
          <div key={b.id} className="rounded-lg border border-border p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-semibold">{l(b.name)}</div>
                <div className="mt-0.5 text-[12.5px] text-muted-foreground">{l(b.address) || "—"}</div>
                <div className="mt-1 text-[12.5px] text-muted-foreground tabular" dir="ltr">
                  {b.phone}
                </div>
              </div>
              {!disabled && (
                <Button variant="ghost" size="icon-sm" onClick={() => setEditing(b)} aria-label={t("settings.branches.edit")}>
                  <Pencil />
                </Button>
              )}
            </div>
            <div className="mt-2 text-[11.5px] text-subtle-foreground">{t("settings.branches.staff", { n: fmt.number((ref?.staff ?? []).filter((s) => s.branchId === b.id && s.active !== false).length) })}</div>
          </div>
        ))}
      </div>
      <BranchDialog open={editing !== null} branch={editing === "new" ? null : editing} onOpenChange={(v) => !v && setEditing(null)} />
    </Panel>
  );
}

function BranchDialog({ open, branch, onOpenChange }: { open: boolean; branch: Branch | null; onOpenChange: (v: boolean) => void }) {
  const { t } = useI18n();
  const invalidate = useInvalidateSetup();
  const [f, setF] = React.useState({ nameEn: "", nameAr: "", addressEn: "", addressAr: "", phone: "" });
  React.useEffect(() => {
    if (open) setF(branch ? { nameEn: branch.name.en, nameAr: branch.name.ar, addressEn: branch.address.en, addressAr: branch.address.ar, phone: branch.phone } : { nameEn: "", nameAr: "", addressEn: "", addressAr: "", phone: "" });
  }, [open, branch]);
  const save = useMutation({
    mutationFn: () => {
      const input = { name: { en: f.nameEn.trim(), ar: f.nameAr.trim() }, address: { en: f.addressEn.trim(), ar: f.addressAr.trim() }, phone: f.phone.trim() };
      return branch ? api.updateBranch(branch.id, input) : api.createBranch(input);
    },
    onSuccess: () => {
      invalidate();
      toast.success(t("settings.saved"));
      onOpenChange(false);
    },
    onError: () => toast.error(t("common.errorTitle")),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader title={branch ? t("settings.branches.edit") : t("settings.branches.add")} />
        <DialogBody className="grid gap-3 sm:grid-cols-2">
          <L label={t("settings.branches.nameEn")}>
            <Input value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} />
          </L>
          <L label={t("settings.branches.nameAr")}>
            <Input dir="rtl" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} />
          </L>
          <L label={t("settings.branches.addressEn")}>
            <Input value={f.addressEn} onChange={(e) => setF({ ...f, addressEn: e.target.value })} />
          </L>
          <L label={t("settings.branches.addressAr")}>
            <Input dir="rtl" value={f.addressAr} onChange={(e) => setF({ ...f, addressAr: e.target.value })} />
          </L>
          <L label={t("settings.branches.phone")}>
            <Input dir="ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
          </L>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !(f.nameEn.trim() || f.nameAr.trim())}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- Doctors ---------------- */
function DoctorsSection({ disabled }: { disabled: boolean }) {
  const { t, l } = useI18n();
  const { data: ref, branchById } = useReference();
  const [editing, setEditing] = React.useState<Staff | null | "new">(null);
  const doctors = (ref?.staff ?? []).filter((s) => s.role === "doctor");
  return (
    <Panel
      section="doctors"
      action={
        !disabled && (
          <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
            <Plus />
            {t("settings.doctors.add")}
          </Button>
        )
      }
    >
      <div className="-mx-5">
        <Table>
          <thead>
            <tr>
              <Th>{t("team.cols.member")}</Th>
              <Th>{t("team.fields.specialty")}</Th>
              <Th>{t("team.cols.branch")}</Th>
              <Th>{t("team.cols.status")}</Th>
              <Th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {doctors.map((d) => (
              <tr key={d.id} className={cn(d.active === false && "opacity-60")}>
                <Td className="h-11 font-medium">{l(d.name)}</Td>
                <Td className="h-11">{d.specialty ? t(`specialty.${d.specialty}`) : "—"}</Td>
                <Td className="h-11 text-muted-foreground">{l(branchById.get(d.branchId)?.name)}</Td>
                <Td className="h-11">
                  <Badge tone={d.active === false ? "neutral" : "success"} dot>
                    {d.active === false ? t("team.inactive") : t("team.active")}
                  </Badge>
                </Td>
                <Td className="h-11">
                  {!disabled && (
                    <Button variant="ghost" size="icon-sm" onClick={() => setEditing(d)} aria-label={t("team.edit")}>
                      <Pencil />
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <StaffDialog open={editing !== null} onOpenChange={(v) => !v && setEditing(null)} staff={editing === "new" ? null : editing} presetRole="doctor" />
    </Panel>
  );
}

/* ---------------- Services ---------------- */
const DURATIONS = [15, 30, 45, 60, 90, 120, 150, 180];

function ServicesSection({ disabled }: { disabled: boolean }) {
  const { t, l } = useI18n();
  const { data: ref } = useReference();
  const [editing, setEditing] = React.useState<Service | null | "new">(null);
  return (
    <Panel
      section="services"
      action={
        !disabled && (
          <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
            <Plus />
            {t("settings.services.add")}
          </Button>
        )
      }
    >
      {SPECIALTIES.map((sp) => {
        const list = (ref?.services ?? []).filter((s) => s.specialty === sp);
        if (!list.length) return null;
        return (
          <div key={sp}>
            <div className="mb-1 text-[11.5px] font-semibold tracking-wide text-subtle-foreground uppercase">{t(`specialty.${sp}`)}</div>
            <div className="divide-y divide-border rounded-lg border border-border">
              {list.map((s) => (
                <div key={s.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                  <span className="min-w-0 flex-1 truncate font-medium">{l(s.name)}</span>
                  <span className="w-24 text-end text-muted-foreground tabular">{t("settings.appointments.minutes", { n: s.durationMin })}</span>
                  {!disabled && (
                    <Button variant="ghost" size="icon-sm" onClick={() => setEditing(s)} aria-label={t("settings.services.edit")}>
                      <Pencil />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
      <ServiceDialog open={editing !== null} service={editing === "new" ? null : editing} onOpenChange={(v) => !v && setEditing(null)} />
    </Panel>
  );
}

function ServiceDialog({ open, service, onOpenChange }: { open: boolean; service: Service | null; onOpenChange: (v: boolean) => void }) {
  const { t } = useI18n();
  const invalidate = useInvalidateSetup();
  const blank = { nameEn: "", nameAr: "", specialty: "general" as Specialty, durationMin: 30 };
  const [f, setF] = React.useState(blank);
  React.useEffect(() => {
    if (open) setF(service ? { nameEn: service.name.en, nameAr: service.name.ar, specialty: service.specialty, durationMin: service.durationMin } : blank);
  }, [open, service]); // eslint-disable-line react-hooks/exhaustive-deps
  const valid = !!(f.nameEn.trim() || f.nameAr.trim());
  const save = useMutation({
    mutationFn: () => {
      const input = { name: { en: f.nameEn.trim(), ar: f.nameAr.trim() }, specialty: f.specialty, durationMin: f.durationMin };
      return service ? api.updateService(service.id, input) : api.createService(input);
    },
    onSuccess: () => {
      invalidate();
      toast.success(t("settings.saved"));
      onOpenChange(false);
    },
    onError: () => toast.error(t("common.errorTitle")),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader title={service ? t("settings.services.edit") : t("settings.services.add")} />
        <DialogBody className="grid gap-3 sm:grid-cols-2">
          <L label={t("settings.services.nameEn")}>
            <Input value={f.nameEn} onChange={(e) => setF({ ...f, nameEn: e.target.value })} />
          </L>
          <L label={t("settings.services.nameAr")}>
            <Input dir="rtl" value={f.nameAr} onChange={(e) => setF({ ...f, nameAr: e.target.value })} />
          </L>
          <L label={t("settings.services.specialty")}>
            <Select value={f.specialty} onValueChange={(v) => setF({ ...f, specialty: v as Specialty })}>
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
          <L label={t("settings.services.duration")}>
            <Select value={String(f.durationMin)} onValueChange={(v) => setF({ ...f, durationMin: Number(v) })}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DURATIONS.map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {t("settings.appointments.minutes", { n: d })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </L>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !valid}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- Working hours ---------------- */
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];

function HoursSection({ settings, disabled }: { settings: Partial<ClinicSettings>; disabled: boolean }) {
  const { t, fmt } = useI18n();
  const [d, setD, dirty] = useDraft<ClinicHours[]>(resolveSettings(settings).hours);
  const save = useSaveSection("hours");
  const invalid = d.some((h) => h.open && h.to <= h.from);
  const hourLabel = (h: number) => fmt.time(new Date(2000, 0, 1, h % 24));
  const opts = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i).map((h) => ({ value: h, label: h === 24 ? `${hourLabel(0)} (+1)` : hourLabel(h) }));
  return (
    <Panel section="hours" footer={<SaveButton onClick={() => save.mutate(d)} pending={save.isPending} disabled={disabled || invalid} dirty={dirty} />}>
      <div className="space-y-2">
        {WEEK_ORDER.map((wd) => {
          const h = d.find((x) => x.weekday === wd)!;
          const upd = (p: Partial<ClinicHours>) => setD(d.map((x) => (x.weekday === wd ? { ...x, ...p } : x)));
          const bad = h.open && h.to <= h.from;
          return (
            <div key={wd} className="grid grid-cols-[100px_auto_1fr] items-center gap-3 sm:grid-cols-[120px_auto_160px_160px]">
              <span className="text-[13px] font-medium">{fmt.weekday(new Date(2026, 0, 4 + wd))}</span>
              <Switch checked={h.open} onCheckedChange={(v) => upd({ open: v })} disabled={disabled} aria-label={t("settings.hours.open")} />
              {h.open ? (
                <>
                  <NumberSelect value={h.from} options={opts(0, 23)} onChange={(v) => upd({ from: v })} disabled={disabled} label={t("settings.hours.from")} />
                  <div className="col-start-3 sm:col-start-auto">
                    <NumberSelect value={h.to} options={opts(1, 24)} onChange={(v) => upd({ to: v })} disabled={disabled} label={t("settings.hours.to")} />
                    {bad && <p className="mt-1 text-[11.5px] text-danger">{t("settings.hours.invalid")}</p>}
                  </div>
                </>
              ) : (
                <span className="text-[13px] text-subtle-foreground">{t("settings.hours.closed")}</span>
              )}
            </div>
          );
        })}
      </div>
      <p className="text-[12px] text-subtle-foreground">{t("settings.hours.note")}</p>
    </Panel>
  );
}

/* ---------------- Appointments ---------------- */
function AppointmentsSection({ settings, disabled }: { settings: Partial<ClinicSettings>; disabled: boolean }) {
  const { t } = useI18n();
  const [d, setD, dirty] = useDraft(resolveSettings(settings).booking);
  const save = useSaveSection("booking");
  return (
    <Panel section="appointments" footer={<SaveButton onClick={() => save.mutate(d)} pending={save.isPending} disabled={disabled} dirty={dirty} />}>
      <L label={t("settings.appointments.slot")}>
        <div>
          <Segmented value={d.slotMinutes} onChange={(v) => setD({ ...d, slotMinutes: v })} disabled={disabled} options={([15, 30, 60] as const).map((v) => ({ value: v, label: t("settings.appointments.minutes", { n: v }) }))} />
          <p className="mt-1 text-[11.5px] text-subtle-foreground">{t("settings.appointments.slotHint")}</p>
        </div>
      </L>
      <L label={t("settings.appointments.notice")}>
        <NumberSelect
          value={d.minNoticeHours}
          onChange={(v) => setD({ ...d, minNoticeHours: v })}
          disabled={disabled}
          options={[0, 1, 2, 4, 12, 24, 48].map((n) => ({ value: n, label: n ? t("settings.appointments.hours", { n }) : t("settings.appointments.noticeNone") }))}
        />
        <p className="text-[11.5px] text-subtle-foreground">{t("settings.appointments.noticeHint")}</p>
      </L>
    </Panel>
  );
}

/* ---------------- CRM ---------------- */
function CrmSection({ settings, disabled }: { settings: Partial<ClinicSettings>; disabled: boolean }) {
  const { t } = useI18n();
  const [d, setD, dirty] = useDraft(resolveSettings(settings).crm);
  const save = useSaveSection("crm");
  return (
    <Panel section="crm" footer={<SaveButton onClick={() => save.mutate(d)} pending={save.isPending} disabled={disabled} dirty={dirty} />}>
      <L label={t("settings.crm.autoAssign")}>
        <div className="space-y-1.5 pt-1">
          {(["none", "round_robin"] as const).map((v) => (
            <label key={v} className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[13px]", d.autoAssign === v ? "border-primary/50 bg-primary-soft" : "border-border", disabled && "pointer-events-none opacity-60")}>
              <input type="radio" name="autoAssign" checked={d.autoAssign === v} onChange={() => setD({ ...d, autoAssign: v })} className="accent-[var(--primary)]" />
              {v === "none" ? t("settings.crm.none") : t("settings.crm.roundRobin")}
            </label>
          ))}
        </div>
      </L>
      <L label={t("settings.crm.followUp")}>
        <NumberSelect value={d.followUpHours} onChange={(v) => setD({ ...d, followUpHours: v })} disabled={disabled} options={[0, 1, 2, 4, 24, 48].map((n) => ({ value: n, label: n ? t("settings.crm.after", { n }) : t("settings.crm.followUpNone") }))} />
        <p className="text-[11.5px] text-subtle-foreground">{t("settings.crm.followUpHint")}</p>
      </L>
    </Panel>
  );
}

/* ---------------- Pipeline ---------------- */
function PipelineSection({ settings, disabled }: { settings: Partial<ClinicSettings>; disabled: boolean }) {
  const { t } = useI18n();
  const [d, setD, dirty] = useDraft(resolveSettings(settings).pipeline);
  const save = useSaveSection("pipeline");
  return (
    <Panel section="pipeline" footer={<SaveButton onClick={() => save.mutate(d)} pending={save.isPending} disabled={disabled} dirty={dirty} />}>
      <L label={t("settings.pipeline.stale")}>
        <NumberSelect value={d.staleDays} onChange={(v) => setD({ staleDays: v })} disabled={disabled} options={[2, 3, 5, 7, 14, 30].map((n) => ({ value: n, label: t("settings.pipeline.days", { n }) }))} />
      </L>
    </Panel>
  );
}

/* ---------------- AI ---------------- */
function AiSection({ settings, disabled }: { settings: Partial<ClinicSettings>; disabled: boolean }) {
  const { t } = useI18n();
  const [d, setD, dirty] = useDraft(resolveSettings(settings).ai);
  const save = useSaveSection("ai");
  const links = [
    { href: "/ai-receptionist", title: t("settings.ai.receptionist"), hint: t("settings.ai.receptionistHint") },
    { href: "/ai-analyst", title: t("settings.ai.analyst"), hint: t("settings.ai.analystHint") },
  ];
  return (
    <Panel section="ai" footer={<SaveButton onClick={() => save.mutate(d)} pending={save.isPending} disabled={disabled} dirty={dirty} />}>
      <label className={cn("flex cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-3", disabled && "pointer-events-none opacity-60")}>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">{t("settings.ai.inboxDrafts")}</div>
          <div className="text-[12px] text-muted-foreground">{t("settings.ai.inboxDraftsHint")}</div>
        </div>
        <Switch checked={d.inboxDrafts} onCheckedChange={(v) => setD({ inboxDrafts: v })} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {links.map((x) => (
          <Link key={x.href} href={x.href} className="rounded-lg border border-border px-3 py-3 transition-colors hover:border-border-strong hover:bg-accent/50">
            <div className="text-[13px] font-semibold">{x.title}</div>
            <div className="text-[12px] text-muted-foreground">{x.hint}</div>
          </Link>
        ))}
      </div>
    </Panel>
  );
}

/* ---------------- Notifications ---------------- */
function NotificationsSection({ settings, disabled }: { settings: Partial<ClinicSettings>; disabled: boolean }) {
  const { t } = useI18n();
  const [d, setD, dirty] = useDraft(resolveSettings(settings).notifications);
  const save = useSaveSection("notifications");
  return (
    <Panel section="notifications" footer={<SaveButton onClick={() => save.mutate(d)} pending={save.isPending} disabled={disabled} dirty={dirty} />}>
      <div className="divide-y divide-border rounded-lg border border-border">
        {NOTIFICATION_KINDS.map((k: NotificationKind) => (
          <label key={k} className={cn("flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-[13px]", disabled && "pointer-events-none opacity-60")}>
            {t(`settings.notifications.${k}`)}
            <Switch checked={d[k]} onCheckedChange={(v) => setD({ ...d, [k]: v })} />
          </label>
        ))}
      </div>
    </Panel>
  );
}

/* ---------------- Integrations (honest: nothing is connected in the demo) ---------------- */
function IntegrationsSection() {
  const { t } = useI18n();
  const items: { key: "whatsapp" | "meta" | "sms" | "email" | "calendar"; icon: LucideIcon; simulated: boolean }[] = [
    { key: "whatsapp", icon: Globe, simulated: true },
    { key: "meta", icon: Globe, simulated: true },
    { key: "sms", icon: Bell, simulated: true },
    { key: "email", icon: Bell, simulated: true },
    { key: "calendar", icon: CalendarClock, simulated: false },
  ];
  return (
    <Panel section="integrations">
      <p className="rounded-lg bg-muted px-3 py-2 text-[12.5px] text-muted-foreground">{t("settings.integrations.note")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map(({ key, icon: Icon, simulated }) => (
          <div key={key} className="flex items-start gap-3 rounded-lg border border-border p-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
              <Icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold">{t(`settings.integrations.items.${key}`)}</div>
              <div className="text-[12px] text-muted-foreground">{t(`settings.integrations.items.${key}Hint` as TKey)}</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <Badge tone="neutral">{t("settings.integrations.notConnected")}</Badge>
                {simulated && <Badge tone="info">{t("settings.integrations.simulated")}</Badge>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

/* ---------------- Team ---------------- */
function TeamSection() {
  const { t, fmt } = useI18n();
  const { data: ref } = useReference();
  const active = (ref?.staff ?? []).filter((s) => s.active !== false);
  return (
    <Panel section="team">
      <p className="text-[13px] text-muted-foreground">{t("settings.team.summary", { n: fmt.number(active.length), d: fmt.number(active.filter((s) => s.role === "doctor").length) })}</p>
      <Button asChild variant="secondary" size="sm">
        <Link href="/team">{t("settings.team.open")}</Link>
      </Button>
    </Panel>
  );
}

/* ---------------- Roles & permissions (mirrors backend/crm/api auth rules) ---------------- */
type Perm = "yes" | "no" | "branch";
const ROLE_COLS: StaffRole[] = ["owner", "manager", "receptionist", "coordinator", "doctor"];
const FRONT: Record<StaffRole, Perm> = { owner: "yes", manager: "yes", receptionist: "yes", coordinator: "yes", doctor: "no" };
const MGR: Record<StaffRole, Perm> = { owner: "yes", manager: "yes", receptionist: "no", coordinator: "no", doctor: "no" };
const MATRIX: { action: string; perms: Record<StaffRole, Perm> }[] = [
  { action: "viewAllBranches", perms: { owner: "yes", manager: "yes", receptionist: "branch", coordinator: "branch", doctor: "branch" } },
  { action: "manageLeads", perms: FRONT },
  { action: "deleteRecords", perms: MGR },
  { action: "book", perms: FRONT },
  { action: "updateVisit", perms: { owner: "yes", manager: "yes", receptionist: "yes", coordinator: "yes", doctor: "yes" } },
  { action: "campaignsEdit", perms: FRONT },
  { action: "campaignsSend", perms: MGR },
  { action: "automations", perms: MGR },
  { action: "analytics", perms: MGR },
  { action: "settings", perms: MGR },
  { action: "resetDemo", perms: MGR },
];

function RolesSection() {
  const { t } = useI18n();
  const demo = useDemoMode();
  const cell = (p: Perm) =>
    p === "yes" ? (
      <span className="inline-grid size-6 place-items-center rounded-full bg-success-soft text-success" title={t("settings.roles.allowed")}>
        <Check className="size-3.5" />
      </span>
    ) : p === "no" ? (
      <span className="inline-grid size-6 place-items-center rounded-full bg-muted text-subtle-foreground" title={t("settings.roles.denied")}>
        <Minus className="size-3.5" />
      </span>
    ) : (
      <span className="text-[11.5px] text-muted-foreground">{t("settings.roles.ownBranch")}</span>
    );
  return (
    <Panel section="roles">
      <div className="-mx-5">
        <Table>
          <thead>
            <tr>
              <Th />
              {ROLE_COLS.map((r) => (
                <Th key={r} className="text-center">
                  {t(`roles.${r}`)}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MATRIX.filter((row) => demo || row.action !== "resetDemo").map((row) => (
              <tr key={row.action}>
                <Td className="h-11 text-[13px]">{t(`settings.roles.actions.${row.action}` as TKey)}</Td>
                {ROLE_COLS.map((r) => (
                  <Td key={r} className="h-11 text-center">
                    {cell(row.perms[r])}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <p className="flex items-center gap-1.5 text-[12px] text-subtle-foreground">
        <ShieldCheck className="size-3.5" />
        {t("settings.roles.note")}
      </p>
    </Panel>
  );
}

/* ---------------- Personal ---------------- */
function LanguageSection() {
  const { t, locale, setLocale } = useI18n();
  return (
    <Panel section="language">
      <p className="text-[12px] text-subtle-foreground">{t("settings.personal")}</p>
      <Segmented value={locale} onChange={(v) => setLocale(v)} options={[{ value: "ar" as const, label: t("settings.language.ar") }, { value: "en" as const, label: t("settings.language.en") }]} />
      <p className="text-[12px] text-muted-foreground">{t("settings.language.digits")}</p>
    </Panel>
  );
}

function AppearanceSection() {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  return (
    <Panel section="appearance">
      <p className="text-[12px] text-subtle-foreground">{t("settings.personal")}</p>
      {mounted && <Segmented value={(theme ?? "system") as "light" | "dark" | "system"} onChange={(v) => setTheme(v)} options={(["light", "dark", "system"] as const).map((v) => ({ value: v, label: t(`settings.appearance.${v}`) }))} />}
    </Panel>
  );
}

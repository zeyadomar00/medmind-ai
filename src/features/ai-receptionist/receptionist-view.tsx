"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Bot, CalendarCheck, CheckCircle2, Headset, Lock, Plus, RotateCcw, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import type { ID, Locale, ReceptionistCapability, ReceptionistConfig, Specialty } from "@/types";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api/http";
import { useI18n, type TKey } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useClinicName, useClinicSettings } from "@/hooks/use-clinic-settings";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardHeader } from "@/components/ui/display";
import { Checkbox, Input, Skeleton, Switch, Textarea } from "@/components/ui/primitives";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/overlays";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { cn } from "@/lib/utils";
import { CAPABILITIES, defaultConfig, initialState, qualify, respond, specialtyName, type Busy, type Ctx, type Reply, type RxState } from "./engine";

const SPECIALTIES: Specialty[] = ["dentistry", "dermatology", "orthopedics", "general"];

export function ReceptionistView() {
  const { t, fmt } = useI18n();
  const qc = useQueryClient();
  const ref = useReference();
  const settings = useQuery({ queryKey: ["clinic-settings"], queryFn: api.getClinicSettings, retry: (n, e) => !(e instanceof ApiError && e.status === 403) && n < 2 });
  const [tab, setTab] = React.useState<"setup" | "simulator">("setup");
  const [draft, setDraft] = React.useState<ReceptionistConfig | null>(null);
  const clinicName = useClinicName();

  const saved = React.useMemo<ReceptionistConfig | null>(() => {
    if (!settings.data || !ref.data) return null;
    if (settings.data.receptionist) return settings.data.receptionist;
    const b = ref.data.branches[0];
    const p = settings.data.profile;
    return defaultConfig({ services: ref.data.services, staff: ref.data.staff.filter((s) => s.active !== false), clinicName, phone: p?.phone || b?.phone, address: p?.address?.en || p?.address?.ar ? p.address : b?.address });
  }, [settings.data, ref.data, clinicName]);

  React.useEffect(() => {
    if (saved && !draft) setDraft(saved);
  }, [saved, draft]);

  const dirty = !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(saved);
  const save = useMutation({
    mutationFn: (cfg: ReceptionistConfig) => api.updateClinicSettings({ receptionist: cfg }),
    onSuccess: (s) => {
      qc.setQueryData(["clinic-settings"], s);
      setDraft(s.receptionist ?? null);
      toast.success(t("aiReceptionist.saved"));
    },
    onError: () => toast.error(t("common.errorTitle")),
  });

  const forbidden = settings.error instanceof ApiError && settings.error.status === 403;
  // Everyone can read the setup and use the simulator; only owners/managers can change it (the API enforces this too)
  const canEdit = !!ref.currentUser && (ref.currentUser.role === "owner" || ref.currentUser.role === "manager");
  const set = (patch: Partial<ReceptionistConfig>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-5 pb-24 sm:px-5 lg:px-6">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Headset className="size-5 text-ai" />
            {t("aiReceptionist.title")}
          </span>
        }
        description={t("aiReceptionist.subtitle")}
        actions={
          draft && (
            <label className={cn("inline-flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-1.5 text-[13px] font-semibold", draft.enabled ? "border-success/40 bg-success-soft text-success" : "border-border bg-muted text-muted-foreground")}>
              <Switch checked={draft.enabled} onCheckedChange={(v) => set({ enabled: v })} disabled={!canEdit} />
              {draft.enabled ? t("aiReceptionist.enabled") : t("aiReceptionist.disabled")}
            </label>
          )
        }
      />

      {forbidden ? (
        <Card>
          <EmptyState icon={<Lock />} title={t("analytics.noAccess")} hint={t("analytics.noAccessHint")} />
        </Card>
      ) : settings.isError ? (
        <Card>
          <ErrorState onRetry={() => settings.refetch()} />
        </Card>
      ) : !draft || !ref.data ? (
        <div className="space-y-4">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <>
          <div role="tablist" className="flex gap-1 border-b border-border">
            {(["setup", "simulator"] as const).map((k) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("-mb-px border-b-2 px-3 py-2 text-[13px] font-semibold", tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                {t(`aiReceptionist.tabs.${k}`)}
              </button>
            ))}
            <span className="ms-auto self-center text-[12px] text-subtle-foreground">{settings.data?.receptionist?.updatedAt ? t("aiReceptionist.lastSaved", { time: fmt.dateTime(settings.data.receptionist.updatedAt) }) : t("aiReceptionist.neverSaved")}</span>
          </div>
          {!canEdit && <p className="rounded-lg bg-muted px-3 py-2 text-[12.5px] text-muted-foreground">{t("settings.readOnly")}</p>}
          {tab === "setup" ? (
            <fieldset disabled={!canEdit} className={cn("min-w-0", !canEdit && "[&_button[role=switch]]:pointer-events-none [&_button[role=checkbox]]:pointer-events-none")}>
              <Setup cfg={draft} set={set} />
            </fieldset>
          ) : (
            <Simulator cfg={draft} />
          )}
          {canEdit && (dirty || !settings.data?.receptionist) && (
            <div className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-3">
              <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5 shadow-pop">
                <span className="text-[13px] text-muted-foreground">{dirty ? t("aiReceptionist.unsaved") : t("aiReceptionist.neverSaved")}</span>
                {dirty && (
                  <Button variant="ghost" size="sm" onClick={() => setDraft(saved)}>
                    {t("aiReceptionist.discard")}
                  </Button>
                )}
                <Button size="sm" onClick={() => save.mutate(draft)} disabled={save.isPending}>
                  {t("aiReceptionist.save")}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ===================== Setup ===================== */
function Section({ title, hint, children, className }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader title={title} description={hint} />
      <div className="space-y-3 px-5 pt-1 pb-5">{children}</div>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[12px] font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg bg-muted p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)} className={cn("rounded-md px-3 py-1.5 text-[12.5px] font-semibold transition-colors", value === o.value ? "bg-card text-foreground shadow-card" : "text-muted-foreground hover:text-foreground")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Setup({ cfg, set }: { cfg: ReceptionistConfig; set: (p: Partial<ReceptionistConfig>) => void }) {
  const { t, l } = useI18n();
  const { data } = useReference();
  const services = data?.services ?? [];
  const doctors = (data?.staff ?? []).filter((s) => s.role === "doctor");
  const toggleId = (list: ID[], id: ID, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
  const lt = (k: "clinicName" | "address" | "about", lang: Locale, v: string) => set({ [k]: { ...cfg[k], [lang]: v } } as Partial<ReceptionistConfig>);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Section title={t("aiReceptionist.sections.behaviour")} hint={t("aiReceptionist.sections.behaviourHint")}>
        {!cfg.enabled && <p className="rounded-lg bg-warning-soft px-3 py-2 text-[12.5px] text-warning">{t("aiReceptionist.enabledHint")}</p>}
        <Field label={t("aiReceptionist.tone.label")}>
          <div>
            <Segmented value={cfg.tone} onChange={(v) => set({ tone: v })} options={(["friendly", "professional", "concise"] as const).map((v) => ({ value: v, label: t(`aiReceptionist.tone.${v}`) }))} />
          </div>
        </Field>
        <Field label={t("aiReceptionist.languages.label")}>
          <div className="flex gap-4 pt-1">
            {(["ar", "en"] as const).map((lang) => (
              <span key={lang} className="inline-flex items-center gap-2 text-[13px]">
                <Checkbox
                  checked={cfg.languages.includes(lang)}
                  disabled={cfg.languages.length === 1 && cfg.languages.includes(lang)}
                  onCheckedChange={(v) => set({ languages: v ? [...new Set([...cfg.languages, lang])] : cfg.languages.filter((x) => x !== lang) })}
                />
                {t(`aiReceptionist.languages.${lang}`)}
              </span>
            ))}
          </div>
        </Field>
        <div className="divide-y divide-border rounded-lg border border-border">
          {CAPABILITIES.map((c: ReceptionistCapability) => (
            <label key={c} className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{t(`aiReceptionist.caps.${c}`)}</div>
                <div className="text-[11.5px] text-muted-foreground">{t(`aiReceptionist.capsHint.${c}`)}</div>
              </div>
              <Switch checked={cfg.capabilities[c] !== false} onCheckedChange={(v) => set({ capabilities: { ...cfg.capabilities, [c]: v } })} />
            </label>
          ))}
        </div>
      </Section>

      <Section title={t("aiReceptionist.sections.clinic")} hint={t("aiReceptionist.sections.clinicHint")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("aiReceptionist.fields.nameEn")}>
            <Input value={cfg.clinicName.en} onChange={(e) => lt("clinicName", "en", e.target.value)} />
          </Field>
          <Field label={t("aiReceptionist.fields.nameAr")}>
            <Input dir="rtl" value={cfg.clinicName.ar} onChange={(e) => lt("clinicName", "ar", e.target.value)} />
          </Field>
          <Field label={t("aiReceptionist.fields.phone")}>
            <Input dir="ltr" value={cfg.phone} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
          <span className="hidden sm:block" />
          <Field label={t("aiReceptionist.fields.addressEn")}>
            <Input value={cfg.address.en} onChange={(e) => lt("address", "en", e.target.value)} />
          </Field>
          <Field label={t("aiReceptionist.fields.addressAr")}>
            <Input dir="rtl" value={cfg.address.ar} onChange={(e) => lt("address", "ar", e.target.value)} />
          </Field>
          <Field label={t("aiReceptionist.fields.aboutEn")}>
            <Textarea rows={2} value={cfg.about.en} onChange={(e) => lt("about", "en", e.target.value)} />
          </Field>
          <Field label={t("aiReceptionist.fields.aboutAr")}>
            <Textarea dir="rtl" rows={2} value={cfg.about.ar} onChange={(e) => lt("about", "ar", e.target.value)} />
          </Field>
        </div>
      </Section>

      <Section title={t("aiReceptionist.sections.services")} hint={t("aiReceptionist.sections.servicesHint")}>
        {SPECIALTIES.map((sp) => {
          const list = services.filter((s) => s.specialty === sp);
          if (!list.length) return null;
          return (
            <div key={sp}>
              <div className="mb-1 text-[11.5px] font-semibold tracking-wide text-subtle-foreground uppercase">{t(`specialty.${sp}`)}</div>
              <div className="grid gap-x-4 sm:grid-cols-2">
                {list.map((s) => (
                  <label key={s.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-[13px] hover:bg-accent/60">
                    <Checkbox checked={cfg.serviceIds.includes(s.id)} onCheckedChange={(v) => set({ serviceIds: toggleId(cfg.serviceIds, s.id, !!v) })} />
                    <span className="min-w-0 flex-1 truncate">{l(s.name)}</span>
                    <span className="text-[12px] text-subtle-foreground tabular">{t("forms.appointment.duration", { n: s.durationMin })}</span>
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </Section>

      <div className="space-y-4">
        <Section title={t("aiReceptionist.sections.hours")} hint={t("aiReceptionist.sections.hoursHint")}>
          <p className="text-[12.5px] text-muted-foreground">{t("aiReceptionist.hoursFromSettings")}</p>
          <Button asChild variant="secondary" size="sm">
            <Link href="/settings?section=hours">{t("aiReceptionist.editHours")}</Link>
          </Button>
        </Section>
        <Section title={t("aiReceptionist.sections.doctors")} hint={t("aiReceptionist.sections.doctorsHint")}>
          <div className="grid gap-x-4 sm:grid-cols-2">
            {doctors.map((d) => (
              <label key={d.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1.5 text-[13px] hover:bg-accent/60">
                <Checkbox checked={cfg.doctorIds.includes(d.id)} onCheckedChange={(v) => set({ doctorIds: toggleId(cfg.doctorIds, d.id, !!v) })} />
                <span className="min-w-0 flex-1 truncate">{l(d.name)}</span>
                {d.specialty && <span className="text-[11.5px] text-subtle-foreground">{t(`specialty.${d.specialty}`)}</span>}
              </label>
            ))}
          </div>
        </Section>
      </div>

      <Section className="xl:col-span-2" title={t("aiReceptionist.sections.faqs")} hint={t("aiReceptionist.sections.faqsHint")}>
        <p className="rounded-lg bg-muted px-3 py-2 text-[12px] text-muted-foreground">{t("aiReceptionist.exampleNote")}</p>
        {cfg.faqs.map((f, i) => {
          const upd = (part: "q" | "a", lang: Locale, v: string) => set({ faqs: cfg.faqs.map((x, j) => (j === i ? { ...x, [part]: { ...x[part], [lang]: v } } : x)) });
          return (
            <div key={f.id} className="grid gap-2 rounded-lg border border-border p-3 md:grid-cols-2">
              <Field label={t("aiReceptionist.fields.qAr")}>
                <Input dir="rtl" value={f.q.ar} onChange={(e) => upd("q", "ar", e.target.value)} />
              </Field>
              <Field label={t("aiReceptionist.fields.qEn")}>
                <Input value={f.q.en} onChange={(e) => upd("q", "en", e.target.value)} />
              </Field>
              <Field label={t("aiReceptionist.fields.aAr")}>
                <Textarea dir="rtl" rows={2} value={f.a.ar} onChange={(e) => upd("a", "ar", e.target.value)} />
              </Field>
              <Field label={t("aiReceptionist.fields.aEn")}>
                <Textarea rows={2} value={f.a.en} onChange={(e) => upd("a", "en", e.target.value)} />
              </Field>
              <div className="md:col-span-2">
                <Button variant="ghost" size="sm" onClick={() => set({ faqs: cfg.faqs.filter((_, j) => j !== i) })}>
                  <Trash2 />
                  {t("aiReceptionist.removeFaq")}
                </Button>
              </div>
            </div>
          );
        })}
        <Button variant="secondary" size="sm" disabled={cfg.faqs.length >= 50} onClick={() => set({ faqs: [...cfg.faqs, { id: `faq_${Math.random().toString(36).slice(2, 8)}`, q: { en: "", ar: "" }, a: { en: "", ar: "" } }] })}>
          <Plus />
          {t("aiReceptionist.addFaq")}
        </Button>
      </Section>
    </div>
  );
}

/* ===================== Simulator ===================== */
interface ChatMsg {
  id: string;
  from: "patient" | "ai";
  text: string;
  reply?: Reply;
}

function Simulator({ cfg }: { cfg: ReceptionistConfig }) {
  const { t, l, fmt, locale, list } = useI18n();
  const clinic = useClinicSettings();
  const { data: ref } = useReference();
  const now = React.useMemo(() => Date.now(), []);
  const busyQ = useQuery({
    queryKey: ["receptionist-busy"],
    queryFn: () => api.getAppointments({ from: new Date(now - 86_400_000).toISOString(), to: new Date(now + 16 * 86_400_000).toISOString() }),
  });
  const busy: Busy[] = React.useMemo(
    () => (busyQ.data ?? []).filter((a) => a.status !== "cancelled").map((a) => ({ doctorId: a.doctorId, start: new Date(a.startAt).getTime(), end: new Date(a.startAt).getTime() + a.durationMin * 60_000 })),
    [busyQ.data],
  );
  const [msgs, setMsgs] = React.useState<ChatMsg[]>([]);
  const [state, setState] = React.useState<RxState>(() => initialState(locale));
  const [input, setInput] = React.useState("");
  const [typing, setTyping] = React.useState(false);
  const scroller = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [msgs.length, typing]);

  const send = (text: string) => {
    const body = text.trim();
    if (!body || typing || !ref) return;
    setMsgs((m) => [...m, { id: crypto.randomUUID(), from: "patient", text: body }]);
    setInput("");
    setTyping(true);
    // Working hours & booking rules come from Settings, so the AI never offers a time the clinic would reject
    const hours = clinic.resolved.hours.map((h) => ({ weekday: h.weekday, open: h.open, from: `${String(h.from).padStart(2, "0")}:00`, to: `${String(h.to).padStart(2, "0")}:00` }));
    const ctx: Ctx = { cfg: { ...cfg, hours }, services: ref.services, staff: ref.staff.filter((s) => s.active !== false), busy, now: Date.now(), stepMin: clinic.resolved.booking.slotMinutes, noticeMin: clinic.resolved.booking.minNoticeHours * 60 };
    const { state: next, reply } = respond(ctx, state, body);
    window.setTimeout(() => {
      setState(next);
      setMsgs((m) => [...m, { id: crypto.randomUUID(), from: "ai", text: reply.text, reply }]);
      setTyping(false);
    }, 500 + Math.min(900, reply.text.length * 6));
  };
  const reset = () => {
    setMsgs([]);
    setState(initialState(locale));
  };

  const staffName = (id: ID | null) => l(ref?.staff.find((s) => s.id === id)?.name);
  const svcName = (id: ID | null) => l(ref?.services.find((s) => s.id === id)?.name);
  const q = qualify(state);
  const last = msgs.filter((m) => m.reply).at(-1)?.reply;
  const lastBooking = [...msgs].reverse().find((m) => m.reply?.booking)?.reply?.booking;
  const lastHandoff = [...msgs].reverse().find((m) => m.reply?.handoff)?.reply?.handoff;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card className="flex h-[min(680px,calc(100dvh-220px))] min-h-[460px] flex-col">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <span className="grid size-8 place-items-center rounded-full bg-ai-soft text-ai">
            <Bot className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold">{l(cfg.clinicName)}</div>
            <div className="truncate text-[11.5px] text-subtle-foreground">{t("aiReceptionist.sim.hint")}</div>
          </div>
          <Button variant="ghost" size="sm" onClick={reset} disabled={!msgs.length}>
            <RotateCcw />
            {t("aiReceptionist.sim.reset")}
          </Button>
        </div>
        <div ref={scroller} className="scrollbar-thin min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/40 px-4 py-4">
          {!cfg.enabled && <p className="rounded-lg bg-warning-soft px-3 py-2 text-center text-[12.5px] text-warning">{t("aiReceptionist.sim.off")}</p>}
          {!msgs.length && (
            <div className="py-6 text-center">
              <p className="mb-3 text-[12.5px] text-muted-foreground">{t("aiReceptionist.sim.tryThese")}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {list("receptionistExamples").map((x) => (
                  <button key={x} onClick={() => send(x)} disabled={!ref || busyQ.isLoading} className="rounded-full border border-border bg-card px-3 py-1.5 text-[12.5px] hover:border-ai/50 hover:bg-ai-soft disabled:opacity-50" dir="auto">
                    {x}
                  </button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, i) => {
            const isLast = i === msgs.length - 1;
            return m.from === "patient" ? (
              <div key={m.id} className="flex justify-end">
                <div dir="auto" className="max-w-[80%] rounded-2xl rounded-ee-md bg-primary px-3.5 py-2 text-[13.5px] whitespace-pre-line text-primary-foreground">
                  {m.text}
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex max-w-[85%] flex-col gap-2">
                <div dir="auto" className="rounded-2xl rounded-ss-md border border-border bg-card px-3.5 py-2 text-[13.5px] whitespace-pre-line">
                  {m.text}
                </div>
                {m.reply?.services && m.reply.services.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {m.reply.services.map((id) => {
                      const s = ref?.services.find((x) => x.id === id);
                      return s ? (
                        <button key={id} disabled={!isLast} onClick={() => send(l(s.name))} className="rounded-md border border-border bg-card px-2 py-1 text-[12px] hover:bg-accent disabled:opacity-60">
                          {l(s.name)}
                        </button>
                      ) : null;
                    })}
                  </div>
                )}
                {isLast && m.reply?.chips && m.reply.chips.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {m.reply.chips.map((c) => (
                      <button key={c} onClick={() => send(c)} className="rounded-full border border-ai/40 bg-card px-3 py-1 text-[12.5px] text-ai hover:bg-ai-soft" dir="auto">
                        {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {typing && (
            <div className="inline-flex items-center gap-1 rounded-2xl border border-border bg-card px-3 py-2.5">
              {[0, 1, 2].map((i) => (
                <span key={i} className="size-1.5 animate-bounce rounded-full bg-subtle-foreground" style={{ animationDelay: `${i * 120}ms` }} />
              ))}
            </div>
          )}
        </div>
        <form
          className="flex items-center gap-2 border-t border-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <Input dir="auto" value={input} onChange={(e) => setInput(e.target.value)} placeholder={t("aiReceptionist.sim.placeholder")} disabled={!ref} />
          <Button type="submit" variant="ai" size="icon" disabled={!input.trim() || typing} aria-label={t("aiAnalyst.send")}>
            <ArrowUp />
          </Button>
        </form>
      </Card>

      {/* What the AI understood */}
      <div className="space-y-4">
        <Card className="space-y-3 p-4">
          <h3 className="text-[14px] font-bold">{t("aiReceptionist.sim.understood")}</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[12.5px]">
            <dt className="text-muted-foreground">{t("aiReceptionist.sim.language")}</dt>
            <dd>{msgs.length ? t(`aiReceptionist.languages.${state.lang}`) : "—"}</dd>
            <dt className="text-muted-foreground">{t("aiReceptionist.sim.intent")}</dt>
            <dd>{last ? t(`aiReceptionist.intents.${last.intent}` as TKey) : "—"}</dd>
          </dl>
          <div>
            <div className="mb-1.5 text-[12px] font-semibold text-muted-foreground">{t("aiReceptionist.sim.collected")}</div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
              <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.service")}</dt>
              <dd>{state.serviceId ? svcName(state.serviceId) : state.specialty ? specialtyName(state.specialty, locale) : "—"}</dd>
              <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.day")}</dt>
              <dd>{state.day != null ? fmt.date(state.day) : "—"}</dd>
              <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.slot")}</dt>
              <dd>{state.slot ? `${fmt.time(state.slot.start)} · ${staffName(state.slot.doctorId)}` : "—"}</dd>
              <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.name")}</dt>
              <dd>{state.name ?? "—"}</dd>
              <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.phone")}</dt>
              <dd dir="ltr" className="text-start tabular">{state.phone ?? "—"}</dd>
            </dl>
          </div>
          {cfg.capabilities.qualify !== false && (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[12px] font-semibold text-muted-foreground">
                {t("aiReceptionist.sim.qualification")}
                <Badge tone={q.label === "hot" ? "danger" : q.label === "warm" ? "warning" : "neutral"}>
                  {t(`aiReceptionist.qual.${q.label}`)} · {fmt.number(q.score)}
                </Badge>
              </div>
              <div className="h-2 rounded-full bg-muted">
                <div className="h-full rounded-full bg-ai transition-[width]" style={{ width: `${q.score}%` }} />
              </div>
              {q.missing.length > 0 && <p className="mt-1 text-[11.5px] text-subtle-foreground">{t("aiReceptionist.sim.missing", { fields: q.missing.map((m) => t(`aiReceptionist.collectedFields.${m}`)).join("، ") })}</p>}
            </div>
          )}
          <div>
            <div className="mb-1.5 text-[12px] font-semibold text-muted-foreground">{t("aiReceptionist.sim.actions")}</div>
            {state.log.filter((x) => x.action).length === 0 ? (
              <p className="text-[12px] text-subtle-foreground">{t("aiReceptionist.sim.noActions")}</p>
            ) : (
              <ul className="space-y-1 text-[12.5px]">
                {state.log
                  .filter((x) => x.action)
                  .map((x, i) => (
                    <li key={i} className="flex items-center gap-1.5">
                      <CheckCircle2 className="size-3.5 text-success" />
                      {t(`aiReceptionist.actionsLog.${x.action!}`)}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        </Card>
        {lastBooking && <BookingCard booking={lastBooking} key={`${lastBooking.phone}-${lastBooking.start}`} />}
        {lastHandoff && (
          <Card className="space-y-1.5 border-warning/40 p-4">
            <div className="flex items-center gap-2 text-[13.5px] font-bold">
              <UserRound className="size-4 text-warning" />
              {t("aiReceptionist.sim.handoffTitle")}
              <Badge tone="warning">{t(`aiReceptionist.intents.${lastHandoff.reason}` as TKey)}</Badge>
            </div>
            <p className="text-[11.5px] text-subtle-foreground">{t("aiReceptionist.sim.handoffHint")}</p>
            <p dir="auto" className="rounded-md bg-muted px-2.5 py-2 text-[12px]">
              {lastHandoff.summary}
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}

function BookingCard({ booking }: { booking: NonNullable<Reply["booking"]> }) {
  const { t, l, fmt } = useI18n();
  const { data: ref, branchById } = useReference();
  const [gender, setGender] = React.useState<"male" | "female">("female");
  const doc = ref?.staff.find((s) => s.id === booking.doctorId);
  const [branchId, setBranchId] = React.useState<ID>(doc?.branchId ?? ref?.branches[0]?.id ?? "");
  const [created, setCreated] = React.useState<ID | null>(null);
  const service = ref?.services.find((s) => s.id === booking.serviceId) ?? ref?.services.find((s) => s.specialty === booking.specialty && /consult/i.test(s.name.en));
  const create = useMutation({
    mutationFn: () =>
      api.createLead({
        name: { en: booking.name ?? "", ar: booking.name ?? "" },
        phone: booking.phone ?? "",
        gender,
        source: "website",
        serviceId: service!.id,
        branchId,
        stage: "booking_requested",
        priority: "high",
        assignedTo: null,
        followUpAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        tags: ["ai-receptionist"],
      }),
    onSuccess: (lead) => {
      setCreated(lead.id);
      toast.success(t("aiReceptionist.sim.leadCreated"));
    },
    onError: () => toast.error(t("common.errorTitle")),
  });
  const canSave = !!booking.name && !!booking.phone && !!service && !!branchId;
  return (
    <Card className="space-y-3 border-ai/40 p-4">
      <div className="flex items-center gap-2 text-[13.5px] font-bold">
        <CalendarCheck className="size-4 text-ai" />
        {t("aiReceptionist.sim.bookingTitle")}
      </div>
      <p className="text-[11.5px] text-subtle-foreground">{t("aiReceptionist.sim.bookingHint")}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12.5px]">
        <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.service")}</dt>
        <dd>{service ? l(service.name) : "—"}</dd>
        <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.slot")}</dt>
        <dd>{booking.start ? `${fmt.dateTime(booking.start)}${doc ? ` · ${l(doc.name)}` : ""}` : booking.preference ?? "—"}</dd>
        <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.name")}</dt>
        <dd>{booking.name ?? "—"}</dd>
        <dt className="text-muted-foreground">{t("aiReceptionist.collectedFields.phone")}</dt>
        <dd dir="ltr" className="text-start tabular">{booking.phone ?? "—"}</dd>
      </dl>
      {created ? (
        <Button asChild variant="secondary" size="sm" className="w-full">
          <Link href={`/leads?lead=${created}`}>{t("aiReceptionist.sim.openLead")}</Link>
        </Button>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Select value={gender} onValueChange={(v) => setGender(v as "male" | "female")}>
              <SelectTrigger aria-label={t("aiReceptionist.sim.gender")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="female">{t("analytics.gender.female")}</SelectItem>
                <SelectItem value="male">{t("analytics.gender.male")}</SelectItem>
              </SelectContent>
            </Select>
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger aria-label={t("aiReceptionist.sim.branch")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(ref?.branches ?? []).map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {l(branchById.get(b.id)?.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" className="w-full" disabled={!canSave || create.isPending} onClick={() => create.mutate()}>
            {t("aiReceptionist.sim.createLead")}
          </Button>
        </>
      )}
    </Card>
  );
}

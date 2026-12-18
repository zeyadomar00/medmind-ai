"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CalendarClock, Copy, Info, Loader2, Save, Send, Trash2, Users } from "lucide-react";
import type { CampaignAudience, CampaignChannel, LeadSource, Locale, LocalizedText, PatientStatus, Specialty } from "@/types";
import type { CampaignItem, RecipientStatus } from "@/types/api";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { cn } from "@/lib/utils";
import { useClinicName } from "@/hooks/use-clinic-settings";
import { CAMPAIGN_TEMPLATES } from "@/mock-data/campaigns";
import { emptyAudience } from "@/lib/mock-api/campaign-core";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardHeader } from "@/components/ui/display";
import { Avatar, Checkbox, Input, Skeleton, Tabs, TabsList, TabsTrigger, Textarea } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/overlays";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { MultiFilter, useDebouncedValue } from "@/components/shared/filters";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Pagination, Table, Td } from "@/components/tables/table";
import { toLocalInput } from "@/components/forms/fields";
import { usePatientTags } from "@/features/patients/api";
import { useAudiencePreview, useCampaign, useCampaignRecipients, useDeleteCampaign, useSaveCampaign, useSendCampaign } from "./api";
import { CHANNEL_META, CampaignChannelIcon, STATUS_TONE, campaignName } from "./campaigns-view";

const CHANNELS: CampaignChannel[] = ["whatsapp", "sms", "email"];
const STATUSES: PatientStatus[] = ["new", "active", "vip", "inactive"];
const SOURCES: LeadSource[] = ["whatsapp", "instagram", "facebook", "website", "google", "referral", "walk_in"];
const SPECIALTIES: Specialty[] = ["dentistry", "dermatology", "orthopedics", "general"];

/** Preview only: {clinic} is this deployment's clinic name from Settings → Clinic profile */
const render = (text: string, first: string, lang: Locale, clinic: LocalizedText) => text.replaceAll("{first_name}", first).replaceAll("{clinic}", clinic[lang]);
const smsParts = (text: string) => {
  const unicode = /[^\u0000-\u007f]/.test(text);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return text.length <= single ? 1 : Math.ceil(text.length / multi);
};

export function CampaignPage({ id }: { id: string }) {
  const isNew = id === "new";
  const { data, isLoading, isError, refetch } = useCampaign(isNew ? null : id);
  if (!isNew && isLoading)
    return (
      <div className="mx-auto max-w-[1280px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  if (!isNew && (isError || !data))
    return (
      <div className="mx-auto max-w-[1280px] px-3 py-5">
        <Card>
          <ErrorState onRetry={() => refetch()} />
        </Card>
      </div>
    );
  if (data && data.status === "completed") return <CampaignResults c={data} />;
  return <CampaignEditor key={id} initial={data ?? null} />;
}

function Header({ children, back }: { children: React.ReactNode; back: string }) {
  return (
    <>
      <Link href="/campaigns" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5 rtl:-scale-x-100" /> {back}
      </Link>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </>
  );
}

function useDuplicate() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const save = useSaveCampaign();
  return async (c: CampaignItem) => {
    const copy = await save.mutateAsync({
      input: { name: t("campaigns.editor.copyOf", { name: campaignName(c, locale) }), channel: c.channel, audience: c.audience, message: c.message, subject: c.subject, scheduledAt: null, status: "draft" },
    });
    router.push(`/campaigns/${copy.id}`);
  };
}

/* ================= editor (draft / scheduled) ================= */
interface Draft {
  name: string;
  channel: CampaignChannel;
  audience: CampaignAudience;
  message: LocalizedText;
  subject?: LocalizedText;
  mode: "now" | "later";
  scheduledAt: string; // local datetime input value
}

function CampaignEditor({ initial }: { initial: CampaignItem | null }) {
  const { t, l, fmt, locale } = useI18n();
  const clinicName = useClinicName();
  const router = useRouter();
  const { data: ref, currentUser } = useReference();
  const { data: allTags } = usePatientTags();
  const save = useSaveCampaign();
  const send = useSendCampaign();
  const del = useDeleteCampaign();
  const duplicate = useDuplicate();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [delOpen, setDelOpen] = React.useState(false);
  const [lang, setLang] = React.useState<Locale>(locale);

  const tomorrow = new Date(Date.now() + 86_400_000);
  tomorrow.setHours(11, 0, 0, 0);
  const [draft, setDraft] = React.useState<Draft>(() => ({
    name: initial ? campaignName(initial, locale) : "",
    channel: initial?.channel ?? "whatsapp",
    audience: initial?.audience ?? emptyAudience(),
    message: initial?.message ?? { en: "", ar: "" },
    subject: initial?.subject,
    mode: initial?.status === "scheduled" ? "later" : "now",
    scheduledAt: toLocalInput(initial?.scheduledAt ? new Date(initial.scheduledAt) : tomorrow),
  }));
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const patchAudience = (p: Partial<CampaignAudience>) => setDraft((d) => ({ ...d, audience: { ...d.audience, ...p } }));

  const probe = useDebouncedValue(JSON.stringify({ audience: draft.audience, channel: draft.channel, extraPatientIds: initial?.extraPatientIds ?? [] }), 300);
  const preview = useAudiencePreview(JSON.parse(probe));
  const count = preview.data?.count ?? 0;

  const canSend = api.API_MODE === "mock" || currentUser?.role === "owner" || currentUser?.role === "manager";
  const sampleFirst = preview.data?.sample[0]?.name[lang].split(" ")[0] ?? (lang === "ar" ? "أحمد" : "Ahmed");
  const body = draft.message[lang];

  const persist = async (status: "draft" | "scheduled") => {
    if (!draft.name.trim()) {
      toast.error(t("campaigns.editor.namePlaceholder"));
      return null;
    }
    const nameUnchanged = initial && draft.name === campaignName(initial, locale);
    const input = {
      ...(nameUnchanged ? {} : { name: draft.name.trim() }),
      channel: draft.channel,
      audience: draft.audience,
      message: draft.message,
      subject: draft.channel === "email" ? draft.subject : undefined,
      scheduledAt: status === "scheduled" ? new Date(draft.scheduledAt).toISOString() : null,
      status,
    };
    const saved = await save.mutateAsync({ id: initial?.id, input: initial ? input : { name: draft.name.trim(), ...input } });
    if (!initial) router.replace(`/campaigns/${saved.id}`);
    return saved;
  };

  const onSaveDraft = async () => {
    if (await persist("draft")) toast.success(t("campaigns.editor.saved"));
  };
  const onSchedule = async () => {
    if (!body.trim()) return toast.error(t("campaigns.editor.needMessage"));
    if (new Date(draft.scheduledAt).getTime() < Date.now()) return toast.error(t("campaigns.editor.past"));
    if (await persist("scheduled")) toast.success(t("campaigns.editor.scheduled", { when: fmt.dateTime(new Date(draft.scheduledAt)) }));
  };
  const onSendNow = async () => {
    if (!body.trim()) return toast.error(t("campaigns.editor.needMessage"));
    if (!count) return toast.error(t("campaigns.editor.emptyAudience"));
    setConfirmOpen(true);
  };
  const doSend = async () => {
    const saved = await persist("draft");
    if (!saved) return;
    await send.mutateAsync(saved.id);
    toast.success(t("campaigns.editor.sent"));
    router.replace(`/campaigns/${saved.id}`);
  };

  const insertVar = (v: string) => patch({ message: { ...draft.message, [lang]: `${draft.message[lang]}{${v}}` } });
  const applyTemplate = (key: string) => {
    const tpl = CAMPAIGN_TEMPLATES[key];
    patch({ message: { ...tpl.message }, subject: tpl.subject ? { ...tpl.subject } : draft.subject });
  };

  const busy = save.isPending || send.isPending;
  return (
    <div className="mx-auto max-w-[1280px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <Header back={t("campaigns.editor.back")}>
        <Input
          value={draft.name}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder={t("campaigns.editor.namePlaceholder")}
          aria-label={t("campaigns.editor.name")}
          className="h-11 min-w-0 flex-1 border-transparent bg-transparent px-1 text-[22px] font-bold shadow-none hover:border-border focus-visible:border-input sm:max-w-xl"
        />
        {initial && <Badge tone={STATUS_TONE[initial.status]}>{t(`campaigns.status.${initial.status}`)}</Badge>}
        {initial && (
          <>
            <Button variant="ghost" size="icon-sm" aria-label={t("campaigns.editor.duplicate")} title={t("campaigns.editor.duplicate")} onClick={() => duplicate(initial)}>
              <Copy />
            </Button>
            {canSend && (
              <Button variant="ghost" size="icon-sm" className="text-danger hover:text-danger" aria-label={t("common.delete")} onClick={() => setDelOpen(true)}>
                <Trash2 />
              </Button>
            )}
          </>
        )}
      </Header>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {/* Channel */}
          <Card className="p-4">
            <h3 className="mb-3 text-[13px] font-bold">{t("campaigns.editor.channel")}</h3>
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup">
              {CHANNELS.map((ch) => (
                <button
                  key={ch}
                  role="radio"
                  aria-checked={draft.channel === ch}
                  onClick={() => patch({ channel: ch })}
                  className={cn("flex items-center gap-3 rounded-lg border p-3 text-start transition-colors", draft.channel === ch ? "border-primary bg-primary-soft/50 ring-1 ring-primary" : "border-border hover:bg-accent")}
                >
                  <CampaignChannelIcon channel={ch} size={34} />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold">{t(`campaigns.channels.${ch}`)}</span>
                    <span className="block text-[11.5px] text-muted-foreground">{t(`campaigns.editor.channelHints.${ch}`)}</span>
                  </span>
                </button>
              ))}
            </div>
          </Card>

          {/* Audience */}
          <Card className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <h3 className="text-[13px] font-bold">{t("campaigns.editor.audience")}</h3>
              <span className="ms-auto inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-0.5 text-[12.5px] font-bold text-primary-soft-foreground tabular">
                {preview.isFetching && <Loader2 className="size-3 animate-spin" />}
                <Users className="size-3.5" /> {t("campaigns.editor.count", { n: fmt.number(count) })}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <MultiFilter label={t("campaigns.editor.statuses")} clearLabel={t("leads.filters.clear")} value={draft.audience.patientStatuses} onChange={(v) => patchAudience({ patientStatuses: v })} options={STATUSES.map((s) => ({ value: s, label: t(`patientStatus.${s}`) }))} />
              <MultiFilter label={t("campaigns.editor.specialties")} clearLabel={t("leads.filters.clear")} value={draft.audience.specialties} onChange={(v) => patchAudience({ specialties: v })} options={SPECIALTIES.map((s) => ({ value: s, label: t(`specialty.${s}`) }))} />
              <MultiFilter label={t("campaigns.editor.sources")} clearLabel={t("leads.filters.clear")} value={draft.audience.sources} onChange={(v) => patchAudience({ sources: v })} options={SOURCES.map((s) => ({ value: s, label: t(`sources.${s}`) }))} />
              <MultiFilter label={t("campaigns.editor.tags")} clearLabel={t("leads.filters.clear")} value={draft.audience.tags} onChange={(v) => patchAudience({ tags: v })} options={(allTags ?? []).map((x) => ({ value: x, label: x }))} />
              <Select value={draft.audience.branchId} onValueChange={(v) => patchAudience({ branchId: v })}>
                <SelectTrigger className="h-9 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("campaigns.editor.anyBranch")}</SelectItem>
                  {(ref?.branches ?? []).map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {l(b.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <DaysToggle label={t("campaigns.editor.inactive")} value={draft.audience.inactiveDays} defaultValue={90} onChange={(v) => patchAudience({ inactiveDays: v })} />
              <DaysToggle label={t("campaigns.editor.upcoming")} value={draft.audience.appointmentWithinDays} defaultValue={7} onChange={(v) => patchAudience({ appointmentWithinDays: v })} />
            </div>
            <div className="mt-3 space-y-1 text-[12px] text-muted-foreground">
              {!!preview.data?.sample.length && <p>{t("campaigns.editor.sample", { names: preview.data.sample.map((s) => l(s.name)).join("، ") })}</p>}
              {!!preview.data?.excluded && <p>{t("campaigns.editor.excluded", { n: fmt.number(preview.data.excluded), contact: t(`campaigns.editor.contact.${draft.channel === "email" ? "email" : "phone"}`) })}</p>}
              {!!initial?.extraPatientIds.length && <p className="text-ai">{t("campaigns.editor.extra", { n: fmt.number(initial.extraPatientIds.length) })}</p>}
            </div>
          </Card>

          {/* Message */}
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] font-bold">{t("campaigns.editor.message")}</h3>
              <Tabs value={lang} onValueChange={(v) => setLang(v as Locale)}>
                <TabsList>
                  <TabsTrigger value="ar">العربية</TabsTrigger>
                  <TabsTrigger value="en">English</TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="ms-auto flex gap-1.5">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="ghost">
                      {t("campaigns.editor.variables")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {(["first_name", "clinic"] as const).map((v) => (
                      <DropdownMenuItem key={v} onSelect={() => insertVar(v)}>
                        {t(`campaigns.editor.vars.${v}`)} <span className="ms-auto font-mono text-[11px] text-muted-foreground">{`{${v}}`}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="secondary">
                      {t("campaigns.editor.template")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    {Object.keys(CAMPAIGN_TEMPLATES).map((k) => (
                      <DropdownMenuItem key={k} onSelect={() => applyTemplate(k)}>
                        {t(`campaigns.editor.templates.${k as "reminder"}`)}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
            {draft.channel === "email" && (
              <Input
                className="mb-2"
                dir={lang === "ar" ? "rtl" : "ltr"}
                placeholder={t("campaigns.editor.subject")}
                value={draft.subject?.[lang] ?? ""}
                onChange={(e) => patch({ subject: { en: draft.subject?.en ?? "", ar: draft.subject?.ar ?? "", [lang]: e.target.value } })}
              />
            )}
            <Textarea dir={lang === "ar" ? "rtl" : "ltr"} rows={5} value={body} onChange={(e) => patch({ message: { ...draft.message, [lang]: e.target.value } })} className="resize-y" />
            <div className="mt-1.5 flex gap-3 text-[11.5px] text-subtle-foreground tabular">
              <span>{t("campaigns.editor.chars", { n: fmt.number(body.length) })}</span>
              {draft.channel === "sms" && <span>{t("campaigns.editor.smsParts", { n: fmt.number(smsParts(render(body, sampleFirst, lang, clinicName))) })}</span>}
            </div>
          </Card>

          {/* Delivery */}
          <Card className="p-4">
            <h3 className="mb-3 text-[13px] font-bold">{t("campaigns.editor.when")}</h3>
            <div className="flex flex-wrap items-center gap-2">
              {(["now", "later"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => patch({ mode: m })}
                  className={cn("inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-[13px] font-semibold", draft.mode === m ? "border-primary bg-primary-soft text-primary-soft-foreground" : "border-border hover:bg-accent")}
                >
                  {m === "now" ? <Send className="size-4 rtl:-scale-x-100" /> : <CalendarClock className="size-4" />}
                  {m === "now" ? t("campaigns.editor.sendNow") : t("campaigns.editor.scheduleLater")}
                </button>
              ))}
              {draft.mode === "later" && <Input type="datetime-local" dir="ltr" className="h-9 w-56" value={draft.scheduledAt} onChange={(e) => patch({ scheduledAt: e.target.value })} />}
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-border pt-3">
              <Button variant="ghost" onClick={onSaveDraft} disabled={busy}>
                <Save /> {initial?.status === "scheduled" ? t("campaigns.editor.unschedule") : t("campaigns.editor.saveDraft")}
              </Button>
              {draft.mode === "later" ? (
                <Button variant="primary" onClick={onSchedule} disabled={busy}>
                  <CalendarClock /> {t("campaigns.editor.schedule")}
                </Button>
              ) : (
                canSend && (
                  <Button variant="primary" onClick={onSendNow} disabled={busy}>
                    {send.isPending ? <Loader2 className="animate-spin" /> : <Send className="rtl:-scale-x-100" />} {t("campaigns.editor.sendNow")}
                  </Button>
                )
              )}
            </div>
          </Card>
        </div>

        {/* Preview */}
        <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <MessagePreview channel={draft.channel} lang={lang} body={render(body, sampleFirst, lang, clinicName)} subject={draft.subject ? render(draft.subject[lang], sampleFirst, lang, clinicName) : undefined} name={sampleFirst} />
          <p className="flex items-start gap-2 text-[12px] text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" /> {t("campaigns.simulated")}
          </p>
        </div>
      </div>

      <ConfirmDialog open={confirmOpen} onOpenChange={setConfirmOpen} title={t("campaigns.editor.confirmTitle", { n: fmt.number(count) })} description={t("campaigns.editor.confirmDescription")} confirmLabel={t("campaigns.editor.confirm")} onConfirm={doSend} />
      {initial && (
        <ConfirmDialog
          open={delOpen}
          onOpenChange={setDelOpen}
          title={t("campaigns.editor.deleteTitle")}
          description={t("campaigns.editor.deleteDescription", { name: draft.name })}
          confirmLabel={t("common.delete")}
          onConfirm={async () => {
            await del.mutateAsync(initial.id);
            toast.success(t("campaigns.editor.deleted"));
            router.push("/campaigns");
          }}
        />
      )}
    </div>
  );
}

function DaysToggle({ label, value, defaultValue, onChange }: { label: string; value: number | null; defaultValue: number; onChange: (v: number | null) => void }) {
  const [before, after] = label.split("…");
  return (
    <label className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-[12.5px]", value !== null ? "border-primary/40 bg-primary-soft/30" : "border-border")}>
      <Checkbox checked={value !== null} onCheckedChange={(c) => onChange(c ? defaultValue : null)} />
      <span>{before}</span>
      <Input type="number" dir="ltr" min={1} max={730} disabled={value === null} value={value ?? defaultValue} onChange={(e) => onChange(Math.max(1, Number(e.target.value) || 1))} className="h-7 w-16 px-1.5 text-center" />
      <span>{after}</span>
    </label>
  );
}

function MessagePreview({ channel, lang, body, subject, name }: { channel: CampaignChannel; lang: Locale; body: string; subject?: string; name: string }) {
  const { t } = useI18n();
  const color = CHANNEL_META[channel].color;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <CampaignChannelIcon channel={channel} size={22} />
        <span className="text-[12.5px] font-semibold">{t("campaigns.editor.preview")}</span>
        <span className="ms-auto truncate text-[11.5px] text-muted-foreground">{t("campaigns.editor.previewAs", { name })}</span>
      </div>
      <div className="min-h-48 p-4" style={{ background: `color-mix(in srgb, ${color} 6%, var(--background))` }} dir={lang === "ar" ? "rtl" : "ltr"}>
        {channel === "email" ? (
          <div className="rounded-lg border border-border bg-card p-3 text-[13px] shadow-xs">
            <div className="mb-2 border-b border-border pb-2 font-semibold">{subject || "—"}</div>
            <p className="leading-relaxed whitespace-pre-wrap">{body || "…"}</p>
          </div>
        ) : (
          <div className="max-w-[85%] rounded-2xl rounded-ss-sm bg-card px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap shadow-xs">{body || "…"}</div>
        )}
      </div>
    </Card>
  );
}

/* ================= results (sent) ================= */
const RECIPIENT_TONE = { booked: "success", replied: "ai", read: "info", delivered: "neutral", failed: "danger" } as const;
const FILTERS: (RecipientStatus | "all")[] = ["all", "booked", "replied", "read", "delivered", "failed"];

function CampaignResults({ c }: { c: CampaignItem }) {
  const { t, l, fmt, locale } = useI18n();
  const clinicName = useClinicName();
  const duplicate = useDuplicate();
  const [filter, setFilter] = React.useState<RecipientStatus | "all">("all");
  const [page, setPage] = React.useState(1);
  const recipients = useCampaignRecipients(c.id, { status: filter === "all" ? undefined : filter, page });
  const r = c.results!;
  const steps = [
    { k: "recipients", v: r.recipients },
    { k: "delivered", v: r.delivered },
    { k: "read", v: r.read },
    { k: "replied", v: r.replied },
    { k: "booked", v: r.booked },
  ] as const;
  const previewLang: Locale = locale;

  return (
    <div className="mx-auto max-w-[1280px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <Header back={t("campaigns.editor.back")}>
        <CampaignChannelIcon channel={c.channel} size={36} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[22px] font-bold">{campaignName(c, locale)}</h1>
          <p className="text-[12.5px] text-muted-foreground">
            {t(`campaigns.channels.${c.channel}`)} · {c.sentAt ? t("campaigns.sentOn", { when: fmt.dateTime(c.sentAt) }) : ""}
          </p>
        </div>
        <Badge tone="success">{t("campaigns.status.completed")}</Badge>
        <Button variant="secondary" onClick={() => duplicate(c)}>
          <Copy /> {t("campaigns.editor.duplicate")}
        </Button>
      </Header>
      <p className="text-[12.5px] text-muted-foreground">{t("campaigns.editor.readOnly")}</p>

      {/* Funnel */}
      <Card className="p-5">
        <CardHeader title={t("campaigns.results.title")} className="mb-4 p-0" />
        <div className="grid gap-4 sm:grid-cols-5">
          {steps.map((s) => {
            const pct = s.v === null || !r.recipients ? null : (s.v / r.recipients) * 100;
            return (
              <div key={s.k}>
                <div className="text-[12px] font-medium text-muted-foreground">{t(`campaigns.funnel.${s.k}`)}</div>
                <div className={cn("mt-0.5 text-[24px] font-bold tabular", s.k === "booked" && "text-success")}>{s.v === null ? "—" : fmt.number(s.v)}</div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                  <div className={cn("h-full rounded-full", s.k === "booked" ? "bg-success" : "bg-primary/70")} style={{ width: `${pct ?? 0}%` }} />
                </div>
                <div className="mt-1 text-[11px] text-subtle-foreground">{s.v === null ? t("campaigns.notTracked") : t("campaigns.results.ofRecipients", { pct: fmt.percent(pct ?? 0, 0) })}</div>
              </div>
            );
          })}
        </div>
        <p className="mt-4 flex items-start gap-2 text-[12px] text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" /> {t("campaigns.results.bookedNote")} {t("campaigns.simulated")}
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Recipients */}
        <Card className="overflow-hidden lg:col-span-2">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-border p-3">
            <h3 className="me-2 text-[13px] font-bold">{t("campaigns.results.recipientsTitle")}</h3>
            {FILTERS.map((f) => (
              <button
                key={f}
                onClick={() => (setFilter(f), setPage(1))}
                className={cn("h-7 rounded-md px-2.5 text-[12px] font-semibold", filter === f ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent")}
              >
                {f === "all" ? t("campaigns.results.all") : t(`campaigns.results.status.${f}`)}
              </button>
            ))}
          </div>
          {recipients.isLoading ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : !recipients.data?.results.length ? (
            <EmptyState compact title={t("common.empty")} />
          ) : (
            <>
              <Table>
                <tbody>
                  {recipients.data.results.map((x) => (
                    <tr key={x.patientId} className="hover:bg-accent/40">
                      <Td>
                        <Link href={`/patients/${x.patientId}`} className="inline-flex items-center gap-2 font-medium hover:underline">
                          <Avatar name={x.name} size={24} /> {l(x.name)}
                        </Link>
                      </Td>
                      <Td className="text-muted-foreground tabular">
                        <span dir="ltr">{fmt.phone(x.phone)}</span>
                      </Td>
                      <Td>
                        <Badge tone={RECIPIENT_TONE[x.status]}>{t(`campaigns.results.status.${x.status}`)}</Badge>
                      </Td>
                      <Td className="text-[12px] text-muted-foreground">{x.bookedAt ? t("campaigns.results.bookedOn", { when: fmt.relative(x.bookedAt) }) : ""}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination page={page} pageSize={20} total={recipients.data.count} onPage={setPage} />
            </>
          )}
        </Card>
        <MessagePreview channel={c.channel} lang={previewLang} body={render(c.message[previewLang], previewLang === "ar" ? "أحمد" : "Ahmed", previewLang, clinicName)} subject={c.subject ? render(c.subject[previewLang], "", previewLang, clinicName) : undefined} name={previewLang === "ar" ? "أحمد" : "Ahmed"} />
      </div>
    </div>
  );
}

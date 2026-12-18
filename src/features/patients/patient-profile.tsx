"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarCheck2,
  CalendarClock,
  CalendarPlus,
  ChevronDown,
  FileImage,
  FileText,
  FlaskConical,
  MessageSquare,
  MessagesSquare,
  MoreHorizontal,
  Pencil,
  Phone,
  Pill,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Upload,
  UserX,
  type LucideIcon,
} from "lucide-react";
import type { AppointmentStatus, PatientDocument, PatientStatus } from "@/types";
import type { AppointmentItem, PatientDetail } from "@/types/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/display";
import { Avatar, Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Tooltip } from "@/components/ui/primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/overlays";
import { ConfirmDialog } from "@/components/modals/confirm-dialog";
import { AppointmentStatusBadge, PatientStatusBadge, SourceLabel, StageBadge } from "@/components/shared/domain";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { ConversationList, Count, NotesPanel, TagEditor, TasksPanel, Timeline } from "@/features/records/panels";
import { useAssignableStaff } from "@/features/leads/lead-actions";
import { useAddDocument, useDeleteDocument, usePatientDetail, useSetAppointmentStatus, useUpdatePatient } from "./api";
import { PATIENT_STATUSES, PatientRowMenu, usePatientMutations } from "./patient-actions";
import { buildPatientSummary, type NextAction, type SummaryFact } from "./summary";
import { availableTransitions, isReschedulable } from "@/features/appointments/status";
import { RatingInput } from "@/features/appointments/rating-input";

const TABS = ["overview", "timeline", "conversations", "appointments", "tasks", "notes", "documents"] as const;
type TabKey = (typeof TABS)[number];

export function PatientProfile({ id }: { id: string }) {
  const { t } = useI18n();
  const { data, isLoading, isError, refetch } = usePatientDetail(id);

  if (isLoading) return <ProfileSkeleton />;
  if (isError)
    return (
      <Shell>
        <Card>
          <ErrorState onRetry={() => refetch()} />
        </Card>
      </Shell>
    );
  if (!data)
    return (
      <Shell>
        <Card>
          <EmptyState
            icon={<UserX />}
            title={t("patients.profile.notFound")}
            hint={t("patients.profile.notFoundHint")}
            action={
              <Button size="sm" asChild>
                <Link href="/patients">{t("patients.profile.back")}</Link>
              </Button>
            }
          />
        </Card>
      </Shell>
    );
  return <ProfileBody detail={data} />;
}

function Shell({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-[1280px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <Link href="/patients" className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5 rtl:-scale-x-100" /> {t("patients.profile.back")}
      </Link>
      {children}
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <Shell>
      <Card className="space-y-4 p-5">
        <div className="flex items-center gap-4">
          <Skeleton className="size-14 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-6 w-56" />
            <Skeleton className="h-4 w-72" />
          </div>
        </div>
        <Skeleton className="h-16 w-full" />
      </Card>
      <Skeleton className="h-9 w-full max-w-xl" />
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-64 lg:col-span-2" />
        <Skeleton className="h-64" />
      </div>
    </Shell>
  );
}

function ProfileBody({ detail }: { detail: PatientDetail }) {
  const { t, l, fmt, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const show = useDialogs((s) => s.show);
  const m = usePatientMutations();
  const { patient: p } = detail;
  const summary = React.useMemo(() => buildPatientSummary(detail), [detail]);
  const altName = locale === "ar" ? p.name.en : p.name.ar;
  const age = Math.floor((Date.now() - new Date(p.birthDate).getTime()) / (365.25 * 86_400_000));
  const firstConv = detail.conversations[0];

  const tabParam = params.get("tab") as TabKey | null;
  const tab: TabKey = tabParam && TABS.includes(tabParam) ? tabParam : "overview";
  const setTab = (v: string) => {
    const next = new URLSearchParams(params.toString());
    if (v === "overview") next.delete("tab");
    else next.set("tab", v);
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const openTasks = detail.tasks.filter((x) => x.status === "open");
  const { stats } = summary;

  return (
    <Shell>
      {/* Header */}
      <Card className="p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-start">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            <Avatar name={p.name} size={56} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-[22px] font-bold tracking-[-0.02em]">{l(p.name)}</h1>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button className="inline-flex items-center gap-0.5 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={t("patients.actions.status")}>
                      <PatientStatusBadge status={p.status} />
                      <ChevronDown className="size-3 text-subtle-foreground" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-40">
                    <DropdownMenuRadioGroup value={p.status} onValueChange={(v) => m.setStatus(p, v as PatientStatus)}>
                      {PATIENT_STATUSES.map((s) => (
                        <DropdownMenuRadioItem key={s} value={s}>
                          <PatientStatusBadge status={s} />
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted-foreground">
                {altName && altName !== l(p.name) && (
                  <>
                    <span>{altName}</span>
                    <Dot />
                  </>
                )}
                <span className="font-medium text-foreground tabular">{p.code}</span>
                <Dot />
                <span>{t("patients.profile.age", { n: fmt.number(age) })}</span>
                <Dot />
                <span>{t(`forms.fields.${p.gender}`)}</span>
                <Dot />
                <span>{t("patients.profile.since", { date: fmt.date(p.createdAt) })}</span>
              </div>
              <div className="mt-3">
                <TagEditor tags={p.tags} onChange={(tags) => m.setTags(p, tags)} label={null} />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 md:justify-end">
            <Button size="sm" asChild>
              <a href={`tel:${p.phone}`}>
                <Phone /> {t("patients.actions.call")}
              </a>
            </Button>
            {firstConv && (
              <Button size="sm" asChild>
                <Link href={`/inbox?c=${firstConv.id}`}>
                  <MessageSquare /> {t("patients.actions.message")}
                </Link>
              </Button>
            )}
            <Button size="sm" onClick={() => show("task", { patientId: p.id, leadId: p.leadId })}>
              <Plus /> {t("patients.actions.newTask")}
            </Button>
            <Button size="sm" variant="primary" onClick={() => show("appointment", { patientId: p.id })}>
              <CalendarPlus /> {t("patients.actions.book")}
            </Button>
            <Tooltip content={t("patients.actions.edit")}>
              <Button size="icon-sm" variant="ghost" aria-label={t("patients.actions.edit")} onClick={() => show("patient", { editId: p.id })}>
                <Pencil />
              </Button>
            </Tooltip>
            <PatientRowMenu
              patient={p}
              onDeleted={() => router.push("/patients")}
              trigger={
                <Button size="icon-sm" variant="ghost" aria-label={t("table.actions")}>
                  <MoreHorizontal />
                </Button>
              }
            />
          </div>
        </div>

        {/* Stats */}
        <div className="-mx-5 -mb-5 mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-b-xl border-t border-border bg-border sm:grid-cols-3 2xl:grid-cols-6">
          <Stat icon={CalendarCheck2} label={t("patients.profile.stats.visits")} value={fmt.number(p.totalVisits)} />
          <Stat icon={Star} label={t("patients.profile.stats.rating")} value={stats.avgRating == null ? t("patients.profile.noRating") : fmt.rating(stats.avgRating)} hint={stats.ratings ? t("patients.profile.ratingHint", { n: fmt.number(stats.ratings) }) : undefined} tone={stats.avgRating != null && stats.avgRating < 3 ? "warning" : undefined} />
          <Stat icon={CalendarClock} label={t("patients.profile.stats.lastVisit")} value={p.lastVisitAt ? fmt.relative(p.lastVisitAt) : t("patients.none")} hint={p.lastVisitAt ? fmt.date(p.lastVisitAt) : undefined} />
          <Stat
            icon={CalendarPlus}
            label={t("patients.profile.stats.nextAppt")}
            value={stats.upcoming ? `${fmt.dateShort(stats.upcoming.startAt)} · ${fmt.time(stats.upcoming.startAt)}` : t("patients.profile.none")}
            hint={stats.upcoming ? l(stats.upcoming.serviceName) : undefined}
            tone={stats.upcoming ? "info" : undefined}
          />
          <Stat
            icon={ShieldCheck}
            label={t("patients.profile.stats.attendance")}
            value={stats.attendanceRate === null ? "—" : fmt.percent(stats.attendanceRate * 100, 0)}
            hint={t("patients.profile.attendanceHint", { noShows: fmt.number(stats.noShows), cancels: fmt.number(stats.cancels) })}
            tone={stats.noShows > 1 ? "warning" : undefined}
          />
          <Stat
            icon={MessagesSquare}
            label={t("patients.profile.stats.engagement")}
            value={fmt.number(detail.conversations.length)}
            hint={t("patients.profile.engagementHint", { n: fmt.number(stats.inboundMessages) })}
          />
        </div>
      </Card>

      {/* Tabs */}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="scrollbar-thin w-full justify-start overflow-x-auto">
          <TabsTrigger value="overview">{t("patients.profile.tabs.overview")}</TabsTrigger>
          <TabsTrigger value="timeline">{t("patients.profile.tabs.timeline")}</TabsTrigger>
          <TabsTrigger value="conversations">
            {t("patients.profile.tabs.conversations")} <Count n={detail.conversations.length} />
          </TabsTrigger>
          <TabsTrigger value="appointments">
            {t("patients.profile.tabs.appointments")} <Count n={detail.appointments.length} />
          </TabsTrigger>
          <TabsTrigger value="tasks">
            {t("patients.profile.tabs.tasks")} <Count n={openTasks.length} />
          </TabsTrigger>
          <TabsTrigger value="notes">
            {t("patients.profile.tabs.notes")} <Count n={detail.notes.length} />
          </TabsTrigger>
          <TabsTrigger value="documents">
            {t("patients.profile.tabs.documents")} <Count n={detail.documents.length} />
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="pt-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              <AiSummaryCard detail={detail} />
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader title={t("patients.profile.upcoming")} action={<Button variant="link" size="xs" onClick={() => setTab("appointments")}>{t("common.viewAll")}</Button>} />
                  <div className="px-4 pb-4">
                    {stats.upcoming ? <AppointmentRow appt={stats.upcoming} compact /> : <EmptyState compact title={t("patients.profile.noUpcoming")} action={<Button size="sm" onClick={() => show("appointment", { patientId: p.id })}><CalendarPlus /> {t("patients.actions.book")}</Button>} />}
                  </div>
                </Card>
                <Card>
                  <CardHeader title={t("patients.profile.openTasks")} action={<Button variant="link" size="xs" onClick={() => setTab("tasks")}>{t("common.viewAll")}</Button>} />
                  <div className="px-4 pb-4">
                    <TasksPanel tasks={openTasks.slice(0, 3)} hideNew />
                  </div>
                </Card>
              </div>
              <Card>
                <CardHeader title={t("patients.profile.recentActivity")} action={<Button variant="link" size="xs" onClick={() => setTab("timeline")}>{t("common.viewAll")}</Button>} />
                <div className="px-4 pb-2">
                  <Timeline items={detail.activities} tasks={detail.tasks} limit={6} />
                </div>
              </Card>
            </div>
            <DetailsCard detail={detail} />
          </div>
        </TabsContent>

        <TabsContent value="timeline" className="pt-4">
          <Card className="p-5">
            <Timeline items={detail.activities} tasks={detail.tasks} />
          </Card>
        </TabsContent>

        <TabsContent value="conversations" className="pt-4">
          <div className="max-w-3xl">
            <ConversationList conversations={detail.conversations} maxMessages={10} />
          </div>
        </TabsContent>

        <TabsContent value="appointments" className="pt-4">
          <AppointmentsTab detail={detail} />
        </TabsContent>

        <TabsContent value="tasks" className="pt-4">
          <div className="max-w-3xl">
            <TasksPanel tasks={detail.tasks} onNew={() => show("task", { patientId: p.id, leadId: p.leadId })} />
          </div>
        </TabsContent>

        <TabsContent value="notes" className="pt-4">
          <div className="max-w-3xl">
            <NotesPanel notes={detail.notes} patientId={p.id} leadId={p.leadId} />
          </div>
        </TabsContent>

        <TabsContent value="documents" className="pt-4">
          <DocumentsTab detail={detail} />
        </TabsContent>
      </Tabs>
    </Shell>
  );
}

const Dot = () => <span className="text-border-strong">·</span>;

function Stat({ icon: Icon, label, value, hint, tone }: { icon: LucideIcon; label: string; value: string; hint?: string; tone?: "info" | "warning" | "danger" }) {
  return (
    <div className="flex min-w-0 items-center gap-3 bg-card px-5 py-3.5">
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground",
          tone === "info" && "bg-info-soft text-info",
          tone === "warning" && "bg-warning-soft text-warning",
          tone === "danger" && "bg-danger-soft text-danger",
        )}
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <div className="truncate text-[12px] font-medium text-muted-foreground">{label}</div>
        <div className="truncate text-[15.5px] font-bold text-foreground tabular">{value}</div>
        {hint && <div className="truncate text-[11px] text-subtle-foreground">{hint}</div>}
      </div>
    </div>
  );
}

/* ---------------- AI summary ---------------- */
function AiSummaryCard({ detail }: { detail: PatientDetail }) {
  const { t, l, fmt } = useI18n();
  const router = useRouter();
  const show = useDialogs((s) => s.show);
  const [spin, setSpin] = React.useState(false);
  const [version, setVersion] = React.useState(0);
  const summary = React.useMemo(() => buildPatientSummary(detail), [detail, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = l(detail.patient.name);
  const channel = (c: string) => t(`channels.${c as "whatsapp"}`);

  const factText = (f: SummaryFact): string => {
    switch (f.key) {
      case "headlineReturning":
        return t("patients.ai.headlineReturning", { name, visits: fmt.number(f.visits), since: fmt.date(f.since) });
      case "headlineNew":
        return t("patients.ai.headlineNew", { name, since: fmt.relative(f.since) });
      case "topService":
        return t("patients.ai.topService", { service: l(f.service), n: fmt.number(f.n), doctor: l(f.doctor) });
      case "attendanceGood":
        return t("patients.ai.attendanceGood");
      case "attendanceIssues":
        return t("patients.ai.attendanceIssues", { noShows: fmt.number(f.noShows), cancels: fmt.number(f.cancels), total: fmt.number(f.total) });
      case "nextAppt":
        return t("patients.ai.nextAppt", { service: l(f.service), date: fmt.dateTime(f.date), status: t(`apptStatus.${f.status}`) });
      case "noNextAppt":
        return t("patients.ai.noNextAppt", { ago: fmt.relative(f.ago) });
      case "lowRating":
        return t("patients.ai.lowRating", { rating: fmt.number(f.rating) });
      case "goodRating":
        return t("patients.ai.goodRating", { rating: fmt.decimal(f.rating) });
      case "waiting":
        return t("patients.ai.waiting", { channel: channel(f.channel) });
    }
  };

  const nextText = (n: NextAction): string => {
    switch (n.key) {
      case "actionTask":
        return t("patients.ai.actionTask", { title: l({ en: n.title, ar: n.titleAr ?? n.title }) });
      case "actionOpenTask":
        return t("patients.ai.actionOpenTask", { title: l({ en: n.title, ar: n.titleAr ?? n.title }) });
      case "actionReply":
        return t("patients.ai.actionReply", { channel: channel(n.channel) });
      case "actionConfirm":
        return t("patients.ai.actionConfirm", { date: fmt.dateTime(n.date) });
      case "actionFeedback":
        return t("patients.ai.actionFeedback", { rating: fmt.number(n.rating) });
      case "actionRecall":
        return t("patients.ai.actionRecall", { days: fmt.number(n.days) });
      case "actionFirstVisit":
        return t("patients.ai.actionFirstVisit");
      case "actionNone":
        return t("patients.ai.actionNone");
    }
  };

  const act = () => {
    const n = summary.next;
    if (n.key === "actionReply") router.push(`/inbox?c=${n.conversationId}`);
    else if (n.key === "actionRecall" || n.key === "actionFirstVisit") show("appointment", { patientId: detail.patient.id });
    else if (n.key === "actionTask" || n.key === "actionOpenTask") router.replace(`?tab=tasks`, { scroll: false });
    else if (n.key === "actionConfirm") router.replace(`?tab=appointments`, { scroll: false });
    else if (n.key === "actionFeedback") show("task", { patientId: detail.patient.id, leadId: detail.patient.leadId });
  };

  const [head, ...rest] = summary.facts;
  return (
    <Card className="relative overflow-hidden border-ai/25">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-ai-soft to-transparent" />
      <div className="relative p-5">
        <div className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-lg bg-ai text-white">
            <Sparkles className="size-3.5" />
          </span>
          <h2 className="text-[14.5px] font-bold">{t("patients.ai.title")}</h2>
          <Tooltip content={t("patients.ai.refresh")}>
            <Button
              variant="ghost"
              size="icon-xs"
              className="ms-auto"
              aria-label={t("patients.ai.refresh")}
              onClick={() => {
                setSpin(true);
                setTimeout(() => {
                  setVersion((v) => v + 1);
                  setSpin(false);
                }, 700);
              }}
            >
              <RefreshCw className={cn(spin && "animate-spin")} />
            </Button>
          </Tooltip>
        </div>
        {spin ? (
          <div className="mt-4 space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-5/6" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : (
          <>
            <p className="mt-3 text-[14px] leading-relaxed font-medium text-foreground">{factText(head)}</p>
            {rest.length > 0 && (
              <ul className="mt-2.5 space-y-1.5">
                {rest.map((f) => (
                  <li key={f.key} className="flex gap-2 text-[13px] leading-relaxed text-muted-foreground">
                    <span className="mt-2 size-1 shrink-0 rounded-full bg-ai" />
                    {factText(f)}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-ai/20 bg-ai-soft/60 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-semibold tracking-wide text-ai uppercase">{t("patients.ai.nextAction")}</div>
                <div className="mt-0.5 text-[13px] font-semibold text-foreground">{nextText(summary.next)}</div>
              </div>
              {summary.next.key !== "actionNone" && (
                <Button size="sm" variant="ai" onClick={act}>
                  {summary.next.key === "actionRecall" || summary.next.key === "actionFirstVisit" ? <CalendarPlus /> : <ArrowUpRight className="rtl:-scale-x-100" />}
                  {summary.next.key === "actionRecall" || summary.next.key === "actionFirstVisit" ? t("patients.actions.book") : t("patients.ai.go")}
                </Button>
              )}
            </div>
            <p className="mt-3 text-[11px] text-subtle-foreground">{t("patients.ai.basis", { n: fmt.number(summary.records) })}</p>
          </>
        )}
      </div>
    </Card>
  );
}

/* ---------------- details ---------------- */
function DetailsCard({ detail }: { detail: PatientDetail }) {
  const { t, l, fmt } = useI18n();
  const { branchById } = useReference();
  const staff = useAssignableStaff();
  const m = usePatientMutations();
  const { currentUser } = useReference();
  const update = useUpdatePatient();
  const p = detail.patient;
  const optedOut = !!p.marketingOptOut;
  const canEditConsent = currentUser?.role !== "doctor";
  return (
    <Card className="h-fit">
      <CardHeader title={t("patients.profile.details.title")} />
      <div className="divide-y divide-border px-4 pb-2">
        <ProfileRow label={t("patients.profile.details.phone")}>
          <a href={`tel:${p.phone}`} dir="ltr" className="tabular hover:text-primary">
            {fmt.phone(p.phone)}
          </a>
        </ProfileRow>
        <ProfileRow label={t("patients.profile.details.email")}>{p.email ? <span dir="ltr">{p.email}</span> : <span className="text-subtle-foreground">—</span>}</ProfileRow>
        <ProfileRow label={t("patients.profile.details.birthDate")}>{fmt.date(p.birthDate)}</ProfileRow>
        <ProfileRow label={t("patients.profile.details.city")}>{l(p.city)}</ProfileRow>
        <ProfileRow label={t("patients.profile.details.branch")}>{l(branchById.get(p.branchId)?.name)}</ProfileRow>
        <ProfileRow label={t("patients.profile.details.source")}>
          <SourceLabel source={p.source} />
        </ProfileRow>
        <div className="flex items-center justify-between gap-3 py-2 text-[13px]">
          <span className="shrink-0 text-muted-foreground">{t("patients.profile.details.owner")}</span>
          <Select value={p.assignedTo ?? "none"} onValueChange={(v) => m.assign(p, v === "none" ? null : v)}>
            <SelectTrigger className="h-8 w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("common.unassigned")}</SelectItem>
              {staff.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {l(s.name)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center justify-between gap-3 py-2 text-[13px]">
          <span className="shrink-0 text-muted-foreground">{t("patients.profile.details.marketing")}</span>
          <span className="flex items-center gap-2">
            <span className={cn("whitespace-nowrap font-medium", optedOut && "text-danger")}>{optedOut ? t("patients.profile.details.marketingOptedOut") : t("patients.profile.details.marketingAllowed")}</span>
            {canEditConsent && (
              <Switch
                checked={!optedOut}
                disabled={update.isPending}
                aria-label={t("patients.profile.details.marketing")}
                onCheckedChange={(allowed) =>
                  update.mutate({ id: p.id, patch: { marketingOptOut: !allowed } }, { onSuccess: () => toast.success(t("patients.profile.details.marketingSaved")), onError: () => toast.error(t("common.errorTitle")) })
                }
              />
            )}
          </span>
        </div>
        <ProfileRow label={t("patients.profile.details.created")}>{fmt.date(p.createdAt)}</ProfileRow>
        {detail.lead && (
          <div className="py-2.5">
            <div className="mb-1.5 text-[12px] text-muted-foreground">{t("patients.profile.details.lead")}</div>
            <Link href={`/leads?lead=${detail.lead.id}`} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-[12.5px] hover:bg-accent">
              <StageBadge stage={detail.lead.status === "lost" ? "lost" : detail.lead.stage} />
              <span className="truncate text-muted-foreground">{l(detail.lead.serviceName)}</span>
              <span className="ms-auto inline-flex shrink-0 items-center gap-1 font-medium text-foreground">
                {t("patients.profile.details.viewLead")} <ArrowUpRight className="size-3.5 rtl:-scale-x-100" />
              </span>
            </Link>
          </div>
        )}
      </div>
    </Card>
  );
}

/* ---------------- appointments ---------------- */
const UPCOMING_STATUSES: AppointmentStatus[] = ["requested", "pending", "confirmed", "arrived", "in_progress"];

function AppointmentsTab({ detail }: { detail: PatientDetail }) {
  const { t } = useI18n();
  const show = useDialogs((s) => s.show);
  const now = Date.now();
  const upcoming = detail.appointments.filter((a) => UPCOMING_STATUSES.includes(a.status) && new Date(a.startAt).getTime() > now - 3 * 3_600_000).reverse();
  const past = detail.appointments.filter((a) => !upcoming.includes(a));
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title={t("patients.profile.upcoming")}
          action={
            <Button size="sm" variant="primary" onClick={() => show("appointment", { patientId: detail.patient.id })}>
              <CalendarPlus /> {t("patients.actions.book")}
            </Button>
          }
        />
        <div className="space-y-2 px-4 pb-4">
          {upcoming.length ? upcoming.map((a) => <AppointmentRow key={a.id} appt={a} />) : <EmptyState compact title={t("patients.profile.noUpcoming")} />}
        </div>
      </Card>
      <Card>
        <CardHeader title={t("patients.profile.past")} />
        <div className="space-y-2 px-4 pb-4">
          {past.length ? past.map((a) => <AppointmentRow key={a.id} appt={a} />) : <EmptyState compact title={t("patients.profile.noAppointments")} />}
        </div>
      </Card>
    </div>
  );
}

function AppointmentRow({ appt: a, compact }: { appt: AppointmentItem; compact?: boolean }) {
  const { t, l, fmt } = useI18n();
  const { branchById } = useReference();
  const setStatus = useSetAppointmentStatus();
  const change = async (status: AppointmentStatus) => {
    await setStatus.mutateAsync({ id: a.id, status });
    toast.success(t("patients.profile.apptUpdated", { status: t(`apptStatus.${status}`) }), {
      description: status === "completed" ? t("patients.profile.visitCompleted") : `${l(a.serviceName)} · ${fmt.dateTime(a.startAt)}`,
    });
  };
  const show = useDialogs((s) => s.show);
  // Only offer transitions that make sense for the appointment's time (shared with the calendar)
  const actions = availableTransitions(a).map((x) => ({ ...x, label: t(`patients.profile.apptActions.${x.labelKey}`) }));
  const d = new Date(a.startAt);
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="grid w-12 shrink-0 place-items-center rounded-md bg-muted py-1 text-center leading-tight">
        <span className="text-[10.5px] font-semibold text-muted-foreground uppercase">{fmt.month(d)}</span>
        <span className="text-[17px] font-bold tabular">{d.getDate()}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold">{l(a.serviceName)}</div>
        <div className="mt-0.5 truncate text-[12px] text-muted-foreground">
          {fmt.weekday(d)} · {fmt.time(d)} · {l(a.doctorName)}
          {!compact && ` · ${l(branchById.get(a.branchId)?.name)}`}
        </div>
      </div>
      {!compact && a.status === "completed" && (
        <span className="hidden sm:block">
          <RatingInput appointmentId={a.id} value={a.rating} size={14} />
        </span>
      )}
      <AppointmentStatusBadge status={a.status} />
      {(actions.length > 0 || isReschedulable(a)) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t("table.actions")} disabled={setStatus.isPending}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {isReschedulable(a) && (
              <DropdownMenuItem onSelect={() => show("appointment", { appointment: a })}>
                <CalendarClock /> {t("appointments.details.edit")}
              </DropdownMenuItem>
            )}
            {actions.map((x) => (
              <DropdownMenuItem key={x.status} destructive={x.destructive} onSelect={() => change(x.status)}>
                {x.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/* ---------------- documents ---------------- */
const DOC_ICON: Record<PatientDocument["kind"], LucideIcon> = { xray: FileImage, lab: FlaskConical, prescription: Pill, report: FileText, consent: ShieldCheck };
const DOC_KINDS: PatientDocument["kind"][] = ["xray", "lab", "prescription", "report", "consent"];
const guessKind = (name: string): PatientDocument["kind"] => {
  const n = name.toLowerCase();
  if (/x-?ray|panoram|scan|اشع|أشع/.test(n)) return "xray";
  if (/lab|test|panel|blood|تحليل/.test(n)) return "lab";
  if (/prescri|rx|روشت/.test(n)) return "prescription";
  if (/consent|موافق/.test(n)) return "consent";
  return "report";
};

function DocumentsTab({ detail }: { detail: PatientDetail }) {
  const { t, l, fmt } = useI18n();
  const { staffById } = useReference();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [kind, setKind] = React.useState<PatientDocument["kind"]>("report");
  const [toDelete, setToDelete] = React.useState<PatientDocument | null>(null);
  const add = useAddDocument();
  const del = useDeleteDocument();

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) {
      toast.error(t("patients.profile.docs.tooLarge"));
      return;
    }
    setFile(f);
    setKind(guessKind(f.name));
  };
  const upload = async () => {
    if (!file) return;
    await add.mutateAsync({ patientId: detail.patient.id, input: { name: file.name, kind, sizeKb: Math.max(1, Math.round(file.size / 1024)) } });
    toast.success(t("patients.profile.docs.uploaded"), { description: file.name });
    setFile(null);
  };

  return (
    <Card>
      <CardHeader
        title={t("patients.profile.tabs.documents")}
        action={
          <Button size="sm" onClick={() => inputRef.current?.click()}>
            <Upload /> {t("patients.profile.docs.upload")}
          </Button>
        }
      />
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        accept=".pdf,.png,.jpg,.jpeg,.dcm,.doc,.docx"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="px-4 pb-4">
        {detail.documents.length === 0 ? (
          <EmptyState
            compact
            icon={<FileText />}
            title={t("patients.profile.docs.none")}
            hint={t("patients.profile.docs.noneHint")}
            action={
              <Button size="sm" onClick={() => inputRef.current?.click()}>
                <Upload /> {t("patients.profile.docs.upload")}
              </Button>
            }
          />
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {detail.documents.map((d) => {
              const Icon = DOC_ICON[d.kind];
              const by = staffById.get(d.uploadedBy);
              return (
                <div key={d.id} className="group flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-semibold" dir="auto">
                      {d.name}
                    </div>
                    <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                      {t(`patients.profile.docs.kinds.${d.kind}`)} · {fmt.number(d.sizeKb)} KB · {fmt.date(d.uploadedAt)}
                      {by && ` · ${t("patients.profile.docs.by", { name: l(by.name) })}`}
                    </div>
                  </div>
                  <Tooltip content={t("common.delete")}>
                    <Button variant="ghost" size="icon-sm" className="text-muted-foreground opacity-60 group-hover:opacity-100 hover:text-danger" aria-label={t("common.delete")} onClick={() => setToDelete(d)}>
                      <Trash2 />
                    </Button>
                  </Tooltip>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={!!file} onOpenChange={(o) => !o && setFile(null)}>
        <DialogContent size="sm">
          <DialogHeader icon={<Upload className="size-4" />} title={t("patients.profile.docs.uploadTitle")} description={t("patients.profile.docs.uploadDescription")} />
          <DialogBody className="space-y-3">
            <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/50 px-3 py-2">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium" dir="auto">
                {file?.name}
              </span>
              <span className="shrink-0 text-[12px] text-muted-foreground tabular">{file ? `${fmt.number(Math.max(1, Math.round(file.size / 1024)))} KB` : ""}</span>
            </div>
            <div className="space-y-1.5">
              <div className="text-[12.5px] font-semibold">{t("patients.profile.docs.type")}</div>
              <Select value={kind} onValueChange={(v) => setKind(v as PatientDocument["kind"])}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DOC_KINDS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {t(`patients.profile.docs.kinds.${k}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setFile(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="primary" onClick={upload} disabled={add.isPending}>
              <Upload /> {t("patients.profile.docs.upload")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={t("patients.profile.docs.deleteTitle")}
        description={t("patients.profile.docs.deleteDescription", { name: toDelete?.name ?? "" })}
        confirmLabel={t("common.delete")}
        onConfirm={async () => {
          if (!toDelete) return;
          await del.mutateAsync(toDelete.id);
          toast.success(t("patients.profile.docs.deleted"), { description: toDelete.name });
        }}
      />
    </Card>
  );
}

/** Label/value row (module level so React keeps it mounted between renders). */
function ProfileRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-end font-medium">{children}</span>
    </div>
  );
}

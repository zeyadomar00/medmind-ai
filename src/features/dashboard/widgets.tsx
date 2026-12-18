"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck,
  CalendarPlus,
  CalendarX,
  CheckCircle2,
  Circle,
  GitBranch,
  Lightbulb,
  MessageSquare,
  Paperclip,
  Sparkles,
  Star,
  StickyNote,
  TrendingUp,
  UserPlus,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { ActivityType, AppointmentStatus } from "@/types";
import type { ActivityItem, DashboardData, Insight, Kpi } from "@/types/api";
import { useI18n } from "@/i18n";
import { useReference, useSetTaskStatus } from "@/hooks/queries";
import { Badge, Card, CardHeader } from "@/components/ui/display";
import { Avatar, Tooltip } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { Sparkline } from "@/components/charts/chart-kit";
import { AppointmentStatusBadge, ChannelIcon, Delta, PersonChip, PriorityIcon, SourceIcon, StageBadge, apptStatusColor } from "@/components/shared/domain";
import { EmptyState } from "@/components/shared/states";
import { cn } from "@/lib/utils";

/* ===================== KPI card ===================== */
const KPI_HREF: Partial<Record<Kpi["key"], string>> = {
  total_leads: "/leads",
  new_leads: "/leads",
  conversion_rate: "/pipeline",
  total_patients: "/patients",
  new_patients: "/patients",
  retention_rate: "/analytics?section=patients",
  today_appointments: "/appointments",
  followups_due: "/tasks",
};

export function KpiCard({ kpi }: { kpi: Kpi }) {
  const { t, fmt } = useI18n();
  const value = kpi.format === "percent" ? fmt.percent(kpi.value) : fmt.number(kpi.value);
  const prev = kpi.format === "percent" ? fmt.percent(kpi.previous) : fmt.number(kpi.previous);
  const cmp = kpi.comparison === "period" ? t("common.vsPrev") : kpi.comparison === "period_end" ? t("common.vsPeriodStart") : t("common.vsLastWeek");
  const good = kpi.changePct === null || kpi.changePct === 0 ? null : kpi.lowerIsBetter ? kpi.changePct < 0 : kpi.changePct > 0;
  const color = good === false ? "var(--chart-axis)" : "var(--chart-1)";
  const href = KPI_HREF[kpi.key];

  const body = (
    <Card className={cn("group relative flex h-full flex-col justify-between gap-3 p-5 transition-colors", href && "hover:border-border-strong")}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-semibold text-muted-foreground">{t(`dashboard.kpi.${kpi.key}`)}</span>
        {href && <ArrowUpRight className="size-3.5 shrink-0 text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100 rtl:-scale-x-100" />}
      </div>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0 truncate text-[26px] leading-none font-bold tracking-[-0.03em] whitespace-nowrap text-foreground tabular">{value}</div>
        <Sparkline data={kpi.trend} color={color} width={72} height={26} className="mb-0.5 shrink-0" />
      </div>
      <Tooltip content={`${cmp}: ${prev}`}>
        <div className="-mt-1 flex min-w-0 items-center gap-1.5">
          <Delta value={kpi.changePct} lowerIsBetter={kpi.lowerIsBetter} unit={kpi.format === "percent" ? ` ${t("dashboard.pts")}` : "%"} />
          <span className="truncate text-[11.5px] text-subtle-foreground">{cmp}</span>
        </div>
      </Tooltip>
    </Card>
  );
  return href ? (
    <Link href={href} className="block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {body}
    </Link>
  ) : (
    body
  );
}

/* ===================== AI insights ===================== */
const TONE_META: Record<Insight["tone"], { icon: LucideIcon; cls: string }> = {
  positive: { icon: TrendingUp, cls: "text-success bg-success-soft" },
  warning: { icon: AlertTriangle, cls: "text-warning bg-warning-soft" },
  opportunity: { icon: Lightbulb, cls: "text-info bg-info-soft" },
};

export function InsightsCard({ insights }: { insights: Insight[] }) {
  const { t, l, fmt, list } = useI18n();
  const { staffById } = useReference();

  const params = (ins: Insight) => {
    const p: Record<string, string | number> = { ...ins.params };
    if (typeof p.source === "string") p.source = t(`sources.${p.source as "whatsapp"}`);
    if (typeof p.day === "number") p.day = list("weekdays")[p.day];
    if (typeof p.doctorId === "string") p.doctor = l(staffById.get(p.doctorId)?.name);
    if (typeof p.reason === "string") p.reason = t(`lostReason.${p.reason as "availability"}`);
    for (const k of ["pct", "count", "cur", "prev", "rate", "avg", "unused", "avgUnused", "rating", "clinicAvg", "minutes", "prevMinutes"]) if (typeof p[k] === "number") p[k] = fmt.decimal(p[k] as number);
    return p;
  };

  return (
    <Card className="flex flex-col border-ai-border bg-[linear-gradient(180deg,var(--ai-soft),var(--card)_42%)]">
      <CardHeader
        icon={<Sparkles className="!text-ai" />}
        title={<span className="text-ai">{t("dashboard.widgets.insights")}</span>}
        description={t("dashboard.widgets.insightsHint")}
        action={<Badge tone="ai">AI</Badge>}
      />
      <ul className="flex-1 space-y-1 px-2 pb-3">
        {insights.length === 0 && <EmptyState compact icon={<Sparkles />} title={t("common.noData")} />}
        {insights.slice(0, 5).map((ins) => {
          const meta = TONE_META[ins.tone];
          const Icon = meta.icon;
          const p = params(ins);
          const content = (
            <div className="flex gap-2.5 rounded-md px-2 py-2 transition-colors hover:bg-card/80">
              <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-md", meta.cls)}>
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] leading-snug font-medium text-foreground">{t(`insights.${ins.type}`, p)}</p>
                <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">{t(`insights.${ins.type}_detail`, p)}</p>
                <p className="mt-1 text-[11px] text-subtle-foreground">
                  {t("dashboard.widgets.basis", {
                    n: fmt.number(ins.basis.sampleSize),
                    metric: t(`insights.metrics.${ins.basis.metric as "appointments"}`),
                    window: t(`insights.windows.${ins.basis.window as "now"}`),
                  })}
                </p>
              </div>
            </div>
          );
          return <li key={ins.id}>{ins.href ? <Link href={ins.href}>{content}</Link> : content}</li>;
        })}
      </ul>
    </Card>
  );
}

/* ===================== Today's schedule ===================== */
const STATUS_ORDER: AppointmentStatus[] = ["completed", "in_progress", "arrived", "confirmed", "pending", "requested", "no_show", "cancelled"];

export function ScheduleCard({ data }: { data: DashboardData }) {
  const { t, l, fmt } = useI18n();
  const counts = data.appointmentStatusToday;
  const total = STATUS_ORDER.reduce((s, k) => s + (counts[k] ?? 0), 0);
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={t("dashboard.widgets.appointments")}
        description={`${t("dashboard.widgets.todayStatus")} · ${fmt.number(total)}`}
        action={
          <Button asChild variant="ghost" size="xs">
            <Link href="/appointments">{t("common.viewAll")}</Link>
          </Button>
        }
      />
      <div className="px-4">
        <div className="flex h-2 gap-[2px] overflow-hidden rounded-full bg-muted">
          {STATUS_ORDER.filter((k) => counts[k]).map((k) => (
            <Tooltip key={k} content={`${t(`apptStatus.${k}`)}: ${counts[k]}`}>
              <div className="h-full first:rounded-s-full last:rounded-e-full" style={{ width: `${((counts[k] ?? 0) / Math.max(total, 1)) * 100}%`, background: apptStatusColor[k] }} />
            </Tooltip>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
          {STATUS_ORDER.filter((k) => counts[k]).map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span className="size-2 rounded-[2px]" style={{ background: apptStatusColor[k] }} />
              {t(`apptStatus.${k}`)} <span className="text-foreground tabular">{counts[k]}</span>
            </span>
          ))}
        </div>
      </div>
      <ul className="mt-2 flex-1 divide-y divide-border px-2 pb-2">
        {data.upcomingAppointments.length === 0 && <EmptyState compact icon={<CalendarCheck />} title={t("dashboard.widgets.appointmentsEmpty")} />}
        {data.upcomingAppointments.map((a) => {
          const isToday = new Date(a.startAt).toDateString() === new Date().toDateString();
          return (
            <li key={a.id}>
              <Link href={`/patients/${a.patientId}`} className="flex items-center gap-3 rounded-md px-2 py-2 hover:bg-accent/60">
                <div className="w-[68px] shrink-0 text-start whitespace-nowrap">
                  <div className="text-[12.5px] font-medium tabular">{fmt.time(a.startAt)}</div>
                  <div className="text-[11px] text-subtle-foreground">{isToday ? t("common.today") : fmt.dateShort(a.startAt)}</div>
                </div>
                <div className="h-8 w-[2px] shrink-0 rounded-full" style={{ background: apptStatusColor[a.status] }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{l(a.patientName)}</div>
                  <div className="truncate text-[12px] text-muted-foreground">
                    {l(a.serviceName)} · {l(a.doctorName)}
                  </div>
                </div>
                <AppointmentStatusBadge status={a.status} />
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/* ===================== Follow-ups ===================== */
export function FollowUpsCard({ data }: { data: DashboardData }) {
  const { t, l, fmt, locale } = useI18n();
  const { staffById } = useReference();
  const setStatus = useSetTaskStatus();
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={t("dashboard.widgets.followUps")}
        action={
          <Button asChild variant="ghost" size="xs">
            <Link href="/tasks">{t("common.viewAll")}</Link>
          </Button>
        }
      />
      <ul className="flex-1 px-2 pb-2">
        {data.followUps.length === 0 && <EmptyState compact icon={<CheckCircle2 />} title={t("dashboard.widgets.followUpsEmpty")} />}
        {data.followUps.map((task) => {
          const staff = staffById.get(task.assignedTo);
          const title = locale === "ar" && task.titleAr ? task.titleAr : task.title;
          return (
            <li key={task.id} className="group flex items-start gap-2.5 rounded-md px-2 py-2 hover:bg-accent/60">
              <Tooltip content={t("dashboard.widgets.markDone")}>
                <button
                  className="mt-0.5 text-subtle-foreground transition-colors hover:text-success"
                  aria-label={t("dashboard.widgets.markDone")}
                  onClick={async () => {
                    await setStatus.mutateAsync({ id: task.id, status: "done" });
                    toast.success(t("dashboard.widgets.taskDone"), {
                      description: title,
                      action: { label: locale === "ar" ? "تراجع" : "Undo", onClick: () => setStatus.mutate({ id: task.id, status: "open" }) },
                    });
                  }}
                >
                  <Circle className="size-4" />
                </button>
              </Tooltip>
              <div className="min-w-0 flex-1">
                {task.patientId || task.leadId ? (
                  <Link
                    href={task.patientId ? `/patients/${task.patientId}?tab=tasks` : `/leads?lead=${task.leadId}`}
                    className="block truncate text-[13px] leading-snug hover:underline"
                  >
                    {title}
                  </Link>
                ) : (
                  <div className="truncate text-[13px] leading-snug">{title}</div>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
                  <span className={cn("tabular", task.overdue && "font-medium text-danger")}>
                    {task.overdue ? `${t("common.overdue")} · ` : ""}
                    {fmt.relative(task.dueAt)}
                  </span>
                  <span className="text-border-strong">·</span>
                  <span>{t(`taskCategory.${task.category}`)}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <PriorityIcon priority={task.priority} />
                {staff && (
                  <Tooltip content={l(staff.name)}>
                    <span>
                      <Avatar name={staff.name} hue={staff.avatarHue} size={20} />
                    </span>
                  </Tooltip>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/* ===================== Activity feed ===================== */
const ACTIVITY_ICON: Record<ActivityType, LucideIcon> = {
  lead_created: UserPlus,
  stage_changed: GitBranch,
  conversation_started: MessageSquare,
  message_received: MessageSquare,
  appointment_booked: CalendarPlus,
  appointment_completed: CalendarCheck,
  appointment_cancelled: CalendarX,
  task_created: Circle,
  task_completed: CheckCircle2,
  feedback_received: Star,
  note_added: StickyNote,
  patient_created: UserRound,
  assigned: UserRound,
};

function ActivityLine({ a }: { a: ActivityItem }) {
  const { t, l, fmt } = useI18n();
  const { serviceById } = useReference();
  const name = a.subject ? l(a.subject.name) : "—";
  const params: Record<string, string> = { name };
  if (a.meta.serviceId) params.service = l(serviceById.get(String(a.meta.serviceId))?.name);
  if (a.meta.stage) params.stage = t(`stages.${a.meta.stage as "new"}`);
  if (a.meta.rating) params.rating = String(a.meta.rating);
  const text = t(`activity.${a.type}`, params);
  // Bold the subject name inside the sentence
  const parts = text.split(name);
  const Icon = ACTIVITY_ICON[a.type];
  const href = a.subject?.patientId ? `/patients/${a.subject.patientId}` : a.subject?.leadId ? `/leads?lead=${a.subject.leadId}` : undefined;

  return (
    <li className="relative flex gap-3 ps-0.5">
      <span className="relative z-10 mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border border-border bg-card text-muted-foreground">
        <Icon className="size-3" />
      </span>
      <div className="min-w-0 flex-1 pb-3">
        <p className="text-[12.5px] leading-snug text-muted-foreground">
          {parts.map((p, i) => (
            <React.Fragment key={i}>
              {p}
              {i < parts.length - 1 &&
                (href ? (
                  <Link href={href} className="font-medium text-foreground hover:underline">
                    {name}
                  </Link>
                ) : (
                  <span className="font-medium text-foreground">{name}</span>
                ))}
            </React.Fragment>
          ))}
          {a.type === "lead_created" && a.meta.source && (
            <span className="ms-1 inline-flex translate-y-[3px]">
              <SourceIcon source={a.meta.source as "whatsapp"} size={15} />
            </span>
          )}
        </p>
        {a.type === "message_received" && a.meta.preview && <p className="mt-1 truncate rounded-md bg-muted px-2 py-1 text-[12px] text-muted-foreground">{String(a.meta.preview)}</p>}
        <p className="mt-0.5 text-[11px] text-subtle-foreground">
          {fmt.time(a.at)}
          {a.actorName && ` · ${t("activity.by", { actor: l(a.actorName) })}`}
        </p>
      </div>
    </li>
  );
}

export function ActivityCard({ data }: { data: DashboardData }) {
  const { t } = useI18n();
  return (
    <Card className="flex flex-col">
      <CardHeader title={t("dashboard.widgets.activity")} />
      <ul className="relative flex-1 px-4 pt-1 pb-1 before:absolute before:start-[27px] before:top-3 before:bottom-6 before:w-px before:bg-border">
        {data.todayActivity.length === 0 && <EmptyState compact title={t("dashboard.widgets.activityEmpty")} />}
        {data.todayActivity.slice(0, 9).map((a) => (
          <ActivityLine key={a.id} a={a} />
        ))}
      </ul>
    </Card>
  );
}

/* ===================== Recent conversations ===================== */
export function ConversationsCard({ data }: { data: DashboardData }) {
  const { t, l, fmt } = useI18n();
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={t("dashboard.widgets.conversations")}
        action={
          <Button asChild variant="ghost" size="xs">
            <Link href="/inbox">{t("common.viewAll")}</Link>
          </Button>
        }
      />
      <ul className="flex-1 px-2 pb-2">
        {data.recentConversations.length === 0 && <EmptyState compact icon={<MessageSquare />} title={t("dashboard.widgets.conversationsEmpty")} />}
        {data.recentConversations.map((c) => (
          <li key={c.id}>
            <Link href={`/inbox?c=${c.id}`} className="flex items-start gap-2.5 rounded-md px-2 py-2 hover:bg-accent/60">
              <span className="relative shrink-0">
                <Avatar name={c.contact.name} size={30} />
                <ChannelIcon channel={c.channel} size={14} className="absolute -end-0.5 -bottom-0.5 ring-2 ring-card" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={cn("truncate text-[13px]", c.unread ? "font-semibold" : "font-medium")}>{l(c.contact.name)}</span>
                  {c.state === "ai_pending" && (
                    <Badge tone="ai" className="h-4 px-1 text-[10.5px]">
                      <Sparkles className="size-2.5" /> AI
                    </Badge>
                  )}
                  <span className="ms-auto shrink-0 text-[11px] text-subtle-foreground">{fmt.ago(c.lastMessageAt)}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2">
                  <p className={cn("min-w-0 flex-1 truncate text-[12px]", c.unread ? "text-foreground" : "text-muted-foreground")} dir="auto">
                    {c.lastMessage?.direction === "out" && <span className="text-subtle-foreground">{t("common.you")}: </span>}
                    {c.lastMessage?.attachments?.length ? (
                      <span className="inline-flex items-center gap-1">
                        <Paperclip className="size-3" />
                        {c.lastMessage.attachments[0].name}
                      </span>
                    ) : (
                      c.lastMessage?.body
                    )}
                  </p>
                  {c.unread > 0 && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular">{c.unread}</span>}
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ===================== Recent leads ===================== */
export function RecentLeadsCard({ data }: { data: DashboardData }) {
  const { t, l, fmt } = useI18n();
  const { staffById } = useReference();
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={t("dashboard.widgets.leads")}
        action={
          <Button asChild variant="ghost" size="xs">
            <Link href="/leads">{t("common.viewAll")}</Link>
          </Button>
        }
      />
      <ul className="flex-1 px-2 pb-2">
        {data.recentLeads.map((ld) => {
          const staff = ld.assignedTo ? staffById.get(ld.assignedTo) : undefined;
          return (
            <li key={ld.id}>
              <Link href={`/leads?lead=${ld.id}`} className="flex items-center gap-2.5 rounded-md px-2 py-2 hover:bg-accent/60">
                <SourceIcon source={ld.source} size={26} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium">{l(ld.name)}</span>
                    <span className="ms-auto shrink-0 text-[11px] text-subtle-foreground">{fmt.ago(ld.createdAt)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className="truncate text-[12px] text-muted-foreground">{l(ld.serviceName)}</span>
                    <span className="ms-auto flex shrink-0 items-center gap-1.5">
                      <StageBadge stage={ld.status === "lost" ? "lost" : ld.stage} />
                      {staff ? (
                        <Tooltip content={l(staff.name)}>
                          <span>
                            <Avatar name={staff.name} hue={staff.avatarHue} size={18} />
                          </span>
                        </Tooltip>
                      ) : (
                        <Tooltip content={t("common.unassigned")}>
                          <span className="grid size-[18px] place-items-center rounded-full border border-dashed border-border-strong" />
                        </Tooltip>
                      )}
                    </span>
                  </div>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export { PersonChip };

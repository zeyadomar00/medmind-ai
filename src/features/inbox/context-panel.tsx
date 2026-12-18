"use client";

import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowUpRight, CalendarPlus, Copy, Phone, Plus } from "lucide-react";
import { PIPELINE_STAGES, type PipelineStage } from "@/types";
import type { ConversationSummary } from "@/types/api";
import { useI18n } from "@/i18n";
import { useDialogs } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/display";
import { Avatar, Skeleton } from "@/components/ui/primitives";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/overlays";
import { ChannelIcon, PatientStatusBadge, SourceLabel, StageBadge } from "@/components/shared/domain";
import { TasksPanel, type ConversationWithMessages } from "@/features/records/panels";
import { useLeadDetail } from "@/features/leads/api";
import { useLeadMutations } from "@/features/leads/lead-actions";
import { usePatientDetail } from "@/features/patients/api";
import { buildPatientSummary } from "@/features/patients/summary";
import { StateDot } from "./inbox-view";

export function ContextPanel({ c, onSelect }: { c: ConversationSummary; onSelect: (id: string) => void }) {
  const patient = usePatientDetail(c.patientId);
  const lead = useLeadDetail(c.patientId ? null : c.leadId);
  if (c.patientId) return patient.data ? <PatientContext detail={patient.data} c={c} onSelect={onSelect} /> : <ContextSkeleton />;
  if (c.leadId) return lead.data ? <LeadContext detail={lead.data} c={c} onSelect={onSelect} /> : <ContextSkeleton />;
  return <UnknownContext c={c} />;
}

function ContextSkeleton() {
  return (
    <div className="space-y-4 p-5">
      <div className="flex flex-col items-center gap-2">
        <Skeleton className="size-16 rounded-full" />
        <Skeleton className="h-5 w-36" />
        <Skeleton className="h-4 w-24" />
      </div>
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

function Header({ c, kind, badge, href, hrefLabel, phone }: { c: ConversationSummary; kind: string; badge: React.ReactNode; href: string; hrefLabel: string; phone: string }) {
  const { t, l, fmt, locale } = useI18n();
  const alt = locale === "ar" ? c.contact.name.en : c.contact.name.ar;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(fmt.phone(phone));
    } catch {
      /* clipboard blocked */
    }
    toast.success(t("leads.drawer.copied"), { description: fmt.phone(phone) });
  };
  return (
    <div className="border-b border-border p-5 text-center">
      <Avatar name={c.contact.name} size={64} className="mx-auto" />
      <h3 className="mt-3 text-[16px] font-bold">{l(c.contact.name)}</h3>
      {alt && alt !== l(c.contact.name) && <p className="text-[12.5px] text-muted-foreground">{alt}</p>}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
        <Badge tone="outline">{kind}</Badge>
        {badge}
      </div>
      <div className="mt-3 flex items-center justify-center gap-1.5 text-[12.5px] text-muted-foreground">
        <ChannelIcon channel={c.channel} size={16} />
        <span dir="ltr" className="tabular">
          {fmt.phone(phone)}
        </span>
      </div>
      <div className="mt-3 flex justify-center gap-2">
        <Button size="xs" asChild>
          <a href={`tel:${phone}`}>
            <Phone /> {t("patients.actions.call")}
          </a>
        </Button>
        <Button size="xs" onClick={copy}>
          <Copy /> {t("leads.drawer.copy")}
        </Button>
        <Button size="xs" asChild>
          <Link href={href}>
            {hrefLabel} <ArrowUpRight className="rtl:-scale-x-100" />
          </Link>
        </Button>
      </div>
    </div>
  );
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y divide-border px-5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center justify-between gap-3 py-2.5 text-[12.5px]">
          <dt className="shrink-0 text-muted-foreground">{k}</dt>
          <dd className="min-w-0 truncate text-end font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-t border-border px-5 py-4">
      <div className="mb-2.5 flex items-center justify-between">
        <h4 className="text-[12px] font-bold tracking-wide text-subtle-foreground uppercase">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

function OtherConversations({ list, current, onSelect }: { list: ConversationWithMessages[]; current: string; onSelect: (id: string) => void }) {
  const { t, fmt } = useI18n();
  const others = list.filter((x) => x.id !== current);
  if (!others.length) return null;
  return (
    <Section title={t("inbox.context.conversations")}>
      <div className="space-y-1.5">
        {others.map((o) => (
          <button key={o.id} onClick={() => onSelect(o.id)} className="flex w-full items-center gap-2 rounded-lg border border-border px-2.5 py-2 text-start hover:bg-accent">
            <ChannelIcon channel={o.channel} size={16} />
            <span className="min-w-0 flex-1 truncate text-[12.5px]">{o.subject}</span>
            <StateDot state={o.state} />
            <span className="shrink-0 text-[11px] text-subtle-foreground">{fmt.ago(o.lastMessageAt)}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}

function PatientContext({ detail, c, onSelect }: { detail: NonNullable<ReturnType<typeof usePatientDetail>["data"]>; c: ConversationSummary; onSelect: (id: string) => void }) {
  const { t, l, fmt } = useI18n();
  const show = useDialogs((s) => s.show);
  const p = detail.patient;
  const summary = React.useMemo(() => buildPatientSummary(detail), [detail]);
  const openTasks = detail.tasks.filter((x) => x.status === "open");
  const up = summary.stats.upcoming;
  return (
    <div>
      <Header c={c} kind={t("inbox.context.patient")} badge={<PatientStatusBadge status={p.status} />} href={`/patients/${p.id}`} hrefLabel={t("inbox.context.openProfile")} phone={p.phone} />
      <div className="flex gap-2 px-5 py-3">
        <Button size="sm" variant="primary" className="flex-1" onClick={() => show("appointment", { patientId: p.id })}>
          <CalendarPlus /> {t("inbox.context.book")}
        </Button>
        <Button size="sm" className="flex-1" onClick={() => show("task", { patientId: p.id, leadId: p.leadId })}>
          <Plus /> {t("inbox.context.task")}
        </Button>
      </div>
      <Facts
        rows={[
          [t("inbox.context.code"), <span key="c" className="tabular">{p.code}</span>],
          [t("inbox.context.visits"), fmt.number(p.totalVisits)],
          [t("inbox.context.attendance"), p.attendanceRate == null ? t("inbox.context.none") : fmt.percent(p.attendanceRate, 0)],
          [t("inbox.context.lastVisit"), p.lastVisitAt ? fmt.relative(p.lastVisitAt) : t("inbox.context.none")],
          [t("inbox.context.nextAppt"), up ? <span key="u" className="text-info">{`${fmt.dateShort(up.startAt)} · ${fmt.time(up.startAt)}`}</span> : t("inbox.context.none")],
          [t("inbox.context.source"), <SourceLabel key="s" source={p.source} />],
        ]}
      />
      {up && (
        <div className="mx-5 mb-1 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
          {l(up.serviceName)} · {l(up.doctorName)}
        </div>
      )}
      <Section title={t("inbox.context.openTasks")}>
        <TasksPanel tasks={openTasks.slice(0, 3)} hideNew />
      </Section>
      {p.tags.length > 0 && (
        <Section title={t("patients.profile.details.tags")}>
          <div className="flex flex-wrap gap-1.5">
            {p.tags.map((tag) => (
              <span key={tag} className="rounded-md border border-border bg-muted px-2 py-0.5 text-[11.5px] font-medium">
                {tag}
              </span>
            ))}
          </div>
        </Section>
      )}
      <OtherConversations list={detail.conversations} current={c.id} onSelect={onSelect} />
    </div>
  );
}

function LeadContext({ detail, c, onSelect }: { detail: NonNullable<ReturnType<typeof useLeadDetail>["data"]>; c: ConversationSummary; onSelect: (id: string) => void }) {
  const { t, l, fmt } = useI18n();
  const show = useDialogs((s) => s.show);
  const m = useLeadMutations();
  const lead = detail.lead;
  const isLost = lead.status === "lost";
  const openTasks = detail.tasks.filter((x) => x.status === "open");
  return (
    <div>
      <Header
        c={c}
        kind={t("inbox.context.lead")}
        badge={<StageBadge stage={isLost ? "lost" : lead.stage} />}
        href={`/leads?lead=${lead.id}`}
        hrefLabel={t("inbox.context.openLead")}
        phone={lead.phone}
      />
      <div className="space-y-2 px-5 py-3">
        <div className="text-[11.5px] font-semibold text-subtle-foreground">{t("inbox.context.moveStage")}</div>
        <Select value={isLost ? "" : lead.stage} onValueChange={(v) => m.moveTo(lead, v as PipelineStage)}>
          <SelectTrigger className="h-8">
            <SelectValue placeholder={t("stages.lost")} />
          </SelectTrigger>
          <SelectContent>
            {PIPELINE_STAGES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`stages.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" className="w-full" onClick={() => show("task", { leadId: lead.id, patientId: lead.patientId })}>
          <Plus /> {t("inbox.context.task")}
        </Button>
      </div>
      <Facts
        rows={[
          [t("inbox.context.service"), l(lead.serviceName)],
          [t("inbox.context.source"), <SourceLabel key="s" source={lead.source} />],
          [t("leads.drawer.priority"), t(`priority.${lead.priority}`)],
          [t("inbox.context.created"), fmt.relative(lead.createdAt)],
          [t("leads.drawer.followUp"), lead.followUpAt ? <span key="f" className={cn(new Date(lead.followUpAt).getTime() < Date.now() && "text-danger")}>{fmt.relative(lead.followUpAt)}</span> : "—"],
        ]}
      />
      <Section title={t("inbox.context.openTasks")}>
        <TasksPanel tasks={openTasks.slice(0, 3)} hideNew />
      </Section>
      <OtherConversations list={detail.conversations} current={c.id} onSelect={onSelect} />
    </div>
  );
}

function UnknownContext({ c }: { c: ConversationSummary }) {
  const { t, l } = useI18n();
  return (
    <div className="p-5 text-center">
      <Avatar name={c.contact.name} size={64} className="mx-auto" />
      <h3 className="mt-3 text-[16px] font-bold">{l(c.contact.name)}</h3>
      <p className="mt-1 text-[12.5px] text-muted-foreground">{t("inbox.context.unknown")}</p>
    </div>
  );
}

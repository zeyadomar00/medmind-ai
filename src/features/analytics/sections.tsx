"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Bot, ShieldCheck, Star } from "lucide-react";
import type { AppointmentStatus, Branch, ID, LeadSource, PatientStatus, Service, Specialty, Staff } from "@/types";
import { useI18n } from "@/i18n";
import { Badge } from "@/components/ui/display";
import { SERIES } from "@/components/charts/chart-kit";
import { ChannelIcon, Delta, SourceIcon, apptStatusColor } from "@/components/shared/domain";
import { EmptyState } from "@/components/shared/states";
import { Table, Td, Th } from "@/components/tables/table";
import { Tooltip } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import type { AnalyticsResult, DoctorRow, Metric } from "./compute";
import { SOURCES } from "./compute";
import { BarList, Heatmap, MetricCard, MetricGrid, Note, Panel, SMALL_SAMPLE, ShareBar, TrendChart, deltaUnit, formatValue } from "./kit";

export interface Names {
  staff: Map<ID, Staff>;
  service: Map<ID, Service>;
  branch: Map<ID, Branch>;
}

export interface SectionProps {
  r: AnalyticsResult;
  names: Names;
  /** "vs …" label, or null when comparison is off */
  cmp: string | null;
}

export const SOURCE_COLOR = Object.fromEntries(SOURCES.map((s, i) => [s, SERIES[(i + 1) as 1]])) as Record<LeadSource, string>;
const FUNNEL_RAMP = ["#efa9a8", "#e88786", "#dd6463", "#d24644", "#ca3433", "#9c2726"];
const PATIENT_COLOR: Record<PatientStatus, string> = { new: "var(--info)", active: "var(--success)", inactive: "var(--subtle-foreground)", vip: "var(--ai)" };

function useKpi() {
  const { t } = useI18n();
  return (key: string) => t(`analytics.kpi.${key}` as "analytics.kpi.newLeads");
}

function Kpis({ kpis, cmp, hints, cols = 6 }: { kpis: Record<string, Metric>; cmp: string | null; hints?: Record<string, string>; cols?: 3 | 4 | 6 }) {
  const label = useKpi();
  return (
    <MetricGrid cols={cols}>
      {Object.entries(kpis).map(([k, m]) => (
        <MetricCard key={k} label={label(k)} metric={m} compareLabel={m.previous == null && !cmp ? null : cmp ?? ""} hint={hints?.[k]} />
      ))}
    </MetricGrid>
  );
}

const pctOr = (fmt: ReturnType<typeof useI18n>["fmt"], v: number | null, d = 0) => (v == null ? "—" : fmt.percent(v, d));

/* ===================== OVERVIEW ===================== */
export function OverviewSection({ r, cmp }: SectionProps) {
  const { t, fmt } = useI18n();
  const label = useKpi();
  const unit = t(`analytics.granularity.${r.buckets[0]?.granularity ?? "day"}`);
  return (
    <div className="space-y-4">
      <Kpis kpis={r.overview.kpis} cmp={cmp} cols={4} />
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("analytics.charts.visitsTrend")} description={t("analytics.charts.visitsTrendHint", { unit })}>
          <TrendChart
            data={r.overview.trend}
            series={[
              { key: "previousVisits", label: t("analytics.charts.previous"), color: "var(--chart-axis)", kind: "line", dashed: true },
              { key: "visits", label: t("analytics.charts.current"), color: SERIES[1], kind: "area" },
            ]}
          />
        </Panel>
        <Panel title={t("analytics.charts.movers")} description={t("analytics.charts.moversHint")}>
          {!cmp || !r.overview.movers.length ? (
            <EmptyState compact title={t("analytics.charts.noMovers")} />
          ) : (
            <ul className="space-y-2">
              {r.overview.movers.map((m) => {
                const k = r.overview.kpis[m.key as keyof typeof r.overview.kpis];
                return (
                  <li key={m.key} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] text-muted-foreground">{label(m.key)}</div>
                      <div className="text-[15px] font-semibold tabular">
                        {formatValue(fmt, t, k.format, k.value)}
                        <span className="ms-1.5 text-[11.5px] font-normal text-subtle-foreground">{t("analytics.was", { v: formatValue(fmt, t, k.format, k.previous) })}</span>
                      </div>
                    </div>
                    <Delta value={m.change} lowerIsBetter={m.lowerIsBetter} unit={deltaUnit(t, m.format)} />
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </section>
      <Panel title={t("analytics.charts.activity")} description={t("analytics.charts.activityHint")}>
        <TrendChart
          height={220}
          data={r.overview.trend}
          series={[
            { key: "leads", label: t("analytics.charts.leads"), color: SERIES[2], kind: "bar" },
            { key: "newPatients", label: t("analytics.kpi.newPatients"), color: SERIES[3], kind: "line" },
          ]}
        />
      </Panel>
    </div>
  );
}

/* ===================== LEADS ===================== */
export function LeadsSection({ r, cmp, names }: SectionProps) {
  const { t, fmt, l } = useI18n();
  const L = r.leads;
  return (
    <div className="space-y-4">
      <Kpis kpis={L.kpis} cmp={cmp} />
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("analytics.charts.leadsBySource")}>
          <TrendChart data={L.trend} series={SOURCES.map((s) => ({ key: s, label: t(`sources.${s}`), color: SOURCE_COLOR[s], kind: "bar" as const, stack: "src" }))} />
        </Panel>
        <Panel title={t("analytics.charts.funnel")} description={t("analytics.charts.funnelHint")}>
          {!L.funnel[0]?.count ? (
            <EmptyState compact title={t("common.noData")} />
          ) : (
            <div className="space-y-1">
              {L.funnel.map((f, i) => (
                <Tooltip key={f.stage} content={`${fmt.number(f.count)} · ${fmt.percent(f.pctOfTop, 0)}${f.stepRate != null ? ` · ${fmt.percent(f.stepRate, 0)} ←` : ""}`}>
                  <div className="grid cursor-default grid-cols-[minmax(90px,120px)_1fr_auto] items-center gap-3 rounded-md px-1 py-1 hover:bg-accent/60">
                    <span className="truncate text-[12.5px] text-muted-foreground">{t(`stages.${f.stage}`)}</span>
                    <div className="h-5 overflow-hidden rounded-[4px] bg-muted">
                      <div className="h-full rounded-[4px]" style={{ width: `${Math.max(f.pctOfTop, 1.5)}%`, background: FUNNEL_RAMP[i] }} />
                    </div>
                    <span className="w-16 text-end text-[12.5px] tabular">
                      <span className="font-medium">{fmt.number(f.count)}</span>
                      <span className="ms-1 text-[11px] text-subtle-foreground">{fmt.percent(f.pctOfTop, 0)}</span>
                    </span>
                  </div>
                </Tooltip>
              ))}
            </div>
          )}
        </Panel>
      </section>
      <Panel title={t("analytics.charts.sourceTable")} bodyClassName="px-0 pb-0">
        <Table>
          <thead>
            <tr>
              <Th>{t("analytics.cols.source")}</Th>
              <Th className="text-end">{t("analytics.cols.leads")}</Th>
              <Th className="text-end">{t("analytics.cols.converted")}</Th>
              <Th className="text-end">{t("analytics.cols.conv")}</Th>
              <Th className="text-end">{t("analytics.cols.lost")}</Th>
              <Th className="text-end">{t("analytics.cols.newPatients")}</Th>
            </tr>
          </thead>
          <tbody className="tabular">
            {L.sources.map((s) => (
              <tr key={s.source}>
                <Td className="h-10">
                  <span className="inline-flex items-center gap-2">
                    <SourceIcon source={s.source} size={16} />
                    {t(`sources.${s.source}`)}
                  </span>
                </Td>
                <Td className="h-10 text-end">{fmt.number(s.leads)}</Td>
                <Td className="h-10 text-end">{fmt.number(s.converted)}</Td>
                <Td className={cn("h-10 text-end", s.leads >= 5 && s.conversionRate >= 40 && "text-success")}>{s.leads ? fmt.percent(s.conversionRate, 0) : "—"}</Td>
                <Td className="h-10 text-end">{fmt.number(s.lost)}</Td>
                <Td className="h-10 text-end">{fmt.number(s.newPatients)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title={t("analytics.charts.lostReasons")}>
          <BarList color="var(--chart-axis)" rows={L.lostReasons.map((x) => ({ key: x.reason, label: t(`lostReason.${x.reason}`), value: x.count, display: fmt.number(x.count), sub: fmt.percent(x.pct, 0) }))} />
        </Panel>
        <Panel title={t("analytics.charts.byService")} description={t("analytics.charts.byServiceHint")}>
          <BarList
            rows={L.byService.map((x) => ({
              key: x.key,
              label: l(names.service.get(x.key)?.name),
              value: x.value,
              part: x.secondary ?? 0,
              display: fmt.number(x.value),
              sub: fmt.number(x.secondary ?? 0),
              tip: `${fmt.number(x.value)} ${t("analytics.cols.leads")} · ${fmt.number(x.secondary ?? 0)} ${t("analytics.cols.converted")}`,
            }))}
          />
        </Panel>
      </section>
    </div>
  );
}

/* ===================== PATIENTS ===================== */
export function PatientsSection({ r, cmp }: SectionProps) {
  const { t, fmt, l } = useI18n();
  const P = r.patients;
  return (
    <div className="space-y-4">
      <Kpis kpis={P.kpis} cmp={cmp} />
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("analytics.charts.newVsReturning")} description={t("analytics.charts.newVsReturningHint")}>
          <TrendChart
            data={P.trend}
            series={[
              { key: "newPatients", label: t("analytics.kpi.newPatients"), color: SERIES[2], kind: "bar", stack: "p" },
              { key: "returning", label: t("analytics.charts.returning"), color: SERIES[3], kind: "bar", stack: "p" },
            ]}
          />
        </Panel>
        <Panel title={t("analytics.charts.status")}>
          <ShareBar parts={P.status.map((s) => ({ key: s.key, label: t(`patientStatus.${s.key as PatientStatus}`), value: s.value, color: PATIENT_COLOR[s.key as PatientStatus] }))} />
          <div className="mt-5 border-t border-border pt-4">
            <div className="mb-3 text-[12.5px] font-semibold text-muted-foreground">{t("analytics.charts.gender")}</div>
            <ShareBar parts={P.gender.map((g, i) => ({ key: g.key, label: t(`analytics.gender.${g.key as "male"}`), value: g.value, color: i ? SERIES[5] : SERIES[2] }))} />
          </div>
        </Panel>
      </section>
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title={t("analytics.charts.age")}>
          <BarList color={SERIES[2]} rows={P.ageGroups.map((a) => ({ key: a.key, label: <span dir="ltr">{a.key}</span>, value: a.value, display: fmt.number(a.value) }))} />
        </Panel>
        <Panel title={t("analytics.charts.cities")}>
          <BarList color={SERIES[2]} rows={P.cities.map((c) => ({ key: c.key, label: c.label ? l(c.label) : c.key, value: c.value, display: fmt.number(c.value) }))} />
        </Panel>
      </section>
    </div>
  );
}

/* ===================== APPOINTMENTS ===================== */
function DoctorTable({ rows, names }: { rows: DoctorRow[]; names: Names }) {
  const { t, l, fmt } = useI18n();
  if (!rows.length) return <EmptyState compact title={t("common.noData")} />;
  return (
    <Table>
      <thead>
        <tr>
          <Th>{t("analytics.cols.doctor")}</Th>
          <Th className="text-end">{t("analytics.cols.patients")}</Th>
          <Th className="text-end">{t("analytics.cols.completed")}</Th>
          <Th className="text-end">{t("analytics.cols.noShow")}</Th>
          <Th className="text-end">{t("analytics.cols.cancelled")}</Th>
          <Th className="text-end">{t("analytics.cols.completion")}</Th>
          <Th className="text-end">{t("analytics.cols.hours")}</Th>
          <Th className="text-end">{t("analytics.cols.rating")}</Th>
        </tr>
      </thead>
      <tbody className="tabular">
        {rows.map((d) => {
          const doc = names.staff.get(d.doctorId);
          return (
            <tr key={d.doctorId}>
              <Td className="h-10">
                <div className="font-medium">{l(doc?.name)}</div>
                {doc?.specialty && <div className="text-[11.5px] text-subtle-foreground">{t(`specialty.${doc.specialty}`)}</div>}
              </Td>
              <Td className="h-10 text-end">{fmt.number(d.patients)}</Td>
              <Td className="h-10 text-end">{fmt.number(d.completed)}</Td>
              <Td className={cn("h-10 text-end", (d.noShowRate ?? 0) >= 10 && "text-danger")}>
                {fmt.number(d.noShow)} <span className="text-[11.5px] text-subtle-foreground">{pctOr(fmt, d.noShowRate)}</span>
              </Td>
              <Td className="h-10 text-end">{fmt.number(d.cancelled)}</Td>
              <Td className="h-10 text-end">{pctOr(fmt, d.completionRate)}</Td>
              <Td className="h-10 text-end">{fmt.decimal(d.bookedHours)}</Td>
              <Td className={cn("h-10 text-end", d.ratings >= 5 && (d.avgRating ?? 5) < 4 && "text-danger")}>
                {d.avgRating == null ? "—" : fmt.rating(d.avgRating)} <span className="text-[11.5px] text-subtle-foreground">{d.ratings ? t("analytics.sample", { n: fmt.number(d.ratings) }) : ""}</span>
              </Td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

export function AppointmentsSection({ r, cmp, names }: SectionProps) {
  const { t, fmt } = useI18n();
  const A = r.appointments;
  return (
    <div className="space-y-4">
      <Kpis kpis={A.kpis} cmp={cmp} />
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("analytics.charts.apptTrend")}>
          <TrendChart
            data={A.trend}
            series={[
              { key: "completed", label: t("apptStatus.completed"), color: apptStatusColor.completed, kind: "bar", stack: "a" },
              { key: "no_show", label: t("apptStatus.no_show"), color: apptStatusColor.no_show, kind: "bar", stack: "a" },
              { key: "cancelled", label: t("apptStatus.cancelled"), color: apptStatusColor.cancelled, kind: "bar", stack: "a" },
              { key: "upcoming", label: t("analytics.kpi.upcoming"), color: apptStatusColor.confirmed, kind: "bar", stack: "a" },
            ]}
          />
        </Panel>
        <Panel title={t("analytics.charts.specialties")}>
          <BarList rows={A.specialties.map((s) => ({ key: s.key, label: t(`specialty.${s.key as Specialty}`), value: s.value, display: fmt.number(s.value) }))} />
          <div className="mt-5 border-t border-border pt-4">
            <ShareBar parts={A.status.map((s) => ({ key: s.key, label: t(`apptStatus.${s.key as AppointmentStatus}`), value: s.value, color: apptStatusColor[s.key as AppointmentStatus] }))} />
          </div>
        </Panel>
      </section>
      <Panel title={t("analytics.charts.heatmap")} description={t("analytics.charts.heatmapHint")}>
        <Heatmap cells={A.heatmap} max={A.heatmapMax} />
      </Panel>
      <Panel title={t("analytics.charts.doctors")} bodyClassName="px-0 pb-0">
        <DoctorTable rows={A.doctors} names={names} />
      </Panel>
    </div>
  );
}

/* ===================== EXPERIENCE: satisfaction & engagement ===================== */
const STAR_COLOR: Record<string, string> = { "5": "var(--success)", "4": "color-mix(in srgb, var(--success) 60%, var(--muted))", "3": "var(--warning)", "2": "color-mix(in srgb, var(--danger) 65%, var(--muted))", "1": "var(--danger)" };

export function ExperienceSection({ r, cmp, names }: SectionProps) {
  const { t, fmt, l } = useI18n();
  const X = r.experience;
  const unit = t(`analytics.granularity.${r.buckets[0]?.granularity ?? "day"}`);
  const stars = (key: string, label: React.ReactNode, value: number, n: number) => ({ key, label, value, display: fmt.rating(value), sub: t("analytics.sample", { n: fmt.number(n) }), tip: `${fmt.rating(value)} · ${t("analytics.sample", { n: fmt.number(n) })}` });
  return (
    <div className="space-y-4">
      <Kpis kpis={X.kpis} cmp={cmp} hints={{ satisfactionRate: t("analytics.charts.satisfiedNote"), rebookRate: t("analytics.charts.rebookNote"), engagedPatients: t("analytics.charts.engagedNote") }} />
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("analytics.charts.satisfactionTrend")} description={t("analytics.charts.satisfactionTrendHint", { unit })}>
          <TrendChart
            format="percent"
            data={X.trend}
            series={[
              { key: "previousSatisfaction", label: t("analytics.charts.previous"), color: "var(--chart-axis)", kind: "line", dashed: true },
              { key: "satisfaction", label: t("analytics.charts.current"), color: SERIES[1], kind: "area" },
            ]}
          />
        </Panel>
        <Panel title={t("analytics.charts.ratingDistribution")}>
          <ShareBar
            parts={X.distribution.map((d) => ({
              key: d.key,
              label: t("analytics.charts.stars", { n: d.key }),
              value: d.value,
              color: STAR_COLOR[d.key],
            }))}
          />
          <div className="mt-5 border-t border-border pt-4">
            <div className="mb-3 text-[12.5px] font-semibold text-muted-foreground">{t("analytics.charts.engagement")}</div>
            <BarList color={SERIES[2]} rows={X.engagement.map((e) => ({ key: e.key, label: t(`analytics.engagement.${e.key as "messaged"}`), value: e.value, display: fmt.number(e.value) }))} />
          </div>
        </Panel>
      </section>
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel
          title={
            <span className="inline-flex items-center gap-1.5">
              <Star className="size-3.5 text-warning" />
              {t("analytics.charts.ratingByDoctor")}
            </span>
          }
          description={t("analytics.charts.ratingMinNote")}
        >
          <BarList rows={X.byDoctor.map((x) => stars(x.key, l(names.staff.get(x.key)?.name), x.value, x.secondary ?? 0))} />
        </Panel>
        <Panel title={t("analytics.charts.ratingBySpecialty")} description={t("analytics.charts.ratingMinNote")}>
          <BarList color={SERIES[2]} rows={X.bySpecialty.map((x) => stars(x.key, t(`specialty.${x.key as Specialty}`), x.value, x.secondary ?? 0))} />
        </Panel>
      </section>
      <Panel title={t("analytics.charts.engagementTrend")} description={t("analytics.charts.engagementTrendHint")}>
        <TrendChart
          height={220}
          data={X.engagementTrend}
          series={[
            { key: "messaged", label: t("analytics.engagement.messaged"), color: SERIES[2], kind: "bar" },
            { key: "visited", label: t("analytics.engagement.visited"), color: SERIES[3], kind: "line" },
          ]}
        />
      </Panel>
    </div>
  );
}

/* ===================== MARKETING ===================== */
export function MarketingSection({ r, cmp }: SectionProps) {
  const { t, fmt, locale } = useI18n();
  const M = r.marketing;
  const days = (v: number | null) => formatValue(fmt, t, "days", v);
  // Highlight the best converter among sources with a meaningful volume
  const best = [...M.sources].filter((s) => s.leads >= 5).sort((a, b) => b.conversionRate - a.conversionRate)[0]?.source;
  return (
    <div className="space-y-4">
      <Kpis kpis={M.kpis} cmp={cmp} hints={{ topSourceShare: t("analytics.charts.topShareNote"), organicShare: t("analytics.charts.organicNote") }} />
      <Panel title={t("analytics.charts.channelTable")} description={t("analytics.charts.channelTableHint")} bodyClassName="px-0 pb-0">
        <Table>
          <thead>
            <tr>
              <Th>{t("analytics.cols.source")}</Th>
              <Th className="text-end">{t("analytics.cols.leads")}</Th>
              <Th className="text-end">{t("analytics.cols.share")}</Th>
              <Th className="text-end">{t("analytics.cols.converted")}</Th>
              <Th className="text-end">{t("analytics.cols.conv")}</Th>
              <Th className="text-end">{t("analytics.cols.newPatients")}</Th>
              <Th className="text-end">{t("analytics.cols.daysToConvert")}</Th>
              <Th className="text-end">{t("analytics.cols.lost")}</Th>
            </tr>
          </thead>
          <tbody className="tabular">
            {M.sources.map((s) => (
              <tr key={s.source}>
                <Td className="h-10">
                  <span className="inline-flex items-center gap-2">
                    <SourceIcon source={s.source} size={16} />
                    {t(`sources.${s.source}`)}
                    {s.source === best && <Badge tone="success">{t("analytics.charts.bestConverter")}</Badge>}
                  </span>
                </Td>
                <Td className="h-10 text-end">{fmt.number(s.leads)}</Td>
                <Td className="h-10 text-end">{s.leads ? fmt.percent(s.share, 0) : "—"}</Td>
                <Td className="h-10 text-end">{fmt.number(s.converted)}</Td>
                <Td className={cn("h-10 text-end font-medium", s.leads >= 5 && s.conversionRate >= 40 && "text-success")}>{s.leads ? fmt.percent(s.conversionRate, 0) : "—"}</Td>
                <Td className="h-10 text-end">{fmt.number(s.newPatients)}</Td>
                <Td className="h-10 text-end">{days(s.daysToConvert)}</Td>
                <Td className="h-10 text-end">{fmt.number(s.lost)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>
      <Panel title={t("analytics.charts.campaigns")} bodyClassName="px-0 pb-0">
        {!M.campaigns.length ? (
          <EmptyState compact title={t("analytics.charts.campaignsEmpty")} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>{t("analytics.cols.campaign")}</Th>
                  <Th className="text-end">{t("analytics.cols.recipients")}</Th>
                  <Th className="text-end">{t("analytics.cols.delivered")}</Th>
                  <Th className="text-end">{t("analytics.cols.read")}</Th>
                  <Th className="text-end">{t("analytics.cols.replied")}</Th>
                  <Th className="text-end">{t("analytics.cols.booked")}</Th>
                </tr>
              </thead>
              <tbody className="tabular">
                {M.campaigns.map((c) => (
                  <tr key={c.id}>
                    <Td className="h-11">
                      <Link href={`/campaigns/${c.id}`} className="font-medium hover:underline">
                        {locale === "ar" && c.nameAr ? c.nameAr : c.name}
                      </Link>
                      <div className="text-[11.5px] text-subtle-foreground">
                        {t(`campaigns.channels.${c.channel as "whatsapp"}`)} · {fmt.dateShort(c.sentAt)}
                      </div>
                    </Td>
                    <Td className="h-11 text-end">{fmt.number(c.recipients)}</Td>
                    <Td className="h-11 text-end">{fmt.percent(c.deliveredRate, 0)}</Td>
                    <Td className="h-11 text-end">{pctOr(fmt, c.readRate)}</Td>
                    <Td className="h-11 text-end">{fmt.percent(c.replyRate, 0)}</Td>
                    <Td className="h-11 text-end">
                      {c.credits ? (
                        <>
                          {fmt.number(c.booked)} <span className="text-[11.5px] text-subtle-foreground">{fmt.percent(c.conversionRate, 1)}</span>
                        </>
                      ) : (
                        <Tooltip content={t("analytics.charts.reminderNote")}>
                          <span className="text-subtle-foreground">—</span>
                        </Tooltip>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </Panel>
    </div>
  );
}

/* ===================== TEAM ===================== */
export function TeamSection({ r, names }: SectionProps) {
  const { t, l, fmt } = useI18n();
  const mins = (v: number | null) => formatValue(fmt, t, "minutes", v);
  return (
    <div className="space-y-4">
      <Panel title={t("analytics.charts.staff")} description={t("analytics.charts.staffHint")} bodyClassName="px-0 pb-0">
        {!r.team.staff.length ? (
          <EmptyState compact title={t("common.noData")} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("analytics.cols.member")}</Th>
                <Th className="text-end">{t("analytics.cols.leadsConv")}</Th>
                <Th className="text-end">{t("analytics.cols.tasks")}</Th>
                <Th className="text-end">{t("analytics.cols.onTime")}</Th>
                <Th className="text-end">{t("analytics.cols.overdue")}</Th>
                <Th className="text-end">{t("analytics.cols.messages")}</Th>
                <Th className="text-end">{t("analytics.cols.response")}</Th>
              </tr>
            </thead>
            <tbody className="tabular">
              {r.team.staff.map((s) => (
                <tr key={s.staffId}>
                  <Td className="h-10">
                    <div className="font-medium">{l(names.staff.get(s.staffId)?.name)}</div>
                    <div className="text-[11.5px] text-subtle-foreground">{t(`roles.${s.role as "coordinator"}`)}</div>
                  </Td>
                  <Td className="h-10 text-end">
                    {fmt.number(s.leads)} <span className="text-[11.5px] text-subtle-foreground">{pctOr(fmt, s.conversionRate)}</span>
                  </Td>
                  <Td className="h-10 text-end">
                    {fmt.number(s.tasksDone)}
                    <span className="text-subtle-foreground">/{fmt.number(s.tasksDue)}</span>
                  </Td>
                  <Td className="h-10 text-end">{pctOr(fmt, s.onTimeRate)}</Td>
                  <Td className={cn("h-10 text-end", s.overdueOpen > 0 && "text-danger")}>{fmt.number(s.overdueOpen)}</Td>
                  <Td className="h-10 text-end">{fmt.number(s.messagesSent)}</Td>
                  <Td className="h-10 text-end">{mins(s.medianResponseMin)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      <Panel title={t("analytics.charts.doctors")} bodyClassName="px-0 pb-0">
        <DoctorTable rows={r.team.doctors} names={names} />
      </Panel>
    </div>
  );
}

/* ===================== INBOX & AI ===================== */
export function InboxSection({ r, cmp }: SectionProps) {
  const { t, fmt } = useI18n();
  const I = r.inbox;
  const max = Math.max(I.responseCompare.ai.median ?? 0, I.responseCompare.manual.median ?? 0, 1);
  const cmpRows = [
    { key: "ai", label: t("analytics.charts.aiAssisted"), color: "var(--ai)", ...I.responseCompare.ai },
    { key: "manual", label: t("analytics.charts.manual"), color: "var(--chart-axis)", ...I.responseCompare.manual },
  ];
  return (
    <div className="space-y-4">
      <Kpis kpis={I.kpis} cmp={cmp} hints={{ humanReview: t("analytics.charts.humanNote") }} />
      <Note tone="ai" icon={<ShieldCheck />}>
        {t("analytics.charts.humanNote")}
      </Note>
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title={t("analytics.charts.aiVsManual")} description={t("analytics.charts.aiVsManualHint")}>
          <div className="space-y-3 pt-1">
            {cmpRows.map((row) => (
              <div key={row.key} className="grid grid-cols-[minmax(110px,160px)_1fr_auto] items-center gap-3">
                <span className="inline-flex items-center gap-1.5 truncate text-[12.5px]">
                  {row.key === "ai" && <Bot className="size-3.5 text-ai" />}
                  {row.label}
                </span>
                <div className="h-3 rounded-full bg-muted">
                  <div className="h-full rounded-full" style={{ width: `${((row.median ?? 0) / max) * 100}%`, background: row.color }} />
                </div>
                <span className="text-end text-[12.5px] whitespace-nowrap tabular">
                  <span className="font-medium">{formatValue(fmt, t, "minutes", row.median)}</span>
                  <span className={cn("ms-1.5 rounded px-1 text-[11px]", row.n < SMALL_SAMPLE ? "bg-warning-soft text-warning" : "text-subtle-foreground")}>{t("analytics.sample", { n: row.n })}</span>
                </span>
              </div>
            ))}
            {(I.responseCompare.ai.n < SMALL_SAMPLE || I.responseCompare.manual.n < SMALL_SAMPLE) && <Note tone="warning">{t("analytics.smallSample")}</Note>}
          </div>
        </Panel>
        <Panel title={t("analytics.charts.drafts")}>
          <ShareBar
            parts={[
              { key: "accepted", label: t("analytics.charts.accepted"), value: I.drafts.accepted, color: "var(--ai)" },
              { key: "dismissed", label: t("analytics.charts.dismissed"), value: I.drafts.dismissed, color: "var(--chart-axis)" },
              { key: "pending", label: t("analytics.charts.pending"), value: I.drafts.pending, color: "var(--warning)" },
            ]}
          />
        </Panel>
      </section>
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("analytics.charts.messagesTrend")}>
          <TrendChart
            data={I.trend}
            series={[
              { key: "inbound", label: t("analytics.charts.inboundSeries"), color: SERIES[2], kind: "line" },
              { key: "ai", label: t("analytics.charts.aiAssisted"), color: "var(--ai)", kind: "bar", stack: "o" },
              { key: "manual", label: t("analytics.charts.manual"), color: "var(--chart-axis)", kind: "bar", stack: "o" },
            ]}
          />
        </Panel>
        <Panel title={t("analytics.charts.byChannel")} bodyClassName="px-0 pb-0">
          {!I.byChannel.length ? (
            <EmptyState compact title={t("common.noData")} />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{t("analytics.cols.channel")}</Th>
                  <Th className="text-end">{t("analytics.cols.conversations")}</Th>
                  <Th className="text-end">{t("analytics.cols.response")}</Th>
                </tr>
              </thead>
              <tbody className="tabular">
                {I.byChannel.map((c) => (
                  <tr key={c.channel}>
                    <Td className="h-10">
                      <span className="inline-flex items-center gap-2">
                        <ChannelIcon channel={c.channel} size={16} />
                        {t(`channels.${c.channel}`)}
                      </span>
                    </Td>
                    <Td className="h-10 text-end">{fmt.number(c.conversations)}</Td>
                    <Td className="h-10 text-end">{formatValue(fmt, t, "minutes", c.medianResponseMin)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      </section>
    </div>
  );
}

/* ===================== FOLLOW-UPS ===================== */
export function FollowupsSection({ r, cmp }: SectionProps) {
  const { t, fmt } = useI18n();
  const F = r.followups;
  const callout = (label: string, value: number, href: string, tone: "danger" | "warning") => (
    <Link href={href} className="group flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 transition-colors hover:border-border-strong">
      <span className="text-[12.5px] text-muted-foreground">{label}</span>
      <span className="inline-flex items-center gap-2">
        <Badge tone={value ? tone : "neutral"}>{fmt.number(value)}</Badge>
        <ArrowUpRight className="size-3.5 text-subtle-foreground rtl:-scale-x-100" />
      </span>
    </Link>
  );
  return (
    <div className="space-y-4">
      <Kpis kpis={F.kpis} cmp={cmp} />
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {callout(t("analytics.kpi.overdue"), F.kpis.overdue.value ?? 0, "/tasks?view=overdue", "danger")}
        {callout(t("analytics.charts.backlog"), F.leadBacklog, "/leads", "warning")}
        {callout(t("analytics.charts.neverContacted"), F.neverContacted, "/pipeline", "warning")}
      </section>
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title={t("analytics.charts.tasksTrend")}>
          <TrendChart
            data={F.trend}
            series={[
              { key: "created", label: t("analytics.charts.created"), color: SERIES[2], kind: "bar" },
              { key: "completed", label: t("analytics.kpi.completed"), color: SERIES[3], kind: "line" },
            ]}
          />
        </Panel>
        <Panel title={t("analytics.charts.byCategory")} bodyClassName="px-0 pb-0">
          {!F.byCategory.length ? (
            <EmptyState compact title={t("common.noData")} />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{t("analytics.cols.category")}</Th>
                  <Th className="text-end">{t("analytics.cols.done")}</Th>
                  <Th className="text-end">{t("analytics.cols.overdue")}</Th>
                </tr>
              </thead>
              <tbody className="tabular">
                {F.byCategory.map((c) => (
                  <tr key={c.category}>
                    <Td className="h-10">{t(`taskCategory.${c.category}`)}</Td>
                    <Td className="h-10 text-end">
                      {fmt.number(c.done)}
                      <span className="text-subtle-foreground">/{fmt.number(c.due)}</span>
                    </Td>
                    <Td className={cn("h-10 text-end", c.overdue > 0 && "text-danger")}>{fmt.number(c.overdue)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      </section>
    </div>
  );
}

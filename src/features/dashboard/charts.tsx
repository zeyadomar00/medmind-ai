"use client";

import * as React from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { BarChart3, Table2 } from "lucide-react";
import type { DashboardData, SeriesPoint } from "@/types/api";
import { useI18n } from "@/i18n";
import { Card, CardHeader } from "@/components/ui/display";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/primitives";
import { AXIS_TICK, ChartFrame, ChartLegend, ChartTooltipCard, SERIES } from "@/components/charts/chart-kit";
import { SourceIcon } from "@/components/shared/domain";
import { EmptyState } from "@/components/shared/states";
import { cn } from "@/lib/utils";

function useBucketLabel() {
  const { fmt } = useI18n();
  return React.useCallback(
    (p: Pick<SeriesPoint, "start" | "granularity">, long = false) => {
      if (p.granularity === "month") return long ? `${fmt.month(p.start)} ${new Date(p.start).getFullYear()}` : fmt.month(p.start);
      if (p.granularity === "week") return long ? `${fmt.dateShort(p.start)} – ${fmt.dateShort(new Date(new Date(p.start).getTime() + 6 * 86_400_000))}` : fmt.dateShort(p.start);
      return long ? `${fmt.weekday(p.start)}, ${fmt.dateShort(p.start)}` : fmt.dateShort(p.start);
    },
    [fmt],
  );
}

function tickInterval(n: number) {
  if (n <= 7) return 0;
  if (n <= 14) return 1;
  return Math.ceil(n / 7) - 1;
}

/* ===================== Leads over time ===================== */
export function LeadsChart({ data }: { data: DashboardData }) {
  const { t, fmt, dir } = useI18n();
  const label = useBucketLabel();
  const rows = data.series.map((s) => ({ ...s, x: label(s) }));
  const empty = rows.every((r) => r.leads === 0);
  return (
    <Card className="flex flex-col">
      <CardHeader title={t("dashboard.charts.leads")} description={t("dashboard.charts.leadsHint")} action={<ChartLegend items={[{ color: SERIES[1], label: t("dashboard.charts.newLeads") }, { color: SERIES[3], label: t("dashboard.charts.converted"), kind: "line" }]} />} />
      <div className="px-2 pb-3">
        {empty ? (
          <EmptyState compact title={t("common.noData")} />
        ) : (
          <ChartFrame height={232}>
            {(w) => (
              <ComposedChart width={w} height={232} data={rows} margin={{ top: 8, right: 12, left: 4, bottom: 0 }} barCategoryGap="28%">
                <CartesianGrid vertical={false} strokeDasharray="0" />
                <XAxis dataKey="x" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} interval={tickInterval(rows.length)} reversed={dir === "rtl"} tickMargin={8} />
                <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={32} allowDecimals={false} orientation={dir === "rtl" ? "right" : "left"} />
                <RTooltip
                  cursor={{ fill: "var(--accent)", opacity: 0.6 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as SeriesPoint;
                    return (
                      <ChartTooltipCard
                        title={label(p, true)}
                        rows={[
                          { color: SERIES[1], label: t("dashboard.charts.newLeads"), value: fmt.number(p.leads) },
                          { color: SERIES[3], label: t("dashboard.charts.converted"), value: fmt.number(p.converted) },
                        ]}
                      />
                    );
                  }}
                />
                <Bar dataKey="leads" fill={SERIES[1]} radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
                <Line dataKey="converted" type="monotone" stroke={SERIES[3]} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} isAnimationActive={false} />
              </ComposedChart>
            )}
          </ChartFrame>
        )}
      </div>
    </Card>
  );
}

/* ===================== Appointment activity (completed visits) ===================== */
export function VisitsChart({ data }: { data: DashboardData }) {
  const { t, fmt, dir } = useI18n();
  const label = useBucketLabel();
  const rows = data.series.map((s) => ({ ...s, x: label(s) }));
  const total = rows.reduce((s, r) => s + r.visits, 0);
  const prevTotal = rows.reduce((s, r) => s + r.previousVisits, 0);
  const missed = rows.reduce((s, r) => s + r.noShows, 0);
  const cancelled = rows.reduce((s, r) => s + r.cancelled, 0);
  const attended = total + missed ? (total / (total + missed)) * 100 : null;
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={t("dashboard.charts.visits")}
        description={t("dashboard.charts.visitsHint")}
        action={<ChartLegend items={[{ color: SERIES[1], label: t("dashboard.charts.current") }, { color: "var(--chart-axis)", label: t("dashboard.charts.previous"), dashed: true }]} />}
      />
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-4">
        <span className="text-[20px] font-semibold tracking-[-0.02em] tabular">{t("dashboard.charts.visitsTotal", { n: fmt.number(total) })}</span>
        <span className="text-[12px] text-muted-foreground">
          {t("dashboard.charts.previous")}: <span className="tabular">{fmt.number(prevTotal)}</span>
        </span>
        <span className="text-[12px] text-subtle-foreground tabular">
          · {t("dashboard.charts.attendance", { p: attended == null ? "—" : fmt.percent(attended, 0) })} · {t("dashboard.charts.cancelledCount", { n: fmt.number(cancelled) })}
        </span>
      </div>
      <div className="px-2 pb-3">
        <ChartFrame height={212}>
          {(w) => (
            <ComposedChart width={w} height={212} data={rows} margin={{ top: 12, right: 12, left: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="visits-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor={SERIES[1]} stopOpacity={0.16} />
                  <stop offset="1" stopColor={SERIES[1]} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="x" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} interval={tickInterval(rows.length)} reversed={dir === "rtl"} tickMargin={8} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={32} allowDecimals={false} tickFormatter={(v: number) => fmt.number(v)} orientation={dir === "rtl" ? "right" : "left"} />
              <RTooltip
                cursor={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as SeriesPoint;
                  const change = p.previousVisits ? ((p.visits - p.previousVisits) / p.previousVisits) * 100 : null;
                  return (
                    <ChartTooltipCard
                      title={label(p, true)}
                      rows={[
                        { color: SERIES[1], label: t("dashboard.charts.current"), value: fmt.number(p.visits) },
                        { color: "var(--chart-axis)", label: t("dashboard.charts.previous"), value: fmt.number(p.previousVisits), dashed: true },
                        { color: "var(--danger)", label: t("apptStatus.no_show"), value: fmt.number(p.noShows) },
                        { color: "var(--subtle-foreground)", label: t("apptStatus.cancelled"), value: fmt.number(p.cancelled) },
                      ]}
                      footer={change === null ? undefined : `${change >= 0 ? "+" : "−"}${fmt.decimal(Math.abs(change))}% ${t("common.vsPrev")}`}
                    />
                  );
                }}
              />
              <Line dataKey="previousVisits" type="monotone" stroke="var(--chart-axis)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} activeDot={false} isAnimationActive={false} />
              <Area dataKey="visits" type="monotone" stroke={SERIES[1]} strokeWidth={2} fill="url(#visits-fill)" dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} isAnimationActive={false} />
            </ComposedChart>
          )}
        </ChartFrame>
      </div>
    </Card>
  );
}

/* ===================== Funnel ===================== */
// Ordinal single-hue ramp (light → dark), all steps ≥ 2:1 vs. surface
const FUNNEL_RAMP = ["#efa9a8", "#e88786", "#dd6463", "#d24644", "#ca3433", "#9c2726"];

export function FunnelChart({ data }: { data: DashboardData }) {
  const { t, fmt } = useI18n();
  const top = data.funnel[0]?.count ?? 0;
  return (
    <Card className="flex flex-col">
      <CardHeader title={t("dashboard.charts.funnel")} description={t("dashboard.charts.funnelHint")} />
      <div className="space-y-1 px-4 pt-1 pb-4">
        {top === 0 ? (
          <EmptyState compact title={t("common.noData")} />
        ) : (
          data.funnel.map((f, i) => (
            <Tooltip
              key={f.stage}
              side="top"
              content={
                <span>
                  {fmt.number(f.count)} · {fmt.percent(f.pctOfTop, 0)} {t("dashboard.charts.ofTop")}
                  {f.stepRate !== null && ` · ${fmt.percent(f.stepRate, 0)} ${t("dashboard.charts.fromPrev")}`}
                </span>
              }
            >
              <div className="group grid cursor-default grid-cols-[minmax(92px,128px)_1fr_auto] items-center gap-3 rounded-md px-1 py-1 hover:bg-accent/60">
                <span className="truncate text-[12.5px] text-muted-foreground group-hover:text-foreground">{t(`stages.${f.stage}`)}</span>
                <div className="h-5 overflow-hidden rounded-[4px] bg-muted">
                  <div className="h-full rounded-[4px] transition-[width] duration-500" style={{ width: `${Math.max(f.pctOfTop, 1.5)}%`, background: FUNNEL_RAMP[i] }} />
                </div>
                <span className="w-[72px] text-end text-[12.5px] tabular">
                  <span className="font-medium text-foreground">{fmt.number(f.count)}</span>
                  <span className="ms-1.5 text-[11.5px] text-subtle-foreground">{fmt.percent(f.pctOfTop, 0)}</span>
                </span>
              </div>
            </Tooltip>
          ))
        )}
      </div>
    </Card>
  );
}

/* ===================== Lead sources ===================== */
export function SourcesChart({ data }: { data: DashboardData }) {
  const { t, fmt } = useI18n();
  const [view, setView] = React.useState<"chart" | "table">("chart");
  const max = Math.max(1, ...data.sources.map((s) => s.leads));
  const total = data.sources.reduce((s, x) => s + x.leads, 0);
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={t("dashboard.charts.sources")}
        description={t("dashboard.charts.sourcesHint")}
        action={
          <Tooltip content={view === "chart" ? t("dashboard.charts.tableView") : t("dashboard.charts.chartView")}>
            <Button variant="ghost" size="icon-sm" onClick={() => setView(view === "chart" ? "table" : "chart")} aria-label={t("dashboard.charts.tableView")}>
              {view === "chart" ? <Table2 /> : <BarChart3 />}
            </Button>
          </Tooltip>
        }
      />
      <div className="px-4 pt-1 pb-4">
        {total === 0 ? (
          <EmptyState compact title={t("common.noData")} />
        ) : view === "chart" ? (
          <div className="space-y-1">
            {data.sources.map((s) => (
              <Tooltip key={s.source} content={`${fmt.number(s.leads)} ${t("dashboard.charts.leadsCol")} · ${fmt.number(s.converted)} ${t("dashboard.charts.converted")} · ${fmt.percent(s.conversionRate, 0)}`}>
                <div className="grid cursor-default grid-cols-[minmax(96px,120px)_1fr_auto] items-center gap-3 rounded-md px-1 py-1 hover:bg-accent/60">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[12.5px]">
                    <SourceIcon source={s.source} size={16} />
                    <span className="truncate">{t(`sources.${s.source}`)}</span>
                  </span>
                  <div className="relative h-2.5 rounded-full bg-muted">
                    <div className="absolute inset-y-0 start-0 rounded-full" style={{ width: `${(s.leads / max) * 100}%`, background: SERIES[1], opacity: 0.35 }} />
                    <div className="absolute inset-y-0 start-0 rounded-full" style={{ width: `${(s.converted / max) * 100}%`, background: SERIES[1] }} />
                  </div>
                  <span className="w-[76px] text-end text-[12.5px] tabular">
                    <span className="font-medium">{fmt.number(s.leads)}</span>
                    <span className={cn("ms-1.5 text-[11.5px]", s.conversionRate >= 30 ? "text-success" : "text-subtle-foreground")}>{fmt.percent(s.conversionRate, 0)}</span>
                  </span>
                </div>
              </Tooltip>
            ))}
            <ChartLegend className="pt-2" items={[{ color: "color-mix(in srgb, var(--chart-1) 35%, transparent)", label: t("dashboard.charts.leadsCol") }, { color: SERIES[1], label: t("dashboard.charts.converted") }]} />
          </div>
        ) : (
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b border-border text-[11.5px] text-muted-foreground">
                <th className="py-1.5 text-start font-medium">{t("dashboard.charts.source")}</th>
                <th className="py-1.5 text-end font-medium">{t("dashboard.charts.leadsCol")}</th>
                <th className="py-1.5 text-end font-medium">{t("dashboard.charts.convCol")}</th>
                <th className="py-1.5 text-end font-medium">{t("dashboard.charts.shareCol")}</th>
              </tr>
            </thead>
            <tbody className="tabular">
              {data.sources.map((s) => (
                <tr key={s.source} className="border-b border-border last:border-0">
                  <td className="py-1.5">{t(`sources.${s.source}`)}</td>
                  <td className="py-1.5 text-end">{fmt.number(s.leads)}</td>
                  <td className="py-1.5 text-end">{fmt.percent(s.conversionRate, 0)}</td>
                  <td className="py-1.5 text-end">{fmt.percent(s.share, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}

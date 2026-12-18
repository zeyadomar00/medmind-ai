"use client";

import * as React from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { Info } from "lucide-react";
import { useI18n, type Formatters, type TKey } from "@/i18n";
import { Card, CardHeader } from "@/components/ui/display";
import { Tooltip } from "@/components/ui/primitives";
import { AXIS_TICK, ChartFrame, ChartLegend, ChartTooltipCard } from "@/components/charts/chart-kit";
import { Delta } from "@/components/shared/domain";
import { EmptyState } from "@/components/shared/states";
import { cn } from "@/lib/utils";
import type { Fmt, Metric, TrendPoint } from "./compute";

export const SMALL_SAMPLE = 20;

type T = (key: TKey, params?: Record<string, string | number>) => string;

export function formatValue(fmt: Formatters, t: T, format: Fmt, v: number | null, compact = false): string {
  if (v == null || !Number.isFinite(v)) return "—";
  switch (format) {
    case "rating":
      return fmt.rating(v);
    case "number":
      return compact && Math.abs(v) >= 10_000 ? fmt.compact(v) : fmt.number(v);
    case "percent":
      return fmt.percent(v);
    case "minutes":
      return v >= 120 ? t("analytics.units.hours", { n: fmt.decimal(v / 60) }) : t("analytics.units.min", { n: fmt.decimal(v) });
    case "days":
      return t("analytics.units.days", { n: fmt.decimal(v) });
    case "decimal":
      return fmt.decimal(v);
    default:
      return fmt.number(v);
  }
}

/** Rates move in percentage points, ratings in stars, counts in % */
export const deltaUnit = (t: T, format: Fmt) => (format === "percent" ? ` ${t("analytics.pts")}` : format === "rating" ? " ★" : "%");

/* ---------------- KPI card ---------------- */
export function MetricCard({ label, metric, compareLabel, hint }: { label: string; metric: Metric; compareLabel: string | null; hint?: string }) {
  const { t, fmt } = useI18n();
  const small = metric.n != null && metric.n < SMALL_SAMPLE;
  const prev = metric.previous != null ? formatValue(fmt, t, metric.format, metric.previous) : null;
  return (
    <Card className="flex h-full flex-col justify-between gap-2.5 p-4">
      <div className="flex items-center gap-1.5">
        <span className="truncate text-[12.5px] font-semibold text-muted-foreground">{label}</span>
        {hint && (
          <Tooltip content={hint}>
            <Info className="size-3.5 shrink-0 text-subtle-foreground" />
          </Tooltip>
        )}
      </div>
      <div className="truncate text-[23px] leading-none font-bold tracking-[-0.03em] text-foreground tabular">{formatValue(fmt, t, metric.format, metric.value)}</div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-subtle-foreground">
        {compareLabel != null &&
          (prev != null ? (
            <Tooltip content={`${compareLabel}: ${prev}`}>
              <span className="inline-flex items-center gap-1.5">
                <Delta value={metric.change} lowerIsBetter={metric.lowerIsBetter} unit={deltaUnit(t, metric.format)} />
                <span className="truncate">{prev}</span>
              </span>
            </Tooltip>
          ) : (
            <span>{t("analytics.noCompareShort")}</span>
          ))}
        {metric.n != null && (
          <Tooltip content={small ? t("analytics.smallSample") : t("analytics.sample", { n: metric.n })}>
            <span className={cn("ms-auto rounded px-1 tabular", small ? "bg-warning-soft text-warning" : "text-subtle-foreground")}>{t("analytics.sample", { n: fmt.number(metric.n) })}</span>
          </Tooltip>
        )}
      </div>
    </Card>
  );
}

export function MetricGrid({ children, cols = 4 }: { children: React.ReactNode; cols?: 3 | 4 | 6 }) {
  return <section className={cn("grid grid-cols-2 gap-3", cols === 3 && "lg:grid-cols-3", cols === 4 && "lg:grid-cols-4", cols === 6 && "md:grid-cols-3 xl:grid-cols-6")}>{children}</section>;
}

/* ---------------- Bucket labels ---------------- */
export function useBucketLabel() {
  const { fmt } = useI18n();
  return React.useCallback(
    (p: Pick<TrendPoint, "start" | "granularity">, long = false) => {
      if (p.granularity === "month") return long ? `${fmt.month(p.start)} ${new Date(p.start).getFullYear()}` : fmt.month(p.start);
      if (p.granularity === "week") return long ? `${fmt.dateShort(p.start)} – ${fmt.dateShort(new Date(p.start).getTime() + 6 * 86_400_000)}` : fmt.dateShort(p.start);
      return long ? `${fmt.weekday(p.start)}, ${fmt.dateShort(p.start)}` : fmt.dateShort(p.start);
    },
    [fmt],
  );
}

const tickInterval = (n: number) => (n <= 8 ? 0 : Math.ceil(n / 8) - 1);

/* ---------------- Generic trend chart ---------------- */
export interface SeriesSpec {
  key: string;
  label: string;
  color: string;
  kind: "bar" | "line" | "area";
  stack?: string;
  dashed?: boolean;
}

export function TrendChart({ data, series, format = "number", height = 240 }: { data: TrendPoint[]; series: SeriesSpec[]; format?: Fmt; height?: number }) {
  const { t, fmt, dir } = useI18n();
  const label = useBucketLabel();
  const rows: TrendPoint[] = data.map((d) => ({ ...d, x: label(d) }));
  const present = series.filter((s) => rows.some((r) => r[s.key] != null));
  const empty = rows.every((r) => present.every((s) => !r[s.key]));
  if (empty) return <EmptyState compact title={t("common.noData")} />;
  const stacked = present.filter((s) => s.stack);
  return (
    <div>
      <ChartLegend className="px-3 pb-1" items={present.map((s) => ({ color: s.color, label: s.label, dashed: s.dashed, kind: s.kind === "bar" ? "bar" : "line" }))} />
      <ChartFrame height={height}>
        {(w) => (
          <ComposedChart width={w} height={height} data={rows} margin={{ top: 8, right: 12, left: 4, bottom: 0 }} barCategoryGap="24%">
            <defs>
              {present
                .filter((s) => s.kind === "area")
                .map((s) => (
                  <linearGradient key={s.key} id={`an-fill-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor={s.color} stopOpacity={0.16} />
                    <stop offset="1" stopColor={s.color} stopOpacity={0} />
                  </linearGradient>
                ))}
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="x" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} interval={tickInterval(rows.length)} reversed={dir === "rtl"} tickMargin={8} />
            <YAxis
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={34}
              allowDecimals={false}
              tickFormatter={(v: number) => (format === "percent" ? `${fmt.number(v)}%` : fmt.number(v))}
              orientation={dir === "rtl" ? "right" : "left"}
            />
            <RTooltip
              cursor={{ fill: "var(--accent)", opacity: 0.5 }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const p = payload[0].payload as TrendPoint;
                const total = stacked.length > 1 ? stacked.reduce((s, x) => s + (Number(p[x.key]) || 0), 0) : null;
                return (
                  <ChartTooltipCard
                    title={label(p, true)}
                    rows={present.filter((s) => p[s.key] != null).map((s) => ({ color: s.color, label: s.label, value: formatValue(fmt, t, format, Number(p[s.key])), dashed: s.dashed }))}
                    footer={total != null ? formatValue(fmt, t, format, total) : undefined}
                  />
                );
              }}
            />
            {present.map((s) =>
              s.kind === "bar" ? (
                <Bar key={s.key} dataKey={s.key} stackId={s.stack} fill={s.color} radius={s.stack ? 0 : [4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
              ) : s.kind === "area" ? (
                <Area key={s.key} dataKey={s.key} type="monotone" stroke={s.color} strokeWidth={2} fill={`url(#an-fill-${s.key})`} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }} isAnimationActive={false} />
              ) : (
                <Line key={s.key} dataKey={s.key} type="monotone" stroke={s.color} strokeWidth={s.dashed ? 1.5 : 2} strokeDasharray={s.dashed ? "4 4" : undefined} dot={false} activeDot={s.dashed ? false : { r: 4, strokeWidth: 2, stroke: "var(--card)" }} isAnimationActive={false} />
              ),
            )}
          </ComposedChart>
        )}
      </ChartFrame>
    </div>
  );
}

/* ---------------- Horizontal bar list ---------------- */
export interface BarRow {
  key: string;
  label: React.ReactNode;
  value: number;
  /** Darker overlay part of the bar (e.g. converted of leads) */
  part?: number;
  display: string;
  sub?: string;
  tip?: string;
}

export function BarList({ rows, color = "var(--chart-1)", empty }: { rows: BarRow[]; color?: string; empty?: string }) {
  const { t } = useI18n();
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length || rows.every((r) => !r.value)) return <EmptyState compact title={empty ?? t("common.noData")} />;
  return (
    <div className="space-y-0.5">
      {rows.map((r) => (
        <Tooltip key={r.key} content={r.tip ?? r.display} disabled={!r.tip}>
          <div className="grid cursor-default grid-cols-[minmax(90px,150px)_1fr_auto] items-center gap-3 rounded-md px-1 py-1 hover:bg-accent/60">
            <span className="min-w-0 truncate text-[12.5px]">{r.label}</span>
            <div className="relative h-2.5 rounded-full bg-muted">
              <div className="absolute inset-y-0 start-0 rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: color, opacity: r.part != null ? 0.35 : 1 }} />
              {r.part != null && <div className="absolute inset-y-0 start-0 rounded-full" style={{ width: `${(r.part / max) * 100}%`, background: color }} />}
            </div>
            <span className="text-end text-[12.5px] whitespace-nowrap tabular">
              <span className="font-medium">{r.display}</span>
              {r.sub && <span className="ms-1.5 text-[11.5px] text-subtle-foreground">{r.sub}</span>}
            </span>
          </div>
        </Tooltip>
      ))}
    </div>
  );
}

/* ---------------- 100% stacked bar ---------------- */
export function ShareBar({ parts }: { parts: { key: string; label: string; value: number; color: string }[] }) {
  const { t, fmt } = useI18n();
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <EmptyState compact title={t("common.noData")} />;
  return (
    <div className="space-y-3">
      <div className="flex h-3 overflow-hidden rounded-full bg-muted">
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <Tooltip key={p.key} content={`${p.label}: ${fmt.number(p.value)} · ${fmt.percent((p.value / total) * 100, 0)}`}>
              <div className="h-full border-e-2 border-card last:border-e-0" style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
            </Tooltip>
          ))}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-4 gap-y-1.5">
        {parts.map((p) => (
          <div key={p.key} className="flex items-center gap-1.5 text-[12px]">
            <span className="size-2 shrink-0 rounded-[2px]" style={{ background: p.color }} />
            <span className="min-w-0 text-muted-foreground">{p.label}</span>
            <span className="ms-auto font-medium tabular">{fmt.number(p.value)}</span>
            <span className="w-9 text-end text-[11px] text-subtle-foreground tabular">{fmt.percent((p.value / total) * 100, 0)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Weekday × hour heatmap ---------------- */
// Saturday-first week (Egypt)
const WEEK_ORDER = [6, 0, 1, 2, 3, 4, 5];

export function Heatmap({ cells, max }: { cells: { weekday: number; hour: number; count: number }[]; max: number }) {
  const { t, fmt } = useI18n();
  // 4 Jan 2026 is a Sunday → short localized weekday names
  const dayName = (wd: number) => fmt.weekday(new Date(2026, 0, 4 + wd));
  const hours = [...new Set(cells.map((c) => c.hour))].sort((a, b) => a - b);
  const get = (wd: number, h: number) => cells.find((c) => c.weekday === wd && c.hour === h)?.count ?? 0;
  const hourLabel = (h: number) => fmt.time(new Date(2026, 0, 1, h)).replace(":00", "");
  if (!max) return <EmptyState compact title={t("common.noData")} />;
  return (
    <div className="overflow-x-auto">
      <div className="inline-grid min-w-full gap-[3px]" style={{ gridTemplateColumns: `56px repeat(${hours.length}, minmax(26px, 1fr))` }}>
        <span />
        {hours.map((h) => (
          <span key={h} className="pb-1 text-center text-[10.5px] whitespace-nowrap text-subtle-foreground">
            {hourLabel(h)}
          </span>
        ))}
        {WEEK_ORDER.map((wd) => (
          <React.Fragment key={wd}>
            <span className="flex items-center text-[11.5px] text-muted-foreground">{dayName(wd)}</span>
            {hours.map((h) => {
              const v = get(wd, h);
              const a = v ? 0.12 + (v / max) * 0.88 : 0;
              return (
                <Tooltip key={h} content={`${dayName(wd)} ${hourLabel(h)} · ${fmt.number(v)}`}>
                  <div className="h-7 rounded-[4px] bg-muted" style={v ? { background: `color-mix(in srgb, var(--chart-1) ${Math.round(a * 100)}%, var(--muted))` } : undefined} />
                </Tooltip>
              );
            })}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Panels ---------------- */
export function Panel({ title, description, action, children, className, bodyClassName }: { title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <Card className={cn("flex min-w-0 flex-col", className)}>
      <CardHeader title={title} description={description} action={action} />
      <div className={cn("min-w-0 flex-1 px-4 pt-1 pb-4", bodyClassName)}>{children}</div>
    </Card>
  );
}

export function Note({ children, tone = "neutral", icon }: { children: React.ReactNode; tone?: "neutral" | "ai" | "warning"; icon?: React.ReactNode }) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg px-3 py-2 text-[12px] [&_svg]:mt-0.5 [&_svg]:size-3.5 [&_svg]:shrink-0",
        tone === "ai" ? "bg-ai-soft text-ai" : tone === "warning" ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground",
      )}
    >
      {icon ?? <Info />}
      <span>{children}</span>
    </div>
  );
}

"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** Categorical palette (validated order) exposed as CSS vars so light/dark swap automatically */
export const SERIES = {
  1: "var(--chart-1)",
  2: "var(--chart-2)",
  3: "var(--chart-3)",
  4: "var(--chart-4)",
  5: "var(--chart-5)",
  6: "var(--chart-6)",
  7: "var(--chart-7)",
  8: "var(--chart-8)",
} as const;

export const AXIS_TICK = { fontSize: 11, fill: "var(--chart-axis)" } as const;

/* ---------------- Tooltip ---------------- */
export interface TooltipRow {
  color: string;
  label: string;
  value: string;
  dashed?: boolean;
}

export function ChartTooltipCard({ title, rows, footer }: { title: string; rows: TooltipRow[]; footer?: string }) {
  return (
    <div className="min-w-40 rounded-lg border border-border bg-popover px-3 py-2 text-[12px] shadow-pop">
      <div className="mb-1.5 font-medium text-foreground">{title}</div>
      <div className="space-y-1">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-2">
            <span className="h-2 w-2.5 shrink-0 rounded-[2px]" style={r.dashed ? { border: `1.5px dashed ${r.color}`, height: 0 } : { background: r.color }} />
            <span className="text-muted-foreground">{r.label}</span>
            <span className="ms-auto ps-3 font-medium text-foreground tabular">{r.value}</span>
          </div>
        ))}
      </div>
      {footer && <div className="mt-1.5 border-t border-border pt-1.5 text-[11.5px] text-muted-foreground">{footer}</div>}
    </div>
  );
}

/* ---------------- Legend ---------------- */
export function ChartLegend({ items, className }: { items: { color: string; label: string; dashed?: boolean; kind?: "bar" | "line" }[]; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] text-muted-foreground", className)}>
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          {i.kind === "line" || i.dashed ? (
            <span className="w-3 border-t-2" style={{ borderColor: i.color, borderStyle: i.dashed ? "dashed" : "solid" }} />
          ) : (
            <span className="size-2 rounded-[2px]" style={{ background: i.color }} />
          )}
          {i.label}
        </span>
      ))}
    </div>
  );
}

/* ---------------- Sparkline (inline SVG, no axes) ---------------- */
export function Sparkline({ data, color = "var(--chart-1)", height = 28, width = 96, className }: { data: number[]; color?: string; height?: number; width?: number; className?: string }) {
  const id = React.useId().replace(/:/g, "");
  if (data.length < 2) return <svg width={width} height={height} className={className} />;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const range = max - min || 1;
  const pad = 2;
  const pts = data.map((v, i) => [(i / (data.length - 1)) * width, pad + (1 - (v - min) / range) * (height - pad * 2)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${width},${height} L0,${height} Z`;
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cn("overflow-visible rtl:-scale-x-100", className)} aria-hidden>
      <defs>
        <linearGradient id={`sg-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.18" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#sg-${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lx} cy={ly} r={2.4} fill={color} stroke="var(--card)" strokeWidth={1.5} />
    </svg>
  );
}

/** Responsive container that measures itself (avoids Recharts' initial -1 width warning) */
export function ChartFrame({ height, children, className }: { height: number; children: (width: number) => React.ReactNode; className?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [w, setW] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    setW(Math.floor(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className={cn("w-full", className)} style={{ height }}>
      {w > 0 && children(w)}
    </div>
  );
}

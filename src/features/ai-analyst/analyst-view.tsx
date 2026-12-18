"use client";

import * as React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CartesianGrid, Line, LineChart, Tooltip as RTooltip, XAxis, YAxis } from "recharts";
import { ArrowUp, BarChart3, Check, Copy, Database, History, Info, Lightbulb, ListChecks, Lock, MessageSquarePlus, Sparkles, Trash2 } from "lucide-react";
import type { Locale } from "@/types";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api/http";
import { useI18n } from "@/i18n";
import { useUi } from "@/stores/ui";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/display";
import { Textarea, Tooltip } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/overlays";
import { AXIS_TICK, ChartFrame, ChartTooltipCard, SERIES } from "@/components/charts/chart-kit";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { BarList, formatValue } from "@/features/analytics/kit";
import { cn } from "@/lib/utils";
import { SUGGESTED, analyze, matchIntent, type Answer, type AnswerChart, type IntentKey } from "./engine";

/* ---------------- Conversation history (per-browser convenience) ---------------- */
interface Msg {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  /** Computed once at ask time in both languages, so history keeps the numbers it showed */
  answer?: Record<Locale, Answer>;
}
interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  messages: Msg[];
}
const KEY = "medmind.analyst.v1";
const uid = () => Math.random().toString(36).slice(2, 10);

function load(): Conversation[] {
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as Conversation[]) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function save(list: Conversation[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    /* storage unavailable — history just won't persist */
  }
}

export function AnalystView() {
  const { t, fmt, locale } = useI18n();
  const branchId = useUi((s) => s.branchId);
  const q = useQuery({ queryKey: ["analytics", branchId], queryFn: () => api.getAnalyticsDataset(branchId), retry: (n, e) => !(e instanceof ApiError && e.status === 403) && n < 2 });
  const [convs, setConvs] = React.useState<Conversation[]>([]);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [input, setInput] = React.useState("");
  const [thinking, setThinking] = React.useState(false);
  const scroller = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => setConvs(load()), []);
  const active = convs.find((c) => c.id === activeId) ?? null;

  const update = (fn: (list: Conversation[]) => Conversation[]) =>
    setConvs((prev) => {
      const next = fn(prev);
      save(next);
      return next;
    });

  React.useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [active?.messages.length, thinking]);

  const ask = (text: string, intent?: IntentKey) => {
    const question = text.trim();
    if (!question || thinking || !q.data) return;
    const ds = q.data;
    const id = activeId ?? uid();
    const userMsg: Msg = { id: uid(), role: "user", text: question, at: Date.now() };
    update((list) => {
      const existing = list.find((c) => c.id === id);
      if (existing) return list.map((c) => (c.id === id ? { ...c, messages: [...c.messages, userMsg] } : c));
      return [{ id, title: question, createdAt: Date.now(), messages: [userMsg] }, ...list];
    });
    setActiveId(id);
    setInput("");
    setThinking(true);
    // Short pause so the answer reads as a response, not a page jump
    const finish = (answer: { en: Answer; ar: Answer }) => {
      const reply: Msg = { id: uid(), role: "assistant", text: answer[locale].headline, at: Date.now(), answer };
      update((list) => list.map((c) => (c.id === id ? { ...c, messages: [...c.messages, reply] } : c)));
      setThinking(false);
    };
    const key = intent ?? matchIntent(question);
    if (key === "unknown" && api.API_MODE === "django") {
      // Not one of the built-in reports: ask the server analyst (whitelisted DB queries, branch-scoped)
      api.askAnalyst(question, branchId).then(
        (r) => finish({ en: r.en, ar: r.ar }),
        () => finish({ en: analyze(ds, key, "en", Date.now()), ar: analyze(ds, key, "ar", Date.now()) }),
      );
      return;
    }
    // Short pause so the answer reads as a response, not a page jump
    window.setTimeout(() => {
      const now = Date.now();
      finish({ en: analyze(ds, key, "en", now), ar: analyze(ds, key, "ar", now) });
    }, 650);
  };

  const forbidden = q.error instanceof ApiError && q.error.status === 403;
  const asked = new Set(active?.messages.filter((m) => m.answer).map((m) => m.answer!.en.intent));
  const nextQuestions = SUGGESTED.filter((s) => !asked.has(s)).slice(0, 3);

  return (
    <div className="mx-auto flex h-[calc(100dvh-4rem)] max-w-[1440px] flex-col px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Sparkles className="size-5 text-ai" />
            {t("aiAnalyst.title")}
          </span>
        }
        description={t("aiAnalyst.subtitle")}
        actions={
          <>
            {convs.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="lg:hidden">
                    <History />
                    {t("aiAnalyst.history")}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
                  {convs.map((c) => (
                    <DropdownMenuItem key={c.id} onSelect={() => setActiveId(c.id)} className="flex-col items-start gap-0">
                      <span className="w-full truncate">{c.title}</span>
                      <span className="text-[11px] text-subtle-foreground">{fmt.relative(c.createdAt)}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button variant="secondary" size="sm" onClick={() => setActiveId(null)} disabled={!active}>
              <MessageSquarePlus />
              {t("aiAnalyst.newChat")}
            </Button>
          </>
        }
      />

      {forbidden ? (
        <Card className="mt-4">
          <EmptyState icon={<Lock />} title={t("analytics.noAccess")} hint={t("analytics.noAccessHint")} />
        </Card>
      ) : (
        <div className="mt-4 grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]">
          {/* History */}
          <Card className="hidden min-h-0 flex-col lg:flex">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3 text-[13px] font-semibold text-muted-foreground">
              <History className="size-4" />
              {t("aiAnalyst.history")}
            </div>
            <div className="scrollbar-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
              {!convs.length && <p className="px-2 py-6 text-center text-[12.5px] text-subtle-foreground">{t("aiAnalyst.noHistory")}</p>}
              {convs.map((c) => (
                <div key={c.id} className={cn("group flex items-center gap-1 rounded-md hover:bg-accent", c.id === activeId && "bg-accent")}>
                  <button onClick={() => setActiveId(c.id)} className="min-w-0 flex-1 px-2.5 py-2 text-start">
                    <div className="truncate text-[13px] font-medium">{c.title}</div>
                    <div className="text-[11.5px] text-subtle-foreground">{fmt.relative(c.createdAt)}</div>
                  </button>
                  <Tooltip content={t("aiAnalyst.deleteChat")}>
                    <button
                      onClick={() => {
                        update((list) => list.filter((x) => x.id !== c.id));
                        if (activeId === c.id) setActiveId(null);
                      }}
                      className="me-1 grid size-7 shrink-0 place-items-center rounded text-subtle-foreground opacity-0 group-hover:opacity-100 hover:text-danger focus-visible:opacity-100"
                      aria-label={t("aiAnalyst.deleteChat")}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </Tooltip>
                </div>
              ))}
            </div>
          </Card>

          {/* Chat */}
          <Card className="flex min-h-0 flex-col">
            <div ref={scroller} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
              {q.isError && !q.data && !forbidden ? (
                <ErrorState onRetry={() => q.refetch()} />
              ) : !active ? (
                <Welcome onPick={(i) => ask(t(`aiAnalyst.questions.${i}`), i)} disabled={!q.data} />
              ) : (
                <div className="mx-auto max-w-3xl space-y-5">
                  {active.messages.map((m) =>
                    m.role === "user" ? (
                      <div key={m.id} className="flex justify-end">
                        <div className="max-w-[85%] rounded-2xl rounded-ee-md bg-primary px-4 py-2.5 text-[13.5px] text-primary-foreground">{m.text}</div>
                      </div>
                    ) : (
                      <AnswerCard key={m.id} answer={m.answer![locale]} at={m.at} />
                    ),
                  )}
                  {thinking && (
                    <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
                      <span className="grid size-7 place-items-center rounded-full bg-ai-soft text-ai">
                        <Sparkles className="size-3.5 animate-pulse" />
                      </span>
                      {t("aiAnalyst.thinking")}
                    </div>
                  )}
                  {!thinking && nextQuestions.length > 0 && (
                    <div className="space-y-2 pt-1">
                      <div className="text-[12px] font-semibold text-subtle-foreground">{t("aiAnalyst.followUps")}</div>
                      <div className="flex flex-wrap gap-2">
                        {nextQuestions.map((i) => (
                          <button key={i} onClick={() => ask(t(`aiAnalyst.questions.${i}`), i)} className="rounded-full border border-border bg-card px-3 py-1.5 text-[12.5px] text-foreground transition-colors hover:border-ai/50 hover:bg-ai-soft">
                            {t(`aiAnalyst.questions.${i}`)}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            <form
              className="border-t border-border p-3"
              onSubmit={(e) => {
                e.preventDefault();
                ask(input);
              }}
            >
              <div className="mx-auto flex max-w-3xl items-end gap-2">
                <Textarea
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      ask(input);
                    }
                  }}
                  rows={1}
                  placeholder={t("aiAnalyst.placeholder")}
                  className="max-h-32 min-h-10 resize-none"
                  disabled={!q.data}
                />
                <Button type="submit" variant="ai" size="icon" disabled={!input.trim() || thinking || !q.data} aria-label={t("aiAnalyst.send")}>
                  <ArrowUp />
                </Button>
              </div>
              <p className="mx-auto mt-1.5 max-w-3xl text-[11px] text-subtle-foreground">{t("aiAnalyst.method")}</p>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}

function Welcome({ onPick, disabled }: { onPick: (i: (typeof SUGGESTED)[number]) => void; disabled: boolean }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center py-6 text-center">
      <span className="grid size-12 place-items-center rounded-2xl bg-ai-soft text-ai">
        <Sparkles className="size-6" />
      </span>
      <h2 className="mt-4 text-[19px] font-bold tracking-[-0.01em]">{t("aiAnalyst.welcome")}</h2>
      <p className="mt-2 max-w-lg text-[13px] text-muted-foreground">{t("aiAnalyst.welcomeHint")}</p>
      <div className="mt-6 w-full text-start">
        <div className="mb-2 text-[12px] font-semibold text-subtle-foreground">{t("aiAnalyst.suggested")}</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {SUGGESTED.map((i) => (
            <button key={i} disabled={disabled} onClick={() => onPick(i)} className="rounded-lg border border-border bg-card px-3.5 py-2.5 text-start text-[13px] transition-colors hover:border-ai/50 hover:bg-ai-soft disabled:opacity-50">
              {t(`aiAnalyst.questions.${i}`)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Answer ---------------- */
function Block({ icon, title, hint, tone, children }: { icon: React.ReactNode; title: string; hint?: string; tone: "data" | "insight" | "rec"; children: React.ReactNode }) {
  const cls = tone === "data" ? "text-info bg-info-soft" : tone === "insight" ? "text-ai bg-ai-soft" : "text-success bg-success-soft";
  return (
    <section className="space-y-2.5">
      <div className="flex items-center gap-2">
        <span className={cn("grid size-6 place-items-center rounded-md [&_svg]:size-3.5", cls)}>{icon}</span>
        <h4 className="text-[13px] font-bold">{title}</h4>
        {hint && <span className="text-[11.5px] text-subtle-foreground">· {hint}</span>}
      </div>
      {children}
    </section>
  );
}

function AnswerCard({ answer: a, at }: { answer: Answer; at: number }) {
  const { t, fmt } = useI18n();
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    const lines = [
      a.headline,
      "",
      `${t("aiAnalyst.data")}:`,
      ...a.facts.map((f) => `- ${f.label}: ${f.value}${f.basis ? ` (${f.basis})` : ""}`),
      "",
      `${t("aiAnalyst.insights")}:`,
      ...a.insights.map((x) => `- ${x}`),
      "",
      `${t("aiAnalyst.recommendations")}:`,
      ...a.recommendations.map((x) => `- ${x}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  };
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-ai-soft text-ai">
        <Sparkles className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1 space-y-4 rounded-2xl rounded-ss-md border border-border bg-card px-4 py-4 shadow-card sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <p className="text-[14.5px] leading-relaxed font-semibold">{a.headline}</p>
          <Tooltip content={copied ? t("aiAnalyst.copied") : t("aiAnalyst.copy")}>
            <Button variant="ghost" size="icon-sm" onClick={copy} aria-label={t("aiAnalyst.copy")}>
              {copied ? <Check /> : <Copy />}
            </Button>
          </Tooltip>
        </div>

        {a.facts.length > 0 && (
          <Block icon={<Database />} title={t("aiAnalyst.data")} hint={t("aiAnalyst.dataHint")} tone="data">
            <div className="grid gap-2 sm:grid-cols-2">
              {a.facts.map((f) => (
                <div key={f.label} className="rounded-lg bg-muted/60 px-3 py-2">
                  <div className="text-[11.5px] text-muted-foreground">{f.label}</div>
                  <div className="text-[14px] font-semibold tabular">{f.value}</div>
                  {f.basis && <div className="text-[11px] text-subtle-foreground tabular">{f.basis}</div>}
                </div>
              ))}
            </div>
            {a.chart && <AnswerChartView chart={a.chart} />}
            {a.list && a.list.length > 0 && (
              <ul className="divide-y divide-border rounded-lg border border-border">
                {a.list.map((x) => (
                  <li key={x.href + x.label}>
                    <Link href={x.href} className="flex items-center gap-3 px-3 py-2 hover:bg-accent/60">
                      <span className={cn("size-1.5 shrink-0 rounded-full", x.tone === "danger" ? "bg-danger" : x.tone === "warning" ? "bg-warning" : "bg-border-strong")} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{x.label}</span>
                        <span className="block truncate text-[11.5px] text-muted-foreground">{x.sub}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Block>
        )}

        {a.insights.length > 0 && (
          <Block icon={<Lightbulb />} title={t("aiAnalyst.insights")} hint={t("aiAnalyst.insightsHint")} tone="insight">
            <ul className="space-y-1.5 text-[13px] leading-relaxed">
              {a.insights.map((x) => (
                <li key={x} className="flex gap-2">
                  <span className="mt-2 size-1 shrink-0 rounded-full bg-ai" />
                  {x}
                </li>
              ))}
            </ul>
          </Block>
        )}

        {a.recommendations.length > 0 && (
          <Block icon={<ListChecks />} title={t("aiAnalyst.recommendations")} hint={t("aiAnalyst.recommendationsHint")} tone="rec">
            <ol className="space-y-1.5 text-[13px] leading-relaxed">
              {a.recommendations.map((x, i) => (
                <li key={x} className="flex gap-2">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-success-soft text-[11px] font-semibold text-success tabular">{fmt.number(i + 1)}</span>
                  {x}
                </li>
              ))}
            </ol>
          </Block>
        )}

        {(a.references.length > 0 || a.caveats.length > 0) && (
          <div className="space-y-2 border-t border-border pt-3 text-[12px]">
            {a.references.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="inline-flex items-center gap-1 font-semibold text-muted-foreground">
                  <BarChart3 className="size-3.5" />
                  {t("aiAnalyst.sources")}:
                </span>
                {a.references.map((r) => (
                  <Link key={r.href} href={r.href} className="rounded-md border border-border px-2 py-0.5 hover:border-border-strong hover:bg-accent" title={r.detail}>
                    {r.label}
                    <span className="ms-1.5 text-subtle-foreground">{r.detail}</span>
                  </Link>
                ))}
              </div>
            )}
            {a.caveats.map((c) => (
              <p key={c} className="flex gap-1.5 text-subtle-foreground">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                {c}
              </p>
            ))}
            <p className="text-[11px] text-subtle-foreground">{t("aiAnalyst.asOf", { time: fmt.dateTime(at) })}</p>
          </div>
        )}
      </div>
    </div>
  );
}

function AnswerChartView({ chart }: { chart: AnswerChart }) {
  const { t, fmt, dir } = useI18n();
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="mb-2 text-[12.5px] font-semibold text-muted-foreground">{chart.title}</div>
      {chart.kind === "bar" ? (
        <BarList
          rows={chart.rows.map((r) => ({
            key: r.label,
            label: r.label,
            value: r.a ?? 0,
            part: r.b ?? undefined,
            display: formatValue(fmt, t, chart.format, r.a, true),
            sub: r.b != null ? fmt.number(r.b) : undefined,
            tip: r.b != null ? `${chart.a}: ${fmt.number(r.a ?? 0)} · ${chart.b}: ${fmt.number(r.b)}` : undefined,
          }))}
        />
      ) : (
        <ChartFrame height={180}>
          {(w) => (
            <LineChart width={w} height={180} data={chart.rows} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} reversed={dir === "rtl"} tickMargin={8} interval="preserveStartEnd" />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={36} orientation={dir === "rtl" ? "right" : "left"} tickFormatter={(v: number) => (chart.format === "percent" ? `${v}%` : fmt.compact(v))} />
              <RTooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload as AnswerChart["rows"][number];
                  return <ChartTooltipCard title={p.label} rows={[{ color: SERIES[1], label: chart.a, value: formatValue(fmt, t, chart.format, p.a) }]} />;
                }}
              />
              <Line dataKey="a" type="monotone" stroke={SERIES[1]} strokeWidth={2} dot={{ r: 3, strokeWidth: 0, fill: SERIES[1] }} activeDot={{ r: 5, strokeWidth: 2, stroke: "var(--card)" }} connectNulls isAnimationActive={false} />
            </LineChart>
          )}
        </ChartFrame>
      )}
    </div>
  );
}

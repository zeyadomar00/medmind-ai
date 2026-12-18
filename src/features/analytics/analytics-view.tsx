"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { CalendarRange, ChevronDown, Lock, MapPin, RotateCcw } from "lucide-react";
import type { LeadSource } from "@/types";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api/http";
import { useI18n } from "@/i18n";
import { useBranchName } from "@/hooks/queries";
import { useUi } from "@/stores/ui";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/display";
import { Input, Popover, PopoverContent, PopoverTrigger, Skeleton, Tabs, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/overlays";
import { SingleFilter, triggerCls } from "@/components/shared/filters";
import { SourceIcon } from "@/components/shared/domain";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { toLocalDate } from "@/components/forms/fields";
import { cn } from "@/lib/utils";
import { DAY, SOURCES, computeAnalytics, type AnalyticsFilters, type CompareMode, type RangePreset } from "./compute";
import { Note } from "./kit";
import {
  AppointmentsSection,
  ExperienceSection,
  FollowupsSection,
  InboxSection,
  LeadsSection,
  MarketingSection,
  OverviewSection,
  PatientsSection,
  TeamSection,
  type Names,
  type SectionProps,
} from "./sections";

const SECTIONS = ["overview", "leads", "patients", "appointments", "experience", "marketing", "team", "inbox", "followups"] as const;
type Section = (typeof SECTIONS)[number];
const PRESETS: RangePreset[] = ["7d", "30d", "90d", "6m", "12m", "ytd", "custom"];
const COMPARES: CompareMode[] = ["previous", "last_year", "none"];
/** Sections where doctor/service filters have no meaning */
const NO_DOC_SVC: Section[] = ["inbox", "followups"];

/* ---------------- URL-backed state (shareable links) ---------------- */
function useAnalyticsState() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const get = (k: string) => params.get(k) ?? "";
  const section = (SECTIONS as readonly string[]).includes(get("section")) ? (get("section") as Section) : "overview";
  const filters: AnalyticsFilters = {
    preset: PRESETS.includes(get("range") as RangePreset) ? (get("range") as RangePreset) : "30d",
    from: get("from") || undefined,
    to: get("to") || undefined,
    compare: COMPARES.includes(get("compare") as CompareMode) ? (get("compare") as CompareMode) : "previous",
    doctorId: get("doctor") || "all",
    source: (SOURCES as string[]).includes(get("source")) ? (get("source") as LeadSource) : "all",
    serviceId: get("service") || "all",
  };
  const set = React.useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v == null || v === "" || v === "all") next.delete(k);
        else next.set(k, v);
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );
  return { section, filters, set };
}

export function AnalyticsView() {
  const { t, l, fmt } = useI18n();
  const branchId = useUi((s) => s.branchId);
  const branch = useBranchName();
  const { section, filters, set } = useAnalyticsState();

  const q = useQuery({ queryKey: ["analytics", branchId], queryFn: () => api.getAnalyticsDataset(branchId), placeholderData: keepPreviousData, retry: (n, e) => !(e instanceof ApiError && e.status === 403) && n < 2 });
  const ds = q.data;

  // Recalculate when the data, the filters or the day change — all client-side
  const result = React.useMemo(() => (ds ? computeAnalytics(ds, filters) : null), [ds, filters.preset, filters.from, filters.to, filters.compare, filters.doctorId, filters.source, filters.serviceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const names: Names | null = React.useMemo(
    () => (ds ? { staff: new Map(ds.staff.map((s) => [s.id, s])), service: new Map(ds.services.map((s) => [s.id, s])), branch: new Map(ds.branches.map((b) => [b.id, b])) } : null),
    [ds],
  );

  const forbidden = q.error instanceof ApiError && q.error.status === 403;
  const range = result ? `${fmt.date(result.window.start)} – ${fmt.date(result.window.end - 1)}` : "";
  const cmpRange = result?.compareWindow ? `${fmt.date(result.compareWindow.start)} – ${fmt.date(result.compareWindow.end - 1)}` : null;
  const cmpLabel = cmpRange ? t("analytics.vs", { range: cmpRange }) : null;
  const filtered = filters.doctorId !== "all" || filters.source !== "all" || filters.serviceId !== "all";

  const doctors = ds?.staff.filter((s) => s.role === "doctor" && (ds.branchId === "all" || s.branchId === ds.branchId)) ?? [];

  const props: SectionProps | null = result && names ? { r: result, names, cmp: cmpLabel } : null;

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("analytics.title")}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            {t("analytics.subtitle")}
            <span className="inline-flex items-center gap-1 text-subtle-foreground">
              <MapPin className="size-3.5" />
              {branch ? l(branch) : t("nav.allBranches")}
            </span>
          </span>
        }
      />

      {forbidden ? (
        <Card>
          <EmptyState icon={<Lock />} title={t("analytics.noAccess")} hint={t("analytics.noAccessHint")} />
        </Card>
      ) : (
        <>
          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <Tabs value={filters.preset} onValueChange={(v) => (v === "custom" ? null : set({ range: v === "30d" ? null : v, from: null, to: null }))}>
              <TabsList>
                {PRESETS.filter((p) => p !== "custom").map((p) => (
                  <TabsTrigger key={p} value={p} title={t(`analytics.presetLong.${p}`)}>
                    {t(`analytics.presets.${p}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <CustomRange active={filters.preset === "custom"} from={filters.from} to={filters.to} window={result?.window} onApply={(from, to) => set({ range: "custom", from, to })} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className={triggerCls} data-active={filters.compare !== "previous"}>
                  {t("analytics.compare.label")}
                  <span className="h-3.5 w-px bg-current opacity-30" />
                  <span className="font-medium">{t(`analytics.compare.${filters.compare}`)}</span>
                  <ChevronDown className="size-3.5 opacity-60" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup value={filters.compare} onValueChange={(v) => set({ compare: v === "previous" ? null : v })}>
                  {COMPARES.map((c) => (
                    <DropdownMenuRadioItem key={c} value={c}>
                      {t(`analytics.compare.${c}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <span className="mx-1 hidden h-5 w-px bg-border sm:block" />
            <SingleFilter
              label={t("analytics.filters.source")}
              anyLabel={t("analytics.filters.any")}
              value={filters.source === "all" ? "" : filters.source}
              onChange={(v) => set({ source: v })}
              options={SOURCES.map((s) => ({
                value: s,
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <SourceIcon source={s} size={14} />
                    {t(`sources.${s}`)}
                  </span>
                ),
              }))}
            />
            <SingleFilter label={t("analytics.filters.doctor")} anyLabel={t("analytics.filters.any")} value={filters.doctorId === "all" ? "" : filters.doctorId} onChange={(v) => set({ doctor: v })} options={doctors.map((d) => ({ value: d.id, label: l(d.name) }))} />
            <SingleFilter
              label={t("analytics.filters.service")}
              anyLabel={t("analytics.filters.any")}
              value={filters.serviceId === "all" ? "" : filters.serviceId}
              onChange={(v) => set({ service: v })}
              options={(ds?.services ?? []).map((s) => ({ value: s.id, label: l(s.name) }))}
            />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={() => set({ source: null, doctor: null, service: null })}>
                <RotateCcw />
                {t("analytics.filters.reset")}
              </Button>
            )}
            {result && (
              <span className="ms-auto text-[12px] text-subtle-foreground tabular">
                {range}
                {cmpRange && <span className="hidden md:inline"> · {cmpLabel}</span>}
              </span>
            )}
          </div>

          {/* Sections */}
          <div className="scrollbar-thin -mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0">
            <div role="tablist" className="flex min-w-max gap-1 border-b border-border">
              {SECTIONS.map((s) => (
                <button
                  key={s}
                  role="tab"
                  aria-selected={section === s}
                  onClick={() => set({ section: s === "overview" ? null : s })}
                  className={cn(
                    "-mb-px border-b-2 px-3 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors",
                    section === s ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(`analytics.sections.${s}`)}
                </button>
              ))}
            </div>
          </div>

          {q.isError && !ds ? (
            <Card>
              <ErrorState onRetry={() => q.refetch()} />
            </Card>
          ) : !props ? (
            <AnalyticsSkeleton />
          ) : (
            <div className={cn("space-y-4 transition-opacity", q.isFetching && "opacity-70")}>
              {NO_DOC_SVC.includes(section) && (filters.doctorId !== "all" || filters.serviceId !== "all") && <Note tone="warning">{t("analytics.notApplied")}</Note>}
              <CoverageNote section={section} props={props} />
              {section === "overview" && <OverviewSection {...props} />}
              {section === "leads" && <LeadsSection {...props} />}
              {section === "patients" && <PatientsSection {...props} />}
              {section === "appointments" && <AppointmentsSection {...props} />}
              {section === "experience" && <ExperienceSection {...props} />}
              {section === "marketing" && <MarketingSection {...props} />}
              {section === "team" && <TeamSection {...props} />}
              {section === "inbox" && <InboxSection {...props} />}
              {section === "followups" && <FollowupsSection {...props} />}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Says plainly when the comparison window starts before the records do */
function CoverageNote({ section, props }: { section: Section; props: SectionProps }) {
  const { t, fmt } = useI18n();
  const { r } = props;
  if (!r.compareWindow) return null;
  const key = ({ leads: "leads", marketing: "leads", inbox: "messages", followups: "tasks" } as const)[section as "leads"] ?? "appointments";
  const start = r.coverage[key];
  if (start == null || r.compareWindow.start >= start - 0.05 * (r.compareWindow.end - r.compareWindow.start)) return null;
  return <Note>{t("analytics.noCompare", { date: fmt.date(start) })}</Note>;
}

/* ---------------- Custom range ---------------- */
function CustomRange({ active, from, to, window: w, onApply }: { active: boolean; from?: string; to?: string; window?: { start: number; end: number }; onApply: (from: string, to: string) => void }) {
  const { t, fmt } = useI18n();
  const [open, setOpen] = React.useState(false);
  const [a, setA] = React.useState(from ?? "");
  const [b, setB] = React.useState(to ?? "");
  React.useEffect(() => {
    if (open) {
      setA(from ?? (w ? toLocalDate(new Date(w.start)) : ""));
      setB(to ?? (w ? toLocalDate(new Date(w.end - DAY)) : ""));
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = toLocalDate(new Date());
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className={triggerCls} data-active={active}>
          <CalendarRange className="size-3.5" />
          {active && from && to ? (
            <span className="font-medium tabular">
              {fmt.dateShort(new Date(from))} – {fmt.dateShort(new Date(to))}
            </span>
          ) : (
            t("analytics.presets.custom")
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 space-y-3 p-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1 text-[12px] text-muted-foreground">
            {t("analytics.from")}
            <Input type="date" value={a} max={b || today} onChange={(e) => setA(e.target.value)} />
          </label>
          <label className="space-y-1 text-[12px] text-muted-foreground">
            {t("analytics.to")}
            <Input type="date" value={b} min={a} max={today} onChange={(e) => setB(e.target.value)} />
          </label>
        </div>
        <Button
          className="w-full"
          size="sm"
          disabled={!a || !b || a > b}
          onClick={() => {
            onApply(a, b);
            setOpen(false);
          }}
        >
          {t("analytics.apply")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Card key={i} className="space-y-3 p-4">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-6 w-20" />
            <Skeleton className="h-3 w-28" />
          </Card>
        ))}
      </div>
      <Card className="space-y-3 p-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-[240px] w-full" />
      </Card>
    </div>
  );
}

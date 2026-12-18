"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import type { AppointmentStatus, Staff } from "@/types";
import type { AppointmentItem } from "@/types/api";
import { closeHourFor, gridRange, isOpenDay, openHourFor } from "@/lib/clinic-settings";
import { useClinicSchedule } from "@/hooks/use-clinic-settings";
import { intlLocale, useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs, useUi } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/display";
import { Avatar, Skeleton, Tabs, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { MultiFilter, SearchInput, useDebouncedValue } from "@/components/shared/filters";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { AppointmentStatusBadge, apptStatusColor } from "@/components/shared/domain";
import { Pagination, Table, Td, Th } from "@/components/tables/table";
import { useAppointments } from "./api";
import { AppointmentDetailsDialog } from "./details-dialog";

type View = "day" | "week" | "month" | "list";
const VIEWS: View[] = ["day", "week", "month", "list"];
const STATUSES: AppointmentStatus[] = ["requested", "pending", "confirmed", "arrived", "in_progress", "completed", "cancelled", "no_show"];
const HOUR_PX = 64;
/** Calendar rows: earliest opening → latest closing across the week (Settings → Working hours) */
const hoursGrid = () => {
  const g = gridRange();
  return Array.from({ length: Math.max(1, g.close - g.open) }, (_, i) => g.open + i);
};
const LIST_PAGE = 25;

/* ---------- local date helpers (Saturday-first weeks, as in Egypt) ---------- */
const sod = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const startOfWeek = (d: Date) => addDays(sod(d), -((d.getDay() + 1) % 7));
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const minutesFromOpen = (d: Date) => (d.getHours() - gridRange().open) * 60 + d.getMinutes();

function rangeFor(view: View, cursor: Date): [Date, Date] {
  if (view === "day") return [sod(cursor), addDays(sod(cursor), 1)];
  if (view === "week") return [startOfWeek(cursor), addDays(startOfWeek(cursor), 7)];
  if (view === "month") {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const gridStart = startOfWeek(first);
    return [gridStart, addDays(gridStart, 42)];
  }
  return [sod(cursor), addDays(sod(cursor), 30)];
}

function shift(view: View, cursor: Date, dir: 1 | -1) {
  if (view === "day") return addDays(cursor, dir);
  if (view === "week") return addDays(cursor, 7 * dir);
  if (view === "month") return new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1);
  return addDays(cursor, 30 * dir);
}

/** Greedy lane layout so overlapping appointments sit side by side */
function layoutLanes(items: AppointmentItem[]) {
  const sorted = [...items].sort((a, b) => a.startAt.localeCompare(b.startAt));
  const out = new Map<string, { lane: number; lanes: number }>();
  let group: AppointmentItem[] = [];
  let groupEnd = 0;
  const laneEnds: number[] = [];
  const flush = () => {
    const lanes = Math.max(1, laneEnds.length);
    group.forEach((a) => (out.get(a.id)!.lanes = lanes));
    group = [];
    laneEnds.length = 0;
  };
  for (const a of sorted) {
    const s = new Date(a.startAt).getTime();
    const e = s + a.durationMin * 60_000;
    if (group.length && s >= groupEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= s);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = e;
    out.set(a.id, { lane, lanes: 1 });
    group.push(a);
    groupEnd = Math.max(groupEnd, e);
  }
  flush();
  return out;
}

export function AppointmentsView() {
  const { t, l, fmt, locale } = useI18n();
  useClinicSchedule(); // re-render the grid when working hours change
  const show = useDialogs((s) => s.show);
  const branchId = useUi((s) => s.branchId);
  const { data: ref } = useReference();

  const [view, setView] = React.useState<View>(() => {
    try {
      const v = localStorage.getItem("medmind.appointments.view") as View | null;
      return v && VIEWS.includes(v) ? v : "week";
    } catch {
      return "week";
    }
  });
  React.useEffect(() => {
    try {
      localStorage.setItem("medmind.appointments.view", view);
    } catch {
      /* storage blocked */
    }
  }, [view]);
  const [cursor, setCursor] = React.useState(() => sod(new Date()));
  const [doctorIds, setDoctorIds] = React.useState<string[]>([]);
  const [serviceIds, setServiceIds] = React.useState<string[]>([]);
  const [statuses, setStatuses] = React.useState<AppointmentStatus[]>([]);
  const [search, setSearch] = React.useState("");
  const debounced = useDebouncedValue(search);
  const [selected, setSelected] = React.useState<AppointmentItem | null>(null);

  const [from, to] = rangeFor(view, cursor);
  const { data, isLoading, isError, refetch, isFetching } = useAppointments({
    from: from.toISOString(),
    to: to.toISOString(),
    doctorIds,
    serviceIds,
    statuses,
    search: debounced || undefined,
  });
  const items = data ?? [];

  // Keep the open details in sync with fresh data
  React.useEffect(() => {
    if (selected) setSelected(items.find((a) => a.id === selected.id) ?? selected);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const doctors = (ref?.staff ?? []).filter((s) => s.role === "doctor" && (branchId === "all" || s.branchId === branchId));
  const visibleDoctors = doctorIds.length ? doctors.filter((d) => doctorIds.includes(d.id)) : doctors;
  const hasFilters = !!(doctorIds.length || serviceIds.length || statuses.length || debounced);

  const confirmed = items.filter((a) => ["confirmed", "arrived", "in_progress"].includes(a.status)).length;
  const pending = items.filter((a) => a.status === "pending" || a.status === "requested").length;

  const title =
    view === "day"
      ? `${fmt.weekday(cursor)} · ${fmt.date(cursor)}`
      : view === "week"
        ? `${fmt.dateShort(from)} – ${fmt.date(addDays(to, -1))}`
        : view === "month"
          ? new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric" }).format(cursor)
          : t("appointments.nextDays", { date: fmt.date(cursor) });

  const book = (startAt?: Date, doctorId?: string) => show("appointment", { startAt: startAt?.toISOString(), doctorId });

  return (
    <div className="mx-auto max-w-[1680px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("appointments.title")}
        description={t("appointments.subtitle", { n: fmt.number(items.length), confirmed: fmt.number(confirmed), pending: fmt.number(pending) })}
        actions={
          <Button variant="primary" onClick={() => book()}>
            <Plus /> {t("topbar.newAppointment")}
          </Button>
        }
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList>
            {VIEWS.map((v) => (
              <TabsTrigger key={v} value={v}>
                {t(`appointments.views.${v}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" aria-label={t("appointments.prev")} onClick={() => setCursor(shift(view, cursor, -1))}>
            <ChevronLeft className="rtl:-scale-x-100" />
          </Button>
          <Button size="sm" variant="subtle" onClick={() => setCursor(sod(new Date()))}>
            {t("appointments.today")}
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={t("appointments.next")} onClick={() => setCursor(shift(view, cursor, 1))}>
            <ChevronRight className="rtl:-scale-x-100" />
          </Button>
        </div>
        <h2 className="min-w-0 truncate text-[15px] font-bold tabular">{title}</h2>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          <SearchInput value={search} onChange={setSearch} placeholder={t("appointments.search")} className="w-full sm:w-56" />
          <MultiFilter
            label={t("appointments.filters.doctor")}
            clearLabel={t("leads.filters.clear")}
            value={doctorIds}
            onChange={setDoctorIds}
            options={doctors.map((d) => ({ value: d.id, label: <span className="inline-flex items-center gap-2"><Avatar name={d.name} hue={d.avatarHue} size={16} />{l(d.name)}</span> }))}
          />
          <MultiFilter label={t("appointments.filters.service")} clearLabel={t("leads.filters.clear")} value={serviceIds} onChange={setServiceIds} options={(ref?.services ?? []).map((s) => ({ value: s.id, label: l(s.name) }))} />
          <MultiFilter
            label={t("appointments.filters.status")}
            clearLabel={t("leads.filters.clear")}
            value={statuses}
            onChange={setStatuses}
            options={STATUSES.map((s) => ({ value: s, label: <span className="inline-flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: apptStatusColor[s] }} />{t(`apptStatus.${s}`)}</span> }))}
          />
          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDoctorIds([]);
                setServiceIds([]);
                setStatuses([]);
                setSearch("");
              }}
            >
              {t("leads.filters.clear")}
            </Button>
          )}
        </div>
      </div>

      <Card className={cn("overflow-hidden transition-opacity", isFetching && !isLoading && "opacity-80")}>
        {isError ? (
          <ErrorState onRetry={() => refetch()} />
        ) : isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : view === "day" ? (
          <DayView day={cursor} doctors={visibleDoctors} items={items} onOpen={setSelected} onBook={book} />
        ) : view === "week" ? (
          <WeekView start={from} items={items} onOpen={setSelected} onBook={book} />
        ) : view === "month" ? (
          <MonthView cursor={cursor} start={from} items={items} onOpen={setSelected} onDay={(d) => (setCursor(d), setView("day"))} />
        ) : (
          <ListView items={items} onOpen={setSelected} />
        )}
      </Card>

      <Legend />
      <AppointmentDetailsDialog appointment={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

function Legend() {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-muted-foreground">
      {STATUSES.map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: apptStatusColor[s] }} />
          {t(`apptStatus.${s}`)}
        </span>
      ))}
    </div>
  );
}

/* ---------------- shared time grid pieces ---------------- */
function HourGutter() {
  const { fmt } = useI18n();
  return (
    <div className="relative w-14 shrink-0 border-e border-border">
      {hoursGrid().map((h) => (
        <div key={h} className="relative border-b border-border/60 pe-2 text-end text-[10.5px] text-subtle-foreground tabular" style={{ height: HOUR_PX }}>
          <span className="relative -top-2 bg-card px-0.5">{fmt.time(new Date(2000, 0, 1, h))}</span>
        </div>
      ))}
    </div>
  );
}

function NowLine({ day }: { day: Date }) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  if (!sameDay(now, day)) return null;
  const m = minutesFromOpen(now);
  if (m < 0 || m > hoursGrid().length * 60) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 z-20 flex items-center" style={{ top: (m / 60) * HOUR_PX }}>
      <span className="-ms-1 size-2 rounded-full bg-primary" />
      <span className="h-px flex-1 bg-primary" />
    </div>
  );
}

function Block({ a, onOpen, lane = 0, lanes = 1, showDoctor }: { a: AppointmentItem; onOpen: (a: AppointmentItem) => void; lane?: number; lanes?: number; showDoctor?: boolean }) {
  const { l, fmt } = useI18n();
  const start = new Date(a.startAt);
  const top = (minutesFromOpen(start) / 60) * HOUR_PX;
  const height = Math.max(22, (a.durationMin / 60) * HOUR_PX - 2);
  const color = apptStatusColor[a.status];
  const muted = a.status === "cancelled" || a.status === "no_show";
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onOpen(a);
      }}
      className={cn("absolute z-10 overflow-hidden rounded-md border-s-[3px] px-1.5 py-1 text-start text-[11px] leading-tight shadow-xs transition-shadow hover:z-30 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", muted && "opacity-60")}
      style={{
        top,
        height,
        insetInlineStart: `calc(${(lane / lanes) * 100}% + 2px)`,
        width: `calc(${100 / lanes}% - 4px)`,
        borderInlineStartColor: color,
        background: `color-mix(in srgb, ${color} 12%, var(--card))`,
      }}
      title={`${fmt.time(start)} · ${l(a.patientName)} · ${l(a.serviceName)}`}
    >
      <div className={cn("truncate font-semibold text-foreground", muted && "line-through")}>{l(a.patientName)}</div>
      {height > 34 && (
        <div className="truncate text-muted-foreground">
          <span className="tabular">{fmt.time(start)}</span> · {showDoctor ? l(a.doctorName) : l(a.serviceName)}
        </div>
      )}
    </button>
  );
}

/** Click empty grid → book at that (30-min snapped) time */
function slotFromClick(e: React.MouseEvent<HTMLDivElement>, day: Date) {
  const rect = e.currentTarget.getBoundingClientRect();
  const mins = Math.floor(((e.clientY - rect.top) / HOUR_PX) * 2) * 30;
  const d = new Date(day);
  d.setHours(gridRange().open, 0, 0, 0);
  d.setMinutes(mins);
  return d;
}

/** Ignore clicks in the closed part of the day (Friday mornings) */
function bookIfOpen(d: Date, book: (d: Date) => void) {
  if (isOpenDay(d) && d.getHours() >= openHourFor(d) && d.getHours() < closeHourFor(d)) book(d);
}

/** Hatched bands over the hours the clinic is closed that day */
const HATCH = "pointer-events-none absolute inset-x-0 z-0 bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,var(--muted)_6px,var(--muted)_12px)]";
function ClosedShade({ day }: { day: Date }) {
  const g = gridRange();
  if (!isOpenDay(day)) return <div className={cn(HATCH, "top-0")} style={{ height: (g.close - g.open) * HOUR_PX }} />;
  const before = openHourFor(day) - g.open;
  const after = g.close - closeHourFor(day);
  return (
    <>
      {before > 0 && <div className={cn(HATCH, "top-0")} style={{ height: before * HOUR_PX }} />}
      {after > 0 && <div className={cn(HATCH, "bottom-0")} style={{ height: after * HOUR_PX }} />}
    </>
  );
}

/* ---------------- day: one column per doctor ---------------- */
function DayView({ day, doctors, items, onOpen, onBook }: { day: Date; doctors: Staff[]; items: AppointmentItem[]; onOpen: (a: AppointmentItem) => void; onBook: (d: Date, doctorId?: string) => void }) {
  const { t, l, fmt } = useI18n();
  if (!doctors.length) return <EmptyState title={t("appointments.noDoctors")} />;
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <div className="min-w-max">
        <div className="sticky top-0 z-30 flex border-b border-border bg-card">
          <div className="w-14 shrink-0 border-e border-border" />
          {doctors.map((d) => {
            const count = items.filter((a) => a.doctorId === d.id && a.status !== "cancelled").length;
            return (
              <div key={d.id} className="flex w-52 shrink-0 items-center gap-2 border-e border-border px-3 py-2 last:border-e-0">
                <Avatar name={d.name} hue={d.avatarHue} size={24} />
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-semibold">{l(d.name)}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {d.specialty ? t(`specialty.${d.specialty}`) : ""} · {fmt.number(count)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex">
          <HourGutter />
          {doctors.map((d) => {
            const mine = items.filter((a) => a.doctorId === d.id);
            const lanes = layoutLanes(mine);
            return (
              <div
                key={d.id}
                className="relative w-52 shrink-0 cursor-copy border-e border-border last:border-e-0"
                style={{ height: hoursGrid().length * HOUR_PX }}
                onClick={(e) => bookIfOpen(slotFromClick(e, day), (s) => onBook(s, d.id))}
              >
                {hoursGrid().map((h) => (
                  <div key={h} className="border-b border-border/60" style={{ height: HOUR_PX }}>
                    <div className="h-1/2 border-b border-dashed border-border/40" />
                  </div>
                ))}
                {mine.map((a) => (
                  <Block key={a.id} a={a} onOpen={onOpen} {...lanes.get(a.id)} />
                ))}
                <ClosedShade day={day} />
                <NowLine day={day} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ---------------- week: one column per day ---------------- */
function WeekView({ start, items, onOpen, onBook }: { start: Date; items: AppointmentItem[]; onOpen: (a: AppointmentItem) => void; onBook: (d: Date) => void }) {
  const { t, fmt } = useI18n();
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const today = new Date();
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <div className="min-w-[900px]">
        <div className="sticky top-0 z-30 flex border-b border-border bg-card">
          <div className="w-14 shrink-0 border-e border-border" />
          {days.map((d) => {
            const isToday = sameDay(d, today);
            const evening = !isOpenDay(d) || openHourFor(d) !== gridRange().open || closeHourFor(d) !== gridRange().close;
            const n = items.filter((a) => sameDay(new Date(a.startAt), d) && a.status !== "cancelled").length;
            return (
              <div key={d.toISOString()} className="flex flex-1 items-center gap-2 border-e border-border px-2 py-2 last:border-e-0">
                <span className={cn("grid size-7 place-items-center rounded-full text-[13px] font-bold tabular", isToday ? "bg-primary text-primary-foreground" : "text-foreground")}>{d.getDate()}</span>
                <div className="min-w-0 leading-tight">
                  <div className="truncate text-[12px] font-semibold">{fmt.weekday(d)}</div>
                  <div className="text-[11px] text-muted-foreground">{fmt.number(n)}{evening && ` · ${isOpenDay(d) ? t("appointments.closed", { from: fmt.time(new Date(2000, 0, 1, openHourFor(d))), to: fmt.time(new Date(2000, 0, 1, closeHourFor(d) % 24)) }) : t("appointments.closedDay")}`}</div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex">
          <HourGutter />
          {days.map((d) => {
            const mine = items.filter((a) => sameDay(new Date(a.startAt), d));
            const lanes = layoutLanes(mine);
            return (
              <div
                key={d.toISOString()}
                className="relative flex-1 cursor-copy border-e border-border last:border-e-0"
                style={{ height: hoursGrid().length * HOUR_PX }}
                onClick={(e) => bookIfOpen(slotFromClick(e, d), onBook)}
              >
                {hoursGrid().map((h) => (
                  <div key={h} className="border-b border-border/60" style={{ height: HOUR_PX }}>
                    <div className="h-1/2 border-b border-dashed border-border/40" />
                  </div>
                ))}
                {mine.map((a) => (
                  <Block key={a.id} a={a} onOpen={onOpen} showDoctor {...lanes.get(a.id)} />
                ))}
                <ClosedShade day={d} />
                <NowLine day={d} />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ---------------- month ---------------- */
function MonthView({ cursor, start, items, onOpen, onDay }: { cursor: Date; start: Date; items: AppointmentItem[]; onOpen: (a: AppointmentItem) => void; onDay: (d: Date) => void }) {
  const { t, l, fmt } = useI18n();
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const today = new Date();
  const byDay = new Map<string, AppointmentItem[]>();
  for (const a of items) {
    const k = sod(new Date(a.startAt)).toDateString();
    byDay.set(k, [...(byDay.get(k) ?? []), a]);
  }
  return (
    <div className="scrollbar-thin overflow-x-auto">
      <div className="grid min-w-[760px] grid-cols-7">
        {days.slice(0, 7).map((d) => (
          <div key={d.toISOString()} className="border-e border-b border-border px-2 py-1.5 text-[11.5px] font-semibold text-muted-foreground last:border-e-0">
            {fmt.weekday(d)}
          </div>
        ))}
        {days.map((d, i) => {
          const list = (byDay.get(d.toDateString()) ?? []).filter((a) => a.status !== "cancelled");
          const inMonth = d.getMonth() === cursor.getMonth();
          return (
            <div
              key={d.toISOString()}
              className={cn("min-h-28 border-e border-b border-border p-1.5", (i + 1) % 7 === 0 && "border-e-0", !inMonth && "bg-muted/40")}
            >
              <button onClick={() => onDay(d)} className={cn("mb-1 grid size-6 place-items-center rounded-full text-[12px] font-semibold tabular hover:bg-accent", sameDay(d, today) && "bg-primary text-primary-foreground hover:bg-primary", !inMonth && "text-subtle-foreground")}>
                {d.getDate()}
              </button>
              <div className="space-y-0.5">
                {list.slice(0, 3).map((a) => (
                  <button key={a.id} onClick={() => onOpen(a)} className="flex w-full items-center gap-1 truncate rounded px-1 py-0.5 text-start text-[11px] hover:bg-accent">
                    <span className="size-1.5 shrink-0 rounded-full" style={{ background: apptStatusColor[a.status] }} />
                    <span className="shrink-0 text-muted-foreground tabular">{fmt.time(a.startAt)}</span>
                    <span className="truncate">{l(a.patientName)}</span>
                  </button>
                ))}
                {list.length > 3 && (
                  <button onClick={() => onDay(d)} className="px-1 text-[11px] font-semibold text-primary hover:underline">
                    {t("appointments.more", { n: fmt.number(list.length - 3) })}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- list ---------------- */
function ListView({ items, onOpen }: { items: AppointmentItem[]; onOpen: (a: AppointmentItem) => void }) {
  const { t, l, fmt } = useI18n();
  const { branchById } = useReference();
  const [page, setPage] = React.useState(1);
  React.useEffect(() => setPage(1), [items.length]);
  if (!items.length) return <EmptyState title={t("appointments.empty")} hint={t("appointments.emptyHint")} />;
  const rows = items.slice((page - 1) * LIST_PAGE, page * LIST_PAGE);
  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>{t("appointments.columns.time")}</Th>
            <Th>{t("appointments.columns.patient")}</Th>
            <Th>{t("appointments.columns.service")}</Th>
            <Th>{t("appointments.columns.doctor")}</Th>
            <Th>{t("appointments.columns.branch")}</Th>
            <Th>{t("appointments.columns.status")}</Th>
            <Th className="text-end">{t("appointments.columns.rating")}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a, i) => {
            const d = new Date(a.startAt);
            const dayKey = d.toDateString();
            const header = i === 0 || new Date(rows[i - 1].startAt).toDateString() !== dayKey;
            return (
              <React.Fragment key={a.id}>
                {header && (
                  <tr>
                    <td colSpan={7} className="border-b border-border bg-muted/50 px-4 py-1.5 text-[12px] font-semibold text-muted-foreground">
                      {fmt.weekday(d)} · {fmt.date(d)}
                    </td>
                  </tr>
                )}
                <tr onClick={() => onOpen(a)} className="cursor-pointer transition-colors hover:bg-accent/50">
                  <Td className="tabular">
                    <span className="inline-flex items-center gap-2">
                      <span className="size-2 rounded-full" style={{ background: apptStatusColor[a.status] }} />
                      {fmt.time(d)}
                      <span className="text-[11.5px] text-subtle-foreground">{t("forms.appointment.duration", { n: a.durationMin })}</span>
                    </span>
                  </Td>
                  <Td>
                    <span className="inline-flex items-center gap-2">
                      <Avatar name={a.patientName} size={24} />
                      <span className="font-semibold">{l(a.patientName)}</span>
                    </span>
                  </Td>
                  <Td className="max-w-48 truncate">{l(a.serviceName)}</Td>
                  <Td>{l(a.doctorName)}</Td>
                  <Td className="text-muted-foreground">{l(branchById.get(a.branchId)?.name)}</Td>
                  <Td>
                    <AppointmentStatusBadge status={a.status} />
                  </Td>
                  <Td className="text-end font-medium tabular">{a.rating != null ? fmt.rating(a.rating) : <span className="font-normal text-subtle-foreground">—</span>}</Td>
                </tr>
              </React.Fragment>
            );
          })}
        </tbody>
      </Table>
      <Pagination page={page} pageSize={LIST_PAGE} total={items.length} onPage={setPage} />
    </>
  );
}

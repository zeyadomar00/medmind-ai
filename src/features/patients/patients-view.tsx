"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarClock, Download, Plus, Tag, Trash2, UserRound, Users } from "lucide-react";
import type { LeadSource, PatientStatus } from "@/types";
import type { PatientListItem, PatientQuery, SortSpec } from "@/types/api";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs, useUi } from "@/stores/ui";
import { cn, downloadCsv } from "@/lib/utils";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/display";
import { Avatar, Checkbox, Skeleton, Tooltip } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/overlays";
import { BulkBar, Pagination, SortTh, Table, Td, Th } from "@/components/tables/table";
import { MultiFilter, SearchInput, SingleFilter, useDebouncedValue } from "@/components/shared/filters";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { PatientStatusBadge, PersonChip, SourceIcon, SourceLabel } from "@/components/shared/domain";
import { useAssignableStaff } from "@/features/leads/lead-actions";
import { useBulkUpdatePatients, usePatients, usePatientTags } from "./api";
import { DeletePatientsDialog, PATIENT_STATUSES, PatientRowMenu } from "./patient-actions";

const SOURCES: LeadSource[] = ["whatsapp", "instagram", "facebook", "website", "google", "referral", "walk_in"];
const PAGE_SIZE = 20;
type SortField = NonNullable<PatientQuery["sort"]>["field"];

export function PatientsView() {
  const { t, l, fmt } = useI18n();
  const router = useRouter();
  const show = useDialogs((s) => s.show);
  const branchId = useUi((s) => s.branchId);
  const { staffById } = useReference();
  const staff = useAssignableStaff();
  const { data: allTags } = usePatientTags();

  const [search, setSearch] = React.useState("");
  const debounced = useDebouncedValue(search);
  const [statuses, setStatuses] = React.useState<PatientStatus[]>([]);
  const [sources, setSources] = React.useState<LeadSource[]>([]);
  const [tags, setTags] = React.useState<string[]>([]);
  const [assignee, setAssignee] = React.useState("");
  const [sort, setSort] = React.useState<SortSpec<SortField>>({ field: "lastVisitAt", dir: "desc" });
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [bulkDelete, setBulkDelete] = React.useState(false);

  const query: Omit<PatientQuery, "branchId"> = {
    search: debounced || undefined,
    statuses,
    sources,
    tags,
    assignedTo: assignee || undefined,
    sort,
    page,
    pageSize: PAGE_SIZE,
  };
  const { data, isLoading, isError, refetch, isFetching } = usePatients(query);
  const total = usePatients({ pageSize: 1 });
  const active = usePatients({ statuses: ["active", "vip"], pageSize: 1 });

  const filterKey = JSON.stringify([debounced, statuses, sources, tags, assignee, sort, branchId]);
  React.useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [filterKey]);

  const hasFilters = !!(debounced || statuses.length || sources.length || tags.length || assignee);
  const clearFilters = () => {
    setSearch("");
    setStatuses([]);
    setSources([]);
    setTags([]);
    setAssignee("");
  };

  const rows = data?.results ?? [];
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const someOnPage = rows.some((r) => selected.has(r.id));
  const toggleAll = () => {
    const next = new Set(selected);
    if (allOnPage) rows.forEach((r) => next.delete(r.id));
    else rows.forEach((r) => next.add(r.id));
    setSelected(next);
  };
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const bulk = useBulkUpdatePatients();
  const ids = [...selected];
  const doAssign = async (staffId: string | null) => {
    const r = await bulk.mutateAsync({ ids, patch: { assignedTo: staffId } });
    toast.success(staffId ? t("patients.bulk.assigned", { n: fmt.number(r.updated), name: l(staffById.get(staffId)?.name) }) : t("patients.bulk.unassigned", { n: fmt.number(r.updated) }));
    setSelected(new Set());
  };
  const doStatus = async (status: PatientStatus) => {
    const r = await bulk.mutateAsync({ ids, patch: { status } });
    toast.success(t("patients.bulk.status", { n: fmt.number(r.updated), status: t(`patientStatus.${status}`) }));
    setSelected(new Set());
  };

  const exportCsv = async () => {
    const all = await api.getPatients({ ...query, branchId, page: 1, pageSize: 100_000 });
    const pick = selected.size ? all.results.filter((r) => selected.has(r.id)) : all.results;
    downloadCsv(`medmind-patients-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Patient ID", "Name", "Name (AR)", "Phone", "Email", "Gender", "Date of birth", "Status", "Source", "Owner", "Visits", "Last visit", "Next appointment", "Attendance (%)", "Registered", "Tags"],
      ...pick.map((r) => [
        r.code,
        r.name.en,
        r.name.ar,
        fmt.phone(r.phone),
        r.email,
        r.gender,
        r.birthDate.slice(0, 10),
        r.status,
        t(`sources.${r.source}`),
        r.assignedTo ? l(staffById.get(r.assignedTo)?.name) : "",
        r.totalVisits,
        r.lastVisitAt?.slice(0, 10),
        r.nextAppointmentAt?.slice(0, 16).replace("T", " "),
        r.attendanceRate == null ? "" : Math.round(r.attendanceRate),
        r.createdAt.slice(0, 10),
        r.tags.join("; "),
      ]),
    ]);
    toast.success(t("patients.exported", { n: fmt.number(pick.length) }));
  };

  const open = (id: string) => router.push(`/patients/${id}`);
  const staffOptions = [{ value: "unassigned", label: t("leads.filters.unassigned") }, ...staff.map((s) => ({ value: s.id, label: l(s.name) }))];

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("patients.title")}
        description={t("patients.subtitle", { n: fmt.number(total.data?.count ?? 0), active: fmt.number(active.data?.count ?? 0) })}
        actions={
          <>
            <Button onClick={exportCsv}>
              <Download /> {t("patients.actions.export")}
            </Button>
            <Button variant="primary" onClick={() => show("patient")}>
              <Plus /> {t("patients.actions.new")}
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={search} onChange={setSearch} placeholder={t("patients.search")} className="w-full sm:w-80" />
        <MultiFilter label={t("patients.filters.status")} clearLabel={t("leads.filters.clear")} value={statuses} onChange={setStatuses} options={PATIENT_STATUSES.map((s) => ({ value: s, label: t(`patientStatus.${s}`) }))} />
        <MultiFilter
          label={t("patients.filters.source")}
          clearLabel={t("leads.filters.clear")}
          value={sources}
          onChange={setSources}
          options={SOURCES.map((s) => ({ value: s, label: <span className="inline-flex items-center gap-2"><SourceIcon source={s} size={16} />{t(`sources.${s}`)}</span> }))}
        />
        <MultiFilter label={t("patients.filters.tags")} clearLabel={t("leads.filters.clear")} value={tags} onChange={setTags} options={(allTags ?? []).map((tag) => ({ value: tag, label: tag }))} />
        <SingleFilter label={t("patients.filters.assignee")} anyLabel={t("leads.filters.anyone")} value={assignee} onChange={setAssignee} options={staffOptions} />
        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            {t("leads.filters.clear")}
          </Button>
        )}
      </div>

      <Card className={cn("overflow-hidden transition-opacity", isFetching && !isLoading && "opacity-80")}>
        {isError ? (
          <ErrorState onRetry={() => refetch()} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th className="w-10 pe-0">
                    <Checkbox checked={allOnPage ? true : someOnPage ? "indeterminate" : false} onCheckedChange={toggleAll} aria-label={t("table.selectAll")} />
                  </Th>
                  <SortTh field="name" sort={sort} onSort={setSort}>{t("patients.columns.name")}</SortTh>
                  <Th>{t("patients.columns.phone")}</Th>
                  <Th>{t("patients.columns.status")}</Th>
                  <SortTh field="lastVisitAt" sort={sort} onSort={setSort}>{t("patients.columns.lastVisit")}</SortTh>
                  <Th>{t("patients.columns.nextAppt")}</Th>
                  <SortTh field="totalVisits" sort={sort} onSort={setSort} className="text-end">{t("patients.columns.visits")}</SortTh>
                  <SortTh field="attendanceRate" sort={sort} onSort={setSort} className="text-end">{t("patients.columns.attendance")}</SortTh>
                  <Th>{t("patients.columns.source")}</Th>
                  <Th>{t("patients.columns.assignee")}</Th>
                  <Th className="w-10" aria-label={t("table.actions")} />
                </tr>
              </thead>
              <tbody>
                {isLoading
                  ? Array.from({ length: 10 }).map((_, i) => (
                      <tr key={i}>
                        {Array.from({ length: 11 }).map((__, j) => (
                          <Td key={j}>
                            <Skeleton className={cn("h-4", j === 0 ? "w-4" : j === 1 ? "w-40" : "w-20")} />
                          </Td>
                        ))}
                      </tr>
                    ))
                  : rows.map((r) => <PatientRow key={r.id} patient={r} selected={selected.has(r.id)} onToggle={() => toggle(r.id)} onOpen={() => open(r.id)} />)}
              </tbody>
            </Table>
            {!isLoading && rows.length === 0 && (
              <EmptyState
                icon={<Users />}
                title={t("patients.empty.title")}
                hint={t("patients.empty.hint")}
                action={hasFilters ? <Button size="sm" onClick={clearFilters}>{t("patients.empty.clear")}</Button> : <Button size="sm" variant="primary" onClick={() => show("patient")}><Plus /> {t("patients.actions.new")}</Button>}
              />
            )}
            {!!data && data.count > 0 && <Pagination page={page} pageSize={PAGE_SIZE} total={data.count} onPage={setPage} />}
          </>
        )}
      </Card>

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              <UserRound /> {t("patients.actions.assign")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" side="top" className="w-56">
            <DropdownMenuItem onSelect={() => doAssign(null)}>{t("common.unassigned")}</DropdownMenuItem>
            <DropdownMenuSeparator />
            {staff.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => doAssign(s.id)}>
                <Avatar name={s.name} hue={s.avatarHue} size={18} /> {l(s.name)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              <Tag /> {t("patients.actions.status")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" side="top" className="w-44">
            {PATIENT_STATUSES.map((s) => (
              <DropdownMenuItem key={s} onSelect={() => doStatus(s)}>
                <PatientStatusBadge status={s} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="ghost" onClick={exportCsv}>
          <Download /> {t("patients.actions.export")}
        </Button>
        <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={() => setBulkDelete(true)}>
          <Trash2 /> {t("patients.actions.delete")}
        </Button>
      </BulkBar>

      <DeletePatientsDialog ids={ids} open={bulkDelete} onOpenChange={setBulkDelete} onDone={() => setSelected(new Set())} />
    </div>
  );
}

function PatientRow({ patient: p, selected, onToggle, onOpen }: { patient: PatientListItem; selected: boolean; onToggle: () => void; onOpen: () => void }) {
  const { t, l, fmt } = useI18n();
  const { staffById } = useReference();
  const owner = p.assignedTo ? staffById.get(p.assignedTo) : undefined;
  const soon = p.nextAppointmentAt && new Date(p.nextAppointmentAt).getTime() - Date.now() < 2 * 86_400_000;
  return (
    <tr onClick={onOpen} className={cn("group cursor-pointer transition-colors hover:bg-accent/50", selected && "bg-primary-soft/50 hover:bg-primary-soft/70")}>
      <Td className="w-10 pe-0" onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={selected} onCheckedChange={onToggle} aria-label={t("table.selectRow")} />
      </Td>
      <Td>
        <div className="flex items-center gap-2.5">
          <Avatar name={p.name} size={30} />
          <div className="min-w-0">
            <div className="max-w-52 truncate font-semibold text-foreground">{l(p.name)}</div>
            <div className="mt-0.5 flex max-w-52 items-center gap-1.5 truncate text-[11.5px] text-subtle-foreground">
              <span className="tabular">{p.code}</span>
              {p.tags.length > 0 && <span className="truncate">· {p.tags.join(" · ")}</span>}
            </div>
          </div>
        </div>
      </Td>
      <Td className="text-muted-foreground tabular">
        <span dir="ltr">{fmt.phone(p.phone)}</span>
      </Td>
      <Td>
        <PatientStatusBadge status={p.status} />
      </Td>
      <Td className="text-muted-foreground">
        {p.lastVisitAt ? (
          <Tooltip content={fmt.dateTime(p.lastVisitAt)}>
            <span>{fmt.relative(p.lastVisitAt)}</span>
          </Tooltip>
        ) : (
          <span className="text-subtle-foreground">{t("patients.noVisits")}</span>
        )}
      </Td>
      <Td>
        {p.nextAppointmentAt ? (
          <span className={cn("inline-flex items-center gap-1.5 tabular", soon ? "font-semibold text-info" : "text-muted-foreground")}>
            <CalendarClock className="size-3.5" />
            {fmt.dateShort(p.nextAppointmentAt)} · {fmt.time(p.nextAppointmentAt)}
          </span>
        ) : (
          <span className="text-subtle-foreground">—</span>
        )}
      </Td>
      <Td className="text-end font-medium tabular">{fmt.number(p.totalVisits)}</Td>
      <Td className={cn("text-end font-semibold tabular", p.attendanceRate != null && p.attendanceRate < 75 && "text-danger")}>{p.attendanceRate != null ? fmt.percent(p.attendanceRate, 0) : <span className="font-normal text-subtle-foreground">—</span>}</Td>
      <Td>
        <SourceLabel source={p.source} />
      </Td>
      <Td>{owner ? <PersonChip name={l(owner.name)} hue={owner.avatarHue} /> : <span className="text-[12.5px] text-subtle-foreground">{t("common.unassigned")}</span>}</Td>
      <Td className="w-10 text-end" onClick={(e) => e.stopPropagation()}>
        <span className="opacity-60 group-hover:opacity-100">
          <PatientRowMenu patient={p} onOpen={onOpen} />
        </span>
      </Td>
    </tr>
  );
}

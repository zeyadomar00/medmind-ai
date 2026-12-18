"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { AlarmClock, Download, GitBranch, Plus, Trash2, UserRound, Users } from "lucide-react";
import { PIPELINE_STAGES, type LeadSource, type PipelineStage } from "@/types";
import type { LeadItem, LeadQuery, SortSpec } from "@/types/api";
import * as api from "@/lib/api";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { useDialogs, useUi } from "@/stores/ui";
import { downloadCsv, cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/display";
import { Avatar, Checkbox, Skeleton, Tabs, TabsList, TabsTrigger, Tooltip } from "@/components/ui/primitives";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/overlays";
import { BulkBar, Pagination, SortTh, Table, Td, Th } from "@/components/tables/table";
import { MultiFilter, SearchInput, SingleFilter, useDebouncedValue } from "@/components/shared/filters";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { PersonChip, PriorityIcon, SourceIcon, SourceLabel, StageBadge } from "@/components/shared/domain";
import { useBulkAssignLeads, useBulkLeadStage, useLeads } from "./api";
import { DeleteLeadsDialog, LeadRowMenu, useAssignableStaff } from "./lead-actions";
import { LeadDrawer } from "./lead-drawer";

const SOURCES: LeadSource[] = ["whatsapp", "instagram", "facebook", "website", "google", "referral", "walk_in"];
const PAGE_SIZE = 20;
type SortField = NonNullable<LeadQuery["sort"]>["field"];

export function LeadsView() {
  const { t, l, fmt } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("lead");
  const show = useDialogs((s) => s.show);
  const branchId = useUi((s) => s.branchId);
  const { data: ref, staffById } = useReference();
  const staff = useAssignableStaff();

  // ----- query state -----
  const [search, setSearch] = React.useState("");
  const debounced = useDebouncedValue(search);
  const [status, setStatus] = React.useState<"open" | "lost" | "all">("open");
  const [stages, setStages] = React.useState<PipelineStage[]>([]);
  const [sources, setSources] = React.useState<LeadSource[]>([]);
  const [assignee, setAssignee] = React.useState("");
  const [serviceId, setServiceId] = React.useState("");
  const [sort, setSort] = React.useState<SortSpec<SortField>>({ field: "createdAt", dir: "desc" });
  const [page, setPage] = React.useState(1);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [bulkDelete, setBulkDelete] = React.useState(false);

  const query: Omit<LeadQuery, "branchId"> = {
    search: debounced || undefined,
    status,
    stages,
    sources,
    assignedTo: assignee || undefined,
    serviceId: serviceId || undefined,
    sort,
    page,
    pageSize: PAGE_SIZE,
  };
  const { data, isLoading, isError, refetch, isFetching } = useLeads(query);
  const counts = useLeads({ status: "open", pageSize: 1 });
  const totals = useLeads({ status: "all", pageSize: 1 });

  // Reset paging/selection when filters change
  const filterKey = JSON.stringify([debounced, status, stages, sources, assignee, serviceId, sort, branchId]);
  React.useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [filterKey]);

  const hasFilters = !!(debounced || stages.length || sources.length || assignee || serviceId);
  const clearFilters = () => {
    setSearch("");
    setStages([]);
    setSources([]);
    setAssignee("");
    setServiceId("");
  };

  const setOpenLead = (id: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set("lead", id);
    else next.delete("lead");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  // ----- selection -----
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

  // ----- bulk actions -----
  const bulkAssign = useBulkAssignLeads();
  const bulkStage = useBulkLeadStage();
  const ids = [...selected];
  const doAssign = async (staffId: string | null) => {
    const r = await bulkAssign.mutateAsync({ ids, staffId });
    toast.success(staffId ? t("leads.bulk.assigned", { n: fmt.number(r.updated), name: l(staffById.get(staffId)?.name) }) : t("leads.bulk.unassigned", { n: fmt.number(r.updated) }));
    setSelected(new Set());
  };
  const doStage = async (stage: PipelineStage | "lost") => {
    const r = await bulkStage.mutateAsync({ ids, stage });
    toast.success(t("leads.bulk.moved", { n: fmt.number(r.updated), stage: t(`stages.${stage}`) }));
    setSelected(new Set());
  };

  // ----- export -----
  const exportCsv = async () => {
    const all = await api.getLeads({ ...query, branchId, page: 1, pageSize: 100_000 });
    const pick = selected.size ? all.results.filter((r) => selected.has(r.id)) : all.results;
    downloadCsv(`medmind-leads-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Name", "Name (AR)", "Phone", "Email", "Source", "Service", "Stage", "Status", "Assigned to", "Created", "Last contact", "Follow-up", "Tags"],
      ...pick.map((r) => [
        r.name.en,
        r.name.ar,
        fmt.phone(r.phone),
        r.email,
        t(`sources.${r.source}`),
        l(r.serviceName),
        t(`stages.${r.stage}`),
        r.status,
        r.assignedTo ? l(staffById.get(r.assignedTo)?.name) : "",
        r.createdAt.slice(0, 10),
        r.lastContactAt?.slice(0, 10),
        r.followUpAt?.slice(0, 16).replace("T", " "),
        r.tags.join("; "),
      ]),
    ]);
    toast.success(t("leads.exported", { n: fmt.number(pick.length) }));
  };

  const staffOptions = [{ value: "unassigned", label: t("leads.filters.unassigned") }, ...staff.map((s) => ({ value: s.id, label: l(s.name) }))];

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("leads.title")}
        description={t("leads.subtitle", { open: fmt.number(counts.data?.count ?? 0), total: fmt.number(totals.data?.count ?? 0) })}
        actions={
          <>
            <Button onClick={exportCsv}>
              <Download /> {t("leads.actions.export")}
            </Button>
            <Button variant="primary" onClick={() => show("lead")}>
              <Plus /> {t("leads.actions.new")}
            </Button>
          </>
        }
      />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={status} onValueChange={(v) => setStatus(v as typeof status)}>
          <TabsList>
            <TabsTrigger value="open">{t("leads.status.open")}</TabsTrigger>
            <TabsTrigger value="lost">{t("leads.status.lost")}</TabsTrigger>
            <TabsTrigger value="all">{t("leads.status.all")}</TabsTrigger>
          </TabsList>
        </Tabs>
        <SearchInput value={search} onChange={setSearch} placeholder={t("leads.search")} className="w-full sm:w-72" />
        <MultiFilter label={t("leads.filters.stage")} clearLabel={t("leads.filters.clear")} value={stages} onChange={setStages} options={PIPELINE_STAGES.map((s) => ({ value: s, label: t(`stages.${s}`) }))} />
        <MultiFilter
          label={t("leads.filters.source")}
          clearLabel={t("leads.filters.clear")}
          value={sources}
          onChange={setSources}
          options={SOURCES.map((s) => ({ value: s, label: <span className="inline-flex items-center gap-2"><SourceIcon source={s} size={16} />{t(`sources.${s}`)}</span> }))}
        />
        <SingleFilter label={t("leads.filters.assignee")} anyLabel={t("leads.filters.anyone")} value={assignee} onChange={setAssignee} options={staffOptions} />
        <SingleFilter label={t("leads.filters.service")} anyLabel={t("leads.filters.anyService")} value={serviceId} onChange={setServiceId} options={(ref?.services ?? []).map((s) => ({ value: s.id, label: l(s.name) }))} />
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
                  <SortTh field="name" sort={sort} onSort={setSort}>{t("leads.columns.name")}</SortTh>
                  <Th>{t("leads.columns.phone")}</Th>
                  <SortTh field="source" sort={sort} onSort={setSort}>{t("leads.columns.source")}</SortTh>
                  <Th>{t("leads.columns.service")}</Th>
                  <SortTh field="stage" sort={sort} onSort={setSort}>{t("leads.columns.stage")}</SortTh>
                  <Th>{t("leads.columns.assignee")}</Th>
                  <SortTh field="createdAt" sort={sort} onSort={setSort}>{t("leads.columns.created")}</SortTh>
                  <SortTh field="lastContactAt" sort={sort} onSort={setSort}>{t("leads.columns.lastContact")}</SortTh>
                  <SortTh field="followUpAt" sort={sort} onSort={setSort}>{t("leads.columns.followUp")}</SortTh>
                  <Th className="w-10" aria-label={t("table.actions")} />
                </tr>
              </thead>
              <tbody>
                {isLoading
                  ? Array.from({ length: 10 }).map((_, i) => (
                      <tr key={i}>
                        {Array.from({ length: 11 }).map((__, j) => (
                          <Td key={j}>
                            <Skeleton className={cn("h-4", j === 0 ? "w-4" : j === 1 ? "w-36" : "w-20")} />
                          </Td>
                        ))}
                      </tr>
                    ))
                  : rows.map((r) => (
                      <LeadRow
                        key={r.id}
                        lead={r}
                        selected={selected.has(r.id)}
                        active={openId === r.id}
                        onToggle={() => toggle(r.id)}
                        onOpen={() => setOpenLead(r.id)}
                      />
                    ))}
              </tbody>
            </Table>
            {!isLoading && rows.length === 0 && (
              <EmptyState
                icon={<Users />}
                title={t("leads.empty.title")}
                hint={t("leads.empty.hint")}
                action={hasFilters ? <Button size="sm" onClick={clearFilters}>{t("leads.empty.clear")}</Button> : <Button size="sm" variant="primary" onClick={() => show("lead")}><Plus /> {t("leads.actions.new")}</Button>}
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
              <UserRound /> {t("leads.actions.assign")}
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
              <GitBranch /> {t("leads.actions.stage")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" side="top" className="w-52">
            {[...PIPELINE_STAGES, "lost" as const].map((s) => (
              <DropdownMenuItem key={s} onSelect={() => doStage(s)}>
                <StageBadge stage={s} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="ghost" onClick={exportCsv}>
          <Download /> {t("leads.actions.export")}
        </Button>
        <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={() => setBulkDelete(true)}>
          <Trash2 /> {t("leads.actions.delete")}
        </Button>
      </BulkBar>

      <DeleteLeadsDialog ids={ids} open={bulkDelete} onOpenChange={setBulkDelete} onDone={() => setSelected(new Set())} />
      <LeadDrawer leadId={openId} onClose={() => setOpenLead(null)} />
    </div>
  );
}

function LeadRow({ lead, selected, active, onToggle, onOpen }: { lead: LeadItem; selected: boolean; active: boolean; onToggle: () => void; onOpen: () => void }) {
  const { t, l, fmt } = useI18n();
  const { staffById } = useReference();
  const staff = lead.assignedTo ? staffById.get(lead.assignedTo) : undefined;
  const follow = lead.followUpAt ? new Date(lead.followUpAt).getTime() : null;
  const overdue = follow !== null && follow < Date.now() && lead.status === "open" && !["booked", "converted"].includes(lead.stage);
  return (
    <tr onClick={onOpen} className={cn("group cursor-pointer transition-colors hover:bg-accent/50", (selected || active) && "bg-primary-soft/50 hover:bg-primary-soft/70")}>
      <Td className="w-10 pe-0" onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={selected} onCheckedChange={onToggle} aria-label={t("table.selectRow")} />
      </Td>
      <Td>
        <div className="flex items-center gap-2.5">
          <Avatar name={lead.name} size={28} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="max-w-48 truncate font-semibold text-foreground">{l(lead.name)}</span>
              <PriorityIcon priority={lead.priority} />
            </div>
            {lead.tags.length > 0 && <div className="mt-0.5 max-w-48 truncate text-[11.5px] text-subtle-foreground">{lead.tags.join(" · ")}</div>}
          </div>
        </div>
      </Td>
      <Td className="text-muted-foreground tabular">
        <span dir="ltr">{fmt.phone(lead.phone)}</span>
      </Td>
      <Td>
        <SourceLabel source={lead.source} />
      </Td>
      <Td className="max-w-48 truncate">{l(lead.serviceName)}</Td>
      <Td>
        <StageBadge stage={lead.status === "lost" ? "lost" : lead.stage} />
      </Td>
      <Td>{staff ? <PersonChip name={l(staff.name)} hue={staff.avatarHue} /> : <span className="text-[12.5px] text-subtle-foreground">{t("common.unassigned")}</span>}</Td>
      <Td className="text-muted-foreground tabular">{fmt.date(lead.createdAt)}</Td>
      <Td className="text-muted-foreground">{lead.lastContactAt ? fmt.relative(lead.lastContactAt) : <span className="text-subtle-foreground">{t("leads.never")}</span>}</Td>
      <Td>
        {lead.followUpAt ? (
          <Tooltip content={fmt.dateTime(lead.followUpAt)}>
            <span className={cn("inline-flex items-center gap-1 tabular", overdue ? "font-semibold text-danger" : "text-muted-foreground")}>
              {overdue && <AlarmClock className="size-3.5" />}
              {fmt.relative(lead.followUpAt)}
            </span>
          </Tooltip>
        ) : (
          <span className="text-subtle-foreground">—</span>
        )}
      </Td>
      <Td className="w-10 text-end" onClick={(e) => e.stopPropagation()}>
        <span className="opacity-60 group-hover:opacity-100">
          <LeadRowMenu lead={lead} onOpen={onOpen} />
        </span>
      </Td>
    </tr>
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import { MoreHorizontal, Pencil, Plus, Power, UsersRound } from "lucide-react";
import { toast } from "sonner";
import type { ID, Staff, StaffRole } from "@/types";
import * as api from "@/lib/api";
import { ApiError } from "@/lib/api/http";
import { useI18n } from "@/i18n";
import { useReference } from "@/hooks/queries";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/display";
import { Avatar, Skeleton, Switch } from "@/components/ui/primitives";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SheetContent, SheetDescription, SheetTitle, Dialog } from "@/components/ui/overlays";
import { SearchInput, SingleFilter } from "@/components/shared/filters";
import { EmptyState } from "@/components/shared/states";
import { Table, Td, Th } from "@/components/tables/table";
import { computeAnalytics } from "@/features/analytics/compute";
import { cn } from "@/lib/utils";
import { ROLES, StaffDialog, useInvalidateSetup } from "./staff-dialog";

const MANAGERS: StaffRole[] = ["owner", "manager"];

export function TeamView() {
  const { t, l, fmt } = useI18n();
  const { data: ref, currentUser, branchById } = useReference();
  const canManage = !!currentUser && MANAGERS.includes(currentUser.role);
  // Workload & performance come from the analytics dataset (owners & managers only in Django mode)
  const ds = useQuery({ queryKey: ["analytics", "all"], queryFn: () => api.getAnalyticsDataset("all"), retry: (n, e) => !(e instanceof ApiError && e.status === 403) && n < 2 });
  const [q, setQ] = React.useState("");
  const [role, setRole] = React.useState("");
  const [branch, setBranch] = React.useState("");
  const [showInactive, setShowInactive] = React.useState(false);
  const [editing, setEditing] = React.useState<Staff | null | "new">(null);
  const [openId, setOpenId] = React.useState<ID | null>(null);
  const invalidate = useInvalidateSetup();

  const stats = React.useMemo(() => {
    const d = ds.data;
    if (!d) return null;
    const r = computeAnalytics(d, { preset: "30d", compare: "none", doctorId: "all", source: "all", serviceId: "all" });
    const openLeads = new Map<ID, number>();
    for (const x of d.leads) if (x.assignedTo && x.status === "open" && x.stage !== "converted") openLeads.set(x.assignedTo, (openLeads.get(x.assignedTo) ?? 0) + 1);
    const openConvs = new Map<ID, number>();
    for (const c of d.conversations) if (c.assignedTo && c.state !== "resolved") openConvs.set(c.assignedTo, (openConvs.get(c.assignedTo) ?? 0) + 1);
    return { r, openLeads, openConvs, ds: d };
  }, [ds.data]);

  const toggle = useMutation({
    mutationFn: (s: Staff) => api.updateStaff(s.id, { active: s.active === false }),
    onSuccess: (s) => {
      invalidate();
      toast.success(s.active === false ? t("team.deactivated", { name: l(s.name) }) : t("team.reactivated", { name: l(s.name) }));
    },
    onError: (e: Error) => toast.error(e.message === "forbidden" ? t("team.errors.forbidden") : t("common.errorTitle")),
  });

  const all = ref?.staff ?? [];
  const norm = q.trim().toLowerCase();
  const list = all
    .filter((s) => (showInactive ? true : s.active !== false))
    .filter((s) => !role || s.role === role)
    .filter((s) => !branch || s.branchId === branch)
    .filter((s) => !norm || [s.name.en, s.name.ar, s.email, s.phone].some((x) => x?.toLowerCase().includes(norm)))
    .sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || l(a.name).localeCompare(l(b.name)));
  const active = all.filter((s) => s.active !== false);

  const perf = (s: Staff) => {
    if (!stats) return null;
    if (s.role === "doctor") {
      const d = stats.r.team.doctors.find((x) => x.doctorId === s.id);
      if (!d) return null;
      return [t("team.perf.visits", { n: fmt.number(d.completed) }), d.avgRating != null ? fmt.rating(d.avgRating) : null, d.noShowRate != null ? t("team.perf.noShow", { p: fmt.percent(d.noShowRate, 0) }) : null].filter(Boolean).join(" · ");
    }
    const m = stats.r.team.staff.find((x) => x.staffId === s.id);
    if (!m) return null;
    const parts = [m.leads ? t("team.perf.leads", { conv: fmt.number(m.converted), leads: fmt.number(m.leads) }) : null, m.tasksDue ? t("team.perf.tasks", { done: fmt.number(m.tasksDone), due: fmt.number(m.tasksDue) }) : null];
    return parts.filter(Boolean).join(" · ") || null;
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("team.title")}
        description={
          <span>
            {t("team.subtitle")} · <span className="text-subtle-foreground">{t("team.counts", { n: fmt.number(active.length) })}</span>
          </span>
        }
        actions={
          canManage && (
            <Button onClick={() => setEditing("new")}>
              <Plus />
              {t("team.add")}
            </Button>
          )
        }
      />
      {!canManage && currentUser && <p className="rounded-lg bg-muted px-3 py-2 text-[12.5px] text-muted-foreground">{t("team.readOnly")}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={q} onChange={setQ} placeholder={t("team.search")} className="w-full sm:w-72" />
        <SingleFilter label={t("team.cols.role")} anyLabel={t("analytics.filters.any")} value={role} onChange={setRole} options={ROLES.map((r) => ({ value: r, label: t(`roles.${r}`) }))} />
        <SingleFilter label={t("team.cols.branch")} anyLabel={t("analytics.filters.any")} value={branch} onChange={setBranch} options={(ref?.branches ?? []).map((b) => ({ value: b.id, label: l(b.name) }))} />
        <label className="ms-auto inline-flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Switch checked={showInactive} onCheckedChange={setShowInactive} />
          {t("team.showInactive")}
        </label>
      </div>

      <Card className="overflow-hidden">
        {!ref ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : !list.length ? (
          <EmptyState icon={<UsersRound />} title={t("common.empty")} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("team.cols.member")}</Th>
                <Th>{t("team.cols.role")}</Th>
                <Th>{t("team.cols.branch")}</Th>
                <Th className="text-end">{t("team.cols.leads")}</Th>
                <Th className="text-end">{t("team.cols.conversations")}</Th>
                <Th>{t("team.cols.performance")}</Th>
                <Th>{t("team.cols.status")}</Th>
                <Th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {list.map((s) => {
                const off = s.active === false;
                return (
                  <tr key={s.id} className={cn("cursor-pointer hover:bg-accent/50", off && "opacity-60")} onClick={() => setOpenId(s.id)}>
                    <Td>
                      <div className="flex items-center gap-2.5">
                        <Avatar name={s.name} hue={s.avatarHue} size={30} />
                        <div className="min-w-0">
                          <div className="truncate font-semibold">{l(s.name)}</div>
                          <div className="truncate text-[11.5px] text-subtle-foreground" dir="ltr">
                            {s.email || s.phone}
                          </div>
                        </div>
                      </div>
                    </Td>
                    <Td>
                      <Badge tone={s.role === "owner" || s.role === "manager" ? "primary" : s.role === "doctor" ? "info" : "neutral"}>{t(`roles.${s.role}`)}</Badge>
                      {s.specialty && <span className="ms-1.5 text-[11.5px] text-subtle-foreground">{t(`specialty.${s.specialty}`)}</span>}
                    </Td>
                    <Td className="text-muted-foreground">{l(branchById.get(s.branchId)?.name)}</Td>
                    <Td className="text-end tabular">{stats ? fmt.number(stats.openLeads.get(s.id) ?? 0) : "—"}</Td>
                    <Td className="text-end tabular">{stats ? fmt.number(stats.openConvs.get(s.id) ?? 0) : "—"}</Td>
                    <Td className="max-w-[280px] truncate text-[12.5px] text-muted-foreground">{stats ? (perf(s) ?? "—") : <span className="text-subtle-foreground">{t("team.perfHidden")}</span>}</Td>
                    <Td>
                      <Badge tone={off ? "neutral" : "success"} dot>
                        {off ? t("team.inactive") : t("team.active")}
                      </Badge>
                    </Td>
                    <Td onClick={(e) => e.stopPropagation()}>
                      {canManage && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label={t("team.edit")}>
                              <MoreHorizontal />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            <DropdownMenuItem onSelect={() => setEditing(s)} disabled={s.role === "owner" && currentUser?.role !== "owner"}>
                              <Pencil /> {t("common.edit")}
                            </DropdownMenuItem>
                            {s.role !== "owner" && s.id !== currentUser?.id && (
                              <DropdownMenuItem onSelect={() => toggle.mutate(s)} destructive={!off}>
                                <Power /> {off ? t("team.reactivate") : t("team.deactivate")}
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
      {canManage && <p className="text-[12px] text-subtle-foreground">{t("team.deactivateHint")}</p>}

      <StaffDialog open={editing !== null} onOpenChange={(v) => !v && setEditing(null)} staff={editing === "new" ? null : editing} />
      <MemberDrawer staff={all.find((s) => s.id === openId) ?? null} onClose={() => setOpenId(null)} stats={stats} perf={perf} />
    </div>
  );
}

function MemberDrawer({
  staff,
  onClose,
  stats,
  perf,
}: {
  staff: Staff | null;
  onClose: () => void;
  stats: { ds: Awaited<ReturnType<typeof api.getAnalyticsDataset>> } | null;
  perf: (s: Staff) => string | null;
}) {
  const { t, l, fmt } = useI18n();
  const { branchById } = useReference();
  const leads = staff && stats ? stats.ds.leads.filter((x) => x.assignedTo === staff.id && x.status === "open" && x.stage !== "converted").sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];
  const patients = new Map((stats?.ds.patients ?? []).map((p) => [p.id, p]));
  const leadById = new Map((stats?.ds.leads ?? []).map((x) => [x.id, x]));
  const convs = staff && stats ? stats.ds.conversations.filter((c) => c.assignedTo === staff.id && c.state !== "resolved").sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)) : [];
  return (
    <Dialog open={!!staff} onOpenChange={(v) => !v && onClose()}>
      <SheetContent className="w-full max-w-md overflow-y-auto">
        {staff && (
          <div className="space-y-5 p-5">
            <div className="flex items-center gap-3">
              <Avatar name={staff.name} hue={staff.avatarHue} size={44} />
              <div className="min-w-0">
                <SheetTitle className="text-[17px] font-bold">{l(staff.name)}</SheetTitle>
                <SheetDescription className="text-[12.5px] text-muted-foreground">
                  {t(`roles.${staff.role}`)}
                  {staff.specialty && ` · ${t(`specialty.${staff.specialty}`)}`} · {l(branchById.get(staff.branchId)?.name)}
                </SheetDescription>
              </div>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
              <dt className="text-muted-foreground">{t("team.fields.email")}</dt>
              <dd dir="ltr" className="text-start">{staff.email || "—"}</dd>
              <dt className="text-muted-foreground">{t("team.fields.phone")}</dt>
              <dd dir="ltr" className="text-start tabular">{staff.phone ? fmt.phone(staff.phone) : "—"}</dd>
              <dt className="text-muted-foreground">{t("team.cols.status")}</dt>
              <dd>{staff.active === false ? t("team.inactive") : t("team.active")}</dd>
            </dl>
            {!stats ? (
              <p className="rounded-lg bg-muted px-3 py-2 text-[12.5px] text-muted-foreground">{t("team.perfHidden")}</p>
            ) : (
              <>
                <section>
                  <h4 className="mb-1.5 text-[12.5px] font-semibold text-muted-foreground">{t("team.drawer.performance")}</h4>
                  <p className="text-[13px]">{perf(staff) ?? "—"}</p>
                </section>
                <section>
                  <h4 className="mb-1.5 text-[12.5px] font-semibold text-muted-foreground">
                    {t("team.drawer.leads")} · {fmt.number(leads.length)}
                  </h4>
                  {!leads.length ? (
                    <p className="text-[12.5px] text-subtle-foreground">{t("team.drawer.none")}</p>
                  ) : (
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {leads.slice(0, 8).map((x) => (
                        <li key={x.id}>
                          <Link href={`/leads?lead=${x.id}`} className="flex items-center justify-between gap-2 px-3 py-2 text-[13px] hover:bg-accent/60">
                            <span className="truncate">{l(x.name)}</span>
                            <span className="shrink-0 text-[11.5px] text-subtle-foreground">{t(`stages.${x.stage}`)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section>
                  <h4 className="mb-1.5 text-[12.5px] font-semibold text-muted-foreground">
                    {t("team.drawer.conversations")} · {fmt.number(convs.length)}
                  </h4>
                  {!convs.length ? (
                    <p className="text-[12.5px] text-subtle-foreground">{t("team.drawer.none")}</p>
                  ) : (
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {convs.slice(0, 8).map((c) => (
                        <li key={c.id}>
                          <Link href={`/inbox?c=${c.id}`} className="flex items-center justify-between gap-2 px-3 py-2 text-[13px] hover:bg-accent/60">
                            <span className="truncate">{l((c.patientId ? patients.get(c.patientId)?.name : c.leadId ? leadById.get(c.leadId)?.name : undefined) ?? { en: c.subject, ar: c.subject })}</span>
                            <span className="shrink-0 text-[11.5px] text-subtle-foreground">{fmt.ago(c.lastMessageAt)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            )}
          </div>
        )}
      </SheetContent>
    </Dialog>
  );
}

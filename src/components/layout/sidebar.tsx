"use client";

import { useClinicName } from "@/hooks/use-clinic-settings";
import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as api from "@/lib/api";
import { Building2, Check, ChevronsUpDown, PanelLeftClose, PanelLeftOpen, RotateCcw } from "lucide-react";
import { NAV_GROUPS, isReady } from "@/lib/constants/navigation";
import { useI18n } from "@/i18n";
import { useBranchName, useDemoMode, useNavCounts, useReference } from "@/hooks/queries";
import { useDialogs, useUi } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { Avatar, Tooltip } from "@/components/ui/primitives";
import { Badge } from "@/components/ui/display";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/overlays";
import { LogoMark } from "./logo";
import { canResetDemo as canResetDemoFor } from "@/lib/demo";

export function SidebarContent({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { t, l, dir } = useI18n();
  const counts = useNavCounts();
  const toggle = useUi((s) => s.toggleSidebar);
  const showDialog = useDialogs((s) => s.show);
  const { currentUser } = useReference();
  const demo = useDemoMode();

  return (
    <div className="flex h-full flex-col">
      {/* Clinic + branch switcher */}
      <div className={cn("flex h-16 shrink-0 items-center gap-2 border-b border-sidebar-border", collapsed ? "justify-center px-2" : "px-3")}>
        <BranchSwitcher collapsed={collapsed} />
      </div>

      {/* Navigation */}
      <nav className="scrollbar-thin flex-1 overflow-y-auto px-2 py-3">
        {NAV_GROUPS.map((group) => (
          <div key={group.key} className="mb-3">
            {!collapsed ? (
              <div className="px-2 pb-1 text-[11px] font-medium tracking-wide text-subtle-foreground uppercase">{t(group.label)}</div>
            ) : (
              <div className="mx-auto mb-1 h-px w-5 bg-sidebar-border first:hidden" />
            )}
            <ul className="space-y-px">
              {group.items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(item.href + "/");
                const Icon = item.icon;
                const count = item.badge === "inbox" ? counts.data?.inbox : item.badge === "leads" ? counts.data?.leads : undefined;
                const link = (
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "group relative flex h-9 items-center gap-2.5 rounded-lg text-[13.5px] transition-colors",
                      collapsed ? "justify-center px-0" : "px-2",
                      active ? "bg-primary-soft font-semibold text-primary-soft-foreground" : "font-medium text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {active && <span className="absolute inset-y-2 start-0 w-[3px] rounded-e-full bg-primary" />}
                    <Icon className={cn("size-[17px] shrink-0", active ? "text-primary" : "text-muted-foreground group-hover:text-foreground")} strokeWidth={1.9} />
                    {!collapsed && <span className="truncate">{t(item.label)}</span>}
                    {!collapsed && !isReady(item) && (
                      <span className="ms-auto shrink-0 rounded-[4px] border border-border px-1 text-[10px] leading-4 text-subtle-foreground">{t("common.soon")}</span>
                    )}
                    {!collapsed && !!count && (
                      <span className="ms-auto rounded-[5px] bg-primary-soft px-1.5 text-[11px] leading-[18px] font-semibold text-primary-soft-foreground tabular">{count}</span>
                    )}
                    {collapsed && !!count && <span className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-primary" />}
                  </Link>
                );
                return (
                  <li key={item.key}>
                    {collapsed ? (
                      <Tooltip content={t(item.label)} side={dir === "rtl" ? "left" : "right"}>
                        {link}
                      </Tooltip>
                    ) : (
                      link
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer */}
      <div className="shrink-0 space-y-1 border-t border-sidebar-border p-2">
        {!collapsed && canResetDemo(currentUser?.role, demo) && (
          <button
            onClick={() => showDialog("reset")}
            className="flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[12.5px] text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RotateCcw className="size-4" />
            {t("topbar.resetDemo")}
          </button>
        )}
        <div className={cn("flex items-center gap-2", collapsed ? "flex-col" : "px-1")}>
          {currentUser && (
            <div className={cn("flex min-w-0 flex-1 items-center gap-2", collapsed && "justify-center")}>
              <Avatar name={currentUser.name} hue={currentUser.avatarHue} size={26} />
              {!collapsed && (
                <div className="min-w-0 leading-tight">
                  <div className="truncate text-[12.5px] font-medium">{l(currentUser.name)}</div>
                  <div className="truncate text-[11px] text-muted-foreground">{t(`roles.${currentUser.role}`)}</div>
                </div>
              )}
            </div>
          )}
          <Tooltip content={collapsed ? t("nav.expand") : t("nav.collapse")} side={dir === "rtl" ? "left" : "right"}>
            <button onClick={toggle} className="hidden size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground lg:grid">
              {collapsed ? <PanelLeftOpen className="size-4 rtl:-scale-x-100" /> : <PanelLeftClose className="size-4 rtl:-scale-x-100" />}
            </button>
          </Tooltip>
        </div>
      </div>
    </div>
  );
}

/** See src/lib/demo.ts: demo controls only where the deployment allows demo data (never at a customer). */
export const canResetDemo = (role: string | undefined, demo: boolean) => canResetDemoFor(role, demo, api.API_MODE);

function BranchSwitcher({ collapsed }: { collapsed: boolean }) {
  const { t, l } = useI18n();
  const { data } = useReference();
  const branchId = useUi((s) => s.branchId);
  const setBranch = useUi((s) => s.setBranch);
  const branchName = useBranchName();
  const clinicName = useClinicName();
  const branches = React.useMemo(() => data?.branches ?? [], [data]);
  // Staff limited to one branch (Django mode) are pinned to it — no "All branches"
  const pinned = branches.length === 1 ? branches[0].id : null;
  React.useEffect(() => {
    if (!data) return;
    if (pinned && branchId !== pinned) setBranch(pinned);
    else if (branchId !== "all" && !branches.some((b) => b.id === branchId)) setBranch("all");
  }, [data, pinned, branchId, branches, setBranch]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={cn("flex min-w-0 items-center gap-2.5 rounded-md text-start outline-none hover:bg-accent", collapsed ? "p-1" : "-mx-1 flex-1 px-1 py-1")}>
          <LogoMark size={28} />
          {!collapsed && (
            <>
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[13.5px] font-bold tracking-[-0.01em]">{l(clinicName)}</div>
                <div className="truncate text-[11.5px] text-muted-foreground">{branchName ? l(branchName) : t("nav.allBranches")}</div>
              </div>
              <ChevronsUpDown className="size-3.5 shrink-0 text-subtle-foreground" />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>{t("nav.switchBranch")}</DropdownMenuLabel>
        {!pinned && (
          <>
            <DropdownMenuItem onSelect={() => setBranch("all")}>
              <Building2 />
              <span className="flex-1">{t("nav.allBranches")}</span>
              {branchId === "all" && <Check className="!text-primary" />}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        {branches.map((b) => (
          <DropdownMenuItem key={b.id} onSelect={() => setBranch(b.id)}>
            <span className="grid size-4 place-items-center">
              <span className="size-1.5 rounded-full bg-primary/70" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate">{l(b.name)}</div>
              <div className="truncate text-[11px] text-muted-foreground">{l(b.address)}</div>
            </div>
            {branchId === b.id && <Check className="!text-primary" />}
          </DropdownMenuItem>
        ))}
        {api.API_MODE === "mock" && (
          <>
            <DropdownMenuSeparator />
            <div className="px-2 py-1.5">
              <Badge tone="outline">{t("app.demo")}</Badge>
            </div>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

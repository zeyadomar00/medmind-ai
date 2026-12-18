"use client";

import { ClinicSettingsSync } from "@/hooks/use-clinic-settings";
import * as React from "react";
import { useUi } from "@/stores/ui";
import { cn } from "@/lib/utils";
import { SidebarContent } from "./sidebar";
import { Topbar } from "./topbar";
import { CommandPalette } from "./command-palette";
import { GlobalDialogs } from "@/components/modals/create-dialogs";

export function AppShell({ children }: { children: React.ReactNode }) {
  const collapsed = useUi((s) => s.sidebarCollapsed);
  return (
    <div className="flex h-dvh overflow-hidden">
      <aside
        className={cn(
          "hidden shrink-0 border-e border-sidebar-border bg-sidebar transition-[width] duration-200 lg:block",
          collapsed ? "w-[60px]" : "w-[248px]",
        )}
      >
        <SidebarContent collapsed={collapsed} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      <CommandPalette />
      <GlobalDialogs />
      <ClinicSettingsSync />
    </div>
  );
}

export function PageHeader({ title, description, actions, className }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-3", className)}>
      <div className="min-w-0">
        <h1 className="text-[24px] font-bold tracking-[-0.025em] text-foreground">{title}</h1>
        {description && <p className="mt-1 text-[13.5px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

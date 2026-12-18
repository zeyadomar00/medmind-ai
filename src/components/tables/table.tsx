"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, X } from "lucide-react";
import type { SortSpec } from "@/types/api";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

/* ---------------- Table primitives ---------------- */
export function Table({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("scrollbar-thin overflow-x-auto", className)}>
      <table className="w-full min-w-max border-separate border-spacing-0 text-[13px]">{children}</table>
    </div>
  );
}

export function Th({ className, children, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        "sticky top-0 z-10 h-10 border-b border-border bg-muted/70 px-3 text-start text-[12px] font-semibold whitespace-nowrap text-muted-foreground backdrop-blur first:ps-4 last:pe-4",
        className,
      )}
      {...props}
    >
      {children}
    </th>
  );
}

export function SortTh<F extends string>({ field, sort, onSort, children, className }: { field: F; sort: SortSpec<F>; onSort: (s: SortSpec<F>) => void; children: React.ReactNode; className?: string }) {
  const { t } = useI18n();
  const active = sort.field === field;
  const next: SortSpec<F> = { field, dir: active && sort.dir === "desc" ? "asc" : "desc" };
  return (
    <Th className={className} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        onClick={() => onSort(next)}
        title={next.dir === "asc" ? t("table.sortAsc") : t("table.sortDesc")}
        className={cn("-mx-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 hover:bg-accent hover:text-foreground", active && "text-foreground")}
      >
        {children}
        {active ? sort.dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" /> : <ChevronsUpDown className="size-3 opacity-50" />}
      </button>
    </Th>
  );
}

export function Td({ className, children, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={cn("h-12 border-b border-border px-3 whitespace-nowrap first:ps-4 last:pe-4", className)} {...props}>
      {children}
    </td>
  );
}

/* ---------------- Pagination ---------------- */
export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t, fmt } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-[12.5px] text-muted-foreground">
      <span className="tabular">{t("table.showing", { from: fmt.number(from), to: fmt.number(to), total: fmt.number(total) })}</span>
      <div className="flex items-center gap-2">
        <span className="hidden tabular sm:inline">{t("table.page", { page: fmt.number(page), pages: fmt.number(pages) })}</span>
        <Button size="icon-sm" variant="ghost" className="border border-border" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t("table.prev")}>
          <ChevronLeft className="rtl:rotate-180" />
        </Button>
        <Button size="icon-sm" variant="ghost" className="border border-border" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t("table.next")}>
          <ChevronRight className="rtl:rotate-180" />
        </Button>
      </div>
    </div>
  );
}

/* ---------------- Floating bulk action bar ---------------- */
export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: React.ReactNode }) {
  const { t, fmt } = useI18n();
  if (count === 0) return null;
  return (
    <div className="fixed inset-x-0 bottom-5 z-40 flex justify-center px-3 animate-in">
      <div className="flex max-w-full items-center gap-1.5 overflow-x-auto rounded-xl border border-border bg-popover p-1.5 shadow-pop">
        <span className="flex items-center gap-1.5 ps-2 pe-1 text-[13px] font-semibold whitespace-nowrap">
          <span className="grid h-5 min-w-5 place-items-center rounded-md bg-primary px-1 text-[11px] text-primary-foreground tabular">{fmt.number(count)}</span>
          {t("leads.bulk.selected", { n: "" }).trim()}
        </span>
        <span className="h-5 w-px bg-border" />
        {children}
        <span className="h-5 w-px bg-border" />
        <Button size="sm" variant="ghost" onClick={onClear}>
          <X /> {t("leads.bulk.clear")}
        </Button>
      </div>
    </div>
  );
}

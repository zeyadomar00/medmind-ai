"use client";

import * as React from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { Input } from "@/components/ui/primitives";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from "@/components/ui/overlays";
import { cn } from "@/lib/utils";

export const triggerCls =
  "inline-flex h-9 items-center gap-1.5 rounded-lg border border-dashed border-border-strong bg-card px-3 text-[12.5px] font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[active=true]:border-solid data-[active=true]:border-primary/60 data-[active=true]:bg-primary-soft data-[active=true]:text-primary-soft-foreground";

/** Multi-select filter rendered as a dropdown with checkboxes */
export function MultiFilter<T extends string>({
  label,
  options,
  value,
  onChange,
  clearLabel,
}: {
  label: string;
  options: { value: T; label: React.ReactNode }[];
  value: T[];
  onChange: (v: T[]) => void;
  clearLabel: string;
}) {
  const active = value.length > 0;
  const first = options.find((o) => o.value === value[0]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={triggerCls} data-active={active}>
          {label}
          {active && (
            <>
              <span className="h-3.5 w-px bg-current opacity-30" />
              <span className="max-w-32 truncate font-medium">{value.length === 1 ? first?.label : value.length}</span>
            </>
          )}
          <ChevronDown className="size-3.5 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-56 overflow-y-auto">
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.value}
            checked={value.includes(o.value)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(c) => onChange(c ? [...value, o.value] : value.filter((v) => v !== o.value))}
          >
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
        {active && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange([])} className="justify-center text-[12.5px] text-muted-foreground">
              {clearLabel}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Single-select filter; empty string = no filter */
export function SingleFilter({ label, options, value, onChange, anyLabel }: { label: string; options: { value: string; label: React.ReactNode }[]; value: string; onChange: (v: string) => void; anyLabel: string }) {
  const active = !!value;
  const current = options.find((o) => o.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className={triggerCls} data-active={active}>
          {label}
          {active && (
            <>
              <span className="h-3.5 w-px bg-current opacity-30" />
              <span className="max-w-36 truncate font-medium">{current?.label}</span>
            </>
          )}
          <ChevronDown className="size-3.5 opacity-60" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-60 overflow-y-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          <DropdownMenuRadioItem value="">{anyLabel}</DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SearchInput({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="ps-9 pe-8" />
      {value && (
        <button onClick={() => onChange("")} className="absolute end-2 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-subtle-foreground hover:text-foreground" aria-label="Clear">
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export function useDebouncedValue<T>(value: T, ms = 220) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

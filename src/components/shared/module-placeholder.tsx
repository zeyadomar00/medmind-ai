"use client";

import Link from "next/link";
import { ArrowLeft, Check } from "lucide-react";
import { NAV_ITEMS, type ModuleKey } from "@/lib/constants/navigation";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/display";

/** Polished placeholder for modules scheduled in later phases (or later steps of Phase 1). */
export function ModulePlaceholder({ module, phaseOverride }: { module: ModuleKey; phaseOverride?: 1 | 2 | 3 }) {
  const { t, features } = useI18n();
  const item = NAV_ITEMS.find((n) => n.key === module)!;
  const Icon = item.icon;
  const phase = phaseOverride ?? item.phase;
  const list = module === "dashboard" ? [] : features(module);

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-64px)] max-w-3xl flex-col justify-center px-5 py-12">
      <div className="relative overflow-hidden rounded-xl border border-border bg-card shadow-xs">
        {/* Subtle schematic backdrop */}
        <svg className="pointer-events-none absolute inset-0 h-full w-full text-border" aria-hidden>
          <defs>
            <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M24 0H0V24" fill="none" stroke="currentColor" strokeWidth="0.6" />
            </pattern>
            <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="white" stopOpacity="0.9" />
              <stop offset="1" stopColor="white" stopOpacity="0" />
            </linearGradient>
            <mask id="m">
              <rect width="100%" height="100%" fill="url(#fade)" />
            </mask>
          </defs>
          <rect width="100%" height="55%" fill="url(#grid)" mask="url(#m)" />
        </svg>

        <div className="relative px-6 pt-10 pb-8 sm:px-10">
          <div className="grid size-11 place-items-center rounded-lg border border-border bg-card text-primary shadow-xs">
            <Icon className="size-5" />
          </div>
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <Badge tone="primary">{t(`phases.${phase}`)}</Badge>
            <Badge tone="outline">{t("common.comingSoon")}</Badge>
          </div>
          <h1 className="mt-3 text-[22px] font-semibold tracking-[-0.02em]">{t("placeholder.title", { module: t(item.label) })}</h1>
          <p className="mt-1.5 max-w-lg text-[13.5px] text-muted-foreground">{t("placeholder.body", { phase: t(`phases.${phase}`) })}</p>

          {list.length > 0 && (
            <div className="mt-7">
              <div className="text-[11px] font-medium tracking-wide text-subtle-foreground uppercase">{t("placeholder.planned")}</div>
              <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
                {list.map((f) => (
                  <li key={f} className="flex items-start gap-2 rounded-md border border-border bg-background/60 px-3 py-2 text-[13px]">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Button asChild variant="secondary" className="mt-8">
            <Link href="/dashboard">
              <ArrowLeft className="rtl:rotate-180" />
              {t("placeholder.back")}
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

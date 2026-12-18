"use client";

import { useClinicName } from "@/hooks/use-clinic-settings";
import * as React from "react";
import { MapPin } from "lucide-react";
import type { DashboardPeriod } from "@/types/api";
import { useI18n } from "@/i18n";
import { useBranchName, useDashboard, useReference } from "@/hooks/queries";
import { PageHeader } from "@/components/layout/app-shell";
import { Tabs, TabsList, TabsTrigger, Skeleton } from "@/components/ui/primitives";
import { Card } from "@/components/ui/display";
import { ErrorState } from "@/components/shared/states";
import { FunnelChart, LeadsChart, SourcesChart, VisitsChart } from "./charts";
import { ActivityCard, ConversationsCard, FollowUpsCard, InsightsCard, KpiCard, RecentLeadsCard, ScheduleCard } from "./widgets";
import { cn } from "@/lib/utils";

const PERIODS: DashboardPeriod[] = ["7d", "30d", "90d", "6m"];
const PERIOD_KEY = "medmind.dashboard.period";

function usePersistedPeriod() {
  const [period, setPeriod] = React.useState<DashboardPeriod>(() => {
    try {
      const v = localStorage.getItem(PERIOD_KEY) as DashboardPeriod | null;
      return v && PERIODS.includes(v) ? v : "30d";
    } catch {
      return "30d";
    }
  });
  const update = (p: DashboardPeriod) => {
    setPeriod(p);
    try {
      localStorage.setItem(PERIOD_KEY, p);
    } catch {
      /* ignore */
    }
  };
  return [period, update] as const;
}

export function DashboardView() {
  const { t, l, fmt, locale } = useI18n();
  const clinicName = useClinicName();
  const [period, setPeriod] = usePersistedPeriod();
  const { data, isLoading, isError, refetch, isFetching } = useDashboard(period);
  const { currentUser } = useReference();
  const branch = useBranchName();

  const hour = new Date().getHours();
  const greeting = hour < 12 ? t("dashboard.greeting.morning") : hour < 17 ? t("dashboard.greeting.afternoon") : t("dashboard.greeting.evening");
  const firstName = currentUser ? l(currentUser.name).split(" ")[0] : "";

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={`${greeting}${firstName ? `${locale === "ar" ? "، " : ", "}${firstName}` : ""}`}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            {t("dashboard.subtitle", { clinic: l(clinicName) })}
            <span className="inline-flex items-center gap-1 text-subtle-foreground">
              <MapPin className="size-3.5" />
              {branch ? l(branch) : t("nav.allBranches")}
            </span>
            {data && (
              <span className="text-subtle-foreground tabular">
                · {fmt.dateShort(data.range.start)} – {fmt.dateShort(new Date(new Date(data.range.end).getTime() - 1))}
              </span>
            )}
          </span>
        }
        actions={
          <Tabs value={period} onValueChange={(v) => setPeriod(v as DashboardPeriod)}>
            <TabsList>
              {PERIODS.map((p) => (
                <TabsTrigger key={p} value={p} title={t(`period.${p}`)}>
                  {t(`periodShort.${p}`)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        }
      />

      {isError && !data ? (
        <Card>
          <ErrorState onRetry={() => refetch()} />
        </Card>
      ) : isLoading || !data ? (
        <DashboardSkeleton />
      ) : (
        <div className={cn("space-y-4 transition-opacity", isFetching && "opacity-70")}>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {data.kpis.map((k) => (
              <KpiCard key={k.key} kpi={k} />
            ))}
          </section>

          <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="xl:col-span-2 [&>*]:h-full">
              <LeadsChart data={data} />
            </div>
            <InsightsCard insights={data.insights} />
          </section>

          <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="xl:col-span-2 [&>*]:h-full">
              <VisitsChart data={data} />
            </div>
            <ScheduleCard data={data} />
          </section>

          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <FunnelChart data={data} />
            <SourcesChart data={data} />
            <FollowUpsCard data={data} />
          </section>

          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <ActivityCard data={data} />
            <ConversationsCard data={data} />
            <RecentLeadsCard data={data} />
          </section>
        </div>
      )}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Card key={i} className="space-y-4 p-4">
            <Skeleton className="h-3.5 w-24" />
            <div className="flex items-end justify-between">
              <div className="space-y-2">
                <Skeleton className="h-6 w-20" />
                <Skeleton className="h-3.5 w-28" />
              </div>
              <Skeleton className="h-7 w-20" />
            </div>
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="space-y-3 p-4 xl:col-span-2">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-[220px] w-full" />
        </Card>
        <Card className="space-y-3 p-4">
          <Skeleton className="h-4 w-32" />
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </Card>
      </div>
    </div>
  );
}

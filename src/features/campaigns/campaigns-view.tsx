"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Info, Mail, Megaphone, MessageCircle, MessageSquare, Plus } from "lucide-react";
import type { CampaignChannel } from "@/types";
import type { CampaignItem } from "@/types/api";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Card } from "@/components/ui/display";
import { Skeleton } from "@/components/ui/primitives";
import { Table, Td, Th } from "@/components/tables/table";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { useCampaigns } from "./api";

const DAY = 86_400_000;

export const CHANNEL_META: Record<CampaignChannel, { icon: typeof Mail; color: string }> = {
  whatsapp: { icon: MessageCircle, color: "#1fa855" },
  sms: { icon: MessageSquare, color: "var(--info)" },
  email: { icon: Mail, color: "var(--ai)" },
};

export function CampaignChannelIcon({ channel, size = 28 }: { channel: CampaignChannel; size?: number }) {
  const m = CHANNEL_META[channel];
  const Icon = m.icon;
  return (
    <span className="inline-grid shrink-0 place-items-center rounded-lg" style={{ width: size, height: size, color: m.color, background: `color-mix(in srgb, ${m.color} 13%, transparent)` }}>
      <Icon className="size-[55%]" />
    </span>
  );
}

export const STATUS_TONE = { draft: "neutral", scheduled: "info", completed: "success" } as const;
export const campaignName = (c: Pick<CampaignItem, "name" | "nameAr">, locale: string) => (locale === "ar" && c.nameAr ? c.nameAr : c.name);

export function CampaignsView() {
  const { t, fmt, locale } = useI18n();
  const router = useRouter();
  const { data, isLoading, isError, refetch } = useCampaigns();
  const list = data ?? [];
  const now = Date.now();

  // KPIs over campaigns sent in the last 30 days
  const recent = list.filter((c) => c.results && c.sentAt && now - new Date(c.sentAt).getTime() < 30 * DAY);
  const sum = (k: "sent" | "delivered" | "booked") => recent.reduce((s, c) => s + (c.results?.[k] ?? 0), 0);
  const readable = recent.filter((c) => c.results?.read !== null);
  const sent = sum("sent");
  const delivered = sum("delivered");
  const readRate = readable.reduce((s, c) => s + (c.results?.delivered ?? 0), 0) ? (readable.reduce((s, c) => s + (c.results?.read ?? 0), 0) / readable.reduce((s, c) => s + (c.results?.delivered ?? 0), 0)) * 100 : 0;
  const booked = sum("booked");
  const scheduled = list.filter((c) => c.status === "scheduled").length;

  return (
    <div className="mx-auto max-w-[1440px] space-y-4 px-3 py-5 sm:px-5 lg:px-6">
      <PageHeader
        title={t("campaigns.title")}
        description={data ? t("campaigns.subtitle", { sent: fmt.number(recent.length), scheduled: fmt.number(scheduled) }) : undefined}
        actions={
          <Button variant="primary" asChild>
            <Link href="/campaigns/new">
              <Plus /> {t("campaigns.new")}
            </Link>
          </Button>
        }
      />

      <Card className="flex overflow-x-auto">
        {[
          [t("campaigns.kpis.sent"), fmt.number(sent)],
          [t("campaigns.kpis.delivered"), sent ? fmt.percent((delivered / sent) * 100, 0) : "—"],
          [t("campaigns.kpis.read"), readable.length ? fmt.percent(readRate, 0) : "—"],
          [t("campaigns.kpis.booked"), fmt.number(booked)],
          [t("campaigns.kpis.conversion"), sent ? fmt.percent((booked / sent) * 100, 1) : "—"],
        ].map(([label, value]) => (
          <div key={label} className="min-w-[150px] flex-1 border-e border-border px-4 py-3 last:border-e-0">
            <div className="truncate text-[12px] font-medium text-muted-foreground">{label}</div>
            <div className="mt-0.5 text-[20px] font-bold tabular">{isLoading ? <Skeleton className="h-6 w-16" /> : value}</div>
          </div>
        ))}
      </Card>

      <p className="flex items-start gap-2 rounded-lg border border-info/25 bg-info-soft px-3 py-2 text-[12.5px] text-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-info" /> {t("campaigns.simulated")}
      </p>

      <Card className="overflow-hidden">
        {isError ? (
          <ErrorState onRetry={() => refetch()} />
        ) : isLoading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : !list.length ? (
          <EmptyState icon={<Megaphone />} title={t("campaigns.empty")} hint={t("campaigns.emptyHint")} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{t("campaigns.columns.campaign")}</Th>
                <Th>{t("campaigns.columns.status")}</Th>
                <Th className="text-end">{t("campaigns.columns.audience")}</Th>
                <Th>{t("campaigns.columns.when")}</Th>
                <Th>{t("campaigns.columns.results")}</Th>
                <Th className="text-end">{t("campaigns.columns.conversion")}</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} onClick={() => router.push(`/campaigns/${c.id}`)} className="cursor-pointer transition-colors hover:bg-accent/50">
                  <Td>
                    <div className="flex items-center gap-3">
                      <CampaignChannelIcon channel={c.channel} />
                      <div className="min-w-0">
                        <div className="max-w-80 truncate font-semibold">{campaignName(c, locale)}</div>
                        <div className="text-[12px] text-muted-foreground">{t(`campaigns.channels.${c.channel}`)}</div>
                      </div>
                    </div>
                  </Td>
                  <Td>
                    <Badge tone={STATUS_TONE[c.status]}>{t(`campaigns.status.${c.status}`)}</Badge>
                  </Td>
                  <Td className="text-end tabular">{fmt.number(c.audienceSize)}</Td>
                  <Td className="text-muted-foreground">
                    {c.status === "completed" && c.sentAt
                      ? t("campaigns.sentOn", { when: fmt.dateShort(c.sentAt) })
                      : c.status === "scheduled" && c.scheduledAt
                        ? t("campaigns.scheduledFor", { when: `${fmt.dateShort(c.scheduledAt)} ${fmt.time(c.scheduledAt)}` })
                        : t("campaigns.createdOn", { when: fmt.relative(c.createdAt) })}
                  </Td>
                  <Td className="min-w-56">{c.results ? <MiniFunnel r={c.results} /> : <span className="text-subtle-foreground">—</span>}</Td>
                  <Td className="text-end font-semibold tabular">{c.results ? fmt.percent(c.results.conversionRate, 1) : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function MiniFunnel({ r }: { r: NonNullable<CampaignItem["results"]> }) {
  const { t, fmt } = useI18n();
  const steps = [
    { k: "delivered", v: r.delivered },
    { k: "read", v: r.read },
    { k: "booked", v: r.booked },
  ] as const;
  return (
    <div className="flex items-end gap-3">
      {steps.map((s) => (
        <div key={s.k} className="min-w-0">
          <div className={cn("text-[13px] font-semibold tabular", s.k === "booked" && "text-success")}>{s.v === null ? "—" : fmt.number(s.v)}</div>
          <div className="text-[11px] text-subtle-foreground">{t(`campaigns.funnel.${s.k}`)}</div>
        </div>
      ))}
    </div>
  );
}

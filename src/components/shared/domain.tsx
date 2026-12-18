"use client";

import * as React from "react";
import { Footprints, Globe, MessageCircle, Search, Send, Share2, UserPlus } from "lucide-react";
import type { AppointmentStatus, Channel, ConversationState, LeadSource, PatientStatus, PipelineStage, Priority } from "@/types";
import { Badge } from "@/components/ui/display";
import { Avatar, Tooltip } from "@/components/ui/primitives";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

/* ---------------- Brand-ish channel marks (no logos; colored glyphs) ---------------- */
const SOURCE_META: Record<LeadSource, { color: string; icon: React.ComponentType<{ className?: string }> }> = {
  whatsapp: { color: "#1f9d55", icon: MessageCircle },
  instagram: { color: "#d62976", icon: CameraGlyph },
  facebook: { color: "#1877f2", icon: Share2 },
  website: { color: "#5b6170", icon: Globe },
  google: { color: "#e3891b", icon: Search },
  referral: { color: "#7c5cdb", icon: UserPlus },
  walk_in: { color: "#ca3433", icon: Footprints },
};
const CHANNEL_META: Record<Channel, { color: string; icon: React.ComponentType<{ className?: string }> }> = {
  whatsapp: SOURCE_META.whatsapp,
  instagram: SOURCE_META.instagram,
  messenger: { color: "#0a7cff", icon: Send },
  website: SOURCE_META.website,
};

function CameraGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
    </svg>
  );
}

export function SourceIcon({ source, size = 18, className }: { source: LeadSource; size?: number; className?: string }) {
  const m = SOURCE_META[source];
  const Icon = m.icon;
  return (
    <span className={cn("inline-grid shrink-0 place-items-center rounded-[5px]", className)} style={{ width: size, height: size, color: m.color, background: `color-mix(in srgb, ${m.color} 13%, transparent)` }}>
      <Icon className="size-[62%]" />
    </span>
  );
}

export function ChannelIcon({ channel, size = 18, className }: { channel: Channel; size?: number; className?: string }) {
  const m = CHANNEL_META[channel];
  const Icon = m.icon;
  return (
    <span className={cn("inline-grid shrink-0 place-items-center rounded-full", className)} style={{ width: size, height: size, color: "#fff", background: m.color }}>
      <Icon className="size-[58%]" />
    </span>
  );
}

export function SourceLabel({ source, className }: { source: LeadSource; className?: string }) {
  const { t } = useI18n();
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[12.5px] text-foreground", className)}>
      <SourceIcon source={source} size={16} />
      {t(`sources.${source}`)}
    </span>
  );
}

/* ---------------- Status badges ---------------- */
type Tone = React.ComponentProps<typeof Badge>["tone"];

const STAGE_TONE: Record<PipelineStage | "lost", Tone> = {
  new: "info",
  contacted: "neutral",
  qualified: "outline",
  booking_requested: "warning",
  booked: "ai",
  converted: "success",
  lost: "danger",
};
export function StageBadge({ stage }: { stage: PipelineStage | "lost" }) {
  const { t } = useI18n();
  return (
    <Badge tone={STAGE_TONE[stage]} dot>
      {t(`stages.${stage}`)}
    </Badge>
  );
}

const APPT_TONE: Record<AppointmentStatus, Tone> = {
  requested: "outline",
  pending: "warning",
  confirmed: "info",
  arrived: "info",
  in_progress: "ai",
  completed: "success",
  cancelled: "neutral",
  no_show: "danger",
};
export function AppointmentStatusBadge({ status }: { status: AppointmentStatus }) {
  const { t } = useI18n();
  return <Badge tone={APPT_TONE[status]}>{t(`apptStatus.${status}`)}</Badge>;
}
export const apptStatusColor: Record<AppointmentStatus, string> = {
  requested: "var(--border-strong)",
  pending: "var(--warning)",
  confirmed: "var(--info)",
  arrived: "var(--info)",
  in_progress: "var(--ai)",
  completed: "var(--success)",
  cancelled: "var(--subtle-foreground)",
  no_show: "var(--danger)",
};

const PATIENT_TONE: Record<PatientStatus, Tone> = { new: "info", active: "success", inactive: "neutral", vip: "ai" };
export function PatientStatusBadge({ status }: { status: PatientStatus }) {
  const { t } = useI18n();
  return <Badge tone={PATIENT_TONE[status]}>{t(`patientStatus.${status}`)}</Badge>;
}

const CONV_TONE: Record<ConversationState, Tone> = { ai_pending: "ai", waiting_patient: "neutral", waiting_staff: "warning", resolved: "success" };
export function ConversationStateBadge({ state }: { state: ConversationState }) {
  const { t } = useI18n();
  return <Badge tone={CONV_TONE[state]}>{t(`convState.${state}`)}</Badge>;
}

/** Priority as a compact bar glyph (Linear-style) */
export function PriorityIcon({ priority, withLabel }: { priority: Priority; withLabel?: boolean }) {
  const { t } = useI18n();
  const level = { low: 1, medium: 2, high: 3, urgent: 4 }[priority];
  const glyph =
    priority === "urgent" ? (
      <span className="grid size-3.5 place-items-center rounded-[3px] bg-danger text-[9px] leading-none font-bold text-white">!</span>
    ) : (
      <span className="flex h-3 items-end gap-[2px]">
        {[1, 2, 3].map((i) => (
          <span key={i} className={cn("w-[3px] rounded-[1px]", i <= level ? "bg-foreground/70" : "bg-border-strong")} style={{ height: 4 + i * 3 }} />
        ))}
      </span>
    );
  return (
    <Tooltip content={t(`priority.${priority}`)} disabled={withLabel}>
      <span className="inline-flex items-center gap-1.5 text-[12.5px]">
        {glyph}
        {withLabel && t(`priority.${priority}`)}
      </span>
    </Tooltip>
  );
}

/* ---------------- Staff chip ---------------- */
export function PersonChip({ name, hue, size = 20, muted }: { name: string; hue?: number; size?: number; muted?: boolean }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5 text-[12.5px]", muted && "text-muted-foreground")}>
      <Avatar name={name} hue={hue} size={size} />
      <span className="truncate">{name}</span>
    </span>
  );
}

/* ---------------- Change indicator ---------------- */
export function Delta({ value, lowerIsBetter, unit = "%", className }: { value: number | null; lowerIsBetter?: boolean; unit?: string; className?: string }) {
  const { fmt } = useI18n();
  if (value === null || !Number.isFinite(value)) return <span className={cn("text-[11.5px] text-subtle-foreground", className)}>—</span>;
  const rounded = Math.round(value * 10) / 10;
  const up = rounded > 0;
  const flat = rounded === 0;
  const good = flat ? null : lowerIsBetter ? !up : up;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded px-1 text-[11.5px] font-medium tabular",
        good === null ? "bg-muted text-muted-foreground" : good ? "bg-success-soft text-success" : "bg-danger-soft text-danger",
        className,
      )}
    >
      <span aria-hidden>{flat ? "•" : up ? "↑" : "↓"}</span>
      <span dir="ltr">
        {fmt.decimal(Math.abs(rounded))}
        {unit}
      </span>
    </span>
  );
}

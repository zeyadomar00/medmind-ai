"use client";

import * as React from "react";
import { toast } from "sonner";
import { Star } from "lucide-react";
import type { ID } from "@/types";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useRateAppointment } from "@/features/patients/api";

/** Five-star post-visit rating. Read-only unless `editable`; clicking the current value clears it. */
export function RatingInput({ appointmentId, value, editable = true, size = 18 }: { appointmentId: ID; value: number | null | undefined; editable?: boolean; size?: number }) {
  const { t } = useI18n();
  const rate = useRateAppointment();
  const [hover, setHover] = React.useState<number | null>(null);
  // Callers often hold a snapshot of the appointment, so track the saved value locally
  const [current, setCurrent] = React.useState<number | null>(value ?? null);
  React.useEffect(() => setCurrent(value ?? null), [value, appointmentId]);
  const shown = hover ?? current ?? 0;
  const set = async (n: number) => {
    const next = n === current ? null : n;
    try {
      await rate.mutateAsync({ id: appointmentId, rating: next });
      setCurrent(next);
      toast.success(t("patients.profile.ratingSaved"));
    } catch {
      toast.error(t("common.errorTitle"));
    }
  };
  return (
    <div className="inline-flex items-center gap-0.5" role={editable ? "radiogroup" : undefined} aria-label={t("patients.profile.rate")} onMouseLeave={() => setHover(null)}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= shown;
        const star = <Star style={{ width: size, height: size }} className={cn("transition-colors", on ? "fill-warning text-warning" : "text-border-strong")} />;
        return editable ? (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={current === n}
            aria-label={t("patients.profile.rated", { n })}
            disabled={rate.isPending}
            onMouseEnter={() => setHover(n)}
            onClick={() => set(n)}
            className="rounded-sm p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            {star}
          </button>
        ) : (
          <span key={n} className="p-px">
            {star}
          </span>
        );
      })}
    </div>
  );
}

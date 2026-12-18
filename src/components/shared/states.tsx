"use client";

import * as React from "react";
import { AlertTriangle, Inbox, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export function EmptyState({ icon, title, hint, action, className, compact }: { icon?: React.ReactNode; title: string; hint?: string; action?: React.ReactNode; className?: string; compact?: boolean }) {
  return (
    <div className={cn("flex flex-col items-center justify-center text-center", compact ? "gap-1.5 py-6" : "gap-2 py-12", className)}>
      <div className={cn("grid place-items-center rounded-lg border border-dashed border-border-strong text-subtle-foreground", compact ? "size-8 [&_svg]:size-4" : "size-10 [&_svg]:size-5")}>{icon ?? <Inbox />}</div>
      <p className="text-[13px] font-medium text-foreground">{title}</p>
      {hint && <p className="max-w-xs text-[12px] text-muted-foreground">{hint}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

export function ErrorState({ onRetry, className }: { onRetry?: () => void; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 py-10 text-center", className)}>
      <div className="grid size-10 place-items-center rounded-lg bg-danger-soft text-danger">
        <AlertTriangle className="size-5" />
      </div>
      <p className="text-[13px] font-medium">{t("common.errorTitle")}</p>
      <p className="text-[12px] text-muted-foreground">{t("common.errorHint")}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry} className="mt-1">
          <RotateCw /> {t("common.retry")}
        </Button>
      )}
    </div>
  );
}

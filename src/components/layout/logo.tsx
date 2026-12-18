import { cn } from "@/lib/utils";

/** MedMind mark: a rounded tile with a stylised pulse forming an "M" */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={cn("shrink-0", className)} aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--primary)" />
      <path d="M6.5 18.5h4l2.2-7 3.3 11 3.3-11 2.2 7h4" fill="none" stroke="var(--primary-foreground)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

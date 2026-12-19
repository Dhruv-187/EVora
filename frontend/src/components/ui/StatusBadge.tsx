import React from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";

export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "critical";

const TONE_MAP: Record<BadgeTone, string> = {
  neutral: "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]",
  brand: "border-[#b6ded8] bg-[var(--brand-selected)] text-[var(--brand-action)]",
  success: "border-[#b6ded8] bg-[var(--status-success-surface)] text-[var(--status-success-text)]",
  warning: "border-[#f3d19e] bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]",
  critical: "border-[#f5c2bf] bg-[var(--status-critical-surface)] text-[var(--status-critical-text)]",
};

/** Status pill pairing clear text and an icon so color is never the sole indicator. */
export function StatusBadge({
  tone = "neutral",
  children,
  showIcon = true,
  className = "",
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  showIcon?: boolean;
  className?: string;
}) {
  const Icon =
    tone === "critical"
      ? AlertCircle
      : tone === "warning"
      ? AlertTriangle
      : tone === "success" || tone === "brand"
      ? CheckCircle2
      : Info;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-[12px] font-semibold leading-none ${TONE_MAP[tone]} ${className}`}
    >
      {showIcon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <span>{children}</span>
    </span>
  );
}

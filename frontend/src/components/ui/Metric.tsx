import React from "react";

export interface MetricProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "default" | "brand" | "critical" | "warning" | "success";
  compact?: boolean;
}

const VALUE_TONE: Record<NonNullable<MetricProps["tone"]>, string> = {
  default: "text-[var(--text-primary)]",
  brand: "text-[var(--brand-action)]",
  critical: "text-[var(--status-critical-text)]",
  warning: "text-[var(--status-warning-text)]",
  success: "text-[var(--status-success-text)]",
};

/** Tabular-numeral KPI metric card / row cell with optional scope hint. */
export function Metric({
  label,
  value,
  hint,
  tone = "default",
  compact = false,
}: MetricProps) {
  return (
    <div
      className={`rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] ${
        compact ? "p-3" : "p-4"
      }`}
    >
      <div className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</div>
      <div
        className={`mt-1 font-bold leading-tight tracking-[-0.02em] tabular-nums ${
          compact ? "text-[22px]" : "text-[26px]"
        } ${VALUE_TONE[tone]}`}
      >
        {value}
      </div>
      {hint && <div className="mt-1 text-[12px] text-[var(--text-muted)]">{hint}</div>}
    </div>
  );
}

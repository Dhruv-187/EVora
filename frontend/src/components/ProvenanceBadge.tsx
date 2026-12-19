import type { ProvenanceSource } from "../types/voltguard";

const PROVENANCE_META: Record<
  ProvenanceSource,
  { bg: string; text: string; border: string; tooltip: string }
> = {
  Measured: {
    bg: "bg-[#ecfdf3]",
    text: "text-[#067647]",
    border: "border-[#abefc6]",
    tooltip: "Recorded value from hardware or verified telemetry dataset.",
  },
  "Measured SOH": {
    bg: "bg-[#ecfdf3]",
    text: "text-[#067647]",
    border: "border-[#abefc6]",
    tooltip: "Battery State of Health verified via diagnostic capacity/impedance measurement.",
  },
  "Estimated SOH": {
    bg: "bg-[#fffaeb]",
    text: "text-[#92400e]",
    border: "border-[#fedf89]",
    tooltip: "Modeled lithium-ion aging degradation estimate; not a cell-level physical test.",
  },
  "Historical Replay": {
    bg: "bg-[#f8fafc]",
    text: "text-[#0f1f2b]",
    border: "border-[#e3e8ed]",
    tooltip: "Replayed historical log timestamps; not real-time vehicle tracking.",
  },
  "Predicted — ML": {
    bg: "bg-[#eaf6f3]",
    text: "text-[#087f7b]",
    border: "border-[#b2ddda]",
    tooltip: "Predicted by trained EVora ML energy model within calibration/training bounds.",
  },
  "Conformal Upper Bound": {
    bg: "bg-[#eff4ff]",
    text: "text-[#1d4ed8]",
    border: "border-[#c7d7fe]",
    tooltip: "Split-Conformal Quantile XGBoost conservative upper energy bound.",
  },
  "Predicted — Vehicle History": {
    bg: "bg-[#f8fafc]",
    text: "text-[#0f1f2b]",
    border: "border-[#e3e8ed]",
    tooltip: "Derived from >= 5 historical operating intervals for that specific truck.",
  },
  "Predicted — Physics": {
    bg: "bg-[#f8fafc]",
    text: "text-[#0f1f2b]",
    border: "border-[#e3e8ed]",
    tooltip: "Deterministic mathematical consumption fallback when ML model does not apply.",
  },
  Listed: {
    bg: "bg-[#f8fafc]",
    text: "text-[#0f1f2b]",
    border: "border-[#e3e8ed]",
    tooltip: "Static directory listing (Open Charge Map); does not confirm live bay occupancy.",
  },
  "Live — OCPI": {
    bg: "bg-[#e8f6f5]",
    text: "text-[#087f7b]",
    border: "border-[#b5e4e1]",
    tooltip: "Verified real-time connector availability from a live OCPI 2.2.1 feed.",
  },
  "Estimated Route": {
    bg: "bg-[#fffbeb]",
    text: "text-[#925009]",
    border: "border-[#fde68a]",
    tooltip: "Heuristic/estimated geometry or road time — not verified turn-by-turn navigation.",
  },
  "Estimated Charging": {
    bg: "bg-[#fffbeb]",
    text: "text-[#925009]",
    border: "border-[#fde68a]",
    tooltip: "Modeled CC-CV taper & efficiency estimate — not an active charger reservation.",
  },
  Simulated: {
    bg: "bg-[#e8f6f5]",
    text: "text-[#087f7b]",
    border: "border-[#b5e4e1]",
    tooltip: "What-if simulation scenario isolated to the workspace; no physical dispatch occurs.",
  },
  "Scenario Assumption": {
    bg: "bg-[#fffbeb]",
    text: "text-[#925009]",
    border: "border-[#fde68a]",
    tooltip: "User-entered planning assumption (e.g., assumed SOH), not a measured diagnostic.",
  },
  Unverified: {
    bg: "bg-[#fef2f2]",
    text: "text-[#b42318]",
    border: "border-[#fecaca]",
    tooltip: "Extrapolated outside training bounds or missing safety verification.",
  },
  Unavailable: {
    bg: "bg-[#f8fafc]",
    text: "text-[#5b6b78]",
    border: "border-[#e3e8ed]",
    tooltip: "Required dataset or live feed is not attached or missing for this entity.",
  },
};

export function ProvenanceBadge({
  source,
  compact = false,
  className = "",
}: {
  source: ProvenanceSource;
  compact?: boolean;
  className?: string;
}) {
  const style = PROVENANCE_META[source] ?? PROVENANCE_META.Unavailable;
  return (
    <span
      title={style.tooltip}
      className={`inline-flex items-center rounded-[6px] border font-medium whitespace-nowrap ${
        compact ? "px-[6px] py-[2px] text-[11px] leading-[14px]" : "px-[8px] py-[2px] text-[12px] leading-[18px]"
      } ${style.bg} ${style.text} ${style.border} ${className}`}
    >
      {source}
    </span>
  );
}

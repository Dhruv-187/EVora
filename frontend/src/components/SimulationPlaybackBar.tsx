import {
  BookmarkPlus,
  Crosshair,
  GitCompare,
  History,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { ProvenanceBadge } from "./ProvenanceBadge";
import type { SavedSimulationRun } from "../utils/pathReplay";

export type PlaybackSpeed = 1 | 2 | 4 | 8;

export interface SimulationPlaybackBarProps {
  disabled: boolean;
  isPlaying: boolean;
  progress: number; // 0..1
  speed: PlaybackSpeed;
  followVehicle: boolean;
  followInterrupted?: boolean;
  showComparisonLayer: boolean;
  hasPreviousComparison: boolean;
  // Telemetry strip fields
  vehicleLabel: string;
  socPct: number;
  distanceCoveredKm: number;
  totalDistanceKm: number;
  elapsedTimeMin: number;
  totalDurationMin: number;
  speedKmh?: number;
  operationalStatus: string;
  provenanceLabel?: "Simulated Replay" | "Historical Replay";
  // Saved runs
  savedRuns: SavedSimulationRun[];
  selectedSavedRunId: string;
  activeSavedRun: SavedSimulationRun | null;
  onPlay: () => void;
  onPause: () => void;
  onReplayFromStart: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onScrub: (nextProgress: number) => void;
  onChangeSpeed: (nextSpeed: PlaybackSpeed) => void;
  onToggleFollow: () => void;
  onToggleComparisonLayer: () => void;
  onSaveRun: () => void;
  onSelectSavedRunId: (runId: string) => void;
  onReplaySavedRun: (runId: string) => void;
  onExitSavedReplay: () => void;
}

const SPEEDS: PlaybackSpeed[] = [1, 2, 4, 8];

export function SimulationPlaybackBar({
  disabled,
  isPlaying,
  progress,
  speed,
  followVehicle,
  followInterrupted = false,
  showComparisonLayer,
  hasPreviousComparison,
  vehicleLabel,
  socPct,
  distanceCoveredKm,
  totalDistanceKm,
  elapsedTimeMin,
  totalDurationMin,
  speedKmh,
  operationalStatus,
  provenanceLabel = "Simulated Replay",
  savedRuns,
  selectedSavedRunId,
  activeSavedRun,
  onPlay,
  onPause,
  onReplayFromStart,
  onStepBack,
  onStepForward,
  onScrub,
  onChangeSpeed,
  onToggleFollow,
  onToggleComparisonLayer,
  onSaveRun,
  onSelectSavedRunId,
  onReplaySavedRun,
  onExitSavedReplay,
}: SimulationPlaybackBarProps) {
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  const statusTone = operationalStatus.startsWith("Reserve Breach")
    ? "border-red-300 bg-[var(--status-critical-surface)] text-[var(--status-critical-text)]"
    : operationalStatus.startsWith("Charging at")
    ? "border-purple-300 bg-purple-50 text-purple-800"
    : operationalStatus === "Completed"
    ? "border-teal-300 bg-[var(--brand-selected)] text-[var(--brand-action)]"
    : "border-[var(--border-subtle)] bg-white text-[var(--text-primary)]";

  return (
    <div
      className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3"
      aria-label="Simulation playback and telemetry bar"
    >
      {/* Active Saved Replay Banner */}
      {activeSavedRun && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-3 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5 font-medium text-[var(--text-primary)]">
            <History className="h-3.5 w-3.5 text-[var(--brand-action)]" />
            <span>
              Replaying Saved Run: <strong>{activeSavedRun.label}</strong> ({activeSavedRun.timestamp})
            </span>
            <span className="text-[var(--text-secondary)]">
              · Live scenario &amp; custody state unchanged
            </span>
          </div>
          <button
            type="button"
            onClick={onExitSavedReplay}
            className="inline-flex min-h-[28px] items-center gap-1 rounded border border-[var(--brand-action)] bg-white px-2 text-[11px] font-semibold text-[var(--brand-action)] hover:bg-teal-50"
          >
            <X className="h-3 w-3" /> Exit Saved Replay
          </button>
        </div>
      )}

      {/* Row 1: Primary Playback, Speed, Follow & Run History Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {isPlaying ? (
            <button
              type="button"
              onClick={onPause}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--status-warning)] bg-[var(--status-warning-surface)] px-3 text-[12px] font-semibold text-[var(--status-warning-text)] sm:min-h-[34px]"
              aria-label="Pause simulation"
            >
              <Pause className="h-3.5 w-3.5" /> Pause
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled}
              onClick={onPlay}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-50 sm:min-h-[34px]"
              aria-label="Play simulation"
            >
              <Play className="h-3.5 w-3.5" /> Play Simulation
            </button>
          )}

          <button
            type="button"
            disabled={disabled}
            onClick={onReplayFromStart}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 sm:min-h-[34px]"
            aria-label="Replay from start"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Replay
          </button>

          <button
            type="button"
            disabled={disabled || progress <= 0}
            onClick={onStepBack}
            title="Step back 5%"
            aria-label="Step back 5 percent"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border border-[var(--border-strong)] bg-white px-2 text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 sm:min-h-[34px] sm:min-w-[34px]"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={disabled || progress >= 1}
            onClick={onStepForward}
            title="Step forward 5%"
            aria-label="Step forward 5 percent"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] border border-[var(--border-strong)] bg-white px-2 text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45 sm:min-h-[34px] sm:min-w-[34px]"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Speed Multiplier */}
          <div
            className="inline-flex items-center rounded-[6px] border border-[var(--border-subtle)] bg-white p-0.5"
            role="group"
            aria-label="Playback speed"
          >
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                disabled={disabled}
                onClick={() => onChangeSpeed(s)}
                aria-pressed={speed === s}
                className={`min-h-[38px] rounded px-2 text-[11px] font-semibold tabular-nums disabled:opacity-45 sm:min-h-[28px] ${
                  speed === s
                    ? "bg-[var(--brand-action)] text-white"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          {/* Follow Vehicle Toggle */}
          <button
            type="button"
            disabled={disabled}
            onClick={onToggleFollow}
            aria-pressed={followVehicle}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border px-2.5 text-[11px] font-semibold disabled:opacity-45 sm:min-h-[34px] ${
              followVehicle
                ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                : followInterrupted
                ? "border-[var(--status-warning)] bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]"
                : "border-[var(--border-strong)] bg-white text-[var(--text-secondary)]"
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            {followVehicle ? "Following Vehicle" : followInterrupted ? "Resume Follow" : "Follow Vehicle"}
          </button>

          {/* Optional Ghost Route Comparison Toggle */}
          {hasPreviousComparison && (
            <button
              type="button"
              onClick={onToggleComparisonLayer}
              aria-pressed={showComparisonLayer}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-[6px] border px-2.5 text-[11px] font-semibold sm:min-h-[34px] ${
                showComparisonLayer
                  ? "border-slate-500 bg-slate-100 text-slate-800"
                  : "border-[var(--border-strong)] bg-white text-[var(--text-secondary)]"
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              Compare Previous
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Interactive Timeline Scrubber */}
      <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
        <span className="w-10 shrink-0 text-[11px] font-semibold tabular-nums text-[var(--text-primary)]">
          {pct}%
        </span>
        <input
          type="range"
          min={0}
          max={1000}
          step={5}
          disabled={disabled}
          value={Math.round(Math.max(0, Math.min(1, progress)) * 1000)}
          onChange={(e) => onScrub(Number(e.target.value) / 1000)}
          aria-label="Simulation timeline scrubber"
          className="h-7 w-full cursor-pointer accent-[#087F7B] disabled:cursor-not-allowed disabled:opacity-50 sm:h-5"
        />
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-[var(--text-secondary)]">
          {elapsedTimeMin.toFixed(1)} / {totalDurationMin.toFixed(1)} sim min
        </span>
      </div>

      {/* Row 3: Compact Simulated Telemetry Strip */}
      <div className="grid grid-cols-2 gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-white px-3 py-2 text-[11px] sm:grid-cols-3 lg:flex lg:flex-wrap lg:items-center lg:justify-between">
        <div className="flex items-center gap-1.5">
          <ProvenanceBadge
            source={provenanceLabel === "Historical Replay" ? "Historical Replay" : "Simulated"}
            compact
          />
          <span className="font-semibold text-[var(--text-primary)]">{vehicleLabel}</span>
        </div>

        <div className="tabular-nums text-[var(--text-secondary)]">
          Est. SOC:{" "}
          <strong className="text-[var(--text-primary)]">{socPct.toFixed(1)}%</strong>
        </div>

        <div className="tabular-nums text-[var(--text-secondary)]">
          Distance:{" "}
          <strong className="text-[var(--text-primary)]">
            {distanceCoveredKm.toFixed(2)} / {totalDistanceKm.toFixed(2)} km
          </strong>
        </div>

        <div className="tabular-nums text-[var(--text-secondary)]">
          Sim Speed:{" "}
          <strong className="text-[var(--text-primary)]">
            {speedKmh != null && Number.isFinite(speedKmh) ? `${Math.round(speedKmh)} km/h` : "Unavailable"}
          </strong>
        </div>

        <div className="col-span-2 flex items-center sm:col-span-1">
          <span className={`inline-flex rounded border px-2 py-0.5 font-semibold ${statusTone}`}>
            {operationalStatus}
          </span>
        </div>
      </div>

      {/* Row 4: Compact Save & Saved Run Replay Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={disabled || Boolean(activeSavedRun)}
            onClick={onSaveRun}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 font-semibold text-[var(--text-primary)] hover:bg-[var(--brand-selected)] disabled:opacity-45 sm:min-h-[30px]"
          >
            <BookmarkPlus className="h-3.5 w-3.5 text-[var(--brand-action)]" />
            Save Run
          </button>

          {savedRuns.length > 0 && (
            <>
              <select
                value={selectedSavedRunId}
                onChange={(e) => onSelectSavedRunId(e.target.value)}
                aria-label="Saved simulation runs"
                className="min-h-[38px] max-w-[240px] rounded-[6px] border border-[var(--border-subtle)] bg-white px-2 text-[11px] font-medium text-[var(--text-primary)] sm:min-h-[30px]"
              >
                {savedRuns.map((r) => (
                  <option key={r.runId} value={r.runId}>
                    {r.scenarioType}: {r.label} ({r.timestamp})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedSavedRunId}
                onClick={() => onReplaySavedRun(selectedSavedRunId)}
                className="inline-flex min-h-[38px] items-center gap-1 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-2.5 font-semibold text-[var(--brand-action)] hover:bg-[#d8efed] disabled:opacity-45 sm:min-h-[30px]"
              >
                <History className="h-3.5 w-3.5" />
                Replay Saved Path
              </button>
            </>
          )}
        </div>

        <span className="text-[var(--text-muted)]">
          Simulated telemetry only — never live GPS tracking
        </span>
      </div>
    </div>
  );
}

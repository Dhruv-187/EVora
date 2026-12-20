import { AlertTriangle, ArrowRight, CheckCircle2, Clock, QrCode, RefreshCw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { ErrorState } from "../../components/ui/ErrorState";
import { Sheet } from "../../components/ui/Sheet";
import { StatusBadge } from "../../components/ui/StatusBadge";
import type { ChargerIncidentReport } from "./types";

export interface IncidentDrawerProps {
  open: boolean;
  onClose: () => void;
  reports: ChargerIncidentReport[];
  apiError: string | null;
  onRetryBackend?: () => void;
  onResolveIncident: (eventId: string) => void;
}

/**
 * Prioritized Fleet Manager drawer displaying QR/field charger incident reports
 * separately from verified OCPI feeds and routing directly into Continuity recovery.
 */
export function IncidentDrawer({
  open,
  onClose,
  reports,
  apiError,
  onRetryBackend,
  onResolveIncident,
}: IncidentDrawerProps) {
  const navigate = useNavigate();

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Field Charger Incident Queue"
      subtitle="Driver-reported disruptions (distinct from verified OCPI telemetry). Scenario reports expire automatically after 30 min."
      wide
    >
      <div className="space-y-3">
        {apiError && (
          <ErrorState
            title="Backend outage simulation warning"
            message={apiError}
            onRetry={onRetryBackend}
          />
        )}

        {reports.length === 0 ? (
          <div className="rounded-[8px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-secondary)] p-6 text-center text-[13px] text-[var(--text-secondary)]">
            No active charger incidents reported in this scenario yet. Use Driver Mode → Scan →
            EVORA:CHARGER:CS-12 to report an outage.
          </div>
        ) : (
          <div className="space-y-2.5">
            {reports.map((r) => {
              const isFailed = r.eventType === "failed";
              const isQueue = r.eventType === "queue_delay";
              return (
                <div
                  key={r.eventId}
                  className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                          {r.stationName}
                        </span>
                        <StatusBadge
                          tone={
                            r.status === "resolved"
                              ? "success"
                              : isFailed
                              ? "critical"
                              : isQueue
                              ? "warning"
                              : "brand"
                          }
                        >
                          {r.status === "resolved"
                            ? "Resolved"
                            : isFailed
                            ? "Driver-reported unavailable · simulated"
                            : isQueue
                            ? `Queue delay · +${r.queueDelayMin ?? 25} min`
                            : "Driver-reported working · OCPI unverified"}
                        </StatusBadge>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-[12px] text-[var(--text-secondary)]">
                        <span className="inline-flex items-center gap-1">
                          <QrCode className="h-3.5 w-3.5 text-[var(--brand-action)]" />
                          {r.sourceMethod.replace("_", " ")} · {r.driverId} ({r.driverName})
                        </span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Clock className="h-3.5 w-3.5" />
                          Observed {r.observedAtIst} · Expires {r.expiresAtIst}
                        </span>
                      </div>
                      {r.note && (
                        <p className="text-[12px] text-[var(--text-primary)]">Note: {r.note}</p>
                      )}
                      <div className="text-[11px] text-[var(--text-muted)]">
                        Event ID: {r.eventId} · Scenario: {r.scenarioId} · Revision #{r.revision}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {r.status === "active" && (isFailed || isQueue) && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            navigate("/resilience?view=continuity");
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                        >
                          Review recovery
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {r.status === "active" && (
                        <button
                          type="button"
                          onClick={() => onResolveIncident(r.eventId)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-slate-50"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Dismiss
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-start gap-2 rounded-[8px] border border-[#f3d19e] bg-[var(--status-warning-surface)] px-3 py-2.5 text-[12px] text-[var(--status-warning-text)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Driver QR verification confirms station ID match and field observation only. It never
            upgrades unverified public OCM listings to verified live OCPI availability.
          </span>
        </div>

        {onRetryBackend && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onRetryBackend}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-white px-3 text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-sync backend simulation
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

import { useNavigate } from "react-router-dom";
import { Battery, ExternalLink, MapPin, ShieldAlert, X, Zap } from "lucide-react";
import { useAppState } from "../context/AppStateContext";
import { ProvenanceBadge } from "./ProvenanceBadge";

export function VehicleInspectionDrawer() {
  const navigate = useNavigate();
  const {
    selectedVehicle,
    vehicleDrawerOpen,
    setVehicleDrawerOpen,
    setActiveModal,
    diversionApprovedToCs09,
    recoveryPlanApplied,
  } = useAppState();

  if (!vehicleDrawerOpen) return null;

  const isEv07 = selectedVehicle.vehicle_id === "EV-07";

  return (
    <div className="fixed inset-y-0 right-0 z-[1150] flex w-full max-w-[390px] flex-col border-l border-[var(--border-subtle)] bg-[var(--surface-card)] shadow-2xl">
      <div className="flex items-start justify-between border-b border-[var(--border-subtle)] px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[19px] font-semibold text-[var(--text-primary)]">
              {selectedVehicle.vehicle_id}
            </span>
            <span className="text-[13px] text-[var(--text-secondary)]">
              · {selectedVehicle.model}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <ProvenanceBadge source="Simulated" compact />
            <span className="text-[11px] text-[var(--text-secondary)]">
              Driver: {selectedVehicle.driver}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setVehicleDrawerOpen(false)}
          className="rounded-[6px] border border-[var(--border-subtle)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
          aria-label="Close drawer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5 text-[13px]">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <Battery className="h-3.5 w-3.5" />
              Current SOC
            </div>
            <div className="mt-1 text-[22px] font-semibold tabular-nums text-[var(--text-primary)]">
              {selectedVehicle.soc_pct}%
            </div>
          </div>
          <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">Measured SOH</div>
            <div className="mt-1 text-[14px] font-semibold text-[var(--text-primary)]">
              {selectedVehicle.soh_measured_pct != null
                ? `${selectedVehicle.soh_measured_pct}%`
                : "Not measured"}
            </div>
            <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
              Assumption: {selectedVehicle.soh_scenario_assumption_pct}%
            </div>
          </div>
        </div>

        <div className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] p-3.5">
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Current assignment</span>
            <span className="font-medium text-[var(--text-primary)]">
              {selectedVehicle.current_assignment}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Estimated ETA (IST)</span>
            <span className="font-medium tabular-nums text-[var(--text-primary)]">
              {selectedVehicle.eta_ist}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Pack / Connectors</span>
            <span className="font-medium text-[var(--text-primary)]">
              {selectedVehicle.battery_capacity_kwh} kWh ·{" "}
              {selectedVehicle.supported_connectors.join(", ")}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[var(--text-secondary)]">Planned / Backup station</span>
            <span className="font-medium text-[var(--brand-action)]">
              {selectedVehicle.primary_station_id ?? "None"} /{" "}
              {selectedVehicle.backup_station_ids?.join(", ") || "—"}
            </span>
          </div>
        </div>

        {isEv07 && (
          <div
            className={`rounded-[8px] border p-3.5 ${
              recoveryPlanApplied
                ? "border-teal-200 bg-[var(--brand-selected)]"
                : diversionApprovedToCs09
                ? "border-teal-200 bg-[var(--brand-selected)]"
                : "border-red-200 bg-[var(--status-critical-surface)]"
            }`}
          >
            <div className="flex items-center gap-1.5 text-[12px] font-semibold">
              <ShieldAlert className="h-4 w-4 text-[var(--status-critical)]" />
              <span>
                {recoveryPlanApplied
                  ? "Local CS-12 outage recovery applied via CS-19"
                  : diversionApprovedToCs09
                  ? "Local CS-09 diversion recorded (+6 min)"
                  : "Critical Reserve Risk · Order #1024 to MIHAN"}
              </span>
            </div>
            <p className="mt-1.5 text-[12px] leading-[17px] text-[var(--text-secondary)]">
              Without charging diversion, projected MIHAN arrival SOC is <strong>6%</strong> (below 10% reserve floor). Diverting via CS-09 or applying CS-19 recovery lifts projected arrival reserve to <strong>14%</strong>.
            </p>
          </div>
        )}

        <div className="space-y-2 pt-2">
          <button
            type="button"
            onClick={() => {
              setVehicleDrawerOpen(false);
              navigate("/fleet");
            }}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-[6px] bg-[var(--brand-action)] px-3 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)]"
          >
            <Zap className="h-3.5 w-3.5" />
            Open Battery Intelligence ({selectedVehicle.vehicle_id})
          </button>

          {isEv07 && (
            <button
              type="button"
              onClick={() => {
                setVehicleDrawerOpen(false);
                setActiveModal("route-comparison");
              }}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
            >
              <MapPin className="h-3.5 w-3.5" />
              Compare Route vs CS-09 Detour
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setVehicleDrawerOpen(false);
              navigate("/dispatch");
            }}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open in Dispatch Planning
          </button>
        </div>
      </div>
    </div>
  );
}

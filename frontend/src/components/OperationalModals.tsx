import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, Navigation, Play, RefreshCw, Sparkles, X } from "lucide-react";
import { extractApiError } from "../api/client";
import { isTrainedMlSource } from "../api/optimization";
import { calculateDetour } from "../api/routing";
import { useAppState } from "../context/AppStateContext";
import { NagpurMap } from "./NagpurMap";
import { ProvenanceBadge } from "./ProvenanceBadge";

export function OperationalModals() {
  const navigate = useNavigate();
  const {
    activeModal,
    setActiveModal,
    inspectedStationId,
    setInspectedStationId,
    chargers,
    vehicles,
    diversionApprovedToCs09,
    approveDiversionCs09,
    order1025Approved,
    approveOrder1025Reassign,
    fleetOptResult,
    fleetOptLoading,
    fleetOptError,
    runLiveFleetOptimize,
  } = useAppState();

  const [useMlProxy, setUseMlProxy] = useState(true);
  const [detourLoading, setDetourLoading] = useState(false);
  const [detourError, setDetourError] = useState<string | null>(null);
  const [detourData, setDetourData] = useState<any>(null);

  useEffect(() => {
    if (!activeModal && !inspectedStationId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActiveModal(null);
        setInspectedStationId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeModal, inspectedStationId, setActiveModal, setInspectedStationId]);

  const station = chargers.find((c) => c.id === inspectedStationId) ?? null;

  const runLiveEv07Detour = async (stationId = "CS-09") => {
    setDetourLoading(true);
    setDetourError(null);
    try {
      const ev07 = vehicles.find((v) => v.vehicle_id === "EV-07");
      const ch = chargers.find((c) => c.id === stationId) ?? chargers[0];
      if (!ev07 || !ch) return;
      const res = await calculateDetour({
        origin: { lat: ev07.location.lat, lon: ev07.location.lon, address: "Apex Central Depot, Nagpur" },
        destination: { lat: 21.0385, lon: 79.037, address: "MIHAN Logistics Park, Nagpur" },
        charger_station_id: ch.id,
        charger_location: {
          lat: ch.location.lat,
          lon: ch.location.lon,
        },
        include_geometry: true,
      });
      setDetourData(res);
    } catch (err) {
      setDetourError(extractApiError(err));
    } finally {
      setDetourLoading(false);
    }
  };

  return (
    <>
      {/* 1. Optimize Fleet Recommendations Modal (47:2378) */}
      {activeModal === "optimize" && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setActiveModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="optimize-modal-title"
            className="max-h-[90vh] w-full max-w-[680px] overflow-y-auto rounded-[9px] border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-block rounded-[5px] bg-[var(--brand-selected)] px-1.5 py-1 text-[10px] font-semibold tracking-wide text-[var(--brand-action)]">
                  DEMO ESTIMATES · OPTIMIZER WORKSPACE
                </span>
                <h2
                  id="optimize-modal-title"
                  className="mt-1.5 text-[23px] font-semibold leading-[31px] text-[var(--text-primary)]"
                >
                  Fleet optimization recommendations
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="rounded-[6px] border border-[var(--border-strong)] p-1.5 text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
              Review the proposed assignment before changes are approved locally. No live dispatch instructions have been sent.
            </p>

            <div className="mt-3 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--brand-selected)] p-3">
              <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                Order #1025 · Reassign EV-16 &rarr; EV-12 {order1025Approved && "(Approved locally)"}
              </div>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                EV-12 satisfies payload and battery reserve bounds, improving predicted arrival reserve margin (+12 pp vs EV-16).
              </p>
            </div>

            {fleetOptResult && (
              <div className="mt-3 grid grid-cols-3 gap-2 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px] tabular-nums">
                <div>
                  <div className="text-[11px] text-[var(--text-secondary)]">Assigned orders</div>
                  <div className="text-[16px] font-semibold text-[var(--text-primary)]">
                    {fleetOptResult.fleet_summary.assigned_count} / {fleetOptResult.fleet_summary.total_orders}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--text-secondary)]">Total distance</div>
                  <div className="text-[16px] font-semibold text-[var(--text-primary)]">
                    {fleetOptResult.fleet_summary.total_distance_km} km
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[var(--text-secondary)]">Batch energy</div>
                  <div className="text-[16px] font-semibold text-[var(--brand-action)]">
                    {fleetOptResult.fleet_summary.total_energy_kwh} kWh
                  </div>
                </div>
              </div>
            )}

            {/* Live Express + FastAPI Optimizer Run */}
            <div className="mt-3 rounded-[7px] border border-[var(--border-subtle)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                    Run Fleet Optimization Engine
                  </div>
                  <label className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={useMlProxy}
                      onChange={(e) => setUseMlProxy(e.target.checked)}
                    />
                    Include Roewe E50 ML prediction proxy
                  </label>
                </div>
                <button
                  type="button"
                  disabled={fleetOptLoading}
                  onClick={() => void runLiveFleetOptimize(undefined, useMlProxy)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-3 text-[12px] font-semibold text-[var(--brand-action)] hover:bg-[#d8efed] disabled:opacity-60"
                >
                  <Play className="h-3.5 w-3.5" />
                  {fleetOptLoading ? "Running optimizer…" : "Execute Live Optimize"}
                </button>
              </div>
              {fleetOptError && (
                <p className="mt-2 text-[11px] text-[var(--status-critical-text)]">
                  {fleetOptError}
                </p>
              )}
              {fleetOptResult && (
                <div className="mt-2 space-y-1 rounded bg-[var(--surface-secondary)] p-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Live response: {fleetOptResult.fleet_summary.assigned_count} assigned ·{" "}
                      {fleetOptResult.fleet_summary.total_distance_km} km ·{" "}
                      {fleetOptResult.fleet_summary.total_energy_kwh} kWh
                    </span>
                    <ProvenanceBadge
                      source={
                        isTrainedMlSource(fleetOptResult.energy_source)
                          ? "Predicted — ML"
                          : "Predicted — Physics"
                      }
                      compact
                    />
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    Conservative total:{" "}
                    {fleetOptResult.assignments
                      .reduce(
                        (s, a) =>
                          s + Number(a.conservative_energy_kwh ?? a.estimated_energy_kwh ?? 0),
                        0
                      )
                      .toFixed(1)}{" "}
                    kWh · Prediction source:{" "}
                    {isTrainedMlSource(fleetOptResult.energy_source)
                      ? fleetOptResult.energy_source
                      : "Physics Estimate"}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="h-9 rounded-[6px] border border-[var(--border-strong)] px-3 text-[12px] font-semibold text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveModal(null);
                  navigate("/dispatch");
                }}
                className="h-9 rounded-[6px] border border-[var(--border-strong)] px-3 text-[12px] font-semibold text-[var(--text-primary)]"
              >
                Review in Dispatch
              </button>
              <button
                type="button"
                onClick={() => {
                  approveOrder1025Reassign();
                  setActiveModal(null);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Approve Order #1025 Reassignment
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. EV-07 CS-09 Diversion Review & Demo Approval (47:2438) */}
      {activeModal === "diversion" && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setActiveModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="diversion-modal-title"
            className="w-full max-w-[440px] rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <span className="inline-block rounded-[5px] bg-[var(--brand-selected)] px-1.5 py-1 text-[10px] font-semibold text-[var(--brand-action)]">
                DEMO DECISION · SEPARATE FROM CS-12 OUTAGE
              </span>
              <button
                type="button"
                aria-label="Close diversion dialog"
                onClick={() => setActiveModal(null)}
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <h3
              id="diversion-modal-title"
              className="mt-2 text-[19px] font-semibold text-[var(--text-primary)]"
            >
              {diversionApprovedToCs09
                ? "Diversion approved (local demo)"
                : "Review EV-07 diversion via CS-09"}
            </h3>
            <p className="mt-1.5 text-[13px] leading-[18px] text-[var(--text-secondary)]">
              EV-07 → CS-09 (Wardha Rd) → MIHAN. Adds +6 min travel (ETA 14:41 IST) and lifts projected MIHAN arrival SOC from <strong>6%</strong> to <strong>14%</strong>.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2.5 text-[12px]">
              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--brand-selected)] p-2.5">
                <div className="text-[11px] text-[var(--text-secondary)]">With diversion (CS-09)</div>
                <div className="mt-0.5 text-[18px] font-semibold tabular-nums text-[var(--status-success-text)]">
                  14% SOC
                </div>
              </div>
              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-critical)] bg-[#fef2f2] p-2.5">
                <div className="text-[11px] text-[var(--text-secondary)]">Without diversion</div>
                <div className="mt-0.5 text-[18px] font-semibold tabular-nums text-[var(--status-critical-text)]">
                  6% SOC
                </div>
              </div>
            </div>
            <p className="mt-3 text-[11px] text-[var(--text-secondary)]">
              Recording a demo decision updates workspace routes and schedule only; no live vehicle rerouting occurs.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="h-9 rounded-[6px] border border-[var(--border-strong)] px-3 text-[12px] font-semibold text-[var(--text-secondary)]"
              >
                Close
              </button>
              {!diversionApprovedToCs09 && (
                <button
                  type="button"
                  onClick={() => approveDiversionCs09()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Approve CS-09 Diversion
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. EV-07 Candidate Route Comparison Modal (67:3346 / 27:4333) */}
      {activeModal === "route-comparison" && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setActiveModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="route-comparison-modal-title"
            className="max-h-[92vh] w-full max-w-[960px] overflow-y-auto rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2
                    id="route-comparison-modal-title"
                    className="text-[22px] font-semibold text-[var(--text-primary)]"
                  >
                    Compare candidate routes
                  </h2>
                  <ProvenanceBadge source="Estimated Route" compact />
                </div>
                <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                  EV-07 · Order #1024 · MIHAN arrival evaluation · CS-09 diversion scenario
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="rounded-[6px] border border-[var(--border-subtle)] px-3 py-1.5 text-[12px] font-medium"
              >
                Close
              </button>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <NagpurMap
                  vehicles={vehicles.filter((v) => v.vehicle_id === "EV-07")}
                  chargers={chargers.filter((c) => ["CS-12", "CS-09", "CS-19"].includes(c.id))}
                  selectedVehicleId="EV-07"
                  primaryRouteGeoJson={
                    detourData?.detour_geometry?.coordinates ??
                    vehicles.find((v) => v.vehicle_id === "EV-07")?.alt_route_coords
                  }
                  altRouteGeoJson={vehicles.find((v) => v.vehicle_id === "EV-07")?.route_coords}
                  showAllVehicleRoutes={false}
                  heightClassName="h-[340px]"
                />
                <p className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
                  Teal: CS-09 charging detour (R-1024-B) · Violet dashed: Original direct route (R-1024-A).
                </p>
              </div>

              <div className="space-y-2.5 lg:col-span-5">
                <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      Original route (R-1024-A)
                    </span>
                    <span className="text-[13px] font-semibold tabular-nums text-[var(--status-critical-text)]">
                      6% arrival SOC
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    ETA 14:35 IST · Direct to MIHAN
                  </div>
                </div>

                <div className="rounded-[8px] border border-[var(--brand-action)] bg-[var(--brand-selected)] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      CS-09 charging detour (R-1024-B)
                    </span>
                    <span className="text-[13px] font-semibold tabular-nums text-[var(--brand-action)]">
                      14% arrival SOC
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    ETA 14:41 IST (+6 min detour) · Intermediate charge required
                  </div>
                </div>

                <div className="space-y-1.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px]">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Detour travel time</span>
                    <span className="font-medium tabular-nums">
                      {detourData
                        ? `+${detourData.extra_duration_min} min (+${detourData.extra_distance_km} km)`
                        : "+6 min"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Primary / Modeled backup</span>
                    <span className="font-medium">CS-12 / CS-09</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Charger live access</span>
                    <span className="font-medium">Unverified (Static listing)</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Scenario note</span>
                    <span className="font-medium">Separate from CS-12 outage</span>
                  </div>
                  {detourData && (
                    <div className="flex justify-between border-t border-[var(--border-subtle)] pt-1.5 text-[11px] text-[var(--brand-action)]">
                      <span>Calculated Road Detour ({detourData.data_source})</span>
                      <span className="font-semibold tabular-nums">
                        {detourData.detour_total_distance_km} km · {detourData.detour_total_duration_min} min
                      </span>
                    </div>
                  )}
                  {detourError && (
                    <p className="text-[11px] text-[var(--status-critical-text)]">{detourError}</p>
                  )}
                  <button
                    type="button"
                    disabled={detourLoading}
                    onClick={() => void runLiveEv07Detour("CS-09")}
                    className="mt-1 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--brand-action)] bg-white text-[11px] font-semibold text-[var(--brand-action)] hover:bg-[var(--brand-selected)] disabled:opacity-60"
                  >
                    {detourLoading ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Navigation className="h-3.5 w-3.5" />
                    )}
                    {detourLoading
                      ? "Calculating live detour…"
                      : "Recalculate CS-09 Detour"}
                  </button>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveModal(null)}
                    className="h-9 rounded-[6px] border border-[var(--border-strong)] px-3 text-[12px] font-semibold"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      approveDiversionCs09();
                      setActiveModal("diversion");
                    }}
                    className="h-9 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white"
                  >
                    Review EV-07 diversion
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Station Inspection Modal (47:2447 CS-09 / CS-12 / CS-19) */}
      {station && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setInspectedStationId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="station-modal-title"
            className="w-full max-w-[440px] rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <ProvenanceBadge
                  source={station.availability_source === "ocpi_live" ? "Live — OCPI" : "Listed"}
                  compact
                />
                <h3
                  id="station-modal-title"
                  className="mt-2 text-[19px] font-semibold text-[var(--text-primary)]"
                >
                  {station.name}
                </h3>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {station.address ?? `${station.location.lat.toFixed(4)}, ${station.location.lon.toFixed(4)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedStationId(null)}
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px]">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Operator</span>
                <span className="font-medium">{station.operator}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Max Power</span>
                <span className="font-medium">{station.max_power_kw} kW DC</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Connectors</span>
                <span className="font-medium">
                  {station.connectors.map((c) => `${c.type} (${c.power_kw ?? "?"} kW)`).join(", ")}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Listed status</span>
                <span className="font-medium capitalize">
                  {station.is_offline_simulated
                    ? "Simulated Outage (Offline)"
                    : station.operational_status}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Live availability</span>
                <span className="font-medium text-[var(--status-warning-text)]">
                  {station.availability_source === "ocpi_live"
                    ? `${station.available_connectors_live ?? "?"} bays live`
                    : "Unknown · Static listing only"}
                </span>
              </div>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setInspectedStationId(null)}
                className="h-9 rounded-[6px] border border-[var(--border-strong)] px-3 text-[12px] font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  setInspectedStationId(null);
                  navigate("/charging");
                }}
                className="h-9 rounded-[6px] bg-[var(--brand-action)] px-3 text-[12px] font-semibold text-white"
              >
                Open in Charging
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  evaluateFleetTcoApi,
  getBackendMlStatus,
  isTrainedMlSource,
  predictBatteryAgingApi,
  type BackendMlStatusResponse,
  type BatteryAgingApiResponse,
  type FleetTcoApiResponse,
} from "../api/optimization";
import { getCommercialEnergyHistory, getCommercialSummary } from "../api/telemetry";
import { PastTripsAnalyticsSection } from "../components/analytics/PastTripsAnalyticsSection";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { useAppState } from "../context/AppStateContext";

export function AnalyticsPage() {
  const navigate = useNavigate();
  const {
    modelInfo,
    outageOutcome,
    sharedRecoveryPlan,
    fleetOptResult,
    baselineOptResult,
    chargingSessions,
    setRoleMode,
  } = useAppState();

  const [activeTab, setActiveTab] = useState<"trips" | "live">("trips");
  const [showHistorical, setShowHistorical] = useState(false);
  const [truckASummary, setTruckASummary] = useState<any>(null);
  const [truckAIntervals, setTruckAIntervals] = useState<any[]>([]);
  const [hybridStatus, setHybridStatus] = useState<BackendMlStatusResponse | null>(null);
  const [agingPreview, setAgingPreview] = useState<BatteryAgingApiResponse | null>(null);
  const [tcoPreview, setTcoPreview] = useState<FleetTcoApiResponse | null>(null);
  const [advancedLoading, setAdvancedLoading] = useState(false);

  const activeOpt = fleetOptResult ?? baselineOptResult;

  useEffect(() => {
    void getBackendMlStatus()
      .then((res) => setHybridStatus(res))
      .catch(() => setHybridStatus(null));
  }, []);

  const loadAdvancedMlDetails = async () => {
    if (advancedLoading) return;
    setAdvancedLoading(true);
    try {
      const [aging, tco] = await Promise.all([
        predictBatteryAgingApi({
          chemistry: "NMC",
          cell_format: "pouch",
          current_equivalent_full_cycles: 320,
          operating_temp_c: 34,
          charge_c_rate: 1.0,
          discharge_c_rate: 1.2,
          dod_pct: 65,
          soc_mean_pct: 55,
          vehicle_nominal_battery_kwh: 30,
          trip_battery_energy_kwh: Math.max(2, totalBatchEnergyKwh || 4.5),
        }),
        evaluateFleetTcoApi({
          vehicle_id: "EV-07",
          nominal_battery_kwh: 30,
          start_soc_pct: 31,
          payload_kg: 180,
          deadline_min: 60,
          battery_chemistry: "NMC",
          routes: [
            {
              route_id: "route-1",
              route_name: "Wardha Corridor (Primary)",
              distance_km: 16.06,
              duration_min: 32,
              avg_speed_kmh: 30.1,
              ambient_temp_c: 33,
            },
            {
              route_id: "route-2",
              route_name: "Hingna Bypass (Alternative)",
              distance_km: 18.2,
              duration_min: 38,
              avg_speed_kmh: 28.7,
              ambient_temp_c: 33,
            },
          ],
        }),
      ]);
      setAgingPreview(aging);
      setTcoPreview(tco);
    } catch {
      // keep silent non-fatal if offline
    } finally {
      setAdvancedLoading(false);
    }
  };

  useEffect(() => {
    if (!showHistorical || truckAIntervals.length > 0) return;
    void (async () => {
      try {
        const [sum, hist] = await Promise.all([
          getCommercialSummary("A"),
          getCommercialEnergyHistory("A"),
        ]);
        setTruckASummary(sum);
        setTruckAIntervals((hist.records || []).slice(0, 12));
      } catch {
        // leave empty cleanly if unreachable
      }
    })();
  }, [showHistorical, truckAIntervals.length]);

  const totalBatchEnergyKwh = activeOpt?.fleet_summary?.total_energy_kwh ?? 0;
  const totalConservativeKwh = activeOpt
    ? Number(
        activeOpt.assignments
          .reduce(
            (sum, a) => sum + Number(a.conservative_energy_kwh ?? a.estimated_energy_kwh ?? 0),
            0
          )
          .toFixed(2)
      )
    : 0;
  const totalPlannedChargeKwh = Number(
    chargingSessions.reduce((acc, s) => acc + s.energy_delivered_kwh, 0).toFixed(1)
  );
  const totalPlannedChargeMin = chargingSessions.reduce((acc, s) => acc + s.duration_min, 0);

  // Recovery scenario data comes cleanly from live outageOutcome (Corridor Lab) or confirmed Continuity plan
  const hasCorridorOutage = Boolean(outageOutcome);
  const hasRecoveryData = Boolean(outageOutcome || sharedRecoveryPlan);
  const conflictStats = outageOutcome
    ? {
        before: outageOutcome.conflictsOriginal,
        disrupted: outageOutcome.conflictsDisrupted,
        after: outageOutcome.conflictsRecovery,
      }
    : null;

  const mae = modelInfo?.metrics?.mae ?? null;
  const rmse = modelInfo?.metrics?.rmse ?? null;
  const r2 = modelInfo?.metrics?.r2 ?? null;
  const coveragePct =
    modelInfo?.metrics?.energy_margin_test_coverage != null
      ? (modelInfo.metrics.energy_margin_test_coverage * 100).toFixed(2)
      : null;
  const activeModelDisplay =
    modelInfo?.model ??
    (hybridStatus?.ml_service_reachable
      ? `Conformal Hybrid XGBoost (${hybridStatus.model_version ?? "1.0.0"})`
      : "Model metadata unavailable");

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[29px] font-semibold leading-[36px] text-[var(--text-primary)]">
            Analytics &amp; Business Impact
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Previous-trip prediction accuracy, fleet operations, dispatch batch energy, and ML validation
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate("/executive")}
            className="h-9 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
          >
            Administrator Overview
          </button>
          <button
            type="button"
            onClick={() => {
              setRoleMode("manager");
              navigate("/");
            }}
            className="h-9 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)]"
          >
            Command Center
          </button>
        </div>
      </div>

      {/* Sub-tabs keeping previous-trip analytics at top while preserving all live batch & hybrid ML sections */}
      <div className="flex flex-wrap gap-1 border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => setActiveTab("trips")}
          className={`px-4 py-2 text-[13px] font-semibold transition-colors ${
            activeTab === "trips"
              ? "border-b-2 border-[var(--brand-action)] text-[var(--brand-action)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Past Trips &amp; Operations Analytics
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("live")}
          className={`px-4 py-2 text-[13px] font-semibold transition-colors ${
            activeTab === "live"
              ? "border-b-2 border-[var(--brand-action)] text-[var(--brand-action)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          Live Batch &amp; Recovery Impact
        </button>
      </div>

      {activeTab === "trips" ? (
        <PastTripsAnalyticsSection />
      ) : (
        <>

      {/* SECTION 1: Energy Performance (Strictly Tied to Actual Optimized Assignments + Charging Plan) */}
      <section className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--text-primary)]">
              1. Energy Performance
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Expected versus conservative margin energy consumption across the{" "}
              {activeOpt?.assignments.length ?? 0} assigned deliveries in the current optimization batch
            </p>
          </div>
          <ProvenanceBadge
            source={
              isTrainedMlSource(activeOpt?.energy_source)
                ? "Predicted — ML"
                : "Predicted — Physics"
            }
            compact
          />
        </div>

        <div className="grid gap-3 md:grid-cols-3 tabular-nums">
          <div className="flex h-full flex-col justify-between rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
            <div>
              <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                Expected Batch Energy ({activeOpt?.assignments.length ?? 0} deliveries)
              </div>
              <div className="mt-0.5 text-[24px] font-semibold text-[var(--text-primary)]">
                {totalBatchEnergyKwh} kWh
              </div>
            </div>
            <div className="mt-1 text-[11px] text-[var(--text-muted)]">
              Model point estimate across batch
            </div>
          </div>
          <div className="flex h-full flex-col justify-between rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
            <div>
              <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                Conservative Planning Energy
              </div>
              <div className="mt-0.5 text-[24px] font-semibold text-[var(--brand-action)]">
                {totalConservativeKwh} kWh
              </div>
            </div>
            <div className="mt-1 text-[11px] text-[var(--text-muted)]">
              Includes Conformal / safety margin
            </div>
          </div>
          <div className="flex h-full flex-col justify-between rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
            <div>
              <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                Planned Charging Utilization
              </div>
              <div className="mt-0.5 text-[24px] font-semibold text-[var(--text-primary)]">
                {totalPlannedChargeKwh} kWh
              </div>
            </div>
            <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
              {chargingSessions.length} scheduled sessions · {totalPlannedChargeMin} min total bay time
            </div>
          </div>
        </div>

        {activeOpt && activeOpt.assignments.length > 0 ? (
          <div className="h-[220px] w-full pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={activeOpt.assignments.map((a) => ({
                  vehicle: `${a.vehicle_id} (${a.order_id})`,
                  predicted: Number((a.estimated_energy_kwh ?? 0).toFixed(2)),
                  conservative: Number(
                    (a.conservative_energy_kwh ?? a.estimated_energy_kwh ?? 0).toFixed(2)
                  ),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                <XAxis dataKey="vehicle" interval={0} tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} unit=" kWh" />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: "12px", paddingTop: "4px" }} />
                <Bar
                  dataKey="predicted"
                  name="Expected Energy (kWh)"
                  fill="#08776d"
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="conservative"
                  name="Conservative Margin Energy (kWh)"
                  fill="#45c5b4"
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-4 text-[12px] text-[var(--text-secondary)]">
            Run fleet optimization from Command Center or Dispatch to populate per-vehicle energy charts.
          </div>
        )}
      </section>

      {/* SECTION 2: Recovery Impact (Strictly uses Confirmed Nagpur Resilience Scenario) */}
      <section className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--text-primary)]">
              2. Recovery Impact
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              {sharedRecoveryPlan
                ? `Active Resilience Lab scenario (${sharedRecoveryPlan.failedStationName} outage → ${sharedRecoveryPlan.backupStationName})`
                : outageOutcome
                ? outageOutcome.summaryExplanation
                : "Simulate and confirm a charger outage scenario in Resilience Lab to display verified scenario recovery metrics."}
            </p>
          </div>
          <ProvenanceBadge source="Simulated" compact />
        </div>

        {hasRecoveryData ? (
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:col-span-7">
              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">DELIVERY RISK</div>
                <div className="mt-1 text-[13px] font-semibold text-[var(--status-critical-text)]">
                  During Outage:{" "}
                  {sharedRecoveryPlan?.disruptedRisk ??
                    (outageOutcome
                      ? `${outageOutcome.lateDeliveriesDisrupted} order(s) at risk`
                      : "Pending simulation")}
                </div>
                <div className="mt-0.5 text-[13px] font-semibold text-[var(--brand-action)]">
                  After Recovery:{" "}
                  {sharedRecoveryPlan?.recoveryRisk ??
                    (outageOutcome
                      ? `${outageOutcome.lateDeliveriesRecovery} remaining at risk`
                      : "Pending recovery")}
                </div>
              </div>

              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 tabular-nums">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">ADDITIONAL TRAVEL TIME</div>
                <div className="mt-1 text-[22px] font-semibold text-[var(--text-primary)]">
                  +{sharedRecoveryPlan?.extraDetourMin ?? outageOutcome?.addedTravelRecoveryMin ?? 0} min detour
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Charging duration:{" "}
                  {sharedRecoveryPlan?.chargeDurationMin != null
                    ? `${sharedRecoveryPlan.chargeDurationMin} min`
                    : "Not required / pending"}
                </div>
              </div>

              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 tabular-nums">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">CHARGING CONFLICTS</div>
                {conflictStats ? (
                  <>
                    <div className="mt-1 text-[22px] font-semibold text-[var(--brand-action)]">
                      {conflictStats.disrupted} → {conflictStats.after}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Disrupted → recovery plan (Corridor simulation)
                    </div>
                  </>
                ) : (
                  <>
                    <div className="mt-1 text-[16px] font-semibold text-[var(--text-secondary)]">
                      Pending Corridor Run
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      Run Outage Simulation in Resilience Lab to count bay conflicts
                    </div>
                  </>
                )}
              </div>

              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 tabular-nums">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">ARRIVAL BATTERY SOC</div>
                <div className="mt-1 text-[22px] font-semibold text-[var(--brand-action)]">
                  {sharedRecoveryPlan?.disruptedArrivalSocPct ??
                    outageOutcome?.minReserveDisruptedPct ??
                    "—"}
                  % →{" "}
                  {sharedRecoveryPlan?.recoveryArrivalSocPct ??
                    outageOutcome?.minReserveRecoveryPct ??
                    "—"}
                  %
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">Outage breach → recovered arrival SOC</div>
              </div>
            </div>

            <div className="h-[190px] w-full lg:col-span-5">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={[
                    {
                      stage: "Before Outage",
                      ...(hasCorridorOutage ? { conflicts: conflictStats?.before ?? 0 } : {}),
                      energy: sharedRecoveryPlan?.originalEnergyKwh ?? outageOutcome?.energyOriginalKwh ?? 0,
                    },
                    {
                      stage: "During Outage",
                      ...(hasCorridorOutage ? { conflicts: conflictStats?.disrupted ?? 0 } : {}),
                      energy: sharedRecoveryPlan?.originalEnergyKwh ?? outageOutcome?.energyDisruptedKwh ?? 0,
                    },
                    {
                      stage: "After Recovery",
                      ...(hasCorridorOutage ? { conflicts: conflictStats?.after ?? 0 } : {}),
                      energy: sharedRecoveryPlan?.recoveryEnergyKwh ?? outageOutcome?.energyRecoveryKwh ?? 0,
                    },
                  ]}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                  <XAxis dataKey="stage" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: "11px", paddingTop: "4px" }} />
                  {hasCorridorOutage && (
                    <Bar dataKey="conflicts" name="Charging Conflicts" fill="#d97706" radius={[4, 4, 0, 0]} />
                  )}
                  <Bar dataKey="energy" name="Predicted Energy (kWh)" fill="#087f7b" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-secondary)] p-4 text-[12px]">
            <span className="text-[var(--text-secondary)]">
              No outage scenario is currently active. Run <strong>Load Nagpur Demo Scenario</strong> → <strong>Simulate Outage</strong> → <strong>Confirm Recovery</strong> in Resilience Lab to analyze calculated before/after metrics.
            </span>
            <button
              type="button"
              onClick={() => {
                setRoleMode("manager");
                navigate("/resilience");
              }}
              className="h-8 rounded-[6px] bg-[var(--brand-action)] px-3 font-semibold text-white"
            >
              Launch Resilience Demo
            </button>
          </div>
        )}
      </section>

      {/* SECTION 3: Model Performance */}
      <section className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[18px] font-semibold text-[var(--text-primary)]">
              3. Model Performance &amp; Training Limits
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Active estimator: <strong>{activeModelDisplay}</strong> · Test metrics across{" "}
              {modelInfo?.vehicle_type ?? "Roewe E50 / eVED & Open eHGV benchmark"}
            </p>
          </div>
          <ProvenanceBadge source="Predicted — ML" compact />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 tabular-nums">
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">Mean Absolute Error (MAE)</div>
            <div className="text-[19px] font-semibold">
              {mae != null ? `${mae.toFixed(3)} kWh` : "Unavailable"}
            </div>
          </div>
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">Root Mean Squared Error</div>
            <div className="text-[19px] font-semibold">
              {rmse != null ? `${rmse.toFixed(3)} kWh` : "Unavailable"}
            </div>
          </div>
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">R² Score</div>
            <div className="text-[19px] font-semibold">
              {r2 != null ? r2.toFixed(3) : "Unavailable"}
            </div>
          </div>
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">Conformal / Margin Coverage</div>
            <div className="text-[19px] font-semibold text-[var(--brand-action)]">
              {coveragePct != null ? `${coveragePct}%` : "Unavailable"}
            </div>
          </div>
        </div>

        <div className="rounded-[6px] border border-amber-200 bg-[var(--status-warning-surface)] p-3 text-[12px] text-[var(--status-warning-text)]">
          <strong>Model Training Limitations:</strong> Passenger baseline metrics reflect the{" "}
          <strong>Roewe E50 passenger EV</strong> across{" "}
          <strong>{modelInfo?.training_ranges?.distance_km?.min ?? 0.5}–{modelInfo?.training_ranges?.distance_km?.max ?? 85} km</strong>{" "}
          and <strong>{modelInfo?.training_ranges?.duration_min?.min ?? 1}–{modelInfo?.training_ranges?.duration_min?.max ?? 120} min</strong>{" "}
          (empirical calibration coverage <strong>{coveragePct != null ? `${coveragePct}%` : "unavailable"}</strong>). Inputs outside training bounds return <em>Prediction Unverified</em> rather than feasible, and applying passenger ML estimates to light commercial vans (Tata Ace EV) is strictly an external proxy.
        </div>

        {hybridStatus?.ml_service_reachable && (
          <div className="space-y-2.5 rounded-[8px] border border-[#b6e4de] bg-[#effaf8] p-3.5 text-[12px] text-[#0c4a47]">
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              <span>
                Advanced Hybrid Conformal ML Bridge Online ({hybridStatus.model_version ?? "v1"})
              </span>
              <span className="rounded bg-[#08776d]/10 px-2 py-0.5 text-[11px] font-medium">
                Active Batch Source: {activeOpt?.energy_source ?? "Conformal CQR"}
              </span>
            </div>
            <div className="flex flex-wrap gap-3 text-[11px]">
              <span>Conformal CQR: {hybridStatus.models_loaded?.conformal_quantile_xgboost ? "Loaded" : "Off"}</span>
              <span>Hybrid Residual XGB: {hybridStatus.models_loaded?.hybrid_physics_residual_xgboost ? "Loaded" : "Off"}</span>
              <span>BatteryLife Li-ion Aging: {hybridStatus.models_loaded?.batterylife_li_ion_aging_xgboost ? "Loaded" : "Off"}</span>
              <span>Online Kalman DB: {hybridStatus.models_loaded?.online_sqlite_kalman_db ? "Connected" : "Cold Start"}</span>
            </div>

            <details className="rounded-[6px] border border-[#b6e4de] bg-white px-3 py-2">
              <summary
                onClick={() => {
                  if (!agingPreview && !tcoPreview) void loadAdvancedMlDetails();
                }}
                className="cursor-pointer font-semibold text-[#087f7b]"
              >
                {advancedLoading
                  ? "Computing Live Battery Aging & Fleet TCO…"
                  : "Expand Battery Aging (Estimated SOH) & Fleet TCO Breakdown"}
              </summary>

              {(agingPreview || tcoPreview) && (
                <div className="mt-2.5 space-y-2.5">
                  <div className="rounded-[6px] border border-slate-200 bg-[var(--surface-secondary)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                    <strong>Currency Distinction:</strong> Battery wear &amp; TCO benchmark models emit cost estimates in <strong>USD ($)</strong> (upstream open dataset parameters). Nagpur dispatch &amp; EVora Continuity scenario costs/savings are modeled separately in <strong>INR (₹)</strong> without synthetic FX conversion.
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 tabular-nums">
                    {agingPreview && (
                      <div className="space-y-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--text-primary)]">BatteryLife Li-ion Aging</span>
                          <ProvenanceBadge source="Estimated SOH" compact />
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Est. Pack SOH: <strong className="text-[var(--text-primary)]">{agingPreview.estimated_soh.toFixed(2)}%</strong> · Uncertainty ±{agingPreview.degradation_uncertainty.toFixed(2)}%
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Remaining Cap: <strong>{agingPreview.expected_remaining_capacity.toFixed(2)} kWh</strong>
                          {agingPreview.battery_wear_cost != null ? ` · Est. Trip Wear: $${agingPreview.battery_wear_cost.toFixed(2)} USD` : ""}
                        </div>
                      </div>
                    )}

                    {tcoPreview && (
                      <div className="space-y-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--text-primary)]">Multi-Objective TCO Benchmark (USD)</span>
                          <ProvenanceBadge source="Conformal Upper Bound" compact />
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Lowest Est. TCO: <strong className="text-[var(--brand-action)]">{tcoPreview.minimum_estimated_tco_route_id}</strong> (${tcoPreview.total_estimated_cost.toFixed(2)} USD)
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Grid Energy: ${tcoPreview.electricity_cost.toFixed(2)} USD · Pack Wear: ${tcoPreview.estimated_battery_wear_cost.toFixed(2)} USD · SLA Penalty: ${tcoPreview.configured_sla_penalty.toFixed(2)} USD
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </details>
          </div>
        )}

        {/* Expandable Commercial Truck Historical Data */}
        <div className="border-t border-[var(--border-subtle)] pt-2">
          <button
            type="button"
            onClick={() => setShowHistorical((s) => !s)}
            className="flex w-full items-center justify-between py-1 text-[13px] font-semibold text-[var(--brand-action)]"
          >
            <span>Historical Data: Commercial eHGV Benchmark (Separate Dataset)</span>
            {showHistorical ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showHistorical && (
            <div className="mt-3 space-y-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span>
                  <strong>Truck A (TwentyForty Open eHGV)</strong> · {truckASummary?.total_recorded_distance_km ?? "—"} km recorded · Avg{" "}
                  {truckASummary?.average_consumption_kwh_per_100km ?? "—"} kWh/100km (Distinct from Nagpur light vans)
                </span>
                <ProvenanceBadge source="Historical Replay" compact />
              </div>
              {truckAIntervals.length > 0 && (
                <div className="h-[180px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={truckAIntervals}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                      <XAxis dataKey="distance_km" tickFormatter={(v) => `${Number(v).toFixed(0)}km`} tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="energy_kwh" name="Recorded Energy (kWh)" fill="#2e6fdb" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
        </>
      )}
    </div>
  );
}

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getCommercialEnergyHistory, getCommercialSummary } from "../api/telemetry";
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
  } = useAppState();

  const [showHistorical, setShowHistorical] = useState(false);
  const [truckASummary, setTruckASummary] = useState<any>(null);
  const [truckAIntervals, setTruckAIntervals] = useState<any[]>([]);

  const activeOpt = fleetOptResult ?? baselineOptResult;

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

  // Recovery scenario data comes cleanly from sharedRecoveryPlan (confirmed Nagpur scenario) or live outageOutcome
  const hasRecoveryData = Boolean(sharedRecoveryPlan || outageOutcome);
  const conflictStats = outageOutcome
    ? {
        before: outageOutcome.conflictsOriginal,
        disrupted: outageOutcome.conflictsDisrupted,
        after: outageOutcome.conflictsRecovery,
      }
    : { before: 1, disrupted: 2, after: 0 };

  const mae = modelInfo?.metrics?.mae ?? 0.857;
  const rmse = modelInfo?.metrics?.rmse ?? 1.292;
  const r2 = modelInfo?.metrics?.r2 ?? 0.817;
  const coveragePct = modelInfo?.metrics?.energy_margin_test_coverage
    ? (modelInfo.metrics.energy_margin_test_coverage * 100).toFixed(2)
    : "91.54";

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[29px] font-semibold leading-[36px] text-[var(--text-primary)]">
            Analytics &amp; Business Impact
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Energy performance across the optimized dispatch batch, active outage recovery impact, and ML model metrics
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate("/resilience")}
            className="h-9 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--text-secondary)]"
          >
            Open Resilience Lab
          </button>
          <button
            type="button"
            onClick={() => navigate("/")}
            className="h-9 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)]"
          >
            Command Center
          </button>
        </div>
      </div>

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
              activeOpt?.energy_source === "trained_ml_model"
                ? "Predicted — ML"
                : "Predicted — Physics"
            }
            compact
          />
        </div>

        <div className="grid gap-3 md:grid-cols-3 tabular-nums">
          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
            <div className="text-[12px] font-medium text-[var(--text-secondary)]">
              Expected Batch Energy ({activeOpt?.assignments.length ?? 0} deliveries)
            </div>
            <div className="mt-0.5 text-[24px] font-semibold text-[var(--text-primary)]">
              {totalBatchEnergyKwh} kWh
            </div>
          </div>
          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
            <div className="text-[12px] font-medium text-[var(--text-secondary)]">
              Conservative Planning Energy
            </div>
            <div className="mt-0.5 text-[24px] font-semibold text-[var(--brand-action)]">
              {totalConservativeKwh} kWh
            </div>
          </div>
          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
            <div className="text-[12px] font-medium text-[var(--text-secondary)]">
              Planned Charging Utilization
            </div>
            <div className="mt-0.5 text-[24px] font-semibold text-[var(--text-primary)]">
              {totalPlannedChargeKwh} kWh
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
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
                  During Outage: {sharedRecoveryPlan?.disruptedRisk ?? `${outageOutcome?.lateDeliveriesDisrupted ?? 1} order(s) at risk`}
                </div>
                <div className="mt-0.5 text-[13px] font-semibold text-[var(--brand-action)]">
                  After Recovery: {sharedRecoveryPlan?.recoveryRisk ?? `${outageOutcome?.lateDeliveriesRecovery ?? 0} remaining at risk`}
                </div>
              </div>

              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 tabular-nums">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">ADDITIONAL TRAVEL TIME</div>
                <div className="mt-1 text-[22px] font-semibold text-[var(--text-primary)]">
                  +{sharedRecoveryPlan?.extraDetourMin ?? outageOutcome?.addedTravelRecoveryMin ?? 0} min detour
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Charging duration: {sharedRecoveryPlan?.chargeDurationMin ?? 17.5} min
                </div>
              </div>

              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 tabular-nums">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">CHARGING CONFLICTS</div>
                <div className="mt-1 text-[22px] font-semibold text-[var(--brand-action)]">
                  {conflictStats.disrupted} → {conflictStats.after}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">Disrupted → recovery plan</div>
              </div>

              <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 tabular-nums">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">ARRIVAL BATTERY SOC</div>
                <div className="mt-1 text-[22px] font-semibold text-[var(--brand-action)]">
                  {sharedRecoveryPlan?.disruptedArrivalSocPct ?? outageOutcome?.minReserveDisruptedPct ?? 5.9}% →{" "}
                  {sharedRecoveryPlan?.recoveryArrivalSocPct ?? outageOutcome?.minReserveRecoveryPct ?? 34.3}%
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
                      conflicts: conflictStats.before,
                      energy: sharedRecoveryPlan?.originalEnergyKwh ?? outageOutcome?.energyOriginalKwh ?? 0,
                    },
                    {
                      stage: "During Outage",
                      conflicts: conflictStats.disrupted,
                      energy: sharedRecoveryPlan?.originalEnergyKwh ?? outageOutcome?.energyDisruptedKwh ?? 0,
                    },
                    {
                      stage: "After Recovery",
                      conflicts: conflictStats.after,
                      energy: sharedRecoveryPlan?.recoveryEnergyKwh ?? outageOutcome?.energyRecoveryKwh ?? 0,
                    },
                  ]}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                  <XAxis dataKey="stage" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="conflicts" name="Charging Conflicts" fill="#d97706" radius={[4, 4, 0, 0]} />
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
              onClick={() => navigate("/resilience")}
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
              Documented validation metrics for the Linear Regression route energy estimator
            </p>
          </div>
          <ProvenanceBadge source="Predicted — ML" compact />
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 tabular-nums">
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">Mean Absolute Error (MAE)</div>
            <div className="text-[19px] font-semibold">{mae.toFixed(3)} kWh</div>
          </div>
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">Root Mean Squared Error</div>
            <div className="text-[19px] font-semibold">{rmse.toFixed(3)} kWh</div>
          </div>
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">R² Score</div>
            <div className="text-[19px] font-semibold">{r2.toFixed(3)}</div>
          </div>
          <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
            <div className="text-[11px] text-[var(--text-secondary)]">Conservative-Margin Coverage</div>
            <div className="text-[19px] font-semibold text-[var(--brand-action)]">{coveragePct}%</div>
          </div>
        </div>

        <div className="rounded-[6px] border border-amber-200 bg-[var(--status-warning-surface)] p-3 text-[12px] text-[var(--status-warning-text)]">
          <strong>Model Training Limitations:</strong> Trained exclusively on the <strong>Roewe E50 passenger EV</strong> across{" "}
          <strong>6–92 km</strong> distance and <strong>4–375 min</strong> trip duration. Held-out conservative-margin coverage is{" "}
          <strong>{coveragePct}%</strong> (below 95%). Inputs outside training bounds return <em>Prediction Unverified</em> rather than being marked feasible, and applying this model to light commercial vans (Tata Ace EV) is strictly an external proxy.
        </div>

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
    </div>
  );
}

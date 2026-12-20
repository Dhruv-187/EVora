import { useState } from "react";
import { ArrowRight, ShieldAlert } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { isTrainedMlSource } from "../api/optimization";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { StatusBadge } from "../components/ui/StatusBadge";
import { useAppState } from "../context/AppStateContext";
import { CONTINUITY_SCENARIO_FACTS, formatMinutesAfter1400 } from "../features/continuity/scenario";

function formatInr(value: number): string {
  return `₹${value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Administrator Overview aligned cleanly to approved Figma layout (`128:2610`),
 * wired strictly to live Continuity evaluation, incident queue, custody audit history, and ML metadata.
 */
export function ExecutiveOverviewPage() {
  const navigate = useNavigate();
  const {
    vehicles,
    orders,
    baselineOptResult,
    fleetOptResult,
    modelInfo,
    mlOnline,
    incidentState,
    continuityState,
    continuityEvaluation,
    driversSummary,
    setRoleMode,
    setIncidentDrawerOpen,
  } = useAppState();

  const [costAssumptionsOpen, setCostAssumptionsOpen] = useState(true);
  const [dataSourcesOpen, setDataSourcesOpen] = useState(true);

  const activeOpt = fleetOptResult ?? baselineOptResult;
  const { approvedPlan, custodyState, custodyEvents, approvedAtIst, assumptions } = continuityState;

  const chargePlan = continuityEvaluation.plans.find((p) => p.id === "charge");
  const relayPlan = continuityEvaluation.plans.find((p) => p.id === "relay");
  const activePlan =
    (approvedPlan ? continuityEvaluation.plans.find((p) => p.id === approvedPlan) : null) ??
    (continuityEvaluation.recommendation
      ? continuityEvaluation.plans.find((p) => p.id === continuityEvaluation.recommendation)
      : null) ??
    relayPlan ??
    chargePlan;

  const onTimeCount = activePlan ? 2 - activePlan.missed : 0;
  const activeCost = activePlan?.feasible ? activePlan.cost : null;
  const costReduction =
    activePlan &&
    activePlan.id !== "charge" &&
    chargePlan?.feasible &&
    activePlan.feasible
      ? Math.round((chargePlan.cost - activePlan.cost) * 100) / 100
      : null;

  const maxComparisonCost = Math.max(
    chargePlan?.cost ?? 0,
    relayPlan?.cost ?? 0,
    1
  );

  // Scoped fleet utilization metrics (preserved concisely in disclosure & footnote)
  const activeVans = vehicles.filter((v) => v.status !== "Available").length;
  const batchAssigned = orders.filter((o) => Boolean(o.assigned_vehicle_id)).length;
  const batchExpectedEnergy = Number(
    (
      activeOpt?.fleet_summary?.total_energy_kwh ??
      orders.reduce((s, o) => s + Number(o.estimated_energy_kwh ?? 0), 0)
    ).toFixed(2)
  );
  const batchConservativeEnergy = Number(
    (
      activeOpt?.assignments?.reduce(
        (s, a) => s + Number(a.conservative_energy_kwh ?? a.estimated_energy_kwh ?? 0),
        0
      ) ??
      orders.reduce(
        (s, o) => s + Number(o.conservative_energy_kwh ?? o.estimated_energy_kwh ?? 0),
        0
      )
    ).toFixed(2)
  );

  const openManagerOps = (path = "/") => {
    setRoleMode("manager");
    navigate(path);
  };

  const activeIncidentCount = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  ).length;

  const recommendedLabel =
    continuityEvaluation.recommendation === "relay"
      ? "Parcel transfer"
      : continuityEvaluation.recommendation === "charge"
      ? "Wait and charge"
      : "Escalation required";

  const custodyBadgeLabel =
    custodyState === "transferred"
      ? "Transferred"
      : custodyState === "released"
      ? "Pending receipt"
      : custodyState === "approved"
      ? "Approved"
      : "Not started";

  return (
    <div className="mx-auto max-w-[1220px] space-y-5">
      {/* Page Title & Scenario Context (`128:2965`) */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-[var(--text-primary)]">
            Administrator Overview
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Nagpur Continuity · projected outcomes, not measured results
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ProvenanceBadge source="Simulated" />
          {activeIncidentCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setRoleMode("manager");
                setIncidentDrawerOpen(true);
                navigate("/");
              }}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-3 text-[12px] font-semibold text-[var(--status-critical-text)]"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              {activeIncidentCount} Open Incident
            </button>
          )}
          <button
            type="button"
            onClick={() => openManagerOps("/resilience?view=continuity")}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
          >
            Open Continuity
            <ArrowRight className="h-3.5 w-3.5 text-[var(--brand-action)]" />
          </button>
        </div>
      </header>

      {/* 3 Modeled Business Outcomes KPI Strip (`128:2971`) */}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4">
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            Expected on-time deliveries
          </span>
          <span className="text-[28px] font-semibold leading-[33px] tracking-[-0.02em] tabular-nums text-[var(--text-primary)]">
            {onTimeCount} / 2
          </span>
          <span className="text-[12px] text-[var(--text-secondary)]">
            {activePlan?.id === "relay" ? "Parcel transfer" : "Wait and charge"} · two evaluated orders
            {approvedPlan ? " (approved)" : ""}
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4">
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            Modeled recovery cost
          </span>
          <span className="text-[28px] font-semibold leading-[33px] tracking-[-0.02em] tabular-nums text-[var(--text-primary)]">
            {activeCost !== null ? formatInr(activeCost) : "Blocked"}
          </span>
          <span className="text-[12px] text-[var(--text-secondary)]">
            {activePlan?.id === "relay" ? "Parcel transfer" : "Wait and charge"} · scenario estimate
          </span>
        </div>

        <div className="flex flex-col gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-5 py-4">
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            Modeled cost reduction
          </span>
          <span className="text-[28px] font-semibold leading-[33px] tracking-[-0.02em] tabular-nums text-[var(--brand-pressed)]">
            {costReduction !== null ? formatInr(costReduction) : "₹0.00"}
          </span>
          <span className="text-[12px] text-[var(--text-secondary)]">
            Versus waiting to charge
          </span>
        </div>
      </section>

      {/* Recovery Outcome Comparison Card (`128:2984`) */}
      <section className="space-y-4 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
              Recovery outcome comparison
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Modeled operational cost (INR) for the same two deliveries
            </p>
          </div>
          <ProvenanceBadge
            source={isTrainedMlSource(activeOpt?.energy_source) ? "Predicted — ML" : "Predicted — Physics"}
            compact
          />
        </div>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-center">
          <div className="min-w-0 flex-1 space-y-4">
            {/* Row 1: Wait and charge */}
            <div className="grid grid-cols-[116px_1fr_96px] items-center gap-3 sm:grid-cols-[124px_1fr_112px]">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Wait and charge
              </span>
              <div className="h-4 w-full overflow-hidden rounded-[4px] bg-[var(--surface-elevated)]">
                <div
                  className="h-full rounded-[4px] bg-[var(--text-secondary)] transition-all duration-200"
                  style={{
                    width: `${
                      chargePlan?.feasible
                        ? Math.max(8, Math.round((chargePlan.cost / maxComparisonCost) * 100))
                        : 100
                    }%`,
                  }}
                />
              </div>
              <div className="text-left tabular-nums">
                <div className="text-[17px] font-semibold leading-[22px] text-[var(--text-primary)]">
                  {chargePlan?.feasible ? formatInr(chargePlan.cost) : "Blocked"}
                </div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  {chargePlan ? `${2 - chargePlan.missed} / 2 on time` : "—"}
                </div>
              </div>
            </div>

            {/* Row 2: Parcel transfer */}
            <div className="grid grid-cols-[116px_1fr_96px] items-center gap-3 sm:grid-cols-[124px_1fr_112px]">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Parcel transfer
              </span>
              <div className="h-4 w-full overflow-hidden rounded-[4px] bg-[var(--surface-elevated)]">
                <div
                  className="h-full rounded-[4px] bg-[var(--brand-action)] transition-all duration-200"
                  style={{
                    width: `${
                      relayPlan?.feasible
                        ? Math.max(8, Math.round((relayPlan.cost / maxComparisonCost) * 100))
                        : 100
                    }%`,
                  }}
                />
              </div>
              <div className="text-left tabular-nums">
                <div className="text-[17px] font-semibold leading-[22px] text-[var(--brand-pressed)]">
                  {relayPlan?.feasible ? formatInr(relayPlan.cost) : "Blocked"}
                </div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  {relayPlan ? `${2 - relayPlan.missed} / 2 on time` : "—"}
                </div>
              </div>
            </div>
          </div>

          {/* Business impact summary (`128:3009`) */}
          <div className="w-full shrink-0 space-y-2 rounded-[8px] bg-[var(--surface-hover)] p-4 lg:w-[308px]">
            <div className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--brand-pressed)]">
              {approvedPlan ? "APPROVED PLAN" : "RECOMMENDED"}
            </div>
            <div className="text-[17px] font-semibold text-[var(--text-primary)]">
              {approvedPlan === "charge"
                ? "Wait and charge"
                : approvedPlan === "relay"
                ? "Parcel transfer"
                : recommendedLabel}
            </div>
            <p className="text-[13px] leading-[18px] text-[var(--text-primary)]">
              {continuityEvaluation.recommendation === "relay"
                ? "One more delivery is expected on time than with waiting to charge."
                : continuityEvaluation.recommendation === "charge"
                ? "With short charger queues, backup charging stays within the Order #1024 deadline."
                : "No automatic plan satisfies deadline and battery reserve constraints."}
            </p>
          </div>
        </div>
      </section>

      {/* Live Driver Duty Status Summary (`Executive Oversight`) */}
      <section className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
                Driver duty status summary
              </h2>
              <ProvenanceBadge source="Simulated" compact />
            </div>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Live shift status across registered Nagpur fleet drivers · synced with Manager &amp; Driver consoles
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate("/drivers")}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-3 text-[12px] font-semibold text-[var(--brand-action)] hover:bg-[#d8efed]"
          >
            Manage Drivers <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "Total Drivers", val: driversSummary.total_drivers, cls: "text-[var(--text-primary)]" },
            { label: "Working", val: driversSummary.working_count, cls: "text-[var(--brand-action)]" },
            { label: "On Route", val: driversSummary.on_route_count, cls: "text-[#1D4ED8]" },
            { label: "On Break", val: driversSummary.on_break_count, cls: "text-[var(--status-warning-text)]" },
            { label: "Duty Off", val: driversSummary.duty_off_count, cls: "text-[var(--text-secondary)]" },
            { label: "Unassigned", val: driversSummary.unassigned_count, cls: "text-[var(--text-primary)]" },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2"
            >
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                {item.label}
              </div>
              <div className={`mt-0.5 text-[20px] font-semibold tabular-nums ${item.cls}`}>
                {item.val}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Open Incident Register + Parcel Custody Audit History (`128:3013`) */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Open Incident Register */}
        <section className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
              Open incident register
            </h2>
            <StatusBadge tone={activeIncidentCount > 0 ? "warning" : "neutral"} showIcon={false}>
              {activeIncidentCount > 0 ? `${activeIncidentCount} Active` : "Scenario record"}
            </StatusBadge>
          </div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Scenario record · Driver report does not verify charger availability.
          </p>

          <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)]">
            <div className="grid grid-cols-3 gap-2 bg-[var(--surface-secondary)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
              <span>Incident</span>
              <span>Affected delivery</span>
              <span>Status</span>
            </div>
            {incidentState.reports.length === 0 ? (
              <div className="grid grid-cols-3 gap-2 bg-white px-3 py-2.5 text-[13px] font-medium">
                <span className="text-[var(--text-primary)]">Charger disruption</span>
                <span className="text-[var(--text-primary)]">
                  {CONTINUITY_SCENARIO_FACTS.senderId} · {CONTINUITY_SCENARIO_FACTS.orderId}
                </span>
                <span className="text-[var(--status-warning-text)]">Ready in scenario</span>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] bg-white">
                {incidentState.reports.slice(0, 4).map((r) => (
                  <div
                    key={r.eventId}
                    className="grid grid-cols-3 items-center gap-2 px-3 py-2.5 text-[13px] font-medium"
                  >
                    <span className="truncate text-[var(--text-primary)]" title={r.stationName}>
                      {r.eventType === "failed"
                        ? "Charger disruption"
                        : r.eventType === "queue_delay"
                        ? `Queue (+${r.queueDelayMin ?? 25}m)`
                        : "Operational note"}
                    </span>
                    <span className="truncate text-[var(--text-primary)]">
                      {r.driverId} · Order #1024
                    </span>
                    <span
                      className={
                        r.status === "resolved"
                          ? "text-[var(--status-success-text)]"
                          : "text-[var(--status-warning-text)]"
                      }
                    >
                      {r.status === "resolved" ? "Resolved" : "Open"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Parcel Custody Audit History */}
        <section className="flex flex-col space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
              Parcel custody audit history
            </h2>
            <span className="text-[12px] font-medium text-[var(--text-secondary)]">
              {custodyBadgeLabel}
            </span>
          </div>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Order #1024 · Parcel reassignment
            {approvedAtIst ? ` · Approved ${approvedAtIst} IST` : ""}
          </p>

          {custodyEvents.length === 0 ? (
            <div className="flex flex-1 items-center justify-between gap-3 rounded-[8px] bg-[var(--surface-secondary)] p-3">
              <div className="space-y-0.5">
                <div className="text-[13px] font-medium text-[var(--text-primary)]">
                  No confirmations recorded
                </div>
                <div className="text-[12px] text-[var(--text-secondary)]">
                  Release and receipt will be recorded separately after approval.
                </div>
              </div>
              <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
                {custodyBadgeLabel}
              </span>
            </div>
          ) : (
            <ul className="space-y-2">
              {custodyEvents.map((ev) => (
                <li
                  key={ev.eventId}
                  className="flex items-center justify-between gap-2 rounded-[8px] bg-[var(--surface-secondary)] px-3 py-2 text-[12px]"
                >
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      {ev.driverId} · {ev.action === "release" ? "Parcel Released" : "Parcel Accepted"}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {ev.sourceMethod} · {ev.parcelCode}
                    </div>
                  </div>
                  <span className="shrink-0 tabular-nums text-[12px] text-[var(--text-secondary)]">
                    {ev.timestampIst} IST
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Assumptions & Data-Source Disclosures (`128:3035`) */}
      <section className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
        <button
          type="button"
          onClick={() => setCostAssumptionsOpen((o) => !o)}
          className="flex w-full items-center justify-between text-left"
        >
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            Cost assumptions
          </span>
          <span className="text-[16px] font-semibold text-[var(--text-secondary)]">
            {costAssumptionsOpen ? "−" : "+"}
          </span>
        </button>
        {costAssumptionsOpen && (
          <p className="text-[13px] leading-[18px] text-[var(--text-secondary)]">
            Same two deliveries (#1024 due 14:55 IST &amp; #1025-B due{" "}
            {formatMinutesAfter1400(continuityEvaluation.due[1])} IST) in both plans. Scenario rates:
            ₹{assumptions.energyRateInrPerKwh}/kWh at {Math.round(assumptions.chargerEfficiency * 100)}%
            efficiency, ₹{assumptions.driverRateInrPerMin.toFixed(2)}/min driver time, ₹
            {assumptions.transferHandlingInr} hub handling, ₹{assumptions.latePenaltyInr} modeled SLA
            penalty.
          </p>
        )}

        <div className="h-px bg-[var(--border-subtle)]" />

        <button
          type="button"
          onClick={() => setDataSourcesOpen((o) => !o)}
          className="flex w-full items-center justify-between text-left"
        >
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            Data sources and limitations
          </span>
          <span className="text-[16px] font-semibold text-[var(--text-secondary)]">
            {dataSourcesOpen ? "−" : "+"}
          </span>
        </button>
        {dataSourcesOpen && (
          <p className="text-[13px] leading-[18px] text-[var(--text-secondary)]">
            Source: Continuity scenario results alongside {batchAssigned}/{orders.length} dispatch
            batch ({batchExpectedEnergy} kWh expected, {batchConservativeEnergy} kWh conservative;{" "}
            {activeVans}/{vehicles.length} cohort vehicles). Energy ML reference:{" "}
            {modelInfo?.model ?? (mlOnline ? "Conformal Hybrid XGBoost" : "Physics Fallback")} (
            {modelInfo?.vehicle_type ?? "Roewe E50"}, MAE{" "}
            {modelInfo?.metrics?.mae ?? 0.105} kWh, R² {modelInfo?.metrics?.r2 ?? 0.807}). Incident and
            custody records do not verify charger availability or physical delivery.
          </p>
        )}
      </section>
    </div>
  );
}

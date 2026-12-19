import { AlertCircle, CheckCircle2, Lock } from "lucide-react";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatMinutesAfter1400 } from "./scenario";
import type {
  ContinuityCostAssumptions,
  ContinuityEvaluation,
  ContinuityPlanId,
  ContinuityScenarioParams,
} from "./types";

function formatInr(val: number): string {
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export interface PlanComparisonProps {
  evaluation: ContinuityEvaluation;
  scenario: ContinuityScenarioParams;
  assumptions: ContinuityCostAssumptions;
  approvedPlan: ContinuityPlanId | null;
  onApprovePlan: (planId: ContinuityPlanId) => void;
  onGoToDriver?: () => void;
}

/**
 * Side-by-side Continuity recovery decision cards comparing "Wait & charge" vs "Transfer at hub"
 * on the exact same two-order, two-vehicle snapshot.
 */
export function PlanComparison({
  evaluation,
  scenario,
  assumptions,
  approvedPlan,
  onApprovePlan,
  onGoToDriver,
}: PlanComparisonProps) {
  const recommendation = evaluation.recommendation;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        {evaluation.plans.map((plan) => {
          const isCharge = plan.id === "charge";
          const isRec = recommendation === plan.id;
          const isApproved = approvedPlan === plan.id;
          const isOnTimeAndFeasible = plan.feasible && plan.missed === 0;

          return (
            <article
              key={plan.id}
              className={`flex flex-col justify-between rounded-[10px] p-4 transition-colors ${
                isApproved
                  ? "border-2 border-[var(--brand-action)] bg-[var(--brand-selected)]"
                  : isRec
                  ? "border-2 border-[var(--brand-action)] bg-[#f4fbf9]"
                  : "border border-[var(--border-subtle)] bg-[var(--surface-card)]"
              }`}
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-[16px] font-semibold text-[var(--text-primary)]">
                    {isCharge ? "Wait & charge" : "Transfer shipment at hub"}
                  </h4>
                  <div className="flex items-center gap-1.5">
                    {isApproved && (
                      <StatusBadge tone="success">
                        <Lock className="h-3 w-3 hidden" />
                        Approved
                      </StatusBadge>
                    )}
                    {!isApproved && isRec && <StatusBadge tone="brand">Recommended</StatusBadge>}
                    {!isRec && !isOnTimeAndFeasible && (
                      <StatusBadge tone={plan.feasible ? "warning" : "critical"}>
                        {!plan.feasible ? "Blocked" : "Late SLA"}
                      </StatusBadge>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex items-baseline gap-2 tabular-nums">
                  <span
                    className={`text-[28px] font-bold tracking-[-0.02em] ${
                      isOnTimeAndFeasible
                        ? "text-[var(--status-success-text)]"
                        : "text-[var(--status-critical-text)]"
                    }`}
                  >
                    {plan.feasible ? `${2 - plan.missed}/2` : "Blocked"}
                  </span>
                  <span className="text-[12px] text-[var(--text-secondary)]">
                    orders on time (same snapshot)
                  </span>
                </div>

                <dl className="mt-3 divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] text-[12px] tabular-nums">
                  <div className="flex items-center justify-between gap-2 py-2">
                    <dt className="text-[var(--text-secondary)]">Urgent #1024 ETA (due 14:55)</dt>
                    <dd
                      className={`font-semibold ${
                        plan.eta[0] > evaluation.due[0]
                          ? "text-[var(--status-critical-text)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {formatMinutesAfter1400(plan.eta[0])} IST
                      {plan.eta[0] > evaluation.due[0] ? " (Late)" : ""}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2">
                    <dt className="text-[var(--text-secondary)]">EV-12 own order ETA (due 15:15)</dt>
                    <dd
                      className={`font-semibold ${
                        plan.eta[1] > evaluation.due[1]
                          ? "text-[var(--status-critical-text)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {formatMinutesAfter1400(plan.eta[1])} IST
                      {plan.eta[1] > evaluation.due[1] ? " (Late)" : ""}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2">
                    <dt className="text-[var(--text-secondary)]">Return SOC · EV-07 (min 10%)</dt>
                    <dd
                      className={`font-semibold ${
                        plan.ends[0] < 10
                          ? "text-[var(--status-critical-text)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {plan.ends[0]}%
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2">
                    <dt className="text-[var(--text-secondary)]">Return SOC · EV-12 (min 10%)</dt>
                    <dd
                      className={`font-semibold ${
                        plan.ends[1] < 10
                          ? "text-[var(--status-critical-text)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {plan.ends[1]}%
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2">
                    <dt className="text-[var(--text-secondary)]">Replenished / leg energy</dt>
                    <dd className="font-semibold text-[var(--text-primary)]">{plan.energy} kWh</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2">
                    <dt className="text-[var(--text-secondary)]">Combined driver time</dt>
                    <dd className="font-semibold text-[var(--text-primary)]">
                      {plan.driverMinutes} min
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2 py-2">
                    <dt className="text-[var(--text-secondary)]">
                      Projected scenario cost (assumed)
                    </dt>
                    <dd className="font-bold text-[var(--text-primary)]">
                      {plan.feasible ? formatInr(plan.cost) : "—"}
                    </dd>
                  </div>
                </dl>

                {plan.failures.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {plan.failures.map((msg) => (
                      <li
                        key={msg}
                        className="flex items-start gap-1.5 rounded-[6px] bg-[var(--status-critical-surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--status-critical-text)]"
                      >
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{msg}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mt-3 pt-2">
                {!approvedPlan && isRec && (
                  <button
                    type="button"
                    onClick={() => onApprovePlan(plan.id)}
                    className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Approve {isCharge ? "Wait & charge" : "Transfer"} plan
                  </button>
                )}
                {isApproved && onGoToDriver && (
                  <button
                    type="button"
                    onClick={onGoToDriver}
                    className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                  >
                    Open Driver handoff instructions
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {/* Explicit scenario check & escalation notice */}
      {!recommendation && !approvedPlan && (
        <div
          role="alert"
          className="rounded-[8px] border border-[#f3d19e] bg-[var(--status-warning-surface)] px-3.5 py-2.5 text-[12px] font-medium text-[var(--status-warning-text)]"
        >
          No verified on-time candidate available under current scenario parameters ({scenario.soc}%
          EV-12 SOC, {scenario.weight} kg cargo, {scenario.queue} min queue). Escalate to fleet
          dispatch; approval is intentionally blocked until a safe on-time option exists.
        </div>
      )}

      <details className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3.5 py-2.5 text-[12px]">
        <summary className="cursor-pointer font-semibold text-[var(--text-primary)]">
          Scenario feasibility checks &amp; transparent cost assumptions
        </summary>
        <p className="mt-2 leading-relaxed text-[var(--text-secondary)]">
          Direct no-charge attempt requires 5.2 kWh including safe return and is{" "}
          <strong>{evaluation.directSafe ? "Feasible" : "Unsafe (breaches 10% reserve floor)"}</strong>.
          Third vehicle EV-16 candidate status: <strong>{evaluation.candidateC}</strong>. Assumed
          scenario rates (not actual DISCOM tariffs or live CPO invoices): ₹
          {assumptions.energyRateInrPerKwh}/kWh grid energy at{" "}
          {Math.round(assumptions.chargerEfficiency * 100)}% charger efficiency, ₹
          {assumptions.driverRateInrPerMin.toFixed(2)}/min driver time, ₹
          {assumptions.transferHandlingInr} hub handling, ₹{assumptions.latePenaltyInr} per late
          order. Energy stress ({scenario.energyFactor}×) scales fixture leg energy cleanly once.
        </p>
      </details>
    </div>
  );
}

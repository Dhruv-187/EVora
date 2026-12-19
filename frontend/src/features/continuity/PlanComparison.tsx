import { AlertCircle, CheckCircle2 } from "lucide-react";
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
 * Approved Figma `Compare recovery plans` decision panel (`128:2819`) comparing
 * Wait and charge vs Parcel transfer on the exact same two-order, two-vehicle scenario.
 */
export function PlanComparison({
  evaluation,
  scenario,
  assumptions,
  approvedPlan,
  onApprovePlan,
  onGoToDriver,
}: PlanComparisonProps) {
  const chargePlan = evaluation.plans.find((p) => p.id === "charge");
  const relayPlan = evaluation.plans.find((p) => p.id === "relay");
  const recommendation = evaluation.recommendation;
  const activeRecId: ContinuityPlanId | null = approvedPlan ?? recommendation;

  const costDiff =
    chargePlan?.feasible && relayPlan?.feasible
      ? Math.round((chargePlan.cost - relayPlan.cost) * 100) / 100
      : null;

  const chargeOnTimeText = chargePlan
    ? chargePlan.feasible
      ? `${2 - chargePlan.missed} / 2`
      : "Blocked"
    : "—";
  const relayOnTimeText = relayPlan
    ? relayPlan.feasible
      ? `${2 - relayPlan.missed} / 2`
      : "Blocked"
    : "—";

  const recHeadline =
    activeRecId === "relay"
      ? "Parcel transfer"
      : activeRecId === "charge"
      ? "Wait and charge"
      : "Manual escalation";

  const recRationale =
    activeRecId === "relay"
      ? "Transfer is expected to keep both deliveries on time. Waiting to charge puts one at risk."
      : activeRecId === "charge"
      ? "Low charger queue keeps Order #1024 on time via backup CS-09 without cargo transfer."
      : `No plan meets deadline & reserve under current parameters (${scenario.soc}% EV-12 SOC, ${scenario.weight} kg cargo).`;

  const failureNotes = [
    ...(chargePlan?.failures ?? []).map((f) => `Wait & charge: ${f}`),
    ...(relayPlan?.failures ?? []).map((f) => `Parcel transfer: ${f}`),
  ];

  return (
    <div className="flex flex-col justify-between gap-4 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5">
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
            Compare recovery plans
          </h2>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Scenario results for the same two deliveries
          </p>
        </div>

        {/* Scenario Result Matrix (`128:2822`) */}
        <div className="overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
          {/* Header Row */}
          <div className="grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 bg-[var(--surface-elevated)] px-3 py-3 text-[12px]">
            <span className="text-[var(--text-secondary)]">Scenario metric</span>
            <span
              className={`font-medium ${
                activeRecId === "charge"
                  ? "text-[var(--brand-pressed)]"
                  : "text-[var(--text-primary)]"
              }`}
            >
              Wait and charge
            </span>
            <span
              className={`font-medium ${
                activeRecId === "relay" || activeRecId === null
                  ? "text-[var(--brand-pressed)]"
                  : "text-[var(--text-primary)]"
              }`}
            >
              Parcel transfer
            </span>
          </div>

          <div className="divide-y divide-[var(--border-subtle)] tabular-nums">
            {/* Expected on time (highlighted #e8f6f5 row matching Figma `128:2830`) */}
            <div className="grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 bg-[var(--surface-hover)] px-3 py-3.5">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                Expected on time
              </span>
              <span
                className={`text-[17px] font-semibold ${
                  chargePlan && chargePlan.feasible && chargePlan.missed === 0
                    ? "text-[var(--brand-pressed)]"
                    : "text-[var(--text-primary)]"
                }`}
              >
                {chargeOnTimeText}
              </span>
              <span
                className={`text-[17px] font-semibold ${
                  relayPlan && relayPlan.feasible && relayPlan.missed === 0
                    ? "text-[var(--brand-pressed)]"
                    : "text-[var(--status-critical-text)]"
                }`}
              >
                {relayOnTimeText}
              </span>
            </div>

            {/* Order #1024 ETA */}
            <div className="grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 px-3 py-3 text-[13px]">
              <span className="font-medium text-[var(--text-primary)]">Order #1024 ETA</span>
              <span
                className={
                  chargePlan && chargePlan.eta[0] > evaluation.due[0]
                    ? "font-medium text-[var(--status-critical-text)]"
                    : "text-[var(--text-primary)]"
                }
              >
                {chargePlan ? `${formatMinutesAfter1400(chargePlan.eta[0])} IST` : "—"}
              </span>
              <span
                className={
                  relayPlan && relayPlan.eta[0] <= evaluation.due[0]
                    ? "font-medium text-[var(--brand-pressed)]"
                    : "text-[var(--text-primary)]"
                }
              >
                {relayPlan && relayPlan.feasible
                  ? `${formatMinutesAfter1400(relayPlan.eta[0])} IST`
                  : "Blocked"}
              </span>
            </div>

            {/* Scenario Energy */}
            <div className="grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 px-3 py-3 text-[13px]">
              <span className="font-medium text-[var(--text-primary)]">Modeled energy</span>
              <span className="text-[var(--text-secondary)]">
                {chargePlan ? `${chargePlan.energy} kWh` : "—"}
              </span>
              <span className="text-[var(--text-secondary)]">
                {relayPlan ? `${relayPlan.energy} kWh` : "—"}
              </span>
            </div>

            {/* Modeled Cost */}
            <div className="grid grid-cols-[1.2fr_1fr_1fr] items-center gap-2 px-3 py-3.5 text-[13px]">
              <span className="font-medium text-[var(--text-primary)]">Modeled cost</span>
              <span className="font-medium text-[var(--text-primary)]">
                {chargePlan?.feasible ? formatInr(chargePlan.cost) : "—"}
              </span>
              <span className="font-medium text-[var(--brand-pressed)]">
                {relayPlan?.feasible ? formatInr(relayPlan.cost) : "—"}
              </span>
            </div>
          </div>
        </div>

        {/* Recommended Plan Callout (`128:2850`) */}
        <div className="space-y-2 rounded-[8px] bg-[var(--surface-hover)] p-4">
          <div className="text-[12px] font-medium uppercase tracking-[0.04em] text-[var(--brand-pressed)]">
            {approvedPlan ? "APPROVED RECOVERY" : "RECOMMENDED"}
          </div>
          <div className="text-[17px] font-semibold text-[var(--text-primary)]">{recHeadline}</div>
          <p className="text-[13px] leading-[18px] text-[var(--text-primary)]">{recRationale}</p>
          {costDiff !== null && activeRecId === "relay" && costDiff > 0 && (
            <>
              <div className="h-px bg-[var(--border-subtle)]" />
              <div className="flex items-baseline gap-2 pt-0.5 tabular-nums">
                <span className="text-[17px] font-semibold text-[var(--brand-pressed)]">
                  {formatInr(costDiff)}
                </span>
                <span className="text-[12px] text-[var(--text-secondary)]">lower modeled cost</span>
              </div>
            </>
          )}
          {costDiff !== null && activeRecId === "charge" && costDiff < 0 && (
            <>
              <div className="h-px bg-[var(--border-subtle)]" />
              <div className="flex items-baseline gap-2 pt-0.5 tabular-nums">
                <span className="text-[17px] font-semibold text-[var(--brand-pressed)]">
                  {formatInr(Math.abs(costDiff))}
                </span>
                <span className="text-[12px] text-[var(--text-secondary)]">lower modeled cost</span>
              </div>
            </>
          )}
        </div>

        {failureNotes.length > 0 && (
          <ul className="space-y-1.5">
            {failureNotes.map((msg) => (
              <li
                key={msg}
                className="flex items-start gap-1.5 rounded-[6px] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] font-medium text-[var(--status-critical-text)]"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{msg}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Primary Approval Action (`128:2859`) */}
      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        {!approvedPlan && recommendation ? (
          <button
            type="button"
            onClick={() => onApprovePlan(recommendation)}
            className="touch-target inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[6px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
          >
            <CheckCircle2 className="h-4 w-4" />
            Approve recovery
          </button>
        ) : approvedPlan && onGoToDriver ? (
          <button
            type="button"
            onClick={onGoToDriver}
            className="touch-target inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[6px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
          >
            Open Driver handoff instructions
          </button>
        ) : null}

        <p className="text-[12px] text-[var(--text-secondary)]">
          Demo approval starts custody. It does not confirm transfer or delivery.
        </p>

        {/* Transparent Scenario Rates Disclosure */}
        <details className="pt-1 text-[12px] text-[var(--text-secondary)]">
          <summary className="cursor-pointer font-medium hover:text-[var(--text-primary)]">
            View assumed costs &amp; reserve checks
          </summary>
          <p className="mt-1.5 leading-relaxed">
            Direct no-charge attempt (5.2 kWh) is{" "}
            <strong>{evaluation.directSafe ? "Feasible" : "Unsafe (breaches 10% floor)"}</strong>.
            Third candidate EV-16: <strong>{evaluation.candidateC}</strong>. Rates: ₹
            {assumptions.energyRateInrPerKwh}/kWh at {Math.round(assumptions.chargerEfficiency * 100)}%
            efficiency, ₹{assumptions.driverRateInrPerMin.toFixed(2)}/min driver time, ₹
            {assumptions.transferHandlingInr} hub handling, ₹{assumptions.latePenaltyInr} late
            penalty.
          </p>
        </details>
      </div>
    </div>
  );
}

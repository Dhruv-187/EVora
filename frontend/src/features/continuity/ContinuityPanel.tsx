import { ArrowRight, RotateCcw, ShieldAlert } from "lucide-react";
import { DemoLabel } from "../../components/qr/DemoLabel";
import { ProvenanceBadge } from "../../components/ProvenanceBadge";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { CustodyTimeline } from "./CustodyTimeline";
import { PlanComparison } from "./PlanComparison";
import {
  CONTINUITY_PARCEL_CODE,
  CONTINUITY_SCENARIO_FACTS,
  formatMinutesAfter1400,
} from "./scenario";
import type {
  ContinuityEvaluation,
  ContinuityPlanId,
  ContinuityScenarioParams,
  ContinuityState,
} from "./types";

export interface ContinuityPanelProps {
  continuityState: ContinuityState;
  evaluation: ContinuityEvaluation;
  cs12IncidentReported: boolean;
  onUpdateParam: (key: keyof ContinuityScenarioParams, value: number) => void;
  onApprovePlan: (planId: ContinuityPlanId) => void;
  onGoToDriver: () => void;
  onResetScenario: () => void;
}

/**
 * Controlled two-vehicle Continuity recovery comparison panel inside Resilience Lab.
 * Runs cleanly side-by-side without contaminating backend API simulation results.
 */
export function ContinuityPanel({
  continuityState,
  evaluation,
  cs12IncidentReported,
  onUpdateParam,
  onApprovePlan,
  onGoToDriver,
  onResetScenario,
}: ContinuityPanelProps) {
  const { scenario, assumptions, approvedPlan, approvedAtIst, custodyState, custodyEvents, lastError } =
    continuityState;
  const locked = approvedPlan !== null;
  const chargePlan = evaluation.plans.find((p) => p.id === "charge");
  const relayPlan = evaluation.plans.find((p) => p.id === "relay");
  const projectedSavings =
    chargePlan?.feasible && relayPlan?.feasible
      ? Math.round((chargePlan.cost - relayPlan.cost) * 100) / 100
      : null;

  return (
    <section
      aria-label="EVora Continuity Recovery Comparison"
      className="space-y-4 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 sm:p-5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--brand-action)]">
              Nagpur Controlled Continuity Scenario · Incident 14:10 IST
            </span>
            <ProvenanceBadge source="Scenario Assumption" compact />
            {cs12IncidentReported ? (
              <StatusBadge tone="critical">CS-12 Incident Reported</StatusBadge>
            ) : (
              <StatusBadge tone="neutral">CS-12 Scenario Ready</StatusBadge>
            )}
          </div>
          <h2 className="text-[20px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            Protect the delivery: Wait &amp; charge vs Authorized hub transfer
          </h2>
          <p className="text-[13px] text-[var(--text-secondary)]">
            CS-12 outage · Urgent Order #1024 due 14:55 IST · Two vehicles (EV-07 &amp; EV-12), same
            two commitments and safe return.
          </p>
        </div>

        <button
          type="button"
          onClick={onResetScenario}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset demo
        </button>
      </div>

      {/* Schematic Flow Bar (clearly labeled not road geometry) */}
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <div className="min-w-[120px] flex-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-center font-semibold text-[var(--text-primary)]">
            Manish Nagar (CS-12)
            <div className="text-[11px] font-normal text-[var(--text-secondary)]">
              EV-07 · {CONTINUITY_SCENARIO_FACTS.senderStartSocPct}% SOC
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--brand-action)]" aria-hidden="true" />
          <div className="min-w-[140px] flex-1 rounded-[8px] border border-[var(--brand-action)]/40 bg-[#f4fbf9] px-3 py-2 text-center font-semibold text-[var(--brand-action)]">
            {evaluation.recommendation === "relay"
              ? "Authorized Transfer Hub"
              : evaluation.recommendation === "charge"
              ? "CS-09 Backup Charger"
              : "Escalate (No safe route)"}
            <div className="text-[11px] font-normal text-[var(--text-secondary)]">
              {evaluation.recommendation === "relay"
                ? `Meet ${formatMinutesAfter1400(evaluation.meet)} IST (5 min handoff)`
                : evaluation.recommendation === "charge"
                ? `Queue ${scenario.queue} min · ${evaluation.chargingMinutes} min charge`
                : "Manual fleet reassignment required"}
            </div>
          </div>
          <ArrowRight className="h-4 w-4 shrink-0 text-[var(--brand-action)]" aria-hidden="true" />
          <div className="min-w-[120px] flex-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-center font-semibold text-[var(--text-primary)]">
            MIHAN Logistics Park
            <div className="text-[11px] font-normal text-[var(--text-secondary)]">
              Urgent #1024 · {scenario.weight} kg sealed cargo
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
          <span>
            Schematic workflow · Fixture energy/time assumptions only (no live CAN-bus telemetry or
            actual OCPI status).
          </span>
          {projectedSavings !== null && evaluation.recommendation === "relay" && (
            <span className="font-semibold text-[var(--brand-action)]">
              Projected savings vs charging: ₹
              {projectedSavings.toLocaleString("en-IN", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </span>
          )}
        </div>
      </div>

      {lastError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[8px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] font-medium text-[var(--status-critical-text)]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{lastError}</span>
        </div>
      )}

      {/* Main Split: Comparison Cards + Editable Scenario Controls */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-8">
          <PlanComparison
            evaluation={evaluation}
            scenario={scenario}
            assumptions={assumptions}
            approvedPlan={approvedPlan}
            onApprovePlan={onApprovePlan}
            onGoToDriver={onGoToDriver}
          />
        </div>

        <aside className="space-y-4 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-4 lg:col-span-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-[var(--text-primary)]">
              Scenario Controls
            </h3>
            {locked && <StatusBadge tone="brand">Locked on approval</StatusBadge>}
          </div>

          <div className="space-y-3.5 text-[12px]">
            <label className="block">
              <div className="flex justify-between font-semibold text-[var(--text-primary)]">
                <span>Backup queue wait</span>
                <span className="tabular-nums text-[var(--brand-action)]">{scenario.queue} min</span>
              </div>
              <input
                type="range"
                aria-label="Backup queue wait"
                min={0}
                max={60}
                step={5}
                value={scenario.queue}
                disabled={locked}
                onChange={(e) => onUpdateParam("queue", Number(e.target.value))}
                className="mt-1.5 w-full accent-[#08776d]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between font-semibold text-[var(--text-primary)]">
                <span>Rescue EV-12 battery</span>
                <span className="tabular-nums text-[var(--brand-action)]">{scenario.soc}% SOC</span>
              </div>
              <input
                type="range"
                aria-label="Rescue EV-12 battery"
                min={10}
                max={90}
                step={5}
                value={scenario.soc}
                disabled={locked}
                onChange={(e) => onUpdateParam("soc", Number(e.target.value))}
                className="mt-1.5 w-full accent-[#08776d]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between font-semibold text-[var(--text-primary)]">
                <span>Urgent cargo weight</span>
                <span className="tabular-nums text-[var(--brand-action)]">{scenario.weight} kg</span>
              </div>
              <input
                type="range"
                aria-label="Urgent cargo weight"
                min={20}
                max={400}
                step={20}
                value={scenario.weight}
                disabled={locked}
                onChange={(e) => onUpdateParam("weight", Number(e.target.value))}
                className="mt-1.5 w-full accent-[#08776d]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between font-semibold text-[var(--text-primary)]">
                <span>Consumption stress</span>
                <span className="tabular-nums text-[var(--brand-action)]">
                  {scenario.energyFactor.toFixed(1)}×
                </span>
              </div>
              <input
                type="range"
                aria-label="Consumption stress"
                min={1}
                max={1.5}
                step={0.1}
                value={scenario.energyFactor}
                disabled={locked}
                onChange={(e) => onUpdateParam("energyFactor", Number(e.target.value))}
                className="mt-1.5 w-full accent-[#08776d]"
              />
            </label>
          </div>

          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3 text-[12px] tabular-nums">
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">Backup energy needed</span>
              <strong>{evaluation.needed.toFixed(2)} kWh</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">Backup charge time (10 kW)</span>
              <strong>{evaluation.chargingMinutes} min</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text-secondary)]">Assumed capacity</span>
              <strong>21.6 kWh (10% floor)</strong>
            </div>
          </div>

          {approvedPlan === "relay" && (
            <DemoLabel
              code={CONTINUITY_PARCEL_CODE}
              title="Order #1024 · Sealed Cargo Label"
              subtitle="Print or download PNG to verify QR release & receipt in Driver view."
              compact
            />
          )}
        </aside>
      </div>

      {/* Custody Chain Timeline */}
      <CustodyTimeline
        approvedPlan={approvedPlan}
        custodyState={custodyState}
        custodyEvents={custodyEvents}
        approvedAtIst={approvedAtIst}
      />
    </section>
  );
}

import { useState } from "react";
import { RotateCcw, ShieldAlert, SlidersHorizontal } from "lucide-react";
import { NagpurMap } from "../../components/NagpurMap";
import { DemoLabel } from "../../components/qr/DemoLabel";
import { ProvenanceBadge } from "../../components/ProvenanceBadge";
import type { ChargerStation, DemoVehicle } from "../../types/voltguard";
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
  vehicles: DemoVehicle[];
  chargers: ChargerStation[];
  onUpdateParam: (key: keyof ContinuityScenarioParams, value: number) => void;
  onApprovePlan: (planId: ContinuityPlanId) => void;
  onGoToDriver: () => void;
  onResetScenario: () => void;
}

// Controlled Nagpur corridor GeoJSON coordinates ([lon, lat]) for schematic Continuity map view
const ORIGINAL_CORRIDOR_GEOJSON: [number, number][] = [
  [79.0642, 21.1135], // EV-07 Wardha Rd
  [79.0748, 21.0842], // CS-12 Manish Nagar
  [79.037, 21.0385],  // MIHAN
];

const CHARGING_DETOUR_GEOJSON: [number, number][] = [
  [79.0642, 21.1135], // EV-07
  [79.0655, 21.0706], // CS-09 Backup
  [79.037, 21.0385],  // MIHAN
];

const PARCEL_TRANSFER_GEOJSON: [number, number][] = [
  [79.0882, 21.1498], // Receiving EV-12 Depot
  [79.076, 21.132],   // Mid-corridor
  [79.0648, 21.092],  // Authorized Transfer Hub
  [79.051, 21.064],
  [79.037, 21.0385],  // MIHAN delivery
];

/**
 * Approved Figma `EVora Continuity` layout (`128:2605`) with:
 * - Header + Simulated badge + Reset demo
 * - 4-column Incident Summary bar
 * - 60/40 Nagpur Recovery Map + Custody confirmation vs Compare recovery plans
 * - Clean collapsible Scenario Controls + Sealed Cargo QR label
 */
export function ContinuityPanel({
  continuityState,
  evaluation,
  cs12IncidentReported,
  vehicles,
  chargers,
  onUpdateParam,
  onApprovePlan,
  onGoToDriver,
  onResetScenario,
}: ContinuityPanelProps) {
  const [controlsOpen, setControlsOpen] = useState(false);

  const { scenario, assumptions, approvedPlan, approvedAtIst, custodyState, custodyEvents, lastError } =
    continuityState;
  const locked = approvedPlan !== null;

  const continuityVehicles = vehicles.filter(
    (v) => v.vehicle_id === "EV-07" || v.vehicle_id === "EV-12"
  );
  const senderVehicle = continuityVehicles.find((v) => v.vehicle_id === "EV-07");
  const receiverVehicle = continuityVehicles.find((v) => v.vehicle_id === "EV-12");
  const continuityChargers = chargers.filter(
    (c) => c.id === "CS-12" || c.id === "CS-09" || c.id === "CS-19"
  );

  return (
    <section aria-label="EVora Continuity" className="space-y-4">
      {/* Header Row (`128:2723`) */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-[var(--text-primary)]">
            EVora Continuity
          </h1>
          <p className="text-[13px] text-[var(--text-secondary)]">
            Review recovery options for a disrupted delivery.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ProvenanceBadge source="Simulated" />
          <button
            type="button"
            onClick={() => setControlsOpen((o) => !o)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {controlsOpen ? "Hide parameters" : "Scenario parameters"}
          </button>
          <button
            type="button"
            onClick={onResetScenario}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset demo
          </button>
        </div>
      </header>

      {/* 4-Column Incident Summary Strip (`128:2729`) */}
      <div className="grid grid-cols-2 gap-4 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 lg:grid-cols-4">
        <div className="space-y-1">
          <div className="text-[12px] uppercase tracking-[0.02em] text-[var(--text-secondary)]">
            AFFECTED VEHICLE
          </div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            {CONTINUITY_SCENARIO_FACTS.senderId} · {senderVehicle?.driver ?? CONTINUITY_SCENARIO_FACTS.senderDriver}
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[12px] uppercase tracking-[0.02em] text-[var(--text-secondary)]">
            AFFECTED DELIVERY
          </div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            Order #1024 · MIHAN
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[12px] uppercase tracking-[0.02em] text-[var(--text-secondary)]">
            DISRUPTION
          </div>
          <div className="text-[13px] font-medium text-[var(--status-critical-text)]">
            {cs12IncidentReported
              ? "CS-12 reported unavailable"
              : "Charger unavailable in scenario"}
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[12px] uppercase tracking-[0.02em] text-[var(--text-secondary)]">
            BATTERY CONSTRAINT
          </div>
          <div className="text-[13px] font-medium text-[var(--text-primary)]">
            Reserve at risk ({CONTINUITY_SCENARIO_FACTS.senderStartSocPct}% SOC)
          </div>
        </div>
      </div>

      {lastError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[8px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-3.5 py-2.5 text-[12px] font-medium text-[var(--status-critical-text)]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{lastError}</span>
        </div>
      )}

      {/* Primary 60/40 Split (`128:2742`) */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left Column (Map + Custody Confirmation) */}
        <div className="min-w-0 space-y-4 lg:col-span-7">
          <div className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
            <div className="space-y-0.5">
              <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
                Nagpur recovery map
              </h2>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Schematic routes and locations · not live tracking
              </p>
            </div>

            <NagpurMap
              vehicles={continuityVehicles}
              chargers={continuityChargers}
              selectedVehicleId="EV-07"
              selectedStationId="CS-12"
              recommendedBackupStationIds={["CS-09"]}
              stationLabelMode="name"
              depotLocation={{ lat: 21.1498, lon: 79.0882, label: "Receiving EV-12" }}
              destinationLocation={{ lat: 21.0385, lon: 79.037, label: "MIHAN delivery" }}
              primaryRouteGeoJson={PARCEL_TRANSFER_GEOJSON}
              altRouteGeoJson={CHARGING_DETOUR_GEOJSON}
              disruptedRouteGeoJson={ORIGINAL_CORRIDOR_GEOJSON}
              showAllVehicleRoutes={false}
              routeIsEstimated={false}
              fitBoundsKey="continuity-nagpur-corridor"
              fitBoundsPoints={[
                [21.1498, 79.0882],
                [21.0842, 79.0748],
                [21.0706, 79.0655],
                [21.0385, 79.037],
              ]}
              heightClassName="h-[340px]"
            />

            {/* Map Legend (`128:2782`) */}
            <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-[2px] w-4 border-t-2 border-dashed border-[#b42318]" />
                Original route
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-[2px] w-4 border-t-2 border-dashed border-[#7c3aed]" />
                Charging option
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-[3px] w-4 rounded bg-[var(--brand-action)]" />
                Parcel transfer
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="inline-block h-2 w-2 rotate-45 bg-[var(--text-primary)]" />
                Handoff ({formatMinutesAfter1400(evaluation.meet)} IST)
              </span>
            </div>
          </div>

          <CustodyTimeline
            approvedPlan={approvedPlan}
            custodyState={custodyState}
            custodyEvents={custodyEvents}
            approvedAtIst={approvedAtIst}
            senderDriverName={senderVehicle?.driver}
            receiverDriverName={receiverVehicle?.driver}
          />
        </div>

        {/* Right Column (Compare recovery plans) */}
        <div className="min-w-0 space-y-4 lg:col-span-5">
          <PlanComparison
            evaluation={evaluation}
            scenario={scenario}
            assumptions={assumptions}
            approvedPlan={approvedPlan}
            onApprovePlan={onApprovePlan}
            onGoToDriver={onGoToDriver}
          />

          {approvedPlan === "relay" && (
            <DemoLabel
              code={CONTINUITY_PARCEL_CODE}
              title="Order #1024 · Sealed Cargo Label"
              subtitle="Use in Driver mode to scan QR release & receipt."
              compact
            />
          )}
        </div>
      </div>

      {/* Expandable Interactive Scenario Parameters (preserves sensitivity slider testing cleanly) */}
      {controlsOpen && (
        <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Interactive Scenario Controls {locked ? "(Locked on approval)" : ""}
            </h3>
            <span className="text-[12px] text-[var(--text-secondary)]">
              Backup energy needed: {evaluation.needed.toFixed(2)} kWh · Charge time:{" "}
              {evaluation.chargingMinutes} min (10 kW) · 21.6 kWh / 10% floor
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-[12px]">
            <label className="block">
              <div className="flex justify-between font-medium text-[var(--text-primary)]">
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
                className="mt-1.5 w-full accent-[#087f7b]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between font-medium text-[var(--text-primary)]">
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
                className="mt-1.5 w-full accent-[#087f7b]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between font-medium text-[var(--text-primary)]">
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
                className="mt-1.5 w-full accent-[#087f7b]"
              />
            </label>

            <label className="block">
              <div className="flex justify-between font-medium text-[var(--text-primary)]">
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
                className="mt-1.5 w-full accent-[#087f7b]"
              />
            </label>
          </div>
        </div>
      )}
    </section>
  );
}

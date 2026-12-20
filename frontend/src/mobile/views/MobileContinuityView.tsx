import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  QrCode,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import { NagpurMap } from "../../components/NagpurMap";
import { DemoLabel } from "../../components/qr/DemoLabel";
import { ProvenanceBadge } from "../../components/ProvenanceBadge";
import { useAppState } from "../../context/AppStateContext";
import { CustodyTimeline } from "../../features/continuity/CustodyTimeline";
import {
  CONTINUITY_PARCEL_CODE,
  CONTINUITY_SCENARIO_FACTS,
  formatMinutesAfter1400,
} from "../../features/continuity/scenario";
import type { ContinuityPlanId } from "../../features/continuity/types";
import { MobileBottomSheet } from "../components/MobileBottomSheet";

const ORIGINAL_CORRIDOR_GEOJSON: [number, number][] = [
  [79.0642, 21.1135],
  [79.0748, 21.0842],
  [79.037, 21.0385],
];

const CHARGING_DETOUR_GEOJSON: [number, number][] = [
  [79.0642, 21.1135],
  [79.0655, 21.0706],
  [79.037, 21.0385],
];

const PARCEL_TRANSFER_GEOJSON: [number, number][] = [
  [79.0882, 21.1498],
  [79.076, 21.132],
  [79.0648, 21.092],
  [79.051, 21.064],
  [79.037, 21.0385],
];

function formatInr(val: number): string {
  return `₹${val.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Priority 2 Mobile Hero Workflow — EVora Continuity:
 * Disruption -> Recovery Route Map -> Plan Comparison -> Sticky Approval -> Two-Party QR Custody.
 */
export function MobileContinuityView({
  onSwitchToDriverScan,
}: {
  onSwitchToDriverScan: () => void;
}) {
  const {
    vehicles,
    drivers,
    chargers,
    incidentState,
    continuityState,
    continuityEvaluation,
    updateContinuityParam,
    approveContinuityPlan,
    resetAllScenarios,
  } = useAppState();

  const [paramsSheetOpen, setParamsSheetOpen] = useState(false);
  const [selectedPlanToApprove, setSelectedPlanToApprove] = useState<ContinuityPlanId | null>(null);

  const { scenario, assumptions, approvedPlan, approvedAtIst, custodyState, custodyEvents, lastError } =
    continuityState;
  const locked = approvedPlan !== null;

  const cs12IncidentReported = incidentState.reports.some(
    (r) => r.stationId === "CS-12" && r.status === "active"
  );

  const senderDriverName = useMemo(
    () =>
      drivers.find((d) => d.assigned_vehicle_id === "EV-07")?.name ??
      vehicles.find((v) => v.vehicle_id === "EV-07")?.driver ??
      CONTINUITY_SCENARIO_FACTS.senderDriver,
    [drivers, vehicles]
  );
  const receiverDriverName = useMemo(
    () =>
      drivers.find((d) => d.assigned_vehicle_id === "EV-12")?.name ??
      vehicles.find((v) => v.vehicle_id === "EV-12")?.driver ??
      CONTINUITY_SCENARIO_FACTS.receiverDriver,
    [drivers, vehicles]
  );

  const chargePlan = continuityEvaluation.plans.find((p) => p.id === "charge");
  const relayPlan = continuityEvaluation.plans.find((p) => p.id === "relay");
  const recPlanId = continuityEvaluation.recommendation;
  const activeCandidatePlan: ContinuityPlanId | null =
    selectedPlanToApprove ?? recPlanId;

  const continuityVehicles = useMemo(
    () => vehicles.filter((v) => v.vehicle_id === "EV-07" || v.vehicle_id === "EV-12"),
    [vehicles]
  );
  const continuityChargers = useMemo(
    () => chargers.filter((c) => c.id === "CS-12" || c.id === "CS-09" || c.id === "CS-19"),
    [chargers]
  );

  const costDiff =
    chargePlan?.feasible && relayPlan?.feasible
      ? Math.round((chargePlan.cost - relayPlan.cost) * 100) / 100
      : null;

  const canApproveSelected =
    !locked &&
    ((activeCandidatePlan === "relay" && relayPlan?.feasible) ||
      (activeCandidatePlan === "charge" && chargePlan?.feasible));

  return (
    <div className="space-y-3.5">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h1 className="text-[18px] font-semibold leading-[24px] text-[#142330] min-[375px]:text-[20px]">
              EVora Continuity
            </h1>
            <ProvenanceBadge source="Simulated" compact />
          </div>
          <p className="mt-0.5 text-[12px] text-[#5b6b78]">
            Outage recovery &amp; two-party parcel custody
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setParamsSheetOpen(true)}
            aria-label="Scenario parameters"
            className="inline-flex min-h-[40px] items-center gap-1 rounded-[8px] border border-[#ccd5de] bg-white px-2.5 text-[11px] font-semibold text-[#142330]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Tune
          </button>
          <button
            type="button"
            onClick={resetAllScenarios}
            aria-label="Reset scenario"
            className="inline-flex min-h-[40px] items-center gap-1 rounded-[8px] border border-[#ccd5de] bg-white px-2.5 text-[11px] font-semibold text-[#142330]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Compact 2x2 Incident Summary Card */}
      <section className="grid grid-cols-2 gap-2.5 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[#5b6b78]">
            Affected Vehicle
          </div>
          <div className="mt-0.5 truncate text-[12px] font-semibold text-[#142330]">
            {CONTINUITY_SCENARIO_FACTS.senderId} · {senderDriverName}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[#5b6b78]">
            Delivery
          </div>
          <div className="mt-0.5 truncate text-[12px] font-semibold text-[#142330]">
            Order #1024 · MIHAN
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[#5b6b78]">
            Disruption
          </div>
          <div className="mt-0.5 text-[12px] font-semibold leading-snug text-[#b42318]">
            {cs12IncidentReported ? "CS-12 reported down" : "CS-12 offline (Scenario)"}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[#5b6b78]">
            Battery Constraint
          </div>
          <div className="mt-0.5 truncate text-[12px] font-semibold text-[#142330]">
            {CONTINUITY_SCENARIO_FACTS.senderStartSocPct}% SOC · Reserve at risk
          </div>
        </div>
      </section>

      {lastError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[8px] border border-[#f5c2bf] bg-[#fef3f2] px-3 py-2 text-[12px] font-medium text-[#b42318]"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{lastError}</span>
        </div>
      )}

      {/* Nagpur Recovery Map */}
      <section className="space-y-2 rounded-[10px] border border-[#e3e8ed] bg-white p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#142330]">Nagpur Recovery Routes</h2>
            <p className="text-[11px] text-[#5b6b78]">
              Handoff target EV-12 ({receiverDriverName}) · {formatMinutesAfter1400(continuityEvaluation.meet)} IST
            </p>
          </div>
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
          fitBoundsKey="continuity-mobile-corridor"
          fitBoundsPoints={[
            [21.1498, 79.0882],
            [21.0842, 79.0748],
            [21.0706, 79.0655],
            [21.0385, 79.037],
          ]}
          heightClassName="h-[250px]"
        />

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#5b6b78]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[2px] w-3.5 border-t-2 border-dashed border-[#b42318]" />
            Original
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[2px] w-3.5 border-t-2 border-dashed border-[#7c3aed]" />
            Wait &amp; charge
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#08776D]">
            <span className="h-[3px] w-3.5 rounded bg-[#08776D]" />
            Parcel transfer
          </span>
        </div>
      </section>

      {/* Engine-Evaluated Recovery Plan Comparison */}
      <section className="space-y-3 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#142330]">Compare Recovery Plans</h2>
            <p className="text-[11px] text-[#5b6b78]">
              Actual scenario calculation for Order #1024 + #1025-B
            </p>
          </div>
        </div>

        {/* Option Picker Pills (when unlocked) */}
        {!locked && (
          <div className="grid grid-cols-2 gap-2">
            {(["relay", "charge"] as const).map((pid) => {
              const p = pid === "relay" ? relayPlan : chargePlan;
              const isSelected = activeCandidatePlan === pid;
              const isRec = recPlanId === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  disabled={!p?.feasible}
                  onClick={() => setSelectedPlanToApprove(pid)}
                  className={`flex min-h-[54px] flex-col justify-between rounded-[8px] border p-2.5 text-left transition-colors ${
                    isSelected
                      ? "border-[#08776D] bg-[#e8f6f5]"
                      : "border-[#e3e8ed] bg-[#f8fafc]"
                  } disabled:opacity-50`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12px] font-semibold text-[#142330]">
                      {pid === "relay" ? "Parcel Transfer" : "Wait & Charge"}
                    </span>
                    {isRec && (
                      <span className="rounded bg-[#08776D] px-1.5 py-0.5 text-[9px] font-bold text-white">
                        REC
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-medium tabular-nums text-[#5b6b78]">
                    {p?.feasible ? `${2 - p.missed}/2 on time · ${formatInr(p.cost)}` : "Blocked"}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Comparison Matrix */}
        <div className="overflow-hidden rounded-[8px] border border-[#e3e8ed] tabular-nums">
          <div className="grid grid-cols-[1.15fr_1fr_1fr] gap-2 bg-[#eff3f6] px-2.5 py-2 text-[10px] font-semibold uppercase tracking-[0.04em] text-[#5b6b78]">
            <span>Metric</span>
            <span>Charge</span>
            <span className="text-[#08776D]">Transfer</span>
          </div>
          <div className="divide-y divide-[#e3e8ed] text-[12px]">
            <div className="grid grid-cols-[1.15fr_1fr_1fr] items-center gap-2 bg-[#e8f6f5] px-2.5 py-2.5">
              <span className="font-medium text-[#142330]">On time</span>
              <span className="font-semibold text-[#142330]">
                {chargePlan?.feasible ? `${2 - chargePlan.missed}/2` : "Blocked"}
              </span>
              <span
                className={`font-bold ${
                  relayPlan?.feasible && relayPlan.missed === 0
                    ? "text-[#08776D]"
                    : "text-[#b42318]"
                }`}
              >
                {relayPlan?.feasible ? `${2 - relayPlan.missed}/2` : "Blocked"}
              </span>
            </div>
            <div className="grid grid-cols-[1.15fr_1fr_1fr] items-center gap-2 px-2.5 py-2">
              <span className="text-[#5b6b78]">#1024 ETA</span>
              <span
                className={
                  chargePlan && chargePlan.eta[0] > continuityEvaluation.due[0]
                    ? "font-medium text-[#b42318]"
                    : "text-[#142330]"
                }
              >
                {chargePlan ? formatMinutesAfter1400(chargePlan.eta[0]) : "—"}
              </span>
              <span className="font-medium text-[#065f5b]">
                {relayPlan?.feasible ? formatMinutesAfter1400(relayPlan.eta[0]) : "—"}
              </span>
            </div>
            <div className="grid grid-cols-[1.15fr_1fr_1fr] items-center gap-2 px-2.5 py-2">
              <span className="text-[#5b6b78]">End SOC</span>
              <span className="text-[#142330]">
                {chargePlan ? `${chargePlan.ends[0]}% / ${chargePlan.ends[1]}%` : "—"}
              </span>
              <span className="text-[#142330]">
                {relayPlan ? `${relayPlan.ends[0]}% / ${relayPlan.ends[1]}%` : "—"}
              </span>
            </div>
            <div className="grid grid-cols-[1.15fr_1fr_1fr] items-center gap-2 px-2.5 py-2">
              <span className="text-[#5b6b78]">Est. cost</span>
              <span className="text-[#142330]">
                {chargePlan?.feasible ? formatInr(chargePlan.cost) : "Blocked"}
              </span>
              <span className="font-semibold text-[#142330]">
                {relayPlan?.feasible ? formatInr(relayPlan.cost) : "Blocked"}
              </span>
            </div>
          </div>
        </div>

        {/* Feasibility & Recommendation Rationale */}
        <div className="rounded-[8px] bg-[#f8fafc] p-3 text-[12px]">
          <div className="font-semibold text-[#142330]">
            {approvedPlan
              ? `Approved: ${approvedPlan === "relay" ? "Parcel transfer" : "Wait & charge"}`
              : recPlanId === "relay"
              ? "Recommended: Parcel transfer"
              : recPlanId === "charge"
              ? "Recommended: Wait & charge"
              : "Manual escalation required"}
          </div>
          <p className="mt-0.5 text-[#5b6b78]">
            {recPlanId === "relay"
              ? `Transfer preserves both delivery deadlines.${
                  costDiff != null
                    ? ` Modeled cost ${costDiff >= 0 ? "lower" : "higher"} by ${formatInr(Math.abs(costDiff))}.`
                    : ""
                }`
              : recPlanId === "charge"
              ? "Short charger wait allows backup CS-09 charging without cargo transfer."
              : `Current constraints (${scenario.soc}% EV-12 SOC, ${scenario.weight} kg cargo) exceed feasibility bounds.`}
          </p>
        </div>

        {!locked && recPlanId === null && (
          <div className="flex items-start gap-2 rounded-[8px] border border-[#f5c2bf] bg-[#fef3f2] p-2.5 text-[11px] text-[#b42318]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Neither plan satisfies deadline + 10% battery reserve. Adjust parameters to
              evaluate recovery.
            </span>
          </div>
        )}
      </section>

      {/* 4-Step Two-Party Custody Confirmation Timeline */}
      <CustodyTimeline
        approvedPlan={approvedPlan}
        custodyState={custodyState}
        custodyEvents={custodyEvents}
        approvedAtIst={approvedAtIst}
        senderDriverName={senderDriverName}
        receiverDriverName={receiverDriverName}
      />

      {/* Sealed Cargo QR preview when relay is approved */}
      {approvedPlan === "relay" && (
        <DemoLabel
          code={CONTINUITY_PARCEL_CODE}
          title="Order #1024 · Sealed Cargo Label"
          subtitle="Release (EV-07) and Accept (EV-12) scans confirm physical parcel custody."
          compact
        />
      )}

      {/* Prominent Sticky Bottom CTA Bar cleanly above mobile bottom navigation */}
      <div className="fixed inset-x-0 bottom-[calc(62px+env(safe-area-inset-bottom,0px))] z-30 border-t border-[#e3e8ed] bg-white/95 px-3 py-2.5 backdrop-blur-sm">
        <div className="mx-auto max-w-lg">
          {!locked ? (
            <button
              type="button"
              disabled={!canApproveSelected}
              onClick={() => {
                if (activeCandidatePlan) approveContinuityPlan(activeCandidatePlan);
              }}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#08776D] px-4 text-[13px] font-semibold text-white shadow-sm active:bg-[#065f5b] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <CheckCircle2 className="h-4 w-4" />
              {activeCandidatePlan === "charge"
                ? "Approve Wait & Charge"
                : activeCandidatePlan === "relay"
                ? "Approve Parcel Transfer"
                : "Escalation Required"}
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1 text-[11px]">
                <div className="truncate font-semibold text-[#065f5b]">
                  {custodyState === "transferred"
                    ? "Continuity Restored · Parcel Accepted"
                    : custodyState === "released"
                    ? "Step 3 Done · Awaiting EV-12 Receipt"
                    : "Approved · Physical QR Custody Pending"}
                </div>
                <div className="truncate text-[#5b6b78]">
                  Plan {approvedPlan === "relay" ? "Parcel transfer" : "Wait & charge"} ·{" "}
                  {approvedAtIst} IST
                </div>
              </div>
              <button
                type="button"
                onClick={onSwitchToDriverScan}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[8px] bg-[#08776D] px-3.5 text-[12px] font-semibold text-white active:bg-[#065f5b]"
              >
                <QrCode className="h-4 w-4" />
                {custodyState === "transferred" ? "View Driver" : "Driver QR"}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Scenario Parameters Bottom Sheet */}
      <MobileBottomSheet
        open={paramsSheetOpen}
        onClose={() => setParamsSheetOpen(false)}
        title="Scenario Parameters"
        subtitle={locked ? "Locked after manager approval (Reset to adjust)" : "Test real-time sensitivity"}
      >
        <div className="space-y-4">
          <div className="rounded-[8px] bg-[#f8fafc] p-3 text-[12px] text-[#5b6b78]">
            Backup charge energy needed:{" "}
            <strong className="text-[#142330]">{continuityEvaluation.needed.toFixed(2)} kWh</strong>{" "}
            ({continuityEvaluation.chargingMinutes} min @ 10 kW)
          </div>

          <label className="block space-y-1.5">
            <div className="flex justify-between text-[12px] font-semibold text-[#142330]">
              <span>Backup CS-09 Queue Wait</span>
              <span className="tabular-nums text-[#08776D]">{scenario.queue} min</span>
            </div>
            <input
              type="range"
              min={0}
              max={60}
              step={5}
              value={scenario.queue}
              disabled={locked}
              onChange={(e) => updateContinuityParam("queue", Number(e.target.value))}
              className="h-3 w-full accent-[#08776D]"
            />
          </label>

          <label className="block space-y-1.5">
            <div className="flex justify-between text-[12px] font-semibold text-[#142330]">
              <span>EV-12 Starting Battery SOC</span>
              <span className="tabular-nums text-[#08776D]">{scenario.soc}%</span>
            </div>
            <input
              type="range"
              min={20}
              max={95}
              step={1}
              value={scenario.soc}
              disabled={locked}
              onChange={(e) => updateContinuityParam("soc", Number(e.target.value))}
              className="h-3 w-full accent-[#08776D]"
            />
          </label>

          <label className="block space-y-1.5">
            <div className="flex justify-between text-[12px] font-semibold text-[#142330]">
              <span>Order #1024 Cargo Weight</span>
              <span className="tabular-nums text-[#08776D]">{scenario.weight} kg</span>
            </div>
            <input
              type="range"
              min={100}
              max={480}
              step={10}
              value={scenario.weight}
              disabled={locked}
              onChange={(e) => updateContinuityParam("weight", Number(e.target.value))}
              className="h-3 w-full accent-[#08776D]"
            />
          </label>

          <div className="rounded-[8px] border border-[#e3e8ed] p-3 text-[11px] text-[#5b6b78]">
            <div>• SLA late penalty rate: {formatInr(assumptions.latePenaltyInr)} flat penalty</div>
            <div>• Relay transfer fee: {formatInr(assumptions.transferHandlingInr)}</div>
            <div>• Energy rate: ₹{assumptions.energyRateInrPerKwh}/kWh</div>
          </div>
        </div>
      </MobileBottomSheet>
    </div>
  );
}

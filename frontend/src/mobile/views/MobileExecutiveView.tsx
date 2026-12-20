import { useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, ShieldAlert } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { isTrainedMlSource } from "../../api/optimization";
import { ProvenanceBadge } from "../../components/ProvenanceBadge";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { useAppState } from "../../context/AppStateContext";
import {
  CONTINUITY_SCENARIO_FACTS,
  formatMinutesAfter1400,
} from "../../features/continuity/scenario";

function formatInr(value: number): string {
  return `₹${value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Priority 4 Mobile Administrator Overview:
 * Business outcomes, modeled recovery chart, duty summary, incident register,
 * parcel custody audit history, and expandable assumptions.
 */
export function MobileExecutiveView() {
  const navigate = useNavigate();
  const {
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

  const [detailsOpen, setDetailsOpen] = useState(false);

  const activeOpt = fleetOptResult ?? baselineOptResult;
  const { approvedPlan, custodyState, custodyEvents, approvedAtIst, assumptions } =
    continuityState;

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

  const batchExpectedEnergy = Number(
    (
      activeOpt?.fleet_summary?.total_energy_kwh ??
      orders.reduce((s, o) => s + Number(o.estimated_energy_kwh ?? 0), 0)
    ).toFixed(2)
  );

  const activeIncidentCount = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  ).length;

  const chartData = [
    {
      name: "Wait & Charge",
      costInr: chargePlan?.feasible ? Math.round(chargePlan.cost) : 0,
      onTime: chargePlan?.feasible ? 2 - chargePlan.missed : 0,
    },
    {
      name: "Parcel Transfer",
      costInr: relayPlan?.feasible ? Math.round(relayPlan.cost) : 0,
      onTime: relayPlan?.feasible ? 2 - relayPlan.missed : 0,
    },
  ];

  const custodyBadgeLabel =
    custodyState === "transferred"
      ? "Transferred"
      : custodyState === "released"
      ? "Pending receipt"
      : custodyState === "approved"
      ? "Approved"
      : "Not started";

  return (
    <div className="space-y-3.5">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h1 className="text-[18px] font-semibold leading-[24px] text-[#142330] min-[375px]:text-[20px]">
              Executive Overview
            </h1>
            <ProvenanceBadge source="Simulated" compact />
          </div>
          <p className="mt-0.5 text-[11px] text-[#5b6b78]">
            Projected recovery outcomes · not live billing
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setRoleMode("manager");
            navigate("/resilience?view=continuity");
          }}
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-[8px] border border-[#ccd5de] bg-white px-2.5 text-[11px] font-semibold text-[#142330]"
        >
          Continuity
          <ArrowRight className="h-3.5 w-3.5 text-[#08776D]" />
        </button>
      </div>

      {/* Modeled Business Outcome 2x2 Strip */}
      <div className="grid grid-cols-2 gap-2.5 tabular-nums">
        <div className="rounded-[10px] border border-[#e3e8ed] bg-white p-3">
          <div className="text-[11px] font-medium text-[#5b6b78]">Deliveries On Time</div>
          <div className="mt-1 text-[22px] font-semibold leading-none text-[#08776D]">
            {onTimeCount} / 2
          </div>
          <div className="mt-1 text-[10px] text-[#5b6b78]">Same scenario baseline</div>
        </div>

        <div className="rounded-[10px] border border-[#e3e8ed] bg-white p-3">
          <div className="text-[11px] font-medium text-[#5b6b78]">Modeled Cost (INR)</div>
          <div className="mt-1 text-[20px] font-semibold leading-none text-[#142330]">
            {activeCost !== null ? formatInr(activeCost) : "Blocked"}
          </div>
          <div className="mt-1 text-[10px] text-[#067647]">
            {costReduction !== null && costReduction > 0
              ? `Save ${formatInr(costReduction)} vs charge`
              : "Assumed penalty tariff"}
          </div>
        </div>

        <div className="rounded-[10px] border border-[#e3e8ed] bg-white p-3">
          <div className="text-[11px] font-medium text-[#5b6b78]">Planned Energy</div>
          <div className="mt-1 text-[20px] font-semibold leading-none text-[#142330]">
            {batchExpectedEnergy} kWh
          </div>
          <div className="mt-1 text-[10px] text-[#5b6b78]">
            {isTrainedMlSource(activeOpt?.energy_source) && mlOnline
              ? "ML Conformal Model"
              : "Physics fallback"}
          </div>
        </div>

        <div className="rounded-[10px] border border-[#e3e8ed] bg-white p-3">
          <div className="text-[11px] font-medium text-[#5b6b78]">Custody State</div>
          <div className="mt-1 text-[16px] font-semibold leading-tight text-[#142330]">
            {custodyBadgeLabel}
          </div>
          <div className="mt-1 text-[10px] text-[#5b6b78]">
            {activeIncidentCount > 0 ? `${activeIncidentCount} active incident` : "Scenario record"}
          </div>
        </div>
      </div>

      {/* Modeled Recovery Impact Chart */}
      <section className="space-y-2 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#142330]">
              Modeled Recovery Impact (INR)
            </h2>
            <p className="text-[11px] text-[#5b6b78]">
              Cost comparison across disruption strategies
            </p>
          </div>
          <StatusBadge tone={approvedPlan ? "brand" : "success"} showIcon={false}>
            {approvedPlan ? `Approved: ${approvedPlan}` : `Rec: ${continuityEvaluation.recommendation ?? "N/A"}`}
          </StatusBadge>
        </div>

        <div className="h-[175px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#5b6b78" }} />
              <YAxis tick={{ fontSize: 11, fill: "#5b6b78" }} />
              <Tooltip
                formatter={(v) => [formatInr(Number(v ?? 0)), "Modeled Cost"]}
                contentStyle={{ fontSize: "12px", borderRadius: "8px" }}
              />
              <Bar dataKey="costInr" fill="#08776D" radius={[6, 6, 0, 0]} maxBarSize={56} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Live Driver Duty Status Summary */}
      <section className="space-y-2.5 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold text-[#142330]">Driver Duty Sync</h2>
          <button
            type="button"
            onClick={() => navigate("/drivers")}
            className="text-[12px] font-semibold text-[#08776D]"
          >
            Roster →
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 tabular-nums">
          {[
            { label: "Total", val: driversSummary.total_drivers, cls: "text-[#142330]" },
            { label: "Working", val: driversSummary.working_count, cls: "text-[#08776D]" },
            { label: "On Route", val: driversSummary.on_route_count, cls: "text-[#1D4ED8]" },
            { label: "On Break", val: driversSummary.on_break_count, cls: "text-[#92400e]" },
            { label: "Duty Off", val: driversSummary.duty_off_count, cls: "text-[#5b6b78]" },
            { label: "Unassigned", val: driversSummary.unassigned_count, cls: "text-[#142330]" },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] px-2.5 py-2"
            >
              <div className="text-[10px] text-[#5b6b78]">{item.label}</div>
              <div className={`text-[17px] font-semibold ${item.cls}`}>{item.val}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Incident Register & Custody Audit History */}
      <section className="space-y-2.5 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[14px] font-semibold text-[#142330]">Incident &amp; Custody Audit</h2>
          {activeIncidentCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setRoleMode("manager");
                setIncidentDrawerOpen(true);
                navigate("/");
              }}
              className="inline-flex items-center gap-1 rounded-[6px] border border-[#f5c2bf] bg-[#fef3f2] px-2 py-1 text-[11px] font-semibold text-[#b42318]"
            >
              <ShieldAlert className="h-3 w-3" />
              {activeIncidentCount} Open
            </button>
          )}
        </div>

        <div className="space-y-2 text-[12px]">
          {incidentState.reports.length === 0 ? (
            <div className="rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] p-2.5">
              <div className="font-semibold text-[#142330]">CS-12 Disruption Scenario</div>
              <div className="text-[11px] text-[#5b6b78]">
                {CONTINUITY_SCENARIO_FACTS.senderId} · {CONTINUITY_SCENARIO_FACTS.orderId} · No live field report yet
              </div>
            </div>
          ) : (
            incidentState.reports.slice(0, 3).map((r) => (
              <div
                key={r.eventId}
                className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] p-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[#142330]">{r.stationName}</div>
                  <div className="text-[11px] text-[#5b6b78]">
                    {r.driverId} · {r.observedAtIst} IST
                  </div>
                </div>
                <StatusBadge tone={r.status === "resolved" ? "success" : "warning"} showIcon={false}>
                  {r.status === "resolved" ? "Resolved" : "Open"}
                </StatusBadge>
              </div>
            ))
          )}

          {custodyEvents.length > 0 ? (
            custodyEvents.map((ev) => (
              <div
                key={ev.eventId}
                className="flex items-center justify-between gap-2 rounded-[8px] border border-[#b2ddda] bg-[#e8f6f5] p-2.5"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-[#065f5b]">
                    {ev.driverId} · {ev.action === "release" ? "Parcel Released" : "Parcel Accepted"}
                  </div>
                  <div className="text-[11px] text-[#5b6b78]">
                    {ev.parcelCode} · {ev.sourceMethod}
                  </div>
                </div>
                <span className="shrink-0 tabular-nums text-[11px] font-medium text-[#08776D]">
                  {ev.timestampIst} IST
                </span>
              </div>
            ))
          ) : (
            <div className="rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] p-2.5 text-[11px] text-[#5b6b78]">
              Order #1024 custody chain: {custodyBadgeLabel}
              {approvedAtIst ? ` · Approved ${approvedAtIst} IST` : ""}
            </div>
          )}
        </div>
      </section>

      {/* Expandable Model & Cost Assumptions */}
      <section className="rounded-[10px] border border-[#e3e8ed] bg-white">
        <button
          type="button"
          onClick={() => setDetailsOpen((d) => !d)}
          className="flex min-h-[46px] w-full items-center justify-between px-3.5 text-[13px] font-semibold text-[#142330]"
        >
          <span>Model &amp; Financial Assumptions</span>
          {detailsOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
        {detailsOpen && (
          <div className="space-y-1.5 border-t border-[#e3e8ed] px-3.5 py-3 text-[11px] text-[#5b6b78]">
            <div>• SLA late penalty model: {formatInr(assumptions.latePenaltyInr)} flat penalty</div>
            <div>• Parcel relay fee: {formatInr(assumptions.transferHandlingInr)}</div>
            <div>• Active ML artifact: {modelInfo?.model ?? "Conformal Hybrid XGBoost"}</div>
            <div>
              • Hub cutoff: {formatMinutesAfter1400(continuityEvaluation.meet)} IST
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

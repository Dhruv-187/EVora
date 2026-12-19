import { ArrowRight, ShieldAlert, Truck } from "lucide-react";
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
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { Metric } from "../components/ui/Metric";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusBadge } from "../components/ui/StatusBadge";
import { useAppState } from "../context/AppStateContext";
import { CustodyTimeline } from "../features/continuity/CustodyTimeline";

/**
 * Slim Administrator Executive Overview reusing live optimization, Analytics/ML metadata,
 * Continuity projection, and QR custody/incident records with strict metric scopes.
 */
export function ExecutiveOverviewPage() {
  const navigate = useNavigate();
  const {
    vehicles,
    orders,
    baselineOptResult,
    fleetOptResult,
    modelInfo,
    incidentState,
    continuityState,
    continuityEvaluation,
    setRoleMode,
    setIncidentDrawerOpen,
  } = useAppState();

  const activeOpt = fleetOptResult ?? baselineOptResult;
  const { approvedPlan, custodyState, custodyEvents, approvedAtIst } = continuityState;
  const chosenContinuity = approvedPlan
    ? continuityEvaluation.plans.find((p) => p.id === approvedPlan) ?? null
    : null;
  const chargeBaseline = continuityEvaluation.plans.find((p) => p.id === "charge") ?? null;

  // Scoped fleet utilization metrics
  const activeVans = vehicles.filter((v) => v.status !== "Available").length;
  const batchOrders = orders.length;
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

  // Scoped Continuity Two-Order Recovery metrics
  const continuityOnTime = chosenContinuity ? `${2 - chosenContinuity.missed}/2` : "0/2 pending";
  const continuityCostPerOrder = chosenContinuity
    ? `₹${(chosenContinuity.cost / 2).toFixed(2)}`
    : "Awaiting approval";
  const costDeltaVsCharge =
    chosenContinuity && chargeBaseline?.feasible
      ? Math.round((chargeBaseline.cost - chosenContinuity.cost) * 100) / 100
      : null;

  const energyChartData = [
    {
      label: "Dispatch (Exp.)",
      kwh: batchExpectedEnergy,
      scope: `${batchAssigned} orders`,
    },
    {
      label: "Dispatch (Cons.)",
      kwh: batchConservativeEnergy,
      scope: `${batchAssigned} orders`,
    },
    ...(chosenContinuity
      ? [
          {
            label: "Continuity Rec.",
            kwh: Number((chosenContinuity.energy / 0.9).toFixed(2)),
            scope: approvedPlan === "relay" ? "Hub transfer" : "Backup charge",
          },
        ]
      : []),
  ];

  const openManagerOps = (path = "/") => {
    setRoleMode("manager");
    navigate(path);
  };

  const activeIncidentCount = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  ).length;

  return (
    <div className="mx-auto max-w-[1280px] space-y-5">
      <PageHeader
        eyebrow="Administrator Executive Overview · Apex Logistics"
        title="Operations & Continuity Summary"
        subtitle="Scoped across Nagpur regional batch dispatch and the controlled CS-12 continuity recovery incident. No live telemetry, billing invoices, or actual SLA savings claimed."
        badges={
          <>
            <ProvenanceBadge source="Simulated" compact />
            <ProvenanceBadge source="Scenario Assumption" compact />
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeIncidentCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setRoleMode("manager");
                  setIncidentDrawerOpen(true);
                  navigate("/");
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-3 text-[12px] font-semibold text-[var(--status-critical-text)]"
              >
                <ShieldAlert className="h-4 w-4" />
                {activeIncidentCount} Open Field Incident
              </button>
            )}
            <button
              type="button"
              onClick={() => openManagerOps("/resilience")}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] bg-[var(--brand-action)] px-3.5 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
            >
              Open Fleet Manager Operations
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        }
      />

      {/* Scoped Executive KPI Strip */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric
          label="Continuity On-Time Commitments"
          value={continuityOnTime}
          tone={chosenContinuity && chosenContinuity.missed === 0 ? "success" : "warning"}
          hint={`Scope: Controlled CS-12 incident (2 orders) · Approved: ${approvedPlan ?? "Pending manager"}`}
        />
        <Metric
          label="Modeled Scenario Cost / Order"
          value={continuityCostPerOrder}
          tone="brand"
          hint={
            costDeltaVsCharge !== null && costDeltaVsCharge > 0
              ? `Projected -₹${costDeltaVsCharge.toFixed(2)} vs charging baseline (modeled rates)`
              : "Modeled cost using transparent ₹10/kWh + ₹1.50/min assumptions"
          }
        />
        <Metric
          label="Dispatch Planned Energy"
          value={`${batchExpectedEnergy} kWh`}
          hint={`Scope: ${batchAssigned}/${batchOrders} demo orders · Conservative bound ${batchConservativeEnergy} kWh`}
        />
        <Metric
          label="Nagpur Fleet Utilization"
          value={`${activeVans}/${vehicles.length} vehicles`}
          hint="Scope: 5-vehicle regional scenario cohort (historical eHGV separate)"
        />
      </section>

      {/* Energy & Incident Overview */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
                Predicted vs Conservative Energy Footprint
              </h2>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Expected dispatch consumption alongside conservative upper bound and recovery demand.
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

          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={energyChartData} margin={{ top: 10, right: 16, left: -12, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" interval={0} tick={{ fontSize: 11, fill: "#526775" }} />
                <YAxis tick={{ fontSize: 11, fill: "#526775" }} unit=" kWh" />
                <Tooltip
                  formatter={(v: unknown) => [`${v} kWh`, "Energy"]}
                  contentStyle={{
                    fontSize: "12px",
                    borderRadius: "8px",
                    borderColor: "#d9e2e6",
                  }}
                />
                <Bar
                  dataKey="kwh"
                  fill="#08776d"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={64}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <aside className="space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
              Field Incidents &amp; Actions
            </h2>
            <StatusBadge tone={activeIncidentCount > 0 ? "critical" : "success"}>
              {activeIncidentCount > 0 ? `${activeIncidentCount} Active` : "None Open"}
            </StatusBadge>
          </div>

          {incidentState.reports.length === 0 ? (
            <div className="rounded-[8px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-secondary)] p-4 text-[12px] text-[var(--text-secondary)]">
              No field charger reports logged in this session yet. Switch to Driver mode to test QR
              station reporting (`EVORA:CHARGER:CS-12`), or review operations directly in Fleet
              Manager.
            </div>
          ) : (
            <ul className="space-y-2">
              {incidentState.reports.slice(0, 4).map((r) => (
                <li
                  key={r.eventId}
                  className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px]"
                >
                  <div className="flex items-center justify-between gap-2 font-semibold text-[var(--text-primary)]">
                    <span>{r.stationName}</span>
                    <StatusBadge tone={r.status === "resolved" ? "success" : "critical"}>
                      {r.status === "resolved" ? "Resolved" : r.eventType}
                    </StatusBadge>
                  </div>
                  <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    Reported by {r.driverId} via {r.sourceMethod.replace("_", " ")} at{" "}
                    {r.observedAtIst} IST
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => openManagerOps("/")}
              className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
            >
              <Truck className="h-3.5 w-3.5 text-[var(--brand-action)]" />
              Command Center
            </button>
            <button
              type="button"
              onClick={() => openManagerOps("/analytics")}
              className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[12px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
            >
              Full Analytics
            </button>
          </div>
        </aside>
      </div>

      {/* Approved Recovery & Custody History */}
      <CustodyTimeline
        approvedPlan={approvedPlan}
        custodyState={custodyState}
        custodyEvents={custodyEvents}
        approvedAtIst={approvedAtIst}
      />

      {/* Transparent Model & Data Limitations Disclosure */}
      <details className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 text-[12px]">
        <summary className="cursor-pointer font-semibold text-[var(--text-primary)]">
          Data Sources, ML Proxy Bounds &amp; Scenario Limitations
        </summary>
        <div className="mt-2 space-y-1.5 leading-relaxed text-[var(--text-secondary)]">
          <p>
            <strong>Energy ML Model:</strong>{" "}
            {modelInfo?.model ?? "Linear Regression"} trained on{" "}
            {modelInfo?.vehicle_type ?? "Roewe E50"} passenger vehicle telemetry (MAE{" "}
            {modelInfo?.metrics?.mae ?? 0.857} kWh, RMSE {modelInfo?.metrics?.rmse ?? 1.292} kWh, R²{" "}
            {modelInfo?.metrics?.r2 ?? 0.817}). Because it is a passenger EV proxy (not validated on
            Tata Ace EV LCV payloads), out-of-range routes remain marked Unverified and default to
            conservative physics fallback.
          </p>
          <p>
            <strong>Battery SOH &amp; Charger Status:</strong> Demo fleet SOH values represent
            scenario assumptions (physical cell SOH is not measured here). Live OCPI charger bay
            availability is unconfigured; regional POIs rely on static Open Charge Map / fixture
            listings plus simulated driver QR incident reports.
          </p>
        </div>
      </details>
    </div>
  );
}

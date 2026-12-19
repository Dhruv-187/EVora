import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Download,
  FlaskConical,
  Layers,
  Maximize2,
  MoreHorizontal,
  Pause,
  Play,
  Search,
  Sparkles,
} from "lucide-react";
import { NagpurMap } from "../components/NagpurMap";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { useAppState } from "../context/AppStateContext";
import type { DemoVehicle } from "../types/voltguard";

type MapFilterTab = "all" | "in_transit" | "charging" | "at_risk";

const TIMELINE_STEPS = ["14:00", "14:15", "14:35", "15:00", "15:30"];

export function CommandCenterPage() {
  const navigate = useNavigate();
  const {
    vehicles,
    selectedVehicleId,
    selectVehicle,
    chargers,
    lastUpdatedIst,
    setActiveModal,
    setInspectedStationId,
    setVehicleDrawerOpen,
    diversionApprovedToCs09,
    order1025Approved,
    conflictResolvedToCs09,
    recoveryPlanApplied,
    baselineOptResult,
    fleetOptResult,
    incidentState,
    setIncidentDrawerOpen,
    continuityState,
    ocmSourceNote,
    ocmFetchedAtIst,
  } = useAppState();

  const activeFieldIncidents = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  );

  const [mapFilter, setMapFilter] = useState<MapFilterTab>("all");
  const [darkMapMode, setDarkMapMode] = useState(false);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [timelineIdx, setTimelineIdx] = useState(0);
  const [timelinePlaying, setTimelinePlaying] = useState(false);

  const [tableSearch, setTableSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [riskFilter, setRiskFilter] = useState<string>("all");
  const [sortBySoc, setSortBySoc] = useState<boolean>(false);

  const filteredMapVehicles = useMemo(() => {
    return vehicles.filter((v) => {
      if (mapFilter === "in_transit") return v.status === "In Transit";
      if (mapFilter === "charging") return v.status === "Charging";
      if (mapFilter === "at_risk") return v.risk === "Critical" || (v.risk as string) === "High";
      return true;
    });
  }, [vehicles, mapFilter]);

  const tableVehicles = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const list = vehicles.filter((v) => {
      if (q && !`${v.vehicle_id} ${v.model} ${v.driver} ${v.current_assignment}`.toLowerCase().includes(q)) {
        return false;
      }
      if (statusFilter !== "all" && v.status !== statusFilter) return false;
      if (riskFilter !== "all" && v.risk !== riskFilter) return false;
      return true;
    });
    if (sortBySoc) {
      return [...list].sort((a, b) => a.soc_pct - b.soc_pct);
    }
    return list;
  }, [vehicles, tableSearch, statusFilter, riskFilter, sortBySoc]);

  const activeOpt = fleetOptResult ?? baselineOptResult;
  const plannedEnergyKwh =
    activeOpt?.fleet_summary?.total_energy_kwh != null
      ? Math.round(activeOpt.fleet_summary.total_energy_kwh * 10) / 10
      : order1025Approved
      ? 10.1
      : 10.1;
  const energySourceLabel =
    activeOpt?.energy_source === "trained_ml_model" ? "Predicted — ML" : "Predicted — Physics";
  const riskCount =
    (diversionApprovedToCs09 || recoveryPlanApplied ? 0 : 1) +
    (order1025Approved ? 1 : 2);

  const exportCsv = () => {
    const header = "Vehicle ID,Model,Driver,SOC %,Assignment,ETA IST,Est Energy kWh,Risk,Status\n";
    const rows = tableVehicles
      .map(
        (v) =>
          `${v.vehicle_id},"${v.model}","${v.driver}",${v.soc_pct},"${v.current_assignment}",${v.eta_ist},${v.energy_used_kwh},${v.risk},${v.status}`
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "evora_nagpur_fleet.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRowClick = (v: DemoVehicle) => {
    selectVehicle(v.vehicle_id);
    setVehicleDrawerOpen(true);
  };

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[29px] font-semibold leading-[36px] text-[var(--text-primary)]">
            Command Center
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            EVora Central Operations · Nagpur Hub · Updated {lastUpdatedIst} IST
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate("/resilience")}
            className="inline-flex h-9 items-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Simulate Outage
          </button>
          <button
            type="button"
            onClick={() => setActiveModal("optimize")}
            className="inline-flex h-9 items-center gap-2 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Optimize Fleet
          </button>
        </div>
      </div>

      {/* Field Charger Incident Queue Alert */}
      {activeFieldIncidents.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[#f5c2bf] bg-[var(--status-critical-surface)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[var(--status-critical-text)]" />
            <span className="font-semibold text-[var(--status-critical-text)]">
              Field Incident Reported: {activeFieldIncidents[0].stationName} (
              {activeFieldIncidents[0].eventType === "failed"
                ? "Driver-reported unavailable · simulated"
                : `Queue delay +${activeFieldIncidents[0].queueDelayMin ?? 25} min`}
              )
            </span>
            <span className="text-[12px] text-[var(--text-secondary)]">
              Reported by {activeFieldIncidents[0].driverId} at {activeFieldIncidents[0].observedAtIst} IST
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIncidentDrawerOpen(true)}
              className="rounded-[6px] border border-[#f5c2bf] bg-white px-2.5 py-1 text-[12px] font-semibold text-[var(--status-critical-text)] hover:bg-red-50"
            >
              Inspect Details
            </button>
            <button
              type="button"
              onClick={() => navigate("/resilience")}
              className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--brand-action)] px-3 py-1 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)]"
            >
              Review recovery
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Recovery Plan Applied Local Simulation Banner (78:2917) */}
      {recoveryPlanApplied && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-teal-200 bg-[var(--brand-selected)] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
            <ProvenanceBadge source="Simulated" compact />
            <span className="font-semibold text-[var(--text-primary)]">
              {continuityState.approvedPlan === "relay"
                ? `CS-12 Continuity Relay Active (Custody: ${continuityState.custodyState})`
                : "CS-12 Outage Recovery Plan Active in Simulation"}
              :
            </span>
            <span className="text-[var(--text-secondary)]">
              {continuityState.approvedPlan === "relay"
                ? continuityState.custodyState === "transferred"
                  ? "Order #1024 handed off EV-07 → EV-12 at Authorized Hub; EV-07 returning to depot."
                  : "EV-07 & EV-12 routed to Authorized Hub for QR handoff of Order #1024."
                : "EV-07 diverted via backup CS-09 / CS-19. No live dispatch or hardware reservation created."}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/charging")}
              className="rounded-[6px] border border-[var(--brand-action)] bg-white px-2.5 py-1 text-[11px] font-semibold text-[var(--brand-action)]"
            >
              View Schedule
            </button>
            <button
              type="button"
              onClick={() => navigate("/analytics")}
              className="rounded-[6px] bg-[var(--brand-action)] px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              Analytics Outcome
            </button>
          </div>
        </div>
      )}

      {/* 4 Executive Metric Cards (27:122) */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => navigate("/fleet")}
          className="flex h-[96px] flex-col justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
        >
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">Active Fleet Cohort</span>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="text-[28px] font-semibold leading-[33px] text-[var(--text-primary)]">
              {vehicles.filter((v) => v.status !== "Available").length}
            </span>
            <span className="text-[12px] font-medium text-[var(--text-muted)]">
              / {vehicles.length} · Nagpur cohort
            </span>
          </div>
          <div>
            <span className="text-[11px] text-[var(--text-secondary)]">75% shift utilization</span>
            <div className="mt-1 flex gap-0.5">
              {Array.from({ length: 12 }).map((_, i) => (
                <span
                  key={i}
                  className={`h-1 flex-1 rounded-[2px] ${
                    i < 9 ? "bg-[var(--brand-primary)]" : "bg-[var(--surface-elevated)]"
                  }`}
                />
              ))}
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate("/dispatch")}
          className="flex h-[96px] flex-col justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
        >
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">Delivery Progress</span>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="text-[28px] font-semibold leading-[33px] text-[var(--text-primary)]">
              48
            </span>
            <span className="text-[12px] font-medium text-[var(--text-muted)]">/ 64 · Shift demo</span>
          </div>
          <div>
            <span className="text-[11px] text-[var(--text-secondary)]">16 remaining in day plan</span>
            <div className="mt-1 flex h-1 w-full overflow-hidden rounded-[2px] bg-[var(--surface-elevated)]">
              <div className="h-full w-3/4 bg-[var(--status-information)]" />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate("/analytics")}
          className="flex h-[96px] flex-col justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
        >
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Optimized Batch Energy
            </span>
            {activeOpt && <ProvenanceBadge source={energySourceLabel} compact />}
          </div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <span className="text-[28px] font-semibold leading-[33px] text-[var(--text-primary)]">
              {plannedEnergyKwh}
            </span>
            <span className="text-[12px] font-medium text-[var(--text-muted)]">kWh</span>
          </div>
          <span className="text-[11px] text-[var(--status-success)]">
            {activeOpt
              ? `${activeOpt.fleet_summary.assigned_count} priority orders (${activeOpt.fleet_summary.total_distance_km} km)`
              : "Priority dispatch batch"}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMapFilter("at_risk");
            setRiskFilter("Critical");
          }}
          className="flex h-[96px] flex-col justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2.5 text-left transition-colors hover:border-[var(--border-strong)]"
        >
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
            Deliveries at Risk
          </span>
          <div className="flex items-baseline tabular-nums">
            <span className="text-[28px] font-semibold leading-[33px] text-[var(--status-critical)]">
              {String(riskCount).padStart(2, "0")}
            </span>
          </div>
          <span className="text-[11px] text-[var(--status-warning)]">
            {riskCount === 0 ? "All flagged items addressed" : "Require attention"}
          </span>
        </button>
      </div>

      {/* Main Operations Split: Map + Needs Attention */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Map Overview Card (27:124) */}
        <div
          className={`flex flex-col rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] ${
            mapExpanded ? "lg:col-span-12" : "lg:col-span-8"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
            <div className="flex items-center gap-2">
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Fleet Overview
              </h2>
              <span className="rounded-[5px] bg-[var(--surface-secondary)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                Nagpur, IN
              </span>
              <ProvenanceBadge source="Simulated" compact />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-0.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-0.5">
                {[
                  { id: "all", label: `All (${vehicles.length})` },
                  {
                    id: "in_transit",
                    label: `In Transit (${vehicles.filter((v) => v.status === "In Transit").length})`,
                  },
                  {
                    id: "charging",
                    label: `Charging (${vehicles.filter((v) => v.status === "Charging").length})`,
                  },
                  { id: "at_risk", label: `At Risk (${riskCount})` },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMapFilter(tab.id as MapFilterTab)}
                    className={`rounded-[5px] px-2.5 py-1 text-[11px] font-medium ${
                      mapFilter === tab.id
                        ? "bg-[var(--brand-selected)] text-[var(--brand-action)]"
                        : "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setDarkMapMode((d) => !d)}
                title="Toggle Control Room Dark Map Style"
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11px] font-medium ${
                  darkMapMode
                    ? "border-[var(--brand-action)] bg-[#0f1f2b] text-[#f2f6fa]"
                    : "border-[var(--border-strong)] bg-[var(--surface-card)] text-[var(--text-secondary)]"
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{darkMapMode ? "Control Room" : "Layer"}</span>
              </button>
              <button
                type="button"
                onClick={() => setMapExpanded((e) => !e)}
                title="Toggle Expand Map"
                className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] text-[var(--text-secondary)]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="px-3">
            <NagpurMap
              vehicles={filteredMapVehicles}
              chargers={chargers}
              selectedVehicleId={selectedVehicleId}
              onSelectVehicle={(id) => {
                selectVehicle(id);
                setVehicleDrawerOpen(true);
              }}
              onSelectStation={(id) => setInspectedStationId(id)}
              darkMode={darkMapMode}
              heightClassName={mapExpanded ? "h-[520px]" : "h-[480px]"}
              ocmSourceSummary={ocmSourceNote}
              ocmFetchedAtIst={ocmFetchedAtIst}
            />
          </div>

          {/* Interactive Fleet Timeline Scrubber */}
          <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[11px] text-[var(--text-secondary)]">
            <button
              type="button"
              onClick={() => {
                setTimelinePlaying((p) => !p);
                setTimelineIdx((i) => (i + 1) % TIMELINE_STEPS.length);
              }}
              className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 py-1 font-medium text-[var(--text-primary)]"
            >
              {timelinePlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              Fleet Timeline
            </button>
            <div className="flex flex-1 items-center gap-2">
              {TIMELINE_STEPS.map((t, idx) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTimelineIdx(idx)}
                  className={`rounded px-2 py-0.5 tabular-nums font-medium ${
                    timelineIdx === idx
                      ? "bg-[var(--brand-selected)] text-[var(--brand-action)]"
                      : "hover:bg-[var(--surface-elevated)]"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              Snapshot {TIMELINE_STEPS[timelineIdx]} IST · Orange ring: EV-07 schematic range estimate
            </span>
          </div>
        </div>

        {/* Needs Attention Operational Intelligence Panel (27:125) */}
        <div
          className={`flex flex-col gap-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3.5 ${
            mapExpanded ? "lg:col-span-12" : "lg:col-span-4"
          }`}
        >
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
                Operational Alerts
              </h2>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--brand-primary)]" />
                <span>Battery risk, charging conflict &amp; recommended actions</span>
              </div>
            </div>
            <span className="rounded-[5px] bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
              {diversionApprovedToCs09 && conflictResolvedToCs09 && order1025Approved
                ? "Reviewed"
                : "Actionable"}
            </span>
          </div>

          {/* Card 1: CRITICAL EV-07 -> CS-09 Diversion */}
          <div
            className={`relative rounded-[6px] border p-3 pl-4 ${
              diversionApprovedToCs09 || recoveryPlanApplied
                ? "border-teal-200 bg-[var(--brand-selected)]"
                : "border-[var(--border-subtle)] bg-[var(--status-critical-surface)]"
            }`}
          >
            <span
              className={`absolute bottom-0 left-0 top-0 w-[3px] rounded-l ${
                diversionApprovedToCs09 || recoveryPlanApplied
                  ? "bg-[var(--brand-action)]"
                  : "bg-[var(--status-critical)]"
              }`}
            />
            <div className="text-[10px] font-semibold tracking-[1px] text-[var(--status-critical)]">
              {diversionApprovedToCs09
                ? "APPROVED DEMO · EV-07"
                : recoveryPlanApplied
                ? "RECOVERED VIA CS-19 · EV-07"
                : "CRITICAL · EV-07"}
            </div>
            <div className="mt-1 text-[13px] font-semibold text-[var(--text-primary)]">
              {diversionApprovedToCs09
                ? "CS-09 diversion recorded"
                : recoveryPlanApplied
                ? "Outage recovery via CS-19 applied"
                : "Diversion window closing"}
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
              {recoveryPlanApplied
                ? "EV-07 assigned to backup CS-19 · ETA 14:43 IST"
                : "Divert EV-07 to CS-09 · +6 min travel"}
            </p>
            {!diversionApprovedToCs09 && !recoveryPlanApplied && (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--status-critical)]">
                <Clock className="h-3 w-3" />
                <span>Decision required in 07:24</span>
              </div>
            )}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="rounded-[5px] border border-[var(--border-subtle)] bg-white px-2 py-1.5">
                <div className="text-[10px] text-[var(--text-secondary)]">With diversion</div>
                <div className="text-[18px] font-semibold tabular-nums text-[var(--status-success-text)]">
                  14%
                </div>
              </div>
              <div className="rounded-[5px] border border-[var(--border-subtle)] bg-white px-2 py-1.5">
                <div className="text-[10px] text-[var(--text-secondary)]">Without diversion</div>
                <div className="text-[18px] font-semibold tabular-nums text-[var(--status-critical-text)]">
                  6%
                </div>
              </div>
            </div>
            <div className="mt-1 text-[10px] text-[var(--text-secondary)]">
              Same evaluation point · Demo forecast
            </div>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => setActiveModal("diversion")}
                className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-2 text-[11px] font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                Review Diversion
              </button>
              <button
                type="button"
                onClick={() => setActiveModal("route-comparison")}
                className="inline-flex h-8 items-center justify-center rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[11px] font-semibold text-[var(--text-primary)]"
              >
                Routes
              </button>
            </div>
          </div>

          {/* Card 2: WARNING CS-12 Schedule Conflict */}
          <div className="relative rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 pl-4">
            <span className="absolute bottom-0 left-0 top-0 w-[3px] rounded-l bg-[var(--status-warning)]" />
            <div className="text-[10px] font-semibold tracking-[1px] text-[var(--status-warning)]">
              WARNING · CS-12
            </div>
            <div className="mt-1 text-[13px] font-semibold text-[var(--text-primary)]">
              {conflictResolvedToCs09
                ? "CS-12 capacity conflict mitigated (EV-07 -> CS-09)"
                : "Charging conflict at CS-12"}
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
              {conflictResolvedToCs09
                ? "2 of 2 bays allocated; backup shift recorded locally."
                : "3 vehicles scheduled for 2 charging slots."}
            </p>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[11px] font-medium tabular-nums text-[var(--status-warning)]">
                14:20–14:45
              </span>
              <button
                type="button"
                onClick={() => navigate("/charging")}
                className="h-6 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
              >
                Review Schedule
              </button>
            </div>
          </div>

          {/* Card 3: Recommended Action */}
          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
            <div className="text-[10px] font-semibold tracking-[1px] text-[var(--brand-action)]">
              RECOMMENDED ACTION
            </div>
            <div className="mt-1 text-[13px] font-semibold text-[var(--text-primary)]">
              {order1025Approved
                ? "Order #1025 reassigned to EV-12"
                : "Reassign Order #1025 to EV-12"}
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
              Improves arrival reserve margin (+12 pp predicted reserve) over EV-16.
            </p>
            <button
              type="button"
              onClick={() => setActiveModal("optimize")}
              className="mt-2 inline-flex h-6 items-center gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[11px] font-semibold text-[var(--brand-action)] hover:bg-[var(--brand-selected)]"
            >
              <ArrowRight className="h-3 w-3" />
              Review Assignment
            </button>
          </div>

          <button
            type="button"
            onClick={() => navigate("/resilience")}
            className="mt-auto inline-flex h-9 w-full items-center justify-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[#e3e9ef]"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Run Disruption Simulation
          </button>
        </div>
      </div>

      {/* Fleet Operations Table (27:126) */}
      <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Fleet Operations
            </h2>
            <span className="rounded-[5px] bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
              32 VEHICLES · {vehicles.length} PRIORITY SHOWN
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate("/fleet")}
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--brand-primary)] hover:underline"
          >
            View All Fleet
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Table Filter Toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] px-4 pb-2.5">
          <div className="flex h-8 w-[210px] items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-application)] px-2.5">
            <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Search vehicles"
              className="w-full bg-transparent text-[11px] font-medium text-[var(--text-primary)] outline-none placeholder:text-[var(--text-secondary)]"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-8 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] outline-none"
          >
            <option value="all">Status: All</option>
            <option value="In Transit">In Transit</option>
            <option value="Charging">Charging</option>
            <option value="Available">Available</option>
            <option value="Delayed">Delayed</option>
          </select>

          <select
            value={riskFilter}
            onChange={(e) => setRiskFilter(e.target.value)}
            className="h-8 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] outline-none"
          >
            <option value="all">Risk: All</option>
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Moderate">Moderate</option>
            <option value="Low">Low</option>
          </select>

          <button
            type="button"
            onClick={() => setSortBySoc((s) => !s)}
            className={`h-8 rounded-[6px] border px-2.5 text-[11px] font-semibold ${
              sortBySoc
                ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                : "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-secondary)]"
            }`}
          >
            Sort: {sortBySoc ? "SOC Low→High" : "Default"}
          </button>

          <div className="flex-1" />

          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)]"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[10px] font-semibold text-[var(--text-secondary)]">
                <th className="px-4 py-2">Vehicle ID</th>
                <th className="px-3 py-2">Vehicle Model</th>
                <th className="px-3 py-2">Driver</th>
                <th className="px-3 py-2">Battery SOC</th>
                <th className="px-3 py-2">Current Assignment</th>
                <th className="px-3 py-2">ETA</th>
                <th className="px-3 py-2">Est. Energy</th>
                <th className="px-3 py-2">Risk Level</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] text-[12px]">
              {tableVehicles.map((v) => {
                const isSel = v.vehicle_id === selectedVehicleId;
                const socBarColor =
                  v.soc_pct <= 35
                    ? "bg-[var(--status-warning)]"
                    : v.status === "Charging"
                    ? "bg-[var(--status-information)]"
                    : v.soc_pct >= 70
                    ? "bg-[var(--status-success)]"
                    : "bg-[var(--status-information)]";
                return (
                  <tr
                    key={v.vehicle_id}
                    onClick={() => handleRowClick(v)}
                    className={`cursor-pointer transition-colors hover:bg-[var(--surface-secondary)] ${
                      isSel ? "bg-[#f4fbfa]" : "bg-[var(--surface-card)]"
                    }`}
                  >
                    <td
                      className={`px-4 py-2.5 font-semibold ${
                        v.risk === "Critical"
                          ? "text-[var(--status-warning)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {v.vehicle_id}
                    </td>
                    <td className="px-3 py-2.5 text-[var(--text-secondary)]">{v.model}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[var(--surface-elevated)] text-[9px] font-semibold text-[var(--text-muted)]">
                          {v.driver_initials}
                        </span>
                        <span className="text-[var(--text-secondary)]">{v.driver}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5 tabular-nums">
                        <div className="h-[10px] w-[25px] overflow-hidden rounded-[3px] border border-[var(--border-strong)] bg-white p-[1px]">
                          <div
                            className={`h-full rounded-[1px] ${socBarColor}`}
                            style={{ width: `${Math.max(10, Math.min(100, v.soc_pct))}%` }}
                          />
                        </div>
                        <span className="text-[11px] font-medium text-[var(--text-primary)]">
                          {v.soc_pct}%
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[var(--text-primary)]">
                      {v.current_assignment}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-[11px] font-medium text-[var(--text-secondary)]">
                      {v.eta_ist}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-[11px] font-medium text-[var(--text-secondary)]">
                      <div>{v.energy_used_kwh} kWh</div>
                      {v.conservative_energy_kwh != null && (
                        <div className="text-[10px] text-[var(--brand-action)]">
                          Cons. {Number(v.conservative_energy_kwh).toFixed(1)} kWh
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[10px] font-medium ${
                          v.risk === "Critical"
                            ? "bg-[var(--status-critical-surface)] text-[var(--status-critical)]"
                            : v.risk === "Moderate" || (v.risk as string) === "High"
                            ? "bg-[var(--status-warning-surface)] text-[var(--status-warning)]"
                            : "text-[var(--status-success)]"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            v.risk === "Critical"
                              ? "bg-[var(--status-critical)]"
                              : v.risk === "Moderate" || (v.risk as string) === "High"
                              ? "bg-[var(--status-warning)]"
                              : "bg-[var(--status-success)]"
                          }`}
                        />
                        {v.risk}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[10px] font-medium ${
                          v.status === "Charging"
                            ? "text-[var(--route-alternative)]"
                            : v.status === "Available"
                            ? "text-[var(--status-success)]"
                            : v.status === "Delayed"
                            ? "text-[var(--status-warning)]"
                            : "text-[var(--status-information)]"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            v.status === "Charging"
                              ? "bg-[var(--route-alternative)]"
                              : v.status === "Available"
                              ? "bg-[var(--status-success)]"
                              : v.status === "Delayed"
                              ? "bg-[var(--status-warning)]"
                              : "bg-[var(--status-information)]"
                          }`}
                        />
                        {v.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[var(--text-muted)]">
                      <MoreHorizontal className="h-4 w-4" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Crosshair,
  Download,
  FlaskConical,
  Layers,
  Maximize2,
  MoreHorizontal,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Search,
  Sparkles,
} from "lucide-react";
import { NagpurMap, type SimulatedVehiclePosition } from "../components/NagpurMap";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { useAppState } from "../context/AppStateContext";
import type { DemoVehicle } from "../types/voltguard";

type MapFilterTab = "all" | "in_transit" | "charging" | "at_risk";

const TIMELINE_STEPS = ["14:00", "14:15", "14:35", "15:00", "15:30"];

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(lat2 - lat1);
  const dLon = r(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const deg = (rad: number) => (rad * 180) / Math.PI;
  const dLon = r(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(r(lat2));
  const x =
    Math.cos(r(lat1)) * Math.sin(r(lat2)) -
    Math.sin(r(lat1)) * Math.cos(r(lat2)) * Math.cos(dLon);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

function sampleRouteAt(
  coords: [number, number][],
  progress: number
): { lat: number; lon: number; headingDeg: number; turnFactor: number; traveled: [number, number][] } | null {
  if (!coords || coords.length === 0) return null;
  if (coords.length === 1) {
    return { lat: coords[0][1], lon: coords[0][0], headingDeg: 0, turnFactor: 0, traveled: [coords[0]] };
  }
  const segs: number[] = [];
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const d = haversineM(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
    segs.push(d);
    total += d;
  }
  if (total <= 0) {
    return { lat: coords[0][1], lon: coords[0][0], headingDeg: 0, turnFactor: 0, traveled: [coords[0]] };
  }
  const target = Math.max(0, Math.min(1, progress)) * total;
  const traveled: [number, number][] = [coords[0]];
  let acc = 0;
  for (let i = 0; i < segs.length; i++) {
    const len = segs[i];
    if (acc + len >= target || i === segs.length - 1) {
      const t = len > 0 ? Math.min(1, Math.max(0, (target - acc) / len)) : 0;
      const [lon1, lat1] = coords[i];
      const [lon2, lat2] = coords[i + 1];
      const lat = lat1 + (lat2 - lat1) * t;
      const lon = lon1 + (lon2 - lon1) * t;
      traveled.push([lon, lat]);
      const h = bearingDeg(lat1, lon1, lat2, lon2);
      let turnFactor = 0;
      if (i + 2 < coords.length) {
        const nextH = bearingDeg(lat2, lon2, coords[i + 2][1], coords[i + 2][0]);
        const diff = Math.abs(((nextH - h + 540) % 360) - 180);
        turnFactor = Math.min(1, diff / 90);
      }
      return { lat, lon, headingDeg: h, turnFactor, traveled };
    }
    traveled.push(coords[i + 1]);
    acc += len;
  }
  const last = coords[coords.length - 1];
  const prev = coords[coords.length - 2];
  return {
    lat: last[1],
    lon: last[0],
    headingDeg: bearingDeg(prev[1], prev[0], last[1], last[0]),
    turnFactor: 0,
    traveled: coords,
  };
}

const DEPOT_BAY_OFFSETS: Array<[number, number]> = [
  [-0.0028, 0.0032],  // EV-07 South-West Approach
  [0.0036, 0.0018],   // EV-01 North-West Ring
  [0.0042, -0.0032],  // EV-04 East Bay
  [-0.0036, -0.0038], // EV-12 Reserve Bay
  [0.0, 0.0052],      // EV-16 North Approach
];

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
    setFailedStationIds,
    runOutageSimulation,
  } = useAppState();

  const activeFieldIncidents = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  );

  const [mapFilter, setMapFilter] = useState<MapFilterTab>("all");
  const [darkMapMode, setDarkMapMode] = useState(false);
  const [mapExpanded, setMapExpanded] = useState(false);
  const [timelinePlaying, setTimelinePlaying] = useState(false);
  const [fleetProgress, setFleetProgress] = useState(0);
  const [fleetSpeed, setFleetSpeed] = useState<1 | 2 | 4>(1);
  const [loopReplay, setLoopReplay] = useState(false);
  const [followSelected, setFollowSelected] = useState(false);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number | null>(null);
  const playingRef = useRef(false);
  const progressRef = useRef(0);
  const speedRef = useRef<number>(1);
  const loopRef = useRef<boolean>(false);

  useEffect(() => {
    speedRef.current = fleetSpeed;
  }, [fleetSpeed]);

  useEffect(() => {
    loopRef.current = loopReplay;
  }, [loopReplay]);

  useEffect(() => {
    progressRef.current = fleetProgress;
  }, [fleetProgress]);

  useEffect(() => {
    playingRef.current = timelinePlaying;
    if (rafRef.current != null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (!timelinePlaying) {
      lastTsRef.current = null;
      return;
    }

    const cycleSec = 26; // full corridor traversal at 1x
    const step = (ts: number) => {
      if (!playingRef.current) return;
      if (lastTsRef.current == null) lastTsRef.current = ts;
      const dt = Math.min(0.1, Math.max(0, (ts - lastTsRef.current) / 1000));
      lastTsRef.current = ts;

      const next = progressRef.current + (dt * speedRef.current) / cycleSec;
      if (next >= 1) {
        if (loopRef.current) {
          const wrapped = next - Math.floor(next);
          progressRef.current = wrapped;
          setFleetProgress(wrapped);
        } else {
          progressRef.current = 1;
          setFleetProgress(1);
          playingRef.current = false;
          setTimelinePlaying(false);
          rafRef.current = null;
          return;
        }
      } else {
        progressRef.current = next;
        setFleetProgress(next);
      }

      if (playingRef.current) {
        rafRef.current = window.requestAnimationFrame(step);
      }
    };

    rafRef.current = window.requestAnimationFrame(step);
    return () => {
      playingRef.current = false;
      lastTsRef.current = null;
      if (rafRef.current != null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [timelinePlaying]);

  const timelineIdx = Math.min(
    TIMELINE_STEPS.length - 1,
    Math.floor(fleetProgress * TIMELINE_STEPS.length)
  );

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

  const animatedFleetPositions: SimulatedVehiclePosition[] = useMemo(() => {
    // At 0% paused start all routes originate at Central Depot; spread slightly around depot perimeter until rolling so markers & pills never overlap
    const stagingBlend = Math.max(0, 1 - fleetProgress / 0.08);

    return filteredMapVehicles
      .map((v, idx): SimulatedVehiclePosition | null => {
        const coords = v.route_coords;
        if (!coords || coords.length < 2) return null;

        // Charging stop midway for EV-04; active road motion along full path for all filtered vehicles
        const isChargingDwell =
          v.status === "Charging" && fleetProgress >= 0.25 && fleetProgress <= 0.48;
        const effectiveProg =
          v.status === "Charging"
            ? fleetProgress < 0.25
              ? (fleetProgress / 0.25) * 0.32
              : fleetProgress <= 0.48
              ? 0.32
              : 0.32 + ((fleetProgress - 0.48) / 0.52) * 0.68
            : fleetProgress;

        const sampled = sampleRouteAt(coords, effectiveProg);
        if (!sampled) return null;

        const [dLat, dLon] = DEPOT_BAY_OFFSETS[idx % DEPOT_BAY_OFFSETS.length];
        const stagedLat = sampled.lat + dLat * stagingBlend;
        const stagedLon = sampled.lon + dLon * stagingBlend;

        const drainPct = effectiveProg * (v.vehicle_id === "EV-07" ? 24 : 14);
        const chargeBoost =
          v.status === "Charging" && fleetProgress >= 0.25
            ? Math.min(1, (fleetProgress - 0.25) / 0.23) * 24
            : 0;
        const socPct = Number(
          Math.max(5, Math.min(99, v.soc_pct - drainPct * 0.65 + chargeBoost)).toFixed(1)
        );

        const baseSpeed = v.vehicle_id === "EV-12" ? 42 : v.vehicle_id === "EV-07" ? 38 : 35;
        const speedKmh =
          !timelinePlaying || isChargingDwell || effectiveProg >= 1
            ? 0
            : Math.round(Math.max(14, baseSpeed * (1 - sampled.turnFactor * 0.4)));

        const risk: "Low" | "Moderate" | "Critical" =
          socPct < 12 || v.risk === "Critical"
            ? "Critical"
            : socPct < 25 || v.risk === "Moderate" || (v.risk as string) === "High"
            ? "Moderate"
            : "Low";

        const statusLabel = isChargingDwell
          ? `Fast Charging dwell · ${v.current_assignment} (Simulated)`
          : `${v.current_assignment} · ETA ${v.eta_ist} IST (Simulated)`;

        return {
          lat: stagedLat,
          lon: stagedLon,
          vehicleId: v.vehicle_id,
          socPct,
          statusLabel,
          headingDeg: Math.round(sampled.headingDeg),
          speedKmh,
          isCharging: isChargingDwell,
          risk,
          traveledCoords: sampled.traveled,
        };
      })
      .filter((x): x is SimulatedVehiclePosition => x !== null);
  }, [filteredMapVehicles, fleetProgress, timelinePlaying]);

  const focusedAnimatedVehicle = useMemo(
    () =>
      animatedFleetPositions.find((p) => p.vehicleId === selectedVehicleId) ??
      animatedFleetPositions[0] ??
      null,
    [animatedFleetPositions, selectedVehicleId]
  );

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
            onClick={() => navigate("/resilience?view=corridor")}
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
              onClick={() => navigate("/resilience?view=continuity")}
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
              onClick={() => navigate("/resilience?view=continuity")}
              className="rounded-[6px] bg-[var(--brand-action)] px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              Review Continuity
            </button>
          </div>
        </div>
      )}

      {/* 4 Executive Metric Cards (27:122) */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => navigate("/fleet")}
          className="flex min-h-[112px] flex-col justify-between gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)]"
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
          className="flex min-h-[112px] flex-col justify-between gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)]"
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
          onClick={() => navigate("/dispatch")}
          className="flex min-h-[112px] flex-col justify-between gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)]"
        >
          <div className="flex w-full flex-wrap items-center justify-between gap-1.5">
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
          <span className="text-[11px] leading-[15px] text-[var(--status-success)]">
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
          className="flex min-h-[112px] flex-col justify-between gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)]"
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
              animatedFleetPositions={animatedFleetPositions}
              chargers={chargers}
              selectedVehicleId={selectedVehicleId}
              followVehicle={followSelected}
              onUserMapInteract={() => setFollowSelected(false)}
              onSelectVehicle={(id) => {
                selectVehicle(id);
              }}
              onSelectStation={(id) => setInspectedStationId(id)}
              onSimulateOutageStation={(id) => {
                setFailedStationIds([id]);
                void runOutageSimulation([id], chargers);
              }}
              darkMode={darkMapMode}
              heightClassName={mapExpanded ? "h-[540px]" : "h-[480px]"}
              ocmSourceSummary={ocmSourceNote}
              ocmFetchedAtIst={ocmFetchedAtIst}
            />
          </div>

          {/* Interactive Live Fleet Tracking & Path Replay Controls */}
          <div className="space-y-2 border-t border-[var(--border-subtle)] px-3.5 py-2.5 text-[11px] text-[var(--text-secondary)]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!timelinePlaying && fleetProgress >= 1) {
                    progressRef.current = 0;
                    setFleetProgress(0);
                  }
                  setTimelinePlaying((p) => !p);
                }}
                className="inline-flex h-7 items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-2.5 font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                {timelinePlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {timelinePlaying ? "Pause Simulation" : "Play Simulation"}
              </button>

              <button
                type="button"
                onClick={() => {
                  progressRef.current = 0;
                  lastTsRef.current = null;
                  setFleetProgress(0);
                  setTimelinePlaying(true);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-2 font-semibold text-[var(--brand-action)] hover:bg-[#d8efed]"
                title="Replay all vehicle paths from 0%"
              >
                <RotateCcw className="h-3 w-3" />
                Replay Path
              </button>

              <input
                type="range"
                min={0}
                max={1}
                step={0.002}
                value={fleetProgress}
                onChange={(e) => {
                  setTimelinePlaying(false);
                  setFleetProgress(Number(e.target.value));
                }}
                aria-label="Fleet path replay scrubber"
                className="h-2 min-w-[110px] flex-1 cursor-pointer accent-[#08776d]"
              />

              <span className="w-9 text-right font-semibold tabular-nums text-[var(--text-primary)]">
                {Math.round(fleetProgress * 100)}%
              </span>

              <div className="flex items-center overflow-hidden rounded-[5px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)]">
                {([1, 2, 4] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setFleetSpeed(spd)}
                    className={`h-7 px-2 font-semibold transition-colors ${
                      fleetSpeed === spd
                        ? "bg-[var(--brand-action)] text-white"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setLoopReplay((l) => !l)}
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 font-semibold ${
                  loopReplay
                    ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                    : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)]"
                }`}
                title="Loop path replay continuously"
              >
                <Repeat className="h-3 w-3" />
                Loop
              </button>

              <button
                type="button"
                onClick={() => setFollowSelected((f) => !f)}
                className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 font-semibold ${
                  followSelected
                    ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                    : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)]"
                }`}
                title="Auto-pan camera to follow selected vehicle"
              >
                <Crosshair className="h-3 w-3" />
                Follow {selectedVehicleId}
              </button>
            </div>

            {/* Interactive Vehicle Focus Chips + IST Time Snapshots */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {animatedFleetPositions.map((fp) => {
                  const isSel = fp.vehicleId === selectedVehicleId;
                  return (
                    <button
                      key={fp.vehicleId}
                      type="button"
                      onClick={() => {
                        selectVehicle(fp.vehicleId);
                      }}
                      onDoubleClick={() => {
                        selectVehicle(fp.vehicleId);
                        setVehicleDrawerOpen(true);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums transition-colors ${
                        isSel
                          ? "border-[var(--brand-action)] bg-[#0f172a] text-white"
                          : "border-[var(--border-subtle)] bg-[var(--surface-secondary)] text-[var(--text-primary)] hover:border-[var(--brand-action)]"
                      }`}
                      title="Click to track vehicle · Double-click to open telemetry drawer"
                    >
                      <span>{fp.vehicleId}</span>
                      <span className={fp.socPct < 12 ? "text-red-400" : isSel ? "text-teal-300" : "text-[var(--brand-action)]"}>
                        {fp.socPct.toFixed(0)}%
                      </span>
                      <span className="opacity-75">
                        {fp.isCharging ? "CHG⚡" : `${fp.speedKmh ?? 0}km/h`}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1">
                {TIMELINE_STEPS.map((t, idx) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setTimelinePlaying(false);
                      setFleetProgress(idx / (TIMELINE_STEPS.length - 1));
                    }}
                    className={`rounded px-1.5 py-0.5 tabular-nums font-medium ${
                      timelineIdx === idx
                        ? "bg-[var(--brand-selected)] text-[var(--brand-action)]"
                        : "hover:bg-[var(--surface-elevated)]"
                    }`}
                  >
                    {t}
                  </button>
                ))}
                {focusedAnimatedVehicle && (
                  <span className="ml-1 hidden text-[11px] text-[var(--text-muted)] xl:inline">
                    · {focusedAnimatedVehicle.vehicleId} heading {focusedAnimatedVehicle.headingDeg}°
                  </span>
                )}
              </div>
            </div>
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
            onClick={() => navigate("/resilience?view=corridor")}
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

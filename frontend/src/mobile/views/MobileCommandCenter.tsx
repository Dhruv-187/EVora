import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Crosshair,
  FlaskConical,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { NagpurMap, type SimulatedVehiclePosition } from "../../components/NagpurMap";
import { ProvenanceBadge } from "../../components/ProvenanceBadge";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { useAppState } from "../../context/AppStateContext";
import { MobileBottomSheet } from "../components/MobileBottomSheet";

type MapFilterTab = "all" | "in_transit" | "charging" | "at_risk";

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
  [-0.0028, 0.0032],
  [0.0036, 0.0018],
  [0.0042, -0.0032],
  [-0.0036, -0.0038],
  [0.0, 0.0052],
];

/**
 * Priority 1 Mobile Command Center:
 * Immediate clarity in 5 seconds: 2x2 KPIs, Continuity alert CTA, interactive Nagpur map,
 * touch playback bar, expandable operational alerts, and mobile fleet vehicle cards.
 */
export function MobileCommandCenter() {
  const navigate = useNavigate();
  const {
    vehicles,
    drivers,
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

  const [mapFilter, setMapFilter] = useState<MapFilterTab>("all");
  const [mapSheetOpen, setMapSheetOpen] = useState(false);
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [fleetSearch, setFleetSearch] = useState("");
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

    const cycleSec = 26;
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

  const activeFieldIncidents = incidentState.reports.filter(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  );

  const activeOpt = fleetOptResult ?? baselineOptResult;
  const plannedEnergyKwh =
    activeOpt?.fleet_summary?.total_energy_kwh != null
      ? Math.round(activeOpt.fleet_summary.total_energy_kwh * 10) / 10
      : 10.1;
  const energySourceLabel =
    activeOpt?.energy_source === "trained_ml_model" ? "Predicted — ML" : "Predicted — Physics";
  const riskCount =
    (diversionApprovedToCs09 || recoveryPlanApplied ? 0 : 1) + (order1025Approved ? 1 : 2);
  const activeVans = vehicles.filter((v) => v.status !== "Available").length;

  const filteredMapVehicles = useMemo(() => {
    return vehicles.filter((v) => {
      if (mapFilter === "in_transit") return v.status === "In Transit";
      if (mapFilter === "charging") return v.status === "Charging";
      if (mapFilter === "at_risk") return v.risk === "Critical" || (v.risk as string) === "High";
      return true;
    });
  }, [vehicles, mapFilter]);

  const animatedFleetPositions: SimulatedVehiclePosition[] = useMemo(() => {
    const stagingBlend = Math.max(0, 1 - fleetProgress / 0.08);
    return filteredMapVehicles
      .map((v, idx): SimulatedVehiclePosition | null => {
        const coords = v.route_coords;
        if (!coords || coords.length < 2) return null;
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
        return {
          lat: sampled.lat + dLat * stagingBlend,
          lon: sampled.lon + dLon * stagingBlend,
          vehicleId: v.vehicle_id,
          socPct,
          statusLabel: isChargingDwell
            ? `Fast Charging dwell · ${v.current_assignment} (Simulated)`
            : `${v.current_assignment} · ETA ${v.eta_ist} IST (Simulated)`,
          headingDeg: Math.round(sampled.headingDeg),
          speedKmh,
          isCharging: isChargingDwell,
          risk,
          traveledCoords: sampled.traveled,
        };
      })
      .filter((x): x is SimulatedVehiclePosition => x !== null);
  }, [filteredMapVehicles, fleetProgress, timelinePlaying]);

  const driverNameByVehicle = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of drivers) {
      if (d.assigned_vehicle_id) map.set(d.assigned_vehicle_id, d.name);
    }
    return map;
  }, [drivers]);

  const filteredCards = useMemo(() => {
    const q = fleetSearch.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (mapFilter === "in_transit" && v.status !== "In Transit") return false;
      if (mapFilter === "charging" && v.status !== "Charging") return false;
      if (mapFilter === "at_risk" && v.risk !== "Critical" && (v.risk as string) !== "High") {
        return false;
      }
      if (!q) return true;
      const drv = driverNameByVehicle.get(v.vehicle_id) ?? v.driver;
      return `${v.vehicle_id} ${v.model} ${drv} ${v.current_assignment}`
        .toLowerCase()
        .includes(q);
    });
  }, [vehicles, mapFilter, fleetSearch, driverNameByVehicle]);

  return (
    <div className="space-y-3.5">
      {/* Compact Operations Bar */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h1 className="text-[18px] font-semibold leading-[24px] tracking-[-0.02em] text-[#142330] min-[375px]:text-[20px]">
              Command Center
            </h1>
            <ProvenanceBadge source="Simulated" compact />
          </div>
          <p className="mt-0.5 truncate text-[11px] text-[#5b6b78]">
            Nagpur Central Hub · Updated {lastUpdatedIst} IST
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveModal("optimize")}
          className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-[8px] bg-[#08776D] px-3 text-[12px] font-semibold text-white active:bg-[#065f5b]"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Optimize
        </button>
      </div>

      {/* Prominent Hero Continuity Entry */}
      <section className="rounded-[10px] border border-[#b2ddda] bg-white p-3.5 shadow-[0_1px_2px_rgba(15,31,43,0.04)]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#e8f6f5] px-2 py-0.5 text-[10px] font-semibold text-[#08776D]">
                <ShieldCheck className="h-3 w-3" />
                EVora Continuity
              </span>
              <StatusBadge
                tone={
                  continuityState.custodyState === "transferred"
                    ? "success"
                    : continuityState.approvedPlan
                    ? "brand"
                    : "critical"
                }
                showIcon={false}
              >
                {continuityState.custodyState === "transferred"
                  ? "Custody Transferred"
                  : continuityState.approvedPlan
                  ? `Approved: ${continuityState.approvedPlan === "relay" ? "Relay" : "Charge"}`
                  : activeFieldIncidents.length > 0
                  ? "CS-12 Outage Active"
                  : "Order #1024 At Risk"}
              </StatusBadge>
            </div>
            <p className="text-[12px] font-medium leading-[17px] text-[#142330]">
              {continuityState.custodyState === "transferred"
                ? "EV-07 handed off Order #1024 to EV-12 cleanly at Authorized Hub."
                : continuityState.approvedPlan === "relay"
                ? "Relay approved — EV-07 & EV-12 ready for QR parcel custody scan."
                : "EV-07 (31% SOC) faces CS-12 charger disruption before MIHAN deadline."}
            </p>
          </div>
        </div>

        <div className="mt-2.5 flex gap-2">
          <button
            type="button"
            onClick={() => navigate("/resilience?view=continuity")}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-[#08776D] px-3 text-[12px] font-semibold text-white active:bg-[#065f5b]"
          >
            {continuityState.approvedPlan ? "Open Continuity Status" : "Resolve with Continuity"}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => navigate("/resilience?view=corridor")}
            aria-label="Open Outage Simulator"
            className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-[8px] border border-[#ccd5de] bg-[#f8fafc] px-3 text-[12px] font-semibold text-[#142330] active:bg-[#eff3f6]"
          >
            <FlaskConical className="h-3.5 w-3.5 text-[#5b6b78]" />
            Sim
          </button>
        </div>
      </section>

      {/* Active Driver-Reported Incident Banner if present */}
      {activeFieldIncidents.length > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#f5c2bf] bg-[#fef3f2] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-[12px]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#b42318]" />
            <span className="truncate font-semibold text-[#b42318]">
              {activeFieldIncidents[0].stationName} reported unavailable
            </span>
          </div>
          <button
            type="button"
            onClick={() => setIncidentDrawerOpen(true)}
            className="min-h-[36px] shrink-0 rounded-[6px] border border-[#f5c2bf] bg-white px-2.5 text-[11px] font-semibold text-[#b42318]"
          >
            Queue ({activeFieldIncidents.length})
          </button>
        </div>
      )}

      {/* Balanced 2x2 Operational KPI Grid */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => navigate("/fleet")}
          className="flex min-h-[92px] flex-col justify-between rounded-[10px] border border-[#e3e8ed] bg-white p-3 text-left active:bg-[#f8fafc]"
        >
          <span className="text-[11px] font-medium text-[#5b6b78]">Active Fleet</span>
          <div className="flex items-baseline gap-1 tabular-nums">
            <span className="text-[22px] font-semibold leading-none text-[#142330]">
              {activeVans}
            </span>
            <span className="text-[11px] font-medium text-[#64748b]">/ {vehicles.length} cohort</span>
          </div>
          <span className="text-[10px] font-medium text-[#08776D]">75% shift utilization</span>
        </button>

        <button
          type="button"
          onClick={() => navigate("/dispatch")}
          className="flex min-h-[92px] flex-col justify-between rounded-[10px] border border-[#e3e8ed] bg-white p-3 text-left active:bg-[#f8fafc]"
        >
          <span className="text-[11px] font-medium text-[#5b6b78]">Deliveries</span>
          <div className="flex items-baseline gap-1 tabular-nums">
            <span className="text-[22px] font-semibold leading-none text-[#142330]">48</span>
            <span className="text-[11px] font-medium text-[#64748b]">/ 64 shift</span>
          </div>
          <span className="text-[10px] font-medium text-[#5b6b78]">16 remaining in plan</span>
        </button>

        <button
          type="button"
          onClick={() => navigate("/dispatch")}
          className="flex min-h-[92px] flex-col justify-between rounded-[10px] border border-[#e3e8ed] bg-white p-3 text-left active:bg-[#f8fafc]"
        >
          <div className="flex w-full items-center justify-between gap-1">
            <span className="truncate text-[11px] font-medium text-[#5b6b78]">Batch Energy</span>
          </div>
          <div className="flex items-baseline gap-1 tabular-nums">
            <span className="text-[22px] font-semibold leading-none text-[#142330]">
              {plannedEnergyKwh}
            </span>
            <span className="text-[11px] font-medium text-[#64748b]">kWh</span>
          </div>
          <span className="truncate text-[10px] font-medium text-[#067647]">{energySourceLabel}</span>
        </button>

        <button
          type="button"
          onClick={() => setMapFilter("at_risk")}
          className="flex min-h-[92px] flex-col justify-between rounded-[10px] border border-[#e3e8ed] bg-white p-3 text-left active:bg-[#f8fafc]"
        >
          <span className="text-[11px] font-medium text-[#5b6b78]">Deliveries at Risk</span>
          <div className="flex items-baseline gap-1 tabular-nums">
            <span className="text-[22px] font-semibold leading-none text-[#d92d20]">
              {String(riskCount).padStart(2, "0")}
            </span>
          </div>
          <span className="text-[10px] font-medium text-[#92400e]">
            {riskCount === 0 ? "All addressed" : "Tap to filter map"}
          </span>
        </button>
      </div>

      {/* Interactive Nagpur Fleet Map */}
      <section className="overflow-hidden rounded-[10px] border border-[#e3e8ed] bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-[#e3e8ed] px-3.5 py-2.5">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[#142330]">Nagpur Fleet Map</h2>
            <p className="truncate text-[10px] text-[#5b6b78]">
              Simulated corridor telemetry · tap vehicle or station pin
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMapSheetOpen(true)}
            aria-label="Expand map"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border border-[#ccd5de] bg-[#f8fafc] text-[#5b6b78]"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>

        {/* Status filter pills */}
        <div className="evora-hide-scrollbar flex items-center gap-1.5 overflow-x-auto px-3 py-2">
          {[
            { id: "all", label: `All (${vehicles.length})` },
            {
              id: "in_transit",
              label: `Transit (${vehicles.filter((v) => v.status === "In Transit").length})`,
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
              className={`min-h-[34px] shrink-0 rounded-full border px-3 text-[11px] font-semibold transition-colors ${
                mapFilter === tab.id
                  ? "border-[#08776D] bg-[#e8f6f5] text-[#08776D]"
                  : "border-[#e3e8ed] bg-[#f8fafc] text-[#5b6b78]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="px-2.5 pb-2">
          <NagpurMap
            vehicles={filteredMapVehicles}
            animatedFleetPositions={animatedFleetPositions}
            chargers={chargers}
            selectedVehicleId={selectedVehicleId}
            followVehicle={followSelected}
            onUserMapInteract={() => setFollowSelected(false)}
            onSelectVehicle={(id) => selectVehicle(id)}
            onSelectStation={(id) => setInspectedStationId(id)}
            onSimulateOutageStation={(id) => {
              setFailedStationIds([id]);
              void runOutageSimulation([id], chargers);
            }}
            heightClassName="h-[290px]"
            ocmSourceSummary={ocmSourceNote}
            ocmFetchedAtIst={ocmFetchedAtIst}
          />
        </div>

        {/* Touch-Adapted Playback Controls */}
        <div className="space-y-2 border-t border-[#e3e8ed] bg-[#f8fafc] px-3 py-2.5">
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
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[8px] bg-[#08776D] px-3 text-[11px] font-semibold text-white active:bg-[#065f5b]"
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
              className="inline-flex min-h-[40px] items-center gap-1 rounded-[8px] border border-[#08776D] bg-[#e8f6f5] px-2.5 text-[11px] font-semibold text-[#08776D]"
            >
              <RotateCcw className="h-3 w-3" />
              Replay Path
            </button>

            <div className="ml-auto flex items-center gap-1">
              {([1, 2, 4] as const).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setFleetSpeed(spd)}
                  className={`min-h-[34px] rounded-[6px] border px-2 text-[11px] font-semibold ${
                    fleetSpeed === spd
                      ? "border-[#08776D] bg-[#08776D] text-white"
                      : "border-[#e3e8ed] bg-white text-[#5b6b78]"
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="range"
              min={0}
              max={1}
              step={0.005}
              value={fleetProgress}
              onChange={(e) => {
                setTimelinePlaying(false);
                setFleetProgress(Number(e.target.value));
              }}
              aria-label="Mobile fleet path replay scrubber"
              className="h-3 min-w-0 flex-1 cursor-pointer accent-[#08776D]"
            />
            <span className="w-8 text-right text-[11px] font-semibold tabular-nums text-[#142330]">
              {Math.round(fleetProgress * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setLoopReplay((l) => !l)}
              aria-label="Toggle Loop"
              className={`inline-flex min-h-[34px] items-center gap-1 rounded-[6px] border px-2 text-[11px] font-semibold ${
                loopReplay
                  ? "border-[#08776D] bg-[#e8f6f5] text-[#08776D]"
                  : "border-[#e3e8ed] bg-white text-[#5b6b78]"
              }`}
            >
              <Repeat className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setFollowSelected((f) => !f)}
              aria-label={`Follow ${selectedVehicleId}`}
              className={`inline-flex min-h-[34px] items-center gap-1 rounded-[6px] border px-2 text-[11px] font-semibold ${
                followSelected
                  ? "border-[#08776D] bg-[#e8f6f5] text-[#08776D]"
                  : "border-[#e3e8ed] bg-white text-[#5b6b78]"
              }`}
            >
              <Crosshair className="h-3 w-3" />
              {selectedVehicleId}
            </button>
          </div>
        </div>
      </section>

      {/* Expandable Operational Alerts & Recommended Actions */}
      <section className="rounded-[10px] border border-[#e3e8ed] bg-white">
        <button
          type="button"
          onClick={() => setAlertsExpanded((e) => !e)}
          className="flex min-h-[48px] w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
        >
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#d92d20]" />
            <span className="text-[14px] font-semibold text-[#142330]">
              Operational Alerts (3)
            </span>
          </div>
          {alertsExpanded ? (
            <ChevronUp className="h-4 w-4 text-[#5b6b78]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#5b6b78]" />
          )}
        </button>

        {/* Top priority alert always visible cleanly */}
        <div className="space-y-2.5 border-t border-[#e3e8ed] px-3.5 py-3">
          <div className="rounded-[8px] border border-[#f5c2bf] bg-[#fef3f2] p-3">
            <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#b42318]">
              <span>Critical · EV-07</span>
              <span>Demo Forecast</span>
            </div>
            <div className="mt-1 text-[13px] font-semibold text-[#142330]">
              {diversionApprovedToCs09
                ? "CS-09 diversion recorded"
                : recoveryPlanApplied
                ? "Outage recovery applied"
                : "Diversion window closing (+6 min via CS-09)"}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 tabular-nums">
              <div className="rounded-[6px] border border-[#e3e8ed] bg-white px-2.5 py-1.5">
                <div className="text-[10px] text-[#5b6b78]">With diversion</div>
                <div className="text-[15px] font-semibold text-[#067647]">14% SOC</div>
              </div>
              <div className="rounded-[6px] border border-[#e3e8ed] bg-white px-2.5 py-1.5">
                <div className="text-[10px] text-[#5b6b78]">Without</div>
                <div className="text-[15px] font-semibold text-[#b42318]">6% SOC</div>
              </div>
            </div>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                onClick={() => setActiveModal("diversion")}
                className="min-h-[40px] flex-1 rounded-[8px] bg-[#08776D] px-3 text-[12px] font-semibold text-white"
              >
                Review Diversion
              </button>
              <button
                type="button"
                onClick={() => navigate("/resilience?view=continuity")}
                className="min-h-[40px] rounded-[8px] border border-[#ccd5de] bg-white px-3 text-[12px] font-semibold text-[#142330]"
              >
                Continuity
              </button>
            </div>
          </div>

          {alertsExpanded && (
            <>
              <div className="rounded-[8px] border border-[#fde68a] bg-[#fffaeb] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#92400e]">
                  Warning · CS-12 · 14:20–14:45
                </div>
                <div className="mt-1 text-[13px] font-semibold text-[#142330]">
                  {conflictResolvedToCs09
                    ? "CS-12 bay conflict mitigated"
                    : "3 vehicles scheduled for 2 slots at CS-12"}
                </div>
                <button
                  type="button"
                  onClick={() => navigate("/charging")}
                  className="mt-2 min-h-[38px] rounded-[8px] border border-[#fcd34d] bg-white px-3 text-[12px] font-semibold text-[#92400e]"
                >
                  Review Charging Schedule
                </button>
              </div>

              <div className="rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[#08776D]">
                  Recommended Action · Order #1025
                </div>
                <div className="mt-1 text-[13px] font-semibold text-[#142330]">
                  {order1025Approved
                    ? "Order #1025 reassigned to EV-12"
                    : "Reassign Order #1025 to EV-12 (+12 pp predicted reserve)"}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveModal("optimize")}
                  className="mt-2 min-h-[38px] rounded-[8px] border border-[#b2ddda] bg-white px-3 text-[12px] font-semibold text-[#08776D]"
                >
                  Review Assignment
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Readable Mobile Fleet Vehicle Cards */}
      <section className="space-y-2.5 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold text-[#142330]">Nagpur Cohort Vehicles</h2>
            <p className="text-[11px] text-[#5b6b78]">32 fleet units · {vehicles.length} priority</p>
          </div>
          <button
            type="button"
            onClick={() => navigate("/fleet")}
            className="min-h-[36px] text-[12px] font-semibold text-[#08776D]"
          >
            All Fleet →
          </button>
        </div>

        <div className="flex min-h-[44px] items-center gap-2 rounded-[8px] border border-[#ccd5de] bg-[#f8fafc] px-3">
          <Search className="h-4 w-4 shrink-0 text-[#5b6b78]" />
          <input
            type="text"
            value={fleetSearch}
            onChange={(e) => setFleetSearch(e.target.value)}
            placeholder="Search EV ID, driver, assignment…"
            className="w-full bg-transparent text-[13px] text-[#142330] outline-none placeholder:text-[#64748b]"
          />
        </div>

        <div className="space-y-2">
          {filteredCards.map((v) => {
            const drvName = driverNameByVehicle.get(v.vehicle_id) ?? v.driver;
            const riskTone =
              v.risk === "Critical" ? "critical" : v.risk === "Moderate" ? "warning" : "success";
            return (
              <button
                key={v.vehicle_id}
                type="button"
                onClick={() => {
                  selectVehicle(v.vehicle_id);
                  setVehicleDrawerOpen(true);
                }}
                className="flex w-full items-center justify-between gap-3 rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] p-3 text-left active:bg-[#eff3f6]"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[14px] font-semibold text-[#142330]">{v.vehicle_id}</span>
                    <span className="text-[11px] text-[#5b6b78]">· {drvName}</span>
                  </div>
                  <div className="truncate text-[11px] text-[#5b6b78]">
                    {v.current_assignment} · ETA {v.eta_ist} IST
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#e3e8ed]">
                    <div
                      className={`h-full rounded-full ${
                        v.soc_pct <= 25
                          ? "bg-[#d92d20]"
                          : v.soc_pct <= 45
                          ? "bg-[#f79009]"
                          : "bg-[#08776D]"
                      }`}
                      style={{ width: `${Math.max(4, Math.min(100, v.soc_pct))}%` }}
                    />
                  </div>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1 tabular-nums">
                  <span className="text-[15px] font-bold text-[#142330]">{v.soc_pct}%</span>
                  <StatusBadge tone={riskTone} showIcon={false}>
                    {v.status}
                  </StatusBadge>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Fullscreen Map Sheet */}
      <MobileBottomSheet
        open={mapSheetOpen}
        onClose={() => setMapSheetOpen(false)}
        title="Nagpur Fleet Map"
        subtitle="Simulated positions · tap stations or vehicles to inspect"
      >
        <NagpurMap
          vehicles={filteredMapVehicles}
          animatedFleetPositions={animatedFleetPositions}
          chargers={chargers}
          selectedVehicleId={selectedVehicleId}
          followVehicle={followSelected}
          onUserMapInteract={() => setFollowSelected(false)}
          onSelectVehicle={(id) => {
            selectVehicle(id);
            setMapSheetOpen(false);
            setVehicleDrawerOpen(true);
          }}
          onSelectStation={(id) => {
            setMapSheetOpen(false);
            setInspectedStationId(id);
          }}
          heightClassName="h-[62dvh]"
          ocmSourceSummary={ocmSourceNote}
          ocmFetchedAtIst={ocmFetchedAtIst}
        />
      </MobileBottomSheet>
    </div>
  );
}

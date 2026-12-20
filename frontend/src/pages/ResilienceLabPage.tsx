import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  BatteryCharging,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FlaskConical,
  History,
  Info,
  MapPin,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { estimateChargingDurationMl, fetchChargers } from "../api/charging";
import { predictEnergyConsumption } from "../api/battery";
import { extractApiError } from "../api/client";
import { replanFleetOutage, simulateChargerOutage } from "../api/resilience";
import {
  calculateDetour,
  evaluateRouteReliability,
  planRouteWithCharging,
} from "../api/routing";
import {
  NagpurMap,
  type RouteEventMarker,
  type SimulatedVehiclePosition,
} from "../components/NagpurMap";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { useAppState } from "../context/AppStateContext";
import { INITIAL_DEMO_CHARGERS } from "../data/nagpurFixtures";
import { ContinuityPanel } from "../features/continuity/ContinuityPanel";
import type { ChargerStation, DemoVehicle, SharedRecoveryPlanSummary } from "../types/voltguard";
import { sanitizeDecimalText, validateNumericField } from "../utils/numberInput";

type ComparisonView = "original" | "disrupted" | "recovery";

const SITABULDI_HUB = {
  id: "SITABULDI-HUB",
  lat: 21.1484,
  lon: 79.084,
  label: "Sitabuldi, Nagpur",
  shortLabel: "SITABULDI HUB",
};

const MIHAN_DESTINATION = {
  id: "MIHAN-DEST",
  lat: 21.0385,
  lon: 79.037,
  label: "MIHAN Logistics Park, Nagpur",
  shortLabel: "MIHAN DEST",
};

function cleanStationDisplayName(ch?: ChargerStation | null, fallbackId?: string | null): string {
  if (!ch) return fallbackId ?? "Unavailable";
  return ch.name.replace(/^CS-\d+\s*·\s*/i, "").trim() || ch.name;
}

function safeRound(value: unknown, digits = 2, fallback = 0): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  const factor = 10 ** digits;
  return Math.round(num * factor) / factor;
}

function buildFallbackDetourCoords(station: ChargerStation): [number, number][] {
  const mid1Lon = (SITABULDI_HUB.lon + station.location.lon) / 2;
  const mid1Lat = (SITABULDI_HUB.lat + station.location.lat) / 2;
  const mid2Lon = (station.location.lon + MIHAN_DESTINATION.lon) / 2;
  const mid2Lat = (station.location.lat + MIHAN_DESTINATION.lat) / 2;
  return [
    [SITABULDI_HUB.lon, SITABULDI_HUB.lat],
    [mid1Lon + 0.0022, mid1Lat],
    [station.location.lon, station.location.lat],
    [mid2Lon - 0.0018, mid2Lat],
    [MIHAN_DESTINATION.lon, MIHAN_DESTINATION.lat],
  ];
}

interface NagpurScenarioMetrics {
  distanceKm: number;
  durationMin: number;
  extraDetourKm: number;
  extraDetourMin: number;
  expectedEnergyKwh: number;
  conservativeEnergyKwh: number;
  energyMarginKwh: number;
  predictionSource: string;
  predictionModel: string | null;
  arrivalSocWithoutChargePct: number;
  chargeDurationMin: number;
  energyDeliveredKwh: number;
  postChargeSocPct: number;
  stationId: string | null;
  stationName: string;
  backupIds: string[];
  routeCoords: [number, number][];
  directRouteCoords: [number, number][];
  deliveryRisk: string;
  resilienceScore: number;
}

interface OutageComparisonResult {
  disruptedDistanceKm: number;
  disruptedDurationMin: number;
  disruptedEnergyKwh: number;
  disruptedConservativeKwh: number;
  disruptedArrivalSocPct: number;
  disruptedDelayText: string;
  disruptedChargingText: string;
  disruptedRisk: string;
  recoveryMetrics: NagpurScenarioMetrics | null;
  unaffectedCount: number;
  reroutedCount: number;
  strandedCount: number;
  recommendedBackupId: string | null;
  recommendedBackupName: string | null;
  scheduledSessionCount: number;
  scheduledStationsLabel: string;
  summaryExplanation: string;
  energySource: string;
  warnings: string[];
}

interface SavedReplayRun {
  runId: string;
  label: string;
  view: ComparisonView;
  timestampIst: string;
  routeCoords: [number, number][];
  directRouteCoords: [number, number][];
  stationId: string | null;
  stationName: string;
  failedStationId: string | null;
  distanceKm: number;
  durationMin: number;
  expectedEnergyKwh: number;
  conservativeEnergyKwh: number;
  energyDeliveredKwh: number;
  chargeDurationMin: number;
  initialSocPct: number;
  arrivalSocWithoutChargePct: number;
  postChargeSocPct: number;
  predictionSource: string;
}

const SAVED_REPLAYS_STORAGE_KEY = "evora_saved_replays_v1";
const MAX_SAVED_REPLAYS = 12;

function loadSavedReplays(): SavedReplayRun[] {
  try {
    const raw = window.localStorage.getItem(SAVED_REPLAYS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SAVED_REPLAYS) : [];
  } catch {
    return [];
  }
}

function persistSavedReplays(runs: SavedReplayRun[]) {
  try {
    window.localStorage.setItem(
      SAVED_REPLAYS_STORAGE_KEY,
      JSON.stringify(runs.slice(0, MAX_SAVED_REPLAYS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function formatIstTimeNow(): string {
  return new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function dedupeStations(lists: ChargerStation[][]): ChargerStation[] {
  const seen = new Set<string>();
  const out: ChargerStation[] = [];
  for (const list of lists) {
    for (const c of list) {
      if (!c?.id || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lon2 - lon1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function slicePolylineToProgress(
  geoJsonCoords: [number, number][],
  progress: number
): {
  lat: number;
  lon: number;
  headingDeg: number;
  turnSharpness: number;
  traveledCoords: [number, number][];
} | null {
  if (!geoJsonCoords || geoJsonCoords.length === 0) return null;
  if (geoJsonCoords.length === 1) {
    return {
      lat: geoJsonCoords[0][1],
      lon: geoJsonCoords[0][0],
      headingDeg: 0,
      turnSharpness: 0,
      traveledCoords: [geoJsonCoords[0]],
    };
  }
  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < geoJsonCoords.length - 1; i++) {
    const d = haversineMeters(
      geoJsonCoords[i][1],
      geoJsonCoords[i][0],
      geoJsonCoords[i + 1][1],
      geoJsonCoords[i + 1][0]
    );
    segLengths.push(d);
    totalLen += d;
  }
  if (totalLen <= 0) {
    return {
      lat: geoJsonCoords[0][1],
      lon: geoJsonCoords[0][0],
      headingDeg: 0,
      turnSharpness: 0,
      traveledCoords: [geoJsonCoords[0]],
    };
  }

  const clamped = Math.max(0, Math.min(1, progress));
  const targetDist = clamped * totalLen;
  const traveledCoords: [number, number][] = [geoJsonCoords[0]];
  let acc = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i];
    if (acc + segLen >= targetDist || i === segLengths.length - 1) {
      const localT = segLen > 0 ? Math.min(1, Math.max(0, (targetDist - acc) / segLen)) : 0;
      const [lon1, lat1] = geoJsonCoords[i];
      const [lon2, lat2] = geoJsonCoords[i + 1];
      const lat = lat1 + (lat2 - lat1) * localT;
      const lon = lon1 + (lon2 - lon1) * localT;
      traveledCoords.push([lon, lat]);

      // Compute smooth tangent heading looking slightly ahead when segment is tiny
      let headingDeg = computeBearingDeg(lat1, lon1, lat2, lon2);
      if (segLen < 12 && i + 2 < geoJsonCoords.length) {
        headingDeg = computeBearingDeg(
          lat1,
          lon1,
          geoJsonCoords[i + 2][1],
          geoJsonCoords[i + 2][0]
        );
      }

      let turnSharpness = 0;
      if (i + 2 < geoJsonCoords.length) {
        const nextHeading = computeBearingDeg(
          lat2,
          lon2,
          geoJsonCoords[i + 2][1],
          geoJsonCoords[i + 2][0]
        );
        const diff = Math.abs(((nextHeading - headingDeg + 540) % 360) - 180);
        turnSharpness = Math.min(1, diff / 90);
      }

      return { lat, lon, headingDeg, turnSharpness, traveledCoords };
    }
    traveledCoords.push(geoJsonCoords[i + 1]);
    acc += segLen;
  }

  const last = geoJsonCoords[geoJsonCoords.length - 1];
  const prev = geoJsonCoords[geoJsonCoords.length - 2];
  return {
    lat: last[1],
    lon: last[0],
    headingDeg: computeBearingDeg(prev[1], prev[0], last[1], last[0]),
    turnSharpness: 0,
    traveledCoords: geoJsonCoords,
  };
}

function closestProgressOnRoute(
  coords: [number, number][],
  targetLat: number,
  targetLon: number
): number {
  if (!coords || coords.length < 2) return 0.5;
  let bestIdx = 0;
  let bestDist = Infinity;
  coords.forEach(([lon, lat], i) => {
    const d = haversineMeters(lat, lon, targetLat, targetLon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  });
  return Math.max(0.15, Math.min(0.85, bestIdx / (coords.length - 1)));
}

function computeEndSocAfterDelivery(
  initialSocPct: number,
  deliveredKwh: number,
  routeEnergyKwh: number,
  effectiveCapKwh: number
): number {
  const startKwh = (initialSocPct / 100) * effectiveCapKwh;
  const endKwh = Math.max(0, Math.min(effectiveCapKwh, startKwh + deliveredKwh - routeEnergyKwh));
  return Number(((endKwh / effectiveCapKwh) * 100).toFixed(1));
}

export function ResilienceLabPage() {
  const navigate = useNavigate();
  const {
    vehicles: sharedVehicles,
    chargers: sharedChargers,
    setFailedStationIds,
    recoveryPlanApplied,
    runOutageSimulation: runSharedOutageSimulation,
    confirmRecoveryPlanLocal,
    resetAllScenarios,
    setInspectedStationId,
    setRoleMode,
    incidentState,
    continuityState,
    continuityEvaluation,
    updateContinuityParam,
    approveContinuityPlan,
  } = useAppState();

  const [searchParams, setSearchParams] = useSearchParams();
  const labMode: "continuity" | "corridor" =
    searchParams.get("view") === "corridor" ? "corridor" : "continuity";

  const switchLabMode = (nextMode: "continuity" | "corridor") => {
    setSearchParams({ view: nextMode }, { replace: true });
  };
  const cs12Reported = incidentState.reports.some(
    (r) => r.stationId === "CS-12" && r.status === "active" && r.eventType === "failed"
  );

  // Editable Nagpur Scenario Assumptions (String-backed SOC input)
  const [initialSocStr, setInitialSocStr] = useState("31");
  const [socInputError, setSocInputError] = useState<string | null>(null);
  const [scenarioLoaded, setScenarioLoaded] = useState(false);
  const [scenarioLoading, setScenarioLoading] = useState(false);
  const [scenarioError, setScenarioError] = useState<string | null>(null);
  const [useMlModel, setUseMlModel] = useState(true);
  const [nagpurChargers, setNagpurChargers] = useState<ChargerStation[]>([]);
  const [ocmLiveStations, setOcmLiveStations] = useState<ChargerStation[]>([]);
  const [baselinePlan, setBaselinePlan] = useState<NagpurScenarioMetrics | null>(null);
  const [selectedOutageStationId, setSelectedOutageStationId] = useState<string>("CS-09");
  const [scenarioOutage, setScenarioOutage] = useState<OutageComparisonResult | null>(null);
  const [scenarioOutageLoading, setScenarioOutageLoading] = useState(false);
  const [routeSourceLabel, setRouteSourceLabel] = useState<string>("estimated_fallback");
  const [mapFitSeq, setMapFitSeq] = useState(0);

  // Map View & Modals
  const [comparisonTab, setComparisonTab] = useState<ComparisonView>("original");
  const [showScoringModal, setShowScoringModal] = useState(false);
  const [showReviewConfirmModal, setShowReviewConfirmModal] = useState(false);

  // Smooth 60fps requestAnimationFrame Playback + Live Follow + Saved Replay History
  const [simPlaying, setSimPlaying] = useState(false);
  const [simProgress, setSimProgress] = useState(0);
  const [simSpeed, setSimSpeed] = useState<1 | 2 | 4 | 8>(2);
  const [loopReplay, setLoopReplay] = useState(false);
  const [followVehicle, setFollowVehicle] = useState(false);
  const [savedReplays, setSavedReplays] = useState<SavedReplayRun[]>(() => loadSavedReplays());
  const [activeReplayRunId, setActiveReplayRunId] = useState<string | null>(null);
  const simRafRef = useRef<number | null>(null);
  const simLastTsRef = useRef<number | null>(null);
  const simPlayingRef = useRef(false);
  const simSpeedRef = useRef<number>(2);
  const loopReplayRef = useRef<boolean>(false);
  const autoLoadedRef = useRef<boolean>(false);

  const vInitialSocCheck = validateNumericField(initialSocStr, {
    label: "Initial Battery SOC (%)",
    min: 5,
    max: 100,
  });
  const parsedInitialSoc = vInitialSocCheck.valid ? vInitialSocCheck.value : 31;
  const stage = recoveryPlanApplied ? 4 : scenarioOutage ? 3 : scenarioLoaded ? 2 : 1;

  const activeReplayRun = useMemo(
    () => (activeReplayRunId ? savedReplays.find((r) => r.runId === activeReplayRunId) ?? null : null),
    [activeReplayRunId, savedReplays]
  );

  const pushSavedReplay = (run: SavedReplayRun) => {
    setSavedReplays((prev) => {
      const next = [run, ...prev.filter((r) => r.runId !== run.runId)].slice(0, MAX_SAVED_REPLAYS);
      persistSavedReplays(next);
      return next;
    });
  };

  useEffect(() => {
    simSpeedRef.current = simSpeed;
  }, [simSpeed]);

  useEffect(() => {
    loopReplayRef.current = loopReplay;
  }, [loopReplay]);

  const stopAnimation = () => {
    simPlayingRef.current = false;
    setSimPlaying(false);
    simLastTsRef.current = null;
    if (simRafRef.current != null) {
      window.cancelAnimationFrame(simRafRef.current);
      simRafRef.current = null;
    }
  };

  const startAnimation = (fromStart = false) => {
    if (fromStart || simProgress >= 1) setSimProgress(0);
    simLastTsRef.current = null;
    simPlayingRef.current = true;
    setSimPlaying(true);
  };

  useEffect(() => {
    simPlayingRef.current = simPlaying;
    if (!simPlaying) {
      simLastTsRef.current = null;
      if (simRafRef.current != null) {
        window.cancelAnimationFrame(simRafRef.current);
        simRafRef.current = null;
      }
      return;
    }

    const baseDurationSec = 24; // 1x full route traversal ~24s (2x=12s, 4x=6s, 8x=3s)
    const tick = (ts: number) => {
      if (!simPlayingRef.current) return;
      if (simLastTsRef.current == null) {
        simLastTsRef.current = ts;
      }
      const dtSec = Math.min(0.1, Math.max(0, (ts - simLastTsRef.current) / 1000));
      simLastTsRef.current = ts;

      setSimProgress((prev) => {
        if (!simPlayingRef.current) return prev;
        const next = prev + (dtSec * simSpeedRef.current) / baseDurationSec;
        if (next >= 1) {
          if (loopReplayRef.current) {
            return next - 1;
          }
          simPlayingRef.current = false;
          setSimPlaying(false);
          return 1;
        }
        return next;
      });

      if (simPlayingRef.current) {
        simRafRef.current = window.requestAnimationFrame(tick);
      }
    };

    simRafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (simRafRef.current != null) {
        window.cancelAnimationFrame(simRafRef.current);
        simRafRef.current = null;
      }
    };
  }, [simPlaying]);

  const handleResetPlayback = () => {
    stopAnimation();
    setSimProgress(0);
  };

  const handleStepPlayback = (delta: number) => {
    stopAnimation();
    setSimProgress((prev) => Math.max(0, Math.min(1, Number((prev + delta).toFixed(4)))));
  };

  const handleReplaySavedRun = (run: SavedReplayRun) => {
    stopAnimation();
    setActiveReplayRunId(run.runId);
    setComparisonTab(run.view);
    setSimProgress(0);
    setMapFitSeq((s) => s + 1);
    simLastTsRef.current = null;
    simPlayingRef.current = true;
    setSimPlaying(true);
  };

  const handleClearSavedReplays = () => {
    setSavedReplays([]);
    setActiveReplayRunId(null);
    persistSavedReplays([]);
  };

  const handleLoadNagpurScenario = async (mlModeOverride?: boolean) => {
    const vSoc = validateNumericField(initialSocStr, {
      label: "Initial Battery SOC (%)",
      min: 5,
      max: 100,
    });
    if (!vSoc.valid) {
      setSocInputError(vSoc.error);
      return;
    }
    setSocInputError(null);

    const activeMl = mlModeOverride ?? useMlModel;
    stopAnimation();
    setSimProgress(0);
    setScenarioLoading(true);
    setScenarioError(null);
    setScenarioOutage(null);

    try {
      const ocmResp = await fetchChargers({
        lat: 21.105,
        lon: 79.06,
        radius_km: 120,
        limit: 80,
      });
      const fetchedOcm = ocmResp.chargers || [];
      setOcmLiveStations(fetchedOcm);

      // Present corridor stations with descriptive Nagpur names while retaining internal lookup IDs
      const corridorHubs = INITIAL_DEMO_CHARGERS.map((c) => ({
        ...c,
        is_offline_simulated: false,
      }));
      const existingIds = new Set(corridorHubs.map((c) => c.id));
      const mergedCatalog: ChargerStation[] = [
        ...corridorHubs,
        ...fetchedOcm
          .filter((c) => !existingIds.has(c.id))
          .map((c) => ({
            ...c,
            role_tag: "Nearby" as const,
            is_offline_simulated: false,
          })),
      ];
      setNagpurChargers(mergedCatalog);

      const vehicleReq = {
        vehicle_id: "EV-07",
        vehicle_type: "Tata Ace EV",
        ml_vehicle_type: activeMl ? "Roewe E50" : undefined,
        battery_capacity_kwh: 24.0,
        current_soc_pct: vSoc.value,
        min_reserve_soc_pct: 10,
        target_charge_soc_pct: 60,
        soh_pct: 90,
        max_payload_kg: 750,
        consumption_kwh_per_km: 0.24,
        max_dc_power_kw: 30,
        max_ac_power_kw: 7.4,
        supported_connectors: ["CCS2", "Type2"],
        current_location: {
          lat: SITABULDI_HUB.lat,
          lon: SITABULDI_HUB.lon,
          address: SITABULDI_HUB.label,
        },
      };

      const [planRes, relRes] = await Promise.all([
        planRouteWithCharging({
          origin: { lat: SITABULDI_HUB.lat, lon: SITABULDI_HUB.lon, address: SITABULDI_HUB.label },
          destination: {
            lat: MIHAN_DESTINATION.lat,
            lon: MIHAN_DESTINATION.lon,
            address: MIHAN_DESTINATION.label,
          },
          max_alternatives: 2,
          corridor_km: 12,
          include_road_detours: true,
          include_schedule: false,
          station_catalog: mergedCatalog,
          vehicle: {
            vehicle_id: vehicleReq.vehicle_id,
            vehicle_type: vehicleReq.vehicle_type,
            ml_vehicle_type: vehicleReq.ml_vehicle_type,
            battery_capacity_kwh: vehicleReq.battery_capacity_kwh,
            current_soc_pct: vehicleReq.current_soc_pct,
            target_soc_pct: vehicleReq.target_charge_soc_pct,
            min_reserve_soc_pct: vehicleReq.min_reserve_soc_pct,
            max_dc_power_kw: vehicleReq.max_dc_power_kw,
            max_ac_power_kw: vehicleReq.max_ac_power_kw,
            supported_connectors: vehicleReq.supported_connectors,
            consumption_kwh_per_km: vehicleReq.consumption_kwh_per_km,
          },
        }),
        evaluateRouteReliability({
          vehicle: vehicleReq,
          origin: { lat: SITABULDI_HUB.lat, lon: SITABULDI_HUB.lon, address: SITABULDI_HUB.label },
          destination: {
            lat: MIHAN_DESTINATION.lat,
            lon: MIHAN_DESTINATION.lon,
            address: MIHAN_DESTINATION.label,
          },
          payload_kg: 620,
          deadline_min: 95,
          max_alternatives: 2,
          corridor_km: 12,
          station_catalog: mergedCatalog,
        }),
      ]);

      setRouteSourceLabel(planRes.route_data_source || "estimated_fallback");

      const topEval = relRes.route_evaluations?.[0];
      const matchingPlan =
        planRes.plans?.find((p) => p.route.route_id === topEval?.route_id) ?? planRes.plans?.[0];

      // Prefer CS-12 Manish Nagar (primary Sitabuldi->MIHAN hub) when backend only evaluated regional OCM POIs
      const cs12Hub = mergedCatalog.find((c) => c.id === "CS-12") ?? null;
      const primaryStationObj = matchingPlan?.charging?.primary_station?.charger ?? null;
      const evalPrimaryId = topEval?.primary_charger_id ?? primaryStationObj?.id ?? null;
      const evalStationMeta =
        mergedCatalog.find((c) => c.id === evalPrimaryId) ?? primaryStationObj ?? null;
      const primaryStationMeta =
        cs12Hub ?? evalStationMeta;
      const primaryId = primaryStationMeta?.id ?? evalPrimaryId;

      let detourCoords: [number, number][] =
        topEval?.geometry?.coordinates ?? matchingPlan?.route?.geometry?.coordinates ?? [];
      let totalDistanceKm = topEval?.distance_km ?? matchingPlan?.route?.distance_km ?? 16.7;
      let totalDurationMin = topEval?.duration_min ?? matchingPlan?.route?.duration_min ?? 31.3;
      let extraDetourKm = topEval?.extra_detour_km ?? 0;
      let extraDetourMin = topEval?.extra_detour_min ?? 0;

      if (primaryStationMeta) {
        try {
          const det = await calculateDetour({
            origin: { lat: SITABULDI_HUB.lat, lon: SITABULDI_HUB.lon, address: SITABULDI_HUB.label },
            destination: {
              lat: MIHAN_DESTINATION.lat,
              lon: MIHAN_DESTINATION.lon,
              address: MIHAN_DESTINATION.label,
            },
            charger_station_id: primaryStationMeta.id,
            charger_location: {
              lat: primaryStationMeta.location.lat,
              lon: primaryStationMeta.location.lon,
            },
            include_geometry: true,
          });
          if (det?.detour_geometry?.coordinates?.length >= 2) {
            detourCoords = det.detour_geometry.coordinates;
            totalDistanceKm = safeRound(det.detour_total_distance_km, 2, totalDistanceKm);
            totalDurationMin = safeRound(det.detour_total_duration_min, 1, totalDurationMin);
            extraDetourKm = safeRound(det.extra_distance_km, 2, extraDetourKm);
            extraDetourMin = safeRound(det.extra_duration_min, 1, extraDetourMin);
          }
        } catch {
          // Retain evaluated base route if detour request fails
        }
        if (!detourCoords || detourCoords.length < 2) {
          detourCoords = buildFallbackDetourCoords(primaryStationMeta);
        }
      }

      let expectedKwh = safeRound(topEval?.estimated_energy_kwh, 2, 3.5);
      let conservativeKwh = safeRound(topEval?.conservative_energy_kwh, 2, expectedKwh);
      let energyMarginKwh = safeRound(topEval?.energy_margin_kwh, 2, 0);
      let predictionSource =
        topEval?.prediction_source ?? planRes.energy_source ?? "mathematical_fallback";
      let predictionModel: string | null = topEval?.prediction_model ?? null;

      if (activeMl) {
        try {
          const mlPred = await predictEnergyConsumption({
            vehicle_type: "Roewe E50",
            distance_km: totalDistanceKm,
            duration_min: totalDurationMin,
          });
          expectedKwh = safeRound(mlPred?.predicted_energy_kwh, 2, expectedKwh);
          conservativeKwh = safeRound(mlPred?.conservative_energy_kwh, 2, expectedKwh);
          energyMarginKwh = safeRound(mlPred?.energy_margin_kwh, 2, 0);
          predictionSource = mlPred?.prediction_source ?? predictionSource;
          predictionModel = mlPred?.model ?? predictionModel;
        } catch {
          // Retain backend energy estimate
        }
      }

      let chargeDurationMin = safeRound(
        topEval?.estimated_charge_duration_min ??
          matchingPlan?.charging?.primary_station?.estimated_charge_duration_min,
        1,
        0
      );
      const effectiveCap = 24.0 * 0.9;
      let energyDeliveredKwh = safeRound(Math.max(2, (0.6 - vSoc.value / 100) * effectiveCap), 2, 6.2);
      const arrivalNoChargePct = safeRound(topEval?.arrival_soc_without_charge_pct, 1, 5.9);

      if (primaryStationMeta && arrivalNoChargePct < 15) {
        try {
          const reqKwh = safeRound(Math.max(2.0, (0.6 - 0.22) * effectiveCap), 2, 8.2);
          const est = await estimateChargingDurationMl({
            required_energy_kwh: reqKwh,
            charger_power_kw: primaryStationMeta.max_power_kw || 30,
            vehicle_max_charging_power_kw: 30,
            charging_efficiency: 0.9,
          });
          if (est?.estimated_charging_time_minutes != null) {
            chargeDurationMin = safeRound(est.estimated_charging_time_minutes, 1, chargeDurationMin);
            energyDeliveredKwh = safeRound(
              est.battery_energy_needed_kwh ?? reqKwh,
              2,
              energyDeliveredKwh
            );
          }
        } catch {
          // Retain existing charge duration
        }
      } else if (arrivalNoChargePct >= 20) {
        chargeDurationMin = 0;
        energyDeliveredKwh = 0;
      }

      const postChargeSocPct =
        primaryStationMeta && energyDeliveredKwh > 0
          ? computeEndSocAfterDelivery(vSoc.value, energyDeliveredKwh, conservativeKwh, effectiveCap)
          : arrivalNoChargePct;

      const directBaseCoords: [number, number][] =
        topEval?.geometry?.coordinates?.length && topEval.geometry.coordinates.length >= 2
          ? topEval.geometry.coordinates
          : matchingPlan?.route?.geometry?.coordinates?.length &&
            matchingPlan.route.geometry.coordinates.length >= 2
          ? matchingPlan.route.geometry.coordinates
          : [
              [SITABULDI_HUB.lon, SITABULDI_HUB.lat],
              [79.0772, 21.1268],
              [79.0668, 21.0975],
              [79.0558, 21.0635],
              [MIHAN_DESTINATION.lon, MIHAN_DESTINATION.lat],
            ];

      const corridorBackups = mergedCatalog
        .filter(
          (c) =>
            c.id !== primaryId &&
            c.connectors.some((conn) => ["CCS2", "Type2"].includes(conn.type))
        )
        .sort((a, b) => {
          const da =
            haversineMeters(SITABULDI_HUB.lat, SITABULDI_HUB.lon, a.location.lat, a.location.lon) +
            haversineMeters(a.location.lat, a.location.lon, MIHAN_DESTINATION.lat, MIHAN_DESTINATION.lon);
          const db =
            haversineMeters(SITABULDI_HUB.lat, SITABULDI_HUB.lon, b.location.lat, b.location.lon) +
            haversineMeters(b.location.lat, b.location.lon, MIHAN_DESTINATION.lat, MIHAN_DESTINATION.lon);
          return da - db;
        })
        .slice(0, 4)
        .map((c) => c.id);

      const baseline: NagpurScenarioMetrics = {
        distanceKm: safeRound(totalDistanceKm, 2, 16.7),
        durationMin: safeRound(totalDurationMin, 1, 31.3),
        extraDetourKm: safeRound(extraDetourKm, 2, 0.8),
        extraDetourMin: safeRound(extraDetourMin, 1, 2.1),
        expectedEnergyKwh: safeRound(expectedKwh, 2, 3.5),
        conservativeEnergyKwh: safeRound(conservativeKwh, 2, expectedKwh),
        energyMarginKwh: safeRound(energyMarginKwh, 2, 0.4),
        predictionSource,
        predictionModel,
        arrivalSocWithoutChargePct: safeRound(arrivalNoChargePct, 1, 5.9),
        chargeDurationMin: safeRound(chargeDurationMin, 1, 16.5),
        energyDeliveredKwh: safeRound(energyDeliveredKwh, 2, 8.2),
        postChargeSocPct: safeRound(postChargeSocPct, 1, 43.5),
        stationId: primaryId,
        stationName: cleanStationDisplayName(primaryStationMeta, primaryId),
        backupIds: corridorBackups.length ? corridorBackups : topEval?.reachable_backup_ids ?? [],
        routeCoords: detourCoords,
        directRouteCoords: directBaseCoords,
        deliveryRisk:
          postChargeSocPct >= 10
            ? primaryStationMeta && energyDeliveredKwh > 0
              ? "Low — Charging Stop Planned"
              : "Low — Sufficient Battery"
            : "Critical — Reserve Breach",
        resilienceScore: topEval?.resilience_score ?? 0,
      };

      setBaselinePlan(baseline);
      setActiveReplayRunId(null);
      if (primaryId) {
        setSelectedOutageStationId(primaryId);
        setFailedStationIds([primaryId]);
      }
      setComparisonTab("original");
      setScenarioLoaded(true);
      setMapFitSeq((s) => s + 1);
      pushSavedReplay({
        runId: `orig-${Date.now()}`,
        label: `Original · via ${baseline.stationName}`,
        view: "original",
        timestampIst: formatIstTimeNow(),
        routeCoords: baseline.routeCoords,
        directRouteCoords: baseline.directRouteCoords,
        stationId: baseline.stationId,
        stationName: baseline.stationName,
        failedStationId: null,
        distanceKm: baseline.distanceKm,
        durationMin: baseline.durationMin,
        expectedEnergyKwh: baseline.expectedEnergyKwh,
        conservativeEnergyKwh: baseline.conservativeEnergyKwh,
        energyDeliveredKwh: baseline.energyDeliveredKwh,
        chargeDurationMin: baseline.chargeDurationMin,
        initialSocPct: vSoc.value,
        arrivalSocWithoutChargePct: baseline.arrivalSocWithoutChargePct,
        postChargeSocPct: baseline.postChargeSocPct,
        predictionSource: baseline.predictionSource,
      });
    } catch (err) {
      setScenarioError(extractApiError(err));
    } finally {
      setScenarioLoading(false);
    }
  };

  useEffect(() => {
    if (labMode === "corridor" && !autoLoadedRef.current) {
      autoLoadedRef.current = true;
      const timer = window.setTimeout(() => {
        void handleLoadNagpurScenario();
      }, 0);
      return () => window.clearTimeout(timer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labMode]);

  const handleSimulateNagpurOutage = async (stationIdOverride?: string) => {
    if (!scenarioLoaded || !baselinePlan) {
      setScenarioError("Click Load Nagpur Scenario first before simulating a charger failure.");
      return;
    }

    const targetOutageId = stationIdOverride ?? selectedOutageStationId;
    if (stationIdOverride) {
      setSelectedOutageStationId(stationIdOverride);
    }

    stopAnimation();
    setSimProgress(0);
    setActiveReplayRunId(null);
    setScenarioOutageLoading(true);
    setScenarioError(null);

    const failedIds = [targetOutageId];
    setFailedStationIds(failedIds);

    try {
      const catalogAll = dedupeStations([nagpurChargers, ocmLiveStations, sharedChargers]);
      const assignmentPayload = [
        {
          order_id: "#1024-NGP",
          vehicle_id: "EV-07",
          route_id: "route-1",
          origin: { lat: SITABULDI_HUB.lat, lon: SITABULDI_HUB.lon, address: SITABULDI_HUB.label },
          destination: {
            lat: MIHAN_DESTINATION.lat,
            lon: MIHAN_DESTINATION.lon,
            address: MIHAN_DESTINATION.label,
          },
          distance_km: baselinePlan.distanceKm,
          duration_min: baselinePlan.durationMin,
          payload_kg: 620,
          deadline_min: 95,
          primary_station_id: targetOutageId,
          backup_station_ids: baselinePlan.backupIds.filter((id) => id !== targetOutageId),
          estimated_energy_kwh: baselinePlan.expectedEnergyKwh,
          resilience_score: baselinePlan.resilienceScore,
          needs_mandatory_charging: true,
          needs_preventive_charging: false,
          estimated_charge_duration_min: baselinePlan.chargeDurationMin,
          predicted_arrival_soc_pct: baselinePlan.arrivalSocWithoutChargePct,
        },
      ];

      const vehicleReq = {
        vehicle_id: "EV-07",
        vehicle_type: "Tata Ace EV",
        ml_vehicle_type: useMlModel ? "Roewe E50" : undefined,
        battery_capacity_kwh: 24.0,
        current_soc_pct: parsedInitialSoc,
        min_reserve_soc_pct: 10,
        target_charge_soc_pct: 60,
        soh_pct: 90,
        max_payload_kg: 750,
        consumption_kwh_per_km: 0.24,
        max_dc_power_kw: 30,
        max_ac_power_kw: 7.4,
        supported_connectors: ["CCS2", "Type2"],
      };

      const [simRes, replanRes] = await Promise.all([
        simulateChargerOutage({
          assignments: assignmentPayload,
          failed_station_ids: failedIds,
          vehicles: [vehicleReq],
          corridor_km: 12,
          station_catalog: catalogAll,
        }),
        replanFleetOutage({
          assignments: assignmentPayload,
          failed_station_ids: failedIds,
          vehicles: [vehicleReq],
          corridor_km: 12,
          station_catalog: catalogAll,
        }),
      ]);

      setNagpurChargers(
        catalogAll.map((c) => ({
          ...c,
          is_offline_simulated: failedIds.includes(c.id),
        }))
      );

      const firstAffected = simRes.affected_assignments?.[0];
      const replanAssignment = replanRes.replanned_assignments?.[0]?.assignment ?? null;

      // Pick best operational compatible backup station (distinct from failed station)
      const candidateBackups = catalogAll
        .filter(
          (c) =>
            !failedIds.includes(c.id) &&
            c.operational_status === "operational" &&
            c.connectors.some((conn) => ["CCS2", "Type2"].includes(conn.type))
        )
        .sort((a, b) => {
          const da =
            haversineMeters(SITABULDI_HUB.lat, SITABULDI_HUB.lon, a.location.lat, a.location.lon) +
            haversineMeters(a.location.lat, a.location.lon, MIHAN_DESTINATION.lat, MIHAN_DESTINATION.lon);
          const db =
            haversineMeters(SITABULDI_HUB.lat, SITABULDI_HUB.lon, b.location.lat, b.location.lon) +
            haversineMeters(b.location.lat, b.location.lon, MIHAN_DESTINATION.lat, MIHAN_DESTINATION.lon);
          return da - db;
        });

      const apiSuggestedId =
        replanAssignment?.primary_station_id ?? firstAffected?.recommended_backup_id ?? null;
      const validApiBackup =
        apiSuggestedId && !failedIds.includes(apiSuggestedId)
          ? catalogAll.find((c) => c.id === apiSuggestedId) ?? null
          : null;
      // Prefer nearby Nagpur corridor hub (CS-09 / CS-11 / CS-19 / CS-12) over distant regional OCM POI
      const bestCorridorBackup = candidateBackups[0] ?? null;
      const backupObj =
        bestCorridorBackup && (!validApiBackup || validApiBackup.id.startsWith("ocm-"))
          ? bestCorridorBackup
          : validApiBackup ?? bestCorridorBackup;
      const backupId = backupObj?.id ?? null;

      let recoveryMetrics: NagpurScenarioMetrics | null = null;
      if (backupObj) {
        let recCoords: [number, number][] =
          replanAssignment?.route_geometry?.coordinates?.length >= 2
            ? replanAssignment.route_geometry.coordinates
            : [];
        let recDistKm = safeRound(replanAssignment?.distance_km, 2, baselinePlan.distanceKm + 1.4);
        let recDurMin = safeRound(replanAssignment?.duration_min, 1, baselinePlan.durationMin + 3.2);
        let recExtraKm = safeRound(replanAssignment?.extra_detour_km, 2, 1.4);
        let recExtraMin = safeRound(replanAssignment?.extra_detour_min, 1, 3.2);

        try {
          const det = await calculateDetour({
            origin: { lat: SITABULDI_HUB.lat, lon: SITABULDI_HUB.lon, address: SITABULDI_HUB.label },
            destination: {
              lat: MIHAN_DESTINATION.lat,
              lon: MIHAN_DESTINATION.lon,
              address: MIHAN_DESTINATION.label,
            },
            charger_station_id: backupObj.id,
            charger_location: { lat: backupObj.location.lat, lon: backupObj.location.lon },
            include_geometry: true,
          });
          if (det?.detour_geometry?.coordinates?.length >= 2) {
            recCoords = det.detour_geometry.coordinates;
            recDistKm = safeRound(det.detour_total_distance_km, 2, recDistKm);
            recDurMin = safeRound(det.detour_total_duration_min, 1, recDurMin);
            recExtraKm = safeRound(det.extra_distance_km, 2, recExtraKm);
            recExtraMin = safeRound(det.extra_duration_min, 1, recExtraMin);
          }
        } catch {
          // Use fallback detour geometry through backup charger
        }

        if (!recCoords || recCoords.length < 2) {
          recCoords = buildFallbackDetourCoords(backupObj);
        }

        let recExpectedKwh = safeRound(
          replanAssignment?.estimated_energy_kwh,
          2,
          baselinePlan.expectedEnergyKwh + 0.35
        );
        let recConservativeKwh = safeRound(
          replanAssignment?.conservative_energy_kwh,
          2,
          recExpectedKwh + 0.45
        );
        let recMarginKwh = safeRound(
          replanAssignment?.energy_margin_kwh,
          2,
          Math.max(0, recConservativeKwh - recExpectedKwh)
        );
        let recPredSource =
          replanAssignment?.prediction_source ?? replanRes.energy_source ?? baselinePlan.predictionSource;
        let recPredModel = replanAssignment?.prediction_model ?? baselinePlan.predictionModel;

        if (useMlModel) {
          try {
            const mlPred = await predictEnergyConsumption({
              vehicle_type: "Roewe E50",
              distance_km: recDistKm,
              duration_min: recDurMin,
            });
            recExpectedKwh = safeRound(mlPred?.predicted_energy_kwh, 2, recExpectedKwh);
            recConservativeKwh = safeRound(mlPred?.conservative_energy_kwh, 2, recExpectedKwh);
            recMarginKwh = safeRound(mlPred?.energy_margin_kwh, 2, recMarginKwh);
            recPredSource = mlPred?.prediction_source ?? recPredSource;
            recPredModel = mlPred?.model ?? recPredModel;
          } catch {
            // Retain replan energy values
          }
        }

        let recChargeMin = safeRound(
          replanAssignment?.estimated_charge_duration_min,
          1,
          Math.max(12, baselinePlan.chargeDurationMin)
        );
        const effectiveCap = 24.0 * 0.9;
        let recDeliveredKwh = safeRound(
          baselinePlan.energyDeliveredKwh > 0 ? baselinePlan.energyDeliveredKwh : 8.2,
          2,
          8.2
        );
        try {
          const reqKwh = safeRound(Math.max(2.0, (0.6 - 0.2) * effectiveCap), 2, 8.64);
          const est = await estimateChargingDurationMl({
            required_energy_kwh: reqKwh,
            charger_power_kw: backupObj.max_power_kw || 30,
            vehicle_max_charging_power_kw: 30,
            charging_efficiency: 0.9,
          });
          if (est?.estimated_charging_time_minutes != null) {
            recChargeMin = safeRound(est.estimated_charging_time_minutes, 1, recChargeMin);
            recDeliveredKwh = safeRound(
              est.battery_energy_needed_kwh ?? reqKwh,
              2,
              recDeliveredKwh
            );
          }
        } catch {
          // Keep existing duration
        }

        const recPostSoc = computeEndSocAfterDelivery(
          parsedInitialSoc,
          recDeliveredKwh,
          recConservativeKwh,
          effectiveCap
        );

        const recArrivalNoCharge = safeRound(
          replanAssignment?.predicted_arrival_soc_pct,
          1,
          baselinePlan.arrivalSocWithoutChargePct
        );

        recoveryMetrics = {
          distanceKm: recDistKm,
          durationMin: recDurMin,
          extraDetourKm: recExtraKm,
          extraDetourMin: recExtraMin,
          expectedEnergyKwh: recExpectedKwh,
          conservativeEnergyKwh: recConservativeKwh,
          energyMarginKwh: recMarginKwh,
          predictionSource: recPredSource,
          predictionModel: recPredModel,
          arrivalSocWithoutChargePct: recArrivalNoCharge,
          chargeDurationMin: recChargeMin,
          energyDeliveredKwh: recDeliveredKwh,
          postChargeSocPct: safeRound(recPostSoc, 1, 42),
          stationId: backupId,
          stationName: cleanStationDisplayName(backupObj, backupId),
          backupIds: candidateBackups
            .filter((c) => c.id !== backupId)
            .slice(0, 3)
            .map((c) => c.id),
          routeCoords: recCoords,
          directRouteCoords: baselinePlan.directRouteCoords,
          deliveryRisk:
            recPostSoc >= 10 ? "Mitigated via Backup Stop" : "Elevated — Monitor Reserve",
          resilienceScore: safeRound(replanAssignment?.resilience_score, 1, 78.4),
        };
      }

      const sessions = replanRes.updated_charging_schedule?.scheduled_sessions || [];
      const schedStations = Array.from(
        new Set(
          sessions
            .map((s: any) =>
              cleanStationDisplayName(
                catalogAll.find((c) => c.id === s.station_id),
                s.station_name || s.station_id
              )
            )
            .filter(Boolean)
        )
      ).join(", ");

      const failedName = cleanStationDisplayName(
        catalogAll.find((c) => c.id === targetOutageId),
        targetOutageId
      );

      const recBackupId = recoveryMetrics?.stationId ?? firstAffected?.recommended_backup_id ?? null;
      const recBackupObj = catalogAll.find((c) => c.id === recBackupId);
      const recBackupName = recoveryMetrics?.stationName ?? cleanStationDisplayName(recBackupObj, recBackupId);

      setScenarioOutage({
        disruptedDistanceKm: baselinePlan.distanceKm,
        disruptedDurationMin: baselinePlan.durationMin,
        disruptedEnergyKwh: baselinePlan.expectedEnergyKwh,
        disruptedConservativeKwh: baselinePlan.conservativeEnergyKwh,
        disruptedArrivalSocPct: baselinePlan.arrivalSocWithoutChargePct,
        disruptedDelayText:
          !recoveryMetrics && simRes.stranded_count > 0
            ? "Route infeasible without charger"
            : "Emergency reserve risk (+delay likely)",
        disruptedChargingText: `${failedName} offline (simulated) — stop blocked`,
        disruptedRisk:
          baselinePlan.arrivalSocWithoutChargePct < 10
            ? `Critical — ${baselinePlan.arrivalSocWithoutChargePct}% SOC (< 10% floor)`
            : "Elevated — Primary Charger Unavailable",
        recoveryMetrics,
        unaffectedCount: recoveryMetrics ? 0 : simRes.unaffected_count,
        reroutedCount: recoveryMetrics ? 1 : simRes.rerouted_count,
        strandedCount: recoveryMetrics ? 0 : simRes.stranded_count,
        recommendedBackupId: recBackupId,
        recommendedBackupName: recBackupName,
        scheduledSessionCount: sessions.length || (recoveryMetrics ? 1 : 0),
        scheduledStationsLabel: schedStations || recBackupName || "No compatible backup",
        summaryExplanation: recoveryMetrics
          ? `Simulated outage at ${failedName}: EV-07 automatically rerouted to backup ${recBackupName} (+${recoveryMetrics.extraDetourKm} km / +${recoveryMetrics.extraDetourMin} min detour, arriving with ${recoveryMetrics.postChargeSocPct}% SOC).`
          : simRes.summary_explanation,
        energySource: replanRes.energy_source,
        warnings: replanRes.warnings || [],
      });

      setComparisonTab("recovery");
      setMapFitSeq((s) => s + 1);
      startAnimation(true);
      const stamp = formatIstTimeNow();
      pushSavedReplay({
        runId: `disp-${targetOutageId}-${Date.now()}`,
        label: `Disrupted · ${failedName} down`,
        view: "disrupted",
        timestampIst: stamp,
        routeCoords: baselinePlan.directRouteCoords,
        directRouteCoords: baselinePlan.directRouteCoords,
        stationId: baselinePlan.stationId,
        stationName: baselinePlan.stationName,
        failedStationId: targetOutageId,
        distanceKm: baselinePlan.distanceKm,
        durationMin: baselinePlan.durationMin,
        expectedEnergyKwh: baselinePlan.expectedEnergyKwh,
        conservativeEnergyKwh: baselinePlan.conservativeEnergyKwh,
        energyDeliveredKwh: 0,
        chargeDurationMin: 0,
        initialSocPct: parsedInitialSoc,
        arrivalSocWithoutChargePct: baselinePlan.arrivalSocWithoutChargePct,
        postChargeSocPct: baselinePlan.arrivalSocWithoutChargePct,
        predictionSource: baselinePlan.predictionSource,
      });
      if (recoveryMetrics) {
        pushSavedReplay({
          runId: `rec-${recoveryMetrics.stationId ?? "bk"}-${Date.now() + 1}`,
          label: `Recovery · via ${recoveryMetrics.stationName}`,
          view: "recovery",
          timestampIst: stamp,
          routeCoords: recoveryMetrics.routeCoords,
          directRouteCoords: baselinePlan.directRouteCoords,
          stationId: recoveryMetrics.stationId,
          stationName: recoveryMetrics.stationName,
          failedStationId: targetOutageId,
          distanceKm: recoveryMetrics.distanceKm,
          durationMin: recoveryMetrics.durationMin,
          expectedEnergyKwh: recoveryMetrics.expectedEnergyKwh,
          conservativeEnergyKwh: recoveryMetrics.conservativeEnergyKwh,
          energyDeliveredKwh: recoveryMetrics.energyDeliveredKwh,
          chargeDurationMin: recoveryMetrics.chargeDurationMin,
          initialSocPct: parsedInitialSoc,
          arrivalSocWithoutChargePct: recoveryMetrics.arrivalSocWithoutChargePct,
          postChargeSocPct: recoveryMetrics.postChargeSocPct,
          predictionSource: recoveryMetrics.predictionSource,
        });
      }
      void runSharedOutageSimulation(failedIds);
    } catch (err) {
      setScenarioError(extractApiError(err));
    } finally {
      setScenarioOutageLoading(false);
    }
  };

  const handleConfirmRecovery = () => {
    if (!baselinePlan || !scenarioOutage?.recoveryMetrics) return;
    const rec = scenarioOutage.recoveryMetrics;
    const failedObj = nagpurChargers.find((c) => c.id === selectedOutageStationId);
    const backupObj = nagpurChargers.find((c) => c.id === rec.stationId);
    const nowTime = new Date().toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    });

    const summary: SharedRecoveryPlanSummary = {
      failedStationId: selectedOutageStationId,
      failedStationName: cleanStationDisplayName(failedObj, selectedOutageStationId),
      backupStationId: rec.stationId,
      backupStationName: rec.stationName,
      backupStationAddress: backupObj?.address,
      originalDistanceKm: baselinePlan.distanceKm,
      recoveryDistanceKm: rec.distanceKm,
      originalDurationMin: Number((baselinePlan.durationMin + baselinePlan.chargeDurationMin).toFixed(1)),
      recoveryDurationMin: Number((rec.durationMin + rec.chargeDurationMin).toFixed(1)),
      extraDetourMin: rec.extraDetourMin,
      originalEnergyKwh: baselinePlan.expectedEnergyKwh,
      recoveryEnergyKwh: rec.expectedEnergyKwh,
      recoveryConservativeKwh: rec.conservativeEnergyKwh,
      energySource: rec.predictionSource,
      chargeDurationMin: rec.chargeDurationMin,
      energyDeliveredKwh: rec.energyDeliveredKwh,
      originalArrivalSocPct: baselinePlan.postChargeSocPct,
      disruptedArrivalSocPct: scenarioOutage.disruptedArrivalSocPct,
      recoveryArrivalSocPct: rec.postChargeSocPct,
      disruptedRisk: scenarioOutage.disruptedRisk,
      recoveryRisk: rec.deliveryRisk,
      recoveryRouteCoords: rec.routeCoords,
      driverInstructions: `Simulated outage at ${cleanStationDisplayName(
        failedObj,
        selectedOutageStationId
      )}. Re-route via ${rec.stationName} (${rec.distanceKm} km total, +${rec.extraDetourMin} min detour, ${rec.chargeDurationMin} min fast charge) to finish at ${rec.postChargeSocPct}% estimated SOC.`,
      confirmedAtIst: nowTime,
    };

    confirmRecoveryPlanLocal(summary);
    setShowReviewConfirmModal(false);
  };

  // Map data — ALWAYS display ALL stations (never drop/filter to 4)
  const mapChargers = useMemo(() => {
    if (scenarioLoaded) {
      return dedupeStations([nagpurChargers, ocmLiveStations, sharedChargers]);
    }
    return dedupeStations([sharedChargers, ocmLiveStations]);
  }, [scenarioLoaded, nagpurChargers, ocmLiveStations, sharedChargers]);

  const effectiveView: ComparisonView = activeReplayRun?.view ?? comparisonTab;

  const activeRouteCoords: [number, number][] = useMemo(() => {
    if (activeReplayRun?.routeCoords?.length) {
      return activeReplayRun.routeCoords;
    }
    if (scenarioLoaded && baselinePlan) {
      if (comparisonTab === "recovery" && scenarioOutage?.recoveryMetrics?.routeCoords?.length) {
        return scenarioOutage.recoveryMetrics.routeCoords;
      }
      if (comparisonTab === "disrupted") return baselinePlan.directRouteCoords;
      return baselinePlan.routeCoords;
    }
    return [
      [SITABULDI_HUB.lon, SITABULDI_HUB.lat],
      [79.0642, 21.1135],
      [MIHAN_DESTINATION.lon, MIHAN_DESTINATION.lat],
    ];
  }, [activeReplayRun, scenarioLoaded, baselinePlan, comparisonTab, scenarioOutage]);

  const disruptedRouteCoords: [number, number][] = useMemo(() => {
    if (activeReplayRun?.directRouteCoords?.length) {
      return activeReplayRun.directRouteCoords;
    }
    if (scenarioLoaded && baselinePlan) return baselinePlan.directRouteCoords;
    return [
      [SITABULDI_HUB.lon, SITABULDI_HUB.lat],
      [79.0748, 21.0842],
      [MIHAN_DESTINATION.lon, MIHAN_DESTINATION.lat],
    ];
  }, [activeReplayRun, scenarioLoaded, baselinePlan]);

  const ghostRouteCoords: [number, number][] | undefined = useMemo(() => {
    if (!scenarioLoaded && !activeReplayRun) return undefined;
    if (effectiveView === "original") return undefined;
    return baselinePlan?.routeCoords?.length ? baselinePlan.routeCoords : undefined;
  }, [scenarioLoaded, activeReplayRun, effectiveView, baselinePlan]);

  const activeMetricsForSim = useMemo(() => {
    if (activeReplayRun) {
      return {
        distanceKm: activeReplayRun.distanceKm,
        durationMin: activeReplayRun.durationMin,
        expectedEnergyKwh: activeReplayRun.expectedEnergyKwh,
        conservativeEnergyKwh: activeReplayRun.conservativeEnergyKwh,
        energyDeliveredKwh: activeReplayRun.energyDeliveredKwh,
        chargeDurationMin: activeReplayRun.chargeDurationMin,
        stationId: activeReplayRun.stationId,
        stationName: activeReplayRun.stationName,
        failedStationId: activeReplayRun.failedStationId,
        initialSocPct: activeReplayRun.initialSocPct,
        arrivalSocWithoutChargePct: activeReplayRun.arrivalSocWithoutChargePct,
        postChargeSocPct: activeReplayRun.postChargeSocPct,
      };
    }
    if (!baselinePlan) return null;
    const m =
      comparisonTab === "recovery" && scenarioOutage?.recoveryMetrics
        ? scenarioOutage.recoveryMetrics
        : baselinePlan;
    return {
      distanceKm: m.distanceKm,
      durationMin: m.durationMin,
      expectedEnergyKwh: m.expectedEnergyKwh,
      conservativeEnergyKwh: m.conservativeEnergyKwh,
      energyDeliveredKwh: comparisonTab === "disrupted" ? 0 : m.energyDeliveredKwh,
      chargeDurationMin: comparisonTab === "disrupted" ? 0 : m.chargeDurationMin,
      stationId: m.stationId,
      stationName: m.stationName,
      failedStationId: scenarioOutage ? selectedOutageStationId : null,
      initialSocPct: parsedInitialSoc,
      arrivalSocWithoutChargePct: m.arrivalSocWithoutChargePct,
      postChargeSocPct: m.postChargeSocPct,
    };
  }, [
    activeReplayRun,
    baselinePlan,
    comparisonTab,
    scenarioOutage,
    selectedOutageStationId,
    parsedInitialSoc,
  ]);

  const canPlayReplay = Boolean((scenarioLoaded && baselinePlan) || activeReplayRun);

  // Smooth Animated Vehicle Marker + Bearing + Speed Modulation + Trail + Telemetry
  const simSnapshot = useMemo<{
    position: SimulatedVehiclePosition;
    distanceTraveledKm: number;
    totalDistanceKm: number;
    elapsedMin: number;
    totalDurationMin: number;
    remainingKwh: number;
    speedKmh: number;
    headingDeg: number;
    isCharging: boolean;
    chargeStopProg: number | null;
  } | null>(() => {
    if (!canPlayReplay || !activeMetricsForSim) return null;
    if (!simPlaying && simProgress === 0) return null;
    const slice = slicePolylineToProgress(activeRouteCoords, simProgress);
    if (!slice) return null;

    const effectiveCap = 24.0 * 0.9;
    const activeStation = mapChargers.find((c) => c.id === activeMetricsForSim.stationId);
    const chargeStopProg =
      effectiveView !== "disrupted" && activeStation && activeMetricsForSim.energyDeliveredKwh > 0
        ? closestProgressOnRoute(activeRouteCoords, activeStation.location.lat, activeStation.location.lon)
        : null;

    let liveSocPct = activeMetricsForSim.initialSocPct;
    let remainingKwh = (activeMetricsForSim.initialSocPct / 100) * effectiveCap;
    let statusLabel = "En route from Sitabuldi Depot (Simulated)";
    let isCharging = false;

    if (effectiveView === "disrupted" || chargeStopProg == null) {
      const energyConsumed = activeMetricsForSim.conservativeEnergyKwh * simProgress;
      remainingKwh = Math.max(
        0,
        (activeMetricsForSim.initialSocPct / 100) * effectiveCap - energyConsumed
      );
      liveSocPct = Number(((remainingKwh / effectiveCap) * 100).toFixed(1));
      statusLabel =
        simProgress >= 1
          ? "Arrived at MIHAN (Simulated — No Charge)"
          : liveSocPct < 10
          ? "Simulated Reserve Breach (< 10% floor)"
          : "En route without charge (Simulated)";
    } else {
      const preChargeEnergy = activeMetricsForSim.conservativeEnergyKwh * chargeStopProg;
      const postChargeEnergy = activeMetricsForSim.conservativeEnergyKwh * (1 - chargeStopProg);
      const startKwh = (activeMetricsForSim.initialSocPct / 100) * effectiveCap;
      if (simProgress < chargeStopProg) {
        const frac = simProgress / Math.max(chargeStopProg, 0.01);
        remainingKwh = Math.max(0, startKwh - preChargeEnergy * frac);
        liveSocPct = Number(((remainingKwh / effectiveCap) * 100).toFixed(1));
        statusLabel = `Approaching ${activeMetricsForSim.stationName} (Simulated)`;
      } else {
        const afterFrac = (simProgress - chargeStopProg) / Math.max(1 - chargeStopProg, 0.01);
        const boostFactor = Math.min(1, afterFrac / 0.15);
        const drainAfterStop = postChargeEnergy * Math.max(0, (afterFrac - 0.15) / 0.85);
        remainingKwh = Math.min(
          effectiveCap,
          Math.max(
            0,
            startKwh - preChargeEnergy + activeMetricsForSim.energyDeliveredKwh * boostFactor - drainAfterStop
          )
        );
        liveSocPct = Number(((remainingKwh / effectiveCap) * 100).toFixed(1));
        isCharging = afterFrac < 0.15 && simProgress < 1;
        statusLabel =
          simProgress >= 1
            ? `Arrived at MIHAN Logistics Park (Simulated)`
            : isCharging
            ? `Fast Charging at ${activeMetricsForSim.stationName} (+${activeMetricsForSim.energyDeliveredKwh} kWh)`
            : `Continuing to MIHAN Logistics Park (Simulated)`;
      }
    }

    // Realistic speed modulation (0 when charging/arrived, gentler near start/end/sharp turns)
    const baseCruiseKmh =
      activeMetricsForSim.durationMin > 0
        ? Math.min(62, Math.max(26, (activeMetricsForSim.distanceKm / activeMetricsForSim.durationMin) * 60))
        : 36;
    let speedKmh = baseCruiseKmh;
    if (isCharging || simProgress >= 1 || simProgress === 0) {
      speedKmh = 0;
    } else {
      const rampStart = simProgress < 0.08 ? 0.55 + (simProgress / 0.08) * 0.45 : 1;
      const rampEnd = simProgress > 0.92 ? 0.55 + ((1 - simProgress) / 0.08) * 0.45 : 1;
      const turnFactor = 1 - slice.turnSharpness * 0.42;
      speedKmh = Math.round(Math.max(12, baseCruiseKmh * Math.min(rampStart, rampEnd) * turnFactor));
    }

    const totalDriveMin = activeMetricsForSim.durationMin;
    const totalChargeMin = activeMetricsForSim.chargeDurationMin || 0;
    const totalDurationMin = Number((totalDriveMin + totalChargeMin).toFixed(1));
    let elapsedMin = totalDriveMin * simProgress;
    if (chargeStopProg != null && simProgress >= chargeStopProg && totalChargeMin > 0) {
      const afterFrac = (simProgress - chargeStopProg) / Math.max(1 - chargeStopProg, 0.01);
      elapsedMin += Math.min(1, afterFrac / 0.15) * totalChargeMin;
    }

    const risk: "Low" | "Moderate" | "Critical" =
      liveSocPct < 10 ? "Critical" : liveSocPct < 22 ? "Moderate" : "Low";

    return {
      position: {
        lat: slice.lat,
        lon: slice.lon,
        vehicleId: "EV-07",
        socPct: liveSocPct,
        statusLabel,
        headingDeg: Math.round(slice.headingDeg),
        speedKmh,
        isCharging,
        risk,
        traveledCoords: slice.traveledCoords,
      },
      distanceTraveledKm: Number((activeMetricsForSim.distanceKm * simProgress).toFixed(2)),
      totalDistanceKm: activeMetricsForSim.distanceKm,
      elapsedMin: Number(elapsedMin.toFixed(1)),
      totalDurationMin,
      remainingKwh: Number(remainingKwh.toFixed(2)),
      speedKmh,
      headingDeg: Math.round(slice.headingDeg),
      isCharging,
      chargeStopProg,
    };
  }, [
    canPlayReplay,
    activeMetricsForSim,
    simPlaying,
    simProgress,
    activeRouteCoords,
    mapChargers,
    effectiveView,
  ]);

  const simulatedPosition = simSnapshot?.position ?? null;

  // Landmark event markers (Charging Stop, Simulated Outage, Reserve Breach)
  const eventMarkers: RouteEventMarker[] = useMemo(() => {
    if (!canPlayReplay || !activeMetricsForSim) return [];
    const markers: RouteEventMarker[] = [];

    if (effectiveView !== "disrupted" && activeMetricsForSim.stationId && activeMetricsForSim.energyDeliveredKwh > 0) {
      const st = mapChargers.find((c) => c.id === activeMetricsForSim.stationId);
      if (st) {
        markers.push({
          id: `evt-chg-${st.id}`,
          lat: st.location.lat,
          lon: st.location.lon,
          kind: "charging",
          label: `Charging Stop · ${cleanStationDisplayName(st, st.id)}`,
          detail: `${activeMetricsForSim.chargeDurationMin} min dwell · +${activeMetricsForSim.energyDeliveredKwh} kWh est.`,
        });
      }
    }

    if (activeMetricsForSim.failedStationId && (scenarioOutage || activeReplayRun?.failedStationId)) {
      const failed = mapChargers.find((c) => c.id === activeMetricsForSim.failedStationId);
      if (failed) {
        markers.push({
          id: `evt-out-${failed.id}`,
          lat: failed.location.lat,
          lon: failed.location.lon,
          kind: "outage",
          label: `Simulated Outage · ${cleanStationDisplayName(failed, failed.id)}`,
          detail: "Primary station marked offline (Simulated only)",
        });
      }
    }

    if (effectiveView === "disrupted" && activeMetricsForSim.arrivalSocWithoutChargePct < 10) {
      const effectiveCap = 24.0 * 0.9;
      const startKwh = (activeMetricsForSim.initialSocPct / 100) * effectiveCap;
      const floorKwh = 0.1 * effectiveCap;
      const energyCons = Math.max(0.1, activeMetricsForSim.conservativeEnergyKwh);
      const breachFrac = Math.min(0.96, Math.max(0.08, (startKwh - floorKwh) / energyCons));
      const breachPt = slicePolylineToProgress(disruptedRouteCoords, breachFrac);
      if (breachPt) {
        markers.push({
          id: "evt-reserve-breach",
          lat: breachPt.lat,
          lon: breachPt.lon,
          kind: "reserve_breach",
          label: "Reserve Floor Breach (< 10% SOC)",
          detail: `Projected drop below 10% floor without charging (arrival ${activeMetricsForSim.arrivalSocWithoutChargePct}% SOC)`,
        });
      }
    }

    return markers;
  }, [
    canPlayReplay,
    activeMetricsForSim,
    effectiveView,
    mapChargers,
    scenarioOutage,
    activeReplayRun,
    disruptedRouteCoords,
  ]);

  const scenarioVehicleList: DemoVehicle[] = useMemo(() => {
    const liveSoc = simulatedPosition?.socPct ?? parsedInitialSoc;
    return [
      {
        vehicle_id: "EV-07",
        model: "Tata Ace EV",
        driver: "Sanket Patil (Sim)",
        driver_initials: "SP",
        soc_pct: liveSoc,
        soh_measured_pct: null,
        soh_scenario_assumption_pct: 90,
        battery_capacity_kwh: 24,
        min_reserve_soc_pct: 10,
        target_charge_soc_pct: 60,
        max_payload_kg: 750,
        consumption_kwh_per_km: 0.24,
        max_dc_power_kw: 30,
        max_ac_power_kw: 7.4,
        supported_connectors: ["CCS2", "Type2"],
        current_assignment: "Sitabuldi → MIHAN",
        order_id: "#1024-NGP",
        destination_label: "MIHAN",
        eta_ist: "14:40",
        energy_used_kwh: baselinePlan?.expectedEnergyKwh ?? 3.5,
        risk: scenarioOutage || liveSoc <= 31 ? "Critical" : "Low",
        status: "In Transit",
        location: { lat: simulatedPosition?.lat ?? 21.132, lon: simulatedPosition?.lon ?? 79.076 },
        depot_name: SITABULDI_HUB.label,
      },
    ];
  }, [scenarioOutage, simulatedPosition, baselinePlan, parsedInitialSoc]);

  const fitBoundsPoints = useMemo(() => {
    if (!scenarioLoaded && !activeReplayRun) return undefined;
    const pts: [number, number][] = [
      [SITABULDI_HUB.lat, SITABULDI_HUB.lon],
      [MIHAN_DESTINATION.lat, MIHAN_DESTINATION.lon],
    ];
    activeRouteCoords.forEach(([lon, lat]) => pts.push([lat, lon]));
    return pts;
  }, [scenarioLoaded, activeReplayRun, activeRouteCoords]);

  const selectableCorridorStations = useMemo(() => {
    return mapChargers.filter((c) =>
      c.connectors.some((conn) => ["CCS2", "Type2"].includes(conn.type))
    );
  }, [mapChargers]);

  const canConfirmRecovery = Boolean(scenarioOutage?.recoveryMetrics);

  // Concise Before vs After Comparison rows driven ONLY by active Nagpur scenario
  const comparisonRows = useMemo(() => {
    if (!scenarioLoaded || !baselinePlan) {
      return [
        ["Travel distance", "Load Nagpur scenario", "—", "—"],
        ["Travel time", "Includes charge stop", "—", "—"],
        ["Predicted energy", "ML or Physics check", "—", "—"],
        ["Arrival battery SOC", `Start ${parsedInitialSoc}% · 10% floor`, "—", "—"],
        ["Delivery risk", "Evaluated on load", "—", "—"],
      ];
    }

    const rec = scenarioOutage?.recoveryMetrics;
    const outageRan = Boolean(scenarioOutage);
    const srcLabel = baselinePlan.predictionSource === "trained_ml_model" ? "ML Proxy" : "Physics";

    return [
      [
        "Travel distance",
        `${baselinePlan.distanceKm} km`,
        outageRan ? `${scenarioOutage!.disruptedDistanceKm} km` : "—",
        outageRan ? (rec ? `${rec.distanceKm} km` : "No feasible route") : "—",
      ],
      [
        "Travel time",
        `${baselinePlan.durationMin} min (+${baselinePlan.chargeDurationMin} min charge)`,
        outageRan ? scenarioOutage!.disruptedDelayText : "—",
        outageRan
          ? rec
            ? `${rec.durationMin} min (+${rec.chargeDurationMin} min charge)`
            : "Blocked"
          : "—",
      ],
      [
        `Predicted energy (${srcLabel})`,
        `${baselinePlan.expectedEnergyKwh} kWh (cons. ${baselinePlan.conservativeEnergyKwh})`,
        outageRan
          ? `${scenarioOutage!.disruptedEnergyKwh} kWh (cons. ${scenarioOutage!.disruptedConservativeKwh})`
          : "—",
        outageRan
          ? rec
            ? `${rec.expectedEnergyKwh} kWh (cons. ${rec.conservativeEnergyKwh})`
            : "Unresolved"
          : "—",
      ],
      [
        "Arrival battery SOC",
        `${baselinePlan.arrivalSocWithoutChargePct}% direct → ${baselinePlan.postChargeSocPct}% post-charge`,
        outageRan ? `${scenarioOutage!.disruptedArrivalSocPct}% (< 10% floor)` : "—",
        outageRan
          ? rec
            ? `${rec.arrivalSocWithoutChargePct}% direct → ${rec.postChargeSocPct}% post-charge`
            : "0% Stranded"
          : "—",
      ],
      [
        "Delivery risk",
        baselinePlan.deliveryRisk,
        outageRan ? scenarioOutage!.disruptedRisk : "—",
        outageRan ? (rec ? rec.deliveryRisk : "Critical — No Recovery Available") : "—",
      ],
    ];
  }, [scenarioLoaded, baselinePlan, scenarioOutage, parsedInitialSoc]);

  return (
    <div className="min-w-0 space-y-4 overflow-x-hidden">
      {/* Header + Segmented Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold leading-[36px] text-[var(--text-primary)]">
            Resilience Lab
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Controlled Continuity recovery comparison (wait &amp; charge vs hub transfer) and
            backend corridor outage simulation
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1">
            <button
              type="button"
              onClick={() => switchLabMode("continuity")}
              className={`min-h-[36px] rounded-[6px] px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                labMode === "continuity"
                  ? "bg-[var(--brand-action)] text-white"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              }`}
            >
              EVora Continuity (CS-12)
            </button>
            <button
              type="button"
              onClick={() => switchLabMode("corridor")}
              className={`min-h-[36px] rounded-[6px] px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                labMode === "corridor"
                  ? "bg-[var(--brand-action)] text-white"
                  : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
              }`}
            >
              Backend Corridor Lab
            </button>
          </div>
        </div>
      </div>

      {labMode === "continuity" ? (
        <ContinuityPanel
          continuityState={continuityState}
          evaluation={continuityEvaluation}
          cs12IncidentReported={cs12Reported}
          vehicles={sharedVehicles}
          chargers={sharedChargers}
          onUpdateParam={updateContinuityParam}
          onApprovePlan={approveContinuityPlan}
          onGoToDriver={() => setRoleMode("driver")}
          onResetScenario={() => {
            handleResetPlayback();
            setScenarioOutage(null);
            resetAllScenarios();
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={scenarioLoading}
              onClick={() => void handleLoadNagpurScenario()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-3.5 text-[12px] font-semibold text-[var(--brand-action)] hover:bg-[#d8efed] disabled:opacity-60"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {scenarioLoading ? "Loading Scenario…" : "Load Nagpur Demo Scenario"}
            </button>

            <button
              type="button"
              disabled={scenarioOutageLoading || !scenarioLoaded}
              onClick={() => void handleSimulateNagpurOutage()}
              className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              {scenarioOutageLoading ? "Simulating…" : "Simulate Outage"}
            </button>

            {(scenarioLoaded || recoveryPlanApplied) && (
              <button
                type="button"
                onClick={() => {
                  handleResetPlayback();
                  setScenarioOutage(null);
                  setNagpurChargers((prev) =>
                    prev.map((c) => ({ ...c, is_offline_simulated: false }))
                  );
                  resetAllScenarios();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-[var(--border-strong)] bg-white px-3 text-[12px] font-semibold text-[var(--text-secondary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset All
              </button>
            )}
          </div>

      {/* Clear 4-Step Workflow Indicator */}
      <div className="grid gap-2 md:grid-cols-4">
        {[
          { num: "1", title: "Load Nagpur Scenario", sub: "Sitabuldi → MIHAN · Tata Ace EV" },
          { num: "2", title: "Simulate Charger Failure", sub: "Select primary station & test outage" },
          { num: "3", title: "Compare Recovery", sub: "Review distance, time, energy & risk" },
          { num: "4", title: "Confirm Recovery", sub: "Sync update to Driver Console" },
        ].map((item, idx) => {
          const active = stage === idx + 1;
          const completed = stage > idx + 1;
          return (
            <div
              key={item.num}
              className={`flex items-start gap-2.5 rounded-[8px] border p-2.5 ${
                active
                  ? "border-[var(--brand-action)] bg-[var(--brand-selected)]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-card)]"
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                  active || completed
                    ? "bg-[var(--brand-action)] text-white"
                    : "bg-[var(--surface-elevated)] text-[var(--text-secondary)]"
                }`}
              >
                {item.num}
              </span>
              <div>
                <div className="text-[12px] font-semibold text-[var(--text-primary)]">{item.title}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">{item.sub}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Simulation Integrity Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-2">
          <ProvenanceBadge source="Simulated" compact />
          <span className="text-[var(--text-secondary)]">
            Simulated outage only — never represents an actual live charger failure. Live charger availability is unverified.
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <ProvenanceBadge
            source={
              baselinePlan?.predictionSource === "trained_ml_model"
                ? "Predicted — ML"
                : "Predicted — Physics"
            }
            compact
          />
          <ProvenanceBadge source="Estimated Route" compact />
          <ProvenanceBadge source="Listed" compact />
        </div>
      </div>

      {scenarioError && (
        <div className="flex items-center gap-2 rounded-[8px] border border-red-200 bg-[var(--status-critical-surface)] px-4 py-2.5 text-[12px] text-[var(--status-critical-text)]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{scenarioError}</span>
        </div>
      )}

      {/* Confirmed Banner with quick Driver Role Switch */}
      {recoveryPlanApplied && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-teal-200 bg-[var(--brand-selected)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <CheckCircle2 className="h-4 w-4 text-[var(--brand-action)]" />
            <span className="font-semibold text-[var(--text-primary)]">
              Recovery Plan Confirmed Locally:
            </span>
            <span className="text-[var(--text-secondary)]">
              Updated route via {scenarioOutage?.recommendedBackupName ?? "backup station"} shared with Driver Console and Analytics.
            </span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setRoleMode("driver")}
              className="h-8 rounded-[6px] border border-[var(--brand-action)] bg-white px-2.5 text-[12px] font-semibold text-[var(--brand-action)]"
            >
              Open Driver View
            </button>
            <button
              type="button"
              onClick={() => navigate("/dispatch")}
              className="h-8 rounded-[6px] bg-[var(--brand-action)] px-2.5 text-[12px] font-semibold text-white"
            >
              Open Dispatch
            </button>
          </div>
        </div>
      )}

      {/* Main Split: Interactive Map (8 cols) + Scenario Config (4 cols) */}
      <div className="grid min-w-0 gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-2.5 overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3.5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Three Required Map States: Original Plan | After Outage | Recovery Plan */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "original", label: "Original Plan" },
                  { id: "disrupted", label: "After Outage" },
                  { id: "recovery", label: "Recovery Plan" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={t.id !== "original" && !scenarioOutage}
                  onClick={() => {
                    stopAnimation();
                    setActiveReplayRunId(null);
                    setSimProgress(0);
                    setComparisonTab(t.id);
                  }}
                  className={`h-8 rounded-[6px] border px-3 text-[12px] font-medium disabled:opacity-50 ${
                    effectiveView === t.id && !activeReplayRun
                      ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                      : "border-[var(--border-strong)] bg-white text-[var(--text-secondary)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
              {activeReplayRun && (
                <span className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-purple-300 bg-purple-50 px-2.5 text-[11px] font-semibold text-purple-800">
                  <History className="h-3.5 w-3.5" />
                  Replaying: {activeReplayRun.label}
                  <button
                    type="button"
                    onClick={() => {
                      stopAnimation();
                      setActiveReplayRunId(null);
                      setSimProgress(0);
                    }}
                    className="ml-0.5 rounded px-1 hover:bg-purple-100"
                    title="Exit saved replay"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              )}
            </div>

            {/* Playback Action Buttons */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!canPlayReplay}
                onClick={() => (simPlaying ? stopAnimation() : startAnimation(false))}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-50"
              >
                {simPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {simPlaying ? "Pause" : simProgress > 0 && simProgress < 1 ? "Resume" : "Play"}
              </button>
              <button
                type="button"
                disabled={!canPlayReplay}
                onClick={() => startAnimation(true)}
                className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-2.5 text-[12px] font-semibold text-[var(--brand-action)] hover:bg-[#d8efed] disabled:opacity-50"
                title="Replay path from start"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Replay
              </button>
              <button
                type="button"
                disabled={!canPlayReplay}
                onClick={handleResetPlayback}
                className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-white px-2 text-[12px] font-medium text-[var(--text-secondary)] disabled:opacity-50"
                title="Reset to 0%"
              >
                0%
              </button>
            </div>
          </div>

          {/* Interactive Timeline Scrubber, Speed Pills & Follow Vehicle */}
          <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 py-2 text-[11px]">
            <div className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-auto">
              <button
                type="button"
                disabled={!canPlayReplay}
                onClick={() => handleStepPlayback(-0.05)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-white text-[var(--text-secondary)] hover:bg-slate-50 disabled:opacity-40 sm:h-7 sm:w-7"
                title="Step back 5%"
                aria-label="Step back 5 percent"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.002}
                value={simProgress}
                disabled={!canPlayReplay}
                onChange={(e) => {
                  stopAnimation();
                  setSimProgress(Number(e.target.value));
                }}
                aria-label="Replay timeline scrubber"
                className="h-2 min-w-0 flex-1 cursor-pointer accent-[#08776d] disabled:opacity-40"
              />
              <button
                type="button"
                disabled={!canPlayReplay}
                onClick={() => handleStepPlayback(0.05)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-white text-[var(--text-secondary)] hover:bg-slate-50 disabled:opacity-40 sm:h-7 sm:w-7"
                title="Step forward 5%"
                aria-label="Step forward 5 percent"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <span className="w-9 shrink-0 text-right font-semibold tabular-nums text-[var(--text-primary)]">
                {Math.round(simProgress * 100)}%
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex items-center overflow-hidden rounded border border-[var(--border-subtle)] bg-white">
                {([1, 2, 4, 8] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setSimSpeed(spd)}
                    className={`h-8 px-2.5 text-[11px] font-semibold transition-colors sm:h-7 sm:px-2 ${
                      simSpeed === spd
                        ? "bg-[var(--brand-action)] text-white"
                        : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setLoopReplay((l) => !l)}
                className={`inline-flex h-8 items-center gap-1 rounded border px-2.5 font-semibold transition-colors sm:h-7 sm:px-2 ${
                  loopReplay
                    ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                    : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)] hover:bg-slate-50"
                }`}
                title="Loop replay continuously"
              >
                <Repeat className="h-3.5 w-3.5" />
                Loop
              </button>

              <button
                type="button"
                onClick={() => setFollowVehicle((v) => !v)}
                className={`inline-flex h-8 items-center gap-1 rounded border px-2.5 font-semibold transition-colors sm:h-7 sm:px-2 ${
                  followVehicle
                    ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                    : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)] hover:bg-slate-50"
                }`}
                title="Auto-pan map to follow the moving vehicle (pauses on manual drag)"
              >
                <Crosshair className="h-3.5 w-3.5" />
                Follow
              </button>
            </div>
          </div>

          {/* Live Telemetry Readout Strip */}
          {canPlayReplay && activeMetricsForSim && (
            <div className="grid grid-cols-2 gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2 text-[11px] sm:grid-cols-6">
              <div className="rounded bg-white px-2 py-1 border border-[var(--border-subtle)]">
                <div className="text-[10px] text-[var(--text-secondary)]">SOC</div>
                <div
                  className={`font-bold tabular-nums ${
                    (simulatedPosition?.socPct ?? activeMetricsForSim.initialSocPct) < 10
                      ? "text-[#b42318]"
                      : simSnapshot?.isCharging
                      ? "text-[#7c3aed]"
                      : "text-[var(--brand-action)]"
                  }`}
                >
                  {simulatedPosition?.socPct ?? activeMetricsForSim.initialSocPct}%
                  {simSnapshot?.isCharging ? " ⚡" : ""}
                </div>
              </div>
              <div className="rounded bg-white px-2 py-1 border border-[var(--border-subtle)]">
                <div className="text-[10px] text-[var(--text-secondary)]">Speed</div>
                <div className="font-bold tabular-nums text-[var(--text-primary)]">
                  {simSnapshot?.speedKmh ?? 0} km/h
                </div>
              </div>
              <div className="rounded bg-white px-2 py-1 border border-[var(--border-subtle)]">
                <div className="text-[10px] text-[var(--text-secondary)]">Distance</div>
                <div className="font-bold tabular-nums text-[var(--text-primary)]">
                  {simSnapshot?.distanceTraveledKm ?? 0} / {activeMetricsForSim.distanceKm} km
                </div>
              </div>
              <div className="rounded bg-white px-2 py-1 border border-[var(--border-subtle)]">
                <div className="text-[10px] text-[var(--text-secondary)]">Elapsed</div>
                <div className="font-bold tabular-nums text-[var(--text-primary)]">
                  {simSnapshot?.elapsedMin ?? 0} /{" "}
                  {Number((activeMetricsForSim.durationMin + activeMetricsForSim.chargeDurationMin).toFixed(1))} min
                </div>
              </div>
              <div className="rounded bg-white px-2 py-1 border border-[var(--border-subtle)]">
                <div className="text-[10px] text-[var(--text-secondary)]">Energy Left</div>
                <div className="font-bold tabular-nums text-[var(--text-primary)]">
                  {simSnapshot?.remainingKwh ?? Number(((activeMetricsForSim.initialSocPct / 100) * 21.6).toFixed(2))} kWh
                </div>
              </div>
              <div className="rounded bg-white px-2 py-1 border border-[var(--border-subtle)]">
                <div className="text-[10px] text-[var(--text-secondary)]">Heading</div>
                <div className="font-bold tabular-nums text-[var(--text-primary)]">
                  {simSnapshot?.headingDeg ?? 0}° · Sim
                </div>
              </div>
              <div className="col-span-2 flex items-center gap-1.5 px-1 pt-0.5 text-[11px] text-[var(--text-secondary)] sm:col-span-6">
                <BatteryCharging className="h-3.5 w-3.5 shrink-0 text-[var(--brand-action)]" />
                <span className="truncate font-medium">
                  {simulatedPosition?.statusLabel ??
                    `Ready at Sitabuldi Hub (${activeMetricsForSim.initialSocPct}% initial SOC) — press Play or drag the scrubber`}
                </span>
              </div>
            </div>
          )}

          {scenarioOutage && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-teal-200 bg-[#f4fbf9] px-3 py-1.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    stopAnimation();
                    setActiveReplayRunId(null);
                    setComparisonTab("recovery");
                    setMapFitSeq((s) => s + 1);
                    startAnimation(true);
                  }}
                  className={`inline-flex items-center gap-1.5 font-semibold ${
                    effectiveView === "recovery" ? "text-[#08776d] underline" : "text-slate-700"
                  }`}
                >
                  <span className="inline-block h-1.5 w-5 rounded bg-[#08776d]" />
                  Recovery Route (via {scenarioOutage.recommendedBackupName ?? "Backup"})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopAnimation();
                    setActiveReplayRunId(null);
                    setComparisonTab("disrupted");
                    setMapFitSeq((s) => s + 1);
                    startAnimation(true);
                  }}
                  className={`inline-flex items-center gap-1.5 font-semibold ${
                    effectiveView === "disrupted" ? "text-[#b42318] underline" : "text-slate-700"
                  }`}
                >
                  <span className="inline-block h-0 w-5 border-t-2 border-dashed border-[#b42318]" />
                  After Outage Path (&lt;10% SOC risk)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopAnimation();
                    setActiveReplayRunId(null);
                    setComparisonTab("original");
                    setMapFitSeq((s) => s + 1);
                    startAnimation(true);
                  }}
                  className={`inline-flex items-center gap-1.5 font-semibold ${
                    effectiveView === "original" ? "text-[#0284c7] underline" : "text-slate-600"
                  }`}
                >
                  <span className="inline-block h-0 w-5 border-t-2 border-dotted border-slate-500" />
                  Original Route
                </button>
              </div>
              <span className="text-[10px] font-medium text-[var(--text-secondary)]">
                Click any path above to replay it
              </span>
            </div>
          )}

          <NagpurMap
            vehicles={
              scenarioLoaded || activeReplayRun
                ? simPlaying || simProgress > 0
                  ? []
                  : scenarioVehicleList
                : []
            }
            chargers={mapChargers}
            selectedVehicleId="EV-07"
            primaryStationId={activeMetricsForSim?.stationId ?? null}
            highlightVehicleId={scenarioOutage ? "EV-07" : null}
            recommendedBackupStationIds={
              scenarioOutage?.recommendedBackupId
                ? [scenarioOutage.recommendedBackupId]
                : baselinePlan?.backupIds ?? []
            }
            stationLabelMode={scenarioLoaded ? "name" : "id"}
            defaultShowAllStations={true}
            depotLocation={
              scenarioLoaded || activeReplayRun
                ? { lat: SITABULDI_HUB.lat, lon: SITABULDI_HUB.lon, label: SITABULDI_HUB.shortLabel }
                : null
            }
            destinationLocation={
              scenarioLoaded || activeReplayRun
                ? {
                    lat: MIHAN_DESTINATION.lat,
                    lon: MIHAN_DESTINATION.lon,
                    label: MIHAN_DESTINATION.shortLabel,
                  }
                : null
            }
            simulatedVehiclePosition={simulatedPosition}
            eventMarkers={eventMarkers}
            followVehicle={followVehicle}
            onUserMapInteract={() => setFollowVehicle(false)}
            fitBoundsPoints={fitBoundsPoints}
            fitBoundsKey={`nagpur-demo-${mapFitSeq}`}
            onSelectStation={(id) => setInspectedStationId(id)}
            onSimulateOutageStation={(id) => {
              setSelectedOutageStationId(id);
              setFailedStationIds([id]);
              if (scenarioLoaded) {
                void handleSimulateNagpurOutage(id);
              }
            }}
            primaryRouteGeoJson={effectiveView === "disrupted" ? undefined : activeRouteCoords}
            disruptedRouteGeoJson={
              effectiveView === "disrupted" || (effectiveView === "recovery" && scenarioOutage)
                ? disruptedRouteCoords
                : undefined
            }
            ghostRouteGeoJson={ghostRouteCoords}
            showAllVehicleRoutes={false}
            heightClassName="h-[440px]"
          />

          {/* Saved Path History & Replay Selector */}
          <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
                <History className="h-3.5 w-3.5 text-[var(--brand-action)]" />
                <span>Saved Path History ({savedReplays.length})</span>
                <span className="font-normal text-[var(--text-secondary)]">
                  · stored locally for replay
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {scenarioLoaded && activeMetricsForSim && (
                  <button
                    type="button"
                    onClick={() =>
                      pushSavedReplay({
                        runId: `snap-${Date.now()}`,
                        label: `${
                          effectiveView === "recovery"
                            ? "Recovery"
                            : effectiveView === "disrupted"
                            ? "Disrupted"
                            : "Original"
                        } · ${activeMetricsForSim.stationName}`,
                        view: effectiveView,
                        timestampIst: formatIstTimeNow(),
                        routeCoords: activeRouteCoords,
                        directRouteCoords: disruptedRouteCoords,
                        stationId: activeMetricsForSim.stationId,
                        stationName: activeMetricsForSim.stationName,
                        failedStationId: activeMetricsForSim.failedStationId,
                        distanceKm: activeMetricsForSim.distanceKm,
                        durationMin: activeMetricsForSim.durationMin,
                        expectedEnergyKwh: activeMetricsForSim.expectedEnergyKwh,
                        conservativeEnergyKwh: activeMetricsForSim.conservativeEnergyKwh,
                        energyDeliveredKwh: activeMetricsForSim.energyDeliveredKwh,
                        chargeDurationMin: activeMetricsForSim.chargeDurationMin,
                        initialSocPct: activeMetricsForSim.initialSocPct,
                        arrivalSocWithoutChargePct: activeMetricsForSim.arrivalSocWithoutChargePct,
                        postChargeSocPct: activeMetricsForSim.postChargeSocPct,
                        predictionSource: baselinePlan?.predictionSource ?? "mathematical_fallback",
                      })
                    }
                    className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-white px-2 text-[10px] font-semibold text-[var(--brand-action)] hover:bg-[var(--brand-selected)]"
                  >
                    <Bookmark className="h-3 w-3" /> Save Current Path
                  </button>
                )}
                {savedReplays.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSavedReplays}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-subtle)] bg-white px-2 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[#b42318]"
                    title="Clear saved path history"
                  >
                    <Trash2 className="h-3 w-3" /> Clear
                  </button>
                )}
              </div>
            </div>
            {savedReplays.length > 0 ? (
              <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                {savedReplays.map((run) => {
                  const isActive = activeReplayRunId === run.runId;
                  const chipColor =
                    run.view === "disrupted"
                      ? "border-red-200 bg-red-50 text-[#b42318]"
                      : run.view === "recovery"
                      ? "border-teal-300 bg-teal-50 text-[#087568]"
                      : "border-sky-200 bg-sky-50 text-[#0284c7]";
                  return (
                    <button
                      key={run.runId}
                      type="button"
                      onClick={() => handleReplaySavedRun(run)}
                      className={`shrink-0 rounded-[6px] border px-2.5 py-1.5 text-left text-[11px] transition-shadow ${chipColor} ${
                        isActive ? "ring-2 ring-[#7c3aed] ring-offset-1" : "hover:shadow-sm"
                      }`}
                    >
                      <div className="flex items-center gap-1 font-semibold">
                        <Play className="h-2.5 w-2.5" />
                        <span>{run.label}</span>
                      </div>
                      <div className="text-[10px] opacity-80 tabular-nums">
                        {run.distanceKm} km · {run.timestampIst} IST
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                Load a scenario or run an outage simulation to automatically save paths here for instant replay.
              </div>
            )}
          </div>

          <p className="text-[11px] text-[var(--text-secondary)]">
            {activeReplayRun
              ? `Saved replay (${activeReplayRun.timestampIst} IST): ${activeReplayRun.label} — ${activeReplayRun.distanceKm} km, historical/simulated path playback only.`
              : !scenarioLoaded
              ? "Click \"Load Nagpur Demo Scenario\" to retrieve real Nagpur Open Charge Map listings, compatible stations, and predicted battery trajectory."
              : effectiveView === "disrupted"
              ? `Red dashed route: Direct trip without ${baselinePlan?.stationName ?? "primary station"} drops below the 10% safety floor.`
              : effectiveView === "recovery" && scenarioOutage?.recoveryMetrics
              ? `Teal route: Divert to backup ${scenarioOutage.recommendedBackupName} (${scenarioOutage.recoveryMetrics.distanceKm} km, estimated road routing).`
              : `Teal route: Planned corridor via ${baselinePlan?.stationName} (${baselinePlan?.distanceKm} km, ${
                  routeSourceLabel === "openrouteservice" ? "live routing" : "estimated road geometry"
                }).`}
          </p>
        </div>

        {/* Right Scenario Configurator */}
        <div className="min-w-0 flex flex-col justify-between space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
                Scenario Assumptions
              </h2>
              <ProvenanceBadge source="Scenario Assumption" compact />
            </div>

            <div className="space-y-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px]">
              <div className="flex items-center justify-between font-semibold">
                <span>Tata Ace EV · Sitabuldi → MIHAN</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--text-secondary)]">Initial Battery SOC (%):</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={initialSocStr}
                  onChange={(e) => {
                    const next = sanitizeDecimalText(e.target.value);
                    setInitialSocStr(next);
                    const trimmed = next.trim();
                    if (!trimmed || trimmed === "-" || trimmed === "." || trimmed === "-.") {
                      setSocInputError(null);
                    } else {
                      const v = validateNumericField(next, {
                        label: "Initial Battery SOC (%)",
                        min: 5,
                        max: 100,
                      });
                      setSocInputError(v.valid ? null : v.error);
                    }
                  }}
                  className="h-7 w-16 rounded border border-[var(--border-subtle)] bg-white px-2 text-right font-semibold tabular-nums"
                  aria-label="Initial Battery SOC"
                />
              </div>
              {socInputError && (
                <div className="text-[11px] text-[var(--status-critical-text)]">{socInputError}</div>
              )}
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                <MapPin className="h-3.5 w-3.5 text-[var(--brand-action)]" />
                <span>24 kWh nominal · 90% assumed SOH (Not measured) · 10% floor</span>
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Energy prediction method
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setUseMlModel(true);
                    if (scenarioLoaded) void handleLoadNagpurScenario(true);
                  }}
                  className={`rounded-[6px] border px-2 py-1.5 text-[11px] font-semibold ${
                    useMlModel
                      ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                      : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)]"
                  }`}
                >
                  ML Model Proxy
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUseMlModel(false);
                    if (scenarioLoaded) void handleLoadNagpurScenario(false);
                  }}
                  className={`rounded-[6px] border px-2 py-1.5 text-[11px] font-semibold ${
                    !useMlModel
                      ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                      : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)]"
                  }`}
                >
                  Physics Fallback
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
                <span>Select station to simulate offline</span>
                <span className="rounded bg-[var(--surface-secondary)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-action)]">
                  {selectableCorridorStations.length} compatible
                </span>
              </div>
              <div className="max-h-[210px] space-y-1.5 overflow-y-auto pr-1">
                {selectableCorridorStations.map((st) => {
                  const selected = selectedOutageStationId === st.id;
                  const isPrimary = baselinePlan?.stationId === st.id;
                  const isBackup =
                    scenarioOutage?.recommendedBackupId === st.id ||
                    baselinePlan?.backupIds?.includes(st.id);
                  return (
                    <label
                      key={st.id}
                      className={`flex cursor-pointer items-center justify-between rounded-[6px] border px-2.5 py-2 text-[12px] ${
                        st.is_offline_simulated
                          ? "border-red-300 bg-[var(--status-critical-surface)]"
                          : selected
                          ? "border-[var(--brand-action)] bg-[var(--brand-selected)]"
                          : "border-[var(--border-subtle)] bg-[var(--surface-secondary)]"
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate font-semibold text-[var(--text-primary)]">
                          {cleanStationDisplayName(st, st.id)}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {st.max_power_kw} kW ·{" "}
                          {st.is_offline_simulated
                            ? "SIMULATED OFFLINE"
                            : isPrimary
                            ? "Primary Station"
                            : isBackup
                            ? "Backup Station"
                            : "Corridor Station"}
                        </div>
                      </div>
                      <input
                        type="radio"
                        name="nagpur-outage-station"
                        checked={selected}
                        onChange={() => {
                          setSelectedOutageStationId(st.id);
                          setFailedStationIds([st.id]);
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            {scenarioLoaded && (
              <div className="space-y-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5 text-[11px]">
                <div className="flex items-center justify-between font-semibold">
                  <span>Nagpur Open Charge Map Listings ({ocmLiveStations.length})</span>
                  <ProvenanceBadge source="Listed" compact />
                </div>
                <div className="max-h-[115px] space-y-1 overflow-y-auto pr-1">
                  {ocmLiveStations.map((st) => {
                    const conns = st.connectors.map((c) => c.type).join(", ");
                    const valid = st.connectors.some((c) => ["CCS2", "Type2"].includes(c.type));
                    return (
                      <div key={st.id} className="flex justify-between gap-2 text-[var(--text-secondary)]">
                        <span className="truncate">{st.name}</span>
                        <span className="shrink-0 font-medium">
                          {conns} {valid ? "· Compatible" : "· Incompatible"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            <button
              type="button"
              disabled={scenarioOutageLoading || !scenarioLoaded}
              onClick={() => void handleSimulateNagpurOutage()}
              className="h-9 w-full rounded-[6px] bg-[var(--brand-action)] text-[13px] font-medium text-white hover:bg-[var(--brand-hover)] disabled:opacity-50"
            >
              {scenarioOutageLoading ? "Simulating Failure…" : "Simulate Outage"}
            </button>
            <button
              type="button"
              onClick={() => setShowScoringModal(true)}
              className="h-8 w-full rounded-[6px] border border-[var(--border-subtle)] bg-white text-[12px] font-medium text-[var(--text-secondary)]"
            >
              Resilience scoring method
            </button>
          </div>
        </div>
      </div>

      {/* Recovery Comparison & Confirmation */}
      <div className="grid min-w-0 gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-3 overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[17px] font-semibold">Recovery Impact</h3>
              <p className="text-[12px] text-[var(--text-secondary)]">
                {scenarioOutage
                  ? scenarioOutage.summaryExplanation
                  : baselinePlan
                  ? "Select a primary station and click Simulate Outage to compute before-and-after impact."
                  : "All comparison figures are computed directly from the active Nagpur scenario."}
              </p>
            </div>
            {baselinePlan && (
              <ProvenanceBadge
                source={
                  baselinePlan.predictionSource === "trained_ml_model"
                    ? "Predicted — ML"
                    : "Predicted — Physics"
                }
                compact
              />
            )}
          </div>

          <div className="overflow-x-auto rounded-[6px] border border-[var(--border-subtle)]">
            <table className="w-full min-w-[540px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="bg-[var(--surface-secondary)] text-[11px] font-semibold text-[var(--text-secondary)]">
                  <th className="px-3 py-2">Metric</th>
                  <th className="px-3 py-2">Original</th>
                  <th className="px-3 py-2 text-[var(--status-critical-text)]">Disrupted</th>
                  <th className="px-3 py-2 text-[var(--brand-action)]">Recovery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] tabular-nums">
                {comparisonRows.map(([m, orig, disp, rec]) => (
                  <tr key={m}>
                    <td className="px-3 py-2 font-semibold">{m}</td>
                    <td className="px-3 py-2">{orig}</td>
                    <td className="px-3 py-2 text-[var(--status-critical-text)]">{disp}</td>
                    <td className="px-3 py-2 font-semibold text-[var(--brand-action)]">{rec}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recovery Summary & Confirm Button (Disabled until valid recovery exists) */}
        <div className="min-w-0 flex flex-col justify-between space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[17px] font-semibold">Recovery Decision</h3>
              <ProvenanceBadge source="Simulated" compact />
            </div>

            {scenarioOutage ? (
              scenarioOutage.recoveryMetrics ? (
                <div className="space-y-2 text-[12px]">
                  <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
                    <div className="font-semibold text-[var(--text-primary)]">
                      Tata Ace EV: Re-route via {scenarioOutage.recoveryMetrics.stationName}
                    </div>
                    <p className="mt-1 text-[var(--text-secondary)]">
                      Adds +{scenarioOutage.recoveryMetrics.extraDetourMin} min detour with{" "}
                      {scenarioOutage.recoveryMetrics.chargeDurationMin} min backup fast charging (
                      {scenarioOutage.recoveryMetrics.energyDeliveredKwh} kWh delivered). Destination arrival reserve improves from{" "}
                      <strong>{scenarioOutage.disruptedArrivalSocPct}%</strong> to{" "}
                      <strong>{scenarioOutage.recoveryMetrics.postChargeSocPct}%</strong>.
                    </p>
                  </div>
                  {scenarioOutage.scheduledSessionCount > 0 && (
                    <div className="rounded bg-[#f4fbfa] p-2.5 text-[11px] text-[var(--text-secondary)]">
                      <strong className="text-[var(--brand-action)]">Revised Charging Schedule:</strong>{" "}
                      Queued at {scenarioOutage.scheduledStationsLabel}.
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-[6px] border border-red-200 bg-[var(--status-critical-surface)] p-3 text-[12px] text-[var(--status-critical-text)]">
                  <strong>No Feasible Recovery Available:</strong> All compatible corridor stations within search radius are offline or fail battery safety bounds. Manual fleet reassignment is required.
                </div>
              )
            ) : (
              <div className="rounded-[6px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-secondary)] p-4 text-[12px] text-[var(--text-secondary)]">
                Confirm Recovery activates only after an outage simulation returns a feasible backup route and station assignment.
              </div>
            )}
          </div>

          <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-3">
            <button
              type="button"
              disabled={!canConfirmRecovery}
              onClick={() => setShowReviewConfirmModal(true)}
              className="h-9 w-full rounded-[6px] bg-[var(--brand-action)] px-4 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-45"
            >
              {recoveryPlanApplied ? "Recovery Confirmed (Update Plan)" : "Confirm Recovery Plan"}
            </button>
            <div className="text-center text-[11px] text-[var(--text-secondary)]">
              Local simulation only — updates Shared Dispatch &amp; Driver Console without live dispatch.
            </div>
          </div>
        </div>
      </div>

      {/* Confirmation Modal */}
      {showReviewConfirmModal && scenarioOutage?.recoveryMetrics && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setShowReviewConfirmModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="resilience-confirm-modal-title"
            className="w-full max-w-[440px] rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-card)] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[10px] font-semibold text-[var(--brand-action)]">SIMULATION CONFIRMATION</div>
                <h3
                  id="resilience-confirm-modal-title"
                  className="text-[19px] font-semibold text-[var(--text-primary)]"
                >
                  Confirm Recovery Plan
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowReviewConfirmModal(false)}
                className="rounded border p-1 text-[var(--text-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-2 text-[12px]">
              <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2">
                <span className="font-semibold text-[var(--brand-action)]">01</span>
                <span>Divert EV-07 (Tata Ace EV) to {scenarioOutage.recoveryMetrics.stationName}.</span>
              </div>
              <div className="flex items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2">
                <span className="font-semibold text-[var(--brand-action)]">02</span>
                <span>Sync revised route and charging stop directly to the Driver Console.</span>
              </div>
            </div>

            <div className="mt-4 flex justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowReviewConfirmModal(false)}
                className="h-9 rounded-[6px] border border-[var(--border-strong)] px-3 text-[12px] font-semibold text-[var(--text-secondary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRecovery}
                className="inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white"
              >
                <Check className="h-3.5 w-3.5" /> Confirm Recovery
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resilience Scoring Modal */}
      {showScoringModal && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setShowScoringModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="resilience-scoring-modal-title"
            className="w-full max-w-[480px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <Info className="h-4 w-4 text-[var(--brand-action)]" />
                <h3 id="resilience-scoring-modal-title" className="text-[17px] font-semibold">
                  Route Resilience Score Factors
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowScoringModal(false)}
                className="rounded border px-2 py-0.5 text-[12px]"
              >
                Close
              </button>
            </div>
            <div className="mt-3 space-y-1.5 text-[12px]">
              {[
                ["Battery reserve margin above floor", "30 points max."],
                ["Reachable backup charger diversity", "25 points max."],
                ["Detour distance efficiency", "20 points max."],
                ["Delivery deadline slack", "15 points max."],
                ["Charger telemetry verification level", "10 points max."],
              ].map(([name, pts]) => (
                <div key={name} className="flex justify-between rounded bg-[var(--surface-secondary)] px-3 py-2">
                  <span className="font-medium">{name}</span>
                  <span className="text-[var(--text-secondary)]">{pts}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

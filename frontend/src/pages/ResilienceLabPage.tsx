import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FlaskConical,
  Info,
  MapPin,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { estimateChargingDurationMl, fetchChargers } from "../api/charging";
import { predictEnergyConsumption } from "../api/battery";
import { extractApiError } from "../api/client";
import { isTrainedMlSource } from "../api/optimization";
import { replanFleetOutage, simulateChargerOutage } from "../api/resilience";
import {
  calculateDetour,
  evaluateRouteReliability,
  planRouteWithCharging,
} from "../api/routing";
import { NagpurMap, type GhostComparisonRoute } from "../components/NagpurMap";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import {
  SimulationPlaybackBar,
  type PlaybackSpeed,
} from "../components/SimulationPlaybackBar";
import { useAppState } from "../context/AppStateContext";
import { INITIAL_DEMO_CHARGERS } from "../data/nagpurFixtures";
import { ContinuityPanel } from "../features/continuity/ContinuityPanel";
import type { ChargerStation, SharedRecoveryPlanSummary } from "../types/voltguard";
import { sanitizeDecimalText, validateNumericField } from "../utils/numberInput";
import {
  type SavedSimulationRun,
  type ScenarioPlaybackConfig,
  buildSavedRunSnapshot,
  buildScenarioTimelineDetails,
  computeSavedRunFrameAtProgress,
  computeScenarioFrameAtProgress,
  loadSavedRunsFromStorage,
  persistSavedRunsToStorage,
  sanitizeRouteCoords,
} from "../utils/pathReplay";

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

function toFiniteNumber(val: unknown, fallback = 0): number {
  const num = typeof val === "number" ? val : Number(val);
  return Number.isFinite(num) ? num : fallback;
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
  const urlView = searchParams.get("view");
  const labMode: "continuity" | "corridor" = urlView === "corridor" ? "corridor" : "continuity";
  const setLabMode = (mode: "continuity" | "corridor") => {
    setSearchParams(mode === "corridor" ? { view: "corridor" } : { view: "continuity" }, {
      replace: true,
    });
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

  // Ref-guarded 60fps requestAnimationFrame Playback, Tracking, & Saved Run State
  const [simPlaying, setSimPlaying] = useState(false);
  const [simProgress, setSimProgress] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [followVehicle, setFollowVehicle] = useState(false);
  const [followInterrupted, setFollowInterrupted] = useState(false);
  const [showComparisonLayer, setShowComparisonLayer] = useState(false);
  const [previousRouteSnapshot, setPreviousRouteSnapshot] = useState<GhostComparisonRoute | null>(
    null
  );
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [savedRuns, setSavedRuns] = useState<SavedSimulationRun[]>(() =>
    loadSavedRunsFromStorage()
  );
  const [selectedSavedRunId, setSelectedSavedRunId] = useState<string>(() => {
    const initial = loadSavedRunsFromStorage();
    return initial[0]?.runId ?? "";
  });
  const [activeSavedRun, setActiveSavedRun] = useState<SavedSimulationRun | null>(null);

  const rafIdRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef<number | null>(null);
  const simPlayingRef = useRef(false);
  const simProgressRef = useRef(0);
  const playbackSpeedRef = useRef<PlaybackSpeed>(1);
  const autoSavedRunKeyRef = useRef<string | null>(null);
  const activeScenarioRef = useRef<{
    config: ScenarioPlaybackConfig | null;
    key: string;
    isSavedReplay: boolean;
  }>({ config: null, key: "", isSavedReplay: false });

  useEffect(() => {
    playbackSpeedRef.current = playbackSpeed;
  }, [playbackSpeed]);

  useEffect(() => {
    simProgressRef.current = simProgress;
  }, [simProgress]);

  const parsedInitialSoc = Math.min(100, Math.max(5, Number(initialSocStr) || 31));
  const stage = recoveryPlanApplied ? 4 : scenarioOutage ? 3 : scenarioLoaded ? 2 : 1;

  const stopAnimation = () => {
    simPlayingRef.current = false;
    setSimPlaying(false);
    if (rafIdRef.current != null && typeof window !== "undefined") {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    lastFrameMsRef.current = null;
  };

  const handleChangeSpeed = (nextSpeed: PlaybackSpeed) => {
    playbackSpeedRef.current = nextSpeed;
    setPlaybackSpeed(nextSpeed);
  };

  const startAnimation = () => {
    if (simProgress >= 1) setSimProgress(0);
    lastFrameMsRef.current = null;
    simPlayingRef.current = true;
    setSimPlaying(true);
  };

  const handleReplayFromStart = () => {
    setSimProgress(0);
    lastFrameMsRef.current = null;
    simPlayingRef.current = true;
    setSimPlaying(true);
  };

  const handleStepProgress = (delta: number) => {
    stopAnimation();
    setSimProgress((prev) => Math.max(0, Math.min(1, Number((prev + delta).toFixed(4)))));
  };

  const handleScrubProgress = (next: number) => {
    stopAnimation();
    setSimProgress(Math.max(0, Math.min(1, Number.isFinite(next) ? next : 0)));
  };

  useEffect(() => {
    simPlayingRef.current = simPlaying;
    if (!simPlaying) {
      if (rafIdRef.current != null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastFrameMsRef.current = null;
      return;
    }

    const BASE_DURATION_SEC = 16; // Consistent wall-clock timing across refresh rates at 1x speed
    const step = (timestampMs: number) => {
      if (!simPlayingRef.current) return;
      if (lastFrameMsRef.current == null) {
        lastFrameMsRef.current = timestampMs;
      }
      const dtSec = Math.min(0.1, Math.max(0, (timestampMs - lastFrameMsRef.current) / 1000));
      lastFrameMsRef.current = timestampMs;

      const next = Math.min(
        1,
        simProgressRef.current + (dtSec * playbackSpeedRef.current) / BASE_DURATION_SEC
      );
      simProgressRef.current = next;
      setSimProgress(next);

      if (next >= 1) {
        simPlayingRef.current = false;
        setSimPlaying(false);
        rafIdRef.current = null;
        const cur = activeScenarioRef.current;
        if (cur.config && !cur.isSavedReplay && autoSavedRunKeyRef.current !== cur.key) {
          autoSavedRunKeyRef.current = cur.key;
          const snap = buildSavedRunSnapshot(cur.config);
          if (snap) {
            setSavedRuns((prevRuns) => {
              const nextRuns = [snap, ...prevRuns].slice(0, 8);
              persistSavedRunsToStorage(nextRuns);
              return nextRuns;
            });
            setSelectedSavedRunId(snap.runId);
          }
        }
        return;
      }
      rafIdRef.current = window.requestAnimationFrame(step);
    };

    rafIdRef.current = window.requestAnimationFrame(step);

    return () => {
      if (rafIdRef.current != null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      lastFrameMsRef.current = null;
    };
  }, [simPlaying]);

  const handleResetPlayback = () => {
    stopAnimation();
    setSimProgress(0);
    setFollowVehicle(false);
    setFollowInterrupted(false);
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
    setActiveSavedRun(null);
    setPreviousRouteSnapshot(null);
    setSelectedEventId(null);
    autoSavedRunKeyRef.current = null;
    setScenarioLoading(true);
    setScenarioError(null);
    setScenarioOutage(null);

    try {
      const ocmResp = await fetchChargers({
        lat: 21.105,
        lon: 79.06,
        radius_km: 80,
        limit: 40,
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

      const primaryStationObj = matchingPlan?.charging?.primary_station?.charger ?? null;
      const primaryId = topEval?.primary_charger_id ?? primaryStationObj?.id ?? null;
      const primaryStationMeta =
        mergedCatalog.find((c) => c.id === primaryId) ?? primaryStationObj ?? null;

      let detourCoords: [number, number][] =
        topEval?.geometry?.coordinates ?? matchingPlan?.route?.geometry?.coordinates ?? [];
      let totalDistanceKm = toFiniteNumber(
        topEval?.distance_km ?? matchingPlan?.route?.distance_km,
        16.7
      );
      let totalDurationMin = toFiniteNumber(
        topEval?.duration_min ?? matchingPlan?.route?.duration_min,
        31.3
      );
      let extraDetourKm = toFiniteNumber(topEval?.extra_detour_km, 0);
      let extraDetourMin = toFiniteNumber(topEval?.extra_detour_min, 0);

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
            totalDistanceKm = toFiniteNumber(det.detour_total_distance_km, totalDistanceKm);
            totalDurationMin = toFiniteNumber(det.detour_total_duration_min, totalDurationMin);
            extraDetourKm = toFiniteNumber(det.extra_distance_km, extraDetourKm);
            extraDetourMin = toFiniteNumber(det.extra_duration_min, extraDetourMin);
          }
        } catch {
          // Retain evaluated base route if detour request fails
        }
      }

      let expectedKwh = toFiniteNumber(topEval?.estimated_energy_kwh, 3.5);
      let conservativeKwh = toFiniteNumber(topEval?.conservative_energy_kwh, expectedKwh);
      let energyMarginKwh = toFiniteNumber(topEval?.energy_margin_kwh, 0);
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
          expectedKwh = toFiniteNumber(mlPred?.predicted_energy_kwh, expectedKwh);
          conservativeKwh = toFiniteNumber(mlPred?.conservative_energy_kwh, conservativeKwh);
          energyMarginKwh = toFiniteNumber(mlPred?.energy_margin_kwh, energyMarginKwh);
          predictionSource = mlPred?.prediction_source ?? predictionSource;
          predictionModel = mlPred?.model ?? predictionModel;
        } catch {
          // Retain backend energy estimate
        }
      }

      let chargeDurationMin = toFiniteNumber(
        topEval?.estimated_charge_duration_min ??
          matchingPlan?.charging?.primary_station?.estimated_charge_duration_min,
        0
      );
      const effectiveCap = 24.0 * 0.9;
      let energyDeliveredKwh = Number(
        Math.max(2, (0.6 - vSoc.value / 100) * effectiveCap).toFixed(2)
      );
      const arrivalNoChargePct = toFiniteNumber(topEval?.arrival_soc_without_charge_pct, 5.9);

      if (primaryStationMeta && arrivalNoChargePct < 15) {
        try {
          const reqKwh = Number(Math.max(2.0, (0.6 - 0.22) * effectiveCap).toFixed(2));
          const est = await estimateChargingDurationMl({
            required_energy_kwh: reqKwh,
            charger_power_kw: primaryStationMeta.max_power_kw || 30,
            vehicle_max_charging_power_kw: 30,
            charging_efficiency: 0.9,
          });
          if (est?.estimated_charging_time_minutes != null) {
            chargeDurationMin = Number(
              toFiniteNumber(est.estimated_charging_time_minutes, chargeDurationMin).toFixed(1)
            );
            energyDeliveredKwh = Number(
              toFiniteNumber(est.battery_energy_needed_kwh, energyDeliveredKwh).toFixed(2)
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

      const baseline: NagpurScenarioMetrics = {
        distanceKm: Number(toFiniteNumber(totalDistanceKm, 16.7).toFixed(2)),
        durationMin: Number(toFiniteNumber(totalDurationMin, 31.3).toFixed(1)),
        extraDetourKm: Number(toFiniteNumber(extraDetourKm, 0).toFixed(2)),
        extraDetourMin: Number(toFiniteNumber(extraDetourMin, 0).toFixed(1)),
        expectedEnergyKwh: Number(toFiniteNumber(expectedKwh, 3.5).toFixed(2)),
        conservativeEnergyKwh: Number(toFiniteNumber(conservativeKwh, expectedKwh).toFixed(2)),
        energyMarginKwh: Number(toFiniteNumber(energyMarginKwh, 0).toFixed(2)),
        predictionSource,
        predictionModel,
        arrivalSocWithoutChargePct: Number(toFiniteNumber(arrivalNoChargePct, 5.9).toFixed(1)),
        chargeDurationMin: Number(toFiniteNumber(chargeDurationMin, 0).toFixed(1)),
        energyDeliveredKwh: Number(toFiniteNumber(energyDeliveredKwh, 0).toFixed(2)),
        postChargeSocPct,
        stationId: primaryId,
        stationName: cleanStationDisplayName(primaryStationMeta, primaryId),
        backupIds: topEval?.reachable_backup_ids ?? [],
        routeCoords: detourCoords,
        directRouteCoords:
          topEval?.geometry?.coordinates ?? matchingPlan?.route?.geometry?.coordinates ?? detourCoords,
        deliveryRisk:
          postChargeSocPct >= 10
            ? primaryStationMeta && energyDeliveredKwh > 0
              ? "Low — Charging Stop Planned"
              : "Low — Sufficient Battery"
            : "Critical — Reserve Breach",
        resilienceScore: topEval?.resilience_score ?? 0,
      };

      setBaselinePlan(baseline);
      if (primaryId) {
        setSelectedOutageStationId(primaryId);
        setFailedStationIds([primaryId]);
      }
      setComparisonTab("original");
      setScenarioLoaded(true);
      setMapFitSeq((s) => s + 1);
    } catch (err) {
      setScenarioError(extractApiError(err));
    } finally {
      setScenarioLoading(false);
    }
  };

  const handleSimulateNagpurOutage = async () => {
    if (!scenarioLoaded || !baselinePlan) {
      setScenarioError("Click Load Nagpur Scenario first before simulating a charger failure.");
      return;
    }

    stopAnimation();
    setSimProgress(0);
    setActiveSavedRun(null);
    setSelectedEventId(null);
    autoSavedRunKeyRef.current = null;
    if (baselinePlan?.routeCoords?.length >= 2) {
      setPreviousRouteSnapshot({
        id: "original",
        label: "Original Plan",
        coords: baselinePlan.routeCoords,
        color: "#08776D",
      });
    }
    setScenarioOutageLoading(true);
    setScenarioError(null);

    const failedIds = [selectedOutageStationId];
    setFailedStationIds(failedIds);

    try {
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
          payload_kg: 620,
          deadline_min: 95,
          distance_km: baselinePlan.distanceKm,
          duration_min: baselinePlan.durationMin,
          route_geometry: {
            type: "LineString",
            coordinates: baselinePlan.routeCoords,
          },
          primary_station_id: baselinePlan.stationId,
          backup_station_ids: baselinePlan.backupIds,
          estimated_energy_kwh: baselinePlan.expectedEnergyKwh,
          conservative_energy_kwh: baselinePlan.conservativeEnergyKwh,
          energy_margin_kwh: baselinePlan.energyMarginKwh,
          extra_detour_km: baselinePlan.extraDetourKm,
          extra_detour_min: baselinePlan.extraDetourMin,
          prediction_source: baselinePlan.predictionSource,
          prediction_model: baselinePlan.predictionModel,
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
          station_catalog: nagpurChargers,
        }),
        replanFleetOutage({
          assignments: assignmentPayload,
          failed_station_ids: failedIds,
          vehicles: [vehicleReq],
          corridor_km: 12,
          station_catalog: nagpurChargers,
        }),
      ]);

      setNagpurChargers((prev) =>
        prev.map((c) => ({
          ...c,
          is_offline_simulated: failedIds.includes(c.id),
        }))
      );

      const firstAffected = simRes.affected_assignments?.[0];
      const replanEntry = replanRes.replanned_assignments?.[0] ?? null;
      const replanAssignment = replanEntry?.assignment ?? null;
      const wasReplanned = replanEntry?.was_replanned !== false;
      const unresolvedItem = replanRes.unresolved_assignments?.[0] ?? null;

      let recoveryMetrics: NagpurScenarioMetrics | null = null;
      if (replanAssignment && !unresolvedItem) {
        const backupId = replanAssignment.primary_station_id ?? firstAffected?.recommended_backup_id ?? null;
        const backupObj = nagpurChargers.find((c) => c.id === backupId) ?? null;

        let recCoords: [number, number][] =
          replanAssignment.route_geometry?.coordinates?.length >= 2
            ? replanAssignment.route_geometry.coordinates
            : baselinePlan.routeCoords;
        let recDistKm = toFiniteNumber(replanAssignment.distance_km, baselinePlan.distanceKm);
        let recDurMin = toFiniteNumber(replanAssignment.duration_min, baselinePlan.durationMin);
        let recExtraKm = toFiniteNumber(replanAssignment.extra_detour_km, baselinePlan.extraDetourKm);
        let recExtraMin = toFiniteNumber(replanAssignment.extra_detour_min, baselinePlan.extraDetourMin);

        if (backupObj && (wasReplanned || recCoords.length < 2)) {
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
              recDistKm = toFiniteNumber(det.detour_total_distance_km, recDistKm);
              recDurMin = toFiniteNumber(det.detour_total_duration_min, recDurMin);
              recExtraKm = toFiniteNumber(det.extra_distance_km, recExtraKm);
              recExtraMin = toFiniteNumber(det.extra_duration_min, recExtraMin);
            }
          } catch {
            // Keep existing coordinates
          }
        }

        let recExpectedKwh = toFiniteNumber(
          replanAssignment.estimated_energy_kwh,
          baselinePlan.expectedEnergyKwh
        );
        let recConservativeKwh = toFiniteNumber(
          replanAssignment.conservative_energy_kwh,
          recExpectedKwh
        );
        let recMarginKwh = toFiniteNumber(
          replanAssignment.energy_margin_kwh,
          baselinePlan.energyMarginKwh
        );
        let recPredSource = replanAssignment.prediction_source ?? replanRes.energy_source ?? baselinePlan.predictionSource;
        let recPredModel = replanAssignment.prediction_model ?? baselinePlan.predictionModel;

        if (useMlModel) {
          try {
            const mlPred = await predictEnergyConsumption({
              vehicle_type: "Roewe E50",
              distance_km: recDistKm,
              duration_min: recDurMin,
            });
            recExpectedKwh = toFiniteNumber(mlPred?.predicted_energy_kwh, recExpectedKwh);
            recConservativeKwh = toFiniteNumber(mlPred?.conservative_energy_kwh, recConservativeKwh);
            recMarginKwh = toFiniteNumber(mlPred?.energy_margin_kwh, recMarginKwh);
            recPredSource = mlPred?.prediction_source ?? recPredSource;
            recPredModel = mlPred?.model ?? recPredModel;
          } catch {
            // Retain replan energy values
          }
        }

        let recChargeMin = toFiniteNumber(
          replanAssignment.estimated_charge_duration_min,
          baselinePlan.chargeDurationMin
        );
        let recDeliveredKwh = toFiniteNumber(baselinePlan.energyDeliveredKwh, 0);
        const effectiveCap = 24.0 * 0.9;
        if (backupObj && baselinePlan.energyDeliveredKwh > 0) {
          try {
            const reqKwh = Number(Math.max(2.0, (0.6 - 0.2) * effectiveCap).toFixed(2));
            const est = await estimateChargingDurationMl({
              required_energy_kwh: reqKwh,
              charger_power_kw: backupObj.max_power_kw || 30,
              vehicle_max_charging_power_kw: 30,
              charging_efficiency: 0.9,
            });
            if (est?.estimated_charging_time_minutes != null) {
              recChargeMin = Number(
                toFiniteNumber(est.estimated_charging_time_minutes, recChargeMin).toFixed(1)
              );
              recDeliveredKwh = Number(
                toFiniteNumber(est.battery_energy_needed_kwh, recDeliveredKwh).toFixed(2)
              );
            }
          } catch {
            // Keep existing duration
          }
        }

        const recArrivalNoChargePct = toFiniteNumber(
          replanAssignment.predicted_arrival_soc_pct,
          baselinePlan.arrivalSocWithoutChargePct
        );
        const recPostSoc = computeEndSocAfterDelivery(
          parsedInitialSoc,
          recDeliveredKwh,
          recConservativeKwh,
          effectiveCap
        );

        recoveryMetrics = {
          distanceKm: Number(toFiniteNumber(recDistKm, baselinePlan.distanceKm).toFixed(2)),
          durationMin: Number(toFiniteNumber(recDurMin, baselinePlan.durationMin).toFixed(1)),
          extraDetourKm: Number(toFiniteNumber(recExtraKm, baselinePlan.extraDetourKm).toFixed(2)),
          extraDetourMin: Number(toFiniteNumber(recExtraMin, baselinePlan.extraDetourMin).toFixed(1)),
          expectedEnergyKwh: Number(toFiniteNumber(recExpectedKwh, baselinePlan.expectedEnergyKwh).toFixed(2)),
          conservativeEnergyKwh: Number(toFiniteNumber(recConservativeKwh, recExpectedKwh).toFixed(2)),
          energyMarginKwh: Number(toFiniteNumber(recMarginKwh, 0).toFixed(2)),
          predictionSource: recPredSource,
          predictionModel: recPredModel,
          arrivalSocWithoutChargePct: Number(recArrivalNoChargePct.toFixed(1)),
          chargeDurationMin: Number(toFiniteNumber(recChargeMin, 0).toFixed(1)),
          energyDeliveredKwh: Number(toFiniteNumber(recDeliveredKwh, 0).toFixed(2)),
          postChargeSocPct: recPostSoc,
          stationId: backupId ?? null,
          stationName: cleanStationDisplayName(backupObj, backupId),
          backupIds: replanAssignment.backup_station_ids ?? [],
          routeCoords: recCoords,
          directRouteCoords:
            replanAssignment.route_geometry?.coordinates?.length >= 2
              ? replanAssignment.route_geometry.coordinates
              : recCoords,
          deliveryRisk:
            recPostSoc >= 10 ? "Mitigated via Backup Stop" : "Elevated — Monitor Reserve",
          resilienceScore: toFiniteNumber(replanAssignment.resilience_score, baselinePlan.resilienceScore),
        };
      }

      const sessions = replanRes.updated_charging_schedule?.scheduled_sessions || [];
      const schedStations = Array.from(
        new Set(
          sessions
            .map((s: any) =>
              cleanStationDisplayName(
                nagpurChargers.find((c) => c.id === s.station_id),
                s.station_name || s.station_id
              )
            )
            .filter(Boolean)
        )
      ).join(", ");

      const failedName = cleanStationDisplayName(
        nagpurChargers.find((c) => c.id === selectedOutageStationId),
        selectedOutageStationId
      );

      const recBackupId = recoveryMetrics?.stationId ?? firstAffected?.recommended_backup_id ?? null;
      const recBackupObj = nagpurChargers.find((c) => c.id === recBackupId);
      const recBackupName = recoveryMetrics?.stationName ?? cleanStationDisplayName(recBackupObj, recBackupId);

      setScenarioOutage({
        disruptedDistanceKm: baselinePlan.distanceKm,
        disruptedDurationMin: baselinePlan.durationMin,
        disruptedEnergyKwh: baselinePlan.expectedEnergyKwh,
        disruptedConservativeKwh: baselinePlan.conservativeEnergyKwh,
        disruptedArrivalSocPct: baselinePlan.arrivalSocWithoutChargePct,
        disruptedDelayText:
          simRes.stranded_count > 0
            ? "Route infeasible without charger"
            : "Emergency reserve risk (+delay likely)",
        disruptedChargingText: `${failedName} offline (simulated) — stop blocked`,
        disruptedRisk:
          baselinePlan.arrivalSocWithoutChargePct < 10
            ? `Critical — ${baselinePlan.arrivalSocWithoutChargePct}% SOC (< 10% floor)`
            : "Elevated — Primary Charger Unavailable",
        recoveryMetrics,
        unaffectedCount: simRes.unaffected_count,
        reroutedCount: simRes.rerouted_count,
        strandedCount: simRes.stranded_count,
        recommendedBackupId: recBackupId,
        recommendedBackupName: recBackupName,
        scheduledSessionCount: sessions.length,
        scheduledStationsLabel: schedStations || recBackupName || "No compatible backup",
        summaryExplanation: simRes.summary_explanation,
        energySource: replanRes.energy_source,
        warnings: replanRes.warnings || [],
      });

      setComparisonTab("recovery");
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

  // Map data
  const mapChargers = scenarioLoaded
    ? nagpurChargers
    : sharedChargers.filter((c) => ["CS-12", "CS-09", "CS-19", "CS-04"].includes(c.id));

  const activeRouteCoords: [number, number][] = useMemo(() => {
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
  }, [scenarioLoaded, baselinePlan, comparisonTab, scenarioOutage]);

  const disruptedRouteCoords: [number, number][] = useMemo(() => {
    if (scenarioLoaded && baselinePlan) return baselinePlan.directRouteCoords;
    return [
      [SITABULDI_HUB.lon, SITABULDI_HUB.lat],
      [79.0748, 21.0842],
      [MIHAN_DESTINATION.lon, MIHAN_DESTINATION.lat],
    ];
  }, [scenarioLoaded, baselinePlan]);

  const activeScenarioConfig: ScenarioPlaybackConfig | null = useMemo(() => {
    if (!scenarioLoaded || !baselinePlan) return null;
    const isRecovery = comparisonTab === "recovery" && Boolean(scenarioOutage?.recoveryMetrics);
    const isDisrupted = comparisonTab === "disrupted" && Boolean(scenarioOutage);
    const metrics =
      isRecovery && scenarioOutage?.recoveryMetrics ? scenarioOutage.recoveryMetrics : baselinePlan;

    const cleanCoords = sanitizeRouteCoords(
      isDisrupted ? baselinePlan.directRouteCoords : metrics.routeCoords
    );
    if (cleanCoords.length < 2) return null;

    const stationObj = nagpurChargers.find((c) => c.id === metrics.stationId) ?? null;
    const failedObj = nagpurChargers.find((c) => c.id === selectedOutageStationId) ?? null;

    return {
      vehicleId: "EV-07",
      vehicleLabel: "Tata Ace EV",
      routeCoords: cleanCoords,
      reportedDistanceKm: isDisrupted
        ? scenarioOutage?.disruptedDistanceKm ?? metrics.distanceKm
        : metrics.distanceKm,
      drivingDurationMin: isDisrupted
        ? scenarioOutage?.disruptedDurationMin ?? metrics.durationMin
        : metrics.durationMin,
      chargeDurationMin: isDisrupted ? 0 : metrics.chargeDurationMin,
      energyDeliveredKwh: isDisrupted ? 0 : metrics.energyDeliveredKwh,
      conservativeEnergyKwh: isDisrupted
        ? scenarioOutage?.disruptedConservativeKwh ?? metrics.conservativeEnergyKwh
        : metrics.conservativeEnergyKwh,
      initialSocPct: parsedInitialSoc,
      effectiveCapacityKwh: 24.0 * 0.9,
      reserveFloorPct: 10,
      comparisonView: comparisonTab,
      primaryStation:
        !isDisrupted && stationObj
          ? {
              id: stationObj.id,
              name: cleanStationDisplayName(stationObj, stationObj.id),
              lat: stationObj.location.lat,
              lon: stationObj.location.lon,
            }
          : null,
      failedStation: failedObj
        ? {
            id: failedObj.id,
            name: cleanStationDisplayName(failedObj, failedObj.id),
            lat: failedObj.location.lat,
            lon: failedObj.location.lon,
          }
        : null,
    };
  }, [
    scenarioLoaded,
    baselinePlan,
    comparisonTab,
    scenarioOutage,
    nagpurChargers,
    selectedOutageStationId,
    parsedInitialSoc,
  ]);

  const replayFrame = useMemo(() => {
    if (activeSavedRun) {
      return computeSavedRunFrameAtProgress(activeSavedRun, simProgress, "Tata Ace EV", 180);
    }
    if (!scenarioLoaded || !activeScenarioConfig) return null;
    return computeScenarioFrameAtProgress(activeScenarioConfig, simProgress, 180);
  }, [activeSavedRun, scenarioLoaded, activeScenarioConfig, simProgress]);

  const activeEventMarkers = useMemo(() => {
    if (activeSavedRun) return activeSavedRun.eventMarkers;
    if (scenarioLoaded && activeScenarioConfig) {
      return buildScenarioTimelineDetails(activeScenarioConfig).eventMarkers;
    }
    return [];
  }, [activeSavedRun, scenarioLoaded, activeScenarioConfig]);

  const ghostComparisonRoutes = useMemo(() => {
    if (activeSavedRun) return [];
    const list: GhostComparisonRoute[] = [];
    if (previousRouteSnapshot && previousRouteSnapshot.id !== comparisonTab) {
      list.push(previousRouteSnapshot);
    }
    if (comparisonTab !== "original" && baselinePlan && baselinePlan.routeCoords.length >= 2) {
      if (!list.some((x) => x.id === "original")) {
        list.push({
          id: "original",
          label: "Original Plan",
          coords: baselinePlan.routeCoords,
          color: "#08776D",
        });
      }
    }
    return list;
  }, [activeSavedRun, previousRouteSnapshot, comparisonTab, baselinePlan]);

  useEffect(() => {
    activeScenarioRef.current = {
      config: scenarioLoaded ? activeScenarioConfig : null,
      key: activeScenarioConfig
        ? `${comparisonTab}:${activeScenarioConfig.reportedDistanceKm}:${activeScenarioConfig.primaryStation?.id ?? "none"}:${selectedOutageStationId}:${parsedInitialSoc}`
        : "",
      isSavedReplay: Boolean(activeSavedRun),
    };
  }, [
    scenarioLoaded,
    activeScenarioConfig,
    comparisonTab,
    selectedOutageStationId,
    parsedInitialSoc,
    activeSavedRun,
  ]);

  const handleSaveRun = () => {
    if (!activeScenarioConfig || activeSavedRun) return;
    const snap = buildSavedRunSnapshot(activeScenarioConfig);
    if (!snap) return;
    setSavedRuns((prev) => {
      const next = [snap, ...prev].slice(0, 8);
      persistSavedRunsToStorage(next);
      return next;
    });
    setSelectedSavedRunId(snap.runId);
  };

  const handleReplaySavedRun = (runId: string) => {
    const found = savedRuns.find((r) => r.runId === runId);
    if (!found) return;
    stopAnimation();
    setSelectedEventId(null);
    setActiveSavedRun(found);
    setSimProgress(0);
    setMapFitSeq((s) => s + 1);
    lastFrameMsRef.current = null;
    simPlayingRef.current = true;
    setSimPlaying(true);
  };

  const handleExitSavedReplay = () => {
    stopAnimation();
    setActiveSavedRun(null);
    setSelectedEventId(null);
    setSimProgress(0);
  };

  const handleSwitchComparisonTab = (nextTab: ComparisonView) => {
    if (baselinePlan && activeRouteCoords.length >= 2 && nextTab !== comparisonTab) {
      setPreviousRouteSnapshot({
        id: comparisonTab,
        label:
          comparisonTab === "original"
            ? "Original Plan"
            : comparisonTab === "disrupted"
            ? "After Outage"
            : "Recovery Plan",
        coords: activeRouteCoords,
        color: comparisonTab === "disrupted" ? "#B42318" : "#475569",
      });
    }
    stopAnimation();
    setActiveSavedRun(null);
    setSelectedEventId(null);
    setSimProgress(0);
    setComparisonTab(nextTab);
  };

  const simulatedPosition = replayFrame?.position ?? null;

  const fitBoundsPoints = useMemo(() => {
    const coordsToFit = activeSavedRun
      ? activeSavedRun.routeCoords
      : scenarioLoaded
      ? activeRouteCoords
      : null;
    if (!coordsToFit) return undefined;
    const pts: [number, number][] = [
      [SITABULDI_HUB.lat, SITABULDI_HUB.lon],
      [MIHAN_DESTINATION.lat, MIHAN_DESTINATION.lon],
    ];
    coordsToFit.forEach(([lon, lat]) => pts.push([lat, lon]));
    return pts;
  }, [activeSavedRun, scenarioLoaded, activeRouteCoords]);

  const selectableCorridorStations = useMemo(() => {
    const list = nagpurChargers.length
      ? nagpurChargers
      : sharedChargers.filter((c) => ["CS-12", "CS-09", "CS-19", "CS-04"].includes(c.id));
    return list.filter((c) => c.connectors.some((conn) => ["CCS2", "Type2"].includes(conn.type)));
  }, [nagpurChargers, sharedChargers]);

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
    const srcLabel = isTrainedMlSource(baselinePlan.predictionSource) ? "ML" : "Physics";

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
    <div className="space-y-4">
      {labMode === "corridor" && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[28px] font-semibold leading-[36px] tracking-[-0.02em] text-[var(--text-primary)]">
              Resilience Lab
            </h1>
            <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
              Corridor charger outage simulation and live backup route recovery
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1">
            <button
              type="button"
              onClick={() => setLabMode("continuity")}
              className="rounded-[6px] px-3 py-1.5 text-[12px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
            >
              EVora Continuity (CS-12)
            </button>
            <button
              type="button"
              onClick={() => setLabMode("corridor")}
              className="rounded-[6px] bg-[var(--brand-action)] px-3 py-1.5 text-[12px] font-semibold text-white"
            >
              Backend Corridor Lab
            </button>
          </div>
        </div>
      )}

      {labMode === "continuity" ? (
        <div className="space-y-4">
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
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setLabMode("corridor")}
              className="text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--brand-action)] hover:underline"
            >
              Switch to Backend Corridor Outage Lab →
            </button>
          </div>
        </div>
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
              isTrainedMlSource(baselinePlan?.predictionSource)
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
              Updated route via {scenarioOutage?.recommendedBackupName ?? "backup station"} shared with Driver Console and local schedule.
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
              onClick={() => navigate("/charging")}
              className="h-8 rounded-[6px] bg-[var(--brand-action)] px-2.5 text-[12px] font-semibold text-white"
            >
              View Charging Schedule
            </button>
          </div>
        </div>
      )}

      {/* Main Split: Interactive Map (8 cols) + Scenario Config (4 cols) */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3.5 lg:col-span-8">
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
                  onClick={() => handleSwitchComparisonTab(t.id)}
                  className={`min-h-[38px] rounded-[6px] border px-3 text-[12px] font-medium disabled:opacity-50 sm:min-h-[32px] ${
                    !activeSavedRun && comparisonTab === t.id
                      ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                      : "border-[var(--border-strong)] bg-white text-[var(--text-secondary)]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Compact Route Legend */}
            <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-3 rounded-sm bg-[#08776D]" /> Traveled
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-3 rounded-sm bg-[#7C3AED]" /> Charge / Reroute
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-3 rounded-sm bg-[#B42318]" /> Reserve Breach
              </span>
            </div>
          </div>

          <NagpurMap
            vehicles={[]}
            chargers={mapChargers}
            selectedVehicleId="EV-07"
            highlightVehicleId={scenarioOutage ? "EV-07" : null}
            recommendedBackupStationIds={
              scenarioOutage?.recommendedBackupId
                ? [scenarioOutage.recommendedBackupId]
                : baselinePlan?.backupIds ?? []
            }
            stationLabelMode={scenarioLoaded ? "name" : "id"}
            depotLocation={
              scenarioLoaded || activeSavedRun
                ? { lat: SITABULDI_HUB.lat, lon: SITABULDI_HUB.lon, label: SITABULDI_HUB.shortLabel }
                : null
            }
            destinationLocation={
              scenarioLoaded || activeSavedRun
                ? {
                    lat: MIHAN_DESTINATION.lat,
                    lon: MIHAN_DESTINATION.lon,
                    label: MIHAN_DESTINATION.shortLabel,
                  }
                : null
            }
            simulatedVehiclePosition={simulatedPosition}
            remainingRouteGeoJson={replayFrame?.remainingCoords}
            traveledSegmentsGeoJson={replayFrame?.traveledSegments}
            ghostComparisonRoutes={ghostComparisonRoutes}
            showComparisonLayer={showComparisonLayer}
            routeEventMarkers={activeEventMarkers}
            selectedEventId={selectedEventId}
            onSelectEvent={setSelectedEventId}
            followVehicle={followVehicle}
            onFollowVehicleInterrupted={() => {
              setFollowVehicle(false);
              setFollowInterrupted(true);
            }}
            fitBoundsPoints={fitBoundsPoints}
            fitBoundsKey={`nagpur-demo-${mapFitSeq}`}
            onSelectStation={(id) => setInspectedStationId(id)}
            primaryRouteGeoJson={
              activeSavedRun
                ? activeSavedRun.routeCoords
                : comparisonTab === "disrupted"
                ? undefined
                : activeRouteCoords
            }
            disruptedRouteGeoJson={
              !activeSavedRun && (comparisonTab === "disrupted" || (comparisonTab === "recovery" && scenarioOutage))
                ? disruptedRouteCoords
                : undefined
            }
            routeIsEstimated={
              activeSavedRun ? activeSavedRun.routeIsEstimated : routeSourceLabel !== "openrouteservice"
            }
            showAllVehicleRoutes={false}
            heightClassName="h-[385px]"
          />

          <SimulationPlaybackBar
            disabled={!scenarioLoaded && !activeSavedRun}
            isPlaying={simPlaying}
            progress={simProgress}
            speed={playbackSpeed}
            followVehicle={followVehicle}
            followInterrupted={followInterrupted}
            showComparisonLayer={showComparisonLayer}
            hasPreviousComparison={ghostComparisonRoutes.length > 0}
            vehicleLabel="Tata Ace EV (EV-07)"
            socPct={replayFrame?.position.socPct ?? parsedInitialSoc}
            distanceCoveredKm={replayFrame?.distanceCoveredKm ?? 0}
            totalDistanceKm={
              replayFrame?.totalDistanceKm ??
              (activeSavedRun
                ? activeSavedRun.totalDistanceKm
                : comparisonTab === "recovery" && scenarioOutage?.recoveryMetrics
                ? scenarioOutage.recoveryMetrics.distanceKm
                : baselinePlan?.distanceKm ?? 0)
            }
            elapsedTimeMin={replayFrame?.elapsedTimeMin ?? 0}
            totalDurationMin={
              replayFrame?.totalDurationMin ??
              (activeSavedRun
                ? activeSavedRun.simulationDuration
                : baselinePlan
                ? baselinePlan.durationMin + baselinePlan.chargeDurationMin
                : 0)
            }
            speedKmh={replayFrame?.position.speedKmh}
            operationalStatus={
              !scenarioLoaded && !activeSavedRun
                ? "Ready"
                : replayFrame?.operationalStatus ?? "Ready"
            }
            provenanceLabel={replayFrame?.position.provenance ?? "Simulated Replay"}
            savedRuns={savedRuns}
            selectedSavedRunId={selectedSavedRunId}
            activeSavedRun={activeSavedRun}
            onPlay={startAnimation}
            onPause={stopAnimation}
            onReplayFromStart={handleReplayFromStart}
            onStepBack={() => handleStepProgress(-0.05)}
            onStepForward={() => handleStepProgress(0.05)}
            onScrub={handleScrubProgress}
            onChangeSpeed={handleChangeSpeed}
            onToggleFollow={() => {
              setFollowVehicle((prev) => !prev);
              setFollowInterrupted(false);
            }}
            onToggleComparisonLayer={() => setShowComparisonLayer((x) => !x)}
            onSaveRun={handleSaveRun}
            onSelectSavedRunId={setSelectedSavedRunId}
            onReplaySavedRun={handleReplaySavedRun}
            onExitSavedReplay={handleExitSavedReplay}
          />

          <p className="text-[11px] text-[var(--text-secondary)]">
            {activeSavedRun
              ? `Playing saved snapshot "${activeSavedRun.label}" (${activeSavedRun.totalDistanceKm} km, Est. Route). Active outage & custody states remain isolated.`
              : !scenarioLoaded
              ? "Click \"Load Nagpur Demo Scenario\" to retrieve real Nagpur Open Charge Map listings, compatible stations, and predicted battery trajectory."
              : comparisonTab === "disrupted"
              ? `Red route: Direct trip without ${baselinePlan?.stationName ?? "primary station"} drops below the 10% safety floor (Estimated Route).`
              : comparisonTab === "recovery" && scenarioOutage?.recoveryMetrics
              ? `Backup diversion via ${scenarioOutage.recommendedBackupName} (${scenarioOutage.recoveryMetrics.distanceKm} km, Estimated Route).`
              : `Planned corridor via ${baselinePlan?.stationName} (${baselinePlan?.distanceKm} km, ${
                  routeSourceLabel === "openrouteservice" ? "live routing" : "Estimated Route"
                }).`}
          </p>
        </div>

        {/* Right Scenario Configurator */}
        <div className="flex flex-col justify-between space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-4">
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
                    setInitialSocStr(sanitizeDecimalText(e.target.value));
                    setSocInputError(null);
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
              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                Select station to simulate offline
              </div>
              <div className="max-h-[160px] space-y-1.5 overflow-y-auto pr-1">
                {selectableCorridorStations.slice(0, 4).map((st) => {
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
                {ocmLiveStations.slice(0, 3).map((st) => {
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
            )}
          </div>

          <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
            <button
              type="button"
              disabled={scenarioOutageLoading || !scenarioLoaded}
              onClick={() => void handleSimulateNagpurOutage()}
              className="min-h-[44px] w-full rounded-[6px] bg-[var(--brand-action)] text-[13px] font-medium text-white transition-colors duration-150 hover:bg-[var(--brand-hover)] disabled:opacity-50 sm:min-h-[36px]"
            >
              {scenarioOutageLoading ? "Simulating Failure…" : "Simulate Outage"}
            </button>
            <button
              type="button"
              onClick={() => setShowScoringModal(true)}
              className="min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-white text-[12px] font-medium text-[var(--text-secondary)] sm:min-h-[34px]"
            >
              Resilience scoring method
            </button>
          </div>
        </div>
      </div>

      {/* Recovery Comparison & Confirmation */}
      <div className="grid min-w-0 gap-4 lg:grid-cols-12">
        <div className="min-w-0 space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-7">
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
                  isTrainedMlSource(baselinePlan.predictionSource)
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
        <div className="flex min-w-0 flex-col justify-between space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-5">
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
            className="w-full max-w-[440px] rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface-card)] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[10px] font-semibold text-[var(--brand-action)]">SIMULATION CONFIRMATION</div>
                <h3 className="text-[19px] font-semibold text-[var(--text-primary)]">Confirm Recovery Plan</h3>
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
            className="w-full max-w-[480px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2">
                <Info className="h-4 w-4 text-[var(--brand-action)]" />
                <h3 className="text-[17px] font-semibold">Route Resilience Score Factors</h3>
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

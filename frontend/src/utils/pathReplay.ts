export type RouteSegmentState = "normal" | "charging_reroute" | "breach";

export interface RouteTrailSegment {
  state: RouteSegmentState;
  coords: [number, number][]; // GeoJSON [lon, lat]
}

export type RouteEventKind =
  | "start_depot"
  | "simulated_outage"
  | "charging_stop"
  | "reserve_breach"
  | "recovery_reroute"
  | "destination";

export interface RouteEventMarker {
  id: string;
  kind: RouteEventKind;
  label: string;
  lat: number;
  lon: number;
  progress: number;
  simulatedTimeMin: number;
  socPct: number;
  chargeDurationMin?: number | null;
  status: string;
}

export interface TelemetrySample {
  progress: number;
  lat: number;
  lon: number;
  socPct: number;
  headingDeg: number;
  statusLabel: string;
  elapsedTime: number;
  distanceCovered: number;
}

export interface SavedSimulationRun {
  runId: string;
  label: string;
  timestamp: string;
  scenarioType: "Original" | "Disrupted" | "Recovery";
  routeCoords: [number, number][];
  eventMarkers: RouteEventMarker[];
  simulationDuration: number; // simulated journey duration in minutes
  totalDistanceKm: number;
  routeIsEstimated: boolean;
  telemetrySamples: TelemetrySample[];
}

export interface VehicleTrackingPoint {
  lat: number;
  lon: number;
  vehicleId: string;
  socPct: number;
  statusLabel: string;
  headingDeg?: number;
  speedKmh?: number;
  isCharging?: boolean;
  risk?: "Low" | "Moderate" | "Critical";
  traveledCoords?: [number, number][];
  provenance?: "Simulated Replay" | "Historical Replay";
}

export interface ComputedReplayFrame {
  position: VehicleTrackingPoint;
  remainingCoords: [number, number][];
  traveledSegments: RouteTrailSegment[];
  distanceCoveredKm: number;
  totalDistanceKm: number;
  elapsedTimeMin: number;
  totalDurationMin: number;
  operationalStatus: string;
}

const SAVED_RUNS_STORAGE_KEY = "evora_resilience_saved_runs_v1";
const MAX_SAVED_RUNS = 8;

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function sanitizeRouteCoords(
  rawCoords?: [number, number][] | null
): [number, number][] {
  if (!Array.isArray(rawCoords)) return [];
  const cleaned: [number, number][] = [];
  for (const pt of rawCoords) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const prev = cleaned[cleaned.length - 1];
    if (prev && haversineMeters(prev[1], prev[0], lat, lon) < 0.25) {
      continue;
    }
    cleaned.push([lon, lat]);
  }
  return cleaned;
}

/**
 * Forward azimuth bearing from point 1 -> point 2 in degrees [0, 360).
 * Accepts GeoJSON [lon, lat] order explicitly.
 */
export function computeBearingDeg(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number
): number | null {
  if (
    !Number.isFinite(lon1) ||
    !Number.isFinite(lat1) ||
    !Number.isFinite(lon2) ||
    !Number.isFinite(lat2)
  ) {
    return null;
  }
  if (haversineMeters(lat1, lon1, lat2, lon2) < 0.05) {
    return null;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lon2 - lon1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const deg = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return Number.isFinite(deg) ? deg : null;
}

/**
 * Signed shortest angular delta in [-180, +180] for wraparound-safe rotation across 359° -> 0°.
 */
export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  const fromNorm = ((fromDeg % 360) + 360) % 360;
  const toNorm = ((toDeg % 360) + 360) % 360;
  return ((toNorm - fromNorm + 540) % 360) - 180;
}

export function closestProgressOnRoute(
  rawCoords: [number, number][],
  targetLat: number,
  targetLon: number
): number {
  const coords = sanitizeRouteCoords(rawCoords);
  if (coords.length < 2) return 0.5;
  let totalMeters = 0;
  const cumMeters: number[] = [0];
  for (let i = 0; i < coords.length - 1; i++) {
    totalMeters += haversineMeters(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
    cumMeters.push(totalMeters);
  }
  if (totalMeters <= 0) return 0.5;
  let bestIdx = 0;
  let bestDist = Infinity;
  coords.forEach(([lon, lat], i) => {
    const d = haversineMeters(lat, lon, targetLat, targetLon);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  });
  return Math.max(0.12, Math.min(0.88, cumMeters[bestIdx] / totalMeters));
}

export interface RouteInterpolationResult {
  lat: number;
  lon: number;
  headingDeg: number;
  traveledCoords: [number, number][];
  remainingCoords: [number, number][];
  distanceCoveredKm: number;
  totalDistanceKm: number;
  clampedProgress: number;
}

export function interpolateRouteByDistance(
  rawCoords: [number, number][],
  progress: number,
  fallbackHeadingDeg = 180
): RouteInterpolationResult | null {
  const coords = sanitizeRouteCoords(rawCoords);
  if (coords.length === 0) {
    if (Array.isArray(rawCoords) && rawCoords.length >= 1 && Number.isFinite(rawCoords[0][0]) && Number.isFinite(rawCoords[0][1])) {
      const [lon, lat] = rawCoords[0];
      return {
        lat,
        lon,
        headingDeg: fallbackHeadingDeg,
        traveledCoords: [[lon, lat]],
        remainingCoords: [[lon, lat]],
        distanceCoveredKm: 0,
        totalDistanceKm: 0,
        clampedProgress: 0,
      };
    }
    return null;
  }

  if (coords.length === 1) {
    const [lon, lat] = coords[0];
    return {
      lat,
      lon,
      headingDeg: fallbackHeadingDeg,
      traveledCoords: [[lon, lat]],
      remainingCoords: [[lon, lat]],
      distanceCoveredKm: 0,
      totalDistanceKm: 0,
      clampedProgress: Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0)),
    };
  }

  const segLengths: number[] = [];
  let totalMeters = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const d = haversineMeters(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
    segLengths.push(d);
    totalMeters += d;
  }

  const clampedProgress = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  if (totalMeters <= 0) {
    const [lon, lat] = coords[0];
    return {
      lat,
      lon,
      headingDeg: fallbackHeadingDeg,
      traveledCoords: [[lon, lat]],
      remainingCoords: [[lon, lat]],
      distanceCoveredKm: 0,
      totalDistanceKm: 0,
      clampedProgress,
    };
  }

  const targetMeters = clampedProgress * totalMeters;
  let acc = 0;
  let lastValidHeading = fallbackHeadingDeg;

  for (let i = 0; i < segLengths.length; i++) {
    const [lon1, lat1] = coords[i];
    const [lon2, lat2] = coords[i + 1];
    const segBearing = computeBearingDeg(lon1, lat1, lon2, lat2);
    if (segBearing != null) lastValidHeading = segBearing;

    const segLen = segLengths[i];
    if (acc + segLen >= targetMeters || i === segLengths.length - 1) {
      const localT = segLen > 0 ? Math.min(1, Math.max(0, (targetMeters - acc) / segLen)) : 0;
      const lat = lat1 + (lat2 - lat1) * localT;
      const lon = lon1 + (lon2 - lon1) * localT;
      const currentPt: [number, number] = [lon, lat];

      const traveled = coords.slice(0, i + 1);
      const lastTraveled = traveled[traveled.length - 1];
      if (!lastTraveled || haversineMeters(lastTraveled[1], lastTraveled[0], lat, lon) >= 0.25) {
        traveled.push(currentPt);
      }

      const remaining = [currentPt, ...coords.slice(i + 1)];

      return {
        lat,
        lon,
        headingDeg: lastValidHeading,
        traveledCoords: traveled.length >= 2 ? traveled : [coords[0], currentPt],
        remainingCoords: remaining.length >= 2 ? remaining : [currentPt, coords[coords.length - 1]],
        distanceCoveredKm: targetMeters / 1000,
        totalDistanceKm: totalMeters / 1000,
        clampedProgress,
      };
    }
    acc += segLen;
  }

  const last = coords[coords.length - 1];
  return {
    lat: last[1],
    lon: last[0],
    headingDeg: lastValidHeading,
    traveledCoords: coords,
    remainingCoords: [last],
    distanceCoveredKm: totalMeters / 1000,
    totalDistanceKm: totalMeters / 1000,
    clampedProgress: 1,
  };
}

/**
 * Splits a GeoJSON coordinate array into colored segments strictly driven by scenario state transitions.
 */
export function sliceTraveledSegments(
  traveledCoords: [number, number][],
  totalRouteCoords: [number, number][],
  options: {
    rerouteStartProgress?: number | null;
    breachStartProgress?: number | null;
    currentProgress: number;
  }
): RouteTrailSegment[] {
  if (traveledCoords.length < 2) return [];

  const totalGeom = sanitizeRouteCoords(totalRouteCoords);
  if (totalGeom.length < 2) {
    return [{ state: "normal", coords: traveledCoords }];
  }

  let totalMeters = 0;
  for (let i = 0; i < totalGeom.length - 1; i++) {
    totalMeters += haversineMeters(
      totalGeom[i][1],
      totalGeom[i][0],
      totalGeom[i + 1][1],
      totalGeom[i + 1][0]
    );
  }
  if (totalMeters <= 0) return [{ state: "normal", coords: traveledCoords }];

  const getStateAtProgress = (p: number): RouteSegmentState => {
    if (options.breachStartProgress != null && p >= options.breachStartProgress) {
      return "breach";
    }
    if (options.rerouteStartProgress != null && p >= options.rerouteStartProgress) {
      return "charging_reroute";
    }
    return "normal";
  };

  // Sample cumulative distances along traveledCoords relative to totalRouteMeters
  const segments: RouteTrailSegment[] = [];
  let accMeters = 0;

  let activeState = getStateAtProgress(0);
  let activeCoords: [number, number][] = [traveledCoords[0]];

  for (let i = 0; i < traveledCoords.length - 1; i++) {
    const a = traveledCoords[i];
    const b = traveledCoords[i + 1];
    const d = haversineMeters(a[1], a[0], b[1], b[0]);
    const midP = Math.min(options.currentProgress, (accMeters + d * 0.5) / totalMeters);
    const nextState = getStateAtProgress(midP);
    if (nextState !== activeState && activeCoords.length >= 2) {
      segments.push({ state: activeState, coords: activeCoords });
      activeCoords = [a, b];
      activeState = nextState;
    } else {
      activeState = nextState;
      activeCoords.push(b);
    }
    accMeters += d;
  }

  if (activeCoords.length >= 2) {
    segments.push({ state: activeState, coords: activeCoords });
  }
  return segments;
}

export interface ScenarioPlaybackConfig {
  vehicleId: string;
  vehicleLabel: string;
  routeCoords: [number, number][];
  reportedDistanceKm: number;
  drivingDurationMin: number;
  chargeDurationMin: number;
  energyDeliveredKwh: number;
  conservativeEnergyKwh: number;
  initialSocPct: number;
  effectiveCapacityKwh: number;
  reserveFloorPct: number;
  comparisonView: "original" | "disrupted" | "recovery";
  primaryStation?: { id: string; name: string; lat: number; lon: number } | null;
  failedStation?: { id: string; name: string; lat: number; lon: number } | null;
}

export function buildScenarioTimelineDetails(config: ScenarioPlaybackConfig): {
  chargeStopProg: number | null;
  chargeEndProg: number | null;
  breachProg: number | null;
  rerouteStartProg: number | null;
  totalDurationMin: number;
  eventMarkers: RouteEventMarker[];
} {
  const cleanCoords = sanitizeRouteCoords(config.routeCoords);
  const startCoord = cleanCoords[0] ?? [79.084, 21.1484];
  const endCoord = cleanCoords[cleanCoords.length - 1] ?? [79.037, 21.0385];

  const hasChargingEvent =
    config.comparisonView !== "disrupted" &&
    Boolean(config.primaryStation) &&
    config.energyDeliveredKwh > 0 &&
    config.chargeDurationMin > 0;

  const totalSimMin = Math.max(
    1,
    Number(
      (
        Math.max(1, config.drivingDurationMin) +
        (hasChargingEvent ? config.chargeDurationMin : 0)
      ).toFixed(1)
    )
  );

  const chargeFraction = hasChargingEvent
    ? Math.min(0.45, Math.max(0.12, config.chargeDurationMin / totalSimMin))
    : 0;

  const rawStopSpatialProg =
    hasChargingEvent && config.primaryStation
      ? closestProgressOnRoute(cleanCoords, config.primaryStation.lat, config.primaryStation.lon)
      : null;

  // Timeline progress splits into: [0..chargeStopProg] drive to charger, [chargeStopProg..chargeEndProg] charge, [chargeEndProg..1] finish
  const chargeStopProg =
    rawStopSpatialProg != null ? rawStopSpatialProg * (1 - chargeFraction) : null;
  const chargeEndProg =
    chargeStopProg != null ? Math.min(0.95, chargeStopProg + chargeFraction) : null;

  const startKwh = (config.initialSocPct / 100) * config.effectiveCapacityKwh;
  const reserveKwh = (config.reserveFloorPct / 100) * config.effectiveCapacityKwh;

  // Reserve breach check on non-charged leg or disrupted leg
  let breachProg: number | null = null;
  if (!hasChargingEvent && config.conservativeEnergyKwh > 0) {
    if (startKwh > reserveKwh && startKwh - config.conservativeEnergyKwh < reserveKwh) {
      breachProg = Math.max(
        0.05,
        Math.min(0.96, (startKwh - reserveKwh) / config.conservativeEnergyKwh)
      );
    } else if (startKwh <= reserveKwh) {
      breachProg = 0.05;
    }
  } else if (hasChargingEvent && rawStopSpatialProg != null) {
    const preEnergy = config.conservativeEnergyKwh * rawStopSpatialProg;
    if (startKwh - preEnergy < reserveKwh && config.conservativeEnergyKwh > 0) {
      breachProg = Math.max(
        0.05,
        Math.min(
          (chargeStopProg ?? 0.4) - 0.01,
          ((startKwh - reserveKwh) / config.conservativeEnergyKwh) * (1 - chargeFraction)
        )
      );
    }
  }

  const rerouteStartProg =
    config.comparisonView === "recovery" && chargeStopProg != null
      ? Math.max(0.08, chargeStopProg - 0.14)
      : null;

  const events: RouteEventMarker[] = [
    {
      id: "evt-start-depot",
      kind: "start_depot",
      label: "Start Depot (Sitabuldi)",
      lat: startCoord[1],
      lon: startCoord[0],
      progress: 0,
      simulatedTimeMin: 0,
      socPct: Number(config.initialSocPct.toFixed(1)),
      status: "Dispatch origin · Simulation start",
    },
  ];

  if (config.comparisonView !== "original" && config.failedStation) {
    const failProg = closestProgressOnRoute(
      cleanCoords,
      config.failedStation.lat,
      config.failedStation.lon
    );
    events.push({
      id: `evt-outage-${config.failedStation.id}`,
      kind: "simulated_outage",
      label: `Simulated Outage · ${config.failedStation.name}`,
      lat: config.failedStation.lat,
      lon: config.failedStation.lon,
      progress: failProg,
      simulatedTimeMin: Number((totalSimMin * failProg).toFixed(1)),
      socPct: Number(
        Math.max(
          0,
          config.initialSocPct -
            ((config.conservativeEnergyKwh * failProg) / config.effectiveCapacityKwh) * 100
        ).toFixed(1)
      ),
      status: "Station offline (Simulated scenario)",
    });
  }

  if (config.comparisonView === "recovery" && rerouteStartProg != null) {
    const rrPt = interpolateRouteByDistance(cleanCoords, rerouteStartProg);
    if (rrPt) {
      events.push({
        id: "evt-recovery-reroute",
        kind: "recovery_reroute",
        label: `Recovery Reroute → ${config.primaryStation?.name ?? "Backup Hub"}`,
        lat: rrPt.lat,
        lon: rrPt.lon,
        progress: rerouteStartProg,
        simulatedTimeMin: Number((totalSimMin * rerouteStartProg).toFixed(1)),
        socPct: Number(
          Math.max(
            0,
            ((startKwh - config.conservativeEnergyKwh * (rerouteStartProg / (1 - chargeFraction))) /
              config.effectiveCapacityKwh) *
              100
          ).toFixed(1)
        ),
        status: "Diverted away from offline primary station",
      });
    }
  }

  if (hasChargingEvent && config.primaryStation && chargeStopProg != null && rawStopSpatialProg != null) {
    const socAtStop = Number(
      Math.max(
        0,
        ((startKwh - config.conservativeEnergyKwh * rawStopSpatialProg) /
          config.effectiveCapacityKwh) *
          100
      ).toFixed(1)
    );
    events.push({
      id: `evt-charge-${config.primaryStation.id}`,
      kind: "charging_stop",
      label: `Charging Stop · ${config.primaryStation.name}`,
      lat: config.primaryStation.lat,
      lon: config.primaryStation.lon,
      progress: chargeStopProg,
      simulatedTimeMin: Number((totalSimMin * chargeStopProg).toFixed(1)),
      socPct: socAtStop,
      chargeDurationMin: Number(config.chargeDurationMin.toFixed(1)),
      status: `Fast charge +${config.energyDeliveredKwh} kWh (${config.chargeDurationMin} min)`,
    });
  }

  if (breachProg != null) {
    const spatialAtBreach =
      chargeFraction > 0 && chargeStopProg != null
        ? Math.min(1, breachProg / Math.max(0.01, 1 - chargeFraction))
        : breachProg;
    const breachPt = interpolateRouteByDistance(cleanCoords, spatialAtBreach);
    if (breachPt) {
      events.push({
        id: "evt-reserve-breach",
        kind: "reserve_breach",
        label: `Reserve Breach (< ${config.reserveFloorPct}% floor)`,
        lat: breachPt.lat,
        lon: breachPt.lon,
        progress: breachProg,
        simulatedTimeMin: Number((totalSimMin * breachProg).toFixed(1)),
        socPct: Number(config.reserveFloorPct.toFixed(1)),
        status: "Critical SOC floor crossed (Simulated)",
      });
    }
  }

  const endKwh = hasChargingEvent
    ? Math.min(
        config.effectiveCapacityKwh,
        Math.max(0, startKwh + config.energyDeliveredKwh - config.conservativeEnergyKwh)
      )
    : Math.max(0, startKwh - config.conservativeEnergyKwh);
  const endSoc = Number(((endKwh / config.effectiveCapacityKwh) * 100).toFixed(1));

  events.push({
    id: "evt-destination",
    kind: "destination",
    label: "Destination (MIHAN Logistics Park)",
    lat: endCoord[1],
    lon: endCoord[0],
    progress: 1,
    simulatedTimeMin: totalSimMin,
    socPct: endSoc,
    status:
      endSoc >= config.reserveFloorPct
        ? "Arrival complete within reserve"
        : "Arrival below reserve floor",
  });

  return {
    chargeStopProg,
    chargeEndProg,
    breachProg,
    rerouteStartProg,
    totalDurationMin: totalSimMin,
    eventMarkers: events,
  };
}

export function computeScenarioFrameAtProgress(
  config: ScenarioPlaybackConfig,
  progress: number,
  lastHeadingDeg = 180
): ComputedReplayFrame | null {
  const cleanCoords = sanitizeRouteCoords(config.routeCoords);
  if (cleanCoords.length < 2) return null;

  const details = buildScenarioTimelineDetails(config);
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const totalDistanceKm =
    config.reportedDistanceKm > 0
      ? config.reportedDistanceKm
      : (interpolateRouteByDistance(cleanCoords, 1, lastHeadingDeg)?.totalDistanceKm ?? 0);

  let spatialProgress = p;
  let isChargingNow = false;
  let socPct = config.initialSocPct;
  let operationalStatus = "Ready";
  let statusLabel = `Ready at origin (${config.initialSocPct}% initial SOC)`;

  const startKwh = (config.initialSocPct / 100) * config.effectiveCapacityKwh;

  if (details.chargeStopProg != null && details.chargeEndProg != null) {
    const preRatio = details.chargeStopProg / Math.max(0.01, 1 - (details.chargeEndProg - details.chargeStopProg));
    const preEnergy = config.conservativeEnergyKwh * preRatio;
    const postEnergy = config.conservativeEnergyKwh * (1 - preRatio);

    if (p <= 0) {
      spatialProgress = 0;
      socPct = Number(config.initialSocPct.toFixed(1));
      operationalStatus = "Ready";
      statusLabel = `Ready at Sitabuldi (${socPct}% SOC · Simulated)`;
    } else if (p < details.chargeStopProg) {
      const frac = p / Math.max(0.01, details.chargeStopProg);
      spatialProgress = preRatio * frac;
      const curKwh = Math.max(0, startKwh - preEnergy * frac);
      socPct = Number(((curKwh / config.effectiveCapacityKwh) * 100).toFixed(1));
      operationalStatus = socPct < config.reserveFloorPct ? "Reserve Breach" : "En Route";
      statusLabel = `En route to ${config.primaryStation?.name ?? "charger"} (Simulated)`;
    } else if (p <= details.chargeEndProg) {
      spatialProgress = preRatio;
      isChargingNow = true;
      const chargeSpan = Math.max(0.01, details.chargeEndProg - details.chargeStopProg);
      const chargeFrac = (p - details.chargeStopProg) / chargeSpan;
      const curKwh = Math.min(
        config.effectiveCapacityKwh,
        Math.max(0, startKwh - preEnergy + config.energyDeliveredKwh * chargeFrac)
      );
      socPct = Number(((curKwh / config.effectiveCapacityKwh) * 100).toFixed(1));
      const stationLabel = config.primaryStation?.name ?? "Station";
      operationalStatus = `Charging at ${stationLabel}`;
      statusLabel = `Simulated charge at ${stationLabel} (+${Number(
        (config.energyDeliveredKwh * chargeFrac).toFixed(1)
      )} kWh)`;
    } else if (p < 1) {
      const driveSpan = Math.max(0.01, 1 - details.chargeEndProg);
      const afterFrac = (p - details.chargeEndProg) / driveSpan;
      spatialProgress = preRatio + (1 - preRatio) * afterFrac;
      const curKwh = Math.min(
        config.effectiveCapacityKwh,
        Math.max(0, startKwh - preEnergy + config.energyDeliveredKwh - postEnergy * afterFrac)
      );
      socPct = Number(((curKwh / config.effectiveCapacityKwh) * 100).toFixed(1));
      operationalStatus = socPct < config.reserveFloorPct ? "Reserve Breach" : "En Route";
      statusLabel =
        config.comparisonView === "recovery"
          ? `Recovery route to MIHAN after charging at ${config.primaryStation?.name ?? "backup"}`
          : "Continuing to MIHAN Logistics Park (Simulated)";
    } else {
      spatialProgress = 1;
      const curKwh = Math.min(
        config.effectiveCapacityKwh,
        Math.max(0, startKwh + config.energyDeliveredKwh - config.conservativeEnergyKwh)
      );
      socPct = Number(((curKwh / config.effectiveCapacityKwh) * 100).toFixed(1));
      operationalStatus = socPct < config.reserveFloorPct ? "Reserve Breach" : "Completed";
      statusLabel = `Arrived at MIHAN Logistics Park (${socPct}% est. SOC)`;
    }
  } else {
    // Disrupted or direct leg without charging
    spatialProgress = p;
    const curKwh = Math.max(0, startKwh - config.conservativeEnergyKwh * p);
    socPct = Number(((curKwh / config.effectiveCapacityKwh) * 100).toFixed(1));
    if (p <= 0) {
      operationalStatus = "Ready";
      statusLabel = `Ready at Sitabuldi (${socPct}% SOC · Simulated)`;
    } else if (p >= 1) {
      operationalStatus = socPct < config.reserveFloorPct ? "Reserve Breach" : "Completed";
      statusLabel =
        socPct < config.reserveFloorPct
          ? `Simulated Reserve Breach (${socPct}% < ${config.reserveFloorPct}% floor)`
          : `Arrived at MIHAN (${socPct}% est. SOC)`;
    } else if (socPct < config.reserveFloorPct) {
      operationalStatus = "Reserve Breach";
      statusLabel = `Simulated Reserve Breach (< ${config.reserveFloorPct}% floor)`;
    } else {
      operationalStatus = "En Route";
      statusLabel = "En route without charging stop (Simulated)";
    }
  }

  const interp = interpolateRouteByDistance(cleanCoords, spatialProgress, lastHeadingDeg);
  if (!interp) return null;

  const avgDrivingSpeedKmh =
    config.drivingDurationMin > 0 && totalDistanceKm > 0
      ? Number((totalDistanceKm / (config.drivingDurationMin / 60)).toFixed(0))
      : undefined;
  const speedKmh =
    p <= 0 || p >= 1 ? 0 : isChargingNow ? 0 : avgDrivingSpeedKmh;

  const risk: "Low" | "Moderate" | "Critical" =
    socPct < config.reserveFloorPct || config.comparisonView === "disrupted"
      ? "Critical"
      : socPct < config.reserveFloorPct + 8
      ? "Moderate"
      : "Low";

  const traveledSegments = sliceTraveledSegments(interp.traveledCoords, cleanCoords, {
    rerouteStartProgress: details.rerouteStartProg != null && config.comparisonView === "recovery" ? 0.25 : null,
    breachStartProgress: details.breachProg != null ? (spatialProgress >= (details.breachProg / Math.max(0.01, 1 - (details.chargeEndProg != null && details.chargeStopProg != null ? details.chargeEndProg - details.chargeStopProg : 0))) ? undefined : null) : null,
    currentProgress: spatialProgress,
  });

  // Compute breach threshold directly in spatial domain so segments always match SOC color
  const kwhStart = (config.initialSocPct / 100) * config.effectiveCapacityKwh;
  const kwhFloor = (config.reserveFloorPct / 100) * config.effectiveCapacityKwh;
  const spatialBreachThreshold =
    !isChargingNow &&
    details.chargeStopProg == null &&
    config.conservativeEnergyKwh > 0 &&
    kwhStart - config.conservativeEnergyKwh < kwhFloor
      ? Math.max(0, Math.min(1, (kwhStart - kwhFloor) / config.conservativeEnergyKwh))
      : null;

  const accurateSegments = sliceTraveledSegments(interp.traveledCoords, cleanCoords, {
    rerouteStartProgress: config.comparisonView === "recovery" ? 0.22 : null,
    breachStartProgress: spatialBreachThreshold,
    currentProgress: spatialProgress,
  });

  const distanceCoveredKm = Number((totalDistanceKm * spatialProgress).toFixed(2));
  const elapsedTimeMin = Number((details.totalDurationMin * p).toFixed(1));

  return {
    position: {
      lat: interp.lat,
      lon: interp.lon,
      vehicleId: config.vehicleLabel,
      socPct,
      statusLabel,
      headingDeg: Math.round(interp.headingDeg),
      speedKmh,
      isCharging: isChargingNow,
      risk,
      traveledCoords: interp.traveledCoords,
      provenance: "Simulated Replay",
    },
    remainingCoords: interp.remainingCoords,
    traveledSegments: accurateSegments.length ? accurateSegments : traveledSegments,
    distanceCoveredKm,
    totalDistanceKm: Number(totalDistanceKm.toFixed(2)),
    elapsedTimeMin,
    totalDurationMin: details.totalDurationMin,
    operationalStatus,
  };
}

export function sampleTelemetryAlongScenario(
  config: ScenarioPlaybackConfig
): TelemetrySample[] {
  const details = buildScenarioTimelineDetails(config);
  const checkpoints = new Set<number>();
  for (let i = 0; i <= 20; i++) checkpoints.add(Number((i * 0.05).toFixed(2)));
  if (details.chargeStopProg != null) checkpoints.add(Number(details.chargeStopProg.toFixed(3)));
  if (details.chargeEndProg != null) checkpoints.add(Number(details.chargeEndProg.toFixed(3)));
  if (details.breachProg != null) checkpoints.add(Number(details.breachProg.toFixed(3)));

  const sorted = [...checkpoints].sort((a, b) => a - b);
  let heading = 180;
  const samples: TelemetrySample[] = [];
  for (const p of sorted) {
    const frame = computeScenarioFrameAtProgress(config, p, heading);
    if (!frame) continue;
    heading = frame.position.headingDeg ?? heading;
    samples.push({
      progress: p,
      lat: Number(frame.position.lat.toFixed(6)),
      lon: Number(frame.position.lon.toFixed(6)),
      socPct: frame.position.socPct,
      headingDeg: heading,
      statusLabel: frame.operationalStatus,
      elapsedTime: frame.elapsedTimeMin,
      distanceCovered: frame.distanceCoveredKm,
    });
  }
  return samples;
}

export function buildSavedRunSnapshot(
  config: ScenarioPlaybackConfig,
  customLabel?: string
): SavedSimulationRun | null {
  const cleanCoords = sanitizeRouteCoords(config.routeCoords);
  if (cleanCoords.length < 2) return null;
  const details = buildScenarioTimelineDetails(config);
  const samples = sampleTelemetryAlongScenario(config);
  if (!samples.length) return null;

  const scenarioType =
    config.comparisonView === "recovery"
      ? "Recovery"
      : config.comparisonView === "disrupted"
      ? "Disrupted"
      : "Original";

  const defaultLabel =
    scenarioType === "Original"
      ? `Original Plan (${config.primaryStation?.name ?? "Corridor"})`
      : scenarioType === "Disrupted"
      ? `${config.failedStation?.name ?? "Charger"} Outage — Disrupted`
      : `Recovery Reroute — ${config.primaryStation?.name ?? "Backup"}`;

  return {
    runId: `run-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: customLabel || defaultLabel,
    timestamp: new Date().toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }),
    scenarioType,
    routeCoords: cleanCoords,
    eventMarkers: details.eventMarkers,
    simulationDuration: details.totalDurationMin,
    totalDistanceKm:
      config.reportedDistanceKm > 0
        ? Number(config.reportedDistanceKm.toFixed(2))
        : Number(
            (interpolateRouteByDistance(cleanCoords, 1)?.totalDistanceKm ?? 0).toFixed(2)
          ),
    routeIsEstimated: true,
    telemetrySamples: samples,
  };
}

export function computeSavedRunFrameAtProgress(
  run: SavedSimulationRun,
  progress: number,
  vehicleLabel = "Tata Ace EV",
  lastHeadingDeg = 180
): ComputedReplayFrame | null {
  const cleanCoords = sanitizeRouteCoords(run.routeCoords);
  if (cleanCoords.length < 2 || !run.telemetrySamples.length) return null;

  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const interp = interpolateRouteByDistance(cleanCoords, p, lastHeadingDeg);
  if (!interp) return null;

  const samples = run.telemetrySamples;
  let lower = samples[0];
  let upper = samples[samples.length - 1];
  for (let i = 0; i < samples.length - 1; i++) {
    if (p >= samples[i].progress && p <= samples[i + 1].progress) {
      lower = samples[i];
      upper = samples[i + 1];
      break;
    }
  }
  const span = Math.max(1e-6, upper.progress - lower.progress);
  const localT = lower === upper ? 0 : Math.max(0, Math.min(1, (p - lower.progress) / span));

  const socPct = Number((lower.socPct + (upper.socPct - lower.socPct) * localT).toFixed(1));
  const elapsedTimeMin = Number(
    (lower.elapsedTime + (upper.elapsedTime - lower.elapsedTime) * localT).toFixed(1)
  );
  const distanceCoveredKm = Number(
    (lower.distanceCovered + (upper.distanceCovered - lower.distanceCovered) * localT).toFixed(2)
  );
  const statusStr = localT < 0.5 ? lower.statusLabel : upper.statusLabel;
  const isCharging = statusStr.startsWith("Charging at");

  const speedKmh =
    p <= 0 || p >= 1 || isCharging || run.simulationDuration <= 0
      ? 0
      : Number((run.totalDistanceKm / (run.simulationDuration / 60)).toFixed(0));

  const risk: "Low" | "Moderate" | "Critical" =
    socPct < 10 || run.scenarioType === "Disrupted"
      ? "Critical"
      : socPct < 18
      ? "Moderate"
      : "Low";

  const traveledSegments = sliceTraveledSegments(interp.traveledCoords, cleanCoords, {
    rerouteStartProgress: run.scenarioType === "Recovery" ? 0.22 : null,
    breachStartProgress: run.scenarioType === "Disrupted" ? 0.45 : null,
    currentProgress: p,
  });

  return {
    position: {
      lat: interp.lat,
      lon: interp.lon,
      vehicleId: vehicleLabel,
      socPct,
      statusLabel: `${statusStr} · Saved Replay (${run.label})`,
      headingDeg: Math.round(interp.headingDeg),
      speedKmh,
      isCharging,
      risk,
      traveledCoords: interp.traveledCoords,
      provenance: "Simulated Replay",
    },
    remainingCoords: interp.remainingCoords,
    traveledSegments,
    distanceCoveredKm,
    totalDistanceKm: run.totalDistanceKm,
    elapsedTimeMin,
    totalDurationMin: run.simulationDuration,
    operationalStatus: statusStr,
  };
}

export function loadSavedRunsFromStorage(): SavedSimulationRun[] {
  try {
    if (typeof window === "undefined" || !window.localStorage) return [];
    const raw = window.localStorage.getItem(SAVED_RUNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is SavedSimulationRun =>
          Boolean(item) &&
          typeof item.runId === "string" &&
          typeof item.label === "string" &&
          Array.isArray(item.routeCoords) &&
          item.routeCoords.length >= 2 &&
          Array.isArray(item.telemetrySamples) &&
          item.telemetrySamples.length >= 1
      )
      .slice(0, MAX_SAVED_RUNS);
  } catch {
    return [];
  }
}

export function persistSavedRunsToStorage(runs: SavedSimulationRun[]): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      SAVED_RUNS_STORAGE_KEY,
      JSON.stringify(runs.slice(0, MAX_SAVED_RUNS))
    );
  } catch {
    // Ignore storage quota or privacy-mode write restrictions safely
  }
}

/**
 * Compatibility adapter mapping `/ws/ml/monitor/replay/{truck_id}` telemetry events onto
 * `VehicleTrackingPoint` without fabricating missing GPS coordinates.
 */
export function historicalTelemetryToTrackingPoint(record: {
  truck_id: string;
  soc_pct: number | null;
  speed_kmh: number | null;
  charging_status?: string | null;
  lat?: number | null;
  lon?: number | null;
  headingDeg?: number;
}): VehicleTrackingPoint | null {
  if (
    record.lat == null ||
    record.lon == null ||
    !Number.isFinite(record.lat) ||
    !Number.isFinite(record.lon)
  ) {
    return null;
  }
  const soc = record.soc_pct != null && Number.isFinite(record.soc_pct) ? record.soc_pct : 0;
  const isCharging = String(record.charging_status || "").toLowerCase().includes("charg");
  return {
    lat: record.lat,
    lon: record.lon,
    vehicleId: `Truck ${record.truck_id}`,
    socPct: Number(soc.toFixed(1)),
    statusLabel: `Historical Replay · Truck ${record.truck_id}`,
    headingDeg: record.headingDeg,
    speedKmh:
      record.speed_kmh != null && Number.isFinite(record.speed_kmh)
        ? Number(record.speed_kmh.toFixed(0))
        : undefined,
    isCharging,
    risk: soc < 15 ? "Critical" : soc < 25 ? "Moderate" : "Low",
    provenance: "Historical Replay",
  };
}

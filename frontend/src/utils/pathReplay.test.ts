import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSavedRunSnapshot,
  buildScenarioTimelineDetails,
  computeBearingDeg,
  computeSavedRunFrameAtProgress,
  computeScenarioFrameAtProgress,
  historicalTelemetryToTrackingPoint,
  interpolateRouteByDistance,
  loadSavedRunsFromStorage,
  sanitizeRouteCoords,
  shortestAngleDelta,
} from "./pathReplay.ts";

test("computeBearingDeg handles GeoJSON [lon, lat] and shortestAngleDelta handles 359->0 wraparound", () => {
  const north = computeBearingDeg(79.08, 21.1, 79.08, 21.2);
  assert.ok(north !== null && Math.abs(north - 0) < 0.5);

  const east = computeBearingDeg(79.08, 21.1, 79.18, 21.1);
  assert.ok(east !== null && Math.abs(east - 90) < 0.5);

  assert.equal(shortestAngleDelta(359, 0), 1);
  assert.equal(shortestAngleDelta(1, 359), -2);
  assert.equal(computeBearingDeg(79.08, 21.1, 79.08, 21.1), null);
});

test("interpolateRouteByDistance collapses duplicates and safely handles degenerate routes", () => {
  assert.equal(interpolateRouteByDistance([], 0.5), null);
  const single = interpolateRouteByDistance([[79.084, 21.1484]], 0.5);
  assert.ok(single && single.lat === 21.1484 && single.lon === 79.084);

  const sanitized = sanitizeRouteCoords([
    [79.084, 21.1484],
    [79.084, 21.1484], // exact duplicate
    [79.0655, 21.0706],
    [79.037, 21.0385],
  ]);
  assert.equal(sanitized.length, 3);

  const mid = interpolateRouteByDistance(sanitized, 0.5);
  assert.ok(mid);
  assert.ok(mid.traveledCoords.length >= 2);
  assert.ok(mid.remainingCoords.length >= 2);
  assert.ok(mid.distanceCoveredKm > 0 && mid.distanceCoveredKm < mid.totalDistanceKm);
});

test("computeScenarioFrameAtProgress and saved run replay preserve charging and breach states cleanly", () => {
  const routeCoords: [number, number][] = [
    [79.084, 21.1484],
    [79.0655, 21.0706],
    [79.037, 21.0385],
  ];
  const cfg = {
    vehicleId: "EV-07",
    vehicleLabel: "Tata Ace EV",
    routeCoords,
    reportedDistanceKm: 18.95,
    drivingDurationMin: 35.5,
    chargeDurationMin: 19.2,
    energyDeliveredKwh: 8.64,
    conservativeEnergyKwh: 4.2,
    initialSocPct: 31,
    effectiveCapacityKwh: 21.6,
    reserveFloorPct: 10,
    comparisonView: "recovery" as const,
    primaryStation: { id: "CS-04", name: "Civil Lines Depot", lat: 21.1538, lon: 79.0706 },
    failedStation: { id: "CS-09", name: "Wardha Road", lat: 21.0706, lon: 79.0655 },
  };

  const timeline = buildScenarioTimelineDetails(cfg);
  assert.ok(timeline.eventMarkers.some((e) => e.kind === "charging_stop"));
  assert.ok(timeline.eventMarkers.some((e) => e.kind === "simulated_outage"));

  const startFrame = computeScenarioFrameAtProgress(cfg, 0);
  const midChargeFrame = computeScenarioFrameAtProgress(
    cfg,
    ((timeline.chargeStopProg ?? 0.3) + (timeline.chargeEndProg ?? 0.5)) / 2
  );
  const endFrame = computeScenarioFrameAtProgress(cfg, 1);
  assert.ok(startFrame && midChargeFrame && endFrame);
  assert.equal(startFrame.operationalStatus, "Ready");
  assert.equal(midChargeFrame.position.isCharging, true);
  assert.equal(endFrame.operationalStatus, "Completed");
  assert.ok(endFrame.position.socPct > startFrame.position.socPct);

  const snapshot = buildSavedRunSnapshot(cfg);
  assert.ok(snapshot);
  assert.equal(snapshot.scenarioType, "Recovery");
  const replayMid = computeSavedRunFrameAtProgress(snapshot, 0.5);
  assert.ok(replayMid && replayMid.position.provenance === "Simulated Replay");
});

test("historical adapter rejects missing GPS coords and localStorage handles unavailable env safely", () => {
  assert.equal(
    historicalTelemetryToTrackingPoint({ truck_id: "A", soc_pct: 46, speed_kmh: 62 }),
    null
  );
  const withGps = historicalTelemetryToTrackingPoint({
    truck_id: "A",
    soc_pct: 46,
    speed_kmh: 62,
    lat: 21.1,
    lon: 79.06,
  });
  assert.ok(withGps && withGps.provenance === "Historical Replay" && withGps.speedKmh === 62);
  assert.deepEqual(loadSavedRunsFromStorage(), []);
});

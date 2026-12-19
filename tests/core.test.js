import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { buildChargingSchedule } from "../src/administrator/services/scheduler.js";
import { estimateChargeDuration } from "../src/shared/services/durationModel.js";
import { getEnergyEstimator } from "../src/shared/services/energyAdapter.js";
import { evaluateBatteryFeasibility } from "../src/shared/services/feasibility.js";
import { normalizeConnectorName, normalizeOcmPoi } from "../src/shared/services/normalizer.js";
import { applyOcpiLocationsPayload } from "../src/shared/services/ocpiAdapter.js";
import { buildFallbackMatrix, buildFallbackRoutes } from "../src/shared/services/orsClient.js";
import { computeTspStopOrder } from "../src/shared/services/routeGraph.js";
import { matchChargersAlongRoute } from "../src/shared/services/spatialMatcher.js";

function makeCharger(id, lon, lat, powerKw = 60, quantity = 1, operator = "OpA") {
  return {
    id,
    name: `Station ${id}`,
    operator,
    location: { lat, lon },
    connectors: [{ type: "CCS2", raw_type: "CCS2", power_kw: powerKw, current_type: "DC", quantity }],
    max_power_kw: powerKw,
    total_points: quantity,
    operational_status: "operational",
    live_availability_status: "unknown",
    available_connectors_live: null,
    availability_source: "ocm_static_listing",
  };
}

test("connector normalization and data honesty guardrail", () => {
  assert.equal(normalizeConnectorName("CCS (Type 2)"), "CCS2");
  assert.equal(normalizeConnectorName("Type 2 (Socket Only)"), "Type2");

  const ch = normalizeOcmPoi({
    ID: 999,
    AddressInfo: { Title: "Compact Hub", Latitude: 28.61, Longitude: 77.21 },
    StatusTypeID: 50,
    Connections: [{ ConnectionTypeID: 33, PowerKW: 60, Quantity: 2 }],
  });
  assert.equal(ch.operational_status, "operational");
  assert.equal(ch.live_availability_status, "unknown");
  assert.equal(ch.availability_source, "ocm_static_listing");
  assert.equal(ch.connectors[0].type, "CCS2");
  assert.equal(ch.connectors[0].raw_type, "CCS2");
});

test("spatial matching filters corridor and orders along route", () => {
  const route = [
    [77.2, 28.61],
    [77.35, 28.61],
  ];
  const s1 = makeCharger("s1", 77.22, 28.615);
  const s2 = makeCharger("s2", 77.3, 28.612);
  const far = makeCharger("far", 77.25, 28.72);

  const { routeLengthKm, matches } = matchChargersAlongRoute(route, [s2, far, s1], 3.0);
  assert.ok(routeLengthKm > 10);
  assert.deepEqual(
    matches.map((m) => m.charger.id),
    ["s1", "s2"]
  );
});

test("duration model applies CC-CV taper above 80% SOC", () => {
  const conn = { type: "CCS2", power_kw: 100, current_type: "DC", quantity: 1 };
  const low = estimateChargeDuration({
    batteryCapacityKwh: 60,
    currentSocPct: 60,
    targetSocPct: 80,
    connector: conn,
    maxDcPowerKw: 50,
    maxAcPowerKw: 11,
    plugInOverheadMin: 0,
  });
  const high = estimateChargeDuration({
    batteryCapacityKwh: 60,
    currentSocPct: 80,
    targetSocPct: 100,
    connector: conn,
    maxDcPowerKw: 50,
    maxAcPowerKw: 11,
    plugInOverheadMin: 0,
  });
  assert.equal(low.effectivePowerKw, 50);
  assert.ok(high.estimatedDurationMin > low.estimatedDurationMin);
});

test("scheduler prevents overlapping bookings and spills to backup", () => {
  const s1 = makeCharger("s1", 77.22, 28.61, 60, 1, "OpA");
  const s2 = makeCharger("s2", 77.23, 28.61, 60, 1, "OpB");

  const res = buildChargingSchedule(
    {
      jobs: [
        {
          job_id: "j1",
          vehicle_id: "EV-1",
          arrival_time: "2026-12-19T09:00:00Z",
          latest_departure_time: "2026-12-19T10:00:00Z",
          current_soc_pct: 40,
          target_soc_pct: 80,
          battery_capacity_kwh: 60,
          max_dc_power_kw: 60,
          supported_connectors: ["CCS2"],
          priority: 1,
          candidate_station_ids: ["s1", "s2"],
        },
        {
          job_id: "j2",
          vehicle_id: "EV-2",
          arrival_time: "2026-12-19T09:00:00Z",
          latest_departure_time: "2026-12-19T10:00:00Z",
          current_soc_pct: 40,
          target_soc_pct: 80,
          battery_capacity_kwh: 60,
          max_dc_power_kw: 60,
          supported_connectors: ["CCS2"],
          priority: 2,
          candidate_station_ids: ["s1", "s2"],
        },
      ],
      allow_backup_reassignment: true,
    },
    { s1, s2 }
  );

  assert.equal(res.scheduled_sessions.length, 2);
  assert.equal(res.conflicts_prevented, 1);
  const byJob = Object.fromEntries(res.scheduled_sessions.map((s) => [s.job_id, s]));
  assert.equal(byJob.j1.station_id, "s1");
  assert.equal(byJob.j2.station_id, "s2");
  assert.equal(byJob.j2.used_backup_station, true);
});

test("OCPI enrichment marks verified live status", () => {
  const s1 = makeCharger("ocm-1001", 77.2167, 28.6315);
  const { chargers, matched } = applyOcpiLocationsPayload([s1], [
    {
      id: "1001",
      coordinates: { latitude: "28.6315", longitude: "77.2167" },
      last_updated: "2026-12-19T06:00:00Z",
      evses: [{ status: "AVAILABLE" }, { status: "CHARGING" }],
    },
  ]);
  assert.equal(matched, 1);
  assert.equal(chargers[0].availability_source, "ocpi_live");
  assert.equal(chargers[0].live_availability_status, "available");
  assert.equal(chargers[0].available_connectors_live, 1);
});

test("fallback routes, matrix TSP order, energy fallback, and feasibility", () => {
  const routes = buildFallbackRoutes(
    [
      [77.2167, 28.6315],
      [77.3261, 28.5708],
    ],
    "driving-car",
    3
  );
  assert.equal(routes.length, 3);

  const locs = [
    { id: "A", lon: 77.2, lat: 28.61 },
    { id: "B", lon: 77.35, lat: 28.61 },
    { id: "C", lon: 77.25, lat: 28.61 },
  ];
  const { distanceMatrixKm, durationMatrixMin } = buildFallbackMatrix(
    locs.map((l) => [l.lon, l.lat]),
    "driving-car"
  );
  const tsp = computeTspStopOrder(locs, distanceMatrixKm, durationMatrixMin, false);
  assert.deepEqual(tsp.order_ids, ["A", "C", "B"]);

  const v = {
    battery_capacity_kwh: 60,
    current_soc_pct: 35,
    min_reserve_soc_pct: 15,
    max_payload_kg: 1000,
    consumption_kwh_per_km: 0.25,
  };
  const empty = getEnergyEstimator().estimateKwh({ vehicle: v, distanceKm: 40, payloadKg: 0 });
  const heavy = getEnergyEstimator().estimateKwh({
    vehicle: v,
    distanceKm: 40,
    payloadKg: 1000,
    trafficFactor: 1.2,
  });
  assert.ok(heavy.energyKwh > empty.energyKwh);

  const prev = evaluateBatteryFeasibility({ vehicle: v, energyKwh: 9, hasReachableCharger: true });
  assert.equal(prev.needsPreventiveCharging, true);
  assert.equal(prev.needsMandatoryCharging, false);

  const unverified = evaluateBatteryFeasibility({
    vehicle: v,
    energyKwh: 5,
    conservativeEnergyKwh: 7,
    withinTrainingRange: false,
    hasReachableCharger: true,
  });
  assert.equal(unverified.isBatteryFeasible, false);
  assert.equal(unverified.predictionVerified, false);
});

test("energyAdapter queries EVora conformal ML and falls back safely when offline", async () => {
  const mockServer = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/energy/predict/conformal") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          physics_energy_kwh: 8.1,
          expected_energy_kwh: 8.95,
          conservative_energy_kwh: 10.42,
          energy_margin_kwh: 1.47,
          prediction_source: "hybrid_physics_residual_conformal",
          provenance_label: "Trained ML + Conformal Calibration",
          within_training_range: true,
          vehicle_adaptation_status: "kalman_adapted",
          warnings: [],
        })
      );
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const mlUrl = `http://127.0.0.1:${mockServer.address().port}`;

  try {
    const est = getEnergyEstimator({ mlServiceUrl: mlUrl, mlEnabled: true, mlAdvancedMode: true });
    const mlOut = await est.estimateKwhAsync({
      vehicle: { vehicle_id: "EV-1", battery_capacity_kwh: 60, max_payload_kg: 1000, current_soc_pct: 70 },
      distanceKm: 35,
      payloadKg: 400,
    });
    assert.equal(mlOut.source, "member3_ml");
    assert.equal(mlOut.energyKwh, 8.95);
    assert.equal(mlOut.conservativeEnergyKwh, 10.42);
    assert.equal(mlOut.provenanceLabel, "Trained ML + Conformal Calibration");
    assert.equal(mlOut.withinTrainingRange, true);
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }

  const offlineEst = getEnergyEstimator({ mlServiceUrl: mlUrl, mlEnabled: true, mlAdvancedMode: true });
  const fbOut = await offlineEst.estimateKwhAsync({
    vehicle: { vehicle_id: "EV-1", battery_capacity_kwh: 60, max_payload_kg: 1000, consumption_kwh_per_km: 0.22 },
    distanceKm: 35,
    payloadKg: 400,
  });
  assert.equal(fbOut.source, "mathematical_fallback");
  assert.ok(fbOut.energyKwh > 0);
  assert.ok(fbOut.warnings.length >= 1);
});

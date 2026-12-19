import { Router } from "express";
import { settings } from "../shared/config.js";
import { repositories } from "../shared/db/repositories.js";
import { callMlService } from "../shared/services/energyAdapter.js";
import { geocoder, GeocoderError } from "../shared/services/geocoder.js";
import { ocmClient } from "../shared/services/ocmClient.js";
import { optimizeFleet } from "./services/fleetOptimizer.js";
import { evaluateCandidateRoutes } from "./services/reliability.js";
import { replanFleetAfterOutage, simulateOutage } from "./services/resilience.js";
import { buildChargingSchedule } from "./services/scheduler.js";

export const administratorRouter = Router();

function handleError(res, err) {
  const status = err.status || (err instanceof GeocoderError ? 400 : 500);
  return res.status(status).json({ detail: err.message || "Internal server error" });
}

// POST /charging/schedule
administratorRouter.post("/charging/schedule", async (req, res) => {
  try {
    const payload = req.body || {};
    if (!Array.isArray(payload.jobs) || !payload.jobs.length) {
      return res.status(422).json({ detail: "jobs must be a non-empty array." });
    }
    const stationLookup = {};
    for (const ch of payload.station_catalog || []) {
      stationLookup[ch.id] = ch;
    }
    const missingIds = [
      ...new Set(
        payload.jobs
          .flatMap((j) => j.candidate_station_ids || [])
          .filter((sid) => !stationLookup[sid])
      ),
    ];
    if (missingIds.length) {
      Object.assign(stationLookup, ocmClient.getCachedStationsByIds(missingIds));
    }
    const result = buildChargingSchedule(payload, stationLookup);
    await repositories.chargingSchedules.save(result, "standalone");
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /routes/reliability
administratorRouter.post("/routes/reliability", async (req, res) => {
  try {
    const {
      vehicle,
      origin,
      destination,
      payload_kg = 0,
      deadline_min = null,
      traffic_factor = 1.0,
      profile = "driving-car",
      max_alternatives = 3,
      corridor_km = 5.0,
      exclude_station_ids = [],
    } = req.body || {};

    const oRes = await geocoder.resolve(origin);
    const dRes = await geocoder.resolve(destination);
    const { evaluations, recommendedRouteId, energySource, warnings } =
      await evaluateCandidateRoutes({
        vehicle,
        origin: oRes.resolved,
        destination: dRes.resolved,
        payloadKg: payload_kg,
        deadlineMin: deadline_min,
        trafficFactor: traffic_factor,
        profile,
        maxAlternatives: max_alternatives,
        corridorKm: corridor_km,
        excludeStationIds: exclude_station_ids,
      });

    return res.json({
      vehicle_id: vehicle.vehicle_id,
      energy_source: energySource,
      recommended_route_id: recommendedRouteId,
      route_evaluations: evaluations,
      warnings: [...new Set([...oRes.warnings, ...dRes.warnings, ...warnings])],
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /fleet/optimize
administratorRouter.post("/fleet/optimize", async (req, res) => {
  try {
    const payload = req.body || {};
    const result = await optimizeFleet(payload);
    await repositories.fleetPlans.save("optimize", payload, result);
    if (result.charging_schedule) {
      await repositories.chargingSchedules.save(result.charging_schedule, "fleet_optimize");
    }
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /resilience/simulate
administratorRouter.post("/resilience/simulate", async (req, res) => {
  try {
    const payload = req.body || {};
    const result = await simulateOutage(payload);
    await repositories.fleetPlans.save("simulate_outage", payload, result);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /fleet/replan
administratorRouter.post("/fleet/replan", async (req, res) => {
  try {
    const payload = req.body || {};
    const result = await replanFleetAfterOutage(payload);
    await repositories.fleetPlans.save("replan", payload, result);
    if (result.updated_charging_schedule) {
      await repositories.chargingSchedules.save(result.updated_charging_schedule, "fleet_replan");
    }
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// ==================== MongoDB Persistence: Fleet, Orders, Plans & Incidents ====================

administratorRouter.get("/vehicles", async (_req, res) => {
  const vehicles = await repositories.vehicles.list();
  return res.json({ count: vehicles.length, vehicles, storage: repositories.status() });
});

administratorRouter.post("/vehicles", async (req, res) => {
  const v = req.body || {};
  if (!v.vehicle_id) return res.status(422).json({ detail: "vehicle_id is required." });
  const saved = await repositories.vehicles.upsert(v);
  return res.status(201).json({ vehicle: saved, storage: repositories.status() });
});

administratorRouter.delete("/vehicles/:vehicleId", async (req, res) => {
  const out = await repositories.vehicles.remove(req.params.vehicleId);
  return res.json({ deleted: out.deletedCount > 0, vehicle_id: req.params.vehicleId });
});

administratorRouter.get("/orders", async (req, res) => {
  const filter = req.query.vehicle_id ? { assigned_vehicle_id: String(req.query.vehicle_id) } : {};
  const orders = await repositories.orders.list(filter);
  return res.json({ count: orders.length, orders, storage: repositories.status() });
});

administratorRouter.post("/orders", async (req, res) => {
  const o = req.body || {};
  if (!o.order_id) return res.status(422).json({ detail: "order_id is required." });
  const saved = await repositories.orders.upsert(o);
  return res.status(201).json({ order: saved, storage: repositories.status() });
});

administratorRouter.delete("/orders/:orderId", async (req, res) => {
  const out = await repositories.orders.remove(req.params.orderId);
  return res.json({ deleted: out.deletedCount > 0, order_id: req.params.orderId });
});

administratorRouter.get("/fleet/plans", async (req, res) => {
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || "25"), 10) || 25, 1), 100);
  const plans = await repositories.fleetPlans.list(limit);
  return res.json({ count: plans.length, plans, storage: repositories.status() });
});

administratorRouter.get("/charging/schedules", async (req, res) => {
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || "25"), 10) || 25, 1), 100);
  const schedules = await repositories.chargingSchedules.list(limit);
  return res.json({ count: schedules.length, schedules, storage: repositories.status() });
});

administratorRouter.get("/incidents", async (req, res) => {
  const filter = req.query.status ? { status: String(req.query.status) } : {};
  const incidents = await repositories.incidents.list(filter);
  return res.json({ count: incidents.length, incidents, storage: repositories.status() });
});

administratorRouter.patch("/incidents/:incidentId", async (req, res) => {
  const { status = "resolved", resolution_note = null } = req.body || {};
  const updated = await repositories.incidents.updateStatus(
    req.params.incidentId,
    status,
    resolution_note
  );
  if (!updated) return res.status(404).json({ detail: "Incident not found." });
  return res.json({ incident: updated, storage: repositories.status() });
});

administratorRouter.get("/telemetry", async (_req, res) => {
  const logs = await repositories.telemetryLogs.listByVehicle(null, 100);
  return res.json({ count: logs.length, telemetry: logs, storage: repositories.status() });
});

administratorRouter.get("/telemetry/:vehicleId", async (req, res) => {
  const logs = await repositories.telemetryLogs.listByVehicle(req.params.vehicleId, 50);
  return res.json({
    vehicle_id: req.params.vehicleId,
    count: logs.length,
    telemetry: logs,
    storage: repositories.status(),
  });
});

// ==================== Member 3: EVora Advanced ML Bridge ====================

// GET /ml/status
administratorRouter.get("/ml/status", async (_req, res) => {
  if (!settings.mlEnabled) {
    return res.json({
      ml_service_reachable: false,
      ml_enabled: false,
      fallback_active: true,
      ml_service_url: settings.mlServiceUrl,
      detail: "ML_ENABLED=false; using mathematical_fallback.",
    });
  }
  try {
    const mlRes = await callMlService("/ml/advanced/status", { method: "GET" });
    if (mlRes.ok && mlRes.data) {
      return res.json({
        ml_service_reachable: true,
        ml_enabled: true,
        fallback_active: false,
        ml_service_url: settings.mlServiceUrl,
        ...mlRes.data,
      });
    }
    return res.json({
      ml_service_reachable: false,
      ml_enabled: true,
      fallback_active: true,
      ml_service_url: settings.mlServiceUrl,
      upstream_status: mlRes.status,
    });
  } catch (err) {
    return res.json({
      ml_service_reachable: false,
      ml_enabled: true,
      fallback_active: true,
      ml_service_url: settings.mlServiceUrl,
      detail: `ML service unreachable (${err.message}); mathematical_fallback is active.`,
    });
  }
});

async function proxyMlPost(path, body, res) {
  if (!settings.mlEnabled) {
    return res.status(503).json({
      detail: "ML_ENABLED=false in backend configuration.",
      ml_service_url: settings.mlServiceUrl,
    });
  }
  try {
    const mlRes = await callMlService(path, { method: "POST", body });
    return res.status(mlRes.status).json(mlRes.data);
  } catch (err) {
    return res.status(503).json({
      detail: `EVora ML service (${settings.mlServiceUrl}) is unreachable: ${err.message}`,
    });
  }
}

// POST /battery/aging/predict
administratorRouter.post("/battery/aging/predict", (req, res) =>
  proxyMlPost("/battery/aging/predict", req.body || {}, res)
);

// POST /fleet/tco/evaluate
administratorRouter.post("/fleet/tco/evaluate", (req, res) =>
  proxyMlPost("/fleet/tco/evaluate", req.body || {}, res)
);

// POST /vehicle-adaptation/update
administratorRouter.post("/vehicle-adaptation/update", async (req, res) => {
  const body = req.body || {};
  await repositories.telemetryLogs.record({
    vehicle_id: body.vehicle_id || "EV-FLEET-01",
    event_type: "completed_trip_adaptation",
    ...body,
  });
  return proxyMlPost("/vehicle-adaptation/update", body, res);
});

// POST /battery/analyze (proxies ML service, or falls back to local capacity calculation)
administratorRouter.post("/battery/analyze", async (req, res) => {
  const body = req.body || {};
  if (settings.mlEnabled) {
    try {
      const mlRes = await callMlService("/battery/analyze", { method: "POST", body });
      if (mlRes.ok && mlRes.data) {
        return res.json(mlRes.data);
      }
    } catch {
      // Fall back to deterministic capacity calculation
    }
  }
  const nominal = Number(body.nominal_capacity_kwh ?? 60);
  const usableRatio = Number(body.usable_capacity_ratio ?? 0.92);
  const soh = body.measured_soh_pct != null ? Number(body.measured_soh_pct) : 100;
  const currentSoc = Number(body.current_soc_pct ?? 50);
  const reserveSoc = Number(body.reserve_soc_pct ?? 15);
  const effectiveUsableKwh = Number((nominal * usableRatio * (soh / 100)).toFixed(2));
  const remainingKwh = Number((effectiveUsableKwh * (currentSoc / 100)).toFixed(2));
  const usableAboveReserveKwh = Number(
    (effectiveUsableKwh * Math.max(0, currentSoc - reserveSoc) / 100).toFixed(2)
  );
  return res.json({
    vehicle_id: body.vehicle_id || "EV-001",
    model_name: body.model_name || "Fleet EV",
    nominal_capacity_kwh: nominal,
    effective_usable_capacity_kwh: effectiveUsableKwh,
    remaining_energy_kwh: remainingKwh,
    usable_above_reserve_kwh: usableAboveReserveKwh,
    current_soc_pct: currentSoc,
    reserve_soc_pct: reserveSoc,
    measured_soh_pct: body.measured_soh_pct ?? null,
    source: "local_mathematical_fallback",
  });
});

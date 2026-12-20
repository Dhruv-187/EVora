import { Router } from "express";
import { settings } from "../shared/config.js";
import {
  approveContinuityState,
  getContinuityState,
  resetContinuityState,
  scanContinuityCustody,
} from "../shared/services/continuityStore.js";
import { callMlService } from "../shared/services/energyAdapter.js";
import { geocoder, GeocoderError } from "../shared/services/geocoder.js";
import { getActiveFailedStationIds, resetIncidents } from "../shared/services/incidentStore.js";
import {
  addDriver,
  listDrivers,
  resetDrivers,
  updateDriver,
} from "../shared/services/driversStore.js";
import { ocmClient } from "../shared/services/ocmClient.js";
import { evaluateContinuity } from "./services/continuityService.js";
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
administratorRouter.post("/charging/schedule", (req, res) => {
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
    return res.json(buildChargingSchedule(payload, stationLookup));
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
      station_catalog = [],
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
        stationCatalog: station_catalog,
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
    const result = await optimizeFleet(req.body || {});
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /resilience/simulate
administratorRouter.post("/resilience/simulate", async (req, res) => {
  try {
    const body = req.body || {};
    const failedIds =
      Array.isArray(body.failed_station_ids) && body.failed_station_ids.length
        ? body.failed_station_ids
        : getActiveFailedStationIds();
    const result = await simulateOutage({ ...body, failed_station_ids: failedIds });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /fleet/replan
administratorRouter.post("/fleet/replan", async (req, res) => {
  try {
    const body = req.body || {};
    const failedIds =
      Array.isArray(body.failed_station_ids) && body.failed_station_ids.length
        ? body.failed_station_ids
        : getActiveFailedStationIds();
    const result = await replanFleetAfterOutage({ ...body, failed_station_ids: failedIds });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// GET /continuity/state
administratorRouter.get("/continuity/state", (_req, res) => {
  try {
    return res.json(getContinuityState());
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /continuity/evaluate
administratorRouter.post("/continuity/evaluate", (req, res) => {
  try {
    const body = req.body || {};
    const resEval = evaluateContinuity({
      queue: body.queue != null ? Number(body.queue) : undefined,
      soc: body.soc != null ? Number(body.soc) : undefined,
      weight: body.weight != null ? Number(body.weight) : undefined,
      energyFactor: body.energyFactor != null ? Number(body.energyFactor) : undefined,
    });
    if (!resEval.valid) {
      return res.status(422).json({ detail: "Scenario parameters out of valid range." });
    }
    return res.json(resEval);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /continuity/approve
administratorRouter.post("/continuity/approve", (req, res) => {
  try {
    const updated = approveContinuityState(req.body || {});
    return res.json(updated);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /continuity/custody/scan
administratorRouter.post("/continuity/custody/scan", (req, res) => {
  try {
    const updated = scanContinuityCustody(req.body || {});
    return res.json(updated);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /continuity/reset
administratorRouter.post("/continuity/reset", (_req, res) => {
  try {
    resetIncidents();
    return res.json(resetContinuityState());
  } catch (err) {
    return handleError(res, err);
  }
});

// ==================== Driver Management & Fleet Assignment ====================

// GET /drivers
administratorRouter.get("/drivers", (_req, res) => {
  try {
    return res.json(listDrivers());
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /drivers
administratorRouter.post("/drivers", (req, res) => {
  try {
    const result = addDriver(req.body || {});
    return res.status(201).json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// PATCH /drivers/:driverId
administratorRouter.patch("/drivers/:driverId", (req, res) => {
  try {
    const result = updateDriver(req.params.driverId, req.body || {});
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// PUT /drivers/:driverId/assign-vehicle
administratorRouter.put("/drivers/:driverId/assign-vehicle", (req, res) => {
  try {
    const result = updateDriver(req.params.driverId, {
      assigned_vehicle_id: req.body?.assigned_vehicle_id ?? req.body?.vehicle_id ?? null,
    });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /drivers/reset
administratorRouter.post("/drivers/reset", (_req, res) => {
  try {
    return res.json(resetDrivers());
  } catch (err) {
    return handleError(res, err);
  }
});

// ==================== EVora Unified Advanced Hybrid ML Bridge (:8003) ====================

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
      detail: `ML service unreachable (${err.message}); fallback active.`,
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
administratorRouter.post("/vehicle-adaptation/update", (req, res) =>
  proxyMlPost("/vehicle-adaptation/update", req.body || {}, res)
);

// POST /battery/analyze (proxies ML service, or falls back to deterministic capacity calculation)
administratorRouter.post("/battery/analyze", async (req, res) => {
  const body = req.body || {};
  if (settings.mlEnabled) {
    try {
      const mlRes = await callMlService("/battery/analyze", { method: "POST", body });
      if (mlRes.ok && mlRes.data) {
        return res.json({
          ...mlRes.data,
          effective_usable_capacity_kwh:
            mlRes.data.effective_usable_capacity_kwh ??
            mlRes.data.current_full_usable_capacity_kwh,
        });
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
    ((effectiveUsableKwh * Math.max(0, currentSoc - reserveSoc)) / 100).toFixed(2)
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

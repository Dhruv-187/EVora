import { Router } from "express";
import { settings } from "../shared/config.js";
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
    const result = await optimizeFleet(req.body || {});
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /resilience/simulate
administratorRouter.post("/resilience/simulate", async (req, res) => {
  try {
    const result = await simulateOutage(req.body || {});
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /fleet/replan
administratorRouter.post("/fleet/replan", async (req, res) => {
  try {
    const result = await replanFleetAfterOutage(req.body || {});
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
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
administratorRouter.post("/vehicle-adaptation/update", (req, res) =>
  proxyMlPost("/vehicle-adaptation/update", req.body || {}, res)
);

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

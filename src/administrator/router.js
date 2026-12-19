import { Router } from "express";
import { geocoder, GeocoderError } from "../../shared/services/geocoder.js";
import { ocmClient } from "../../shared/services/ocmClient.js";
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

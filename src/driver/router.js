import { Router } from "express";
import { buildChargingSchedule } from "../administrator/services/scheduler.js";
import { getEnergyEstimator } from "../shared/services/energyAdapter.js";
import { evaluateBatteryFeasibility } from "../shared/services/feasibility.js";
import { geocoder, GeocoderError } from "./shared-bridge.js";
import { filterCompatibleConnectors } from "../shared/services/normalizer.js";
import { ocmClient } from "../shared/services/ocmClient.js";
import { getLiveProvider } from "../shared/services/ocpiAdapter.js";
import {
  applyIncidentOverlays,
  getActiveFailedStationIds,
  getActiveIncidents,
  recordIncident,
  resetIncidents,
  resolveIncident,
} from "../shared/services/incidentStore.js";
import {
  endDriverShift,
  setDriverDutyStatus,
  startDriverShift,
} from "../shared/services/driversStore.js";
import { orsClient } from "../shared/services/orsClient.js";
import { computeTspStopOrder } from "../shared/services/routeGraph.js";
import { calculateChargerDetour } from "./services/detour.js";
import { analyzeRouteChargers } from "./services/routeCharging.js";

export const driverRouter = Router();

function parseBbox(rawBbox) {
  const parts = String(rawBbox)
    .split(",")
    .map((p) => p.trim());
  if (parts.length !== 4) {
    const err = new Error("bbox must have 4 comma-separated numbers: min_lon,min_lat,max_lon,max_lat");
    err.status = 400;
    throw err;
  }
  const nums = parts.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) {
    const err = new Error("bbox values must be numeric.");
    err.status = 400;
    throw err;
  }
  const [minLon, minLat, maxLon, maxLat] = nums;
  if (minLon >= maxLon || minLat >= maxLat) {
    const err = new Error("bbox min values must be less than max values.");
    err.status = 400;
    throw err;
  }
  return nums;
}

function handleError(res, err) {
  const status = err.status || (err instanceof GeocoderError ? 400 : 500);
  return res.status(status).json({ detail: err.message || "Internal server error" });
}

// GET /chargers
driverRouter.get("/chargers", async (req, res) => {
  try {
    const {
      lat,
      lon,
      radius_km = "15",
      bbox,
      connectors,
      min_power_kw,
      operational_only = "true",
      require_live_availability = "false",
      limit = "50",
    } = req.query;

    let parsedBbox = null;
    let latNum = lat != null ? Number(lat) : null;
    let lonNum = lon != null ? Number(lon) : null;
    const radiusNum = Math.min(Math.max(Number(radius_km) || 15, 0.1), 100);
    const limitNum = Math.min(Math.max(parseInt(String(limit), 10) || 50, 1), 200);
    const minPower = min_power_kw != null ? Number(min_power_kw) : null;
    const opOnly = String(operational_only).toLowerCase() !== "false";
    const reqLive = String(require_live_availability).toLowerCase() === "true";

    if (bbox) {
      parsedBbox = parseBbox(bbox);
    } else if (latNum == null || lonNum == null || !Number.isFinite(latNum) || !Number.isFinite(lonNum)) {
      return res.status(400).json({ detail: "Provide either (lat and lon) or bbox query parameters." });
    }

    const { chargers: fetchedChargers, staticSource, cacheHit, warnings: ocmWarnings } =
      await ocmClient.fetchChargers({
        lat: latNum,
        lon: lonNum,
        radiusKm: radiusNum,
        bbox: parsedBbox,
        maxResults: Math.max(limitNum, 50),
      });

    const warnings = [...ocmWarnings];
    let rawChargers = [...fetchedChargers];
    const isNagpurQuery =
      latNum != null && lonNum != null && latNum >= 20.8 && latNum <= 21.5 && lonNum >= 78.8 && lonNum <= 79.4;
    if (isNagpurQuery && rawChargers.length < 4) {
      const nagpurSnapshot = ocmClient.loadFallbackSnapshot({
        lat: latNum,
        lon: lonNum,
        radiusKm: radiusNum,
        bbox: parsedBbox,
      });
      const existingIds = new Set(rawChargers.map((c) => c.id));
      for (const ch of nagpurSnapshot) {
        if (!existingIds.has(ch.id)) {
          existingIds.add(ch.id);
          rawChargers.push(ch);
        }
      }
      if (nagpurSnapshot.length) {
        warnings.push("Merged Nagpur regional corridor snapshot listings with live OCM results.");
      }
    }

    const liveProvider = getLiveProvider();
    const { chargers: liveEnriched, warnings: liveWarnings } = await liveProvider.enrichChargers(rawChargers);
    const chargers = applyIncidentOverlays(liveEnriched);
    warnings.push(...liveWarnings);

    const connectorList = connectors
      ? String(connectors)
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean)
      : null;

    const filtered = chargers
      .filter((ch) => {
        if (opOnly && ch.operational_status !== "operational") return false;
        if (reqLive && ch.availability_source !== "ocpi_live") return false;
        if (connectorList?.length) {
          if (!filterCompatibleConnectors(ch, connectorList, minPower).length) return false;
        } else if (minPower != null && ch.max_power_kw < minPower) {
          return false;
        }
        return true;
      })
      .slice(0, limitNum);

    if (!liveProvider.isActive) {
      warnings.push(
        "No live OCPI feed configured; operational_status reflects static OCM listing only."
      );
    }

    return res.json({
      query: {
        lat: latNum,
        lon: lonNum,
        radius_km: parsedBbox ? null : radiusNum,
        bbox: parsedBbox,
        connectors: connectorList,
        min_power_kw: minPower,
        operational_only: opOnly,
        require_live_availability: reqLive,
      },
      meta: {
        total_returned: filtered.length,
        static_source: staticSource,
        live_feed_active: liveProvider.isActive,
        fetched_at: new Date().toISOString(),
        cache_hit: cacheHit,
        warnings,
      },
      chargers: filtered,
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// GET /chargers/incidents
driverRouter.get("/chargers/incidents", (req, res) => {
  try {
    const includeResolved = String(req.query.include_resolved || "false").toLowerCase() === "true";
    const incidents = getActiveIncidents({ includeResolved });
    return res.json({
      total_active: incidents.filter((i) => i.status === "active").length,
      active_failed_station_ids: getActiveFailedStationIds(),
      incidents,
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /chargers/incidents
driverRouter.post("/chargers/incidents", (req, res) => {
  try {
    const created = recordIncident(req.body || {});
    return res.status(201).json(created);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /chargers/incidents/reset
driverRouter.post("/chargers/incidents/reset", (_req, res) => {
  try {
    return res.json(resetIncidents());
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /chargers/incidents/:eventId/resolve
driverRouter.post("/chargers/incidents/:eventId/resolve", (req, res) => {
  try {
    const resolved = resolveIncident(req.params.eventId);
    return res.json(resolved);
  } catch (err) {
    return handleError(res, err);
  }
});

// ==================== Driver Duty Status & Shift Controls ====================

// POST /drivers/:driverId/duty-status
driverRouter.post("/drivers/:driverId/duty-status", (req, res) => {
  try {
    const result = setDriverDutyStatus(req.params.driverId, req.body?.duty_status);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /drivers/:driverId/shift/start
driverRouter.post("/drivers/:driverId/shift/start", (req, res) => {
  try {
    const result = startDriverShift(req.params.driverId);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /drivers/:driverId/shift/end
driverRouter.post("/drivers/:driverId/shift/end", (req, res) => {
  try {
    const result = endDriverShift(req.params.driverId);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /routes/handoff-preview
driverRouter.post("/routes/handoff-preview", async (req, res) => {
  try {
    const {
      sender_origin,
      receiver_origin,
      transfer_hub,
      urgent_destination,
      receiver_secondary_destination,
      depot,
      profile = "driving-car",
    } = req.body || {};

    if (!["driving-car", "driving-hgv", "cycling-electric"].includes(profile)) {
      return res.status(422).json({ detail: "Invalid routing profile." });
    }

    const [sOrig, rOrig, hub, uDest, rSec, dep] = await Promise.all([
      geocoder.resolve(sender_origin),
      geocoder.resolve(receiver_origin),
      geocoder.resolve(transfer_hub),
      geocoder.resolve(urgent_destination),
      geocoder.resolve(receiver_secondary_destination),
      geocoder.resolve(depot),
    ]);

    const legPair = async (fromName, fromPt, toName, toPt) => {
      const { routes, dataSource, warnings } = await orsClient.getDirections(
        [
          [fromPt.lon, fromPt.lat],
          [toPt.lon, toPt.lat],
        ],
        profile,
        1
      );
      const best = routes[0];
      return {
        dataSource,
        warnings,
        leg: {
          from: fromName,
          to: toName,
          distance_km: best.distance_km,
          duration_min: best.duration_min,
          geometry: best.geometry,
        },
      };
    };

    const [s1, s2, r1, r2, r3, r4] = await Promise.all([
      legPair("sender_origin", sOrig.resolved, "transfer_hub", hub.resolved),
      legPair("transfer_hub", hub.resolved, "depot", dep.resolved),
      legPair("receiver_origin", rOrig.resolved, "transfer_hub", hub.resolved),
      legPair("transfer_hub", hub.resolved, "urgent_destination", uDest.resolved),
      legPair("urgent_destination", uDest.resolved, "receiver_secondary_destination", rSec.resolved),
      legPair("receiver_secondary_destination", rSec.resolved, "depot", dep.resolved),
    ]);

    const sources = [s1, s2, r1, r2, r3, r4].map((x) => x.dataSource);
    const warnings = [...new Set([s1, s2, r1, r2, r3, r4].flatMap((x) => x.warnings))];

    return res.json({
      data_source: sources.every((s) => s === "openrouteservice")
        ? "openrouteservice"
        : "estimated_fallback",
      sender_legs: [s1.leg, s2.leg],
      receiver_legs: [r1.leg, r2.leg, r3.leg, r4.leg],
      warnings,
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /chargers/along-route
driverRouter.post("/chargers/along-route", async (req, res) => {
  try {
    const payload = req.body;
    if (!payload?.route_id || !payload?.geometry?.coordinates || payload.geometry.coordinates.length < 2 || !payload?.vehicle) {
      return res.status(422).json({ detail: "route_id, geometry (LineString >= 2 coords), and vehicle are required." });
    }
    const result = await analyzeRouteChargers(payload);
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /routes/alternatives
driverRouter.post("/routes/alternatives", async (req, res) => {
  try {
    const {
      origin,
      destination,
      waypoints = [],
      profile = "driving-car",
      max_alternatives = 3,
      optimize_waypoint_order = false,
    } = req.body || {};

    const warnings = [];
    const oRes = await geocoder.resolve(origin);
    const dRes = await geocoder.resolve(destination);
    warnings.push(...oRes.warnings, ...dRes.warnings);

    const wpResolved = [];
    for (const wp of waypoints) {
      const r = await geocoder.resolve(wp);
      wpResolved.push(r.resolved);
      warnings.push(...r.warnings);
    }

    let allStops = [oRes.resolved, ...wpResolved, dRes.resolved];
    let orderedIndices = wpResolved.map((_, i) => i);

    if (optimize_waypoint_order && wpResolved.length >= 2) {
      const { distanceMatrixKm, durationMatrixMin, warnings: matWarns } = await orsClient.getMatrix(
        allStops.map((s) => [s.lon, s.lat]),
        profile
      );
      warnings.push(...matWarns);
      const tsp = computeTspStopOrder(allStops, distanceMatrixKm, durationMatrixMin, true);
      if (tsp) {
        allStops = tsp.order_indices.map((i) => allStops[i]);
        orderedIndices = tsp.order_indices.slice(1, -1).map((i) => i - 1);
      }
    }

    const { routes, dataSource, warnings: dirWarns } = await orsClient.getDirections(
      allStops.map((s) => [s.lon, s.lat]),
      profile,
      Math.min(Math.max(max_alternatives, 1), 5)
    );
    warnings.push(...dirWarns);

    if (wpResolved.length) {
      for (const r of routes) r.waypoint_order = orderedIndices;
    }

    return res.json({
      origin_resolved: oRes.resolved,
      destination_resolved: dRes.resolved,
      waypoints_resolved: wpResolved,
      profile,
      data_source: dataSource,
      routes,
      warnings: [...new Set(warnings)],
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /routes/matrix
driverRouter.post("/routes/matrix", async (req, res) => {
  try {
    const {
      locations = [],
      profile = "driving-car",
      sources = null,
      destinations = null,
      compute_tsp_order = true,
    } = req.body || {};

    if (locations.length < 2) {
      return res.status(422).json({ detail: "locations must contain at least 2 entries." });
    }

    const warnings = [];
    const resolved = [];
    for (let i = 0; i < locations.length; i++) {
      const r = await geocoder.resolve(locations[i]);
      resolved.push({ ...r.resolved, id: r.resolved.id || `loc-${i}` });
      warnings.push(...r.warnings);
    }

    const { distanceMatrixKm, durationMatrixMin, dataSource, warnings: matWarns } =
      await orsClient.getMatrix(
        resolved.map((r) => [r.lon, r.lat]),
        profile,
        sources,
        destinations
      );
    warnings.push(...matWarns);

    const stopOrder =
      compute_tsp_order && sources == null && destinations == null
        ? computeTspStopOrder(resolved, distanceMatrixKm, durationMatrixMin, false)
        : null;

    return res.json({
      locations_resolved: resolved,
      profile,
      data_source: dataSource,
      distance_matrix_km: distanceMatrixKm,
      duration_matrix_min: durationMatrixMin,
      suggested_stop_order: stopOrder,
      warnings: [...new Set(warnings)],
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /routes/detour
driverRouter.post("/routes/detour", async (req, res) => {
  try {
    const {
      origin,
      destination,
      charger_station_id,
      charger_location,
      profile = "driving-car",
      include_geometry = true,
    } = req.body || {};

    const oRes = await geocoder.resolve(origin);
    const dRes = await geocoder.resolve(destination);
    const cRes = await geocoder.resolve(charger_location);

    const result = await calculateChargerDetour({
      chargerStationId: charger_station_id,
      origin: oRes.resolved,
      destination: dRes.resolved,
      charger: cRes.resolved,
      profile,
      includeGeometry: include_geometry,
      initialWarnings: [...new Set([...oRes.warnings, ...dRes.warnings, ...cRes.warnings])],
    });
    return res.json(result);
  } catch (err) {
    return handleError(res, err);
  }
});

// POST /routes/plan-with-charging (integrated M1 + M2)
driverRouter.post("/routes/plan-with-charging", async (req, res) => {
  try {
    const payload = req.body || {};
    const {
      origin,
      destination,
      waypoints = [],
      profile = "driving-car",
      max_alternatives = 3,
      optimize_waypoint_order = false,
      vehicle,
      corridor_km = 5.0,
      energy_required_kwh = null,
      max_backups_per_primary = 2,
      charger_efficiency = 0.9,
      min_power_kw = null,
      operational_only = true,
      include_road_detours = true,
      include_schedule = false,
      arrival_time = null,
      latest_departure_time = null,
      turnaround_buffer_min = 5,
      station_catalog = [],
    } = payload;

    const warnings = [];
    const oRes = await geocoder.resolve(origin);
    const dRes = await geocoder.resolve(destination);
    warnings.push(...oRes.warnings, ...dRes.warnings);

    const wpResolved = [];
    for (const wp of waypoints) {
      const r = await geocoder.resolve(wp);
      wpResolved.push(r.resolved);
      warnings.push(...r.warnings);
    }

    let allStops = [oRes.resolved, ...wpResolved, dRes.resolved];
    let orderedIndices = wpResolved.map((_, i) => i);
    if (optimize_waypoint_order && wpResolved.length >= 2) {
      const { distanceMatrixKm, durationMatrixMin, warnings: matWarns } = await orsClient.getMatrix(
        allStops.map((s) => [s.lon, s.lat]),
        profile
      );
      warnings.push(...matWarns);
      const tsp = computeTspStopOrder(allStops, distanceMatrixKm, durationMatrixMin, true);
      if (tsp) {
        allStops = tsp.order_indices.map((i) => allStops[i]);
        orderedIndices = tsp.order_indices.slice(1, -1).map((i) => i - 1);
      }
    }

    const { routes, dataSource, warnings: dirWarns } = await orsClient.getDirections(
      allStops.map((s) => [s.lon, s.lat]),
      profile,
      Math.min(Math.max(max_alternatives, 1), 5)
    );
    warnings.push(...dirWarns);

    const estimator = getEnergyEstimator();
    const plans = [];
    for (const route of routes) {
      if (wpResolved.length) route.waypoint_order = orderedIndices;
      const energyEst = await estimator.estimateKwhAsync({
        vehicle,
        distanceKm: route.distance_km,
        durationMin: route.duration_min,
        payloadKg: payload.payload_kg ?? 0,
        trafficFactor: payload.traffic_factor ?? 1.0,
      });
      warnings.push(...(energyEst.warnings || []));
      const effectiveEnergyReq =
        energy_required_kwh != null ? energy_required_kwh : energyEst.conservativeEnergyKwh;

      const charging = await analyzeRouteChargers(
        {
          route_id: route.route_id,
          geometry: route.geometry,
          corridor_km,
          vehicle,
          energy_required_kwh: effectiveEnergyReq,
          max_backups_per_primary,
          charger_efficiency,
          operational_only,
          min_power_kw,
          include_road_detours,
          profile,
          station_catalog,
        },
        { originResolved: oRes.resolved, destinationResolved: dRes.resolved }
      );
      warnings.push(...charging.warnings);

      const primary = charging.primary_station;
      const feas = evaluateBatteryFeasibility({
        vehicle,
        energyKwh: energyEst.energyKwh,
        conservativeEnergyKwh: energyEst.conservativeEnergyKwh,
        withinTrainingRange: energyEst.withinTrainingRange,
        sohPct: vehicle.soh_pct ?? null,
        hasReachableCharger: Boolean(primary),
      });
      const detourExtra = primary?.road_detour?.extra_duration_min ?? 0;
      const chargeMin = primary?.estimated_charge_duration_min ?? 0;
      const totalMin = Number((route.duration_min + detourExtra + chargeMin).toFixed(1));

      plans.push({
        route,
        energy_prediction: {
          predicted_energy_kwh: energyEst.energyKwh,
          conservative_energy_kwh: energyEst.conservativeEnergyKwh,
          energy_margin_kwh: energyEst.energyMarginKwh,
          prediction_source: energyEst.source,
          prediction_model: energyEst.model,
          within_training_range: energyEst.withinTrainingRange,
        },
        battery_feasibility: {
          arrival_soc_without_charge_pct: feas.arrivalSocWithoutChargePct,
          is_battery_feasible: feas.isBatteryFeasible,
          prediction_verified: feas.predictionVerified,
          needs_mandatory_charging: feas.needsMandatoryCharging,
          needs_preventive_charging: feas.needsPreventiveCharging,
          reason: feas.preventiveChargeReason,
        },
        charging,
        estimated_total_duration_min: totalMin,
        has_compatible_charger: Boolean(primary),
        has_backup_charger: charging.backup_stations.length > 0,
      });
    }

    const bestPlan = [...plans].sort((a, b) => {
      if (a.has_compatible_charger !== b.has_compatible_charger) {
        return a.has_compatible_charger ? -1 : 1;
      }
      if (a.has_backup_charger !== b.has_backup_charger) {
        return a.has_backup_charger ? -1 : 1;
      }
      return a.estimated_total_duration_min - b.estimated_total_duration_min;
    })[0];

    let proposedSchedule = null;
    if (include_schedule) {
      if (bestPlan?.has_compatible_charger && bestPlan.charging.primary_station) {
        const primary = bestPlan.charging.primary_station;
        const catalog = [primary, ...bestPlan.charging.backup_stations].map((item) => item.charger);
        const lookup = Object.fromEntries(catalog.map((ch) => [ch.id, ch]));

        const arrIso = arrival_time || new Date().toISOString();
        const depIso =
          latest_departure_time ||
          new Date(
            Date.parse(arrIso) +
              Math.max(120, Math.trunc(primary.estimated_charge_duration_min) + 60) * 60000
          ).toISOString();
        if (!arrival_time || !latest_departure_time) {
          warnings.push(
            "arrival_time/latest_departure_time not provided; generated a default 2h+ scheduling window."
          );
        }

        proposedSchedule = buildChargingSchedule(
          {
            jobs: [
              {
                job_id: `job-${vehicle.vehicle_id}`,
                vehicle_id: vehicle.vehicle_id,
                route_id: bestPlan.route.route_id,
                arrival_time: arrIso,
                latest_departure_time: depIso,
                current_soc_pct: vehicle.current_soc_pct ?? 30,
                target_soc_pct: vehicle.target_soc_pct ?? 80,
                battery_capacity_kwh: vehicle.battery_capacity_kwh,
                max_dc_power_kw: vehicle.max_dc_power_kw ?? 50,
                max_ac_power_kw: vehicle.max_ac_power_kw ?? 11,
                supported_connectors: vehicle.supported_connectors,
                energy_needed_kwh: energy_required_kwh,
                priority: 1,
                candidate_station_ids: catalog.map((c) => c.id),
              },
            ],
            turnaround_buffer_min,
            charger_efficiency,
            allow_backup_reassignment: true,
          },
          lookup
        );
        warnings.push(...proposedSchedule.warnings);
      } else {
        warnings.push(
          "include_schedule=true was requested, but no compatible charger was found on any candidate route."
        );
      }
    }

    return res.json({
      origin_resolved: oRes.resolved,
      destination_resolved: dRes.resolved,
      waypoints_resolved: wpResolved,
      profile,
      route_data_source: dataSource,
      energy_source: plans[0]?.energy_prediction?.prediction_source ?? "mathematical_fallback",
      recommended_route_id: bestPlan?.route?.route_id ?? null,
      plans,
      proposed_schedule: proposedSchedule,
      warnings: [...new Set(warnings)],
    });
  } catch (err) {
    return handleError(res, err);
  }
});

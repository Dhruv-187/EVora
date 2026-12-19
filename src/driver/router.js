import { Router } from "express";
import { buildChargingSchedule } from "../administrator/services/scheduler.js";
import { repositories } from "../shared/db/repositories.js";
import { geocoder, GeocoderError } from "./shared-bridge.js";
import { filterCompatibleConnectors } from "../shared/services/normalizer.js";
import { ocmClient } from "../shared/services/ocmClient.js";
import { getLiveProvider } from "../shared/services/ocpiAdapter.js";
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

    const { chargers: rawChargers, staticSource, cacheHit, warnings: ocmWarnings } =
      await ocmClient.fetchChargers({
        lat: latNum,
        lon: lonNum,
        radiusKm: radiusNum,
        bbox: parsedBbox,
        maxResults: Math.max(limitNum, 50),
      });

    const warnings = [...ocmWarnings];
    const liveProvider = getLiveProvider();
    const { chargers, warnings: liveWarnings } = await liveProvider.enrichChargers(rawChargers);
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

    // Persist fetched stations in background/best-effort
    await repositories.chargers.upsertMany(filtered);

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

    const plans = [];
    for (const route of routes) {
      if (wpResolved.length) route.waypoint_order = orderedIndices;
      const charging = await analyzeRouteChargers(
        {
          route_id: route.route_id,
          geometry: route.geometry,
          corridor_km,
          vehicle,
          energy_required_kwh,
          max_backups_per_primary,
          charger_efficiency,
          operational_only,
          min_power_kw,
          include_road_detours,
          profile,
        },
        { originResolved: oRes.resolved, destinationResolved: dRes.resolved }
      );
      warnings.push(...charging.warnings);

      const primary = charging.primary_station;
      const detourExtra = primary?.road_detour?.extra_duration_min ?? 0;
      const chargeMin = primary?.estimated_charge_duration_min ?? 0;
      const totalMin = Number((route.duration_min + detourExtra + chargeMin).toFixed(1));

      plans.push({
        route,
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
      recommended_route_id: bestPlan?.route?.route_id ?? null,
      plans,
      proposed_schedule: proposedSchedule,
      warnings: [...new Set(warnings)],
    });
  } catch (err) {
    return handleError(res, err);
  }
});

// ==================== Driver Persistence Endpoints (MongoDB) ====================

driverRouter.get("/driver/orders", async (req, res) => {
  const filter = req.query.vehicle_id ? { assigned_vehicle_id: String(req.query.vehicle_id) } : {};
  const orders = await repositories.orders.list(filter);
  return res.json({ count: orders.length, orders, storage: repositories.status() });
});

driverRouter.post("/driver/telemetry", async (req, res) => {
  const body = req.body || {};
  if (!body.vehicle_id) {
    return res.status(422).json({ detail: "vehicle_id is required." });
  }
  const log = await repositories.telemetryLogs.record({
    event_type: "driver_telemetry",
    ...body,
  });
  const existing = await repositories.vehicles.getById(body.vehicle_id);
  if (existing) {
    await repositories.vehicles.upsert({
      ...existing,
      ...(body.soc_pct != null ? { soc_pct: Number(body.soc_pct) } : {}),
      ...(body.soh_measured_pct != null ? { soh_measured_pct: Number(body.soh_measured_pct) } : {}),
      ...(body.location ? { location: body.location } : {}),
      ...(body.status ? { status: body.status } : {}),
    });
  }
  return res.status(201).json({ telemetry: log, storage: repositories.status() });
});

driverRouter.post("/driver/incidents", async (req, res) => {
  const body = req.body || {};
  if (!body.title && !body.type) {
    return res.status(422).json({ detail: "title or type is required." });
  }
  const incident = await repositories.incidents.create(body);
  if (body.station_id) {
    await repositories.chargers.recordDriverReport(body.station_id, {
      status: body.charger_status || "unavailable",
      note: body.note || body.title || null,
      queue_min: body.queue_min ?? null,
      driver_id: body.driver_id || null,
    });
  }
  return res.status(201).json({ incident, storage: repositories.status() });
});

driverRouter.post("/chargers/:stationId/report", async (req, res) => {
  const body = req.body || {};
  if (!body.status) {
    return res.status(422).json({ detail: "status is required (e.g. unavailable, queue_delay, working)." });
  }
  const updated = await repositories.chargers.recordDriverReport(req.params.stationId, body);
  return res.json({ charger: updated, storage: repositories.status() });
});

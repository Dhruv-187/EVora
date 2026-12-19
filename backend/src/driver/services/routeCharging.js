import { computeEffectivePowerKw, estimateChargeDuration } from "../../shared/services/durationModel.js";
import { filterCompatibleConnectors } from "../../shared/services/normalizer.js";
import { ocmClient } from "../../shared/services/ocmClient.js";
import { getLiveProvider } from "../../shared/services/ocpiAdapter.js";
import { scoreStation, selectPrimaryAndBackups } from "../../shared/services/ranking.js";
import { matchChargersAlongRoute, routeBboxWithBuffer } from "../../shared/services/spatialMatcher.js";
import { calculateChargerDetour } from "./detour.js";

async function attachRoadDetours({ targets, origin, destination, profile }) {
  const warnings = [];
  for (const item of targets) {
    const chLoc = {
      id: item.charger.id,
      lon: item.charger.location.lon,
      lat: item.charger.location.lat,
      label: item.charger.name,
      source: "provided_coords",
    };
    try {
      const detour = await calculateChargerDetour({
        chargerStationId: item.charger.id,
        origin,
        destination,
        charger: chLoc,
        profile,
        includeGeometry: false,
      });
      item.road_detour = {
        baseline_distance_km: detour.baseline_distance_km,
        baseline_duration_min: detour.baseline_duration_min,
        extra_distance_km: detour.extra_distance_km,
        extra_duration_min: detour.extra_duration_min,
        data_source: detour.data_source,
      };
      item.detour_note = `Road detour calculated (${detour.data_source}): +${detour.extra_distance_km} km, +${detour.extra_duration_min} min.`;
      for (const w of detour.warnings) {
        if (!warnings.includes(w)) warnings.push(w);
      }
    } catch (err) {
      warnings.push(`Could not calculate road detour for ${item.charger.id}: ${err.message}`);
    }
  }
  return warnings;
}

export async function analyzeRouteChargers(
  payload,
  { originResolved = null, destinationResolved = null } = {}
) {
  const coords = payload.geometry.coordinates;
  const corridorKm = payload.corridor_km ?? 5.0;
  const operationalOnly = payload.operational_only ?? true;
  const maxBackups = payload.max_backups_per_primary ?? 2;
  const efficiency = payload.charger_efficiency ?? 0.9;
  const profile = payload.profile ?? "driving-car";

  const bbox = routeBboxWithBuffer(coords, corridorKm);
  const warnings = [];
  const mergedById = new Map();
  if (Array.isArray(payload.station_catalog) && payload.station_catalog.length > 0) {
    for (const ch of payload.station_catalog) {
      if (ch?.id) mergedById.set(ch.id, ch);
    }
    for (const ch of ocmClient.stationIndex.values()) {
      if (ch?.id && !mergedById.has(ch.id)) mergedById.set(ch.id, ch);
    }
  } else {
    const { chargers: ocmChargers, warnings: ocmWarnings } = await ocmClient.fetchChargers({ bbox });
    warnings.push(...ocmWarnings);
    for (const ch of ocmChargers) {
      if (ch?.id && !mergedById.has(ch.id)) mergedById.set(ch.id, ch);
    }
  }
  const rawChargers = [...mergedById.values()];
  ocmClient.indexStations(rawChargers);

  const liveProvider = getLiveProvider();
  const { chargers, warnings: liveWarnings } = await liveProvider.enrichChargers(rawChargers);
  warnings.push(...liveWarnings);

  const { routeLengthKm, matches } = matchChargersAlongRoute(coords, chargers, corridorKm);
  const vehicle = payload.vehicle;
  const rankedList = [];

  for (const match of matches) {
    const ch = match.charger;
    if (operationalOnly && ch.operational_status !== "operational") continue;

    const compat = filterCompatibleConnectors(
      ch,
      vehicle.supported_connectors,
      payload.min_power_kw ?? null
    );
    if (!compat.length) continue;

    const bestConn = compat.reduce((best, c) =>
      computeEffectivePowerKw(c, vehicle.max_dc_power_kw ?? 50, vehicle.max_ac_power_kw ?? 11) >
      computeEffectivePowerKw(best, vehicle.max_dc_power_kw ?? 50, vehicle.max_ac_power_kw ?? 11)
        ? c
        : best
    );

    const est = estimateChargeDuration({
      batteryCapacityKwh: vehicle.battery_capacity_kwh,
      currentSocPct: vehicle.current_soc_pct ?? 30,
      targetSocPct: vehicle.target_soc_pct ?? 80,
      connector: bestConn,
      maxDcPowerKw: vehicle.max_dc_power_kw ?? 50,
      maxAcPowerKw: vehicle.max_ac_power_kw ?? 11,
      energyRequiredKwh: payload.energy_required_kwh ?? null,
      chargerEfficiency: efficiency,
    });

    const roleScore = scoreStation({
      charger: ch,
      distanceFromRouteKm: match.distance_from_route_km,
      corridorKm,
      effectivePowerKw: est.effectivePowerKw,
      compatibleConnectors: compat,
    });

    rankedList.push({
      charger: ch,
      distance_from_route_km: match.distance_from_route_km,
      distance_along_route_km: match.distance_along_route_km,
      compatible_connectors: compat,
      best_connector_type: bestConn.type,
      effective_power_kw: est.effectivePowerKw,
      energy_to_deliver_kwh: est.energyToDeliverKwh,
      estimated_charge_duration_min: est.estimatedDurationMin,
      estimated_end_soc_pct: est.estimatedEndSocPct,
      role_score: roleScore,
      is_live_verified: ch.availability_source === "ocpi_live",
      road_detour: null,
      detour_note:
        "distance_from_route_km is straight-line corridor distance; enable include_road_detours or call POST /routes/detour for road detour estimates.",
    });
  }

  const { primary, backups } = selectPrimaryAndBackups(rankedList, maxBackups);

  if (payload.include_road_detours && primary) {
    const orig = originResolved || {
      id: "route-origin",
      lon: coords[0][0],
      lat: coords[0][1],
      label: "Route start",
      source: "provided_coords",
    };
    const dest = destinationResolved || {
      id: "route-destination",
      lon: coords[coords.length - 1][0],
      lat: coords[coords.length - 1][1],
      label: "Route end",
      source: "provided_coords",
    };
    const detWarnings = await attachRoadDetours({
      targets: [primary, ...backups],
      origin: orig,
      destination: dest,
      profile,
    });
    warnings.push(...detWarnings);
  }

  if (!rankedList.length) {
    warnings.push(
      "No compatible operational stations found within corridor_km; consider widening corridor_km."
    );
  }
  if (!liveProvider.isActive) {
    warnings.push(
      "No live OCPI feed configured; station availability is based on static OCM listings."
    );
  }

  return {
    route_id: payload.route_id,
    route_length_km: routeLengthKm,
    corridor_km: corridorKm,
    total_compatible_stations: rankedList.length,
    primary_station: primary,
    backup_stations: backups,
    stations: rankedList,
    live_feed_active: liveProvider.isActive,
    warnings: [...new Set(warnings)],
  };
}

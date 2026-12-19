import { geocoder } from "../../shared/services/geocoder.js";
import { ocmClient } from "../../shared/services/ocmClient.js";
import { evaluateCandidateRoutes } from "./reliability.js";
import { buildChargingSchedule } from "./scheduler.js";

export async function simulateOutage(payload) {
  const {
    assignments = [],
    failed_station_ids = [],
    vehicles = [],
    corridor_km = 5.0,
    profile = "driving-car",
    station_catalog = [],
  } = payload;

  const failed = new Set(failed_station_ids);
  const vehicleMap = new Map(vehicles.map((v) => [v.vehicle_id, v]));

  const affected = [];
  let unaffectedCount = 0;
  let reroutedCount = 0;
  let strandedCount = 0;

  for (const a of assignments) {
    if (!a.primary_station_id || !failed.has(a.primary_station_id)) {
      unaffectedCount += 1;
      continue;
    }

    const vehicle = vehicleMap.get(a.vehicle_id);
    if (!vehicle) {
      strandedCount += 1;
      affected.push({
        order_id: a.order_id,
        vehicle_id: a.vehicle_id,
        old_station_id: a.primary_station_id,
        backup_reachable: false,
        recommended_backup_id: null,
        extra_detour_km: 0,
        extra_duration_min: 0,
        resilience_drop: 0,
        impact_status: "stranded",
        explanation: "Vehicle specification missing; cannot evaluate backup charger.",
      });
      continue;
    }

    const oRes = await geocoder.resolve(a.origin);
    const dRes = await geocoder.resolve(a.destination);
    const { evaluations } = await evaluateCandidateRoutes({
      vehicle,
      origin: oRes.resolved,
      destination: dRes.resolved,
      payloadKg: a.payload_kg ?? 0,
      deadlineMin: a.deadline_min ?? null,
      profile,
      corridorKm: corridor_km,
      excludeStationIds: failed_station_ids,
      stationCatalog: station_catalog,
    });

    const feasible = evaluations.filter((e) => e.is_battery_feasible && e.primary_charger_id);
    if (feasible.length) {
      const best = feasible[0];
      reroutedCount += 1;
      affected.push({
        order_id: a.order_id,
        vehicle_id: a.vehicle_id,
        old_station_id: a.primary_station_id,
        backup_reachable: true,
        recommended_backup_id: best.primary_charger_id,
        extra_detour_km: best.extra_detour_km,
        extra_duration_min: best.extra_detour_min,
        resilience_drop: Number(Math.max(0, a.resilience_score - best.resilience_score).toFixed(2)),
        impact_status: "rerouted_to_backup",
        explanation: `Primary station ${a.primary_station_id} failed; backup ${best.primary_charger_id} is reachable (+${best.extra_detour_km.toFixed(1)} km detour).`,
      });
    } else {
      strandedCount += 1;
      affected.push({
        order_id: a.order_id,
        vehicle_id: a.vehicle_id,
        old_station_id: a.primary_station_id,
        backup_reachable: false,
        recommended_backup_id: null,
        extra_detour_km: 0,
        extra_duration_min: 0,
        resilience_drop: Number(a.resilience_score.toFixed(2)),
        impact_status: "stranded",
        explanation: `Primary station ${a.primary_station_id} failed and no compatible operational backup charger was found within ${corridor_km.toFixed(1)} km.`,
      });
    }
  }

  return {
    failed_station_ids,
    affected_assignments: affected,
    unaffected_count: unaffectedCount,
    rerouted_count: reroutedCount,
    stranded_count: strandedCount,
    summary_explanation: `Outage of ${failed_station_ids.length} station(s): ${unaffectedCount} unaffected, ${reroutedCount} reroutable to backup, ${strandedCount} stranded.`,
  };
}

export async function replanFleetAfterOutage(payload) {
  const {
    assignments = [],
    failed_station_ids = [],
    vehicles = [],
    corridor_km = 5.0,
    traffic_factor = 1.0,
    profile = "driving-car",
    turnaround_buffer_min = 5,
    station_catalog = [],
  } = payload;

  const failed = new Set(failed_station_ids);
  const vehicleMap = new Map(vehicles.map((v) => [v.vehicle_id, v]));
  const warnings = [];
  let energySource = "mathematical_fallback";

  const replanned = [];
  const unresolved = [];
  const chargingJobs = [];
  const neededStationIds = [];
  const nowIso = new Date().toISOString();

  for (const a of assignments) {
    const affected = a.primary_station_id ? failed.has(a.primary_station_id) : false;
    let active = null;

    if (!affected) {
      active = {
        ...a,
        backup_station_ids: (a.backup_station_ids || []).filter((id) => !failed.has(id)),
      };
      replanned.push({
        assignment: active,
        was_replanned: false,
        previous_station_id: a.primary_station_id,
        new_station_id: a.primary_station_id,
        resilience_delta: 0,
        replan_explanation: "Primary station unaffected by outage; original plan retained.",
      });
    } else {
      const vehicle = vehicleMap.get(a.vehicle_id);
      if (!vehicle) {
        unresolved.push({
          order_id: a.order_id,
          vehicle_id: a.vehicle_id,
          reason: "Vehicle spec missing from replan request.",
        });
        continue;
      }

      const oRes = await geocoder.resolve(a.origin);
      const dRes = await geocoder.resolve(a.destination);
      warnings.push(...oRes.warnings, ...dRes.warnings);

      const { evaluations, energySource: src, warnings: evWarns } = await evaluateCandidateRoutes({
        vehicle,
        origin: oRes.resolved,
        destination: dRes.resolved,
        payloadKg: a.payload_kg ?? 0,
        deadlineMin: a.deadline_min ?? null,
        trafficFactor: traffic_factor,
        profile,
        corridorKm: corridor_km,
        excludeStationIds: failed_station_ids,
        stationCatalog: station_catalog,
      });
      energySource = src;
      warnings.push(...evWarns);

      const feasible = evaluations.filter((e) => e.is_battery_feasible && e.primary_charger_id);
      if (!feasible.length) {
        unresolved.push({
          order_id: a.order_id,
          vehicle_id: a.vehicle_id,
          reason: `No reachable operational backup charger after outage of ${a.primary_station_id}.`,
        });
        continue;
      }

      const best = feasible[0];
      const delta = Number((best.resilience_score - a.resilience_score).toFixed(2));
      active = {
        order_id: a.order_id,
        vehicle_id: a.vehicle_id,
        route_id: best.route_id,
        origin: a.origin,
        destination: a.destination,
        payload_kg: a.payload_kg ?? 0,
        deadline_min: a.deadline_min ?? null,
        route_geometry: best.geometry,
        distance_km: best.distance_km,
        duration_min: best.duration_min,
        estimated_energy_kwh: best.estimated_energy_kwh,
        conservative_energy_kwh: best.conservative_energy_kwh ?? best.estimated_energy_kwh,
        energy_margin_kwh: best.energy_margin_kwh ?? 0,
        prediction_source: best.prediction_source ?? energySource,
        prediction_model: best.prediction_model ?? null,
        within_training_range: best.within_training_range ?? true,
        is_prediction_verified: best.is_prediction_verified ?? true,
        predicted_arrival_soc_pct: best.arrival_soc_without_charge_pct,
        needs_mandatory_charging: best.needs_mandatory_charging,
        needs_preventive_charging: best.needs_preventive_charging,
        primary_station_id: best.primary_charger_id,
        backup_station_ids: best.reachable_backup_ids,
        extra_detour_km: best.extra_detour_km,
        extra_detour_min: best.extra_detour_min,
        estimated_charge_duration_min: best.estimated_charge_duration_min,
        total_trip_duration_min: best.total_trip_duration_min,
        resilience_score: best.resilience_score,
        selection_explanation: best.explanation,
      };
      replanned.push({
        assignment: active,
        was_replanned: true,
        previous_station_id: a.primary_station_id,
        new_station_id: best.primary_charger_id,
        resilience_delta: delta,
        replan_explanation: `Replanned from failed station ${a.primary_station_id} to ${best.primary_charger_id} on ${best.route_id} (resilience delta ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}).`,
      });
    }

    const vehicle = vehicleMap.get(active.vehicle_id);
    if (
      vehicle &&
      active.primary_station_id &&
      (active.needs_mandatory_charging || active.needs_preventive_charging)
    ) {
      const candIds = [active.primary_station_id, ...(active.backup_station_ids || [])];
      neededStationIds.push(...candIds);
      chargingJobs.push({
        job_id: `replan-${active.order_id}-${active.vehicle_id}`,
        vehicle_id: active.vehicle_id,
        route_id: active.route_id,
        arrival_time: nowIso,
        latest_departure_time: new Date(
          Date.parse(nowIso) +
            Math.max(120, Math.trunc(active.estimated_charge_duration_min) + 60) * 60000
        ).toISOString(),
        current_soc_pct: vehicle.current_soc_pct,
        target_soc_pct: vehicle.target_charge_soc_pct ?? 80,
        battery_capacity_kwh: vehicle.battery_capacity_kwh,
        max_dc_power_kw: vehicle.max_dc_power_kw ?? 60,
        max_ac_power_kw: vehicle.max_ac_power_kw ?? 11,
        supported_connectors: vehicle.supported_connectors ?? ["CCS2"],
        priority: 1,
        candidate_station_ids: candIds,
      });
    }
  }

  let updatedSchedule = null;
  if (chargingJobs.length) {
    const lookup = ocmClient.getCachedStationsByIds([...new Set(neededStationIds)]);
    for (const ch of station_catalog) {
      if (ch?.id) lookup[ch.id] = ch;
    }
    updatedSchedule = buildChargingSchedule(
      { jobs: chargingJobs, turnaround_buffer_min },
      lookup
    );
    warnings.push(...updatedSchedule.warnings);
  }

  return {
    failed_station_ids,
    energy_source: energySource,
    replanned_assignments: replanned,
    unresolved_assignments: unresolved,
    updated_charging_schedule: updatedSchedule,
    warnings: [...new Set(warnings)],
  };
}

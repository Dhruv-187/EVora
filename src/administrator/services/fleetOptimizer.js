import { geocoder } from "../../shared/services/geocoder.js";
import { ocmClient } from "../../shared/services/ocmClient.js";
import { evaluateCandidateRoutes } from "./reliability.js";
import { buildChargingSchedule } from "./scheduler.js";

function pairUtility(order, ev) {
  return (6 - (order.priority ?? 1)) * 40 + ev.resilience_score - ev.estimated_energy_kwh * 0.4 - ev.extra_detour_km * 0.8;
}

export function solveAssignment(candidates, maxOrdersPerVehicle = 1) {
  const chosen = [];
  const usedOrders = new Set();
  const vehicleLoads = new Map();

  const sorted = [...candidates.entries()].sort((a, b) => b[1] - a[1]);
  for (const [key, _score] of sorted) {
    const [vIdx, oIdx] = key.split(":").map(Number);
    if (usedOrders.has(oIdx)) continue;
    if ((vehicleLoads.get(vIdx) || 0) >= maxOrdersPerVehicle) continue;
    chosen.push([vIdx, oIdx]);
    usedOrders.add(oIdx);
    vehicleLoads.set(vIdx, (vehicleLoads.get(vIdx) || 0) + 1);
  }
  return { chosen, solverStatus: "GREEDY_FALLBACK" };
}

export async function optimizeFleet(payload) {
  const {
    vehicles = [],
    orders = [],
    profile = "driving-car",
    max_alternatives = 3,
    corridor_km = 5.0,
    traffic_factor = 1.0,
    allow_preventive_charging = true,
    turnaround_buffer_min = 5,
    max_orders_per_vehicle = 1,
    station_catalog = [],
  } = payload;

  const warnings = [];
  let energySource = "mathematical_fallback";
  const resolvedOrders = new Map();

  for (let oIdx = 0; oIdx < orders.length; oIdx++) {
    const order = orders[oIdx];
    const oRes = await geocoder.resolve(order.origin);
    const dRes = await geocoder.resolve(order.destination);
    resolvedOrders.set(oIdx, [oRes.resolved, dRes.resolved]);
    warnings.push(...oRes.warnings, ...dRes.warnings);
  }

  const bestEval = new Map();
  const utilityScores = new Map();
  const orderFailureReasons = orders.map(() => []);

  for (let oIdx = 0; oIdx < orders.length; oIdx++) {
    const order = orders[oIdx];
    const [orig, dest] = resolvedOrders.get(oIdx);
    for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
      const vehicle = vehicles[vIdx];
      if ((order.payload_kg ?? 0) > (vehicle.max_payload_kg ?? 1000)) {
        orderFailureReasons[oIdx].push("payload_exceeded");
        continue;
      }

      const { evaluations, energySource: src, warnings: evWarns } = await evaluateCandidateRoutes({
        vehicle,
        origin: orig,
        destination: dest,
        payloadKg: order.payload_kg ?? 0,
        deadlineMin: order.deadline_min ?? null,
        trafficFactor: traffic_factor,
        profile,
        maxAlternatives: max_alternatives,
        corridorKm: corridor_km,
        stationCatalog: station_catalog,
      });
      energySource = src;
      warnings.push(...evWarns);

      let feasible = evaluations.filter((e) => e.is_battery_feasible && e.is_deadline_feasible);
      if (!feasible.length) {
        if (evaluations.some((e) => !e.is_battery_feasible)) {
          orderFailureReasons[oIdx].push("insufficient_battery");
        } else if (evaluations.some((e) => !e.is_deadline_feasible)) {
          orderFailureReasons[oIdx].push("deadline_infeasible");
        }
        continue;
      }

      if (!allow_preventive_charging) {
        const nonPrev = feasible.filter((e) => !e.needs_preventive_charging);
        if (nonPrev.length) feasible = nonPrev;
      }

      const top = feasible[0];
      const key = `${vIdx}:${oIdx}`;
      bestEval.set(key, top);
      utilityScores.set(key, pairUtility(order, top));
    }
  }

  const { chosen, solverStatus } = solveAssignment(utilityScores, max_orders_per_vehicle);
  if (solverStatus === "GREEDY_FALLBACK") {
    warnings.push(
      "Node.js backend uses deterministic greedy assignment (equivalent to Python fallback when OR-Tools is unavailable)."
    );
  }

  const assignedOrderIdxs = new Set(chosen.map(([, oIdx]) => oIdx));
  const assignments = [];
  const chargingJobs = [];
  const neededStationIds = [];
  const nowIso = new Date().toISOString();

  chosen.sort((a, b) => (orders[a[1]].priority ?? 1) - (orders[b[1]].priority ?? 1));
  for (const [vIdx, oIdx] of chosen) {
    const vehicle = vehicles[vIdx];
    const order = orders[oIdx];
    const ev = bestEval.get(`${vIdx}:${oIdx}`);

    assignments.push({
      order_id: order.order_id,
      vehicle_id: vehicle.vehicle_id,
      route_id: ev.route_id,
      origin: order.origin,
      destination: order.destination,
      payload_kg: order.payload_kg ?? 0,
      deadline_min: order.deadline_min ?? null,
      route_geometry: ev.geometry,
      distance_km: ev.distance_km,
      duration_min: ev.duration_min,
      estimated_energy_kwh: ev.estimated_energy_kwh,
      conservative_energy_kwh: ev.conservative_energy_kwh ?? ev.estimated_energy_kwh,
      energy_margin_kwh: ev.energy_margin_kwh ?? 0,
      prediction_source: ev.prediction_source ?? energySource,
      provenance_label: ev.provenance_label ?? "Scenario Assumption",
      prediction_model: ev.prediction_model ?? null,
      within_training_range: ev.within_training_range ?? true,
      is_prediction_verified: ev.is_prediction_verified ?? true,
      predicted_arrival_soc_pct: ev.arrival_soc_without_charge_pct,
      needs_mandatory_charging: ev.needs_mandatory_charging,
      needs_preventive_charging: ev.needs_preventive_charging,
      primary_station_id: ev.primary_charger_id,
      backup_station_ids: ev.reachable_backup_ids,
      extra_detour_km: ev.extra_detour_km,
      extra_detour_min: ev.extra_detour_min,
      estimated_charge_duration_min: ev.estimated_charge_duration_min,
      total_trip_duration_min: ev.total_trip_duration_min,
      resilience_score: ev.resilience_score,
      selection_explanation: `Assigned ${vehicle.vehicle_id} to ${order.order_id} on ${ev.route_id} (payload ${order.payload_kg ?? 0}/${vehicle.max_payload_kg ?? 1000} kg, resilience ${ev.resilience_score.toFixed(1)}/100). ${ev.explanation}`,
    });

    const shouldSchedule =
      ev.primary_charger_id &&
      (ev.needs_mandatory_charging || (allow_preventive_charging && ev.needs_preventive_charging));

    if (shouldSchedule) {
      const candidateIds = [ev.primary_charger_id, ...ev.reachable_backup_ids];
      neededStationIds.push(...candidateIds);
      const arr = order.arrival_time || nowIso;
      const dep =
        order.latest_departure_time ||
        new Date(
          Date.parse(arr) + Math.max(120, Math.trunc(ev.estimated_charge_duration_min) + 60) * 60000
        ).toISOString();

      chargingJobs.push({
        job_id: `job-${order.order_id}-${vehicle.vehicle_id}`,
        vehicle_id: vehicle.vehicle_id,
        route_id: ev.route_id,
        arrival_time: arr,
        latest_departure_time: dep,
        current_soc_pct: vehicle.current_soc_pct,
        target_soc_pct: vehicle.target_charge_soc_pct ?? 80,
        battery_capacity_kwh: vehicle.battery_capacity_kwh,
        max_dc_power_kw: vehicle.max_dc_power_kw ?? 60,
        max_ac_power_kw: vehicle.max_ac_power_kw ?? 11,
        supported_connectors: vehicle.supported_connectors ?? ["CCS2"],
        priority: order.priority ?? 1,
        candidate_station_ids: candidateIds,
      });
    }
  }

  const unassignedOrders = [];
  for (let oIdx = 0; oIdx < orders.length; oIdx++) {
    if (assignedOrderIdxs.has(oIdx)) continue;
    const order = orders[oIdx];
    const reasons = orderFailureReasons[oIdx];
    let reason = "no_vehicle_available";
    let detail = "All suitable vehicles were assigned to higher-utility orders.";
    if (reasons.length && reasons.every((r) => r === "payload_exceeded")) {
      reason = "payload_exceeded";
      detail = `Order payload (${order.payload_kg} kg) exceeds all vehicles' max_payload_kg.`;
    } else if (reasons.includes("insufficient_battery")) {
      reason = "insufficient_battery";
      detail = "No available vehicle could complete this route within battery reserve limits.";
    } else if (reasons.includes("deadline_infeasible")) {
      reason = "deadline_infeasible";
      detail = "No available vehicle could meet the requested delivery deadline.";
    }
    unassignedOrders.push({ order_id: order.order_id, reason, detail });
  }

  let chargingSchedule = null;
  if (chargingJobs.length) {
    const lookup = ocmClient.getCachedStationsByIds([...new Set(neededStationIds)]);
    for (const ch of station_catalog) {
      if (ch?.id) lookup[ch.id] = ch;
    }
    chargingSchedule = buildChargingSchedule(
      { jobs: chargingJobs, turnaround_buffer_min },
      lookup
    );
    warnings.push(...chargingSchedule.warnings);
  }

  const totalKm = Number(assignments.reduce((s, a) => s + a.distance_km, 0).toFixed(2));
  const totalKwh = Number(assignments.reduce((s, a) => s + a.estimated_energy_kwh, 0).toFixed(2));
  const avgRes = assignments.length
    ? Number((assignments.reduce((s, a) => s + a.resilience_score, 0) / assignments.length).toFixed(2))
    : 0;

  return {
    energy_source: energySource,
    assignments,
    unassigned_orders: unassignedOrders,
    charging_schedule: chargingSchedule,
    fleet_summary: {
      total_orders: orders.length,
      assigned_count: assignments.length,
      unassigned_count: unassignedOrders.length,
      total_distance_km: totalKm,
      total_energy_kwh: totalKwh,
      average_resilience_score: avgRes,
      preventive_charges_recommended: assignments.filter((a) => a.needs_preventive_charging).length,
      solver_status: solverStatus,
    },
    warnings: [...new Set(warnings)],
  };
}

import { analyzeRouteChargers } from "../../driver/services/routeCharging.js";
import { getEnergyEstimator } from "../../shared/services/energyAdapter.js";
import { evaluateBatteryFeasibility } from "../../shared/services/feasibility.js";
import { orsClient } from "../../shared/services/orsClient.js";

function scoreResilience({
  arrivalSocPct,
  reserveSocPct,
  backupCount,
  primaryPresent,
  extraDetourKm,
  totalTripMin,
  deadlineMin,
  primaryOperational,
  primaryLiveVerified,
}) {
  const socMargin = arrivalSocPct - reserveSocPct;
  const batteryPts = 30 * Math.max(0, Math.min((socMargin + 10) / 35, 1));

  let backupPts = 0;
  if (primaryPresent) {
    backupPts = backupCount >= 2 ? 25 : backupCount === 1 ? 16 : 6;
  }

  const detourPts = 20 * Math.max(0, 1 - extraDetourKm / 15);

  let deadlinePts = 12;
  if (deadlineMin != null) {
    if (totalTripMin <= deadlineMin) {
      const slackRatio = Math.min((deadlineMin - totalTripMin) / Math.max(deadlineMin, 1), 0.5) / 0.5;
      deadlinePts = 8 + 7 * slackRatio;
    } else {
      deadlinePts = 0;
    }
  }

  let opPts = 0;
  if (primaryPresent) {
    if (primaryLiveVerified) opPts = 10;
    else if (primaryOperational) opPts = 7.5;
    else opPts = 2;
  }

  const breakdown = {
    battery_margin: Number(batteryPts.toFixed(2)),
    backup_diversity: Number(backupPts.toFixed(2)),
    detour_efficiency: Number(detourPts.toFixed(2)),
    deadline_buffer: Number(deadlinePts.toFixed(2)),
    operational_confidence: Number(opPts.toFixed(2)),
  };

  return {
    score: Number(
      Math.min(100, batteryPts + backupPts + detourPts + deadlinePts + opPts).toFixed(2)
    ),
    breakdown,
  };
}

export async function evaluateCandidateRoutes({
  vehicle,
  origin,
  destination,
  payloadKg = 0,
  deadlineMin = null,
  trafficFactor = 1.0,
  profile = "driving-car",
  maxAlternatives = 3,
  corridorKm = 5.0,
  excludeStationIds = [],
  stationCatalog = [],
}) {
  const excluded = new Set(excludeStationIds);
  const estimator = getEnergyEstimator();
  const warnings = [];

  const { routes, warnings: dirWarns } = await orsClient.getDirections(
    [
      [origin.lon, origin.lat],
      [destination.lon, destination.lat],
    ],
    profile,
    maxAlternatives
  );
  warnings.push(...dirWarns);

  const vSpec = {
    vehicle_id: vehicle.vehicle_id,
    battery_capacity_kwh: vehicle.battery_capacity_kwh,
    max_dc_power_kw: vehicle.max_dc_power_kw ?? 60,
    max_ac_power_kw: vehicle.max_ac_power_kw ?? 11,
    supported_connectors: vehicle.supported_connectors ?? ["CCS2"],
    current_soc_pct: vehicle.current_soc_pct,
    target_soc_pct: vehicle.target_charge_soc_pct ?? 80,
  };

  const evaluations = [];
  for (const route of routes) {
    const energyEst = await estimator.estimateKwhAsync({
      vehicle,
      distanceKm: route.distance_km,
      durationMin: route.duration_min,
      payloadKg,
      trafficFactor,
    });
    warnings.push(...(energyEst.warnings || []));

    const alongRes = await analyzeRouteChargers(
      {
        route_id: route.route_id,
        geometry: route.geometry,
        corridor_km: corridorKm,
        vehicle: vSpec,
        max_backups_per_primary: 3,
        include_road_detours: true,
        profile,
        station_catalog: stationCatalog,
      },
      { originResolved: origin, destinationResolved: destination }
    );
    warnings.push(...alongRes.warnings);

    const rawCandidates = [
      ...(alongRes.primary_station ? [alongRes.primary_station] : []),
      ...alongRes.backup_stations,
      ...alongRes.stations,
    ].filter((item) => !excluded.has(item.charger.id));

    const seen = new Set();
    const uniqueCandidates = [];
    for (const item of rawCandidates) {
      if (!seen.has(item.charger.id)) {
        seen.add(item.charger.id);
        uniqueCandidates.push(item);
      }
    }

    const primary = uniqueCandidates[0] || null;
    const backups = uniqueCandidates.slice(1, 3);

    const feas = evaluateBatteryFeasibility({
      vehicle,
      energyKwh: energyEst.energyKwh,
      conservativeEnergyKwh: energyEst.conservativeEnergyKwh,
      withinTrainingRange: energyEst.withinTrainingRange,
      sohPct: vehicle.soh_pct ?? null,
      hasReachableCharger: Boolean(primary),
    });

    const extraDetourKm = primary?.road_detour?.extra_distance_km ?? 0;
    const extraDetourMin = primary?.road_detour?.extra_duration_min ?? 0;
    const chargeMin =
      primary && (feas.needsMandatoryCharging || feas.needsPreventiveCharging)
        ? primary.estimated_charge_duration_min
        : 0;

    const totalTripMin = Number((route.duration_min + extraDetourMin + chargeMin).toFixed(1));
    const isDeadlineFeasible = deadlineMin == null ? true : totalTripMin <= deadlineMin;

    const { score, breakdown } = scoreResilience({
      arrivalSocPct: feas.arrivalSocWithoutChargePct,
      reserveSocPct: vehicle.min_reserve_soc_pct ?? 15,
      backupCount: backups.length,
      primaryPresent: Boolean(primary),
      extraDetourKm,
      totalTripMin,
      deadlineMin,
      primaryOperational: primary?.charger?.operational_status === "operational",
      primaryLiveVerified: Boolean(primary?.is_live_verified),
    });

    const parts = [
      `Estimated ${energyEst.energyKwh.toFixed(1)} kWh over ${route.distance_km.toFixed(1)} km`,
      `arrival SOC ${feas.arrivalSocWithoutChargePct.toFixed(1)}%`,
      primary
        ? `primary charger ${primary.charger.id} (+${extraDetourKm.toFixed(1)} km detour) with ${backups.length} backup(s)`
        : "no compatible operational charger found along corridor",
    ];
    if (feas.needsMandatoryCharging) parts.push("mandatory charging stop required");
    else if (feas.needsPreventiveCharging) parts.push("preventive charging recommended");
    if (!isDeadlineFeasible) {
      parts.push(`exceeds deadline (${totalTripMin.toFixed(1)} > ${deadlineMin.toFixed(1)} min)`);
    }

    evaluations.push({
      route_id: route.route_id,
      distance_km: route.distance_km,
      duration_min: route.duration_min,
      estimated_energy_kwh: energyEst.energyKwh,
      conservative_energy_kwh: energyEst.conservativeEnergyKwh,
      energy_margin_kwh: energyEst.energyMarginKwh,
      prediction_source: energyEst.predictionSource || energyEst.source,
      provenance_label: energyEst.provenanceLabel ?? null,
      prediction_model: energyEst.model,
      within_training_range: energyEst.withinTrainingRange,
      is_prediction_verified: feas.predictionVerified,
      arrival_soc_without_charge_pct: feas.arrivalSocWithoutChargePct,
      is_battery_feasible: feas.isBatteryFeasible,
      is_deadline_feasible: isDeadlineFeasible,
      needs_mandatory_charging: feas.needsMandatoryCharging,
      needs_preventive_charging: feas.needsPreventiveCharging,
      preventive_charge_reason: feas.preventiveChargeReason,
      primary_charger_id: primary?.charger?.id ?? null,
      reachable_backup_ids: backups.map((b) => b.charger.id),
      extra_detour_km: extraDetourKm,
      extra_detour_min: extraDetourMin,
      estimated_charge_duration_min: chargeMin,
      total_trip_duration_min: totalTripMin,
      resilience_score: score,
      score_breakdown: breakdown,
      geometry: route.geometry,
      explanation: `${parts.join("; ")}.`,
    });
  }

  evaluations.sort((a, b) => {
    if (a.is_battery_feasible !== b.is_battery_feasible) return a.is_battery_feasible ? -1 : 1;
    if (a.is_deadline_feasible !== b.is_deadline_feasible) return a.is_deadline_feasible ? -1 : 1;
    if (b.resilience_score !== a.resilience_score) return b.resilience_score - a.resilience_score;
    return a.total_trip_duration_min - b.total_trip_duration_min;
  });

  const uniqueSources = [...new Set(evaluations.map((e) => e.prediction_source).filter(Boolean))];
  const resolvedSource = evaluations[0]?.prediction_source ?? "mathematical_fallback";

  return {
    evaluations,
    recommendedRouteId: evaluations[0]?.route_id ?? null,
    energySource: resolvedSource,
    energySourcesUsed: uniqueSources,
    warnings: [...new Set(warnings)],
  };
}

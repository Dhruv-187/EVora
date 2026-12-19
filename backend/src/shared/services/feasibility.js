// Battery feasibility checks and preventive charging recommendations.

const CRITICAL_SOC_FLOOR_PCT = 5.0;
const PREVENTIVE_BUFFER_PCT = 10.0;

export function evaluateBatteryFeasibility({
  vehicle,
  energyKwh,
  conservativeEnergyKwh = null,
  withinTrainingRange = true,
  sohPct = null,
  hasReachableCharger,
}) {
  const nominalCap = Math.max(vehicle.battery_capacity_kwh, 0.1);
  const effectiveCap =
    sohPct != null && Number.isFinite(Number(sohPct)) && Number(sohPct) > 0 && Number(sohPct) <= 100
      ? nominalCap * (Number(sohPct) / 100)
      : nominalCap;
  const requiredKwh = conservativeEnergyKwh != null ? conservativeEnergyKwh : energyKwh;
  const reserve = vehicle.min_reserve_soc_pct ?? 15.0;
  const socDropPct = (requiredKwh / effectiveCap) * 100;
  const arrivalSoc = Number((vehicle.current_soc_pct - socDropPct).toFixed(2));

  const needsMandatory = arrivalSoc < reserve;
  const preventiveThreshold = reserve + PREVENTIVE_BUFFER_PCT;
  const isVerified = withinTrainingRange !== false;

  if (!isVerified) {
    return {
      arrivalSocWithoutChargePct: arrivalSoc,
      isBatteryFeasible: false,
      predictionVerified: false,
      needsMandatoryCharging: needsMandatory,
      needsPreventiveCharging: !needsMandatory && arrivalSoc < preventiveThreshold,
      preventiveChargeReason: `Energy prediction is outside verified model/history range; projected arrival SOC (${arrivalSoc.toFixed(1)}%) cannot be verified as feasible.`,
    };
  }

  if (needsMandatory) {
    return {
      arrivalSocWithoutChargePct: arrivalSoc,
      isBatteryFeasible: hasReachableCharger || arrivalSoc >= CRITICAL_SOC_FLOOR_PCT,
      predictionVerified: true,
      needsMandatoryCharging: true,
      needsPreventiveCharging: false,
      preventiveChargeReason: `Projected arrival SOC (${arrivalSoc.toFixed(1)}%) falls below reserve (${reserve.toFixed(1)}%); charging stop required.`,
    };
  }
  if (arrivalSoc < preventiveThreshold) {
    return {
      arrivalSocWithoutChargePct: arrivalSoc,
      isBatteryFeasible: true,
      predictionVerified: true,
      needsMandatoryCharging: false,
      needsPreventiveCharging: true,
      preventiveChargeReason: `Projected arrival SOC (${arrivalSoc.toFixed(1)}%) is within ${PREVENTIVE_BUFFER_PCT.toFixed(0)}% of reserve (${reserve.toFixed(1)}%); preventive charging recommended.`,
    };
  }
  return {
    arrivalSocWithoutChargePct: arrivalSoc,
    isBatteryFeasible: true,
    predictionVerified: true,
    needsMandatoryCharging: false,
    needsPreventiveCharging: false,
    preventiveChargeReason: null,
  };
}

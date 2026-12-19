// Realistic EV charging duration calculator with efficiency loss and CC-CV taper.

export function computeEffectivePowerKw(connector, maxDcPowerKw, maxAcPowerKw) {
  const vehicleLimit = connector.current_type === "DC" ? maxDcPowerKw : maxAcPowerKw;
  if (connector.power_kw == null || connector.power_kw <= 0) {
    return Number(Math.min(7.4, vehicleLimit).toFixed(2));
  }
  return Number(Math.min(connector.power_kw, vehicleLimit).toFixed(2));
}

export function estimateChargeDuration({
  batteryCapacityKwh,
  currentSocPct,
  targetSocPct,
  connector,
  maxDcPowerKw,
  maxAcPowerKw,
  energyRequiredKwh = null,
  chargerEfficiency = 0.9,
  plugInOverheadMin = 2.0,
}) {
  const effectivePowerKw = computeEffectivePowerKw(connector, maxDcPowerKw, maxAcPowerKw);
  const startSoc = Math.max(0, Math.min(100, currentSocPct));

  let energyNeeded;
  if (energyRequiredKwh != null) {
    energyNeeded = Math.max(
      0,
      Math.min(energyRequiredKwh, ((100 - startSoc) / 100) * batteryCapacityKwh)
    );
  } else {
    const desiredSoc = Math.max(startSoc, Math.min(100, targetSocPct));
    energyNeeded = ((desiredSoc - startSoc) / 100) * batteryCapacityKwh;
  }

  if (energyNeeded <= 0.01) {
    return {
      effectivePowerKw,
      energyToDeliverKwh: 0,
      estimatedDurationMin: 0,
      estimatedEndSocPct: Number(startSoc.toFixed(1)),
    };
  }

  const endSoc = Math.min(100, startSoc + (energyNeeded / batteryCapacityKwh) * 100);
  const bands =
    connector.current_type === "DC"
      ? [
          [0, 80, 1.0],
          [80, 90, 0.55],
          [90, 100, 0.25],
        ]
      : [
          [0, 90, 1.0],
          [90, 100, 0.65],
        ];

  let totalHours = 0;
  for (const [low, high, factor] of bands) {
    const oLow = Math.max(startSoc, low);
    const oHigh = Math.min(endSoc, high);
    if (oHigh > oLow) {
      const segKwh = ((oHigh - oLow) / 100) * batteryCapacityKwh;
      const deliveredKw = effectivePowerKw * chargerEfficiency * factor;
      if (deliveredKw > 0) totalHours += segKwh / deliveredKw;
    }
  }

  const totalMin = totalHours * 60 + plugInOverheadMin;
  return {
    effectivePowerKw,
    energyToDeliverKwh: Number(energyNeeded.toFixed(2)),
    estimatedDurationMin: Number(totalMin.toFixed(1)),
    estimatedEndSocPct: Number(endSoc.toFixed(1)),
  };
}

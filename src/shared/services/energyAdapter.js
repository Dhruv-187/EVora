// Pluggable energy consumption estimator (Member 3 adapter with mathematical fallback).

export function getEnergyEstimator() {
  return {
    source: "mathematical_fallback",
    estimateKwh({ vehicle, distanceKm, payloadKg = 0, trafficFactor = 1.0 }) {
      if (distanceKm <= 0) {
        return { energyKwh: 0, source: "mathematical_fallback" };
      }
      const maxPayload = Math.max(vehicle.max_payload_kg ?? 1000, 1);
      const baseConsumption = vehicle.consumption_kwh_per_km ?? 0.22;
      const payloadRatio = Math.min(Math.max(payloadKg, 0) / maxPayload, 1.5);
      const payloadMultiplier = 1 + 0.15 * payloadRatio;
      const kwh = distanceKm * baseConsumption * payloadMultiplier * trafficFactor;
      return {
        energyKwh: Number(kwh.toFixed(3)),
        source: "mathematical_fallback",
      };
    },
  };
}

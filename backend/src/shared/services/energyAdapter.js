// Pluggable energy consumption estimator (Member 3 FastAPI ML adapter with mathematical fallback).
import { settings } from "../config.js";

function computeMathEstimate({ vehicle, distanceKm, payloadKg = 0, trafficFactor = 1.0 }) {
  if (distanceKm <= 0) {
    return {
      energyKwh: 0,
      conservativeEnergyKwh: 0,
      energyMarginKwh: 0,
      source: "mathematical_fallback",
      model: "Mathematical Consumption Formula",
      withinTrainingRange: true,
      warnings: [],
    };
  }
  const maxPayload = Math.max(vehicle.max_payload_kg ?? 1000, 1);
  const baseConsumption = vehicle.consumption_kwh_per_km ?? 0.22;
  const payloadRatio = Math.min(Math.max(payloadKg, 0) / maxPayload, 1.5);
  const payloadMultiplier = 1 + 0.15 * payloadRatio;
  const kwh = Number((distanceKm * baseConsumption * payloadMultiplier * trafficFactor).toFixed(3));
  return {
    energyKwh: kwh,
    conservativeEnergyKwh: kwh,
    energyMarginKwh: 0,
    source: "mathematical_fallback",
    model: "Mathematical Consumption Formula",
    withinTrainingRange: true,
    warnings: [],
  };
}

export function getEnergyEstimator() {
  return {
    source: "mathematical_fallback",
    estimateKwh({ vehicle, distanceKm, payloadKg = 0, trafficFactor = 1.0 }) {
      return computeMathEstimate({ vehicle, distanceKm, payloadKg, trafficFactor });
    },
    async estimateKwhAsync({
      vehicle,
      distanceKm,
      durationMin = 0,
      payloadKg = 0,
      trafficFactor = 1.0,
    }) {
      if (distanceKm <= 0 || durationMin <= 0 || !settings.batteryServiceUrl) {
        return computeMathEstimate({ vehicle, distanceKm, payloadKg, trafficFactor });
      }

      const requestedType = (vehicle.ml_vehicle_type || vehicle.vehicle_type || "").trim();
      const historicalTrips = Array.isArray(vehicle.historical_trips) ? vehicle.historical_trips : null;
      if (!requestedType && (!historicalTrips || historicalTrips.length < 5)) {
        const fb = computeMathEstimate({ vehicle, distanceKm, payloadKg, trafficFactor });
        fb.warnings.push(
          "Vehicle type / historical trips not supplied for ML prediction; used mathematical_fallback."
        );
        return fb;
      }

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), settings.batteryServiceTimeoutMs);
        const body = {
          vehicle_type: requestedType || "Unknown",
          distance_km: Number(distanceKm),
          duration_min: Number(durationMin),
        };
        if (historicalTrips && historicalTrips.length >= 5) {
          body.historical_trips = historicalTrips;
        }
        const resp = await fetch(`${settings.batteryServiceUrl}/energy/predict`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (!resp.ok) {
          let detail = `HTTP ${resp.status}`;
          try {
            const errJson = await resp.json();
            if (errJson?.detail) detail = String(errJson.detail);
          } catch {
            // ignore non-JSON error body
          }
          const fb = computeMathEstimate({ vehicle, distanceKm, payloadKg, trafficFactor });
          fb.warnings.push(
            `ML energy service fallback (${detail}); using mathematical_fallback with preserved provenance.`
          );
          return fb;
        }

        const pred = await resp.json();
        return {
          energyKwh: Number(Number(pred.predicted_energy_kwh).toFixed(3)),
          conservativeEnergyKwh: Number(Number(pred.conservative_energy_kwh).toFixed(3)),
          energyMarginKwh: Number(Number(pred.energy_margin_kwh ?? 0).toFixed(3)),
          source: pred.prediction_source || "trained_ml_model",
          model: pred.model || "ML Energy Estimator",
          withinTrainingRange: pred.within_training_range !== false,
          warnings: Array.isArray(pred.warnings) ? pred.warnings : [],
        };
      } catch (err) {
        const fb = computeMathEstimate({ vehicle, distanceKm, payloadKg, trafficFactor });
        fb.warnings.push(
          `ML energy service unavailable (${err.message}); using mathematical_fallback.`
        );
        return fb;
      }
    },
  };
}

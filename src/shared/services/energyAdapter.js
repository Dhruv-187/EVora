// Pluggable energy consumption estimator integrating EVora Advanced ML (opti-battery-intelligence)
// with a safe mathematical fallback when the ML microservice is disabled or unreachable.

import { settings } from "../config.js";

function computeMathematicalFallback({ vehicle, distanceKm, payloadKg = 0, trafficFactor = 1.0 }) {
  if (distanceKm <= 0) {
    return {
      energyKwh: 0,
      conservativeEnergyKwh: 0,
      energyMarginKwh: 0,
      physicsEnergyKwh: 0,
      source: "mathematical_fallback",
      predictionSource: "mathematical_fallback",
      provenanceLabel: "Scenario Assumption",
      withinTrainingRange: null,
      vehicleAdaptationStatus: "not_applicable",
      warnings: [],
    };
  }
  const maxPayload = Math.max(vehicle.max_payload_kg ?? 1000, 1);
  const baseConsumption = vehicle.consumption_kwh_per_km ?? 0.22;
  const payloadRatio = Math.min(Math.max(payloadKg, 0) / maxPayload, 1.5);
  const payloadMultiplier = 1 + 0.15 * payloadRatio;
  const kwh = Number((distanceKm * baseConsumption * payloadMultiplier * trafficFactor).toFixed(3));
  const conservative = Number((kwh * 1.18).toFixed(3));
  return {
    energyKwh: kwh,
    conservativeEnergyKwh: conservative,
    energyMarginKwh: Number((conservative - kwh).toFixed(3)),
    physicsEnergyKwh: kwh,
    source: "mathematical_fallback",
    predictionSource: "mathematical_fallback",
    provenanceLabel: "Scenario Assumption",
    withinTrainingRange: null,
    vehicleAdaptationStatus: "not_applicable",
    warnings: [],
  };
}

export async function callMlService(path, { method = "POST", body = null, baseUrl = null } = {}) {
  const targetBase = (baseUrl || settings.mlServiceUrl).replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), settings.mlTimeoutMs);
  try {
    const resp = await fetch(`${targetBase}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        ...(body != null ? { "Content-Type": "application/json" } : {}),
      },
      body: body != null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await resp.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { ok: resp.ok, status: resp.status, data: json };
  } finally {
    clearTimeout(timer);
  }
}

export function getEnergyEstimator({ mlServiceUrl = null, mlEnabled = null, mlAdvancedMode = null } = {}) {
  const baseUrl = (mlServiceUrl ?? settings.mlServiceUrl).replace(/\/+$/, "");
  const enabled = mlEnabled ?? settings.mlEnabled;
  const advanced = mlAdvancedMode ?? settings.mlAdvancedMode;

  return {
    source: "mathematical_fallback",

    // Synchronous fallback preserved for unit tests & instant offline math
    estimateKwh({ vehicle, distanceKm, payloadKg = 0, trafficFactor = 1.0 }) {
      return computeMathematicalFallback({ vehicle, distanceKm, payloadKg, trafficFactor });
    },

    // Async estimator querying EVora ML (/energy/predict/conformal or /energy/predict)
    async estimateKwhAsync({
      vehicle,
      distanceKm,
      durationMin = null,
      payloadKg = 0,
      trafficFactor = 1.0,
      ambientTempC = 25.0,
      elevationGainM = 15.0,
      elevationLossM = 15.0,
    }) {
      const fallback = computeMathematicalFallback({ vehicle, distanceKm, payloadKg, trafficFactor });
      if (distanceKm <= 0 || !enabled || !baseUrl) {
        return fallback;
      }

      const safeDur =
        durationMin != null && durationMin > 0.1
          ? durationMin
          : Math.max((distanceKm / 40) * 60, 0.5);
      const avgSpeedKmh = Math.max(3.0, Math.min(130.0, distanceKm / (safeDur / 60)));

      if (advanced) {
        const conformalPayload = {
          vehicle_id: vehicle.vehicle_id || "EV-FLEET-01",
          vehicle_class: vehicle.vehicle_class || "light_commercial_van",
          distance_km: Math.max(0.06, distanceKm),
          duration_min: safeDur,
          avg_speed_kmh: Number(avgSpeedKmh.toFixed(2)),
          curb_mass_kg: vehicle.curb_mass_kg ?? 1800,
          payload_kg: Math.max(0, payloadKg),
          nominal_battery_kwh: vehicle.battery_capacity_kwh ?? 60,
          elevation_gain_m: elevationGainM,
          elevation_loss_m: elevationLossM,
          ambient_temp_c: vehicle.ambient_temp_c ?? ambientTempC,
          start_soc_pct: vehicle.current_soc_pct ?? 75,
          use_kalman_adaptation: true,
        };

        try {
          const res = await callMlService("/energy/predict/conformal", {
            method: "POST",
            body: conformalPayload,
            baseUrl,
          });
          if (res.ok && res.data && res.data.expected_energy_kwh != null) {
            const expected = Number((Number(res.data.expected_energy_kwh) * trafficFactor).toFixed(3));
            const conservative = Number(
              (Number(res.data.conservative_energy_kwh ?? expected * 1.18) * trafficFactor).toFixed(3)
            );
            return {
              energyKwh: expected,
              conservativeEnergyKwh: conservative,
              energyMarginKwh: Number(Math.max(0, conservative - expected).toFixed(3)),
              physicsEnergyKwh: Number(res.data.physics_energy_kwh ?? expected),
              source: "member3_ml",
              predictionSource: res.data.prediction_source || "hybrid_physics_residual_conformal",
              provenanceLabel: res.data.provenance_label || "Trained ML + Conformal Calibration",
              withinTrainingRange: res.data.within_training_range ?? null,
              vehicleAdaptationStatus: res.data.vehicle_adaptation_status || "prior_only",
              warnings: Array.isArray(res.data.warnings) ? res.data.warnings : [],
            };
          }
        } catch {
          // Fall through to legacy endpoint or mathematical fallback
        }
      }

      // Legacy /energy/predict fallback
      try {
        const legacyRes = await callMlService("/energy/predict", {
          method: "POST",
          body: {
            distance_km: Math.max(0.05, distanceKm),
            avg_speed_kmh: Number(avgSpeedKmh.toFixed(2)),
            duration_min: safeDur,
            elevation_gain_m: elevationGainM,
            elevation_loss_m: elevationLossM,
            ambient_temp_c: vehicle.ambient_temp_c ?? ambientTempC,
            vehicle_weight_kg: (vehicle.curb_mass_kg ?? 1800) + Math.max(0, payloadKg),
            start_soc_pct: vehicle.current_soc_pct ?? 75,
          },
          baseUrl,
        });
        if (legacyRes.ok && legacyRes.data && legacyRes.data.predicted_energy_kwh != null) {
          const expected = Number((Number(legacyRes.data.predicted_energy_kwh) * trafficFactor).toFixed(3));
          const conservative = Number((expected * 1.15).toFixed(3));
          return {
            energyKwh: expected,
            conservativeEnergyKwh: conservative,
            energyMarginKwh: Number((conservative - expected).toFixed(3)),
            physicsEnergyKwh: expected,
            source: "member3_ml",
            predictionSource: legacyRes.data.prediction_source || "member3_legacy_ml",
            provenanceLabel: "Existing Validated Model",
            withinTrainingRange: null,
            vehicleAdaptationStatus: "not_applicable",
            warnings: [],
          };
        }
      } catch {
        // Fall through to mathematical fallback
      }

      return {
        ...fallback,
        warnings: [
          `EVora ML service (${baseUrl}) unreachable; using mathematical_fallback.`,
        ],
      };
    },
  };
}

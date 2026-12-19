// Pluggable energy consumption estimator integrating:
// 1) EVora Advanced Hybrid / Conformal ML (:8000 opti-battery-intelligence)
// 2) Legacy Battery Intelligence / Roewe E50 service (:8003 feature/battery-intelligence)
// 3) Safe deterministic mathematical fallback when ML services are disabled/unreachable

import { settings } from "../config.js";

function computeMathEstimate({ vehicle, distanceKm, payloadKg = 0, trafficFactor = 1.0 }) {
  if (distanceKm <= 0) {
    return {
      energyKwh: 0,
      conservativeEnergyKwh: 0,
      energyMarginKwh: 0,
      physicsEnergyKwh: 0,
      source: "mathematical_fallback",
      predictionSource: "mathematical_fallback",
      provenanceLabel: "Scenario Assumption",
      model: "Mathematical Consumption Formula",
      withinTrainingRange: true,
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
    model: "Mathematical Consumption Formula",
    withinTrainingRange: true,
    vehicleAdaptationStatus: "not_applicable",
    warnings: [],
  };
}

export async function callMlService(path, { method = "POST", body = null, baseUrl = null, timeoutMs = null } = {}) {
  const targetBase = (baseUrl || settings.mlServiceUrl).replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs ?? settings.mlTimeoutMs);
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
  const hasExplicitMlUrl = mlServiceUrl !== null;
  const baseUrl = (mlServiceUrl ?? settings.mlServiceUrl).replace(/\/+$/, "");
  const enabled = mlEnabled ?? settings.mlEnabled;
  const advanced = mlAdvancedMode ?? settings.mlAdvancedMode;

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
      ambientTempC = 25.0,
      elevationGainM = 15.0,
      elevationLossM = 15.0,
    }) {
      const fallback = computeMathEstimate({ vehicle, distanceKm, payloadKg, trafficFactor });
      if (distanceKm <= 0) return fallback;

      const safeDur =
        durationMin != null && durationMin > 0.1
          ? durationMin
          : Math.max((distanceKm / 35) * 60, 0.5);
      const avgSpeedKmh = Math.max(3.0, Math.min(130.0, distanceKm / (safeDur / 60)));

      // 1) Primary: EVora Advanced Hybrid / Conformal ML Service (:8000)
      if (enabled && baseUrl) {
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
                model: res.data.model_name || "Hybrid Physics + Conformal XGBoost",
                withinTrainingRange: res.data.within_training_range !== false,
                vehicleAdaptationStatus: res.data.vehicle_adaptation_status || "prior_only",
                warnings: Array.isArray(res.data.warnings) ? res.data.warnings : [],
              };
            }
          } catch {
            // Fall through to secondary ML or mathematical fallback
          }
        }

        // Legacy /energy/predict on baseUrl (Member 3 standalone server)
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
              model: "Member 3 Validated ML",
              withinTrainingRange: true,
              vehicleAdaptationStatus: "not_applicable",
              warnings: [],
            };
          }
        } catch {
          // Fall through
        }
      }

      // 2) Secondary: Battery Intelligence service (:8003 Roewe E50 / historical trips) when baseUrl wasn't explicitly pinned
      if (!hasExplicitMlUrl && settings.batteryServiceUrl && durationMin > 0) {
        const requestedType = (vehicle.ml_vehicle_type || vehicle.vehicle_type || "").trim();
        const historicalTrips = Array.isArray(vehicle.historical_trips) ? vehicle.historical_trips : null;
        if (requestedType || (historicalTrips && historicalTrips.length >= 5)) {
          try {
            const body = {
              vehicle_type: requestedType || "Unknown",
              distance_km: Number(distanceKm),
              duration_min: Number(durationMin),
              ...(historicalTrips && historicalTrips.length >= 5 ? { historical_trips: historicalTrips } : {}),
            };
            const batRes = await callMlService("/energy/predict", {
              method: "POST",
              body,
              baseUrl: settings.batteryServiceUrl,
              timeoutMs: settings.batteryServiceTimeoutMs,
            });
            if (batRes.ok && batRes.data && batRes.data.predicted_energy_kwh != null) {
              const pred = batRes.data;
              return {
                energyKwh: Number(Number(pred.predicted_energy_kwh).toFixed(3)),
                conservativeEnergyKwh: Number(Number(pred.conservative_energy_kwh).toFixed(3)),
                energyMarginKwh: Number(Number(pred.energy_margin_kwh ?? 0).toFixed(3)),
                physicsEnergyKwh: Number(Number(pred.predicted_energy_kwh).toFixed(3)),
                source: "member3_ml",
                predictionSource: pred.prediction_source || "trained_ml_model",
                provenanceLabel: "Battery Intelligence Validated Model",
                model: pred.model || "ML Energy Estimator",
                withinTrainingRange: pred.within_training_range !== false,
                vehicleAdaptationStatus: "not_applicable",
                warnings: Array.isArray(pred.warnings) ? pred.warnings : [],
              };
            }
          } catch {
            // Fall through to mathematical fallback
          }
        }
      }

      // 3) Mathematical fallback with explicit warning
      return {
        ...fallback,
        warnings: [
          `EVora ML service (${baseUrl || settings.batteryServiceUrl}) unreachable; using mathematical_fallback.`,
        ],
      };
    },
  };
}

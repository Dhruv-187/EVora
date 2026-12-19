"""Drop-in Member 3 ML adapter matching VoltRoute's app.services.energy_adapter contract."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, Protocol

from src.fleet_intelligence_service import EVBatteryIntelligenceService

EnergySource = Literal["mathematical_fallback", "member3_ml"]


class FleetVehicleLike(Protocol):
    vehicle_id: str
    battery_capacity_kwh: float
    current_soc_pct: float
    max_payload_kg: float
    consumption_kwh_per_km: float


@dataclass
class MLEnergyEstimate:
    energy_kwh: float
    source: EnergySource = "member3_ml"


class Member3MLEnergyEstimator:
    """Drop-in ML implementation for VoltRoute's `app/services/energy_adapter.py`.

    Usage inside `app/services/energy_adapter.py`:
        from src.voltroute_adapter import Member3MLEnergyEstimator
        _ML_ESTIMATOR = Member3MLEnergyEstimator()
    """

    def __init__(self, model_choice: str = "best") -> None:
        self._service = EVBatteryIntelligenceService(model_choice=model_choice)

    @property
    def source(self) -> EnergySource:
        return "member3_ml"

    def estimate_kwh(
        self,
        *,
        vehicle: FleetVehicleLike | Any,
        distance_km: float,
        payload_kg: float = 0.0,
        traffic_factor: float = 1.0,
        ambient_temp_c: float = 20.0,
        elevation_gain_m: float = 15.0,
        elevation_loss_m: float = 15.0,
    ) -> MLEnergyEstimate:
        if distance_km <= 0:
            return MLEnergyEstimate(energy_kwh=0.0, source=self.source)

        tf = max(0.7, min(float(traffic_factor), 2.0))
        # Heavier traffic reduces average speed and increases stop_ratio
        avg_speed_kmh = max(12.0, 46.0 / tf)
        stop_ratio = min(0.65, max(0.05, 0.14 * tf))

        # Estimate vehicle curb weight from battery capacity & max payload class
        est_curb_weight_kg = 1350.0 + (float(vehicle.battery_capacity_kwh) * 9.5)
        active_weight_kg = est_curb_weight_kg + max(0.0, float(payload_kg))

        pred_kwh = self._service.predict_energy_kwh(
            {
                "distance_km": float(distance_km),
                "avg_speed_kmh": avg_speed_kmh,
                "stop_ratio": stop_ratio,
                "elevation_gain_m": float(elevation_gain_m),
                "elevation_loss_m": float(elevation_loss_m),
                "ambient_temp_c": float(ambient_temp_c),
                "vehicle_weight_kg": active_weight_kg,
                "start_soc_pct": float(vehicle.current_soc_pct),
                "is_pure_ev": 1.0,
            }
        )

        # Calibrate smoothly toward vehicle's rated class consumption if significantly heavier/lighter
        rated_ratio = float(vehicle.consumption_kwh_per_km) / 0.18
        calibrated_kwh = pred_kwh * (0.65 + 0.35 * max(0.6, min(rated_ratio, 2.2)))

        return MLEnergyEstimate(energy_kwh=round(calibrated_kwh, 3), source=self.source)

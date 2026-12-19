"""Pluggable energy consumption estimator (Member 3 adapter with mathematical fallback)."""

from abc import ABC, abstractmethod
from dataclasses import dataclass

from app.schemas.fleet import EnergySource, FleetVehicle


@dataclass
class EnergyEstimate:
    energy_kwh: float
    source: EnergySource


class EnergyEstimator(ABC):
    """Interface allowing Member 3's ML endpoint to drop in cleanly later."""

    @property
    @abstractmethod
    def source(self) -> EnergySource:
        ...

    @abstractmethod
    def estimate_kwh(
        self,
        *,
        vehicle: FleetVehicle,
        distance_km: float,
        payload_kg: float = 0.0,
        traffic_factor: float = 1.0,
    ) -> EnergyEstimate:
        ...


class MathematicalEnergyFallback(EnergyEstimator):
    """
    Physics-inspired fallback energy model used until Member 3's ML model is integrated.

    energy_kwh = distance_km * base_kwh_per_km * (1 + 0.15 * payload_ratio) * traffic_factor
    """

    @property
    def source(self) -> EnergySource:
        return "mathematical_fallback"

    def estimate_kwh(
        self,
        *,
        vehicle: FleetVehicle,
        distance_km: float,
        payload_kg: float = 0.0,
        traffic_factor: float = 1.0,
    ) -> EnergyEstimate:
        if distance_km <= 0:
            return EnergyEstimate(energy_kwh=0.0, source=self.source)
        payload_ratio = min(max(payload_kg, 0.0) / max(vehicle.max_payload_kg, 1.0), 1.5)
        payload_multiplier = 1.0 + 0.15 * payload_ratio
        kwh = distance_km * vehicle.consumption_kwh_per_km * payload_multiplier * traffic_factor
        return EnergyEstimate(energy_kwh=round(kwh, 3), source=self.source)


def get_energy_estimator() -> EnergyEstimator:
    return MathematicalEnergyFallback()

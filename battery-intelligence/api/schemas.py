
from pydantic import BaseModel, ConfigDict, Field


class ValidatedModel(BaseModel):

    model_config = ConfigDict(
        allow_inf_nan=False
    )


class HistoricalTrip(ValidatedModel):

    distance_km: float = Field(gt=0)

    duration_min: float = Field(gt=0)

    energy_kwh: float = Field(gt=0)


class EnergyRequest(ValidatedModel):

    vehicle_type: str = Field(min_length=1)

    distance_km: float = Field(gt=0)

    duration_min: float = Field(gt=0)

    historical_trips: list[HistoricalTrip] | None = None


class BatteryRequest(ValidatedModel):

    vehicle_type: str = Field(min_length=1)

    battery_capacity_kwh: float = Field(gt=0)

    soc: float = Field(ge=0, le=100)

    soh: float = Field(gt=0, le=100)

    distance_km: float = Field(gt=0)

    duration_min: float = Field(gt=0)

    reserve_soc: float = Field(
        default=10,
        ge=0,
        lt=100
    )

    historical_trips: list[HistoricalTrip] | None = None


class CommercialBatteryRequest(ValidatedModel):

    battery_capacity_kwh: float = Field(gt=0)

    soc: float = Field(ge=0, le=100)

    soh: float = Field(gt=0, le=100)

    distance_km: float = Field(gt=0)

    duration_min: float = Field(gt=0)

    reserve_soc: float = Field(
        default=10,
        ge=0,
        lt=100
    )


class ChargingRequest(ValidatedModel):

    required_energy_kwh: float = Field(ge=0)

    charger_power_kw: float = Field(gt=0)

    vehicle_max_charging_power_kw: float = Field(gt=0)

    charging_efficiency: float = Field(
        gt=0,
        le=1
    )

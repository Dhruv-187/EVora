
import math

from src.predict import predict_energy


def analyze_battery(
    vehicle_type,
    battery_capacity_kwh,
    soc,
    soh,
    distance_km,
    duration_min,
    reserve_soc=10,
    historical_trips=None
):

    numeric_inputs = [
        battery_capacity_kwh,
        soc,
        soh,
        distance_km,
        duration_min,
        reserve_soc
    ]

    if not all(
        math.isfinite(value)
        for value in numeric_inputs
    ):
        raise ValueError(
            "Inputs must be finite numbers."
        )

    if battery_capacity_kwh <= 0:
        raise ValueError(
            "Invalid battery capacity."
        )

    if not 0 <= soc <= 100:
        raise ValueError(
            "SOC must be between 0 and 100."
        )

    if not 0 < soh <= 100:
        raise ValueError(
            "SOH must be above 0 and up to 100."
        )

    if not 0 <= reserve_soc < 100:
        raise ValueError(
            "Invalid battery reserve."
        )

    # Predict route energy consumption

    prediction = predict_energy(
        distance_km,
        duration_min,
        vehicle_type,
        historical_trips
    )

    required_energy = prediction[
        "conservative_energy_kwh"
    ]

    # Effective battery capacity

    effective_capacity = (
        battery_capacity_kwh * soh / 100
    )

    current_energy = (
        effective_capacity * soc / 100
    )

    reserve_energy = (
        effective_capacity * reserve_soc / 100
    )

    usable_energy = max(
        0,
        current_energy - reserve_energy
    )

    # Remaining battery energy

    remaining_energy = (
        current_energy - required_energy
    )

    # Estimated arrival SOC

    if remaining_energy >= 0:

        arrival_soc = (
            remaining_energy /
            effective_capacity
        ) * 100

    else:
        arrival_soc = None

    # Energy consumption per kilometre

    energy_per_km = (
        required_energy / distance_km
    )

    # Driving range above reserve

    estimated_range = (
        usable_energy / energy_per_km
        if energy_per_km > 0
        else None
    )

    # Additional charging required

    charging_required = max(
        0,
        required_energy
        + reserve_energy
        - current_energy
    )

    # Maximum energy possible before departure

    maximum_topup_energy = max(
        0,
        effective_capacity - current_energy
    )

    preventive_charging = min(
        charging_required,
        maximum_topup_energy
    )

    # Check if intermediate charging is required

    intermediate_charging = (
        required_energy + reserve_energy
        > effective_capacity
    )

    # Determine route energy feasibility

    if not prediction["within_training_range"]:

        status = "UNVERIFIED_PREDICTION"
        route_feasible = None

    elif intermediate_charging:

        status = "INTERMEDIATE_CHARGING_REQUIRED"
        route_feasible = False

    elif remaining_energy < reserve_energy:

        status = "CHARGING_REQUIRED"
        route_feasible = False

    else:

        status = "ENERGY_FEASIBLE"
        route_feasible = True

    return {
        "vehicle_type": vehicle_type,

        "battery": {
            "original_usable_capacity_kwh":
                battery_capacity_kwh,

            "effective_capacity_kwh":
                round(effective_capacity, 2),

            "current_soc":
                soc,

            "current_soh":
                soh,

            "current_energy_kwh":
                round(current_energy, 2),

            "reserve_energy_kwh":
                round(reserve_energy, 2),

            "usable_energy_kwh":
                round(usable_energy, 2)
        },

        "energy_prediction": prediction,

        "route_analysis": {

            "arrival_soc": (
                round(arrival_soc, 2)
                if arrival_soc is not None
                else None
            ),

            "remaining_range_km": (
                round(estimated_range, 2)
                if estimated_range is not None
                else None
            ),

            "charging_required_kwh":
                round(charging_required, 2),

            "preventive_charging_kwh":
                round(preventive_charging, 2),

            "maximum_topup_energy_kwh":
                round(maximum_topup_energy, 2),

            "intermediate_charging":
                intermediate_charging,

            "route_feasible":
                route_feasible,

            "status":
                status
        }
    }

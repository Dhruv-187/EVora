
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from api.schemas import (
    EnergyRequest,
    BatteryRequest,
    ChargingRequest,
    CommercialBatteryRequest
)

from src.predict import predict_energy, bundle

from src.battery import analyze_battery

from src.telemetry import (
    get_vehicles,
    get_vehicle_telemetry,
    get_vehicle_summary
)

from src.commercial_fleet import (
    router as commercial_router,
    get_energy_history,
    load_dataset,
    filter_truck
)

from src.live_monitor import router as monitor_router


# Initialize FastAPI application

app = FastAPI(
    title="VoltGuard Battery Intelligence",
    description=(
        "ML-powered EV Energy Prediction, "
        "Battery Analytics, Commercial Fleet "
        "and Dynamic Battery Monitoring"
    ),
    version="2.0.0"
)


# CORS configuration

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"]
)


# Register routers

app.include_router(commercial_router)

app.include_router(monitor_router)


# Home endpoint

@app.get("/", tags=["System"])
def home():

    return {
        "service": "VoltGuard Battery Intelligence",
        "version": "2.0.0",
        "status": "running",

        "modules": [
            "Energy Prediction",
            "Battery Intelligence",
            "Historical Telemetry",
            "Commercial Fleet",
            "Charging Estimation",
            "Dynamic Battery Monitoring"
        ]
    }


# Health check

@app.get("/health", tags=["System"])
def health():

    return {
        "status": "healthy",
        "model_loaded": True,
        "commercial_router_registered": True,
        "monitoring_router_registered": True
    }


# Model information

@app.get("/model/info", tags=["Machine Learning"])
def model_info():

    return {
        "model": bundle["model_name"],

        "vehicle_type":
            bundle["vehicle_type"],

        "features":
            bundle["features"],

        "metrics":
            bundle["metrics"],

        "training_ranges":
            bundle["training_ranges"],

        "energy_margin_kwh":
            bundle["energy_margin_kwh"]
    }


# ML energy prediction

@app.post("/energy/predict", tags=["Machine Learning"])
def energy_prediction(data: EnergyRequest):

    try:

        return predict_energy(
            **data.model_dump()
        )

    except ValueError as error:

        raise HTTPException(
            status_code=400,
            detail=str(error)
        )


# General battery analysis

@app.post("/battery/analyze", tags=["Battery Intelligence"])
def battery_analysis(data: BatteryRequest):

    try:

        return analyze_battery(
            **data.model_dump()
        )

    except ValueError as error:

        raise HTTPException(
            status_code=400,
            detail=str(error)
        )


# Registered historical passenger vehicles

@app.get("/vehicles", tags=["Vehicle Telemetry"])
def vehicles():

    vehicle_ids = get_vehicles()

    return {
        "total_vehicles": len(vehicle_ids),

        "vehicles": vehicle_ids,

        "data_source": "historical_dataset"
    }


# Retrieve vehicle telemetry

@app.get(
    "/telemetry/{vehicle_id}",
    tags=["Vehicle Telemetry"]
)
def telemetry(
    vehicle_id: int,
    limit: int = Query(default=20, ge=1, le=100)
):

    result = get_vehicle_telemetry(
        vehicle_id,
        limit
    )

    if result is None:

        raise HTTPException(
            status_code=404,
            detail="Vehicle not found"
        )

    return result


# Vehicle summary

@app.get(
    "/vehicles/{vehicle_id}/summary",
    tags=["Vehicle Telemetry"]
)
def vehicle_summary(vehicle_id: int):

    result = get_vehicle_summary(vehicle_id)

    if result is None:

        raise HTTPException(
            status_code=404,
            detail="Vehicle not found"
        )

    return result


# Charging duration estimation

@app.post(
    "/charging/estimate",
    tags=["Charging Intelligence"]
)
def charging_estimate(data: ChargingRequest):

    effective_power = min(
        data.charger_power_kw,
        data.vehicle_max_charging_power_kw
    )

    grid_energy = (
        data.required_energy_kwh /
        data.charging_efficiency
    )

    charging_minutes = (
        grid_energy / effective_power
    ) * 60

    return {
        "required_battery_energy_kwh":
            data.required_energy_kwh,

        "effective_charging_power_kw":
            effective_power,

        "estimated_grid_energy_kwh":
            round(grid_energy, 2),

        "estimated_charging_duration_min":
            round(charging_minutes, 2),

        "data_type":
            "estimated_charging_duration"
    }


# Unified commercial battery analysis

def commercial_battery_analysis(
    truck_id: str,
    data: CommercialBatteryRequest
):

    history_df = get_energy_history(truck_id)

    historical_trips = history_df[[
        "distance_km",
        "duration_min",
        "energy_kwh"
    ]].to_dict(orient="records")

    vehicles_df = load_dataset("vehicles.csv")

    vehicle = filter_truck(
        vehicles_df,
        truck_id
    ).iloc[0]

    vehicle_type = (
        f"{vehicle['make']} {vehicle['model']}"
    )

    try:

        result = analyze_battery(
            vehicle_type=vehicle_type,

            battery_capacity_kwh=
                data.battery_capacity_kwh,

            soc=data.soc,

            soh=data.soh,

            distance_km=data.distance_km,

            duration_min=data.duration_min,

            reserve_soc=data.reserve_soc,

            historical_trips=historical_trips
        )

        return {
            "truck_id": truck_id.upper(),

            "historical_records_used":
                len(historical_trips),

            **result
        }

    except ValueError as error:

        raise HTTPException(
            status_code=400,
            detail=str(error)
        )


# Register commercial analysis only if not already
# registered inside commercial_fleet.py

if not any(
    getattr(route, "path", None)
    == "/commercial/{truck_id}/analyze"

    and "POST" in getattr(
        route, "methods", set()
    )

    for route in app.routes
):

    app.add_api_route(
        "/commercial/{truck_id}/analyze",
        commercial_battery_analysis,
        methods=["POST"],
        tags=["Commercial Fleet"]
    )

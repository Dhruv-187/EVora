
import asyncio
import json
import sqlite3

from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

import pandas as pd

from fastapi import (
    APIRouter,
    HTTPException,
    WebSocket,
    WebSocketDisconnect
)

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    AwareDatetime
)

from src.commercial_fleet import (
    load_dataset,
    filter_truck,
    to_records
)


BASE_DIR = Path(__file__).resolve().parents[1]

DB_PATH = BASE_DIR / "outputs/telemetry.db"

router = APIRouter(
    prefix="/monitor",
    tags=["Dynamic Battery Monitoring"]
)


# Request schemas

class ChargingProgressRequest(BaseModel):

    model_config = ConfigDict(allow_inf_nan=False)

    usable_capacity_kwh: float = Field(gt=0)

    initial_soc: float = Field(ge=0, le=100)

    target_soc: float = Field(gt=0, le=100)

    charger_power_kw: float = Field(gt=0)

    vehicle_max_charging_power_kw: float = Field(gt=0)

    elapsed_minutes: float = Field(ge=0)

    efficiency: float = Field(gt=0, le=1)


class TelemetryReading(BaseModel):

    model_config = ConfigDict(allow_inf_nan=False)

    vehicle_id: str = Field(min_length=1)

    timestamp: AwareDatetime

    soc: float = Field(ge=0, le=100)

    soh: float | None = Field(
        default=None, gt=0, le=100
    )

    voltage_v: float | None = Field(
        default=None, gt=0
    )

    current_a: float | None = None

    battery_temperature_c: float | None = None

    charging_power_kw: float | None = Field(
        default=None, ge=0
    )

    charging_status: Literal[
        "charging",
        "discharging",
        "idle",
        "unknown"
    ]

    source: Literal[
        "manual",
        "vehicle_gateway",
        "oem_api"
    ]


# SQLite database

def get_connection():

    DB_PATH.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    connection = sqlite3.connect(DB_PATH)

    connection.execute("""
        CREATE TABLE IF NOT EXISTS telemetry (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            vehicle_id TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            received_at TEXT NOT NULL,
            payload TEXT NOT NULL
        )
    """)

    connection.commit()

    return connection


# Receive actual vehicle telemetry

@router.post("/telemetry")

def receive_telemetry(data: TelemetryReading):

    timestamp = data.timestamp.astimezone(
        timezone.utc
    ).isoformat()

    received_at = datetime.now(
        timezone.utc
    ).isoformat()

    payload = data.model_dump(mode="json")

    payload["timestamp"] = timestamp

    payload["received_at"] = received_at

    connection = get_connection()

    try:

        connection.execute("""
            INSERT INTO telemetry
            (vehicle_id, timestamp, received_at, payload)
            VALUES (?, ?, ?, ?)
        """, (
            data.vehicle_id,
            timestamp,
            received_at,
            json.dumps(payload)
        ))

        connection.commit()

    finally:

        connection.close()

    return {
        "status": "reading_stored",
        "vehicle_id": data.vehicle_id,
        "timestamp": timestamp,
        "source": data.source
    }


# Retrieve latest submitted battery reading

@router.get("/telemetry/{vehicle_id}/latest")

def latest_telemetry(vehicle_id: str):

    connection = get_connection()

    try:

        result = connection.execute("""
            SELECT payload
            FROM telemetry
            WHERE vehicle_id = ?
            ORDER BY timestamp DESC, id DESC
            LIMIT 1
        """, (vehicle_id,)).fetchone()

    finally:

        connection.close()

    if result is None:

        raise HTTPException(
            status_code=404,
            detail="No submitted telemetry available."
        )

    payload = json.loads(result[0])

    timestamp = datetime.fromisoformat(
        payload["timestamp"]
    )

    age_seconds = (
        datetime.now(timezone.utc)
        - timestamp
    ).total_seconds()

    return {
        "reading": payload,
        "reading_age_seconds": round(age_seconds, 2),
        "source_verified": False
    }


# Calculate estimated charging progress

@router.post("/charging/progress")

def charging_progress(
    data: ChargingProgressRequest
):

    if data.target_soc < data.initial_soc:
        raise HTTPException(
            status_code=400,
            detail="Target SOC cannot be below initial SOC."
        )

    capacity = data.usable_capacity_kwh

    initial_energy = (
        capacity * data.initial_soc / 100
    )

    target_energy = (
        capacity * data.target_soc / 100
    )

    required_energy = max(
        0,
        target_energy - initial_energy
    )

    effective_input_power = min(
        data.charger_power_kw,
        data.vehicle_max_charging_power_kw
    )

    effective_battery_power = (
        effective_input_power * data.efficiency
    )

    energy_added = min(

        required_energy,

        effective_battery_power
        * data.elapsed_minutes / 60
    )

    current_energy = (
        initial_energy + energy_added
    )

    estimated_soc = (
        current_energy / capacity
    ) * 100

    remaining_energy = max(
        0,
        required_energy - energy_added
    )

    remaining_minutes = (
        remaining_energy /
        effective_battery_power
    ) * 60

    progress = (
        energy_added / required_energy * 100
        if required_energy > 0
        else 100
    )

    return {

        "data_type": "estimated_charging_progress",

        "initial_soc": data.initial_soc,

        "target_soc": data.target_soc,

        "estimated_current_soc": round(
            estimated_soc, 2
        ),

        "effective_input_power_kw":
            round(effective_input_power, 2),

        "estimated_energy_added_kwh":
            round(energy_added, 2),

        "estimated_grid_energy_kwh":
            round(energy_added / data.efficiency, 2),

        "remaining_energy_kwh":
            round(remaining_energy, 2),

        "remaining_charging_minutes":
            round(remaining_minutes, 2),

        "progress_percent":
            round(progress, 2),

        "status": (
            "ESTIMATED_TARGET_REACHED"
            if remaining_energy <= 1e-8
            else "ESTIMATED_CHARGING"
        )
    }


# Replay actual historical telemetry

@router.websocket("/replay/{truck_id}")

async def replay_telemetry(
    websocket: WebSocket,
    truck_id: str,
    speed: float = 120,
    limit: int = 100
):

    await websocket.accept()

    if not 1 <= speed <= 10000 or not 1 <= limit <= 5000:

        await websocket.send_json({
            "error": "Invalid replay speed or limit."
        })

        await websocket.close()
        return

    try:

        df = load_dataset("vehicle_status.csv")

        df = filter_truck(df, truck_id)

        df["timestamp_utc"] = pd.to_datetime(
            df["timestamp_utc"],
            errors="coerce",
            utc=True
        )

        df = (
            df.dropna(subset=["timestamp_utc"])
            .sort_values("timestamp_utc")
            .drop_duplicates(subset=["timestamp_utc"])
            .dropna(subset=["soc_pct"])
        )

        df["soc_pct"] = pd.to_numeric(
            df["soc_pct"],
            errors="coerce"
        )

        df = df[
            df["soc_pct"].between(0, 100)
        ].head(limit)

        if df.empty:

            await websocket.send_json({
                "error": "No valid telemetry records."
            })

            await websocket.close()
            return

        columns = [
            "timestamp_utc",
            "soc_pct",
            "range_km",
            "speed_kmh",
            "charging_status",
            "charging_power_kw",
            "ambient_temp_c"
        ]

        available = [
            col for col in columns
            if col in df.columns
        ]

        records = to_records(df[available])

        previous_timestamp = None

        for index, record in enumerate(records):

            current_timestamp = pd.to_datetime(
                record["timestamp_utc"],
                utc=True
            )

            if previous_timestamp is not None:

                delay = (
                    current_timestamp -
                    previous_timestamp
                ).total_seconds() / speed

                await asyncio.sleep(max(0, delay))

            await websocket.send_json({

                "event": "telemetry_update",

                "truck_id": truck_id.upper(),

                "data_source":
                    "TwentyForty Open eHGV",

                "is_live": False,

                "mode": "historical_replay",

                "replay_speed": speed,

                "record_number": index + 1,

                "total_records": len(records),

                "telemetry": record
            })

            previous_timestamp = current_timestamp

        await websocket.send_json({
            "event": "replay_completed"
        })

        await websocket.close()

    except WebSocketDisconnect:

        return

    except Exception as error:

        await websocket.send_json({
            "event": "replay_error",
            "detail": str(error)
        })

        await websocket.close()

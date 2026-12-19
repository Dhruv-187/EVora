from fastapi import APIRouter

from app.schemas.charger import Charger
from app.schemas.schedule import ScheduleRequest, ScheduleResponse
from app.services.ocm_client import ocm_client
from app.services.scheduler import build_charging_schedule

router = APIRouter(tags=["Charging Schedule"])


@router.post("/charging/schedule", response_model=ScheduleResponse)
async def create_charging_schedule(payload: ScheduleRequest) -> ScheduleResponse:
    station_lookup: dict[str, Charger] = {ch.id: ch for ch in payload.station_catalog}

    missing_ids = [
        sid
        for job in payload.jobs
        for sid in job.candidate_station_ids
        if sid not in station_lookup
    ]
    if missing_ids:
        cached = ocm_client.get_cached_stations_by_ids(list(dict.fromkeys(missing_ids)))
        station_lookup.update(cached)

    return build_charging_schedule(payload, station_lookup)

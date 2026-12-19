from fastapi import APIRouter

from app.schemas.route_match import AlongRouteRequest, AlongRouteResponse
from app.services.route_charging import analyze_route_chargers

router = APIRouter(tags=["Route Charging"])


@router.post("/chargers/along-route", response_model=AlongRouteResponse)
async def chargers_along_route(payload: AlongRouteRequest) -> AlongRouteResponse:
    return await analyze_route_chargers(payload)

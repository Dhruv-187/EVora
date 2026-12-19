from datetime import datetime, timezone

from app.schemas.charger import Charger, ConnectorInfo, Location
from app.schemas.schedule import ChargingJob, ScheduleRequest
from app.services.duration_model import estimate_charge_duration
from app.services.normalizer import normalize_connector_name, normalize_ocm_poi
from app.services.ocpi_adapter import apply_ocpi_locations_payload
from app.services.scheduler import build_charging_schedule
from app.services.spatial_matcher import match_chargers_along_route


def _make_charger(
    station_id: str,
    lon: float,
    lat: float,
    power_kw: float = 60.0,
    quantity: int = 1,
    operator: str = "OpA",
    conn_type: str = "CCS2",
    status: str = "operational",
) -> Charger:
    return Charger(
        id=station_id,
        name=f"Station {station_id}",
        operator=operator,
        location=Location(lat=lat, lon=lon),
        connectors=[
            ConnectorInfo(
                type=conn_type,
                raw_type=conn_type,
                power_kw=power_kw,
                current_type="DC" if conn_type in {"CCS2", "CHAdeMO"} else "AC",
                quantity=quantity,
            )
        ],
        max_power_kw=power_kw,
        total_points=quantity,
        operational_status=status,
    )


def test_connector_normalization_and_data_honesty():
    assert normalize_connector_name("CCS (Type 2)") == "CCS2"
    assert normalize_connector_name("Type 2 (Socket Only)") == "Type2"
    assert normalize_connector_name("CHAdeMO") == "CHAdeMO"

    poi = {
        "ID": 999,
        "AddressInfo": {"Title": "Test Hub", "Latitude": 28.61, "Longitude": 77.21},
        "StatusType": {"ID": 50, "IsOperational": True},
        "Connections": [{"ConnectionTypeID": 33, "PowerKW": 60, "Quantity": 2}],
    }
    charger = normalize_ocm_poi(poi)
    assert charger is not None
    assert charger.operational_status == "operational"
    # Crucial guardrail: OCM listing must never claim confirmed live availability
    assert charger.live_availability_status == "unknown"
    assert charger.availability_source == "ocm_static_listing"


def test_spatial_matching_corridor_and_ordering():
    # Straight east-west line along lat 28.61
    route = [[77.20, 28.61], [77.35, 28.61]]
    s_early = _make_charger("s1", lon=77.22, lat=28.615)  # ~0.55 km off route
    s_late = _make_charger("s2", lon=77.30, lat=28.612)   # ~0.22 km off route
    s_far = _make_charger("s3", lon=77.25, lat=28.72)     # ~12 km off route (excluded)

    length_km, matches = match_chargers_along_route(route, [s_late, s_far, s_early], corridor_km=3.0)
    assert length_km > 10.0
    assert [m.charger.id for m in matches] == ["s1", "s2"]
    assert matches[0].distance_along_route_km < matches[1].distance_along_route_km


def test_duration_model_applies_cc_cv_taper_above_80_pct():
    conn = ConnectorInfo(type="CCS2", raw_type="CCS2", power_kw=100.0, current_type="DC", quantity=1)
    low_band = estimate_charge_duration(
        battery_capacity_kwh=60.0,
        current_soc_pct=60.0,
        target_soc_pct=80.0,
        connector=conn,
        max_dc_power_kw=50.0,  # vehicle-limited to 50 kW
        max_ac_power_kw=11.0,
        charger_efficiency=0.90,
        plug_in_overhead_min=0.0,
    )
    high_band = estimate_charge_duration(
        battery_capacity_kwh=60.0,
        current_soc_pct=80.0,
        target_soc_pct=100.0,
        connector=conn,
        max_dc_power_kw=50.0,
        max_ac_power_kw=11.0,
        charger_efficiency=0.90,
        plug_in_overhead_min=0.0,
    )
    assert low_band.effective_power_kw == 50.0
    assert high_band.estimated_duration_min > low_band.estimated_duration_min


def test_scheduler_prevents_overlap_and_uses_backup():
    s1 = _make_charger("s1", lon=77.22, lat=28.61, power_kw=60.0, quantity=1, operator="OpA")
    s2 = _make_charger("s2", lon=77.23, lat=28.61, power_kw=60.0, quantity=1, operator="OpB")
    t0 = datetime(2026, 12, 19, 9, 0, tzinfo=timezone.utc)
    t_end = datetime(2026, 12, 19, 10, 0, tzinfo=timezone.utc)

    req = ScheduleRequest(
        jobs=[
            ChargingJob(
                job_id="j1",
                vehicle_id="EV-1",
                arrival_time=t0,
                latest_departure_time=t_end,
                current_soc_pct=40.0,
                target_soc_pct=80.0,
                battery_capacity_kwh=60.0,
                max_dc_power_kw=60.0,
                supported_connectors=["CCS2"],
                priority=1,
                candidate_station_ids=["s1", "s2"],
            ),
            ChargingJob(
                job_id="j2",
                vehicle_id="EV-2",
                arrival_time=t0,
                latest_departure_time=t_end,
                current_soc_pct=40.0,
                target_soc_pct=80.0,
                battery_capacity_kwh=60.0,
                max_dc_power_kw=60.0,
                supported_connectors=["CCS2"],
                priority=2,
                candidate_station_ids=["s1", "s2"],
            ),
        ],
        station_catalog=[s1, s2],
        allow_backup_reassignment=True,
    )
    res = build_charging_schedule(req, {"s1": s1, "s2": s2})
    assert len(res.scheduled_sessions) == 2
    assert len(res.unscheduled_jobs) == 0
    assert res.conflicts_prevented == 1
    by_job = {s.job_id: s for s in res.scheduled_sessions}
    assert by_job["j1"].station_id == "s1"
    assert by_job["j2"].station_id == "s2"
    assert by_job["j2"].used_backup_station is True


def test_ocpi_locations_enrichment():
    s1 = _make_charger("ocm-1001", lon=77.2167, lat=28.6315)
    payload = [
        {
            "id": "1001",
            "coordinates": {"latitude": "28.6315", "longitude": "77.2167"},
            "last_updated": "2026-12-19T06:00:00Z",
            "evses": [{"status": "AVAILABLE"}, {"status": "CHARGING"}],
        }
    ]
    updated, matched = apply_ocpi_locations_payload([s1], payload)
    assert matched == 1
    assert updated[0].availability_source == "ocpi_live"
    assert updated[0].live_availability_status == "available"
    assert updated[0].available_connectors_live == 1

import { mlHttp, opsHttp } from "./client";
import type { ChargerStation } from "../types/voltguard";

export interface FetchChargersParams {
  lat?: number;
  lon?: number;
  radius_km?: number;
  connectors?: string;
  min_power_kw?: number;
  operational_only?: boolean;
  require_live_availability?: boolean;
  limit?: number;
}

export async function fetchChargers(params: FetchChargersParams): Promise<{
  meta: {
    total_returned: number;
    static_source: string;
    live_feed_active: boolean;
    fetched_at: string;
    cache_hit: boolean;
    warnings: string[];
  };
  chargers: ChargerStation[];
}> {
  const { data } = await opsHttp.get("/chargers", { params });
  return data;
}

export async function fetchChargersAlongRoute(payload: {
  route_id?: string;
  geometry: { type: "LineString"; coordinates: [number, number][] };
  corridor_km?: number;
  station_catalog?: any[];
  vehicle: {
    vehicle_id: string;
    battery_capacity_kwh: number;
    max_dc_power_kw?: number;
    max_ac_power_kw?: number;
    supported_connectors: string[];
    current_soc_pct: number;
    target_soc_pct?: number;
  };
  energy_required_kwh?: number;
  max_backups_per_primary?: number;
  include_road_detours?: boolean;
}) {
  const { data } = await opsHttp.post("/chargers/along-route", payload);
  return data;
}

export async function scheduleCharging(payload: {
  jobs: Array<{
    job_id: string;
    vehicle_id: string;
    route_id?: string | null;
    arrival_time: string;
    latest_departure_time: string;
    current_soc_pct: number;
    target_soc_pct?: number;
    battery_capacity_kwh: number;
    max_dc_power_kw?: number;
    max_ac_power_kw?: number;
    supported_connectors: string[];
    energy_needed_kwh?: number | null;
    priority?: number;
    candidate_station_ids: string[];
  }>;
  station_catalog?: any[];
  turnaround_buffer_min?: number;
  charger_efficiency?: number;
  allow_backup_reassignment?: boolean;
}) {
  const { data } = await opsHttp.post("/charging/schedule", payload);
  return data;
}

export async function estimateChargingDurationMl(payload: {
  required_energy_kwh: number;
  charger_power_kw: number;
  vehicle_max_charging_power_kw: number;
  charging_efficiency: number;
}) {
  const { data } = await mlHttp.post("/charging/estimate", payload);
  return data as {
    effective_charging_power_kw: number;
    charging_efficiency: number;
    battery_energy_needed_kwh: number;
    grid_energy_required_kwh: number;
    estimated_charging_time_minutes: number;
  };
}

export async function estimateChargingProgressMl(payload: {
  usable_capacity_kwh: number;
  initial_soc: number;
  target_soc: number;
  charger_power_kw: number;
  vehicle_max_charging_power_kw: number;
  elapsed_minutes: number;
  efficiency: number;
}) {
  const { data } = await mlHttp.post("/monitor/charging/progress", payload);
  return data as {
    data_type: string;
    initial_soc: number;
    target_soc: number;
    estimated_current_soc: number;
    effective_input_power_kw: number;
    estimated_energy_added_kwh: number;
    estimated_grid_energy_kwh: number;
    remaining_energy_kwh: number;
    remaining_charging_minutes: number;
    progress_percent: number;
    status: "ESTIMATED_TARGET_REACHED" | "ESTIMATED_CHARGING";
  };
}

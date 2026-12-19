import { getMlWsBase, mlHttp } from "./client";
import type { CommercialVehicle } from "../types/voltguard";

export async function getPassengerVehicles(): Promise<{
  total_vehicles: number;
  vehicles: number[];
  data_source: string;
}> {
  const { data } = await mlHttp.get("/vehicles");
  return data;
}

export async function getPassengerTelemetry(vehicleId: number, limit = 20) {
  const { data } = await mlHttp.get(`/telemetry/${vehicleId}`, { params: { limit } });
  return data as {
    vehicle_id: number;
    data_source: string;
    is_live: boolean;
    soc: number | null;
    soh: number | null;
    total_trips: number;
    records: Array<Record<string, number>>;
  };
}

export async function getPassengerVehicleSummary(vehicleId: number) {
  const { data } = await mlHttp.get(`/vehicles/${vehicleId}/summary`);
  return data as {
    vehicle_id: number;
    data_source: string;
    total_trips: number;
    total_distance_km: number;
    total_energy_kwh: number;
    average_consumption_kwh_per_100km: number;
    average_voltage: number;
    average_current: number;
    maximum_recorded_temperature_c: number;
  };
}

export async function getCommercialVehicles(): Promise<{
  data_source: string;
  data_type: string;
  total_vehicles: number;
  vehicles: CommercialVehicle[];
}> {
  const { data } = await mlHttp.get("/commercial/vehicles");
  return data;
}

export async function getCommercialBattery(truckId: string) {
  const { data } = await mlHttp.get(`/commercial/${encodeURIComponent(truckId)}/battery`);
  return data as {
    truck_id: string;
    recorded_soc: number;
    recorded_range_km: number | null;
    soh: number | null;
    timestamp: string;
    is_live: boolean;
    data_source: string;
  };
}

export async function getCommercialTelemetry(truckId: string, limit = 80) {
  const { data } = await mlHttp.get(`/commercial/${encodeURIComponent(truckId)}/telemetry`, {
    params: { limit },
  });
  return data as {
    truck_id: string;
    data_source: string;
    is_live: boolean;
    records: Array<{
      truck_id: string;
      timestamp_utc: string;
      soc_pct: number | null;
      range_km: number | null;
      odometer_km: number | null;
      speed_kmh: number | null;
      charging_status: string | null;
      charging_power_kw: number | null;
      ambient_temp_c: number | null;
    }>;
  };
}

export async function getCommercialEnergyHistory(truckId: string) {
  const { data } = await mlHttp.get(`/commercial/${encodeURIComponent(truckId)}/energy-history`);
  return data as {
    truck_id: string;
    record_type: string;
    total_records: number;
    records: Array<{
      timestamp_utc: string;
      distance_km: number;
      duration_min: number;
      energy_kwh: number;
      avg_speed_kmh: number;
    }>;
  };
}

export async function getCommercialSummary(truckId: string) {
  const { data } = await mlHttp.get(`/commercial/${encodeURIComponent(truckId)}/summary`);
  return data as {
    truck_id: string;
    total_recorded_distance_km: number;
    distance_with_valid_energy_km: number;
    recorded_energy_kwh: number;
    average_consumption_kwh_per_100km: number | null;
    valid_energy_days: number;
  };
}

export async function getCommercialCharging(truckId: string) {
  const { data } = await mlHttp.get(`/commercial/${encodeURIComponent(truckId)}/charging`);
  return data as {
    truck_id: string;
    total_sessions: number;
    data_type: string;
    charging_sessions: Array<Record<string, unknown>>;
  };
}

export function buildReplayWebSocketUrl(truckId: string, speed = 120, limit = 60): string {
  return `${getMlWsBase()}/monitor/replay/${encodeURIComponent(truckId)}?speed=${speed}&limit=${limit}`;
}

export async function submitGatewayTelemetry(payload: {
  vehicle_id: string;
  timestamp: string;
  soc: number;
  soh?: number | null;
  voltage_v?: number | null;
  current_a?: number | null;
  battery_temperature_c?: number | null;
  charging_power_kw?: number | null;
  charging_status: "charging" | "discharging" | "idle" | "unknown";
  source: "manual" | "vehicle_gateway" | "oem_api";
}) {
  const { data } = await mlHttp.post("/monitor/telemetry", payload);
  return data as { status: string; vehicle_id: string; timestamp: string; source: string };
}

export async function getLatestMonitorTelemetry(vehicleId: string) {
  const { data } = await mlHttp.get(`/monitor/telemetry/${encodeURIComponent(vehicleId)}/latest`);
  return data as {
    reading: Record<string, any>;
    reading_age_seconds: number;
    source_verified: boolean;
  };
}

import { opsHttp } from "./client";

export interface FleetOptimizePayload {
  vehicles: Array<{
    vehicle_id: string;
    ml_vehicle_type?: string;
    vehicle_type?: string;
    historical_trips?: Array<{ distance_km: number; duration_min: number; energy_kwh: number }>;
    battery_capacity_kwh: number;
    current_soc_pct: number;
    min_reserve_soc_pct?: number;
    target_charge_soc_pct?: number;
    soh_pct?: number;
    max_payload_kg?: number;
    consumption_kwh_per_km?: number;
    max_dc_power_kw?: number;
    max_ac_power_kw?: number;
    supported_connectors?: string[];
  }>;
  orders: Array<{
    order_id: string;
    origin: { address?: string; lat?: number; lon?: number };
    destination: { address?: string; lat?: number; lon?: number };
    payload_kg?: number;
    priority?: number;
    deadline_min?: number | null;
    arrival_time?: string;
    latest_departure_time?: string;
  }>;
  profile?: string;
  max_alternatives?: number;
  corridor_km?: number;
  traffic_factor?: number;
  allow_preventive_charging?: boolean;
  turnaround_buffer_min?: number;
  max_orders_per_vehicle?: number;
  station_catalog?: any[];
}

export interface FleetOptimizeResponse {
  energy_source: string;
  assignments: Array<{
    order_id: string;
    vehicle_id: string;
    route_id: string;
    origin: any;
    destination: any;
    payload_kg: number;
    deadline_min: number | null;
    route_geometry: { type: "LineString"; coordinates: [number, number][] };
    distance_km: number;
    duration_min: number;
    estimated_energy_kwh: number;
    conservative_energy_kwh?: number;
    energy_margin_kwh?: number;
    prediction_source?: string;
    prediction_model?: string | null;
    within_training_range?: boolean;
    is_prediction_verified?: boolean;
    predicted_arrival_soc_pct: number;
    needs_mandatory_charging: boolean;
    needs_preventive_charging: boolean;
    primary_station_id: string | null;
    backup_station_ids: string[];
    extra_detour_km: number;
    extra_detour_min: number;
    estimated_charge_duration_min: number;
    total_trip_duration_min: number;
    resilience_score: number;
    selection_explanation: string;
  }>;
  unassigned_orders: Array<{
    order_id: string;
    reason: string;
    detail: string;
  }>;
  charging_schedule: any;
  fleet_summary: {
    total_orders: number;
    assigned_count: number;
    unassigned_count: number;
    total_distance_km: number;
    total_energy_kwh: number;
    average_resilience_score: number;
    preventive_charges_recommended: number;
    solver_status: string;
  };
  warnings: string[];
}

export async function optimizeFleetDispatch(
  payload: FleetOptimizePayload
): Promise<FleetOptimizeResponse> {
  const { data } = await opsHttp.post<FleetOptimizeResponse>("/fleet/optimize", payload);
  return data;
}

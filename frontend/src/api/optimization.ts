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
    provenance_label?: string;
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

export function isTrainedMlSource(source?: string | null): boolean {
  if (!source) return false;
  if (/fallback|untrained|math/i.test(source)) return false;
  return /ml|conformal|hybrid|xgboost|trained/i.test(source);
}

export interface BackendMlStatusResponse {
  ml_service_reachable: boolean;
  ml_enabled: boolean;
  fallback_active: boolean;
  model_version?: string;
  advanced_ml_enabled?: boolean;
  models_loaded?: {
    legacy_member3_xgboost?: boolean;
    hybrid_physics_residual_xgboost?: boolean;
    conformal_quantile_xgboost?: boolean;
    batterylife_li_ion_aging_xgboost?: boolean;
    online_sqlite_kalman_db?: boolean;
  };
}

export async function getBackendMlStatus(): Promise<BackendMlStatusResponse> {
  const { data } = await opsHttp.get<BackendMlStatusResponse>("/ml/status");
  return data;
}

export interface BatteryAgingApiResponse {
  model_name: string;
  model_version: string;
  provenance_label: string;
  estimated_soh: number;
  estimated_capacity_fade: number;
  expected_remaining_capacity: number;
  degradation_uncertainty: number;
  battery_wear_cost?: number | null;
  chemistry_domain_status: string;
}

export async function predictBatteryAgingApi(payload: {
  chemistry: "NMC" | "LFP" | "NCA" | "LCO";
  cell_format: string;
  current_equivalent_full_cycles: number;
  operating_temp_c: number;
  charge_c_rate: number;
  discharge_c_rate: number;
  dod_pct: number;
  soc_mean_pct: number;
  vehicle_nominal_battery_kwh: number;
  trip_battery_energy_kwh: number;
}): Promise<BatteryAgingApiResponse> {
  const { data } = await opsHttp.post<BatteryAgingApiResponse>("/battery/aging/predict", payload);
  return data;
}

export interface FleetTcoApiResponse {
  electricity_cost: number;
  estimated_battery_wear_cost: number;
  configured_sla_penalty: number;
  total_estimated_cost: number;
  minimum_energy_route_id: string;
  fastest_feasible_route_id: string;
  minimum_estimated_tco_route_id: string;
}

export async function evaluateFleetTcoApi(payload: {
  vehicle_id: string;
  nominal_battery_kwh: number;
  start_soc_pct: number;
  payload_kg: number;
  deadline_min: number;
  battery_chemistry: "NMC" | "LFP";
  routes: Array<{
    route_id: string;
    route_name: string;
    distance_km: number;
    duration_min: number;
    avg_speed_kmh: number;
    ambient_temp_c: number;
  }>;
}): Promise<FleetTcoApiResponse> {
  const { data } = await opsHttp.post<FleetTcoApiResponse>("/fleet/tco/evaluate", payload);
  return data;
}

export async function optimizeFleetDispatch(
  payload: FleetOptimizePayload
): Promise<FleetOptimizeResponse> {
  const { data } = await opsHttp.post<FleetOptimizeResponse>("/fleet/optimize", payload);
  return data;
}

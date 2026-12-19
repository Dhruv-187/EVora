import { opsHttp } from "./client";
import type { GeoPoint, RouteEvaluation, RouteGeometry } from "../types/voltguard";

export interface RouteAlternativesPayload {
  origin: { address?: string; lat?: number; lon?: number; id?: string };
  destination: { address?: string; lat?: number; lon?: number; id?: string };
  waypoints?: Array<{ address?: string; lat?: number; lon?: number; id?: string }>;
  profile?: "driving-car" | "driving-hgv" | "cycling-electric";
  max_alternatives?: number;
  optimize_waypoint_order?: boolean;
}

export interface RouteAlternativeItem {
  route_id: string;
  rank: number;
  distance_km: number;
  duration_min: number;
  waypoint_order?: number[];
  geometry: RouteGeometry;
  summary: string;
}

export interface RouteAlternativesResponse {
  origin_resolved: GeoPoint & { source: string };
  destination_resolved: GeoPoint & { source: string };
  waypoints_resolved: Array<GeoPoint & { source: string }>;
  profile: string;
  data_source: string;
  routes: RouteAlternativeItem[];
  warnings: string[];
}

export interface PlanWithChargingResponse {
  origin_resolved: GeoPoint;
  destination_resolved: GeoPoint;
  waypoints_resolved: GeoPoint[];
  profile: string;
  route_data_source: string;
  energy_source?: string;
  recommended_route_id: string | null;
  plans: Array<{
    route: RouteAlternativeItem;
    energy_prediction?: {
      predicted_energy_kwh: number;
      conservative_energy_kwh: number;
      energy_margin_kwh: number;
      prediction_source: string;
      prediction_model: string | null;
      within_training_range: boolean;
    };
    battery_feasibility?: {
      arrival_soc_without_charge_pct: number;
      is_battery_feasible: boolean;
      prediction_verified: boolean;
      needs_mandatory_charging: boolean;
      needs_preventive_charging: boolean;
      reason: string | null;
    };
    charging: {
      route_id: string;
      corridor_km: number;
      route_length_km: number;
      primary_station: {
        charger: any;
        distance_from_route_km: number;
        km_along_route: number;
        effective_power_kw: number;
        estimated_charge_duration_min: number;
        road_detour?: {
          baseline_distance_km: number;
          baseline_duration_min: number;
          extra_distance_km: number;
          extra_duration_min: number;
          data_source: string;
        };
      } | null;
      backup_stations: any[];
      stations: any[];
      warnings: string[];
    };
    estimated_total_duration_min: number;
    has_compatible_charger: boolean;
    has_backup_charger: boolean;
  }>;
  proposed_schedule: any;
  warnings: string[];
}

export async function getRouteAlternatives(
  payload: RouteAlternativesPayload
): Promise<RouteAlternativesResponse> {
  const { data } = await opsHttp.post<RouteAlternativesResponse>("/routes/alternatives", payload);
  return data;
}

export async function getRouteMatrix(payload: {
  locations: Array<{ id?: string; address?: string; lat?: number; lon?: number }>;
  profile?: string;
  compute_tsp_order?: boolean;
}) {
  const { data } = await opsHttp.post("/routes/matrix", payload);
  return data;
}

export async function calculateDetour(payload: {
  origin: { address?: string; lat?: number; lon?: number };
  destination: { address?: string; lat?: number; lon?: number };
  charger_station_id: string;
  charger_location: { address?: string; lat?: number; lon?: number };
  profile?: string;
  include_geometry?: boolean;
}) {
  const { data } = await opsHttp.post("/routes/detour", payload);
  return data;
}

export async function planRouteWithCharging(payload: {
  origin: { address?: string; lat?: number; lon?: number };
  destination: { address?: string; lat?: number; lon?: number };
  waypoints?: Array<{ address?: string; lat?: number; lon?: number }>;
  profile?: string;
  max_alternatives?: number;
  optimize_waypoint_order?: boolean;
  corridor_km?: number;
  include_road_detours?: boolean;
  include_schedule?: boolean;
  station_catalog?: any[];
  vehicle: {
    vehicle_id: string;
    ml_vehicle_type?: string;
    vehicle_type?: string;
    battery_capacity_kwh: number;
    current_soc_pct: number;
    target_soc_pct?: number;
    min_reserve_soc_pct?: number;
    max_dc_power_kw?: number;
    max_ac_power_kw?: number;
    supported_connectors: string[];
    consumption_kwh_per_km?: number;
  };
}): Promise<PlanWithChargingResponse> {
  const { data } = await opsHttp.post<PlanWithChargingResponse>(
    "/routes/plan-with-charging",
    payload
  );
  return data;
}

export async function evaluateRouteReliability(payload: {
  vehicle: Record<string, unknown>;
  origin: { address?: string; lat?: number; lon?: number };
  destination: { address?: string; lat?: number; lon?: number };
  payload_kg?: number;
  deadline_min?: number | null;
  traffic_factor?: number;
  max_alternatives?: number;
  corridor_km?: number;
  exclude_station_ids?: string[];
  station_catalog?: any[];
}): Promise<{
  vehicle_id: string;
  energy_source: string;
  recommended_route_id: string | null;
  route_evaluations: RouteEvaluation[];
  warnings: string[];
}> {
  const { data } = await opsHttp.post("/routes/reliability", payload);
  return data;
}

/**
 * Convert GeoJSON [lon, lat] polyline coordinates to Leaflet [lat, lon] tuples.
 */
export function geoJsonToLeaflet(coords?: [number, number][]): [number, number][] {
  if (!Array.isArray(coords)) return [];
  return coords
    .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
    .map(([lon, lat]) => [lat, lon]);
}

/**
 * Normalize raw route metrics whether inputs come in metres/seconds or km/min.
 */
export function normalizeRouteMetrics(input: {
  distance_m?: number;
  distance_km?: number;
  duration_s?: number;
  duration_min?: number;
}) {
  const distanceKm =
    input.distance_km != null
      ? Number(input.distance_km.toFixed(2))
      : input.distance_m != null
      ? Number((input.distance_m / 1000).toFixed(2))
      : 0;
  const durationMin =
    input.duration_min != null
      ? Number(input.duration_min.toFixed(1))
      : input.duration_s != null
      ? Number((input.duration_s / 60).toFixed(1))
      : 0;
  return { distanceKm, durationMin };
}

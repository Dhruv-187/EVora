import { opsHttp } from "./client";

export type AnalyticsDataSource = "simulated" | "model_output";

export interface AnalyticsFilterParams {
  vehicle_id?: string;
  start_date?: string;
  end_date?: string;
  timeline_date?: string;
}

export interface PastTripAccuracyItem {
  trip_id: string;
  vehicle_id: string;
  date: string;
  distance_km: number;
  avg_speed_kmh: number;
  temperature_c: number;
  load_kg: number;
  actual_kwh: number;
  predicted_kwh: number;
  fixed_range_predicted_kwh: number;
  error_margin_kwh: number;
  split: string;
}

export interface RegressionMetrics {
  mae_kwh: number;
  mape_percent: number;
  r2: number;
}

export interface PredictionAccuracyResponse {
  data_source: AnalyticsDataSource;
  split: string;
  total_trips: number;
  available_vehicles: string[];
  date_bounds: { min_date: string | null; max_date: string | null };
  trips: PastTripAccuracyItem[];
  metrics: {
    evora: RegressionMetrics;
    fixed_range: RegressionMetrics;
    mae_kwh: number;
    mape_percent: number;
    r2: number;
    improvement_percent: number;
  };
}

export interface FleetSummaryVehicle {
  vehicle_id: string;
  trip_count: number;
  total_kwh: number;
  total_distance_km: number;
  kwh_per_km: number;
  avg_soc: number;
  fast_charge_count: number;
  offpeak_share_percent: number;
  peak_charge_kwh: number;
  offpeak_charge_kwh: number;
}

export interface FleetSummaryResponse {
  data_source: AnalyticsDataSource;
  total_trips: number;
  vehicles: FleetSummaryVehicle[];
  soc_timeline: Array<{
    trip_id: string;
    vehicle_id: string;
    date: string;
    start_soc: number;
    end_soc: number;
  }>;
  tariff_summary: {
    peak_kwh: number;
    offpeak_kwh: number;
    peak_share_percent: number;
    offpeak_share_percent: number;
  };
}

export interface ChargingTimelineSlot {
  slot_id: string;
  charger_id: string;
  vehicle_id: string;
  date: string;
  start: string;
  end: string;
  start_hour: number;
  end_hour: number;
  charge_kwh: number;
  charge_tariff: "peak" | "offpeak";
}

export interface ChargingTimelineResponse {
  data_source: AnalyticsDataSource;
  timeline_date: string | null;
  available_dates: string[];
  slots: ChargingTimelineSlot[];
}

export interface CostComparisonResponse {
  data_source: AnalyticsDataSource;
  currency: string;
  total_trips: number;
  total_charge_kwh: number;
  naive: {
    energy_cost: number;
    avg_charger_wait_min: number;
  };
  optimized: {
    energy_cost: number;
    avg_charger_wait_min: number;
  };
  savings: {
    cost_saved_inr: number;
    wait_saved_min: number;
  };
}

function cleanParams(params: AnalyticsFilterParams) {
  const out: Record<string, string> = {};
  if (params.vehicle_id && params.vehicle_id !== "ALL") out.vehicle_id = params.vehicle_id;
  if (params.start_date) out.start_date = params.start_date;
  if (params.end_date) out.end_date = params.end_date;
  if (params.timeline_date) out.timeline_date = params.timeline_date;
  return out;
}

export async function fetchPredictionAccuracy(
  params: AnalyticsFilterParams = {}
): Promise<PredictionAccuracyResponse> {
  const { data } = await opsHttp.get<PredictionAccuracyResponse>("/analytics/prediction-accuracy", {
    params: { ...cleanParams(params), split: "test" },
  });
  return data;
}

export async function fetchFleetSummary(
  params: AnalyticsFilterParams = {}
): Promise<FleetSummaryResponse> {
  const { data } = await opsHttp.get<FleetSummaryResponse>("/analytics/fleet-summary", {
    params: cleanParams(params),
  });
  return data;
}

export async function fetchChargingTimeline(
  params: AnalyticsFilterParams = {}
): Promise<ChargingTimelineResponse> {
  const { data } = await opsHttp.get<ChargingTimelineResponse>("/analytics/charging-timeline", {
    params: cleanParams(params),
  });
  return data;
}

export async function fetchCostComparison(
  params: AnalyticsFilterParams = {}
): Promise<CostComparisonResponse> {
  const { data } = await opsHttp.get<CostComparisonResponse>("/analytics/cost-comparison", {
    params: cleanParams(params),
  });
  return data;
}

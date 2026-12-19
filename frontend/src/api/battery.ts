import { mlHttp, opsHttp } from "./client";
import type {
  BatteryAnalysisResponse,
  EnergyPredictionResponse,
  ModelInfoResponse,
} from "../types/voltguard";

export async function getOpsHealth(): Promise<{ status: string; service: string; version: string }> {
  const { data } = await opsHttp.get("/health");
  return data;
}

export async function getMlHealth(): Promise<{
  status: string;
  model_loaded: boolean;
  commercial_router_registered: boolean;
  monitoring_router_registered: boolean;
}> {
  const { data } = await mlHttp.get("/health");
  return data;
}

export async function getMlModelInfo(): Promise<ModelInfoResponse> {
  const { data } = await mlHttp.get<ModelInfoResponse>("/model/info");
  return data;
}

export async function predictEnergyConsumption(payload: {
  vehicle_type: string;
  distance_km: number;
  duration_min: number;
  historical_trips?: Array<{ distance_km: number; duration_min: number; energy_kwh: number }>;
}): Promise<EnergyPredictionResponse> {
  const { data } = await mlHttp.post<EnergyPredictionResponse>("/energy/predict", payload);
  return data;
}

export async function analyzeBatteryFeasibility(payload: {
  vehicle_type: string;
  battery_capacity_kwh: number;
  soc: number;
  soh: number;
  distance_km: number;
  duration_min: number;
  reserve_soc?: number;
  historical_trips?: Array<{ distance_km: number; duration_min: number; energy_kwh: number }>;
}): Promise<BatteryAnalysisResponse> {
  const { data } = await mlHttp.post<BatteryAnalysisResponse>("/battery/analyze", payload);
  return data;
}

export async function analyzeCommercialTruckBattery(
  truckId: string,
  payload: {
    battery_capacity_kwh: number;
    soc: number;
    soh: number;
    distance_km: number;
    duration_min: number;
    reserve_soc?: number;
  }
) {
  const { data } = await mlHttp.post(`/commercial/${encodeURIComponent(truckId)}/analyze`, payload);
  return data;
}

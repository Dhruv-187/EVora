import { opsHttp } from "./client";
import type {
  ContinuityCostAssumptions,
  ContinuityDriverId,
  ContinuityEvaluation,
  ContinuityPlanId,
  ContinuityScenarioParams,
  CustodyActionType,
  CustodyState,
} from "../features/continuity/types";

export interface BackendCustodyEvent {
  event_id: string;
  action: CustodyActionType;
  driver_id: ContinuityDriverId;
  parcel_code: string;
  source_method: string;
  plan_revision: number;
  timestamp_ist: string;
  previous_state: CustodyState;
  next_state: CustodyState;
}

export interface BackendIncidentRecord {
  event_id: string;
  station_id: string;
  station_name: string;
  driver_id: string;
  driver_name: string;
  event_type: "working" | "failed" | "queue_delay";
  queue_delay_min: number | null;
  source_method: "qr_camera" | "qr_upload" | "manual_id" | "button";
  scenario_id: string;
  note: string | null;
  observed_at: string;
  expires_at: string;
  deduplicated_previous: boolean;
  status: string;
}

export interface BackendContinuityState {
  revision: number;
  scenario: ContinuityScenarioParams;
  assumptions: ContinuityCostAssumptions;
  evaluation: ContinuityEvaluation;
  approved_plan: ContinuityPlanId | null;
  approved_at_ist: string | null;
  custody_state: CustodyState;
  custody_events: BackendCustodyEvent[];
  manifest_assignments: Record<string, { orders: string[]; status: string }>;
  active_incidents: BackendIncidentRecord[];
  last_updated_utc: string;
  sync_scope_note: string;
}

export async function fetchContinuityState(): Promise<BackendContinuityState> {
  const { data } = await opsHttp.get<BackendContinuityState>("/continuity/state");
  return data;
}

export async function approveContinuityPlanApi(payload: {
  plan: ContinuityPlanId;
  scenario: ContinuityScenarioParams;
}): Promise<BackendContinuityState> {
  const { data } = await opsHttp.post<BackendContinuityState>("/continuity/approve", payload);
  return data;
}

export async function scanContinuityCustodyApi(payload: {
  action: CustodyActionType;
  driver_id: ContinuityDriverId;
  parcel_code: string;
  expected_revision: number;
  stationary_confirmed: boolean;
  source_method: string;
}): Promise<BackendContinuityState> {
  const { data } = await opsHttp.post<BackendContinuityState>("/continuity/custody/scan", payload);
  return data;
}

export async function resetContinuityApi(): Promise<BackendContinuityState> {
  const { data } = await opsHttp.post<BackendContinuityState>("/continuity/reset");
  return data;
}

export async function reportChargerIncidentApi(payload: {
  station_id: string;
  station_name: string;
  driver_id: string;
  driver_name: string;
  event_type: "working" | "failed" | "queue_delay";
  queue_delay_min?: number | null;
  source_method: "qr_camera" | "qr_upload" | "manual_id" | "button";
  scenario_id?: string;
  note?: string;
}): Promise<BackendIncidentRecord> {
  const { data } = await opsHttp.post<BackendIncidentRecord>("/chargers/incidents", payload);
  return data;
}

export async function resolveChargerIncidentApi(eventId: string) {
  const { data } = await opsHttp.post(`/chargers/incidents/${encodeURIComponent(eventId)}/resolve`);
  return data;
}

export async function resetChargerIncidentsApi() {
  const { data } = await opsHttp.post("/chargers/incidents/reset");
  return data;
}

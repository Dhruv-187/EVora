import { opsHttp } from "./client";
import type {
  DriverDutyStatus,
  DriverProfile,
  DriversDutySummary,
  VehicleLockInfo,
} from "../types/voltguard";

export interface DriversListResponse {
  drivers: DriverProfile[];
  summary: DriversDutySummary;
  protected_vehicles?: Record<string, VehicleLockInfo>;
  last_updated_utc: string;
}

export interface DriverMutationResponse extends DriversListResponse {
  driver: DriverProfile;
}

export async function fetchDrivers(): Promise<DriversListResponse> {
  const { data } = await opsHttp.get<DriversListResponse>("/drivers");
  return data;
}

export async function createDriverApi(payload: {
  driver_id?: string;
  name: string;
  phone: string;
  license_number: string;
  depot_name: string;
  assigned_vehicle_id?: string | null;
  duty_status: DriverDutyStatus;
  notes?: string | null;
}): Promise<DriverMutationResponse> {
  const { data } = await opsHttp.post<DriverMutationResponse>("/drivers", payload);
  return data;
}

export async function updateDriverApi(
  driverId: string,
  payload: Partial<{
    name: string;
    phone: string;
    license_number: string;
    depot_name: string;
    assigned_vehicle_id: string | null;
    duty_status: DriverDutyStatus;
    notes: string | null;
  }>
): Promise<DriverMutationResponse> {
  const { data } = await opsHttp.patch<DriverMutationResponse>(
    `/drivers/${encodeURIComponent(driverId)}`,
    payload
  );
  return data;
}

export async function assignDriverVehicleApi(
  driverId: string,
  vehicleId: string | null
): Promise<DriverMutationResponse> {
  const { data } = await opsHttp.put<DriverMutationResponse>(
    `/drivers/${encodeURIComponent(driverId)}/assign-vehicle`,
    { assigned_vehicle_id: vehicleId }
  );
  return data;
}

export async function updateDriverDutyStatusApi(
  driverId: string,
  dutyStatus: DriverDutyStatus
): Promise<DriverMutationResponse> {
  const { data } = await opsHttp.post<DriverMutationResponse>(
    `/drivers/${encodeURIComponent(driverId)}/duty-status`,
    { duty_status: dutyStatus }
  );
  return data;
}

export async function startDriverShiftApi(driverId: string): Promise<DriverMutationResponse> {
  const { data } = await opsHttp.post<DriverMutationResponse>(
    `/drivers/${encodeURIComponent(driverId)}/shift/start`
  );
  return data;
}

export async function endDriverShiftApi(driverId: string): Promise<DriverMutationResponse> {
  const { data } = await opsHttp.post<DriverMutationResponse>(
    `/drivers/${encodeURIComponent(driverId)}/shift/end`
  );
  return data;
}

export async function resetDriversApi(): Promise<DriversListResponse> {
  const { data } = await opsHttp.post<DriversListResponse>("/drivers/reset");
  return data;
}

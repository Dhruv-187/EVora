import { opsHttp } from "./client";

export async function simulateChargerOutage(payload: {
  assignments: any[];
  failed_station_ids: string[];
  vehicles: any[];
  corridor_km?: number;
  profile?: string;
  station_catalog?: any[];
}) {
  const { data } = await opsHttp.post("/resilience/simulate", payload);
  return data as {
    failed_station_ids: string[];
    affected_assignments: Array<{
      order_id: string;
      vehicle_id: string;
      old_station_id: string;
      backup_reachable: boolean;
      recommended_backup_id: string | null;
      extra_detour_km: number;
      extra_duration_min: number;
      resilience_drop: number;
      impact_status: "rerouted_to_backup" | "stranded";
      explanation: string;
    }>;
    unaffected_count: number;
    rerouted_count: number;
    stranded_count: number;
    summary_explanation: string;
  };
}

export async function replanFleetOutage(payload: {
  assignments: any[];
  failed_station_ids: string[];
  vehicles: any[];
  corridor_km?: number;
  traffic_factor?: number;
  profile?: string;
  turnaround_buffer_min?: number;
  station_catalog?: any[];
}) {
  const { data } = await opsHttp.post("/fleet/replan", payload);
  return data as {
    failed_station_ids: string[];
    energy_source: string;
    replanned_assignments: Array<{
      assignment: any;
      was_replanned: boolean;
      previous_station_id: string | null;
      new_station_id: string | null;
      resilience_delta: number;
      replan_explanation: string;
    }>;
    unresolved_assignments: Array<{ order_id: string; vehicle_id: string; reason: string }>;
    updated_charging_schedule: any;
    warnings: string[];
  };
}

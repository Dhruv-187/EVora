export type ProvenanceSource =
  | "Measured"
  | "Measured SOH"
  | "Estimated SOH"
  | "Historical Replay"
  | "Predicted — ML"
  | "Conformal Upper Bound"
  | "Predicted — Vehicle History"
  | "Predicted — Physics"
  | "Listed"
  | "Live — OCPI"
  | "Estimated Route"
  | "Estimated Charging"
  | "Simulated"
  | "Scenario Assumption"
  | "Unverified"
  | "Unavailable";

export type RiskLevel = "Critical" | "Moderate" | "Low";
export type VehicleOperationalStatus = "In Transit" | "Charging" | "Available" | "Delayed";
export type DataMode = "Demo" | "Replay" | "Live";
export type UserRoleMode = "admin" | "manager" | "driver";
export type DriverDeliveryStatus = "Assigned" | "En Route" | "Charging Stop" | "Completed";

export interface SharedRecoveryPlanSummary {
  failedStationId: string;
  failedStationName: string;
  backupStationId: string | null;
  backupStationName: string | null;
  backupStationAddress?: string;
  originalDistanceKm: number;
  recoveryDistanceKm: number;
  originalDurationMin: number;
  recoveryDurationMin: number;
  extraDetourMin: number;
  originalEnergyKwh: number;
  recoveryEnergyKwh: number;
  recoveryConservativeKwh: number;
  energySource: string;
  chargeDurationMin: number;
  energyDeliveredKwh: number;
  originalArrivalSocPct: number;
  disruptedArrivalSocPct: number;
  recoveryArrivalSocPct: number;
  disruptedRisk: string;
  recoveryRisk: string;
  recoveryRouteCoords: [number, number][];
  driverInstructions: string;
  confirmedAtIst: string;
}

export interface GeoPoint {
  lat: number;
  lon: number;
  label?: string;
  address?: string;
}

export interface RouteGeometry {
  type: "LineString";
  coordinates: [number, number][]; // GeoJSON [lon, lat]
}

export interface DemoVehicle {
  vehicle_id: string;
  model: string;
  ml_vehicle_type?: string;
  driver: string;
  driver_initials: string;
  soc_pct: number;
  soh_measured_pct: number | null; // null -> "Not measured"
  soh_scenario_assumption_pct: number; // default scenario assumption e.g. 90
  battery_capacity_kwh: number;
  min_reserve_soc_pct: number;
  target_charge_soc_pct: number;
  max_payload_kg: number;
  consumption_kwh_per_km: number;
  max_dc_power_kw: number;
  max_ac_power_kw: number;
  supported_connectors: string[];
  current_assignment: string;
  order_id: string | null;
  destination_label: string;
  eta_ist: string;
  energy_used_kwh: number;
  conservative_energy_kwh?: number;
  energy_margin_kwh?: number;
  prediction_source?: string;
  prediction_model?: string | null;
  resilience_score?: number;
  within_training_range?: boolean;
  risk: RiskLevel;
  status: VehicleOperationalStatus;
  location: GeoPoint;
  route_coords?: [number, number][]; // GeoJSON [lon, lat]
  alt_route_coords?: [number, number][]; // GeoJSON [lon, lat]
  primary_station_id?: string | null;
  backup_station_ids?: string[];
  depot_name: string;
}

export interface DemoOrder {
  order_id: string;
  origin: GeoPoint & { id?: string; address: string };
  destination: GeoPoint & { id?: string; address: string };
  waypoints: Array<{ id?: string; address: string; lat?: number; lon?: number }>;
  payload_kg: number;
  deadline_ist: string;
  deadline_min: number;
  priority: number;
  assigned_vehicle_id: string | null;
  suggested_vehicle_id?: string | null;
  plan_status: "Reserve risk" | "Proposed" | "Approved" | "In transit" | "Delayed" | "Unassigned";
  eta_ist: string;
  distance_km?: number;
  duration_min?: number;
  estimated_energy_kwh?: number;
  conservative_energy_kwh?: number;
  energy_margin_kwh?: number;
  prediction_source?: string;
  arrival_soc_pct?: number;
  resilience_score?: number;
  selection_explanation?: string;
}

export interface NormalizedConnector {
  type: string;
  raw_type?: string | null;
  power_kw: number | null;
  current_type: "DC" | "AC" | "unknown";
  quantity: number;
}

export interface ChargerStation {
  id: string;
  name: string;
  corridor_label?: string;
  operator: string;
  location: { lat: number; lon: number };
  address?: string;
  connectors: NormalizedConnector[];
  max_power_kw: number;
  total_points: number;
  bays?: number;
  operational_status: string;
  live_availability_status: string;
  available_connectors_live: number | null;
  availability_source: string;
  availability_note?: string;
  last_verified_at?: string | null;
  role_tag?: "Primary" | "Backup" | "Nearby";
  distance_from_route_km?: number;
  is_offline_simulated?: boolean;
  driver_reported_status?: "unavailable" | "queue_delay" | "working" | null;
  driver_reported_at_ist?: string | null;
  driver_reported_note?: string | null;
  driver_reported_queue_min?: number | null;
}

export interface ChargingSessionSlot {
  job_id: string;
  vehicle_id: string;
  route_id?: string | null;
  station_id: string;
  station_name: string;
  connector_type: string;
  slot_index: number; // 0 => Bay A, 1 => Bay B, -1 => Unallocated
  bay_label: string;
  start_label_ist: string;
  end_label_ist: string;
  start_time: string;
  end_time: string;
  start_offset_min: number; // minutes from 14:15 IST
  duration_min: number;
  energy_delivered_kwh: number;
  estimated_end_soc_pct: number;
  effective_power_kw: number;
  was_delayed_min: number;
  used_backup_station: boolean;
  availability_source: string;
  status_tag: "Slot A" | "Slot B" | "Queued" | "Reassigned" | "Staggered";
}

export interface RouteEvaluation {
  route_id: string;
  distance_km: number;
  duration_min: number;
  estimated_energy_kwh: number;
  conservative_energy_kwh?: number;
  energy_margin_kwh?: number;
  prediction_source?: string;
  prediction_model?: string | null;
  within_training_range?: boolean;
  is_prediction_verified?: boolean;
  arrival_soc_without_charge_pct: number;
  is_battery_feasible: boolean;
  is_deadline_feasible: boolean;
  needs_mandatory_charging: boolean;
  needs_preventive_charging: boolean;
  preventive_charge_reason: string | null;
  primary_charger_id: string | null;
  reachable_backup_ids: string[];
  extra_detour_km: number;
  extra_detour_min: number;
  estimated_charge_duration_min: number;
  total_trip_duration_min: number;
  resilience_score: number;
  score_breakdown: {
    battery_margin: number;
    backup_diversity: number;
    detour_efficiency: number;
    deadline_buffer: number;
    operational_confidence: number;
  };
  geometry: RouteGeometry;
  explanation: string;
}

export interface ModelInfoResponse {
  model: string;
  vehicle_type: string;
  features: string[];
  metrics: {
    mae: number;
    rmse: number;
    r2: number;
    energy_margin_test_coverage: number;
  };
  training_ranges: {
    distance_km: { min: number; max: number };
    duration_min: { min: number; max: number };
  };
  energy_margin_kwh: number;
  model_version?: string;
  advanced_ml_enabled?: boolean;
  evaluation_metrics?: Record<string, any>;
}

export interface EnergyPredictionResponse {
  model: string;
  prediction_source: "trained_ml_model" | "vehicle_history";
  vehicle_type: string;
  distance_km: number;
  duration_min: number;
  predicted_energy_kwh: number;
  energy_margin_kwh: number;
  conservative_energy_kwh: number;
  consumption_kwh_per_100km: number;
  historical_trips_used?: number;
  within_training_range: boolean;
  warnings: string[];
}

export interface BatteryAnalysisResponse {
  vehicle_type: string;
  battery: {
    original_usable_capacity_kwh: number;
    effective_capacity_kwh: number;
    current_soc: number;
    current_soh: number;
    current_energy_kwh: number;
    reserve_energy_kwh: number;
    usable_energy_kwh: number;
  };
  energy_prediction: EnergyPredictionResponse;
  route_analysis: {
    arrival_soc: number | null;
    remaining_range_km: number | null;
    charging_required_kwh: number;
    preventive_charging_kwh: number;
    maximum_topup_energy_kwh: number;
    intermediate_charging: boolean;
    route_feasible: boolean | null;
    status:
      | "ENERGY_FEASIBLE"
      | "CHARGING_REQUIRED"
      | "INTERMEDIATE_CHARGING_REQUIRED"
      | "UNVERIFIED_PREDICTION";
  };
}

export interface CommercialVehicle {
  truck_id: string;
  vehicle_type: string;
  make: string;
  model: string;
  gross_combination_weight_t: number | null;
  battery_nominal_kwh: number | null;
  battery_est_kwh_per_100pct_soc: number | null;
  depot: string;
  duty: string;
  energy_counters: string;
}

export interface ResilienceComparisonRow {
  metric: string;
  original: string;
  disrupted: string;
  recovery: string;
}

export interface OutageSimulationOutcome {
  failedStationIds: string[];
  timeWindowLabel: string;
  unaffectedCount: number;
  reroutedCount: number;
  strandedCount: number;
  lateDeliveriesOriginal: number;
  lateDeliveriesDisrupted: number;
  lateDeliveriesRecovery: number;
  conflictsOriginal: number;
  conflictsDisrupted: number;
  conflictsRecovery: number;
  energyOriginalKwh: number;
  energyDisruptedKwh: number;
  energyRecoveryKwh: number;
  addedTravelDisruptedMin: number;
  addedTravelRecoveryMin: number;
  addedCostDisruptedInr: number;
  addedCostRecoveryInr: number;
  minReserveOriginalPct: number;
  minReserveDisruptedPct: number;
  minReserveRecoveryPct: number;
  affectedAssignments: Array<{
    order_id: string;
    vehicle_id: string;
    old_station_id: string;
    backup_reachable: boolean;
    recommended_backup_id: string | null;
    extra_detour_km: number;
    extra_duration_min: number;
    resilience_drop: number;
    impact_status: "rerouted_to_backup" | "stranded" | "staggered";
    explanation: string;
  }>;
  replannedAssignments?: any[];
  updatedChargingSchedule?: any;
  summaryExplanation: string;
  energySource: string;
  sourceKind: "backend" | "fixture_fallback";
  warnings: string[];
}

export type DriverDutyStatus = "Working" | "On Route" | "On Break" | "Duty Off";

export interface DriverProfile {
  driver_id: string;
  name: string;
  initials: string;
  phone: string;
  license_number: string;
  depot_name: string;
  assigned_vehicle_id: string | null;
  duty_status: DriverDutyStatus;
  shift_started_at_ist: string | null;
  shift_ended_at_ist: string | null;
  notes: string | null;
  updated_at_utc: string;
}

export interface DriversDutySummary {
  total_drivers: number;
  working_count: number;
  on_route_count: number;
  on_break_count: number;
  duty_off_count: number;
  active_on_duty_count: number;
  assigned_count: number;
  unassigned_count: number;
}

export interface VehicleLockInfo {
  vehicle_id: string;
  reason: string;
  order_id?: string | null;
  detail: string;
}

export interface AppNotification {
  id: string;
  title: string;
  detail: string;
  timeIst: string;
  severity: "critical" | "warning" | "info" | "success";
  read: boolean;
  actionRoute?: string;
}

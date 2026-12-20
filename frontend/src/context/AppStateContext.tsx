import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { getMlHealth, getMlModelInfo, getOpsHealth } from "../api/battery";
import { fetchChargers } from "../api/charging";
import {
  approveContinuityPlanApi,
  fetchContinuityState,
  reportChargerIncidentApi,
  resetChargerIncidentsApi,
  resetContinuityApi,
  resolveChargerIncidentApi,
  scanContinuityCustodyApi,
  type BackendContinuityState,
  type BackendIncidentRecord,
} from "../api/continuity";
import {
  assignDriverVehicleApi,
  createDriverApi,
  endDriverShiftApi,
  fetchDrivers,
  resetDriversApi,
  startDriverShiftApi,
  updateDriverApi,
  updateDriverDutyStatusApi,
} from "../api/drivers";
import { optimizeFleetDispatch, type FleetOptimizeResponse } from "../api/optimization";
import { replanFleetOutage, simulateChargerOutage } from "../api/resilience";
import {
  INITIAL_CHARGING_SESSIONS,
  INITIAL_DEMO_CHARGERS,
  INITIAL_NOTIFICATIONS,
  INITIAL_ORDERS,
  INITIAL_VEHICLES,
} from "../data/nagpurFixtures";
import { evaluateContinuity } from "../features/continuity/engine";
import { continuityReducer, INITIAL_CONTINUITY_STATE } from "../features/continuity/reducer";
import { formatMinutesAfter1400 } from "../features/continuity/scenario";
import type {
  ContinuityDriverId,
  ContinuityEvaluation,
  ContinuityPlanId,
  ContinuityScenarioParams,
  ContinuityState,
  CustodyActionType,
} from "../features/continuity/types";
import {
  getActiveFailedStationIds,
  incidentReducer,
  INITIAL_INCIDENT_STATE,
} from "../features/incidents/reportReducer";
import type {
  ChargerIncidentReport,
  IncidentEventType,
  IncidentSourceMethod,
  IncidentState,
} from "../features/incidents/types";
import type {
  AppNotification,
  ChargerStation,
  ChargingSessionSlot,
  DataMode,
  DemoOrder,
  DemoVehicle,
  DriverDeliveryStatus,
  DriverDutyStatus,
  DriverProfile,
  DriversDutySummary,
  ModelInfoResponse,
  OutageSimulationOutcome,
  SharedRecoveryPlanSummary,
  UserRoleMode,
  VehicleLockInfo,
} from "../types/voltguard";

export type ActiveModalType =
  | null
  | "optimize"
  | "diversion"
  | "route-comparison"
  | "order-editor"
  | "recovery-review"
  | "model-info"
  | "scoring-method"
  | "availability-sources"
  | "data-source"
  | "kpi-utilization"
  | "conflict-review"
  | "preventive-charging"
  | "settings"
  | "help";

const SYNC_CHANNEL_NAME = "evora-demo-sync-v1";
const SYNC_STORAGE_KEY = "evora_demo_sync_snapshot_v1";

interface SyncPayload {
  kind: "STATE" | "RESET";
  senderTabId: string;
  revision: number;
  incidentState?: IncidentState;
  continuityState?: ContinuityState;
  vehicles?: DemoVehicle[];
  orders?: DemoOrder[];
  chargers?: ChargerStation[];
  notifications?: AppNotification[];
  recoveryPlanApplied?: boolean;
  sharedRecoveryPlan?: SharedRecoveryPlanSummary | null;
  failedStationIds?: string[];
  driverDeliveryStatus?: DriverDeliveryStatus;
  driverRouteAcknowledged?: boolean;
  drivers?: DriverProfile[];
}

interface AppStateContextValue {
  vehicles: DemoVehicle[];
  selectedVehicleId: string;
  selectedVehicle: DemoVehicle;
  selectVehicle: (id: string) => void;
  orders: DemoOrder[];
  selectedOrderId: string;
  selectedOrder: DemoOrder;
  selectOrder: (id: string) => void;
  upsertOrder: (order: DemoOrder) => void;
  chargers: ChargerStation[];
  chargingSessions: ChargingSessionSlot[];
  setChargingSessions: React.Dispatch<React.SetStateAction<ChargingSessionSlot[]>>;
  notifications: AppNotification[];
  markNotificationRead: (id: string) => void;
  acknowledgeAllNotifications: () => void;
  dataMode: DataMode;
  setDataMode: (m: DataMode) => void;
  lastUpdatedIst: string;
  opsOnline: boolean | null;
  mlOnline: boolean | null;
  modelInfo: ModelInfoResponse | null;
  ocmSourceNote: string;
  ocmFetchedAtIst: string | null;
  ocmPoiCount: number;
  activeModal: ActiveModalType;
  setActiveModal: (m: ActiveModalType) => void;
  inspectedStationId: string | null;
  setInspectedStationId: (id: string | null) => void;
  vehicleDrawerOpen: boolean;
  setVehicleDrawerOpen: (v: boolean) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (v: boolean) => void;
  incidentDrawerOpen: boolean;
  setIncidentDrawerOpen: (v: boolean) => void;
  diversionApprovedToCs09: boolean;
  approveDiversionCs09: () => void;
  order1025Approved: boolean;
  approveOrder1025Reassign: () => void;
  conflictResolvedToCs09: boolean;
  approveChargingConflictCs09: () => void;
  baselineOptResult: FleetOptimizeResponse | null;
  fleetOptResult: FleetOptimizeResponse | null;
  fleetOptLoading: boolean;
  fleetOptError: string | null;
  runLiveFleetOptimize: (customOrders?: DemoOrder[], useMlProxy?: boolean) => Promise<void>;
  failedStationIds: string[];
  setFailedStationIds: React.Dispatch<React.SetStateAction<string[]>>;
  outageLoading: boolean;
  outageOutcome: OutageSimulationOutcome | null;
  recoveryPlanApplied: boolean;
  sharedRecoveryPlan: SharedRecoveryPlanSummary | null;
  roleMode: UserRoleMode;
  setRoleMode: (role: UserRoleMode) => void;
  driverDeliveryStatus: DriverDeliveryStatus;
  setDriverDeliveryStatus: (s: DriverDeliveryStatus) => void;
  driverRouteAcknowledged: boolean;
  setDriverRouteAcknowledged: (v: boolean) => void;
  runOutageSimulation: (stationIds?: string[], scopedCatalog?: ChargerStation[]) => Promise<void>;
  confirmRecoveryPlanLocal: (customSummary?: SharedRecoveryPlanSummary) => void;
  resetAllScenarios: () => void;
  refreshHealthAndChargers: () => Promise<void>;

  // Incident reporting & EVora Continuity additions
  syncRevision: number;
  incidentState: IncidentState;
  incidentApiError: string | null;
  submitChargerIncidentReport: (payload: {
    stationId: string;
    eventType: IncidentEventType;
    queueDelayMin?: number;
    sourceMethod: IncidentSourceMethod;
    note?: string;
  }) => Promise<ChargerIncidentReport>;
  resolveIncidentReport: (eventId: string) => void;
  continuityState: ContinuityState;
  continuityEvaluation: ContinuityEvaluation;
  updateContinuityParam: (key: keyof ContinuityScenarioParams, value: number) => void;
  setContinuityDriver: (driverId: ContinuityDriverId) => void;
  approveContinuityPlan: (planId: ContinuityPlanId) => void;
  recordCustodyScan: (payload: {
    action: CustodyActionType;
    driverId: ContinuityDriverId;
    code: string;
    sourceMethod: string;
    stationaryConfirmed: boolean;
  }) => void;
  clearContinuityMessage: () => void;
  drivers: DriverProfile[];
  driversSummary: DriversDutySummary;
  driversError: string | null;
  protectedVehicles: Record<string, VehicleLockInfo>;
  addDriver: (payload: {
    driver_id?: string;
    name: string;
    phone: string;
    license_number: string;
    depot_name: string;
    assigned_vehicle_id?: string | null;
    duty_status: DriverDutyStatus;
    notes?: string | null;
  }) => Promise<DriverProfile>;
  editDriver: (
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
  ) => Promise<DriverProfile>;
  assignDriverVehicle: (driverId: string, vehicleId: string | null) => Promise<void>;
  setDriverDutyStatus: (driverId: string, status: DriverDutyStatus) => Promise<void>;
  startDriverShift: (driverId: string) => Promise<void>;
  endDriverShift: (driverId: string) => Promise<void>;
}

const INITIAL_DRIVERS: DriverProfile[] = [
  {
    driver_id: "DRV-101",
    name: "Sanket Patil",
    initials: "SP",
    phone: "+91 98230 11201",
    license_number: "MH31-2021-004821",
    depot_name: "Nagpur Central Depot",
    assigned_vehicle_id: "EV-07",
    duty_status: "On Route",
    shift_started_at_ist: "08:00",
    shift_ended_at_ist: null,
    notes: "Priority Order #1024 · MIHAN cold chain corridor",
    updated_at_utc: "2026-12-20T02:30:00.000Z",
  },
  {
    driver_id: "DRV-102",
    name: "Rohan Deshmukh",
    initials: "RD",
    phone: "+91 98230 11202",
    license_number: "MH31-2020-003914",
    depot_name: "Nagpur Central Depot",
    assigned_vehicle_id: "EV-01",
    duty_status: "On Route",
    shift_started_at_ist: "08:15",
    shift_ended_at_ist: null,
    notes: "Sadar Ring Rd route",
    updated_at_utc: "2026-12-20T02:45:00.000Z",
  },
  {
    driver_id: "DRV-103",
    name: "Priya Wankhede",
    initials: "PW",
    phone: "+91 98230 11203",
    license_number: "MH31-2022-007105",
    depot_name: "Nagpur Central Depot",
    assigned_vehicle_id: "EV-04",
    duty_status: "Working",
    shift_started_at_ist: "09:00",
    shift_ended_at_ist: null,
    notes: "Scheduled bay turnaround at Manish Nagar",
    updated_at_utc: "2026-12-20T03:30:00.000Z",
  },
  {
    driver_id: "DRV-104",
    name: "Vikram Deshmukh",
    initials: "VD",
    phone: "+91 98230 11204",
    license_number: "MH31-2019-002198",
    depot_name: "Nagpur Central Depot",
    assigned_vehicle_id: "EV-12",
    duty_status: "Working",
    shift_started_at_ist: "09:10",
    shift_ended_at_ist: null,
    notes: "EVora Continuity authorized relay unit",
    updated_at_utc: "2026-12-20T03:40:00.000Z",
  },
  {
    driver_id: "DRV-105",
    name: "Neha Kulkarni",
    initials: "NK",
    phone: "+91 98230 11205",
    license_number: "MH31-2023-008332",
    depot_name: "MIHAN Logistics Park",
    assigned_vehicle_id: "EV-16",
    duty_status: "On Break",
    shift_started_at_ist: "07:45",
    shift_ended_at_ist: null,
    notes: "Scheduled 20-min depot rest interval",
    updated_at_utc: "2026-12-20T02:15:00.000Z",
  },
  {
    driver_id: "DRV-106",
    name: "Amit Joshi",
    initials: "AJ",
    phone: "+91 98230 11206",
    license_number: "MH31-2021-006540",
    depot_name: "Nagpur Central Depot",
    assigned_vehicle_id: null,
    duty_status: "Duty Off",
    shift_started_at_ist: null,
    shift_ended_at_ist: "22:00",
    notes: "Evening shift standby reserve",
    updated_at_utc: "2026-12-19T16:30:00.000Z",
  },
];

function computeDriversSummaryLocal(list: DriverProfile[]): DriversDutySummary {
  let working = 0;
  let onRoute = 0;
  let onBreak = 0;
  let dutyOff = 0;
  let assigned = 0;
  let unassigned = 0;
  for (const d of list) {
    if (d.duty_status === "Working") working += 1;
    else if (d.duty_status === "On Route") onRoute += 1;
    else if (d.duty_status === "On Break") onBreak += 1;
    else dutyOff += 1;
    if (d.assigned_vehicle_id) assigned += 1;
    else unassigned += 1;
  }
  return {
    total_drivers: list.length,
    working_count: working,
    on_route_count: onRoute,
    on_break_count: onBreak,
    duty_off_count: dutyOff,
    active_on_duty_count: working + onRoute + onBreak,
    assigned_count: assigned,
    unassigned_count: unassigned,
  };
}

function reconcileVehiclesWithDriversList(
  driverList: DriverProfile[],
  curVehicles: DemoVehicle[]
): DemoVehicle[] {
  const byVeh = new Map<string, DriverProfile>();
  for (const d of driverList) {
    if (d.assigned_vehicle_id) byVeh.set(d.assigned_vehicle_id, d);
  }
  return curVehicles.map((v) => {
    const matched = byVeh.get(v.vehicle_id);
    if (!matched) {
      return v;
    }
    return {
      ...v,
      driver: matched.name,
      driver_initials: matched.initials,
    };
  });
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

function nowIstHhMm(): string {
  return new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function nowIstHhMmSs(): string {
  return new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function formatIstHhMm(isoStr: string, fallback: string): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function mapScheduleSessions(apiSchedule: any): ChargingSessionSlot[] {
  const list = apiSchedule?.scheduled_sessions || [];
  return list.map((s: any, idx: number) => {
    const startMs = Date.parse(s.start_time);
    const baseMs = Date.parse("2026-12-19T08:45:00Z");
    const offsetMin = Number.isFinite(startMs)
      ? Math.max(0, Math.round((startMs - baseMs) / 60000))
      : idx * 5;
    return {
      job_id: s.job_id,
      vehicle_id: s.vehicle_id,
      route_id: s.route_id ?? null,
      station_id: s.station_id,
      station_name: s.station_name,
      connector_type: s.connector_type,
      slot_index: s.slot_index ?? idx % 2,
      bay_label: `${s.station_id} / Bay ${(s.slot_index ?? 0) === 0 ? "A" : "B"}`,
      start_label_ist: formatIstHhMm(s.start_time, "14:20"),
      end_label_ist: formatIstHhMm(s.end_time, "14:45"),
      start_time: s.start_time,
      end_time: s.end_time,
      start_offset_min: Math.min(25, offsetMin),
      duration_min: Math.round(s.duration_min),
      energy_delivered_kwh: Number(Number(s.energy_delivered_kwh || 0).toFixed(1)),
      estimated_end_soc_pct: Number(Number(s.estimated_end_soc_pct || 80).toFixed(1)),
      effective_power_kw: Number(s.effective_power_kw || 30),
      was_delayed_min: Number(s.was_delayed_min || 0),
      used_backup_station: Boolean(s.used_backup_station),
      availability_source: s.availability_source || "ocm_static_listing",
      status_tag: s.used_backup_station
        ? "Reassigned"
        : Number(s.was_delayed_min || 0) > 0
        ? "Staggered"
        : (s.slot_index ?? 0) === 0
        ? "Slot A"
        : "Slot B",
    };
  });
}

function mapBackendIncidentRecord(r: BackendIncidentRecord): ChargerIncidentReport {
  return {
    eventId: r.event_id,
    stationId: r.station_id,
    stationName: r.station_name,
    driverId: r.driver_id,
    driverName: r.driver_name,
    observedAt: r.observed_at,
    observedAtIst: formatIstHhMm(r.observed_at, nowIstHhMm()),
    expiresAt: r.expires_at,
    expiresAtIst: formatIstHhMm(r.expires_at, nowIstHhMm()),
    eventType: r.event_type,
    queueDelayMin: r.queue_delay_min ?? undefined,
    sourceMethod: r.source_method,
    scenarioId: r.scenario_id,
    note: r.note ?? undefined,
    revision: 0,
    status: r.status === "resolved" ? "resolved" : "active",
  };
}

function buildContinuityRecoverySummary(
  planId: ContinuityPlanId,
  evaluation: ContinuityEvaluation,
  queueMinutes: number,
  chargersList: ChargerStation[],
  vehiclesList: DemoVehicle[],
  ts: string
): SharedRecoveryPlanSummary {
  const chargePlan = evaluation.plans.find((p) => p.id === "charge");
  const relayPlan = evaluation.plans.find((p) => p.id === "relay");
  const cs09 = chargersList.find((c) => c.id === "CS-09");
  const ev07AltRoute = vehiclesList.find((v) => v.vehicle_id === "EV-07")?.alt_route_coords ?? [];

  if (planId === "charge") {
    return {
      failedStationId: "CS-12",
      failedStationName: "CS-12 · Manish Nagar",
      backupStationId: "CS-09",
      backupStationName: cs09?.name ?? "CS-09 · Wardha Road Plaza",
      backupStationAddress: cs09?.address,
      originalDistanceKm: 17.3,
      recoveryDistanceKm: 19.1,
      originalDurationMin: 34,
      recoveryDurationMin: (chargePlan?.eta[0] ?? 79) - 10,
      extraDetourMin: queueMinutes + evaluation.chargingMinutes,
      originalEnergyKwh: 5.2,
      recoveryEnergyKwh: chargePlan?.energy ?? 8.9,
      recoveryConservativeKwh: chargePlan?.energy ?? 8.9,
      energySource: "scenario_continuity_engine",
      chargeDurationMin: evaluation.chargingMinutes,
      energyDeliveredKwh: Number(evaluation.needed.toFixed(2)),
      originalArrivalSocPct: 6,
      disruptedArrivalSocPct: 6,
      recoveryArrivalSocPct: chargePlan?.ends[0] ?? 10,
      disruptedRisk: "Critical — Reserve Breach",
      recoveryRisk:
        (chargePlan?.missed ?? 0) === 0 ? "Mitigated via Backup Charge" : "Late Delivery",
      recoveryRouteCoords: ev07AltRoute,
      driverInstructions: `Wait & charge plan approved: Proceed to ${
        cs09?.name ?? "CS-09"
      } at ${formatMinutesAfter1400(evaluation.backupStart)} IST (~${
        evaluation.chargingMinutes
      } min charge).`,
      confirmedAtIst: ts,
    };
  }

  return {
    failedStationId: "CS-12",
    failedStationName: "CS-12 · Manish Nagar",
    backupStationId: "CS-09",
    backupStationName: "Authorized Transfer Hub (Wardha Corridor)",
    backupStationAddress: "Wardha Corridor Staffed Hub, Nagpur",
    originalDistanceKm: 17.3,
    recoveryDistanceKm: 18.4,
    originalDurationMin: 34,
    recoveryDurationMin: (relayPlan?.eta[0] ?? 43) - 10,
    extraDetourMin: 5,
    originalEnergyKwh: 5.2,
    recoveryEnergyKwh: relayPlan?.energy ?? 8.9,
    recoveryConservativeKwh: relayPlan?.energy ?? 8.9,
    energySource: "scenario_continuity_engine",
    chargeDurationMin: 0,
    energyDeliveredKwh: 0,
    originalArrivalSocPct: 6,
    disruptedArrivalSocPct: 6,
    recoveryArrivalSocPct: relayPlan?.ends[1] ?? 40.3,
    disruptedRisk: "Critical — CS-12 Unavailable",
    recoveryRisk: "2/2 On-Time via Hub Relay",
    recoveryRouteCoords: ev07AltRoute,
    driverInstructions: `Relay approved: EV-07 & EV-12 meet at Authorized Hub at ${formatMinutesAfter1400(
      evaluation.meet
    )} IST. Parcel ownership stays on EV-07 until EV-12 confirms QR receipt.`,
    confirmedAtIst: ts,
  };
}

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const tabIdRef = useRef<string>("");
  const channelRef = useRef<BroadcastChannel | null>(null);
  const syncRevisionRef = useRef<number>(0);
  const serverRevRef = useRef<number>(0);
  const serverIncSigRef = useRef<string>("");
  const mutatingCountRef = useRef<number>(0);
  const continuityQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!tabIdRef.current) {
      tabIdRef.current =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `tab-${Date.now()}`;
    }
  }, []);

  const [syncRevision, setSyncRevision] = useState<number>(0);
  const [vehicles, setVehicles] = useState<DemoVehicle[]>(INITIAL_VEHICLES);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>("EV-07");
  const [orders, setOrders] = useState<DemoOrder[]>(INITIAL_ORDERS);
  const [selectedOrderId, setSelectedOrderId] = useState<string>("#1024");
  const [chargers, setChargers] = useState<ChargerStation[]>(INITIAL_DEMO_CHARGERS);
  const [chargingSessions, setChargingSessions] = useState<ChargingSessionSlot[]>(
    INITIAL_CHARGING_SESSIONS
  );
  const [notifications, setNotifications] = useState<AppNotification[]>(INITIAL_NOTIFICATIONS);

  const [dataMode, setDataMode] = useState<DataMode>("Demo");
  const [lastUpdatedIst, setLastUpdatedIst] = useState<string>("14:02:11");
  const [opsOnline, setOpsOnline] = useState<boolean | null>(null);
  const [mlOnline, setMlOnline] = useState<boolean | null>(null);
  const [modelInfo, setModelInfo] = useState<ModelInfoResponse | null>(null);
  const [ocmSourceNote, setOcmSourceNote] = useState<string>(
    "Static listings only · Live OCPI availability not configured"
  );
  const [ocmFetchedAtIst, setOcmFetchedAtIst] = useState<string | null>(null);
  const [ocmPoiCount, setOcmPoiCount] = useState<number>(0);

  const [activeModal, setActiveModal] = useState<ActiveModalType>(null);
  const [inspectedStationId, setInspectedStationId] = useState<string | null>(null);
  const [vehicleDrawerOpen, setVehicleDrawerOpen] = useState<boolean>(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState<boolean>(false);
  const [incidentDrawerOpen, setIncidentDrawerOpen] = useState<boolean>(false);

  const [diversionApprovedToCs09, setDiversionApprovedToCs09] = useState<boolean>(false);
  const [order1025Approved, setOrder1025Approved] = useState<boolean>(false);
  const [conflictResolvedToCs09, setConflictResolvedToCs09] = useState<boolean>(false);

  const [baselineOptResult, setBaselineOptResult] = useState<FleetOptimizeResponse | null>(null);
  const [fleetOptResult, setFleetOptResult] = useState<FleetOptimizeResponse | null>(null);
  const [fleetOptLoading, setFleetOptLoading] = useState<boolean>(false);
  const [fleetOptError, setFleetOptError] = useState<string | null>(null);

  const [failedStationIds, setFailedStationIds] = useState<string[]>(["CS-12"]);
  const [outageLoading, setOutageLoading] = useState<boolean>(false);
  const [outageOutcome, setOutageOutcome] = useState<OutageSimulationOutcome | null>(null);
  const [recoveryPlanApplied, setRecoveryPlanApplied] = useState<boolean>(false);
  const [sharedRecoveryPlan, setSharedRecoveryPlan] = useState<SharedRecoveryPlanSummary | null>(
    null
  );
  const [roleMode, setRoleMode] = useState<UserRoleMode>("manager");
  const [driverDeliveryStatus, setDriverDeliveryStatus] =
    useState<DriverDeliveryStatus>("Assigned");
  const [driverRouteAcknowledged, setDriverRouteAcknowledged] = useState<boolean>(false);
  const [drivers, setDrivers] = useState<DriverProfile[]>(INITIAL_DRIVERS);
  const [driversError, setDriversError] = useState<string | null>(null);
  const [backendProtectedVehicles, setBackendProtectedVehicles] = useState<
    Record<string, VehicleLockInfo>
  >({});
  const driversSummary = useMemo(() => computeDriversSummaryLocal(drivers), [drivers]);

  const [incidentState, dispatchIncident] = useReducer(incidentReducer, INITIAL_INCIDENT_STATE);
  const [incidentApiError, setIncidentApiError] = useState<string | null>(null);
  const [continuityState, dispatchContinuity] = useReducer(
    continuityReducer,
    INITIAL_CONTINUITY_STATE
  );
  const activeDriverIdRef = useRef<ContinuityDriverId>(continuityState.activeDriverId);
  useEffect(() => {
    activeDriverIdRef.current = continuityState.activeDriverId;
  }, [continuityState.activeDriverId]);

  const protectedVehicles = useMemo<Record<string, VehicleLockInfo>>(() => {
    const map: Record<string, VehicleLockInfo> = { ...backendProtectedVehicles };
    const cs = continuityState.custodyState;
    const plan = continuityState.approvedPlan;
    if (cs === "approved" || cs === "released") {
      map["EV-07"] = {
        vehicle_id: "EV-07",
        reason: "pending_custody",
        order_id: "#1024",
        detail:
          "Cannot reassign EV-07 while an EVora Continuity recovery plan or pending parcel custody transfer is active.",
      };
      if (plan === "relay") {
        map["EV-12"] = {
          vehicle_id: "EV-12",
          reason: "pending_custody",
          order_id: "#1024",
          detail:
            "Cannot reassign EV-12 while EVora Continuity parcel relay custody acceptance is pending.",
        };
      }
    } else if (cs !== "transferred") {
      map["EV-07"] = {
        vehicle_id: "EV-07",
        reason: "active_delivery",
        order_id: "#1024",
        detail:
          "Cannot reassign EV-07 while Priority Order #1024 is active. Complete delivery or EVora Continuity custody transfer first.",
      };
    }
    if (cs === "transferred") {
      delete map["EV-07"];
      map["EV-12"] = {
        vehicle_id: "EV-12",
        reason: "active_delivery",
        order_id: "#1024",
        detail:
          "Cannot reassign EV-12 while transferred Priority Order #1024 is active.",
      };
    }
    return map;
  }, [backendProtectedVehicles, continuityState.custodyState, continuityState.approvedPlan]);

  const continuityEvaluation = useMemo(
    () => evaluateContinuity(continuityState.scenario, continuityState.assumptions),
    [continuityState.scenario, continuityState.assumptions]
  );

  const enqueueContinuitySync = useCallback((task: () => Promise<void>) => {
    mutatingCountRef.current += 1;
    continuityQueueRef.current = continuityQueueRef.current
      .then(task)
      .catch(() => {
        // Keep optimistic UI state when Ops backend is unreachable or returns conflict
      })
      .finally(() => {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
      });
  }, []);

  const applyBackendContinuitySnapshot = useCallback((remote: BackendContinuityState) => {
    const incList = remote.active_incidents || [];
    const incSig = incList
      .map((i) => `${i.event_id}:${i.status}:${i.event_type}:${i.observed_at}`)
      .join("|");

    if (remote.revision === serverRevRef.current && incSig === serverIncSigRef.current) {
      return;
    }

    // Remote device reset backend state back to draft
    if (remote.revision === 0 && incList.length === 0 && serverRevRef.current > 0) {
      serverRevRef.current = 0;
      serverIncSigRef.current = "";
      dispatchIncident({ type: "RESET_INCIDENTS" });
      dispatchContinuity({ type: "RESET_CONTINUITY" });
      setVehicles(INITIAL_VEHICLES);
      setOrders(INITIAL_ORDERS);
      setChargers(INITIAL_DEMO_CHARGERS);
      setRecoveryPlanApplied(false);
      setSharedRecoveryPlan(null);
      setDriverDeliveryStatus("Assigned");
      setDriverRouteAcknowledged(false);
      setFailedStationIds(["CS-12"]);
      return;
    }

    serverRevRef.current = remote.revision;
    serverIncSigRef.current = incSig;

    if (incList.length > 0 || incSig !== "") {
      const mappedReports = incList.map((r) => ({
        ...mapBackendIncidentRecord(r),
        revision: remote.revision,
      }));
      const activeInc = mappedReports.find(
        (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
      );
      dispatchIncident({
        type: "HYDRATE_INCIDENTS",
        state: { reports: mappedReports, activeIncidentId: activeInc?.eventId ?? null },
      });

      const byStation = new Map<string, ChargerIncidentReport>();
      for (const r of mappedReports) {
        if (r.status === "active" && !byStation.has(r.stationId)) {
          byStation.set(r.stationId, r);
        }
      }
      if (byStation.size > 0) {
        setChargers((prev) =>
          prev.map((c) => {
            const rep = byStation.get(c.id);
            if (!rep) return c;
            if (rep.eventType === "failed") {
              return {
                ...c,
                is_offline_simulated: true,
                driver_reported_status: "unavailable" as const,
                driver_reported_at_ist: rep.observedAtIst,
                driver_reported_note: rep.note ?? "Driver reported unavailable",
                driver_reported_queue_min: null,
              };
            }
            if (rep.eventType === "queue_delay") {
              return {
                ...c,
                driver_reported_status: "queue_delay" as const,
                driver_reported_at_ist: rep.observedAtIst,
                driver_reported_queue_min: rep.queueDelayMin ?? 25,
                driver_reported_note: rep.note ?? `Queue delay ~${rep.queueDelayMin ?? 25} min`,
              };
            }
            return {
              ...c,
              is_offline_simulated: false,
              driver_reported_status: "working" as const,
              driver_reported_at_ist: rep.observedAtIst,
              driver_reported_queue_min: null,
            };
          })
        );
        const failed = getActiveFailedStationIds(mappedReports);
        if (failed.length > 0) setFailedStationIds(failed);
      }
    }

    if (remote.revision > 0 || remote.approved_plan) {
      const hydratedContinuity: ContinuityState = {
        scenario: remote.scenario,
        assumptions: remote.assumptions,
        approvedPlan: remote.approved_plan,
        approvedRevision: remote.revision,
        approvedAtIst: remote.approved_at_ist,
        custodyState: remote.custody_state,
        custodyEvents: (remote.custody_events || []).map((ev) => ({
          eventId: ev.event_id,
          action: ev.action,
          driverId: ev.driver_id,
          parcelCode: ev.parcel_code,
          sourceMethod: ev.source_method,
          planRevision: ev.plan_revision,
          timestampIst: ev.timestamp_ist,
          previousState: ev.previous_state,
          nextState: ev.next_state,
        })),
        activeDriverId: activeDriverIdRef.current,
        lastMessage:
          remote.custody_state === "transferred"
            ? "Custody transfer confirmed and synced across devices. Ownership updated to EV-12."
            : remote.approved_plan
            ? `Synced ${remote.approved_plan === "relay" ? "Transfer at hub" : "Wait & charge"} plan (rev ${remote.revision}).`
            : "",
        lastError: null,
      };
      dispatchContinuity({ type: "HYDRATE_CONTINUITY", state: hydratedContinuity });

      if (remote.approved_plan) {
        const evalRes = evaluateContinuity(remote.scenario, remote.assumptions);
        setRecoveryPlanApplied(true);
        setSharedRecoveryPlan(
          buildContinuityRecoverySummary(
            remote.approved_plan,
            evalRes,
            remote.scenario.queue,
            INITIAL_DEMO_CHARGERS,
            INITIAL_VEHICLES,
            remote.approved_at_ist ?? nowIstHhMm()
          )
        );

        if (remote.custody_state === "transferred") {
          const relayPlan = evalRes.plans.find((p) => p.id === "relay");
          const urgentEta = formatMinutesAfter1400(relayPlan?.eta[0] ?? 43);
          setOrders((prev) =>
            prev.map((o) =>
              o.order_id === "#1024"
                ? {
                    ...o,
                    assigned_vehicle_id: "EV-12",
                    plan_status: "Approved",
                    eta_ist: urgentEta,
                    arrival_soc_pct: relayPlan?.ends[1] ?? o.arrival_soc_pct,
                    selection_explanation:
                      "Transferred at Authorized Hub from EV-07 to EV-12 (synced backend custody state)",
                  }
                : o
            )
          );
          setVehicles((prev) =>
            prev.map((v) => {
              if (v.vehicle_id === "EV-07") {
                return {
                  ...v,
                  order_id: null,
                  current_assignment: "Return to Nagpur Depot (cargo transferred)",
                  destination_label: "Nagpur Central Depot",
                  eta_ist: formatMinutesAfter1400(evalRes.handoffEnd + 9),
                  risk: "Low",
                  status: "In Transit",
                };
              }
              if (v.vehicle_id === "EV-12") {
                return {
                  ...v,
                  order_id: "#1024",
                  current_assignment: "Order #1024 · MIHAN (accepted via QR relay)",
                  destination_label: "MIHAN Logistics Park",
                  eta_ist: urgentEta,
                  risk: "Low",
                  status: "In Transit",
                };
              }
              return v;
            })
          );
          setDriverDeliveryStatus("En Route");
        }
      }
    }
  }, []);

  const broadcastSnapshot = useCallback((payload: Omit<SyncPayload, "senderTabId">) => {
    const full: SyncPayload = { ...payload, senderTabId: tabIdRef.current };
    syncRevisionRef.current = payload.revision;
    setSyncRevision(payload.revision);
    try {
      channelRef.current?.postMessage(full);
      if (payload.kind === "RESET") {
        window.localStorage.removeItem(SYNC_STORAGE_KEY);
      } else {
        window.localStorage.setItem(SYNC_STORAGE_KEY, JSON.stringify(full));
      }
    } catch {
      // Ignore storage quota or private browsing errors cleanly
    }
  }, []);

  const applyIncomingSnapshot = useCallback((msg: SyncPayload) => {
    if (!msg || msg.senderTabId === tabIdRef.current) return;
    if (msg.kind === "RESET") {
      syncRevisionRef.current = 0;
      setSyncRevision(0);
      dispatchIncident({ type: "RESET_INCIDENTS" });
      dispatchContinuity({ type: "RESET_CONTINUITY" });
      setVehicles(INITIAL_VEHICLES);
      setOrders(INITIAL_ORDERS);
      setChargers(INITIAL_DEMO_CHARGERS);
      setChargingSessions(INITIAL_CHARGING_SESSIONS);
      setNotifications(INITIAL_NOTIFICATIONS);
      setRecoveryPlanApplied(false);
      setSharedRecoveryPlan(null);
      setDriverDeliveryStatus("Assigned");
      setDriverRouteAcknowledged(false);
      setFailedStationIds(["CS-12"]);
      setDrivers(INITIAL_DRIVERS);
      return;
    }
    if (msg.revision <= syncRevisionRef.current) return;
    syncRevisionRef.current = msg.revision;
    setSyncRevision(msg.revision);
    if (msg.incidentState) dispatchIncident({ type: "HYDRATE_INCIDENTS", state: msg.incidentState });
    if (msg.continuityState) {
      dispatchContinuity({ type: "HYDRATE_CONTINUITY", state: msg.continuityState });
    }
    if (msg.drivers) {
      setDrivers(msg.drivers);
      setVehicles((prev) => reconcileVehiclesWithDriversList(msg.drivers!, prev));
    } else if (msg.vehicles) {
      setVehicles(msg.vehicles);
    }
    if (msg.orders) setOrders(msg.orders);
    if (msg.chargers) {
      const seen = new Set(msg.chargers.map((c) => c.id));
      const missingFixtures = INITIAL_DEMO_CHARGERS.filter((c) => !seen.has(c.id));
      setChargers([...msg.chargers, ...missingFixtures]);
    }
    if (msg.notifications) setNotifications(msg.notifications);
    if (typeof msg.recoveryPlanApplied === "boolean") {
      setRecoveryPlanApplied(msg.recoveryPlanApplied);
    }
    if (msg.sharedRecoveryPlan !== undefined) setSharedRecoveryPlan(msg.sharedRecoveryPlan);
    if (msg.failedStationIds) setFailedStationIds(msg.failedStationIds);
    if (msg.driverDeliveryStatus) setDriverDeliveryStatus(msg.driverDeliveryStatus);
    if (typeof msg.driverRouteAcknowledged === "boolean") {
      setDriverRouteAcknowledged(msg.driverRouteAcknowledged);
    }
  }, []);

  // Setup optional same-browser cross-tab BroadcastChannel + localStorage sync
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(SYNC_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as SyncPayload;
        if (parsed?.kind === "STATE" && parsed.revision > 0) {
          applyIncomingSnapshot(parsed);
        }
      }
    } catch {
      // Ignore malformed stored state
    }

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      bc = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channelRef.current = bc;
      bc.onmessage = (event) => {
        applyIncomingSnapshot(event.data as SyncPayload);
      };
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === SYNC_STORAGE_KEY && e.newValue) {
        try {
          applyIncomingSnapshot(JSON.parse(e.newValue) as SyncPayload);
        } catch {
          // Ignore malformed event
        }
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      bc?.close();
      channelRef.current = null;
    };
  }, [applyIncomingSnapshot]);

  const applyOptimizerSnapshot = useCallback((optRes: FleetOptimizeResponse) => {
    const byVehicle = new Map(optRes.assignments.map((a) => [a.vehicle_id, a]));
    const byOrder = new Map(optRes.assignments.map((a) => [a.order_id, a]));

    setVehicles((prev) =>
      prev.map((v) => {
        const a = byVehicle.get(v.vehicle_id);
        if (!a) return v;
        return {
          ...v,
          route_coords: a.route_geometry?.coordinates?.length
            ? a.route_geometry.coordinates
            : v.route_coords,
          energy_used_kwh: Number(a.estimated_energy_kwh.toFixed(1)),
          conservative_energy_kwh: a.conservative_energy_kwh,
          energy_margin_kwh: a.energy_margin_kwh,
          prediction_source: a.prediction_source ?? optRes.energy_source,
          prediction_model: a.prediction_model ?? null,
          resilience_score: a.resilience_score,
          within_training_range: a.within_training_range,
          primary_station_id: a.primary_station_id ?? v.primary_station_id,
          backup_station_ids:
            a.backup_station_ids?.length ? a.backup_station_ids : v.backup_station_ids,
        };
      })
    );

    setOrders((prev) =>
      prev.map((o) => {
        const a = byOrder.get(o.order_id);
        if (!a) return o;
        return {
          ...o,
          distance_km: a.distance_km,
          duration_min: a.duration_min,
          estimated_energy_kwh: a.estimated_energy_kwh,
          conservative_energy_kwh: a.conservative_energy_kwh,
          energy_margin_kwh: a.energy_margin_kwh,
          prediction_source: a.prediction_source ?? optRes.energy_source,
          arrival_soc_pct: a.predicted_arrival_soc_pct,
          resilience_score: a.resilience_score,
          selection_explanation: a.selection_explanation,
        };
      })
    );
  }, []);

  const checkServiceHealth = useCallback(async () => {
    const [opsRes, mlRes] = await Promise.allSettled([getOpsHealth(), getMlHealth()]);
    let isOpsOk = opsRes.status === "fulfilled" && Boolean(opsRes.value?.status);
    let isMlOk =
      mlRes.status === "fulfilled" &&
      (mlRes.value?.status === "healthy" || mlRes.value?.status === "ok");

    if (!isOpsOk) {
      try {
        const directOps = await fetch("http://127.0.0.1:8002/health", {
          signal: AbortSignal.timeout(3000),
        });
        if (directOps.ok) isOpsOk = true;
      } catch {
        // leave false if genuinely offline
      }
    }
    if (!isMlOk) {
      try {
        const directMl = await fetch("http://127.0.0.1:8003/health", {
          signal: AbortSignal.timeout(3000),
        });
        if (directMl.ok) isMlOk = true;
      } catch {
        // leave false if genuinely offline
      }
    }

    setOpsOnline(isOpsOk);
    setMlOnline(isMlOk);
    return { isOpsOk, isMlOk };
  }, []);

  const refreshHealthAndChargers = useCallback(async () => {
    const { isOpsOk, isMlOk } = await checkServiceHealth();

    const [, ocmRes] = await Promise.allSettled([
      getMlModelInfo().then((info) => setModelInfo(info)),
      fetchChargers({ lat: 21.112, lon: 79.055, radius_km: 120, limit: 80 }),
    ]);

    let mergedChargers = INITIAL_DEMO_CHARGERS;
    if (ocmRes.status === "fulfilled") {
      const apiChargers = ocmRes.value.chargers || [];
      setOcmPoiCount(apiChargers.length);
      setOcmFetchedAtIst(
        ocmRes.value.meta.fetched_at
          ? formatIstHhMm(ocmRes.value.meta.fetched_at, nowIstHhMm())
          : nowIstHhMm()
      );
      setOcmSourceNote(
        `${ocmRes.value.meta.static_source} (${apiChargers.length} regional OCM POIs) · Live OCPI ${
          ocmRes.value.meta.live_feed_active ? "active" : "unconfigured"
        }`
      );
      const seenIds = new Set(INITIAL_DEMO_CHARGERS.map((c) => c.id));
      const extraOcm = [];
      for (const c of apiChargers) {
        if (seenIds.has(c.id)) continue;
        seenIds.add(c.id);
        extraOcm.push({ ...c, role_tag: "Nearby" as const });
      }
      mergedChargers = [...INITIAL_DEMO_CHARGERS, ...extraOcm];
      setChargers(mergedChargers);
    }

    if (isOpsOk) {
      try {
        const baseline = await optimizeFleetDispatch({
          vehicles: INITIAL_VEHICLES.map((v) => ({
            vehicle_id: v.vehicle_id,
            ml_vehicle_type: isMlOk ? "Roewe E50" : undefined,
            vehicle_type: v.model,
            battery_capacity_kwh: v.battery_capacity_kwh,
            current_soc_pct: v.soc_pct,
            min_reserve_soc_pct: v.min_reserve_soc_pct,
            target_charge_soc_pct: v.target_charge_soc_pct,
            soh_pct: v.soh_scenario_assumption_pct,
            max_payload_kg: v.max_payload_kg,
            consumption_kwh_per_km: v.consumption_kwh_per_km,
            max_dc_power_kw: v.max_dc_power_kw,
            max_ac_power_kw: v.max_ac_power_kw,
            supported_connectors: v.supported_connectors,
          })),
          orders: INITIAL_ORDERS.map((o) => ({
            order_id: o.order_id,
            origin: { lat: o.origin.lat, lon: o.origin.lon, address: o.origin.address },
            destination: {
              lat: o.destination.lat,
              lon: o.destination.lon,
              address: o.destination.address,
            },
            payload_kg: o.payload_kg,
            priority: o.priority,
            deadline_min: o.deadline_min,
          })),
          station_catalog: mergedChargers,
          max_alternatives: 2,
          corridor_km: 8,
          allow_preventive_charging: true,
        });
        setBaselineOptResult(baseline);
        setFleetOptResult(baseline);
        applyOptimizerSnapshot(baseline);
      } catch {
        // Keep explicitly labeled initial snapshot if live call fails
      }

      try {
        const [remoteContinuity, remoteDrivers] = await Promise.allSettled([
          fetchContinuityState(),
          fetchDrivers(),
        ]);
        if (remoteContinuity.status === "fulfilled") {
          applyBackendContinuitySnapshot(remoteContinuity.value);
        }
        if (remoteDrivers.status === "fulfilled" && remoteDrivers.value?.drivers?.length) {
          setDrivers(remoteDrivers.value.drivers);
          if (remoteDrivers.value.protected_vehicles) {
            setBackendProtectedVehicles(remoteDrivers.value.protected_vehicles);
          }
          setVehicles((prev) =>
            reconcileVehiclesWithDriversList(remoteDrivers.value.drivers, prev)
          );
        }
      } catch {
        // Keep local scenario if Continuity or Drivers API is offline
      }
    }
  }, [applyBackendContinuitySnapshot, applyOptimizerSnapshot, checkServiceHealth]);

  useEffect(() => {
    void refreshHealthAndChargers();
  }, [refreshHealthAndChargers]);

  useEffect(() => {
    const intervalMs = opsOnline === true && mlOnline === true ? 25000 : 3500;
    const id = window.setInterval(() => {
      void checkServiceHealth();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [opsOnline, mlOnline, checkServiceHealth]);

  // Cross-device backend state synchronization poll (Express persistence)
  useEffect(() => {
    if (opsOnline !== true) return;
    const id = window.setInterval(() => {
      if (mutatingCountRef.current > 0 || document.visibilityState === "hidden") return;
      void Promise.allSettled([fetchContinuityState(), fetchDrivers()]).then(
        ([contRes, drvRes]) => {
          if (mutatingCountRef.current > 0) return;
          if (contRes.status === "fulfilled") {
            applyBackendContinuitySnapshot(contRes.value);
          }
          if (drvRes.status === "fulfilled" && drvRes.value?.drivers?.length) {
            setDrivers(drvRes.value.drivers);
            if (drvRes.value.protected_vehicles) {
              setBackendProtectedVehicles(drvRes.value.protected_vehicles);
            }
            setVehicles((prev) =>
              reconcileVehiclesWithDriversList(drvRes.value.drivers, prev)
            );
          }
        }
      );
    }, 4000);
    return () => window.clearInterval(id);
  }, [opsOnline, applyBackendContinuitySnapshot]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
      if (e.key === "Escape") {
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const selectedVehicle =
    vehicles.find((v) => v.vehicle_id === selectedVehicleId) ?? vehicles[0];
  const selectedOrder = orders.find((o) => o.order_id === selectedOrderId) ?? orders[0];

  const selectVehicle = useCallback((id: string) => setSelectedVehicleId(id), []);
  const selectOrder = useCallback((id: string) => setSelectedOrderId(id), []);

  const upsertOrder = useCallback((order: DemoOrder) => {
    setOrders((prev) => {
      const exists = prev.some((o) => o.order_id === order.order_id);
      if (exists) {
        return prev.map((o) => (o.order_id === order.order_id ? order : o));
      }
      return [order, ...prev];
    });
    setSelectedOrderId(order.order_id);
  }, []);

  const markNotificationRead = useCallback((id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const acknowledgeAllNotifications = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const approveDiversionCs09 = useCallback(() => {
    setDiversionApprovedToCs09(true);
    setVehicles((prev) =>
      prev.map((v) =>
        v.vehicle_id === "EV-07"
          ? {
              ...v,
              primary_station_id: "CS-09",
              eta_ist: "14:41",
              route_coords: v.alt_route_coords ?? v.route_coords,
              risk: "Moderate",
            }
          : v
      )
    );
    setOrders((prev) =>
      prev.map((o) =>
        o.order_id === "#1024"
          ? { ...o, eta_ist: "14:41", arrival_soc_pct: 14, plan_status: "Approved" }
          : o
      )
    );
    setNotifications((prev) => prev.map((n) => (n.id === "notif-1" ? { ...n, read: true } : n)));
    setLastUpdatedIst("14:04:18");
  }, []);

  const approveOrder1025Reassign = useCallback(() => {
    setOrder1025Approved(true);
    setOrders((prev) =>
      prev.map((o) =>
        o.order_id === "#1025"
          ? { ...o, assigned_vehicle_id: "EV-12", plan_status: "Approved", arrival_soc_pct: 34 }
          : o
      )
    );
    setVehicles((prev) =>
      prev.map((v) =>
        v.vehicle_id === "EV-12"
          ? {
              ...v,
              current_assignment: "Order #1025 · Kamptee",
              order_id: "#1025",
              eta_ist: "14:55",
              status: "In Transit",
            }
          : v
      )
    );
    setNotifications((prev) => prev.map((n) => (n.id === "notif-3" ? { ...n, read: true } : n)));
    setLastUpdatedIst("14:04:52");
  }, []);

  const approveChargingConflictCs09 = useCallback(() => {
    setConflictResolvedToCs09(true);
    setChargingSessions((prev) =>
      prev.map((s) =>
        s.vehicle_id === "EV-07"
          ? {
              ...s,
              station_id: "CS-09",
              station_name: "CS-09 · Wardha Road",
              slot_index: 0,
              bay_label: "CS-09 / Bay A",
              used_backup_station: true,
              status_tag: "Reassigned",
            }
          : s
      )
    );
    setNotifications((prev) => prev.map((n) => (n.id === "notif-2" ? { ...n, read: true } : n)));
  }, []);

  const runLiveFleetOptimize = useCallback(
    async (customOrders?: DemoOrder[], useMlProxy = true) => {
      setFleetOptLoading(true);
      setFleetOptError(null);
      try {
        const orderList = (customOrders ?? orders).map((o) => ({
          order_id: o.order_id,
          origin: { lat: o.origin.lat, lon: o.origin.lon, address: o.origin.address },
          destination: {
            lat: o.destination.lat,
            lon: o.destination.lon,
            address: o.destination.address,
          },
          payload_kg: o.payload_kg,
          priority: o.priority,
          deadline_min: o.deadline_min,
        }));

        const payloadVehicles = vehicles.map((v) => ({
          vehicle_id: v.vehicle_id,
          ml_vehicle_type: useMlProxy ? "Roewe E50" : undefined,
          vehicle_type: v.model,
          battery_capacity_kwh: v.battery_capacity_kwh,
          current_soc_pct: v.soc_pct,
          min_reserve_soc_pct: v.min_reserve_soc_pct,
          target_charge_soc_pct: v.target_charge_soc_pct,
          soh_pct: v.soh_scenario_assumption_pct,
          max_payload_kg: v.max_payload_kg,
          consumption_kwh_per_km: v.consumption_kwh_per_km,
          max_dc_power_kw: v.max_dc_power_kw,
          max_ac_power_kw: v.max_ac_power_kw,
          supported_connectors: v.supported_connectors,
        }));

        const res = await optimizeFleetDispatch({
          vehicles: payloadVehicles,
          orders: orderList,
          station_catalog: chargers,
          max_alternatives: 2,
          corridor_km: 8,
          allow_preventive_charging: true,
        });
        setFleetOptResult(res);
        applyOptimizerSnapshot(res);
        if (res.charging_schedule?.scheduled_sessions?.length) {
          setChargingSessions(mapScheduleSessions(res.charging_schedule));
        }
      } catch (err: any) {
        setFleetOptError(err?.message || "Fleet optimization request failed");
      } finally {
        setFleetOptLoading(false);
      }
    },
    [orders, vehicles, chargers, applyOptimizerSnapshot]
  );

  const runOutageSimulation = useCallback(
    async (stationIds?: string[], scopedCatalog?: ChargerStation[]) => {
      const targetIds = stationIds ?? failedStationIds;
      const sourceCatalog = scopedCatalog ?? chargers;
      setOutageLoading(true);
      setIncidentApiError(null);
      try {
        // Pass incident-scoped offline overrides without mutating base static catalog
        const requestCatalog = sourceCatalog.map((c) =>
          targetIds.includes(c.id) ? { ...c, operational_status: "offline" } : c
        );

        const simAssignments = [
          {
            order_id: "#1024",
            vehicle_id: "EV-07",
            origin: { lat: 21.1498, lon: 79.0882, address: "Apex Central Depot, Nagpur" },
            destination: { lat: 21.0385, lon: 79.037, address: "MIHAN Logistics Park, Nagpur" },
            payload_kg: 620,
            deadline_min: 75,
            primary_station_id: "CS-12",
            estimated_energy_kwh:
              fleetOptResult?.assignments.find((a) => a.vehicle_id === "EV-07")?.estimated_energy_kwh ??
              4.9,
            resilience_score:
              fleetOptResult?.assignments.find((a) => a.vehicle_id === "EV-07")?.resilience_score ??
              71.4,
          },
          {
            order_id: "#1009",
            vehicle_id: "EV-04",
            origin: { lat: 21.1498, lon: 79.0882, address: "Apex Central Depot, Nagpur" },
            destination: { lat: 21.1018, lon: 78.983, address: "Hingna MIDC, Nagpur" },
            payload_kg: 520,
            deadline_min: 80,
            primary_station_id: "CS-12",
            estimated_energy_kwh: 4.4,
            resilience_score: 78.2,
          },
          {
            order_id: "#1016",
            vehicle_id: "EV-01",
            origin: { lat: 21.1498, lon: 79.0882, address: "Apex Central Depot, Nagpur" },
            destination: { lat: 21.198, lon: 79.085, address: "Sadar North, Nagpur" },
            payload_kg: 410,
            deadline_min: 60,
            primary_station_id: "CS-04",
            estimated_energy_kwh:
              fleetOptResult?.assignments.find((a) => a.vehicle_id === "EV-01")?.estimated_energy_kwh ??
              2.3,
            resilience_score: 91.2,
          },
        ];

        const vehiclePayload = vehicles.map((v) => ({
          vehicle_id: v.vehicle_id,
          ml_vehicle_type: "Roewe E50",
          vehicle_type: v.model,
          battery_capacity_kwh: v.battery_capacity_kwh,
          current_soc_pct: v.soc_pct,
          min_reserve_soc_pct: v.min_reserve_soc_pct,
          target_charge_soc_pct: v.target_charge_soc_pct,
          soh_pct: v.soh_scenario_assumption_pct,
          max_payload_kg: v.max_payload_kg,
          consumption_kwh_per_km: v.consumption_kwh_per_km,
          max_dc_power_kw: v.max_dc_power_kw,
          max_ac_power_kw: v.max_ac_power_kw,
          supported_connectors: v.supported_connectors,
        }));

        const [simRes, replanRes] = await Promise.all([
          simulateChargerOutage({
            assignments: simAssignments,
            failed_station_ids: targetIds,
            vehicles: vehiclePayload,
            corridor_km: 10,
            station_catalog: requestCatalog,
          }),
          replanFleetOutage({
            assignments: simAssignments,
            failed_station_ids: targetIds,
            vehicles: vehiclePayload,
            corridor_km: 10,
            station_catalog: requestCatalog,
          }),
        ]);

        setChargers((prev) =>
          prev.map((c) => ({
            ...c,
            is_offline_simulated: targetIds.includes(c.id),
          }))
        );

        const replanned = replanRes.replanned_assignments || [];
        const unresolved = replanRes.unresolved_assignments || [];
        const recEnergySum = Number(
          replanned
            .reduce((sum: number, r: any) => sum + Number(r.assignment?.estimated_energy_kwh || 0), 0)
            .toFixed(1)
        );
        const baseEnergySum = Number(
          simAssignments.reduce((s, a) => s + Number(a.estimated_energy_kwh || 0), 0).toFixed(1)
        );
        const addedTravelRec = Number(
          replanned
            .reduce((sum: number, r: any) => sum + Number(r.assignment?.extra_detour_min || 0), 0)
            .toFixed(1)
        );
        const minSocRec = replanned.length
          ? Math.min(
              ...replanned.map((r: any) =>
                Number(r.assignment?.predicted_arrival_soc_pct ?? 14)
              )
            )
          : 0;
        const scheduleConflictsPrevented =
          replanRes.updated_charging_schedule?.conflicts_prevented ?? 0;

        setOutageOutcome({
          failedStationIds: targetIds,
          timeWindowLabel: "14:15–15:30 IST",
          unaffectedCount: simRes.unaffected_count,
          reroutedCount: simRes.rerouted_count,
          strandedCount: simRes.stranded_count,
          lateDeliveriesOriginal: 0,
          lateDeliveriesDisrupted: simRes.affected_assignments.length,
          lateDeliveriesRecovery: unresolved.length,
          conflictsOriginal: 1,
          conflictsDisrupted: Math.max(1, simRes.affected_assignments.length + 1),
          conflictsRecovery: replanRes.updated_charging_schedule?.unscheduled_jobs?.length ?? 0,
          energyOriginalKwh: baseEnergySum,
          energyDisruptedKwh: Number((baseEnergySum * 1.12).toFixed(1)),
          energyRecoveryKwh: recEnergySum > 0 ? recEnergySum : baseEnergySum,
          addedTravelDisruptedMin: Math.max(25, Math.round(addedTravelRec * 2.5)),
          addedTravelRecoveryMin: addedTravelRec,
          addedCostDisruptedInr: Math.max(450, simRes.affected_assignments.length * 600),
          addedCostRecoveryInr: Math.round(addedTravelRec * 28),
          minReserveOriginalPct: 10,
          minReserveDisruptedPct: simRes.stranded_count > 0 ? 0 : 6,
          minReserveRecoveryPct: Number(minSocRec.toFixed(1)),
          affectedAssignments: simRes.affected_assignments,
          replannedAssignments: replanned,
          updatedChargingSchedule: replanRes.updated_charging_schedule,
          summaryExplanation: `${simRes.summary_explanation} (Energy source: ${replanRes.energy_source} · ${scheduleConflictsPrevented} bay conflict(s) prevented)`,
          energySource: replanRes.energy_source,
          sourceKind: "backend",
          warnings: [
            ...replanRes.warnings,
            "Simulation only: backup charger live availability is unverified (static OCM/demo listings).",
          ],
        });
      } catch (err: any) {
        setIncidentApiError(
          `Backend outage API unavailable (${err?.message ?? "network error"}). Showing controlled Continuity / demo fallback instead.`
        );
        setChargers((prev) =>
          prev.map((c) => ({
            ...c,
            is_offline_simulated: targetIds.includes(c.id),
          }))
        );
        setOutageOutcome({
          failedStationIds: targetIds,
          timeWindowLabel: "14:15–15:30 IST",
          unaffectedCount: 1,
          reroutedCount: 2,
          strandedCount: 0,
          lateDeliveriesOriginal: 0,
          lateDeliveriesDisrupted: 2,
          lateDeliveriesRecovery: 0,
          conflictsOriginal: 1,
          conflictsDisrupted: 3,
          conflictsRecovery: 0,
          energyOriginalKwh: 11.6,
          energyDisruptedKwh: 13.0,
          energyRecoveryKwh: 12.1,
          addedTravelDisruptedMin: 40,
          addedTravelRecoveryMin: 8.5,
          addedCostDisruptedInr: 1200,
          addedCostRecoveryInr: 240,
          minReserveOriginalPct: 10,
          minReserveDisruptedPct: 6,
          minReserveRecoveryPct: 14,
          affectedAssignments: [
            {
              order_id: "#1024",
              vehicle_id: "EV-07",
              old_station_id: "CS-12",
              backup_reachable: true,
              recommended_backup_id: "CS-19",
              extra_detour_km: 2.4,
              extra_duration_min: 7,
              resilience_drop: 5.5,
              impact_status: "rerouted_to_backup",
              explanation:
                "Controlled scenario fallback: Express backend unreachable. Divert EV-07 to backup CS-19.",
            },
          ],
          summaryExplanation:
            "Outage simulation evaluated via explicitly labeled Nagpur resilience fixture (backend unreachable).",
          energySource: "mathematical_fallback",
          sourceKind: "fixture_fallback",
          warnings: [
            "Using explicitly labeled CS-12 resilience demonstration fixture because Express backend was unreachable.",
          ],
        });
      } finally {
        setOutageLoading(false);
      }
    },
    [failedStationIds, vehicles, chargers, fleetOptResult]
  );

  // Driver field QR report action (CS-12 inspection)
  const submitChargerIncidentReport = useCallback(
    async (payload: {
      stationId: string;
      eventType: IncidentEventType;
      queueDelayMin?: number;
      sourceMethod: IncidentSourceMethod;
      note?: string;
    }): Promise<ChargerIncidentReport> => {
      const station = chargers.find((c) => c.id === payload.stationId);
      const driverVehicle = vehicles.find((v) => v.vehicle_id === continuityState.activeDriverId) ?? vehicles[0];
      const nextRev = syncRevisionRef.current + 1;
      const now = new Date();
      const expires = new Date(now.getTime() + 30 * 60000);

      let canonicalEventId = `inc-${payload.stationId}-${nextRev}`;
      let observedIso = now.toISOString();
      let expiresIso = expires.toISOString();

      try {
        mutatingCountRef.current += 1;
        const created = await reportChargerIncidentApi({
          station_id: payload.stationId,
          station_name: station?.name ?? payload.stationId,
          driver_id: driverVehicle.vehicle_id,
          driver_name: driverVehicle.driver,
          event_type: payload.eventType,
          queue_delay_min: payload.queueDelayMin ?? null,
          source_method: payload.sourceMethod,
          scenario_id: "nagpur-cs12-continuity",
          note: payload.note,
        });
        canonicalEventId = created.event_id || canonicalEventId;
        observedIso = created.observed_at || observedIso;
        expiresIso = created.expires_at || expiresIso;
        setIncidentApiError(null);
      } catch {
        setIncidentApiError("Ops backend offline — incident saved in local browser state.");
      } finally {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
      }

      const obsIst = formatIstHhMm(observedIso, nowIstHhMm());
      const expIst = formatIstHhMm(expiresIso, obsIst);

      const report: ChargerIncidentReport = {
        eventId: canonicalEventId,
        stationId: payload.stationId,
        stationName: station?.name ?? payload.stationId,
        driverId: driverVehicle.vehicle_id,
        driverName: driverVehicle.driver,
        observedAt: observedIso,
        observedAtIst: obsIst,
        expiresAt: expiresIso,
        expiresAtIst: expIst,
        eventType: payload.eventType,
        queueDelayMin: payload.queueDelayMin,
        sourceMethod: payload.sourceMethod,
        scenarioId: "nagpur-cs12-continuity",
        note: payload.note,
        revision: nextRev,
        status: "active",
      };

      const nextIncidentState = incidentReducer(incidentState, {
        type: "RECORD_REPORT",
        report,
      });
      serverIncSigRef.current = nextIncidentState.reports
        .map((r) => `${r.eventId}:${r.status}:${r.eventType}:${r.observedAt}`)
        .join("|");
      dispatchIncident({ type: "RECORD_REPORT", report });

      // Never mutate raw OCM availability_source; update UI status overlay cleanly
      const nextChargers = chargers.map((c) => {
        if (c.id !== payload.stationId) return c;
        if (payload.eventType === "failed") {
          return {
            ...c,
            is_offline_simulated: true,
            driver_reported_status: "unavailable" as const,
            driver_reported_at_ist: obsIst,
            driver_reported_note: payload.note ?? "Driver reported unavailable via QR inspection",
            driver_reported_queue_min: null,
          };
        }
        if (payload.eventType === "queue_delay") {
          return {
            ...c,
            driver_reported_status: "queue_delay" as const,
            driver_reported_at_ist: obsIst,
            driver_reported_queue_min: payload.queueDelayMin ?? 25,
            driver_reported_note: payload.note ?? `Queue delay ~${payload.queueDelayMin ?? 25} min`,
          };
        }
        return {
          ...c,
          is_offline_simulated: false,
          driver_reported_status: "working" as const,
          driver_reported_at_ist: obsIst,
          driver_reported_queue_min: null,
          driver_reported_note: "Driver-reported working (unverified OCM/static listing)",
        };
      });
      setChargers(nextChargers);

      let nextNotifications = notifications;
      let nextFailedIds = failedStationIds;

      if (payload.eventType === "failed" || payload.eventType === "queue_delay") {
        nextFailedIds = getActiveFailedStationIds(nextIncidentState.reports);
        if (nextFailedIds.length === 0 && payload.eventType === "queue_delay") {
          nextFailedIds = failedStationIds;
        }
        setFailedStationIds(nextFailedIds);

        const incidentNotif: AppNotification = {
          id: `notif-incident-${payload.stationId}`,
          title:
            payload.eventType === "failed"
              ? `INCIDENT · ${report.stationName} reported unavailable by ${report.driverId}`
              : `QUEUE DELAY · ${report.stationName} (+${payload.queueDelayMin ?? 25} min) reported by ${report.driverId}`,
          detail: `Observed ${obsIst} IST via ${payload.sourceMethod.replace("_", " ")}. Review recovery options in Continuity / Resilience Lab.`,
          timeIst: `${obsIst} IST`,
          severity: payload.eventType === "failed" ? "critical" : "warning",
          read: false,
          actionRoute: "/resilience",
        };
        nextNotifications = [
          incidentNotif,
          ...notifications.filter((n) => n.id !== incidentNotif.id),
        ];
        setNotifications(nextNotifications);
      }

      const updatedIst = nowIstHhMmSs();
      setLastUpdatedIst(updatedIst);
      broadcastSnapshot({
        kind: "STATE",
        revision: nextRev,
        incidentState: nextIncidentState,
        continuityState,
        vehicles,
        orders,
        chargers: nextChargers,
        notifications: nextNotifications,
        failedStationIds: nextFailedIds,
        recoveryPlanApplied,
        sharedRecoveryPlan,
        driverDeliveryStatus,
        driverRouteAcknowledged,
      });

      if (payload.eventType === "failed") {
        void runOutageSimulation([payload.stationId], nextChargers);
      }

      return report;
    },
    [
      chargers,
      vehicles,
      continuityState,
      incidentState,
      notifications,
      failedStationIds,
      orders,
      recoveryPlanApplied,
      sharedRecoveryPlan,
      driverDeliveryStatus,
      driverRouteAcknowledged,
      broadcastSnapshot,
      runOutageSimulation,
    ]
  );

  const resolveIncidentReport = useCallback(
    (eventId: string) => {
      const nextIncident = incidentReducer(incidentState, { type: "RESOLVE_INCIDENT", eventId });
      dispatchIncident({ type: "RESOLVE_INCIDENT", eventId });
      serverIncSigRef.current = nextIncident.reports
        .map((r) => `${r.eventId}:${r.status}:${r.eventType}:${r.observedAt}`)
        .join("|");
      const nextRev = syncRevisionRef.current + 1;
      broadcastSnapshot({
        kind: "STATE",
        revision: nextRev,
        incidentState: nextIncident,
      });
      void resolveChargerIncidentApi(eventId).catch(() => {});
    },
    [incidentState, broadcastSnapshot]
  );

  const updateContinuityParam = useCallback(
    (key: keyof ContinuityScenarioParams, value: number) => {
      dispatchContinuity({ type: "UPDATE_SCENARIO", key, value });
    },
    []
  );

  const setContinuityDriver = useCallback((driverId: ContinuityDriverId) => {
    dispatchContinuity({ type: "SET_DRIVER", driverId });
  }, []);

  const approveContinuityPlan = useCallback(
    (planId: ContinuityPlanId) => {
      const nextRev = syncRevisionRef.current + 1;
      const ts = nowIstHhMm();
      const nextContinuity = continuityReducer(continuityState, {
        type: "APPROVE_PLAN",
        plan: planId,
        revision: nextRev,
        timestampIst: ts,
      });
      if (nextContinuity.lastError) {
        dispatchContinuity({
          type: "APPROVE_PLAN",
          plan: planId,
          revision: nextRev,
          timestampIst: ts,
        });
        return;
      }
      dispatchContinuity({
        type: "APPROVE_PLAN",
        plan: planId,
        revision: nextRev,
        timestampIst: ts,
      });

      const scenarioSnapshot = { ...continuityState.scenario };
      enqueueContinuitySync(async () => {
        const remote = await approveContinuityPlanApi({
          plan: planId,
          scenario: scenarioSnapshot,
        });
        serverRevRef.current = remote.revision;
      });

      const chargePlan = continuityEvaluation.plans.find((p) => p.id === "charge");

      const nextSummary = buildContinuityRecoverySummary(
        planId,
        continuityEvaluation,
        continuityState.scenario.queue,
        chargers,
        vehicles,
        ts
      );

      const nextNotifications: AppNotification[] = [
        {
          id: `notif-continuity-${nextRev}`,
          title:
            planId === "relay"
              ? "RELAY APPROVED · Meet EV-12 at Authorized Hub"
              : "CHARGE PLAN APPROVED · Route EV-07 to CS-09",
          detail:
            planId === "relay"
              ? `Order #1024 pending EV-07 sender release QR scan (${formatMinutesAfter1400(
                  continuityEvaluation.meet
                )} IST).`
              : `Backup charge at CS-09 ETA ${formatMinutesAfter1400(
                  chargePlan?.eta[0] ?? 79
                )} IST.`,
          timeIst: `${ts} IST`,
          severity: "info",
          read: false,
          actionRoute: "/resilience?view=continuity",
        },
        ...notifications,
      ];

      setRecoveryPlanApplied(true);
      setSharedRecoveryPlan(nextSummary);
      setDriverRouteAcknowledged(false);
      setNotifications(nextNotifications);
      setLastUpdatedIst(nowIstHhMmSs());

      broadcastSnapshot({
        kind: "STATE",
        revision: nextRev,
        incidentState,
        continuityState: nextContinuity,
        vehicles,
        orders,
        chargers,
        notifications: nextNotifications,
        failedStationIds,
        recoveryPlanApplied: true,
        sharedRecoveryPlan: nextSummary,
        driverDeliveryStatus,
        driverRouteAcknowledged: false,
      });
    },
    [
      continuityState,
      continuityEvaluation,
      chargers,
      vehicles,
      notifications,
      incidentState,
      orders,
      failedStationIds,
      driverDeliveryStatus,
      broadcastSnapshot,
      enqueueContinuitySync,
    ]
  );

  const recordCustodyScan = useCallback(
    (payload: {
      action: CustodyActionType;
      driverId: ContinuityDriverId;
      code: string;
      sourceMethod: string;
      stationaryConfirmed: boolean;
    }) => {
      const ts = nowIstHhMm();
      const expectedRev = continuityState.approvedRevision;
      const nextContinuity = continuityReducer(continuityState, {
        type: "RECORD_CUSTODY_SCAN",
        action: payload.action,
        driverId: payload.driverId,
        code: payload.code,
        sourceMethod: payload.sourceMethod,
        stationaryConfirmed: payload.stationaryConfirmed,
        expectedRevision: expectedRev,
        timestampIst: ts,
      });

      dispatchContinuity({
        type: "RECORD_CUSTODY_SCAN",
        action: payload.action,
        driverId: payload.driverId,
        code: payload.code,
        sourceMethod: payload.sourceMethod,
        stationaryConfirmed: payload.stationaryConfirmed,
        expectedRevision: expectedRev,
        timestampIst: ts,
      });

      if (nextContinuity.lastError) return;

      enqueueContinuitySync(async () => {
        const expectedServerRev = serverRevRef.current > 0 ? serverRevRef.current : 1;
        const remote = await scanContinuityCustodyApi({
          action: payload.action,
          driver_id: payload.driverId,
          parcel_code: payload.code,
          expected_revision: expectedServerRev,
          stationary_confirmed: payload.stationaryConfirmed,
          source_method: payload.sourceMethod,
        });
        serverRevRef.current = remote.revision;
      });

      const nextRev = syncRevisionRef.current + 1;
      let nextVehicles = vehicles;
      let nextOrders = orders;
      let nextNotifications = notifications;
      let nextIncident = incidentState;
      let nextDriverStatus = driverDeliveryStatus;

      // Atomically transfer ownership ONLY when EV-12 receiver accepts parcel
      if (nextContinuity.custodyState === "transferred") {
        const relayPlan = continuityEvaluation.plans.find((p) => p.id === "relay");
        const urgentEta = formatMinutesAfter1400(relayPlan?.eta[0] ?? 43);

        nextOrders = orders.map((o) =>
          o.order_id === "#1024"
            ? {
                ...o,
                assigned_vehicle_id: "EV-12",
                plan_status: "Approved",
                eta_ist: urgentEta,
                arrival_soc_pct: relayPlan?.ends[1] ?? o.arrival_soc_pct,
                selection_explanation: `Transferred at Authorized Hub from EV-07 to EV-12 (${payload.sourceMethod})`,
              }
            : o
        );

        nextVehicles = vehicles.map((v) => {
          if (v.vehicle_id === "EV-07") {
            return {
              ...v,
              order_id: null,
              current_assignment: "Return to Nagpur Depot (cargo transferred)",
              destination_label: "Nagpur Central Depot",
              eta_ist: formatMinutesAfter1400(continuityEvaluation.handoffEnd + 9),
              risk: "Low",
              status: "In Transit",
            };
          }
          if (v.vehicle_id === "EV-12") {
            return {
              ...v,
              order_id: "#1024",
              current_assignment: "Order #1024 · MIHAN (accepted via QR relay)",
              destination_label: "MIHAN Logistics Park",
              eta_ist: urgentEta,
              risk: "Low",
              status: "In Transit",
            };
          }
          return v;
        });

        nextIncident = incidentReducer(incidentState, {
          type: "RESOLVE_STATION",
          stationId: "CS-12",
        });
        dispatchIncident({ type: "RESOLVE_STATION", stationId: "CS-12" });

        nextNotifications = [
          {
            id: `notif-custody-done-${nextRev}`,
            title: "CUSTODY TRANSFERRED · Order #1024 → EV-12",
            detail: `EV-07 released and EV-12 accepted via QR handoff at ${ts} IST. EV-07 returning to depot above 10% reserve.`,
            timeIst: `${ts} IST`,
            severity: "success",
            read: false,
            actionRoute: "/resilience?view=continuity",
          },
          ...notifications,
        ];
        nextDriverStatus = "En Route";

        setOrders(nextOrders);
        setVehicles(nextVehicles);
        setNotifications(nextNotifications);
        setDriverDeliveryStatus(nextDriverStatus);
      } else if (nextContinuity.custodyState === "released") {
        // Explicit pending state while waiting for receiver scan
        nextNotifications = [
          {
            id: `notif-custody-rel-${nextRev}`,
            title: "SENDER RELEASED · Awaiting EV-12 QR accept scan",
            detail: `EV-07 released Order #1024 at ${ts} IST. Ownership remains pending EV-12 confirmation.`,
            timeIst: `${ts} IST`,
            severity: "info",
            read: false,
            actionRoute: "/resilience?view=continuity",
          },
          ...notifications,
        ];
        setNotifications(nextNotifications);
      }

      setLastUpdatedIst(nowIstHhMmSs());
      broadcastSnapshot({
        kind: "STATE",
        revision: nextRev,
        incidentState: nextIncident,
        continuityState: nextContinuity,
        vehicles: nextVehicles,
        orders: nextOrders,
        chargers,
        notifications: nextNotifications,
        failedStationIds,
        recoveryPlanApplied,
        sharedRecoveryPlan,
        driverDeliveryStatus: nextDriverStatus,
        driverRouteAcknowledged,
      });
    },
    [
      continuityState,
      continuityEvaluation,
      vehicles,
      orders,
      notifications,
      incidentState,
      driverDeliveryStatus,
      chargers,
      failedStationIds,
      recoveryPlanApplied,
      sharedRecoveryPlan,
      driverRouteAcknowledged,
      broadcastSnapshot,
      enqueueContinuitySync,
    ]
  );

  const clearContinuityMessage = useCallback(() => {
    dispatchContinuity({ type: "CLEAR_MESSAGE" });
  }, []);

  const commitDriverList = useCallback(
    (nextDrivers: DriverProfile[], nextLocks?: Record<string, VehicleLockInfo>) => {
      setDrivers(nextDrivers);
      if (nextLocks) {
        setBackendProtectedVehicles(nextLocks);
      }
      const nextVehicles = reconcileVehiclesWithDriversList(nextDrivers, vehicles);
      setVehicles(nextVehicles);
      const nextRev = syncRevisionRef.current + 1;
      broadcastSnapshot({
        kind: "STATE",
        revision: nextRev,
        drivers: nextDrivers,
        vehicles: nextVehicles,
      });
    },
    [vehicles, broadcastSnapshot]
  );

  const addDriver = useCallback(
    async (payload: {
      driver_id?: string;
      name: string;
      phone: string;
      license_number: string;
      depot_name: string;
      assigned_vehicle_id?: string | null;
      duty_status: DriverDutyStatus;
      notes?: string | null;
    }): Promise<DriverProfile> => {
      setDriversError(null);
      mutatingCountRef.current += 1;
      try {
        const res = await createDriverApi(payload);
        commitDriverList(res.drivers, res.protected_vehicles);
        setLastUpdatedIst(nowIstHhMmSs());
        return res.driver;
      } catch (err: any) {
        const msg = err?.response?.data?.detail || err?.message || "Failed to register driver.";
        setDriversError(msg);
        throw new Error(msg);
      } finally {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
      }
    },
    [commitDriverList]
  );

  const editDriver = useCallback(
    async (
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
    ): Promise<DriverProfile> => {
      setDriversError(null);
      mutatingCountRef.current += 1;
      try {
        const res = await updateDriverApi(driverId, payload);
        commitDriverList(res.drivers, res.protected_vehicles);
        setLastUpdatedIst(nowIstHhMmSs());
        return res.driver;
      } catch (err: any) {
        const msg = err?.response?.data?.detail || err?.message || "Failed to update driver.";
        setDriversError(msg);
        throw new Error(msg);
      } finally {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
      }
    },
    [commitDriverList]
  );

  const assignDriverVehicle = useCallback(
    async (driverId: string, vehicleId: string | null) => {
      setDriversError(null);
      mutatingCountRef.current += 1;
      try {
        const res = await assignDriverVehicleApi(driverId, vehicleId);
        commitDriverList(res.drivers, res.protected_vehicles);
        setLastUpdatedIst(nowIstHhMmSs());
      } catch (err: any) {
        const msg = err?.response?.data?.detail || err?.message || "Failed to assign vehicle.";
        setDriversError(msg);
        throw new Error(msg);
      } finally {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
      }
    },
    [commitDriverList]
  );

  const setDriverDutyStatus = useCallback(
    async (driverId: string, status: DriverDutyStatus) => {
      setDriversError(null);
      mutatingCountRef.current += 1;
      try {
        const res = await updateDriverDutyStatusApi(driverId, status);
        commitDriverList(res.drivers);
        setLastUpdatedIst(nowIstHhMmSs());
      } catch (err: any) {
        const msg = err?.response?.data?.detail || err?.message || "Failed to update duty status.";
        setDriversError(msg);
      } finally {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
      }
    },
    [commitDriverList]
  );

  const startDriverShift = useCallback(
    async (driverId: string) => {
      setDriversError(null);
      mutatingCountRef.current += 1;
      try {
        const res = await startDriverShiftApi(driverId);
        commitDriverList(res.drivers);
        setLastUpdatedIst(nowIstHhMmSs());
      } catch (err: any) {
        const msg = err?.response?.data?.detail || err?.message || "Failed to start shift.";
        setDriversError(msg);
      } finally {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
      }
    },
    [commitDriverList]
  );

  const endDriverShift = useCallback(
    async (driverId: string) => {
      setDriversError(null);
      mutatingCountRef.current += 1;
      try {
        const res = await endDriverShiftApi(driverId);
        commitDriverList(res.drivers);
        setLastUpdatedIst(nowIstHhMmSs());
      } catch (err: any) {
        const msg = err?.response?.data?.detail || err?.message || "Failed to end shift.";
        setDriversError(msg);
      } finally {
        mutatingCountRef.current = Math.max(0, mutatingCountRef.current - 1);
      }
    },
    [commitDriverList]
  );

  const confirmRecoveryPlanLocal = useCallback(
    (customSummary?: SharedRecoveryPlanSummary) => {
      setRecoveryPlanApplied(true);
      setDriverRouteAcknowledged(false);

      if (customSummary) {
        setSharedRecoveryPlan(customSummary);
        setVehicles((prev) =>
          prev.map((v) =>
            v.vehicle_id === "EV-07"
              ? {
                  ...v,
                  primary_station_id: customSummary.backupStationId ?? v.primary_station_id,
                  route_coords: customSummary.recoveryRouteCoords?.length
                    ? customSummary.recoveryRouteCoords
                    : v.route_coords,
                  energy_used_kwh: Number(customSummary.recoveryEnergyKwh.toFixed(1)),
                  conservative_energy_kwh: customSummary.recoveryConservativeKwh,
                  prediction_source: customSummary.energySource,
                  risk: customSummary.backupStationId ? "Moderate" : "Critical",
                }
              : v
          )
        );
      } else if (outageOutcome) {
        const firstAffected = outageOutcome.affectedAssignments?.[0];
        const firstReplan = outageOutcome.replannedAssignments?.[0]?.assignment;
        const backupId =
          firstReplan?.primary_station_id ?? firstAffected?.recommended_backup_id ?? "CS-19";
        const backupStation = chargers.find((c) => c.id === backupId);
        const failedStation = chargers.find((c) => c.id === outageOutcome.failedStationIds[0]);
        setSharedRecoveryPlan({
          failedStationId: outageOutcome.failedStationIds[0] ?? "CS-12",
          failedStationName: failedStation?.name ?? outageOutcome.failedStationIds[0] ?? "CS-12",
          backupStationId: backupId,
          backupStationName: backupStation?.name ?? backupId,
          backupStationAddress: backupStation?.address,
          originalDistanceKm: 17.3,
          recoveryDistanceKm: firstReplan?.distance_km ?? 18.1,
          originalDurationMin: 32,
          recoveryDurationMin: firstReplan?.duration_min ?? 34,
          extraDetourMin:
            firstReplan?.extra_detour_min ?? firstAffected?.extra_duration_min ?? 6,
          originalEnergyKwh: outageOutcome.energyOriginalKwh,
          recoveryEnergyKwh: outageOutcome.energyRecoveryKwh,
          recoveryConservativeKwh:
            firstReplan?.conservative_energy_kwh ?? outageOutcome.energyRecoveryKwh,
          energySource: outageOutcome.energySource,
          chargeDurationMin: firstReplan?.estimated_charge_duration_min ?? 17.5,
          energyDeliveredKwh: 6.3,
          originalArrivalSocPct: outageOutcome.minReserveOriginalPct,
          disruptedArrivalSocPct: outageOutcome.minReserveDisruptedPct,
          recoveryArrivalSocPct:
            firstReplan?.predicted_arrival_soc_pct ?? outageOutcome.minReserveRecoveryPct,
          disruptedRisk: "Critical — Reserve Breach",
          recoveryRisk: "Mitigated via Backup Stop",
          recoveryRouteCoords: firstReplan?.route_geometry?.coordinates ?? [],
          driverInstructions: `Divert to ${
            backupStation?.name ?? backupId
          } before MIHAN approach. Verify charger port access upon arrival.`,
          confirmedAtIst: nowIstHhMm(),
        });
      }

      if (outageOutcome?.replannedAssignments?.length) {
        const replanByVehicle = new Map<string, any>();
        for (const item of outageOutcome.replannedAssignments) {
          if (item?.assignment?.vehicle_id) {
            replanByVehicle.set(item.assignment.vehicle_id, item.assignment);
          }
        }

        setVehicles((prev) =>
          prev.map((v) => {
            const a = replanByVehicle.get(v.vehicle_id);
            if (!a) return v;
            return {
              ...v,
              primary_station_id: a.primary_station_id ?? v.primary_station_id,
              backup_station_ids: a.backup_station_ids ?? v.backup_station_ids,
              route_coords:
                customSummary?.recoveryRouteCoords?.length && v.vehicle_id === "EV-07"
                  ? customSummary.recoveryRouteCoords
                  : a.route_geometry?.coordinates?.length
                  ? a.route_geometry.coordinates
                  : v.route_coords,
              energy_used_kwh: Number(Number(a.estimated_energy_kwh || v.energy_used_kwh).toFixed(1)),
              conservative_energy_kwh: a.conservative_energy_kwh,
              prediction_source: a.prediction_source ?? outageOutcome.energySource,
              resilience_score: a.resilience_score,
              risk: v.vehicle_id === "EV-07" ? "Moderate" : v.risk,
            };
          })
        );

        setOrders((prev) =>
          prev.map((o) => {
            const a = outageOutcome.replannedAssignments?.find(
              (x: any) => x?.assignment?.order_id === o.order_id
            )?.assignment;
            if (!a) return o;
            return {
              ...o,
              plan_status: "Approved",
              distance_km: a.distance_km,
              duration_min: a.duration_min,
              estimated_energy_kwh: a.estimated_energy_kwh,
              conservative_energy_kwh: a.conservative_energy_kwh,
              arrival_soc_pct: a.predicted_arrival_soc_pct,
              resilience_score: a.resilience_score,
            };
          })
        );
      }

      if (outageOutcome?.updatedChargingSchedule?.scheduled_sessions?.length) {
        setChargingSessions(mapScheduleSessions(outageOutcome.updatedChargingSchedule));
      }

      setLastUpdatedIst("14:15:00");
    },
    [outageOutcome, chargers]
  );

  const resetAllScenarios = useCallback(() => {
    setVehicles(INITIAL_VEHICLES);
    setOrders(INITIAL_ORDERS);
    setChargers(INITIAL_DEMO_CHARGERS);
    setChargingSessions(INITIAL_CHARGING_SESSIONS);
    setNotifications(INITIAL_NOTIFICATIONS);
    setDiversionApprovedToCs09(false);
    setOrder1025Approved(false);
    setConflictResolvedToCs09(false);
    setOutageOutcome(null);
    setIncidentApiError(null);
    setRecoveryPlanApplied(false);
    setSharedRecoveryPlan(null);
    setDriverDeliveryStatus("Assigned");
    setDriverRouteAcknowledged(false);
    setFailedStationIds(["CS-12"]);
    setFleetOptResult(baselineOptResult);
    setLastUpdatedIst("14:02:11");
    setDrivers(INITIAL_DRIVERS);
    setDriversError(null);
    dispatchIncident({ type: "RESET_INCIDENTS" });
    dispatchContinuity({ type: "RESET_CONTINUITY" });
    broadcastSnapshot({ kind: "RESET", revision: 0 });
    serverRevRef.current = 0;
    serverIncSigRef.current = "";
    enqueueContinuitySync(async () => {
      await Promise.allSettled([
        resetContinuityApi(),
        resetChargerIncidentsApi(),
        resetDriversApi(),
      ]);
      serverRevRef.current = 0;
      serverIncSigRef.current = "";
    });
  }, [baselineOptResult, broadcastSnapshot, enqueueContinuitySync]);

  return (
    <AppStateContext.Provider
      value={{
        vehicles,
        selectedVehicleId,
        selectedVehicle,
        selectVehicle,
        orders,
        selectedOrderId,
        selectedOrder,
        selectOrder,
        upsertOrder,
        chargers,
        chargingSessions,
        setChargingSessions,
        notifications,
        markNotificationRead,
        acknowledgeAllNotifications,
        dataMode,
        setDataMode,
        lastUpdatedIst,
        opsOnline,
        mlOnline,
        modelInfo,
        ocmSourceNote,
        ocmFetchedAtIst,
        ocmPoiCount,
        activeModal,
        setActiveModal,
        inspectedStationId,
        setInspectedStationId,
        vehicleDrawerOpen,
        setVehicleDrawerOpen,
        commandPaletteOpen,
        setCommandPaletteOpen,
        incidentDrawerOpen,
        setIncidentDrawerOpen,
        diversionApprovedToCs09,
        approveDiversionCs09,
        order1025Approved,
        approveOrder1025Reassign,
        conflictResolvedToCs09,
        approveChargingConflictCs09,
        baselineOptResult,
        fleetOptResult,
        fleetOptLoading,
        fleetOptError,
        runLiveFleetOptimize,
        failedStationIds,
        setFailedStationIds,
        outageLoading,
        outageOutcome,
        recoveryPlanApplied,
        sharedRecoveryPlan,
        roleMode,
        setRoleMode,
        driverDeliveryStatus,
        setDriverDeliveryStatus,
        driverRouteAcknowledged,
        setDriverRouteAcknowledged,
        runOutageSimulation,
        confirmRecoveryPlanLocal,
        resetAllScenarios,
        refreshHealthAndChargers,
        syncRevision,
        incidentState,
        incidentApiError,
        submitChargerIncidentReport,
        resolveIncidentReport,
        continuityState,
        continuityEvaluation,
        updateContinuityParam,
        setContinuityDriver,
        approveContinuityPlan,
        recordCustodyScan,
        clearContinuityMessage,
        drivers,
        driversSummary,
        driversError,
        protectedVehicles,
        addDriver,
        editDriver,
        assignDriverVehicle,
        setDriverDutyStatus,
        startDriverShift,
        endDriverShift,
      }}
    >
      {children}
    </AppStateContext.Provider>
  );
}

export function useAppState() {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error("useAppState must be used inside AppStateProvider");
  return ctx;
}

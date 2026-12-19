export type ContinuityPlanId = "charge" | "relay";
export type CustodyState = "draft" | "approved" | "released" | "transferred";
export type CustodyActionType = "release" | "accept";
export type ContinuityDriverId = "EV-07" | "EV-12";

export interface ContinuityScenarioParams {
  queue: number; // Backup charger queue wait in minutes [0..90]
  soc: number; // Rescue EV-12 starting SOC % [0..100]
  weight: number; // Urgent cargo parcel weight kg (0..400]
  energyFactor: number; // Consumption stress multiplier [1..1.5]
}

export interface ContinuityCostAssumptions {
  energyRateInrPerKwh: number; // 10
  chargerEfficiency: number; // 0.9
  driverRateInrPerMin: number; // 1.5
  transferHandlingInr: number; // 40
  latePenaltyInr: number; // 300
}

export interface ContinuityPlanResult {
  id: ContinuityPlanId;
  eta: [number, number]; // Minutes after 14:00 IST for [#1024 Urgent, EV-12 Own Order]
  ends: [number, number]; // Return SOC % for [EV-07, EV-12]
  driverMinutes: number;
  energy: number;
  missed: number;
  cost: number;
  feasible: boolean;
  failures: string[];
}

export interface ContinuityEvaluation {
  valid: boolean;
  plans: ContinuityPlanResult[];
  recommendation: ContinuityPlanId | null;
  meet: number;
  handoffEnd: number;
  needed: number;
  chargingMinutes: number;
  backupStart: number;
  directSafe: boolean;
  candidateC: string;
  due: [number, number];
}

export interface CustodyEvent {
  eventId: string;
  action: CustodyActionType;
  driverId: ContinuityDriverId;
  parcelCode: string;
  sourceMethod: string;
  planRevision: number;
  timestampIst: string;
  previousState: CustodyState;
  nextState: CustodyState;
}

export interface ContinuityState {
  scenario: ContinuityScenarioParams;
  assumptions: ContinuityCostAssumptions;
  approvedPlan: ContinuityPlanId | null;
  approvedRevision: number;
  approvedAtIst: string | null;
  custodyState: CustodyState;
  custodyEvents: CustodyEvent[];
  activeDriverId: ContinuityDriverId;
  lastMessage: string;
  lastError: string | null;
}

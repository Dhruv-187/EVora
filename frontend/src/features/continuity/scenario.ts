import type { ContinuityCostAssumptions, ContinuityScenarioParams } from "./types";

export const DEFAULT_CONTINUITY_SCENARIO: ContinuityScenarioParams = {
  queue: 25,
  soc: 70,
  weight: 80,
  energyFactor: 1,
};

export const DEFAULT_COST_ASSUMPTIONS: ContinuityCostAssumptions = {
  energyRateInrPerKwh: 10,
  chargerEfficiency: 0.9,
  driverRateInrPerMin: 1.5,
  transferHandlingInr: 40,
  latePenaltyInr: 300,
};

export const CONTINUITY_PARCEL_CODE = "EVORA:ORDER-1024";
export const CONTINUITY_FAILED_CHARGER_CODE = "EVORA:CHARGER:CS-12";

export const CONTINUITY_SCENARIO_FACTS = {
  incidentTimeIst: "14:10 IST",
  orderId: "#1024",
  orderDueIst: "14:55 IST",
  secondaryOrderId: "#1025-B",
  secondaryDueIst: "15:15 IST",
  hubName: "Authorized Transfer Hub (Wardha Corridor Hub)",
  backupChargerName: "Backup Charger (CS-09 · Wardha Road Plaza)",
  assumedCapacityKwh: 21.6,
  reserveFloorPct: 10,
  senderId: "EV-07" as const,
  senderDriver: "Sanket Patil",
  senderStartSocPct: 31,
  senderCargoType: "Ordinary sealed cargo (non-cold-chain, non-hazardous)",
  receiverId: "EV-12" as const,
  receiverDriver: "Vikram Deshmukh",
  receiverExistingCargoKg: 180,
  receiverMaxPayloadKg: 500,
  chargerPowerKw: 10,
  chargerEfficiencyPct: 90,
};

export function formatMinutesAfter1400(minutesAfter1400: number): string {
  const hrs = 14 + Math.floor(minutesAfter1400 / 60);
  const mins = Math.round(minutesAfter1400 % 60);
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

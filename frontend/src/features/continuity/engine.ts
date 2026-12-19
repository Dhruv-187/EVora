import {
  CONTINUITY_PARCEL_CODE,
  DEFAULT_CONTINUITY_SCENARIO,
  DEFAULT_COST_ASSUMPTIONS,
} from "./scenario.ts";
import type {
  ContinuityCostAssumptions,
  ContinuityDriverId,
  ContinuityEvaluation,
  ContinuityPlanId,
  ContinuityPlanResult,
  ContinuityScenarioParams,
  CustodyActionType,
  CustodyState,
} from "./types.ts";

/**
 * EVora Continuity reference decision engine (strict port of continuity-engine.js).
 * All fixture times, energies, and scenario rates apply strictly to the controlled two-vehicle Nagpur scenario.
 * Energy consumption stress scales fixture leg energies exactly once and never stacks onto API estimates.
 */
export function evaluateContinuity(
  rawParams: Partial<ContinuityScenarioParams> = {},
  rawAssumptions: Partial<ContinuityCostAssumptions> = {}
): ContinuityEvaluation {
  const queue = rawParams.queue ?? DEFAULT_CONTINUITY_SCENARIO.queue;
  const soc = rawParams.soc ?? DEFAULT_CONTINUITY_SCENARIO.soc;
  const weight = rawParams.weight ?? DEFAULT_CONTINUITY_SCENARIO.weight;
  const energyFactor = rawParams.energyFactor ?? DEFAULT_CONTINUITY_SCENARIO.energyFactor;

  const assumptions: ContinuityCostAssumptions = {
    ...DEFAULT_COST_ASSUMPTIONS,
    ...rawAssumptions,
  };

  const valid =
    [queue, soc, weight, energyFactor].every(Number.isFinite) &&
    queue >= 0 &&
    queue <= 90 &&
    soc >= 0 &&
    soc <= 100 &&
    weight > 0 &&
    weight <= 400 &&
    energyFactor >= 1 &&
    energyFactor <= 1.5;

  if (!valid) {
    return {
      valid: false,
      plans: [],
      recommendation: null,
      meet: 0,
      handoffEnd: 0,
      needed: 0,
      chargingMinutes: 0,
      backupStart: 0,
      directSafe: false,
      candidateC: "Invalid inputs",
      due: [55, 75],
    };
  }

  const cap = 21.6;
  const reserve = cap * 0.1;
  const initialA = cap * 0.31;
  const initialB = (cap * soc) / 100;
  const E = (e: number) => e * energyFactor;
  const energyTrace = (start: number, legs: number[]) =>
    legs.reduce<number[]>((trace, e) => [...trace, trace[trace.length - 1] - E(e)], [start]);
  const safe = (trace: number[]) =>
    trace.every((e) => e + 1e-8 >= reserve && e <= cap + 1e-8);
  const fmtSOC = (x: number) => Math.round((1000 * x) / cap) / 10;

  // Scenario time in minutes after 14:00 IST. Both plans complete the same 2 orders and return both EVs.
  const due: [number, number] = [55, 75];
  const now = 10;

  // Plan A: Wait & Charge at backup
  const arriveCharger = now + 12;
  const atCharger = initialA - E(1.2);
  const needed = Math.max(0, E(2.6 + 1.8) + reserve - atCharger);
  const chargingMinutes = Math.ceil((needed * 60) / (10 * 0.9)) + 2;
  const endCharge = arriveCharger + queue + chargingMinutes;
  const finishChargeA = endCharge + 19 + 3;
  const finishChargeB = now + 22;
  const endChargeA = energyTrace(atCharger + needed, [2.6, 1.8]);
  const endChargeB = energyTrace(initialB, [2, 1.3]);

  // Plan B: Authorized Hub Shipment Relay
  const meet = Math.max(now + 6, now + 8);
  const handoffEnd = meet + 5;
  const finishRelayA = handoffEnd + 17 + 3;
  const finishRelayB = finishRelayA + 12 + 3;
  const relayA = energyTrace(initialA, [0.9, 1.4]);
  const relayB = energyTrace(initialB, [1, 2.8, 1.5, 1.3]);

  function buildPlan(
    id: ContinuityPlanId,
    eta: [number, number],
    ends: [number, number],
    driverMinutes: number,
    energy: number,
    checks: Array<{ pass: boolean; message: string }>,
    handling = 0
  ): ContinuityPlanResult {
    const missed = eta.filter((t, i) => t > due[i]).length;
    const cost =
      (energy / assumptions.chargerEfficiency) * assumptions.energyRateInrPerKwh +
      driverMinutes * assumptions.driverRateInrPerMin +
      handling +
      missed * assumptions.latePenaltyInr;
    const failures = checks.filter((x) => !x.pass).map((x) => x.message);
    return {
      id,
      eta,
      ends: [fmtSOC(ends[0]), fmtSOC(ends[1])],
      driverMinutes,
      energy: Math.round(energy * 100) / 100,
      missed,
      cost: Math.round(cost * 100) / 100,
      feasible: failures.length === 0,
      failures,
    };
  }

  const charge = buildPlan(
    "charge",
    [finishChargeA, finishChargeB],
    [endChargeA[endChargeA.length - 1], endChargeB[endChargeB.length - 1]],
    finishChargeA + 12 - now + (finishChargeB + 10 - now),
    E(1.2 + 2.6 + 1.8 + 2 + 1.3),
    [
      {
        pass: safe([initialA, atCharger, ...endChargeA]),
        message: "EV-07 cannot maintain its reserve via backup charger",
      },
      {
        pass: safe(endChargeB),
        message: "EV-12 cannot finish its own trip above reserve",
      },
      {
        pass: weight <= 400,
        message: "Cargo exceeds EV-07 capacity",
      },
    ]
  );

  const relay = buildPlan(
    "relay",
    [finishRelayA, finishRelayB],
    [relayA[relayA.length - 1], relayB[relayB.length - 1]],
    handoffEnd + 9 - now + (finishRelayB + 10 - now),
    E(0.9 + 1.4 + 1 + 2.8 + 1.5 + 1.3),
    [
      {
        pass: safe(relayA),
        message: "EV-07 cannot reach the authorized hub and return above reserve",
      },
      {
        pass: safe(relayB),
        message: "EV-12 cannot finish both trips and return above reserve",
      },
      {
        pass: 180 + weight <= 500,
        message: "EV-12 would exceed 500 kg payload",
      },
    ],
    assumptions.transferHandlingInr
  );

  const ranked = [charge, relay]
    .filter((p) => p.feasible && p.missed === 0)
    .sort((a, b) => a.cost - b.cost || a.id.localeCompare(b.id));

  return {
    valid: true,
    plans: [charge, relay],
    recommendation: ranked[0]?.id ?? null,
    meet,
    handoffEnd,
    needed,
    chargingMinutes,
    backupStart: arriveCharger + queue,
    directSafe: safe(energyTrace(initialA, [5.2])),
    candidateC:
      460 + weight <= 500
        ? "Not evaluated (outside the two-vehicle scenario)"
        : "Rejected: payload limit",
    due,
  };
}

export interface CustodyTransitionResult {
  state: CustodyState;
  error: string | null;
}

/**
 * Enforces deterministic two-driver parcel handoff transitions tied to approved relay revision,
 * driver identity, stationary confirmation, and exact parcel QR payload.
 */
export function custodyTransition(
  state: CustodyState,
  action: CustodyActionType,
  plan: ContinuityPlanId | null,
  driver: ContinuityDriverId | string,
  code: string,
  options?: {
    stationaryConfirmed?: boolean;
    approvedRevision?: number;
    expectedRevision?: number;
  }
): CustodyTransitionResult {
  if (plan !== "relay") {
    return { state, error: "No approved relay plan active." };
  }
  if (
    options?.approvedRevision !== undefined &&
    options?.expectedRevision !== undefined &&
    options.approvedRevision !== options.expectedRevision
  ) {
    return { state, error: "Stale plan revision — refresh before scanning." };
  }
  if (options?.stationaryConfirmed === false) {
    return { state, error: "Confirm vehicle is stationary before recording custody scan." };
  }
  if (code.trim() !== CONTINUITY_PARCEL_CODE) {
    return { state, error: `Unknown or mismatched parcel ID (expected ${CONTINUITY_PARCEL_CODE}).` };
  }
  if (action === "release" && driver === "EV-07" && state === "approved") {
    return { state: "released", error: null };
  }
  if (action === "accept" && driver === "EV-12" && state === "released") {
    return { state: "transferred", error: null };
  }
  if (
    (action === "release" && state === "released") ||
    state === "transferred"
  ) {
    return { state, error: "Duplicate scan rejected — custody step already recorded." };
  }
  return {
    state,
    error: "Wrong driver, duplicate scan, or out-of-order custody step.",
  };
}

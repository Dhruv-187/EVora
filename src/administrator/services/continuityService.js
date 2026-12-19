export const CONTINUITY_PARCEL_CODE = "EVORA:ORDER-1024";

export const DEFAULT_SCENARIO = {
  queue: 25,
  soc: 70,
  weight: 80,
  energyFactor: 1,
};

export const DEFAULT_ASSUMPTIONS = {
  energyRateInrPerKwh: 10,
  chargerEfficiency: 0.9,
  driverRateInrPerMin: 1.5,
  transferHandlingInr: 40,
  latePenaltyInr: 300,
};

/**
 * Port of verified Continuity reference decision engine (continuity-engine.js).
 * CalculatesWait & Charge vs Authorized Hub Relay across the exact same two commitments.
 */
export function evaluateContinuity(rawParams = {}, rawAssumptions = {}) {
  const queue = rawParams.queue ?? DEFAULT_SCENARIO.queue;
  const soc = rawParams.soc ?? DEFAULT_SCENARIO.soc;
  const weight = rawParams.weight ?? DEFAULT_SCENARIO.weight;
  const energyFactor = rawParams.energyFactor ?? DEFAULT_SCENARIO.energyFactor;
  const assumptions = { ...DEFAULT_ASSUMPTIONS, ...rawAssumptions };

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
    return { valid: false, plans: [], recommendation: null };
  }

  const cap = 21.6;
  const reserve = cap * 0.1;
  const initialA = cap * 0.31;
  const initialB = (cap * soc) / 100;
  const E = (e) => e * energyFactor;
  const energyTrace = (start, legs) =>
    legs.reduce((trace, e) => [...trace, trace[trace.length - 1] - E(e)], [start]);
  const safe = (trace) => trace.every((e) => e + 1e-8 >= reserve && e <= cap + 1e-8);
  const fmtSOC = (x) => Math.round((1000 * x) / cap) / 10;

  const due = [55, 75];
  const now = 10;

  const arriveCharger = now + 12;
  const atCharger = initialA - E(1.2);
  const needed = Math.max(0, E(2.6 + 1.8) + reserve - atCharger);
  const chargingMinutes = Math.ceil((needed * 60) / (10 * 0.9)) + 2;
  const endCharge = arriveCharger + queue + chargingMinutes;
  const finishChargeA = endCharge + 19 + 3;
  const finishChargeB = now + 22;
  const endChargeA = energyTrace(atCharger + needed, [2.6, 1.8]);
  const endChargeB = energyTrace(initialB, [2, 1.3]);

  const meet = Math.max(now + 6, now + 8);
  const handoffEnd = meet + 5;
  const finishRelayA = handoffEnd + 17 + 3;
  const finishRelayB = finishRelayA + 12 + 3;
  const relayA = energyTrace(initialA, [0.9, 1.4]);
  const relayB = energyTrace(initialB, [1, 2.8, 1.5, 1.3]);

  function buildPlan(id, eta, ends, driverMinutes, energy, checks, handling = 0) {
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
      ends: ends.map(fmtSOC),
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
    needed: Math.round(needed * 1000) / 1000,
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

export function custodyTransition(
  state,
  action,
  plan,
  driver,
  code,
  { stationaryConfirmed = true, approvedRevision = null, expectedRevision = null } = {}
) {
  if (plan !== "relay") {
    return { state, status: 409, error: "No approved relay plan active." };
  }
  if (
    approvedRevision != null &&
    expectedRevision != null &&
    Number(approvedRevision) !== Number(expectedRevision)
  ) {
    return { state, status: 409, error: "Stale plan revision — refresh state before scanning." };
  }
  if (stationaryConfirmed !== true) {
    return { state, status: 422, error: "Confirm vehicle is stationary before custody confirmation." };
  }
  if (String(code || "").trim() !== CONTINUITY_PARCEL_CODE) {
    return { state, status: 422, error: `Unknown or mismatched parcel ID (expected ${CONTINUITY_PARCEL_CODE}).` };
  }
  if (action === "release" && driver === "EV-07" && state === "approved") {
    return { state: "released", status: 200, error: null };
  }
  if (action === "accept" && driver === "EV-12" && state === "released") {
    return { state: "transferred", status: 200, error: null };
  }
  return {
    state,
    status: 409,
    error: "Wrong driver, duplicate scan, or out-of-order custody step.",
  };
}

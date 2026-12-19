import test from "node:test";
import assert from "node:assert/strict";
import { custodyTransition, evaluateContinuity } from "./engine.ts";
import { continuityReducer, INITIAL_CONTINUITY_STATE } from "./reducer.ts";

test("default Continuity scenario selects relay ₹258.89 vs charge ₹568.39 (savings ₹309.50)", () => {
  const res = evaluateContinuity({ queue: 25, soc: 70, weight: 80, energyFactor: 1 });
  assert.equal(res.valid, true);
  assert.equal(res.recommendation, "relay");

  const charge = res.plans.find((p) => p.id === "charge")!;
  const relay = res.plans.find((p) => p.id === "relay")!;

  assert.deepEqual(charge.eta, [79, 32]); // 15:19 and 14:32
  assert.equal(charge.missed, 1); // 1/2 on time
  assert.equal(charge.driverMinutes, 113);
  assert.equal(charge.energy, 8.9);
  assert.equal(charge.cost, 568.39);

  assert.deepEqual(relay.eta, [43, 58]); // 14:43 and 14:58
  assert.equal(relay.missed, 0); // 2/2 on time
  assert.equal(relay.driverMinutes, 80);
  assert.equal(relay.energy, 8.9);
  assert.equal(relay.cost, 258.89);

  assert.equal(Math.round((charge.cost - relay.cost) * 100) / 100, 309.5);
});

test("queue=0 switches recommendation to charge (lower cost and on time at 14:54)", () => {
  const res = evaluateContinuity({ queue: 0, soc: 70, weight: 80, energyFactor: 1 });
  assert.equal(res.recommendation, "charge");
  const charge = res.plans.find((p) => p.id === "charge")!;
  assert.equal(charge.eta[0], 54); // 14:54
  assert.equal(charge.missed, 0);
});

test("low rescue SOC (20%) or overloaded cargo (350 kg) blocks recommendation", () => {
  const lowSoc = evaluateContinuity({ queue: 25, soc: 20, weight: 80, energyFactor: 1 });
  assert.equal(lowSoc.recommendation, null);

  const overweight = evaluateContinuity({ queue: 25, soc: 70, weight: 350, energyFactor: 1 });
  assert.equal(overweight.recommendation, null);
});

test("custody transitions reject wrong code, wrong driver, duplicate scan, out-of-order and stale revision", () => {
  // Wrong code
  assert.ok(custodyTransition("approved", "release", "relay", "EV-07", "BAD-CODE").error);
  // Accept before release
  assert.ok(custodyTransition("approved", "accept", "relay", "EV-12", "EVORA:ORDER-1024").error);
  // Wrong driver for release
  assert.ok(custodyTransition("approved", "release", "relay", "EV-12", "EVORA:ORDER-1024").error);
  // Stale revision
  assert.ok(
    custodyTransition("approved", "release", "relay", "EV-07", "EVORA:ORDER-1024", {
      stationaryConfirmed: true,
      approvedRevision: 1,
      expectedRevision: 2,
    }).error
  );

  // Valid flow: approve -> release -> transfer
  let st = continuityReducer(INITIAL_CONTINUITY_STATE, {
    type: "APPROVE_PLAN",
    plan: "relay",
    revision: 1,
    timestampIst: "14:12",
  });
  assert.equal(st.custodyState, "approved");

  st = continuityReducer(st, {
    type: "RECORD_CUSTODY_SCAN",
    action: "release",
    driverId: "EV-07",
    code: "EVORA:ORDER-1024",
    sourceMethod: "camera scan",
    stationaryConfirmed: true,
    expectedRevision: 1,
    timestampIst: "14:18",
  });
  assert.equal(st.custodyState, "released");

  // Duplicate release fails
  const dup = continuityReducer(st, {
    type: "RECORD_CUSTODY_SCAN",
    action: "release",
    driverId: "EV-07",
    code: "EVORA:ORDER-1024",
    sourceMethod: "camera scan",
    stationaryConfirmed: true,
    expectedRevision: 1,
    timestampIst: "14:19",
  });
  assert.ok(dup.lastError);
  assert.equal(dup.custodyState, "released");

  // Valid EV-12 accept
  st = continuityReducer(st, {
    type: "RECORD_CUSTODY_SCAN",
    action: "accept",
    driverId: "EV-12",
    code: "EVORA:ORDER-1024",
    sourceMethod: "photo upload",
    stationaryConfirmed: true,
    expectedRevision: 1,
    timestampIst: "14:21",
  });
  assert.equal(st.custodyState, "transferred");
  assert.equal(st.custodyEvents.length, 2);
});

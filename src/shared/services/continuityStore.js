import fs from "node:fs";
import path from "node:path";
import { BASE_DIR } from "../config.js";
import {
  custodyTransition,
  DEFAULT_ASSUMPTIONS,
  DEFAULT_SCENARIO,
  evaluateContinuity,
} from "../../administrator/services/continuityService.js";
import { getActiveIncidents, resolveStationIncidents } from "./incidentStore.js";

const STORE_PATH = path.join(BASE_DIR, "src", "shared", "data", "continuity-state.json");

function nowIstHhMm() {
  return new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function makeInitialState() {
  return {
    revision: 0,
    scenario: { ...DEFAULT_SCENARIO },
    assumptions: { ...DEFAULT_ASSUMPTIONS },
    approved_plan: null,
    approved_at_ist: null,
    custody_state: "draft",
    custody_events: [],
    manifest_assignments: {
      "EV-07": { orders: ["#1024"], status: "Holding Urgent #1024 (MIHAN)" },
      "EV-12": { orders: ["#1025-B"], status: "Available / Own #1025-B" },
    },
    last_updated_utc: new Date().toISOString(),
  };
}

let state = makeInitialState();
let loaded = false;

function persistEnabled() {
  return !process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== "test";
}

function load() {
  if (loaded) return;
  loaded = true;
  if (!persistEnabled()) return;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8"));
      if (raw && typeof raw.revision === "number") {
        state = { ...makeInitialState(), ...raw };
      }
    }
  } catch {
    state = makeInitialState();
  }
}

function save() {
  if (!persistEnabled()) return;
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf-8");
    fs.renameSync(tmp, STORE_PATH);
  } catch {
    // Non-fatal in constrained dev environments
  }
}

export function getContinuityState() {
  load();
  const evaluation = evaluateContinuity(state.scenario, state.assumptions);
  return {
    ...state,
    evaluation,
    active_incidents: getActiveIncidents(),
    sync_scope_note:
      "Express backend persisted scenario state (same-LAN multi-device preview; no production auth/RBAC).",
  };
}

export function approveContinuityState({ plan, scenario } = {}) {
  load();
  if (state.approved_plan) {
    const err = new Error("A recovery plan is already approved. Reset scenario first.");
    err.status = 409;
    throw err;
  }

  const nextScenario = scenario ? { ...state.scenario, ...scenario } : state.scenario;
  const evalRes = evaluateContinuity(nextScenario, state.assumptions);
  if (!evalRes.valid) {
    const err = new Error("Scenario parameters out of valid range.");
    err.status = 422;
    throw err;
  }

  const requestedPlan = plan || evalRes.recommendation;
  const target = evalRes.plans.find((p) => p.id === requestedPlan);
  if (!target || !target.feasible || target.missed > 0) {
    const err = new Error(
      "Cannot approve an infeasible or late recovery candidate under current constraints."
    );
    err.status = 422;
    throw err;
  }

  state = {
    ...state,
    revision: state.revision + 1,
    scenario: nextScenario,
    approved_plan: requestedPlan,
    approved_at_ist: nowIstHhMm(),
    custody_state: "approved",
    manifest_assignments:
      requestedPlan === "relay"
        ? {
            "EV-07": { orders: ["#1024"], status: "Relay approved — awaiting sender QR release" },
            "EV-12": { orders: ["#1025-B"], status: "Proceeding to Authorized Hub" },
          }
        : {
            "EV-07": { orders: ["#1024"], status: "Diverted to CS-09 backup charger" },
            "EV-12": { orders: ["#1025-B"], status: "Continuing own #1025-B route" },
          },
    last_updated_utc: new Date().toISOString(),
  };
  save();
  return getContinuityState();
}

export function scanContinuityCustody({
  action,
  driver_id,
  parcel_code,
  expected_revision,
  stationary_confirmed = false,
  source_method = "manual_id",
} = {}) {
  load();
  const res = custodyTransition(
    state.custody_state,
    action,
    state.approved_plan,
    driver_id,
    parcel_code,
    {
      stationaryConfirmed: stationary_confirmed,
      approvedRevision: state.revision,
      expectedRevision: expected_revision,
    }
  );
  if (res.error) {
    const err = new Error(res.error);
    err.status = res.status;
    throw err;
  }

  const tsIst = nowIstHhMm();
  const nextRevision = state.revision + 1;
  const event = {
    event_id: `cust-${nextRevision}-${Date.now().toString().slice(-4)}`,
    action,
    driver_id,
    parcel_code: String(parcel_code).trim(),
    source_method,
    plan_revision: state.revision,
    timestamp_ist: tsIst,
    previous_state: state.custody_state,
    next_state: res.state,
  };

  let nextManifest = state.manifest_assignments;
  if (res.state === "released") {
    nextManifest = {
      "EV-07": { orders: ["#1024"], status: "Released at Hub · Ownership pending EV-12 accept" },
      "EV-12": { orders: ["#1025-B"], status: "Awaiting EV-12 receiver accept scan" },
    };
  } else if (res.state === "transferred") {
    // Atomic ownership transfer ONLY upon EV-12 receiver confirmation
    nextManifest = {
      "EV-07": { orders: [], status: "Return to Nagpur Depot (cargo transferred)" },
      "EV-12": {
        orders: ["#1024", "#1025-B"],
        status: "Delivering #1024 to MIHAN then own #1025-B",
      },
    };
    resolveStationIncidents("CS-12");
  }

  state = {
    ...state,
    revision: nextRevision,
    custody_state: res.state,
    custody_events: [...state.custody_events, event],
    manifest_assignments: nextManifest,
    last_updated_utc: new Date().toISOString(),
  };
  save();
  return getContinuityState();
}

export function resetContinuityState() {
  loaded = true;
  state = makeInitialState();
  save();
  return getContinuityState();
}

export function getProtectedVehicleLocks() {
  load();
  const locks = {};
  const cs = state.custody_state;
  const plan = state.approved_plan;
  const manifest = state.manifest_assignments || {};

  if (cs === "approved" || cs === "released") {
    locks["EV-07"] = {
      vehicle_id: "EV-07",
      reason: "pending_custody",
      order_id: "#1024",
      detail:
        "Cannot reassign EV-07 while an EVora Continuity recovery plan or pending parcel custody transfer is active.",
    };
    if (plan === "relay") {
      locks["EV-12"] = {
        vehicle_id: "EV-12",
        reason: "pending_custody",
        order_id: "#1024",
        detail:
          "Cannot reassign EV-12 while EVora Continuity parcel relay custody acceptance is pending.",
      };
    }
  }

  for (const [vehicleId, entry] of Object.entries(manifest)) {
    const ordersList = Array.isArray(entry?.orders) ? entry.orders : [];
    if (ordersList.includes("#1024") && !locks[vehicleId]) {
      locks[vehicleId] = {
        vehicle_id: vehicleId,
        reason: "active_delivery",
        order_id: "#1024",
        detail: `Cannot reassign ${vehicleId} while Priority Order #1024 is active. Complete delivery or EVora Continuity custody transfer first.`,
      };
    }
  }

  return locks;
}

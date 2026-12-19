import { custodyTransition, evaluateContinuity } from "./engine.ts";
import { DEFAULT_CONTINUITY_SCENARIO, DEFAULT_COST_ASSUMPTIONS } from "./scenario.ts";
import type {
  ContinuityDriverId,
  ContinuityPlanId,
  ContinuityScenarioParams,
  ContinuityState,
  CustodyActionType,
} from "./types.ts";

export const INITIAL_CONTINUITY_STATE: ContinuityState = {
  scenario: { ...DEFAULT_CONTINUITY_SCENARIO },
  assumptions: { ...DEFAULT_COST_ASSUMPTIONS },
  approvedPlan: null,
  approvedRevision: 0,
  approvedAtIst: null,
  custodyState: "draft",
  custodyEvents: [],
  activeDriverId: "EV-07",
  lastMessage: "",
  lastError: null,
};

export type ContinuityAction =
  | { type: "UPDATE_SCENARIO"; key: keyof ContinuityScenarioParams; value: number }
  | { type: "SET_DRIVER"; driverId: ContinuityDriverId }
  | { type: "APPROVE_PLAN"; plan: ContinuityPlanId; revision: number; timestampIst: string }
  | {
      type: "RECORD_CUSTODY_SCAN";
      action: CustodyActionType;
      driverId: ContinuityDriverId;
      code: string;
      sourceMethod: string;
      stationaryConfirmed: boolean;
      expectedRevision: number;
      timestampIst: string;
    }
  | { type: "HYDRATE_CONTINUITY"; state: ContinuityState }
  | { type: "CLEAR_MESSAGE" }
  | { type: "RESET_CONTINUITY" };

export function continuityReducer(
  state: ContinuityState,
  action: ContinuityAction
): ContinuityState {
  switch (action.type) {
    case "UPDATE_SCENARIO": {
      if (state.approvedPlan) {
        return {
          ...state,
          lastError: "Scenario inputs are locked once a recovery plan is approved. Reset demo to modify.",
        };
      }
      return {
        ...state,
        scenario: {
          ...state.scenario,
          [action.key]: action.value,
        },
        lastError: null,
        lastMessage: "",
      };
    }
    case "SET_DRIVER":
      return {
        ...state,
        activeDriverId: action.driverId,
        lastError: null,
        lastMessage: "",
      };
    case "APPROVE_PLAN": {
      if (state.approvedPlan) return state;
      const evalRes = evaluateContinuity(state.scenario, state.assumptions);
      if (!evalRes.recommendation || evalRes.recommendation !== action.plan) {
        // Check individual plan feasibility + zero missed deliveries before approval
        const chosen = evalRes.plans.find((p) => p.id === action.plan);
        if (!chosen || !chosen.feasible || chosen.missed > 0) {
          return {
            ...state,
            lastError: "Cannot approve an infeasible or late candidate plan.",
          };
        }
      }
      return {
        ...state,
        approvedPlan: action.plan,
        approvedRevision: action.revision,
        approvedAtIst: action.timestampIst,
        custodyState: "approved",
        lastError: null,
        lastMessage: `Approved ${
          action.plan === "relay" ? "Transfer at hub" : "Wait & charge"
        } recovery plan (rev ${action.revision}).`,
      };
    }
    case "RECORD_CUSTODY_SCAN": {
      const res = custodyTransition(
        state.custodyState,
        action.action,
        state.approvedPlan,
        action.driverId,
        action.code,
        {
          stationaryConfirmed: action.stationaryConfirmed,
          approvedRevision: state.approvedRevision,
          expectedRevision: action.expectedRevision,
        }
      );
      if (res.error) {
        return {
          ...state,
          lastError: res.error,
          lastMessage: "",
        };
      }
      const ev = {
        eventId: `cust-${Date.now()}-${state.custodyEvents.length + 1}`,
        action: action.action,
        driverId: action.driverId,
        parcelCode: action.code.trim(),
        sourceMethod: action.sourceMethod,
        planRevision: state.approvedRevision,
        timestampIst: action.timestampIst,
        previousState: state.custodyState,
        nextState: res.state,
      };
      return {
        ...state,
        custodyState: res.state,
        custodyEvents: [...state.custodyEvents, ev],
        lastError: null,
        lastMessage:
          res.state === "released"
            ? `Release recorded by ${action.driverId} via ${action.sourceMethod}. Awaiting EV-12 receiver scan.`
            : `Custody transfer confirmed by ${action.driverId} via ${action.sourceMethod}. Ownership updated to EV-12.`,
      };
    }
    case "HYDRATE_CONTINUITY":
      return action.state;
    case "CLEAR_MESSAGE":
      return { ...state, lastMessage: "", lastError: null };
    case "RESET_CONTINUITY":
      return { ...INITIAL_CONTINUITY_STATE, scenario: { ...DEFAULT_CONTINUITY_SCENARIO } };
    default:
      return state;
  }
}

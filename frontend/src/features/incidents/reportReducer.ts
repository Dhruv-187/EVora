import type { ChargerIncidentReport, IncidentState } from "./types";

export const INITIAL_INCIDENT_STATE: IncidentState = {
  reports: [],
  activeIncidentId: null,
};

export type IncidentAction =
  | { type: "RECORD_REPORT"; report: ChargerIncidentReport }
  | { type: "RESOLVE_STATION"; stationId: string }
  | { type: "RESOLVE_INCIDENT"; eventId: string }
  | { type: "HYDRATE_INCIDENTS"; state: IncidentState }
  | { type: "RESET_INCIDENTS" };

/** Deduplicates active reports for the same station+driver+type within active scenario and manages expiry/resolution. */
export function incidentReducer(state: IncidentState, action: IncidentAction): IncidentState {
  switch (action.type) {
    case "RECORD_REPORT": {
      const next = action.report;
      const nowMs = Date.parse(next.observedAt);
      const filtered = state.reports.filter((r) => {
        if (r.status !== "active") return true;
        // Dedupe same driver+station active report unless newer status supersedes it
        if (r.stationId === next.stationId && r.driverId === next.driverId) return false;
        const expMs = Date.parse(r.expiresAt);
        if (Number.isFinite(expMs) && Number.isFinite(nowMs) && expMs < nowMs) return false;
        return true;
      });
      const reports = [next, ...filtered];
      const activeIncidentId =
        next.eventType === "failed" || next.eventType === "queue_delay"
          ? next.eventId
          : state.activeIncidentId;
      return { reports, activeIncidentId };
    }
    case "RESOLVE_STATION": {
      const reports = state.reports.map((r) =>
        r.stationId === action.stationId && r.status === "active"
          ? { ...r, status: "resolved" as const }
          : r
      );
      const activeStillOpen = reports.find(
        (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
      );
      return {
        reports,
        activeIncidentId: activeStillOpen?.eventId ?? null,
      };
    }
    case "RESOLVE_INCIDENT": {
      const reports = state.reports.map((r) =>
        r.eventId === action.eventId ? { ...r, status: "resolved" as const } : r
      );
      const activeStillOpen = reports.find(
        (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
      );
      return {
        reports,
        activeIncidentId: activeStillOpen?.eventId ?? null,
      };
    }
    case "HYDRATE_INCIDENTS":
      return action.state;
    case "RESET_INCIDENTS":
      return INITIAL_INCIDENT_STATE;
    default:
      return state;
  }
}

export function isReportExpired(report: ChargerIncidentReport, referenceIso?: string): boolean {
  const ref = referenceIso ? Date.parse(referenceIso) : Date.now();
  const exp = Date.parse(report.expiresAt);
  return Number.isFinite(exp) && Number.isFinite(ref) && exp < ref;
}

export function getActiveFailedStationIds(reports: ChargerIncidentReport[]): string[] {
  const set = new Set<string>();
  for (const r of reports) {
    if (r.status === "active" && r.eventType === "failed") {
      set.add(r.stationId);
    }
  }
  return Array.from(set);
}

export type IncidentEventType = "working" | "failed" | "queue_delay";
export type IncidentSourceMethod = "qr_camera" | "qr_upload" | "manual_id" | "button";

export interface ChargerIncidentReport {
  eventId: string;
  stationId: string;
  stationName: string;
  driverId: string;
  driverName: string;
  observedAt: string;
  observedAtIst: string;
  expiresAt: string;
  expiresAtIst: string;
  eventType: IncidentEventType;
  queueDelayMin?: number;
  sourceMethod: IncidentSourceMethod;
  scenarioId: string;
  note?: string;
  revision: number;
  status: "active" | "resolved";
}

export interface IncidentState {
  reports: ChargerIncidentReport[];
  activeIncidentId: string | null;
}

import test from "node:test";
import assert from "node:assert/strict";
import { INITIAL_INCIDENT_STATE, incidentReducer, getActiveFailedStationIds } from "./reportReducer.ts";
import { parseEvoraQr } from "../../components/qr/qrCodec.ts";

test("incidentReducer dedupes duplicate reports from same driver and station and tracks resolution", () => {
  let state = incidentReducer(INITIAL_INCIDENT_STATE, {
    type: "RECORD_REPORT",
    report: {
      eventId: "inc-1",
      stationId: "CS-12",
      stationName: "CS-12 · Manish Nagar",
      driverId: "EV-07",
      driverName: "Sanket Patil",
      observedAt: "2026-12-20T08:40:00Z",
      observedAtIst: "14:10",
      expiresAt: "2026-12-20T09:10:00Z",
      expiresAtIst: "14:40",
      eventType: "failed",
      sourceMethod: "qr_upload",
      scenarioId: "nagpur-cs12-continuity",
      revision: 1,
      status: "active",
    },
  });
  assert.equal(state.reports.length, 1);
  assert.deepEqual(getActiveFailedStationIds(state.reports), ["CS-12"]);

  // Duplicate active report from same driver/station replaces prior instead of double counting
  state = incidentReducer(state, {
    type: "RECORD_REPORT",
    report: {
      ...state.reports[0],
      eventId: "inc-2",
      revision: 2,
    },
  });
  assert.equal(state.reports.length, 1);
  assert.equal(state.reports[0].eventId, "inc-2");

  state = incidentReducer(state, { type: "RESOLVE_STATION", stationId: "CS-12" });
  assert.deepEqual(getActiveFailedStationIds(state.reports), []);
  assert.equal(state.activeIncidentId, null);
});

test("parseEvoraQr strictly accepts EVORA codes and rejects URLs", () => {
  const c = parseEvoraQr("EVORA:CHARGER:CS-12");
  assert.equal(c.kind, "charger");
  if (c.kind === "charger") assert.equal(c.stationId, "CS-12");

  const p = parseEvoraQr("evora:order-1024");
  assert.equal(p.kind, "parcel");
  if (p.kind === "parcel") assert.equal(p.orderId, "ORDER-1024");

  const bad = parseEvoraQr("https://evil.example/payload");
  assert.equal(bad.kind, "invalid");
});

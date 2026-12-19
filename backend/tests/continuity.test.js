import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.js";

let server;
let baseUrl;

test.before(async () => {
  process.env.NODE_ENV = "test";
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test("Charger incident API records, dedupes, preserves static status, and Nagpur offline geocoding works", async () => {
  await fetch(`${baseUrl}/chargers/incidents/reset`, { method: "POST" });

  // Empty queue_delay invalid -> 422
  const badRes = await fetch(`${baseUrl}/chargers/incidents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      station_id: "CS-12",
      driver_id: "EV-07",
      event_type: "queue_delay",
      queue_delay_min: -5,
      source_method: "qr_upload",
    }),
  });
  assert.equal(badRes.status, 422);

  // Valid CS-12 outage report -> 201
  const inc1 = await fetch(`${baseUrl}/chargers/incidents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      station_id: "CS-12",
      station_name: "CS-12 · Manish Nagar",
      driver_id: "EV-07",
      event_type: "failed",
      source_method: "qr_upload",
      note: "Gate locked",
    }),
  });
  assert.equal(inc1.status, 201);
  const body1 = await inc1.json();
  assert.equal(body1.deduplicated_previous, false);

  // Repeat same (CS-12, EV-07) -> dedupes cleanly
  const inc2 = await fetch(`${baseUrl}/chargers/incidents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      station_id: "CS-12",
      driver_id: "EV-07",
      event_type: "failed",
      source_method: "qr_camera",
    }),
  });
  assert.equal(inc2.status, 201);
  const body2 = await inc2.json();
  assert.equal(body2.deduplicated_previous, true);

  const list = await (await fetch(`${baseUrl}/chargers/incidents`)).json();
  assert.equal(list.total_active, 1);
  assert.deepEqual(list.active_failed_station_ids, ["CS-12"]);

  // Verify GET /chargers Nagpur returns stations and working report never upgrades to ocpi_live
  await fetch(`${baseUrl}/chargers/incidents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      station_id: "ocm-90001",
      driver_id: "EV-01",
      event_type: "working",
      source_method: "qr_upload",
    }),
  });
  const chResp = await (
    await fetch(`${baseUrl}/chargers?lat=21.112&lon=79.055&radius_km=30`)
  ).json();
  assert.ok(chResp.chargers.length >= 1);
  for (const ch of chResp.chargers) {
    assert.notEqual(ch.availability_source, "ocpi_live");
  }

  // Nagpur offline gazetteer + handoff-preview works cleanly
  const handoffResp = await fetch(`${baseUrl}/routes/handoff-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sender_origin: { address: "Manish Nagar, Nagpur" },
      receiver_origin: { address: "Sitabuldi, Nagpur" },
      transfer_hub: { address: "Wardha Road, Nagpur" },
      urgent_destination: { address: "MIHAN, Nagpur" },
      receiver_secondary_destination: { address: "Hingna, Nagpur" },
      depot: { address: "Apex Central Depot, Nagpur" },
    }),
  });
  assert.equal(handoffResp.status, 200);
  const handoff = await handoffResp.json();
  assert.equal(handoff.sender_legs.length, 2);
  assert.equal(handoff.receiver_legs.length, 4);
});

test("Backend Continuity engine + stateful approval + two-driver atomic custody lifecycle", async () => {
  await fetch(`${baseUrl}/continuity/reset`, { method: "POST" });

  // Verify Continuity math defaults
  const evDefault = await (
    await fetch(`${baseUrl}/continuity/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queue: 25, soc: 70, weight: 80, energyFactor: 1 }),
    })
  ).json();
  assert.equal(evDefault.recommendation, "relay");
  assert.equal(evDefault.plans[0].cost, 568.39);
  assert.equal(evDefault.plans[1].cost, 258.89);

  // Queue=0 switches to charge
  const evZeroQ = await (
    await fetch(`${baseUrl}/continuity/evaluate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queue: 0, soc: 70, weight: 80, energyFactor: 1 }),
    })
  ).json();
  assert.equal(evZeroQ.recommendation, "charge");
  assert.equal(evZeroQ.plans[0].eta[0], 54);

  // Overweight blocks approval -> 422
  const badApprove = await fetch(`${baseUrl}/continuity/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan: "relay", scenario: { queue: 25, soc: 70, weight: 350, energyFactor: 1 } }),
  });
  assert.equal(badApprove.status, 422);

  // Scan before approve -> 409
  const preScan = await fetch(`${baseUrl}/continuity/custody/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "release",
      driver_id: "EV-07",
      parcel_code: "EVORA:ORDER-1024",
      expected_revision: 0,
      stationary_confirmed: true,
    }),
  });
  assert.equal(preScan.status, 409);

  // Approve Relay -> revision 1, owner stays EV-07
  const appRes = await fetch(`${baseUrl}/continuity/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan: "relay", scenario: { queue: 25, soc: 70, weight: 80, energyFactor: 1 } }),
  });
  assert.equal(appRes.status, 200);
  const st1 = await appRes.json();
  assert.equal(st1.revision, 1);
  assert.equal(st1.custody_state, "approved");
  assert.deepEqual(st1.manifest_assignments["EV-07"].orders, ["#1024"]);

  // Accept before release -> 409
  const earlyAccept = await fetch(`${baseUrl}/continuity/custody/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "accept",
      driver_id: "EV-12",
      parcel_code: "EVORA:ORDER-1024",
      expected_revision: 1,
      stationary_confirmed: true,
    }),
  });
  assert.equal(earlyAccept.status, 409);

  // Wrong code -> 422
  const badCode = await fetch(`${baseUrl}/continuity/custody/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "release",
      driver_id: "EV-07",
      parcel_code: "EVORA:ORDER-9999",
      expected_revision: 1,
      stationary_confirmed: true,
    }),
  });
  assert.equal(badCode.status, 422);

  // Valid release EV-07 -> revision 2, ownership STILL EV-07
  const relRes = await fetch(`${baseUrl}/continuity/custody/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "release",
      driver_id: "EV-07",
      parcel_code: "EVORA:ORDER-1024",
      expected_revision: 1,
      stationary_confirmed: true,
      source_method: "qr_upload",
    }),
  });
  assert.equal(relRes.status, 200);
  const st2 = await relRes.json();
  assert.equal(st2.revision, 2);
  assert.equal(st2.custody_state, "released");
  assert.deepEqual(st2.manifest_assignments["EV-07"].orders, ["#1024"]);

  // Stale revision -> 409
  const staleAccept = await fetch(`${baseUrl}/continuity/custody/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "accept",
      driver_id: "EV-12",
      parcel_code: "EVORA:ORDER-1024",
      expected_revision: 1,
      stationary_confirmed: true,
    }),
  });
  assert.equal(staleAccept.status, 409);

  // Valid accept EV-12 -> atomic transfer
  const accRes = await fetch(`${baseUrl}/continuity/custody/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "accept",
      driver_id: "EV-12",
      parcel_code: "EVORA:ORDER-1024",
      expected_revision: 2,
      stationary_confirmed: true,
      source_method: "qr_upload",
    }),
  });
  assert.equal(accRes.status, 200);
  const st3 = await accRes.json();
  assert.equal(st3.custody_state, "transferred");
  assert.deepEqual(st3.manifest_assignments["EV-07"].orders, []);
  assert.deepEqual(st3.manifest_assignments["EV-12"].orders, ["#1024", "#1025-B"]);
});

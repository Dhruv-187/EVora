import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.js";

let server;
let baseUrl;

test.before(async () => {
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

test("GET / and /health return service metadata", async () => {
  const root = await (await fetch(`${baseUrl}/`)).json();
  assert.equal(root.service, "voltroute-api-node");
  assert.ok(root.administrator_endpoints.length >= 5);
  assert.ok(root.driver_endpoints.length >= 6);

  const health = await (await fetch(`${baseUrl}/health`)).json();
  assert.equal(health.status, "ok");
});

test("GET /chargers returns operational stations without claiming live status", async () => {
  const resp = await fetch(`${baseUrl}/chargers?lat=28.62&lon=77.26&radius_km=20&connectors=CCS2`);
  assert.equal(resp.status, 200);
  const body = await resp.json();
  assert.ok(body.meta.total_returned >= 1);
  assert.equal(body.meta.live_feed_active, false);
  for (const ch of body.chargers) {
    assert.equal(ch.operational_status, "operational");
    assert.equal(ch.live_availability_status, "unknown");
  }
});

test("POST /routes/plan-with-charging integrates M1 + M2 end-to-end", async () => {
  const resp = await fetch(`${baseUrl}/routes/plan-with-charging`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      origin: { lon: 77.2167, lat: 28.6315 },
      destination: { lon: 77.3261, lat: 28.5708 },
      max_alternatives: 2,
      corridor_km: 5,
      include_road_detours: true,
      include_schedule: true,
      arrival_time: "2026-12-19T09:00:00Z",
      latest_departure_time: "2026-12-19T12:00:00Z",
      vehicle: {
        vehicle_id: "EV-99",
        battery_capacity_kwh: 60,
        max_dc_power_kw: 60,
        max_ac_power_kw: 11,
        supported_connectors: ["CCS2"],
        current_soc_pct: 30,
        target_soc_pct: 80,
      },
    }),
  });
  assert.equal(resp.status, 200);
  const body = await resp.json();
  assert.equal(body.plans.length, 2);
  assert.ok(body.recommended_route_id);
  assert.ok(body.plans[0].charging.primary_station);
  assert.ok(body.plans[0].charging.primary_station.road_detour);
  assert.equal(body.proposed_schedule.scheduled_sessions.length, 1);
});

test("POST /fleet/optimize, /resilience/simulate, and /fleet/replan work end-to-end", async () => {
  const vehicles = [
    {
      vehicle_id: "EV-SMALL",
      battery_capacity_kwh: 40,
      current_soc_pct: 25,
      min_reserve_soc_pct: 15,
      max_payload_kg: 400,
      consumption_kwh_per_km: 0.25,
      max_dc_power_kw: 50,
      max_ac_power_kw: 11,
      supported_connectors: ["CCS2"],
    },
    {
      vehicle_id: "EV-HEAVY",
      battery_capacity_kwh: 60,
      current_soc_pct: 70,
      min_reserve_soc_pct: 15,
      max_payload_kg: 1000,
      consumption_kwh_per_km: 0.22,
      max_dc_power_kw: 60,
      max_ac_power_kw: 11,
      supported_connectors: ["CCS2"],
    },
  ];

  const optResp = await fetch(`${baseUrl}/fleet/optimize`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vehicles,
      orders: [
        {
          order_id: "ORD-HEAVY",
          origin: { lon: 77.2167, lat: 28.6315 },
          destination: { lon: 77.3261, lat: 28.5708 },
          payload_kg: 800,
          priority: 1,
          deadline_min: 120,
        },
        {
          order_id: "ORD-LIGHT",
          origin: { lon: 77.2167, lat: 28.6315 },
          destination: { lon: 77.2773, lat: 28.6127 },
          payload_kg: 250,
          priority: 2,
          deadline_min: 90,
        },
      ],
      max_alternatives: 2,
      corridor_km: 5,
    }),
  });
  assert.equal(optResp.status, 200);
  const optBody = await optResp.json();
  assert.equal(optBody.fleet_summary.assigned_count, 2);
  const byOrder = Object.fromEntries(optBody.assignments.map((a) => [a.order_id, a]));
  assert.equal(byOrder["ORD-HEAVY"].vehicle_id, "EV-HEAVY");

  const primaryId = byOrder["ORD-HEAVY"].primary_station_id;
  if (primaryId) {
    const simResp = await fetch(`${baseUrl}/resilience/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assignments: optBody.assignments,
        failed_station_ids: [primaryId],
        vehicles,
        corridor_km: 5,
      }),
    });
    assert.equal(simResp.status, 200);
    const simBody = await simResp.json();
    assert.ok(simBody.affected_assignments.length >= 1);

    const replanResp = await fetch(`${baseUrl}/fleet/replan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assignments: optBody.assignments,
        failed_station_ids: [primaryId],
        vehicles,
        corridor_km: 5,
      }),
    });
    assert.equal(replanResp.status, 200);
    const replanBody = await replanResp.json();
    for (const item of replanBody.replanned_assignments) {
      assert.notEqual(item.assignment.primary_station_id, primaryId);
    }
  }
});

test("GET /ml/status and POST /battery/analyze handle offline ML cleanly", async () => {
  const statusResp = await fetch(`${baseUrl}/ml/status`);
  assert.equal(statusResp.status, 200);
  const statusBody = await statusResp.json();
  assert.equal(typeof statusBody.ml_service_reachable, "boolean");

  const batResp = await fetch(`${baseUrl}/battery/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vehicle_id: "EV-01",
      nominal_capacity_kwh: 60,
      usable_capacity_ratio: 0.92,
      current_soc_pct: 50,
      reserve_soc_pct: 15,
      measured_soh_pct: 95,
    }),
  });
  assert.equal(batResp.status, 200);
  const batBody = await batResp.json();
  assert.ok(batBody.effective_usable_capacity_kwh > 0);
});

test("MongoDB persistence endpoints (vehicles, orders, telemetry, incidents, plans)", async () => {
  const dbHealth = await (await fetch(`${baseUrl}/db/health`)).json();
  assert.ok(["mongodb", "in_memory_fallback"].includes(dbHealth.storage_mode));

  const vResp = await fetch(`${baseUrl}/vehicles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vehicle_id: "EV-NAG-01",
      model: "Tata Ace EV",
      soc_pct: 72,
      battery_capacity_kwh: 40,
      max_payload_kg: 600,
    }),
  });
  assert.equal(vResp.status, 201);

  const telResp = await fetch(`${baseUrl}/driver/telemetry`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      vehicle_id: "EV-NAG-01",
      soc_pct: 68,
      location: { lat: 21.1436, lon: 79.0806 },
    }),
  });
  assert.equal(telResp.status, 201);

  const vehiclesList = await (await fetch(`${baseUrl}/vehicles`)).json();
  const updatedVehicle = vehiclesList.vehicles.find((v) => v.vehicle_id === "EV-NAG-01");
  assert.equal(updatedVehicle.soc_pct, 68);

  const incResp = await fetch(`${baseUrl}/driver/incidents`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Charger bay blocked",
      station_id: "ocm-1001",
      charger_status: "unavailable",
      driver_id: "DRV-01",
    }),
  });
  assert.equal(incResp.status, 201);
  const incBody = await incResp.json();

  const patchResp = await fetch(`${baseUrl}/incidents/${incBody.incident.incident_id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "resolved", resolution_note: "Cleared bay" }),
  });
  assert.equal(patchResp.status, 200);
  assert.equal((await patchResp.json()).incident.status, "resolved");

  const plans = await (await fetch(`${baseUrl}/fleet/plans`)).json();
  assert.ok(plans.count >= 1);
});

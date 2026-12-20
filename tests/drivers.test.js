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

test("Driver Management API supports registration, editing, 1-to-1 vehicle assignment, and shift/duty lifecycle", async () => {
  await fetch(`${baseUrl}/drivers/reset`, { method: "POST" });

  // 1. Seeded list & summary
  const initialRes = await (await fetch(`${baseUrl}/drivers`)).json();
  assert.ok(initialRes.drivers.length >= 6);
  assert.equal(initialRes.summary.total_drivers, initialRes.drivers.length);

  // 2. Reject invalid registration -> 422
  const invalidRes = await fetch(`${baseUrl}/drivers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "A", phone: "123", license_number: "X" }),
  });
  assert.equal(invalidRes.status, 422);

  // 3. Register new driver with vehicle reassignment from EV-01 -> atomic 1-to-1 transfer
  const createRes = await fetch(`${baseUrl}/drivers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Meera Sawant",
      phone: "+91 98230 99881",
      license_number: "MH31-2024-009112",
      depot_name: "MIHAN Logistics Park",
      assigned_vehicle_id: "EV-01",
      duty_status: "Working",
    }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.driver.name, "Meera Sawant");
  assert.equal(created.driver.assigned_vehicle_id, "EV-01");
  const prevEv01Driver = created.drivers.find((d) => d.driver_id === "DRV-102");
  assert.equal(prevEv01Driver.assigned_vehicle_id, null);

  // 4. Edit profile & switch duty statuses
  const patchRes = await fetch(`${baseUrl}/drivers/${created.driver.driver_id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Meera Sawant-Rao", phone: "+91 98230 99882" }),
  });
  assert.equal(patchRes.status, 200);
  const patched = await patchRes.json();
  assert.equal(patched.driver.name, "Meera Sawant-Rao");

  const statusRes = await fetch(`${baseUrl}/drivers/${created.driver.driver_id}/duty-status`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ duty_status: "On Break" }),
  });
  assert.equal(statusRes.status, 200);
  assert.equal((await statusRes.json()).driver.duty_status, "On Break");

  // 5. End Shift -> Duty Off, Start Shift -> Working
  const endRes = await (
    await fetch(`${baseUrl}/drivers/${created.driver.driver_id}/shift/end`, { method: "POST" })
  ).json();
  assert.equal(endRes.driver.duty_status, "Duty Off");
  assert.ok(endRes.driver.shift_ended_at_ist);

  const startRes = await (
    await fetch(`${baseUrl}/drivers/${created.driver.driver_id}/shift/start`, { method: "POST" })
  ).json();
  assert.equal(startRes.driver.duty_status, "Working");
  assert.ok(startRes.driver.shift_started_at_ist);
  assert.equal(startRes.driver.shift_ended_at_ist, null);
});

test("Active delivery and pending EVora Continuity custody transfers block unsafe vehicle reassignment", async () => {
  await fetch(`${baseUrl}/drivers/reset`, { method: "POST" });
  await fetch(`${baseUrl}/continuity/reset`, { method: "POST" });

  // 1. EV-07 holds active Priority Order #1024 -> reassigning EV-07 must fail with 409
  const activeLockRes = await fetch(`${baseUrl}/drivers/DRV-106/assign-vehicle`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assigned_vehicle_id: "EV-07" }),
  });
  assert.equal(activeLockRes.status, 409);
  const activeLockBody = await activeLockRes.json();
  assert.match(activeLockBody.detail, /EV-07|Order #1024/i);

  // 2. Approve relay plan -> both EV-07 and EV-12 must be protected against reassignment
  const approveRes = await fetch(`${baseUrl}/continuity/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ plan: "relay" }),
  });
  assert.equal(approveRes.status, 200);
  const approvedState = await approveRes.json();

  const ev12LockRes = await fetch(`${baseUrl}/drivers/DRV-104/assign-vehicle`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assigned_vehicle_id: null }),
  });
  assert.equal(ev12LockRes.status, 409);

  // 3. Complete two-party custody transfer -> EV-07 becomes assignable while EV-12 holds #1024
  const relRes = await fetch(`${baseUrl}/continuity/custody/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "release",
      driver_id: "EV-07",
      parcel_code: "EVORA:ORDER-1024",
      expected_revision: approvedState.revision,
      stationary_confirmed: true,
    }),
  });
  assert.equal(relRes.status, 200);
  const relState = await relRes.json();

  const accRes = await fetch(`${baseUrl}/continuity/custody/scan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "accept",
      driver_id: "EV-12",
      parcel_code: "EVORA:ORDER-1024",
      expected_revision: relState.revision,
      stationary_confirmed: true,
    }),
  });
  assert.equal(accRes.status, 200);

  // Now EV-12 still holds #1024 (locked), whereas EV-07 was released and can be reassigned
  const ev12StillLocked = await fetch(`${baseUrl}/drivers/DRV-106/assign-vehicle`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assigned_vehicle_id: "EV-12" }),
  });
  assert.equal(ev12StillLocked.status, 409);

  const ev07Released = await fetch(`${baseUrl}/drivers/DRV-101/assign-vehicle`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ assigned_vehicle_id: null }),
  });
  assert.equal(ev07Released.status, 200);

  await fetch(`${baseUrl}/drivers/reset`, { method: "POST" });
  await fetch(`${baseUrl}/continuity/reset`, { method: "POST" });
});

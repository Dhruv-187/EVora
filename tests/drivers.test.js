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

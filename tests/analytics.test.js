import assert from "node:assert/strict";
import test from "node:test";
import { computeRegressionMetrics } from "../src/analytics/metrics.js";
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

test("computeRegressionMetrics computes MAE, MAPE, and R2 accurately", () => {
  const perfect = computeRegressionMetrics([10, 20, 30], [10, 20, 30]);
  assert.deepEqual(perfect, { mae_kwh: 0, mape_percent: 0, r2: 1 });

  const sample = computeRegressionMetrics([10, 20, 30], [11, 18, 33]);
  // |1| + |2| + |3| = 6 / 3 = 2.0 kWh MAE
  // (1/10 + 2/20 + 3/30) / 3 * 100 = 10% MAPE
  // SS_res = 1 + 4 + 9 = 14, SS_tot = 100 + 0 + 100 = 200 -> R2 = 1 - 14/200 = 0.93
  assert.equal(sample.mae_kwh, 2);
  assert.equal(sample.mape_percent, 10);
  assert.equal(sample.r2, 0.93);

  const empty = computeRegressionMetrics([], []);
  assert.deepEqual(empty, { mae_kwh: 0, mape_percent: 0, r2: 0 });
});

test("GET /analytics/prediction-accuracy filters held-out test split and computes EVora vs baseline metrics", async () => {
  const resp = await fetch(`${baseUrl}/analytics/prediction-accuracy`);
  assert.equal(resp.status, 200);
  const body = await resp.json();

  assert.equal(body.data_source, "simulated");
  assert.equal(body.split, "test");
  assert.equal(body.total_trips, 150);
  assert.ok(body.trips.every((t) => t.split === "test"));
  assert.ok(body.metrics.evora.mae_kwh < body.metrics.fixed_range.mae_kwh);
  assert.ok(body.metrics.evora.mape_percent < body.metrics.fixed_range.mape_percent);
  assert.ok(body.metrics.evora.r2 > 0.7);
  assert.ok(body.metrics.improvement_percent > 0);
});

test("GET /analytics/fleet-summary returns per-vehicle KPIs, SoC timeline, and tariff share", async () => {
  const resp = await fetch(`${baseUrl}/analytics/fleet-summary?vehicle_id=EV-07`);
  assert.equal(resp.status, 200);
  const body = await resp.json();

  assert.equal(body.data_source, "simulated");
  assert.equal(body.vehicles.length, 1);
  const v = body.vehicles[0];
  assert.equal(v.vehicle_id, "EV-07");
  assert.ok(v.total_kwh > 0);
  assert.ok(v.kwh_per_km > 0);
  assert.ok(v.avg_soc > 0);
  assert.equal(typeof v.fast_charge_count, "number");
  assert.ok(v.offpeak_share_percent >= 0 && v.offpeak_share_percent <= 100);
  assert.ok(body.soc_timeline.every((p) => p.vehicle_id === "EV-07"));
});

test("GET /analytics/charging-timeline and /analytics/cost-comparison return valid shapes and data_source", async () => {
  const tlResp = await fetch(`${baseUrl}/analytics/charging-timeline`);
  assert.equal(tlResp.status, 200);
  const tl = await tlResp.json();
  assert.equal(tl.data_source, "simulated");
  assert.ok(Array.isArray(tl.slots));
  assert.ok(tl.slots.length >= 1);
  assert.ok(tl.slots[0].charger_id);
  assert.ok(tl.slots[0].vehicle_id);
  assert.ok(tl.slots[0].start);
  assert.ok(tl.slots[0].end);

  const costResp = await fetch(`${baseUrl}/analytics/cost-comparison`);
  assert.equal(costResp.status, 200);
  const cost = await costResp.json();
  assert.equal(cost.data_source, "simulated");
  assert.ok(cost.naive.energy_cost > cost.optimized.energy_cost);
  assert.ok(cost.naive.avg_charger_wait_min > cost.optimized.avg_charger_wait_min);
});

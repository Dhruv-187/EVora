import cors from "cors";
import express from "express";
import { administratorRouter } from "./administrator/router.js";
import { analyticsRouter } from "./analytics/router.js";
import { driverRouter } from "./driver/router.js";
import { settings } from "./shared/config.js";

export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: "5mb" }));

  app.get("/", (_req, res) => {
    res.json({
      service: "voltroute-api-node",
      version: settings.appVersion,
      health: "/health",
      administrator_endpoints: [
        "POST /fleet/optimize",
        "POST /routes/reliability",
        "POST /resilience/simulate",
        "POST /fleet/replan",
        "POST /charging/schedule",
        "GET /continuity/state",
        "POST /continuity/evaluate",
        "POST /continuity/approve",
        "POST /continuity/custody/scan",
        "POST /continuity/reset",
        "GET /drivers",
        "POST /drivers",
        "PATCH /drivers/:driverId",
        "PUT /drivers/:driverId/assign-vehicle",
        "POST /drivers/reset",
        "GET  /ml/status",
        "POST /battery/aging/predict",
        "POST /battery/analyze",
        "POST /fleet/tco/evaluate",
        "POST /vehicle-adaptation/update",
      ],
      driver_endpoints: [
        "POST /routes/plan-with-charging",
        "POST /routes/alternatives",
        "POST /routes/matrix",
        "POST /routes/detour",
        "POST /routes/handoff-preview",
        "GET /chargers",
        "POST /chargers/along-route",
        "GET /chargers/incidents",
        "POST /chargers/incidents",
        "POST /chargers/incidents/:eventId/resolve",
        "POST /chargers/incidents/reset",
      ],
      analytics_endpoints: [
        "GET /analytics/prediction-accuracy",
        "GET /analytics/fleet-summary",
        "GET /analytics/charging-timeline",
        "GET /analytics/cost-comparison",
      ],
    });
  });

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "voltroute-api-node",
      version: settings.appVersion,
    });
  });

  app.use(administratorRouter);
  app.use(driverRouter);
  app.use(analyticsRouter);

  app.use((_req, res) => {
    res.status(404).json({ detail: "Not found" });
  });

  return app;
}

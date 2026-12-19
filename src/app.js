import cors from "cors";
import express from "express";
import { administratorRouter } from "./administrator/router.js";
import { driverRouter } from "./driver/router.js";
import { settings } from "./shared/config.js";
import { getDbStatus } from "./shared/db/mongo.js";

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
        "GET /chargers",
        "POST /chargers/along-route",
      ],
    });
  });

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "voltroute-api-node",
      version: settings.appVersion,
      database: getDbStatus(),
    });
  });

  app.get("/db/health", (_req, res) => {
    res.json(getDbStatus());
  });

  app.use(administratorRouter);
  app.use(driverRouter);

  app.use((_req, res) => {
    res.status(404).json({ detail: "Not found" });
  });

  return app;
}

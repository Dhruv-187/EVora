import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const BASE_DIR = path.resolve(__dirname, "..", "..");

dotenv.config({ path: path.join(BASE_DIR, ".env") });

function toBool(val, fallback = true) {
  if (val === undefined || val === "") return fallback;
  return ["true", "1", "yes"].includes(String(val).trim().toLowerCase());
}

function toNum(val, fallback) {
  if (val === undefined || val === "") return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeOrsBaseUrl(rawUrl) {
  const cleaned = (rawUrl || "https://api.heigit.org/openrouteservice").trim().replace(/\/+$/, "");
  if (cleaned === "https://api.openrouteservice.org") {
    return "https://api.heigit.org/openrouteservice";
  }
  return cleaned;
}

export const settings = {
  appName: "VoltRoute API",
  appVersion: "1.0.0",
  port: toNum(process.env.PORT, 8002),

  ocmApiKey: (process.env.OCM_API_KEY || "").trim(),
  ocmBaseUrl: (process.env.OCM_BASE_URL || "https://api.openchargemap.io/v3/poi/").trim(),
  ocmTimeoutMs: toNum(process.env.OCM_TIMEOUT_SEC, 15) * 1000,
  ocmMaxResults: toNum(process.env.OCM_MAX_RESULTS, 100),

  cacheTtlMs: toNum(process.env.CACHE_TTL_SEC, 900) * 1000,
  allowFallbackSnapshot: toBool(process.env.ALLOW_FALLBACK_SNAPSHOT, true),
  fallbackSnapshotPath: path.join(BASE_DIR, "src", "shared", "data", "fallback_snapshot.json"),

  ocpiLocationsUrl: (process.env.OCPI_LOCATIONS_URL || "").trim(),
  ocpiAuthToken: (process.env.OCPI_AUTH_TOKEN || "").trim(),
  ocpiTimeoutMs: toNum(process.env.OCPI_TIMEOUT_SEC, 10) * 1000,

  orsApiKey: (process.env.ORS_API_KEY || "").trim(),
  orsBaseUrl: normalizeOrsBaseUrl(process.env.ORS_BASE_URL),
  orsTimeoutMs: toNum(process.env.ORS_TIMEOUT_SEC, 15) * 1000,
  allowRouteFallback: toBool(process.env.ALLOW_ROUTE_FALLBACK, true),

  nominatimBaseUrl: (process.env.NOMINATIM_BASE_URL || "https://nominatim.openstreetmap.org").trim(),
  nominatimUserAgent: (process.env.NOMINATIM_USER_AGENT || "VoltRoute-RouteIntel/1.0").trim(),
  nominatimTimeoutMs: toNum(process.env.NOMINATIM_TIMEOUT_SEC, 10) * 1000,

  // Member 3 — EVora Advanced Hybrid ML Intelligence Service (opti-battery-intelligence)
  mlServiceUrl: (process.env.ML_SERVICE_URL || "http://127.0.0.1:8000").trim().replace(/\/+$/, ""),
  mlEnabled: toBool(process.env.ML_ENABLED, true),
  mlAdvancedMode: toBool(process.env.ML_ADVANCED_MODE, true),
  mlTimeoutMs: toNum(process.env.ML_TIMEOUT_SEC, 5) * 1000,

  // MongoDB persistence
  mongodbUri: (process.env.MONGODB_URI || "mongodb://127.0.0.1:27017").trim(),
  mongodbDbName: (process.env.MONGODB_DB_NAME || "voltroute").trim(),
  mongodbConnectTimeoutMs: toNum(process.env.MONGODB_TIMEOUT_SEC, 3) * 1000,
};

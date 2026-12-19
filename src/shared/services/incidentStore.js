import fs from "node:fs";
import path from "node:path";
import { BASE_DIR } from "../config.js";

const STORE_PATH = path.join(BASE_DIR, "src", "shared", "data", "incidents.json");
const VALID_EVENTS = new Set(["working", "failed", "queue_delay"]);
const VALID_SOURCES = new Set(["qr_camera", "qr_upload", "manual_id", "button"]);

let memoryIncidents = [];
let initialized = false;
let seqCounter = 0;

function persistEnabled() {
  return !process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== "test";
}

function loadFromDisk() {
  if (initialized) return;
  initialized = true;
  if (!persistEnabled()) return;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8"));
      if (Array.isArray(parsed)) memoryIncidents = parsed;
    }
  } catch {
    memoryIncidents = [];
  }
}

function saveToDisk() {
  if (!persistEnabled()) return;
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(memoryIncidents, null, 2), "utf-8");
    fs.renameSync(tmp, STORE_PATH);
  } catch {
    // Non-fatal in constrained dev environments
  }
}

function pruneExpired() {
  loadFromDisk();
  const nowMs = Date.now();
  let changed = false;
  memoryIncidents = memoryIncidents.map((r) => {
    if (r.status === "active" && Date.parse(r.expires_at) < nowMs) {
      changed = true;
      return { ...r, status: "expired" };
    }
    return r;
  });
  if (changed) saveToDisk();
}

export function getActiveIncidents({ includeResolved = false } = {}) {
  pruneExpired();
  if (includeResolved) return [...memoryIncidents];
  return memoryIncidents.filter((r) => r.status === "active");
}

export function getActiveFailedStationIds() {
  const active = getActiveIncidents();
  return [...new Set(active.filter((r) => r.event_type === "failed").map((r) => r.station_id))];
}

export function getStationIncidentOverlay(stationId) {
  const active = getActiveIncidents().filter((r) => r.station_id === stationId);
  if (!active.length) return null;
  const latest = active[0];
  const mappedStatus =
    latest.event_type === "failed"
      ? "unavailable"
      : latest.event_type === "queue_delay"
      ? "queue_delay"
      : "working";
  return {
    driver_reported_status: mappedStatus,
    driver_reported_at: latest.observed_at,
    driver_reported_queue_min: latest.queue_delay_min ?? null,
    driver_reported_source_method: latest.source_method,
    driver_report_expires_at: latest.expires_at,
    driver_reported_note: latest.note ?? null,
  };
}

export function applyIncidentOverlays(chargers) {
  if (!Array.isArray(chargers)) return [];
  return chargers.map((ch) => {
    const overlay = getStationIncidentOverlay(ch.id);
    if (!overlay) return ch;
    return {
      ...ch,
      ...overlay,
      // Keep raw static availability_source intact; never elevate static listings to ocpi_live
      is_offline_simulated: overlay.driver_reported_status === "unavailable" || Boolean(ch.is_offline_simulated),
    };
  });
}

export function recordIncident(payload = {}) {
  pruneExpired();
  const stationId = String(payload.station_id || "").trim();
  const driverId = String(payload.driver_id || "").trim();
  const eventType = String(payload.event_type || "").trim();
  const sourceMethod = String(payload.source_method || "manual_id").trim();

  if (!stationId || !driverId) {
    const err = new Error("station_id and driver_id are required.");
    err.status = 422;
    throw err;
  }
  if (!VALID_EVENTS.has(eventType)) {
    const err = new Error("event_type must be one of working, failed, queue_delay.");
    err.status = 422;
    throw err;
  }
  if (!VALID_SOURCES.has(sourceMethod)) {
    const err = new Error("source_method must be one of qr_camera, qr_upload, manual_id, button.");
    err.status = 422;
    throw err;
  }

  let queueDelayMin = null;
  if (eventType === "queue_delay") {
    const q = Number(payload.queue_delay_min);
    if (!Number.isFinite(q) || q < 1 || q > 180) {
      const err = new Error("queue_delay_min must be between 1 and 180 for queue_delay events.");
      err.status = 422;
      throw err;
    }
    queueDelayMin = Math.round(q);
  }

  const ttlMin = Math.min(Math.max(Number(payload.ttl_minutes) || 30, 1), 120);
  const now = new Date();
  const expires = new Date(now.getTime() + ttlMin * 60000);

  let deduped = false;
  memoryIncidents = memoryIncidents.filter((r) => {
    if (r.status === "active" && r.station_id === stationId && r.driver_id === driverId) {
      deduped = true;
      return false;
    }
    return true;
  });

  seqCounter += 1;
  const record = {
    event_id: `inc-${stationId}-${seqCounter}-${Date.now().toString().slice(-4)}`,
    station_id: stationId,
    station_name: String(payload.station_name || stationId),
    driver_id: driverId,
    driver_name: String(payload.driver_name || driverId),
    event_type: eventType,
    queue_delay_min: queueDelayMin,
    source_method: sourceMethod,
    scenario_id: String(payload.scenario_id || "nagpur-cs12-continuity"),
    note: payload.note ? String(payload.note).trim() : null,
    observed_at: now.toISOString(),
    expires_at: expires.toISOString(),
    deduplicated_previous: deduped,
    status: "active",
    provenance_note:
      "Driver-reported observation only; never upgrades static OCM listings to live OCPI availability.",
  };

  memoryIncidents = [record, ...memoryIncidents];
  saveToDisk();
  return record;
}

export function resolveIncident(eventId) {
  pruneExpired();
  const idx = memoryIncidents.findIndex((r) => r.event_id === eventId);
  if (idx === -1) {
    const err = new Error(`Incident '${eventId}' not found.`);
    err.status = 404;
    throw err;
  }
  memoryIncidents[idx] = {
    ...memoryIncidents[idx],
    status: "resolved",
    resolved_at: new Date().toISOString(),
  };
  saveToDisk();
  return memoryIncidents[idx];
}

export function resolveStationIncidents(stationId) {
  pruneExpired();
  let updated = 0;
  memoryIncidents = memoryIncidents.map((r) => {
    if (r.station_id === stationId && r.status === "active") {
      updated += 1;
      return { ...r, status: "resolved", resolved_at: new Date().toISOString() };
    }
    return r;
  });
  if (updated > 0) saveToDisk();
  return updated;
}

export function resetIncidents() {
  initialized = true;
  const cleared = memoryIncidents.length;
  memoryIncidents = [];
  saveToDisk();
  return { status: "reset", cleared_count: cleared };
}

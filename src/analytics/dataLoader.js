import fs from "node:fs";
import path from "node:path";
import { BASE_DIR } from "../shared/config.js";

const DEFAULT_JSON_PATH = path.join(BASE_DIR, "data", "past_trips.json");
const DEFAULT_CSV_PATH = path.join(BASE_DIR, "data", "past_trips.csv");

function parseCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function normalizeTripRow(raw) {
  return {
    trip_id: String(raw.trip_id),
    vehicle_id: String(raw.vehicle_id),
    date: String(raw.date),
    distance_km: Number(raw.distance_km),
    avg_speed_kmh: Number(raw.avg_speed_kmh),
    temperature_c: Number(raw.temperature_c),
    load_kg: Number(raw.load_kg),
    actual_kwh: Number(raw.actual_kwh),
    predicted_kwh: Number(raw.predicted_kwh),
    fixed_range_predicted_kwh: Number(raw.fixed_range_predicted_kwh),
    start_soc: Number(raw.start_soc),
    end_soc: Number(raw.end_soc),
    charge_start_hour: Number(raw.charge_start_hour),
    charge_kwh: Number(raw.charge_kwh),
    charge_tariff: String(raw.charge_tariff || "offpeak").toLowerCase() === "peak" ? "peak" : "offpeak",
    charger_id: String(raw.charger_id || "CS-12"),
    split: String(raw.split || "test").toLowerCase(),
  };
}

/**
 * Load past trip dataset from JSON (or CSV override if `data/past_trips.csv` exists).
 *
 * @param {{ jsonPath?: string, csvPath?: string }} [options]
 * @returns {{ dataSource: "simulated" | "model_output", trips: ReturnType<typeof normalizeTripRow>[] }}
 */
export function loadPastTrips({ jsonPath = DEFAULT_JSON_PATH, csvPath = DEFAULT_CSV_PATH } = {}) {
  if (fs.existsSync(csvPath)) {
    const text = fs.readFileSync(csvPath, "utf-8").trim();
    const lines = text.split(/\r?\n/).filter(Boolean);
    if (lines.length >= 2) {
      const headers = parseCsvLine(lines[0]);
      const trips = lines.slice(1).map((line) => {
        const vals = parseCsvLine(line);
        const obj = {};
        headers.forEach((h, idx) => {
          obj[h] = vals[idx];
        });
        return normalizeTripRow(obj);
      });
      return { dataSource: "model_output", trips };
    }
  }

  const rawText = fs.readFileSync(jsonPath, "utf-8");
  const parsed = JSON.parse(rawText);
  const rawTrips = Array.isArray(parsed) ? parsed : parsed.trips || [];
  const dataSource =
    !Array.isArray(parsed) && parsed.data_source === "model_output" ? "model_output" : "simulated";

  return {
    dataSource,
    trips: rawTrips.map(normalizeTripRow),
  };
}

/**
 * Filter trips by vehicle_id, date range [startDate, endDate], and optional dataset split.
 */
export function filterTrips(trips, { vehicleId, startDate, endDate, split } = {}) {
  return trips.filter((t) => {
    if (split && t.split !== split) return false;
    if (vehicleId && vehicleId !== "ALL" && t.vehicle_id !== vehicleId) return false;
    if (startDate && t.date < startDate) return false;
    if (endDate && t.date > endDate) return false;
    return true;
  });
}

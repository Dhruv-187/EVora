import fs from "node:fs";
import path from "node:path";
import { BASE_DIR } from "../config.js";
import { getProtectedVehicleLocks } from "./continuityStore.js";

export const VALID_DUTY_STATUSES = ["Working", "On Route", "On Break", "Duty Off"];

const STORE_PATH = path.join(BASE_DIR, "src", "shared", "data", "drivers.json");

function nowIstHhMm() {
  return new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

function makeInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "DR";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function makeSeedDrivers() {
  return [
    {
      driver_id: "DRV-101",
      name: "Sanket Patil",
      initials: "SP",
      phone: "+91 98230 11201",
      license_number: "MH31-2021-004821",
      depot_name: "Nagpur Central Depot",
      assigned_vehicle_id: "EV-07",
      duty_status: "On Route",
      shift_started_at_ist: "08:00",
      shift_ended_at_ist: null,
      notes: "Priority Order #1024 · MIHAN cold chain corridor",
      updated_at_utc: "2026-12-20T02:30:00.000Z",
    },
    {
      driver_id: "DRV-102",
      name: "Rohan Deshmukh",
      initials: "RD",
      phone: "+91 98230 11202",
      license_number: "MH31-2020-003914",
      depot_name: "Nagpur Central Depot",
      assigned_vehicle_id: "EV-01",
      duty_status: "On Route",
      shift_started_at_ist: "08:15",
      shift_ended_at_ist: null,
      notes: "Sadar Ring Rd route",
      updated_at_utc: "2026-12-20T02:45:00.000Z",
    },
    {
      driver_id: "DRV-103",
      name: "Priya Wankhede",
      initials: "PW",
      phone: "+91 98230 11203",
      license_number: "MH31-2022-007105",
      depot_name: "Nagpur Central Depot",
      assigned_vehicle_id: "EV-04",
      duty_status: "Working",
      shift_started_at_ist: "09:00",
      shift_ended_at_ist: null,
      notes: "Scheduled bay turnaround at Manish Nagar",
      updated_at_utc: "2026-12-20T03:30:00.000Z",
    },
    {
      driver_id: "DRV-104",
      name: "Vikram Deshmukh",
      initials: "VD",
      phone: "+91 98230 11204",
      license_number: "MH31-2019-002198",
      depot_name: "Nagpur Central Depot",
      assigned_vehicle_id: "EV-12",
      duty_status: "Working",
      shift_started_at_ist: "09:10",
      shift_ended_at_ist: null,
      notes: "EVora Continuity authorized relay unit",
      updated_at_utc: "2026-12-20T03:40:00.000Z",
    },
    {
      driver_id: "DRV-105",
      name: "Neha Kulkarni",
      initials: "NK",
      phone: "+91 98230 11205",
      license_number: "MH31-2023-008332",
      depot_name: "MIHAN Logistics Park",
      assigned_vehicle_id: "EV-16",
      duty_status: "On Break",
      shift_started_at_ist: "07:45",
      shift_ended_at_ist: null,
      notes: "Scheduled 20-min depot rest interval",
      updated_at_utc: "2026-12-20T02:15:00.000Z",
    },
    {
      driver_id: "DRV-106",
      name: "Amit Joshi",
      initials: "AJ",
      phone: "+91 98230 11206",
      license_number: "MH31-2021-006540",
      depot_name: "Nagpur Central Depot",
      assigned_vehicle_id: null,
      duty_status: "Duty Off",
      shift_started_at_ist: null,
      shift_ended_at_ist: "22:00",
      notes: "Evening shift standby reserve",
      updated_at_utc: "2026-12-19T16:30:00.000Z",
    },
  ];
}

let drivers = makeSeedDrivers();
let lastUpdatedUtc = new Date().toISOString();
let loaded = false;

function persistEnabled() {
  return !process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== "test";
}

function load() {
  if (loaded) return;
  loaded = true;
  if (!persistEnabled()) return;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8"));
      if (raw && Array.isArray(raw.drivers) && raw.drivers.length > 0) {
        drivers = raw.drivers;
        lastUpdatedUtc = raw.last_updated_utc || lastUpdatedUtc;
      }
    }
  } catch {
    drivers = makeSeedDrivers();
  }
}

function save() {
  lastUpdatedUtc = new Date().toISOString();
  if (!persistEnabled()) return;
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    const tmp = `${STORE_PATH}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({ drivers, last_updated_utc: lastUpdatedUtc }, null, 2),
      "utf-8"
    );
    fs.renameSync(tmp, STORE_PATH);
  } catch {
    // Non-fatal in constrained dev environments
  }
}

export function computeDriversSummary(list = drivers) {
  let working = 0;
  let onRoute = 0;
  let onBreak = 0;
  let dutyOff = 0;
  let assigned = 0;
  let unassigned = 0;

  for (const d of list) {
    if (d.duty_status === "Working") working += 1;
    else if (d.duty_status === "On Route") onRoute += 1;
    else if (d.duty_status === "On Break") onBreak += 1;
    else dutyOff += 1;

    if (d.assigned_vehicle_id) assigned += 1;
    else unassigned += 1;
  }

  return {
    total_drivers: list.length,
    working_count: working,
    on_route_count: onRoute,
    on_break_count: onBreak,
    duty_off_count: dutyOff,
    active_on_duty_count: working + onRoute + onBreak,
    assigned_count: assigned,
    unassigned_count: unassigned,
  };
}

function normalizeVehicleId(raw) {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.toLowerCase() === "unassigned") return null;
  return trimmed;
}

function clearVehicleFromOthers(vehicleId, keepDriverId = null) {
  if (!vehicleId) return;
  for (const d of drivers) {
    if (d.driver_id !== keepDriverId && d.assigned_vehicle_id === vehicleId) {
      d.assigned_vehicle_id = null;
      d.updated_at_utc = new Date().toISOString();
    }
  }
}

function validationError(msg, status = 422) {
  const err = new Error(msg);
  err.status = status;
  return err;
}

export function listDrivers() {
  load();
  const protectedVehicles = getProtectedVehicleLocks();
  return {
    drivers: drivers.map((d) => ({ ...d })),
    summary: computeDriversSummary(drivers),
    protected_vehicles: protectedVehicles,
    last_updated_utc: lastUpdatedUtc,
  };
}

function assertVehicleReassignmentSafe(vehicleId) {
  if (!vehicleId) return;
  const locks = getProtectedVehicleLocks();
  if (locks[vehicleId]) {
    throw validationError(locks[vehicleId].detail, 409);
  }
}

export function addDriver(payload = {}) {
  load();
  const name = String(payload.name || "").trim();
  const phone = String(payload.phone || "").trim();
  const license = String(payload.license_number || "").trim();
  const depot = String(payload.depot_name || "Nagpur Central Depot").trim() || "Nagpur Central Depot";
  const dutyStatus = payload.duty_status ? String(payload.duty_status).trim() : "Duty Off";
  const assignedVehicle = normalizeVehicleId(payload.assigned_vehicle_id);
  const notes = payload.notes ? String(payload.notes).trim() : null;

  if (name.length < 2) {
    throw validationError("Driver full name must be at least 2 characters.");
  }
  if (phone.length < 7) {
    throw validationError("Driver phone number must contain at least 7 characters.");
  }
  if (license.length < 4) {
    throw validationError("Driver license number must be at least 4 characters.");
  }
  if (!VALID_DUTY_STATUSES.includes(dutyStatus)) {
    throw validationError(
      `Invalid duty_status '${dutyStatus}'. Allowed: ${VALID_DUTY_STATUSES.join(", ")}.`
    );
  }

  let driverId = payload.driver_id ? String(payload.driver_id).trim().toUpperCase() : "";
  if (!driverId) {
    let maxNum = 100 + drivers.length;
    for (const d of drivers) {
      const m = /^DRV-(\d+)$/i.exec(d.driver_id);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    driverId = `DRV-${maxNum + 1}`;
  } else if (drivers.some((d) => d.driver_id.toUpperCase() === driverId)) {
    throw validationError(`Driver ID '${driverId}' already exists.`, 409);
  }

  assertVehicleReassignmentSafe(assignedVehicle);
  clearVehicleFromOthers(assignedVehicle, driverId);

  const nowIst = nowIstHhMm();
  const record = {
    driver_id: driverId,
    name,
    initials: makeInitials(name),
    phone,
    license_number: license,
    depot_name: depot,
    assigned_vehicle_id: assignedVehicle,
    duty_status: dutyStatus,
    shift_started_at_ist: dutyStatus === "Duty Off" ? null : nowIst,
    shift_ended_at_ist: dutyStatus === "Duty Off" ? nowIst : null,
    notes,
    updated_at_utc: new Date().toISOString(),
  };

  drivers = [record, ...drivers];
  save();

  return {
    driver: { ...record },
    ...listDrivers(),
  };
}

export function updateDriver(driverId, payload = {}) {
  load();
  const idx = drivers.findIndex((d) => d.driver_id === driverId);
  if (idx === -1) {
    throw validationError(`Driver '${driverId}' not found.`, 404);
  }

  const current = { ...drivers[idx] };

  if (payload.name !== undefined) {
    const name = String(payload.name).trim();
    if (name.length < 2) throw validationError("Driver full name must be at least 2 characters.");
    current.name = name;
    current.initials = makeInitials(name);
  }
  if (payload.phone !== undefined) {
    const phone = String(payload.phone).trim();
    if (phone.length < 7) throw validationError("Driver phone number must contain at least 7 characters.");
    current.phone = phone;
  }
  if (payload.license_number !== undefined) {
    const lic = String(payload.license_number).trim();
    if (lic.length < 4) throw validationError("Driver license number must be at least 4 characters.");
    current.license_number = lic;
  }
  if (payload.depot_name !== undefined) {
    current.depot_name = String(payload.depot_name).trim() || "Nagpur Central Depot";
  }
  if (payload.notes !== undefined) {
    current.notes = payload.notes ? String(payload.notes).trim() : null;
  }
  if (payload.assigned_vehicle_id !== undefined) {
    const veh = normalizeVehicleId(payload.assigned_vehicle_id);
    if (veh !== current.assigned_vehicle_id) {
      assertVehicleReassignmentSafe(current.assigned_vehicle_id);
      assertVehicleReassignmentSafe(veh);
    }
    clearVehicleFromOthers(veh, driverId);
    current.assigned_vehicle_id = veh;
  }
  if (payload.duty_status !== undefined) {
    const st = String(payload.duty_status).trim();
    if (!VALID_DUTY_STATUSES.includes(st)) {
      throw validationError(
        `Invalid duty_status '${st}'. Allowed: ${VALID_DUTY_STATUSES.join(", ")}.`
      );
    }
    const nowIst = nowIstHhMm();
    if (st === "Duty Off" && current.duty_status !== "Duty Off") {
      current.shift_ended_at_ist = nowIst;
    } else if (st !== "Duty Off" && current.duty_status === "Duty Off") {
      current.shift_started_at_ist = nowIst;
      current.shift_ended_at_ist = null;
    }
    current.duty_status = st;
  }

  current.updated_at_utc = new Date().toISOString();
  drivers[idx] = current;
  save();

  return {
    driver: { ...current },
    ...listDrivers(),
  };
}

export function setDriverDutyStatus(driverId, status) {
  return updateDriver(driverId, { duty_status: status });
}

export function startDriverShift(driverId) {
  load();
  const idx = drivers.findIndex((d) => d.driver_id === driverId);
  if (idx === -1) throw validationError(`Driver '${driverId}' not found.`, 404);
  const next = {
    ...drivers[idx],
    duty_status: "Working",
    shift_started_at_ist: nowIstHhMm(),
    shift_ended_at_ist: null,
    updated_at_utc: new Date().toISOString(),
  };
  drivers[idx] = next;
  save();
  return { driver: { ...next }, ...listDrivers() };
}

export function endDriverShift(driverId) {
  load();
  const idx = drivers.findIndex((d) => d.driver_id === driverId);
  if (idx === -1) throw validationError(`Driver '${driverId}' not found.`, 404);
  const next = {
    ...drivers[idx],
    duty_status: "Duty Off",
    shift_ended_at_ist: nowIstHhMm(),
    updated_at_utc: new Date().toISOString(),
  };
  drivers[idx] = next;
  save();
  return { driver: { ...next }, ...listDrivers() };
}

export function resetDrivers() {
  drivers = makeSeedDrivers();
  loaded = true;
  save();
  return listDrivers();
}

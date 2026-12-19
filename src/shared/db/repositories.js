import crypto from "node:crypto";
import { getCollection, getDbStatus } from "./mongo.js";

function nowIso() {
  return new Date().toISOString();
}

export const repositories = {
  status: getDbStatus,

  vehicles: {
    async list(limit = 100) {
      const col = await getCollection("vehicles");
      return col.find({}, { sort: { updated_at: -1 }, limit });
    },
    async getById(vehicleId) {
      const col = await getCollection("vehicles");
      return col.findOne({ vehicle_id: vehicleId });
    },
    async upsert(vehicle) {
      const col = await getCollection("vehicles");
      const doc = {
        ...vehicle,
        updated_at: nowIso(),
        created_at: vehicle.created_at || nowIso(),
      };
      const res = await col.upsertOne({ vehicle_id: vehicle.vehicle_id }, doc);
      return res.doc;
    },
    async remove(vehicleId) {
      const col = await getCollection("vehicles");
      return col.deleteOne({ vehicle_id: vehicleId });
    },
  },

  orders: {
    async list(filter = {}, limit = 100) {
      const col = await getCollection("orders");
      return col.find(filter, { sort: { priority: 1, updated_at: -1 }, limit });
    },
    async getById(orderId) {
      const col = await getCollection("orders");
      return col.findOne({ order_id: orderId });
    },
    async upsert(order) {
      const col = await getCollection("orders");
      const doc = {
        ...order,
        plan_status: order.plan_status || "Proposed",
        updated_at: nowIso(),
        created_at: order.created_at || nowIso(),
      };
      const res = await col.upsertOne({ order_id: order.order_id }, doc);
      return res.doc;
    },
    async remove(orderId) {
      const col = await getCollection("orders");
      return col.deleteOne({ order_id: orderId });
    },
  },

  chargers: {
    async list(limit = 200) {
      const col = await getCollection("chargers");
      return col.find({}, { sort: { updated_at: -1 }, limit });
    },
    async upsertMany(chargers = []) {
      if (!chargers.length) return;
      const col = await getCollection("chargers");
      for (const ch of chargers) {
        if (!ch?.id) continue;
        await col.upsertOne({ id: ch.id }, { ...ch, updated_at: nowIso() });
      }
    },
    async recordDriverReport(stationId, report) {
      const col = await getCollection("chargers");
      const existing = (await col.findOne({ id: stationId })) || { id: stationId };
      const doc = {
        ...existing,
        id: stationId,
        driver_reported_status: report.status,
        driver_reported_note: report.note ?? null,
        driver_reported_queue_min: report.queue_min ?? null,
        driver_reported_by: report.driver_id ?? null,
        driver_reported_at_ist: report.reported_at || nowIso(),
        updated_at: nowIso(),
      };
      const res = await col.upsertOne({ id: stationId }, doc);
      return res.doc;
    },
  },

  fleetPlans: {
    async save(planType, payload, result) {
      const col = await getCollection("fleet_plans");
      const doc = {
        plan_id: `plan-${crypto.randomUUID().slice(0, 8)}`,
        plan_type: planType,
        created_at: nowIso(),
        request_summary: {
          vehicles_count: payload?.vehicles?.length ?? 0,
          orders_count: payload?.orders?.length ?? payload?.assignments?.length ?? 0,
          failed_station_ids: payload?.failed_station_ids ?? [],
        },
        result,
      };
      await col.insertOne(doc);
      return doc;
    },
    async list(limit = 25) {
      const col = await getCollection("fleet_plans");
      return col.find({}, { sort: { created_at: -1 }, limit });
    },
  },

  chargingSchedules: {
    async save(schedule, context = "standalone") {
      if (!schedule) return null;
      const col = await getCollection("charging_schedules");
      const doc = {
        schedule_id: `sched-${crypto.randomUUID().slice(0, 8)}`,
        context,
        created_at: nowIso(),
        ...schedule,
      };
      await col.insertOne(doc);
      return doc;
    },
    async list(limit = 25) {
      const col = await getCollection("charging_schedules");
      return col.find({}, { sort: { created_at: -1 }, limit });
    },
  },

  incidents: {
    async list(filter = {}, limit = 100) {
      const col = await getCollection("incidents");
      return col.find(filter, { sort: { created_at: -1 }, limit });
    },
    async create(incident) {
      const col = await getCollection("incidents");
      const doc = {
        incident_id: incident.incident_id || `inc-${crypto.randomUUID().slice(0, 8)}`,
        status: incident.status || "open",
        created_at: nowIso(),
        updated_at: nowIso(),
        ...incident,
      };
      await col.insertOne(doc);
      return doc;
    },
    async updateStatus(incidentId, status, resolutionNote = null) {
      const col = await getCollection("incidents");
      const existing = await col.findOne({ incident_id: incidentId });
      if (!existing) return null;
      const res = await col.upsertOne(
        { incident_id: incidentId },
        {
          ...existing,
          status,
          resolution_note: resolutionNote ?? existing.resolution_note ?? null,
          updated_at: nowIso(),
        }
      );
      return res.doc;
    },
  },

  telemetryLogs: {
    async record(entry) {
      const col = await getCollection("telemetry_logs");
      const doc = {
        telemetry_id: `tel-${crypto.randomUUID().slice(0, 8)}`,
        recorded_at: entry.recorded_at || nowIso(),
        ...entry,
      };
      await col.insertOne(doc);
      return doc;
    },
    async listByVehicle(vehicleId = null, limit = 50) {
      const col = await getCollection("telemetry_logs");
      const filter = vehicleId ? { vehicle_id: vehicleId } : {};
      return col.find(filter, { sort: { recorded_at: -1 }, limit });
    },
  },
};

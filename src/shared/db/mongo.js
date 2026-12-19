import { MongoClient } from "mongodb";
import { settings } from "../config.js";

let client = null;
let db = null;
let connected = false;
let lastError = null;
let connectingPromise = null;

// In-memory fallback collections used only when MongoDB is unreachable.
const memoryCollections = new Map();

function matchesFilter(doc, filter = {}) {
  for (const [key, val] of Object.entries(filter)) {
    if (doc[key] !== val) return false;
  }
  return true;
}

function getMemoryCollection(name) {
  if (!memoryCollections.has(name)) {
    memoryCollections.set(name, []);
  }
  const items = memoryCollections.get(name);

  return {
    async find(filter = {}, { sort = null, limit = 100 } = {}) {
      let out = items.filter((d) => matchesFilter(d, filter)).map((d) => ({ ...d }));
      if (sort) {
        const [[field, dir]] = Object.entries(sort);
        out.sort((a, b) => {
          const av = a[field] ?? "";
          const bv = b[field] ?? "";
          if (av < bv) return dir >= 0 ? -1 : 1;
          if (av > bv) return dir >= 0 ? 1 : -1;
          return 0;
        });
      }
      return out.slice(0, limit);
    },
    async findOne(filter = {}) {
      const hit = items.find((d) => matchesFilter(d, filter));
      return hit ? { ...hit } : null;
    },
    async insertOne(doc) {
      const record = { ...doc };
      items.push(record);
      return { acknowledged: true, insertedId: record._id || null };
    },
    async upsertOne(filter, doc) {
      const idx = items.findIndex((d) => matchesFilter(d, filter));
      if (idx >= 0) {
        items[idx] = { ...items[idx], ...doc };
        return { matchedCount: 1, upsertedCount: 0, doc: { ...items[idx] } };
      }
      const record = { ...doc };
      items.push(record);
      return { matchedCount: 0, upsertedCount: 1, doc: { ...record } };
    },
    async deleteOne(filter) {
      const idx = items.findIndex((d) => matchesFilter(d, filter));
      if (idx < 0) return { deletedCount: 0 };
      items.splice(idx, 1);
      return { deletedCount: 1 };
    },
  };
}

async function ensureIndexes(database) {
  await Promise.allSettled([
    database.collection("vehicles").createIndex({ vehicle_id: 1 }, { unique: true }),
    database.collection("orders").createIndex({ order_id: 1 }, { unique: true }),
    database.collection("chargers").createIndex({ id: 1 }, { unique: true }),
    database.collection("incidents").createIndex({ incident_id: 1 }, { unique: true }),
    database.collection("fleet_plans").createIndex({ created_at: -1 }),
    database.collection("charging_schedules").createIndex({ created_at: -1 }),
    database.collection("telemetry_logs").createIndex({ vehicle_id: 1, recorded_at: -1 }),
  ]);
}

export async function connectMongo() {
  if (connected && db) return db;
  if (connectingPromise) return connectingPromise;

  connectingPromise = (async () => {
    try {
      const nextClient = new MongoClient(settings.mongodbUri, {
        serverSelectionTimeoutMS: settings.mongodbConnectTimeoutMs,
        connectTimeoutMS: settings.mongodbConnectTimeoutMs,
      });
      await nextClient.connect();
      const nextDb = nextClient.db(settings.mongodbDbName);
      await nextDb.command({ ping: 1 });
      await ensureIndexes(nextDb);

      client = nextClient;
      db = nextDb;
      connected = true;
      lastError = null;
      return db;
    } catch (err) {
      connected = false;
      db = null;
      lastError = err.message;
      return null;
    } finally {
      connectingPromise = null;
    }
  })();

  return connectingPromise;
}

export async function getCollection(name) {
  if (!connected || !db) {
    await connectMongo();
  }
  if (connected && db) {
    const col = db.collection(name);
    return {
      async find(filter = {}, { sort = null, limit = 100 } = {}) {
        let cursor = col.find(filter, { projection: { _id: 0 } });
        if (sort) cursor = cursor.sort(sort);
        if (limit) cursor = cursor.limit(limit);
        return cursor.toArray();
      },
      async findOne(filter = {}) {
        return col.findOne(filter, { projection: { _id: 0 } });
      },
      async insertOne(doc) {
        return col.insertOne({ ...doc });
      },
      async upsertOne(filter, doc) {
        const res = await col.findOneAndUpdate(
          filter,
          { $set: doc },
          { upsert: true, returnDocument: "after", projection: { _id: 0 } }
        );
        return { doc: res };
      },
      async deleteOne(filter) {
        return col.deleteOne(filter);
      },
    };
  }
  return getMemoryCollection(name);
}

export function getDbStatus() {
  return {
    connected,
    storage_mode: connected ? "mongodb" : "in_memory_fallback",
    database: settings.mongodbDbName,
    last_error: lastError,
  };
}

export async function closeMongo() {
  if (client) {
    await client.close();
    client = null;
    db = null;
    connected = false;
  }
}

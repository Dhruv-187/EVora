import { settings } from "../config.js";

export function mapOcpiEvseStatuses(evses = []) {
  if (!evses.length) return { status: "unknown", availableCount: 0 };
  let available = 0;
  let occupied = 0;
  let outOfService = 0;

  for (const evse of evses) {
    const raw = String(evse?.status || "").toUpperCase();
    if (raw === "AVAILABLE") available += 1;
    else if (raw === "CHARGING" || raw === "RESERVED") occupied += 1;
    else if (["OUTOFORDER", "INOPERATIVE", "REMOVED"].includes(raw)) outOfService += 1;
  }

  if (available > 0) return { status: "available", availableCount: available };
  if (occupied > 0) return { status: "occupied", availableCount: 0 };
  if (outOfService > 0) return { status: "out_of_service", availableCount: 0 };
  return { status: "unknown", availableCount: 0 };
}

export function applyOcpiLocationsPayload(chargers, locationsPayload = []) {
  const byId = new Map();
  const coordRecords = [];

  for (const loc of locationsPayload) {
    const locId = String(loc?.id || "").trim();
    if (locId) {
      byId.set(locId, loc);
      byId.set(`ocm-${locId}`, loc);
    }
    const lat = Number(loc?.coordinates?.latitude);
    const lon = Number(loc?.coordinates?.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      coordRecords.push({ lat, lon, loc });
    }
  }

  const nowIso = new Date().toISOString();
  let matched = 0;
  const updated = chargers.map((ch) => {
    let hit = byId.get(ch.id) || byId.get(ch.id.replace("ocm-", ""));
    if (!hit) {
      const found = coordRecords.find(
        (r) =>
          Math.abs(r.lat - ch.location.lat) <= 0.0005 &&
          Math.abs(r.lon - ch.location.lon) <= 0.0005
      );
      hit = found?.loc || null;
    }
    if (!hit) return ch;

    const { status, availableCount } = mapOcpiEvseStatuses(hit.evses || []);
    matched += 1;
    return {
      ...ch,
      live_availability_status: status,
      available_connectors_live: status !== "unknown" ? availableCount : null,
      availability_source: "ocpi_live",
      availability_note: "Live connector status received from OCPI feed.",
      last_verified_at: hit.last_updated || nowIso,
    };
  });

  return { chargers: updated, matched };
}

export function getLiveProvider() {
  if (!settings.ocpiLocationsUrl) {
    return {
      isActive: false,
      async enrichChargers(chargers) {
        return { chargers, warnings: [] };
      },
    };
  }

  return {
    isActive: true,
    async enrichChargers(chargers) {
      if (!chargers.length) return { chargers, warnings: [] };
      const headers = { Accept: "application/json" };
      if (settings.ocpiAuthToken) {
        headers.Authorization = `Token ${settings.ocpiAuthToken}`;
      }
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), settings.ocpiTimeoutMs);
        const resp = await fetch(settings.ocpiLocationsUrl, {
          headers,
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const body = await resp.json();
        const data = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : null;
        if (!data) {
          return {
            chargers,
            warnings: ["OCPI feed returned unexpected payload format; ignoring live data."],
          };
        }
        const { chargers: updated } = applyOcpiLocationsPayload(chargers, data);
        return { chargers: updated, warnings: [] };
      } catch (err) {
        return {
          chargers,
          warnings: [
            `OCPI live feed unreachable (${err.message}); keeping live_availability_status as unknown.`,
          ],
        };
      }
    },
  };
}

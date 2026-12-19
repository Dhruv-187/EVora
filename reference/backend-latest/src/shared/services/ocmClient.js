import fs from "node:fs";
import { settings } from "../config.js";
import { normalizeOcmPoi } from "./normalizer.js";

export function haversineKm(lat1, lon1, lat2, lon2) {
  const r = 6371.0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dphi = toRad(lat2 - lat1);
  const dlam = toRad(lon2 - lon1);
  const a =
    Math.sin(dphi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(dlam / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

class OCMClient {
  constructor() {
    this.cache = new Map();
    this.stationIndex = new Map();
  }

  indexStations(chargers) {
    for (const ch of chargers) {
      this.stationIndex.set(ch.id, ch);
    }
  }

  getCachedStationsByIds(stationIds) {
    const result = {};
    for (const sid of stationIds) {
      if (this.stationIndex.has(sid)) {
        result[sid] = this.stationIndex.get(sid);
      }
    }
    if (Object.keys(result).length < stationIds.length && settings.allowFallbackSnapshot) {
      const snapshot = this.loadFallbackSnapshot({});
      for (const ch of snapshot) {
        if (stationIds.includes(ch.id) && !result[ch.id]) {
          result[ch.id] = ch;
        }
      }
    }
    return result;
  }

  loadFallbackSnapshot({ lat = null, lon = null, radiusKm = null, bbox = null }) {
    if (!fs.existsSync(settings.fallbackSnapshotPath)) return [];
    const raw = JSON.parse(fs.readFileSync(settings.fallbackSnapshotPath, "utf-8"));
    const chargers = [];
    for (const poi of raw) {
      const ch = normalizeOcmPoi(poi, "ocm_cached_snapshot");
      if (!ch) continue;
      if (bbox) {
        const [minLon, minLat, maxLon, maxLat] = bbox;
        if (
          ch.location.lon < minLon ||
          ch.location.lon > maxLon ||
          ch.location.lat < minLat ||
          ch.location.lat > maxLat
        ) {
          continue;
        }
      } else if (lat != null && lon != null && radiusKm != null) {
        if (haversineKm(lat, lon, ch.location.lat, ch.location.lon) > radiusKm) {
          continue;
        }
      }
      chargers.push(ch);
    }
    this.indexStations(chargers);
    return chargers;
  }

  cacheKey({ lat, lon, radiusKm, bbox, maxResults }) {
    if (bbox) {
      const r = bbox.map((v) => v.toFixed(3)).join(",");
      return `bbox:${r}:max=${maxResults}`;
    }
    return `pt:${Number(lat || 0).toFixed(3)},${Number(lon || 0).toFixed(3)}:r=${Number(radiusKm || 0).toFixed(1)}:max=${maxResults}`;
  }

  async fetchChargers({ lat = null, lon = null, radiusKm = null, bbox = null, maxResults = null }) {
    const limit = Math.min(maxResults || settings.ocmMaxResults, 200);
    const key = this.cacheKey({ lat, lon, radiusKm, bbox, maxResults: limit });
    const now = Date.now();

    const cached = this.cache.get(key);
    if (cached && now - cached.ts < settings.cacheTtlMs) {
      return {
        chargers: [...cached.chargers],
        staticSource: cached.staticSource,
        cacheHit: true,
        warnings: [...cached.warnings],
      };
    }

    const warnings = [];
    if (!settings.ocmApiKey) {
      if (settings.allowFallbackSnapshot) {
        const chargers = this.loadFallbackSnapshot({ lat, lon, radiusKm, bbox });
        warnings.push(
          "OCM_API_KEY is not configured; serving local cached snapshot (availability_source=ocm_cached_snapshot)."
        );
        this.cache.set(key, { ts: now, chargers, staticSource: "ocm_cached_snapshot", warnings });
        return {
          chargers: [...chargers],
          staticSource: "ocm_cached_snapshot",
          cacheHit: false,
          warnings: [...warnings],
        };
      }
      warnings.push("OCM_API_KEY is not configured and fallback snapshot is disabled.");
      return { chargers: [], staticSource: "unavailable", cacheHit: false, warnings };
    }

    const url = new URL(settings.ocmBaseUrl);
    url.searchParams.set("output", "json");
    url.searchParams.set("compact", "true");
    url.searchParams.set("verbose", "false");
    url.searchParams.set("maxresults", String(limit));

    if (bbox) {
      const [minLon, minLat, maxLon, maxLat] = bbox;
      url.searchParams.set("boundingbox", `(${minLat},${minLon}),(${maxLat},${maxLon})`);
    } else if (lat != null && lon != null) {
      url.searchParams.set("latitude", String(lat));
      url.searchParams.set("longitude", String(lon));
      url.searchParams.set("distance", String(radiusKm || 15));
      url.searchParams.set("distanceunit", "KM");
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), settings.ocmTimeoutMs);
      const resp = await fetch(url, {
        headers: {
          "X-API-Key": settings.ocmApiKey,
          "User-Agent": "VoltRoute-ChargingIntel/1.0",
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const rawPois = await resp.json();

      const chargers = rawPois
        .map((poi) => normalizeOcmPoi(poi, "ocm_static_listing"))
        .filter(Boolean);

      this.indexStations(chargers);
      this.cache.set(key, { ts: now, chargers, staticSource: "open_charge_map", warnings });
      return {
        chargers: [...chargers],
        staticSource: "open_charge_map",
        cacheHit: false,
        warnings: [...warnings],
      };
    } catch (err) {
      if (settings.allowFallbackSnapshot) {
        const chargers = this.loadFallbackSnapshot({ lat, lon, radiusKm, bbox });
        warnings.push(
          `Open Charge Map request failed (${err.message}); serving local cached snapshot.`
        );
        return {
          chargers,
          staticSource: "ocm_cached_snapshot",
          cacheHit: false,
          warnings,
        };
      }
      warnings.push(`Open Charge Map request failed: ${err.message}`);
      return { chargers: [], staticSource: "unavailable", cacheHit: false, warnings };
    }
  }
}

export const ocmClient = new OCMClient();

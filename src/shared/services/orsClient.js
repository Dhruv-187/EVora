import { settings } from "../config.js";
import { haversineKm } from "./ocmClient.js";

function profileSpeedKmh(profile) {
  if (profile === "driving-hgv") return 28;
  if (profile === "cycling-electric") return 18;
  return 32;
}

function curvedSegment(start, end, offsetRatio = 0, steps = 8) {
  const [lon1, lat1] = start;
  const [lon2, lat2] = end;
  const dx = lon2 - lon1;
  const dy = lat2 - lat1;
  const length = Math.hypot(dx, dy) || 1e-9;
  const nx = -dy / length;
  const ny = dx / length;

  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const arc = Math.sin(Math.PI * t) * offsetRatio * length;
    pts.push([
      Number((lon1 + dx * t + nx * arc).toFixed(6)),
      Number((lat1 + dy * t + ny * arc).toFixed(6)),
    ]);
  }
  return pts;
}

export function buildFallbackRoutes(coords, profile = "driving-car", maxAlternatives = 3) {
  let straightKm = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    straightKm += haversineKm(coords[i][1], coords[i][0], coords[i + 1][1], coords[i + 1][0]);
  }
  const avgSpeed = profileSpeedKmh(profile);
  const templates = [
    [0.0, 1.28, 1.0, "Estimated primary corridor (no ORS API key)"],
    [0.14, 1.38, 0.96, "Estimated northern/left alternative (no ORS API key)"],
    [-0.16, 1.43, 0.93, "Estimated southern/right alternative (no ORS API key)"],
    [0.24, 1.52, 0.9, "Estimated wider bypass alternative (no ORS API key)"],
    [-0.24, 1.58, 0.88, "Estimated secondary bypass alternative (no ORS API key)"],
  ];

  const count = coords.length > 2 ? 1 : Math.min(maxAlternatives, templates.length);
  const routes = [];
  for (let idx = 0; idx < count; idx++) {
    const [offsetRatio, tortuosity, speedFactor, summary] = templates[idx];
    const poly = [];
    for (let s = 0; s < coords.length - 1; s++) {
      const seg = curvedSegment(coords[s], coords[s + 1], offsetRatio);
      poly.push(...(s === 0 ? seg : seg.slice(1)));
    }
    const distKm = Number((straightKm * tortuosity).toFixed(2));
    const durMin = Number(((distKm / Math.max(avgSpeed * speedFactor, 1)) * 60).toFixed(1));
    routes.push({
      route_id: `route-${idx + 1}`,
      rank: idx + 1,
      distance_km: distKm,
      duration_min: durMin,
      waypoint_order: coords.length > 2 ? coords.slice(1, -1).map((_, i) => i) : [],
      geometry: { type: "LineString", coordinates: poly },
      summary,
    });
  }
  return routes;
}

export function buildFallbackMatrix(coords, profile = "driving-car", sources = null, destinations = null) {
  const srcIdx = sources ?? coords.map((_, i) => i);
  const dstIdx = destinations ?? coords.map((_, i) => i);
  const avgSpeed = profileSpeedKmh(profile);

  const distanceMatrixKm = [];
  const durationMatrixMin = [];

  for (const i of srcIdx) {
    const dRow = [];
    const tRow = [];
    for (const j of dstIdx) {
      if (i === j) {
        dRow.push(0);
        tRow.push(0);
      } else {
        const straight = haversineKm(coords[i][1], coords[i][0], coords[j][1], coords[j][0]);
        const roadEst = Number((straight * 1.28).toFixed(3));
        const durEst = Number(((roadEst / avgSpeed) * 60).toFixed(2));
        dRow.push(roadEst);
        tRow.push(durEst);
      }
    }
    distanceMatrixKm.push(dRow);
    durationMatrixMin.push(tRow);
  }
  return { distanceMatrixKm, durationMatrixMin };
}

class ORSClient {
  constructor() {
    this.dirCache = new Map();
    this.matCache = new Map();
    this.orsCooldownUntil = 0;
  }

  clearCache() {
    this.dirCache.clear();
    this.matCache.clear();
    this.orsCooldownUntil = 0;
  }

  roundCoords(coords) {
    return coords.map((c) => `${c[0].toFixed(4)},${c[1].toFixed(4)}`).join(";");
  }

  async getDirections(coords, profile = "driving-car", maxAlternatives = 3) {
    const key = `dir:${profile}:${maxAlternatives}:${this.roundCoords(coords)}`;
    const now = Date.now();
    const cached = this.dirCache.get(key);
    if (cached && now - cached.ts < settings.cacheTtlMs) {
      return {
        routes: cached.routes.map((r) => ({ ...r })),
        dataSource: cached.dataSource,
        warnings: [...cached.warnings],
      };
    }

    const warnings = [];
    if (!settings.orsApiKey || Date.now() < this.orsCooldownUntil) {
      if (settings.allowRouteFallback) {
        const routes = buildFallbackRoutes(coords, profile, maxAlternatives);
        warnings.push(
          settings.orsApiKey
            ? "OpenRouteService temporarily unavailable (cached cooldown); returning estimated_fallback routes."
            : "ORS_API_KEY is not configured; returning estimated_fallback routes using haversine distance with urban tortuosity factor (not live road routing)."
        );
        this.dirCache.set(key, { ts: now, routes, dataSource: "estimated_fallback", warnings });
        return { routes: routes.map((r) => ({ ...r })), dataSource: "estimated_fallback", warnings };
      }
      throw new Error("ORS_API_KEY is required when ALLOW_ROUTE_FALLBACK=false.");
    }

    const url = `${settings.orsBaseUrl.replace(/\/$/, "")}/v2/directions/${profile}/geojson`;
    const body = { coordinates: coords };
    if (coords.length === 2 && maxAlternatives > 1) {
      body.alternative_routes = {
        target_count: Math.min(maxAlternatives, 3),
        share_factor: 0.6,
        weight_factor: 1.6,
      };
    }

    try {
      const doPost = async (reqBody) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), settings.orsTimeoutMs);
        try {
          return await fetch(url, {
            method: "POST",
            headers: {
              Authorization: settings.orsApiKey,
              "Content-Type": "application/json",
              Accept: "application/geo+json,application/json",
            },
            body: JSON.stringify(reqBody),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }
      };

      let resp = await doPost(body);
      // If alternative_routes fails on short/constraint urban segments with HTTP 400, retry single route
      if (!resp.ok && resp.status === 400 && body.alternative_routes) {
        resp = await doPost({ coordinates: coords });
      }
      if (!resp.ok) {
        const err = new Error(`HTTP ${resp.status}`);
        err.httpStatus = resp.status;
        throw err;
      }
      const data = await resp.json();

      const routes = (data.features || []).map((feat, idx) => {
        const summary = feat?.properties?.summary || {};
        const legs = Array.isArray(feat?.properties?.segments)
          ? feat.properties.segments.map((seg, segIdx) => ({
              from_index: segIdx,
              to_index: segIdx + 1,
              distance_km: Number((Number(seg?.distance || 0) / 1000).toFixed(2)),
              duration_min: Number((Number(seg?.duration || 0) / 60).toFixed(1)),
            }))
          : undefined;
        return {
          route_id: `route-${idx + 1}`,
          rank: idx + 1,
          distance_km: Number((Number(summary.distance || 0) / 1000).toFixed(2)),
          duration_min: Number((Number(summary.duration || 0) / 60).toFixed(1)),
          waypoint_order: coords.length > 2 ? coords.slice(1, -1).map((_, i) => i) : [],
          legs,
          geometry: {
            type: "LineString",
            coordinates: feat?.geometry?.coordinates || coords,
          },
          summary:
            idx === 0 ? "OpenRouteService primary route" : `OpenRouteService alternative ${idx}`,
        };
      });

      routes.sort((a, b) => a.duration_min - b.duration_min || a.distance_km - b.distance_km);
      routes.forEach((r, i) => {
        r.rank = i + 1;
        r.route_id = `route-${i + 1}`;
      });

      this.dirCache.set(key, { ts: now, routes, dataSource: "openrouteservice", warnings });
      return { routes, dataSource: "openrouteservice", warnings };
    } catch (err) {
      if (!err.httpStatus || err.httpStatus >= 500 || [401, 403, 410, 429].includes(err.httpStatus)) {
        this.orsCooldownUntil = Date.now() + 300000;
      }
      if (settings.allowRouteFallback) {
        const routes = buildFallbackRoutes(coords, profile, maxAlternatives);
        warnings.push(
          `OpenRouteService directions request failed (${err.message}); returning estimated_fallback routes.`
        );
        this.dirCache.set(key, { ts: now, routes, dataSource: "estimated_fallback", warnings });
        return { routes: routes.map((r) => ({ ...r })), dataSource: "estimated_fallback", warnings };
      }
      throw err;
    }
  }

  async getMatrix(coords, profile = "driving-car", sources = null, destinations = null) {
    const key = `mat:${profile}:${JSON.stringify(sources)}:${JSON.stringify(destinations)}:${this.roundCoords(coords)}`;
    const now = Date.now();
    const cached = this.matCache.get(key);
    if (cached && now - cached.ts < settings.cacheTtlMs) {
      return {
        distanceMatrixKm: cached.distanceMatrixKm,
        durationMatrixMin: cached.durationMatrixMin,
        dataSource: cached.dataSource,
        warnings: [...cached.warnings],
      };
    }

    const warningsMatrix = [];
    if (!settings.orsApiKey || Date.now() < this.orsCooldownUntil) {
      if (settings.allowRouteFallback) {
        const { distanceMatrixKm, durationMatrixMin } = buildFallbackMatrix(
          coords,
          profile,
          sources,
          destinations
        );
        warningsMatrix.push(
          settings.orsApiKey
            ? "OpenRouteService temporarily unavailable (cached cooldown); returning estimated_fallback distance/duration matrix."
            : "ORS_API_KEY is not configured; returning estimated_fallback distance/duration matrix."
        );
        this.matCache.set(key, {
          ts: now,
          distanceMatrixKm,
          durationMatrixMin,
          dataSource: "estimated_fallback",
          warnings: warningsMatrix,
        });
        return {
          distanceMatrixKm,
          durationMatrixMin,
          dataSource: "estimated_fallback",
          warnings: warningsMatrix,
        };
      }
      throw new Error("ORS_API_KEY is required when ALLOW_ROUTE_FALLBACK=false.");
    }

    const url = `${settings.orsBaseUrl.replace(/\/$/, "")}/v2/matrix/${profile}`;
    const body = { locations: coords, metrics: ["distance", "duration"], units: "km" };
    if (sources != null) body.sources = sources;
    if (destinations != null) body.destinations = destinations;

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), settings.orsTimeoutMs);
      const resp = await fetch(url, {
        method: "POST",
        headers: { Authorization: settings.orsApiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        const err = new Error(`HTTP ${resp.status}`);
        err.httpStatus = resp.status;
        throw err;
      }
      const data = await resp.json();

      const distanceMatrixKm = (data.distances || []).map((row) =>
        row.map((v) => (v != null ? Number(Number(v).toFixed(3)) : null))
      );
      const durationMatrixMin = (data.durations || []).map((row) =>
        row.map((v) => (v != null ? Number((Number(v) / 60).toFixed(2)) : null))
      );
      this.matCache.set(key, {
        ts: now,
        distanceMatrixKm,
        durationMatrixMin,
        dataSource: "openrouteservice",
        warnings,
      });
      return {
        distanceMatrixKm,
        durationMatrixMin,
        dataSource: "openrouteservice",
        warnings,
      };
    } catch (err) {
      if (!err.httpStatus || err.httpStatus >= 500 || [401, 403, 410, 429].includes(err.httpStatus)) {
        this.orsCooldownUntil = Date.now() + 300000;
      }
      if (settings.allowRouteFallback) {
        const { distanceMatrixKm, durationMatrixMin } = buildFallbackMatrix(
          coords,
          profile,
          sources,
          destinations
        );
        const failWarnings = [
          `OpenRouteService matrix request failed (${err.message}); returning estimated_fallback matrix.`,
        ];
        this.matCache.set(key, {
          ts: now,
          distanceMatrixKm,
          durationMatrixMin,
          dataSource: "estimated_fallback",
          warnings: failWarnings,
        });
        return {
          distanceMatrixKm,
          durationMatrixMin,
          dataSource: "estimated_fallback",
          warnings: failWarnings,
        };
      }
      throw err;
    }
  }
}

export const orsClient = new ORSClient();

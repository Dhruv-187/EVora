import { settings } from "../config.js";

const FALLBACK_GAZETTEER = {
  "connaught place": [77.2167, 28.6315, "Connaught Place, New Delhi (fallback)"],
  "india gate": [77.2295, 28.6129, "India Gate, New Delhi (fallback)"],
  ito: [77.2412, 28.6279, "ITO, New Delhi (fallback)"],
  akshardham: [77.2773, 28.6127, "Akshardham, New Delhi (fallback)"],
  "mayur vihar": [77.2945, 28.6048, "Mayur Vihar, New Delhi (fallback)"],
  "noida sector 18": [77.3261, 28.5708, "Noida Sector 18, UP (fallback)"],
  "noida sector 62": [77.3649, 28.6279, "Noida Sector 62, UP (fallback)"],
  "gurugram cyber hub": [77.0889, 28.495, "Cyber Hub, Gurugram (fallback)"],
  "new delhi railway station": [77.2197, 28.6429, "New Delhi Railway Station (fallback)"],
  // Nagpur fleet hubs & charging corridors
  "apex central depot": [79.0882, 21.1498, "Apex Central Depot, Nagpur"],
  "nagpur central depot": [79.0882, 21.1498, "Nagpur Central Depot"],
  "sitabuldi": [79.084, 21.1484, "Sitabuldi Hub, Nagpur"],
  "mihan": [79.037, 21.0385, "MIHAN Logistics Park, Nagpur"],
  "manish nagar": [79.0748, 21.0842, "Manish Nagar Square, Nagpur"],
  "wardha road": [79.0655, 21.0706, "Wardha Road DC Plaza, Nagpur"],
  "airport south": [79.0655, 21.0706, "Airport South / Wardha Rd, Nagpur"],
  "hingna": [78.983, 21.1018, "Hingna MIDC, Nagpur"],
  "sadar": [79.085, 21.198, "Koradi Sadar Logistics Hub, Nagpur"],
  "kamptee": [79.18, 21.215, "Kamptee Logistics Hub, Nagpur"],
  "besa": [79.1135, 21.0825, "Besa Cold Chain Depot, Nagpur"],
  "civil lines": [79.0706, 21.1538, "Civil Lines Service Yard, Nagpur"],
};

export class GeocoderError extends Error {
  constructor(message) {
    super(message);
    this.name = "GeocoderError";
  }
}

class NominatimGeocoder {
  constructor() {
    this.cache = new Map();
  }

  lookupGazetteer(address, id = null) {
    const key = String(address).trim().toLowerCase();
    for (const [place, [lon, lat, label]] of Object.entries(FALLBACK_GAZETTEER)) {
      if (key.includes(place)) {
        return { id, lon, lat, label, source: "fallback_gazetteer" };
      }
    }
    return null;
  }

  async resolve(loc) {
    if (!loc || (loc.lat == null && !loc.address) || (loc.lon == null && !loc.address)) {
      throw new GeocoderError("Provide either (lat and lon) or a non-empty address.");
    }
    if (loc.lon != null && loc.lat != null) {
      return {
        resolved: {
          id: loc.id ?? null,
          lon: Number(loc.lon),
          lat: Number(loc.lat),
          label: loc.address?.trim() || `${Number(loc.lat).toFixed(5)}, ${Number(loc.lon).toFixed(5)}`,
          source: "provided_coords",
        },
        warnings: [],
      };
    }

    const rawAddr = String(loc.address).trim();
    const key = rawAddr.toLowerCase();
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached && now - cached.ts < settings.cacheTtlMs) {
      return { resolved: { ...cached.resolved, id: loc.id ?? null }, warnings: [] };
    }

    if (settings.allowRouteFallback) {
      const gazetteerHit = this.lookupGazetteer(rawAddr, loc.id ?? null);
      if (gazetteerHit) {
        return { resolved: gazetteerHit, warnings: [] };
      }
    }

    const url = new URL(`${settings.nominatimBaseUrl.replace(/\/$/, "")}/search`);
    url.searchParams.set("q", rawAddr);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "1");
    url.searchParams.set("countrycodes", "in");

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), settings.nominatimTimeoutMs);
      const resp = await fetch(url, {
        headers: {
          "User-Agent": settings.nominatimUserAgent,
          Accept: "application/json",
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const items = await resp.json();
      if (Array.isArray(items) && items.length > 0) {
        const first = items[0];
        const resolved = {
          id: loc.id ?? null,
          lon: Number(first.lon),
          lat: Number(first.lat),
          label: first.display_name || rawAddr,
          source: "nominatim",
        };
        this.cache.set(key, { ts: now, resolved });
        return { resolved, warnings: [] };
      }
    } catch (err) {
      if (settings.allowRouteFallback) {
        const hit = this.lookupGazetteer(rawAddr, loc.id ?? null);
        if (hit) {
          return {
            resolved: hit,
            warnings: [
              `Nominatim geocoding failed (${err.message}); used offline fallback gazetteer for '${rawAddr}'.`,
            ],
          };
        }
      }
      throw new GeocoderError(`Geocoding failed for '${rawAddr}': ${err.message}`);
    }

    if (settings.allowRouteFallback) {
      const hit = this.lookupGazetteer(rawAddr, loc.id ?? null);
      if (hit) {
        return {
          resolved: hit,
          warnings: [
            `Address '${rawAddr}' not returned by Nominatim; used offline fallback gazetteer.`,
          ],
        };
      }
    }
    throw new GeocoderError(`Could not geocode address: '${rawAddr}'`);
  }
}

export const geocoder = new NominatimGeocoder();

// Normalize Open Charge Map POI payloads into canonical VoltRoute charger objects.

const CONNECTOR_ALIASES = {
  "ccs (type 2)": "CCS2",
  "ccs type 2": "CCS2",
  ccs2: "CCS2",
  "ccs combo 2": "CCS2",
  "iec 62196-3 ccs": "CCS2",
  "ccs (type 1)": "CCS1",
  "ccs type 1": "CCS1",
  ccs1: "CCS1",
  "sae combo": "CCS1",
  "type 2 (socket only)": "Type2",
  "type 2 (tethered connector)": "Type2",
  "type 2": "Type2",
  type2: "Type2",
  mennekes: "Type2",
  "type 1 (j1772)": "Type1",
  "type 1": "Type1",
  type1: "Type1",
  j1772: "Type1",
  chademo: "CHAdeMO",
  "tesla (model s/x)": "NACS",
  "tesla (roadster)": "NACS",
  nacs: "NACS",
  "nacs / tesla": "NACS",
  j3400: "NACS",
  "gb/t dc": "GB/T",
  "gb/t ac": "GB/T",
  "gb/t": "GB/T",
  "bharat dc-001": "BharatDC001",
  "bharat ac-001": "BharatAC001",
};

const OCM_CONNECTION_ID_MAP = {
  1: "Type1",
  2: "CHAdeMO",
  25: "Type2",
  27: "NACS",
  32: "CCS1",
  33: "CCS2",
  1036: "Type2",
  1042: "GB/T",
};

const OCM_STATUS_ID_MAP = {
  50: "operational",
  75: "temporarily_unavailable",
  100: "temporarily_unavailable",
  150: "planned",
  200: "decommissioned",
  210: "temporarily_unavailable",
};

export function normalizeConnectorName(rawName, connectionTypeId = null) {
  if (connectionTypeId != null && OCM_CONNECTION_ID_MAP[connectionTypeId]) {
    return OCM_CONNECTION_ID_MAP[connectionTypeId];
  }
  if (!rawName) return "Unknown";
  const cleaned = String(rawName).trim().toLowerCase();
  if (CONNECTOR_ALIASES[cleaned]) return CONNECTOR_ALIASES[cleaned];
  for (const [alias, canonical] of Object.entries(CONNECTOR_ALIASES)) {
    if (cleaned.includes(alias)) return canonical;
  }
  return String(rawName).trim();
}

function inferCurrentType(conn, canonical) {
  const title = String(conn?.CurrentType?.Title || "").toUpperCase();
  if (title.includes("DC")) return "DC";
  if (title.includes("AC")) return "AC";
  if (["CCS1", "CCS2", "CHAdeMO", "BharatDC001"].includes(canonical)) return "DC";
  if (["Type1", "Type2", "BharatAC001"].includes(canonical)) return "AC";
  const kw = Number(conn?.PowerKW);
  if (Number.isFinite(kw) && kw >= 25) return "DC";
  return "unknown";
}

function mapOperationalStatus(statusType, statusTypeId = null) {
  const sid = statusTypeId != null ? statusTypeId : statusType?.ID;
  if (sid != null && OCM_STATUS_ID_MAP[sid]) return OCM_STATUS_ID_MAP[sid];
  if (statusType?.IsOperational === true) return "operational";
  if (statusType?.IsOperational === false) return "temporarily_unavailable";
  return "unknown";
}

function buildAddress(addr) {
  return [addr?.AddressLine1, addr?.Town, addr?.StateOrProvince, addr?.Postcode]
    .filter((p) => typeof p === "string" && p.trim())
    .map((p) => p.trim())
    .join(", ");
}

export function normalizeOcmPoi(poi, availabilitySource = "ocm_static_listing") {
  const addr = poi?.AddressInfo || {};
  const lat = addr.Latitude;
  const lon = addr.Longitude;
  if (lat == null || lon == null) return null;

  const rawConnections = Array.isArray(poi?.Connections) ? poi.Connections : [];
  const connectors = [];
  let maxPowerKw = 0;
  let totalPoints = 0;

  for (const conn of rawConnections) {
    const connTypeObj = conn?.ConnectionType || {};
    const connTypeId = conn?.ConnectionTypeID ?? connTypeObj?.ID ?? null;
    let rawTitle = connTypeObj?.Title || null;
    const canonical = normalizeConnectorName(rawTitle, connTypeId);
    if (!rawTitle) {
      rawTitle = canonical !== "Unknown" ? canonical : `OCM-ID-${connTypeId}`;
    }

    let powerKw = null;
    if (conn?.PowerKW != null && Number.isFinite(Number(conn.PowerKW))) {
      powerKw = Number(conn.PowerKW);
      maxPowerKw = Math.max(maxPowerKw, powerKw);
    }

    const quantity = Number(conn?.Quantity) >= 1 ? Math.trunc(Number(conn.Quantity)) : 1;
    totalPoints += quantity;

    connectors.push({
      type: canonical,
      raw_type: rawTitle,
      power_kw: powerKw,
      current_type: inferCurrentType(conn, canonical),
      quantity,
    });
  }

  if (totalPoints === 0) {
    const numPts = Number(poi?.NumberOfPoints);
    totalPoints = Number.isFinite(numPts) && numPts >= 1 ? Math.trunc(numPts) : 1;
  }

  const poiId = poi?.ID;
  const note =
    availabilitySource === "ocm_static_listing"
      ? "Operational status comes from Open Charge Map listing; live connector availability is not confirmed."
      : "Loaded from local cached OCM snapshot because live OCM data was unavailable; live connector availability is not confirmed.";

  return {
    id: `ocm-${poiId}`,
    name: addr.Title || `Charging Station ${poiId}`,
    operator: poi?.OperatorInfo?.Title || "Unknown Operator",
    address: buildAddress(addr),
    location: { lat: Number(lat), lon: Number(lon) },
    connectors,
    max_power_kw: Number(maxPowerKw.toFixed(2)),
    total_points: totalPoints,
    // Guardrail: static listings NEVER report confirmed live availability.
    operational_status: mapOperationalStatus(poi?.StatusType, poi?.StatusTypeID ?? null),
    live_availability_status: "unknown",
    available_connectors_live: null,
    availability_source: availabilitySource,
    availability_note: note,
    last_verified_at: poi?.DateLastStatusUpdate || poi?.DateLastVerified || null,
  };
}

export function filterCompatibleConnectors(charger, supportedConnectors, minPowerKw = null) {
  const allowed = new Set((supportedConnectors || []).map((c) => normalizeConnectorName(c)));
  return (charger.connectors || []).filter((conn) => {
    if (!allowed.has(conn.type)) return false;
    if (minPowerKw != null && (conn.power_kw == null || conn.power_kw < minPowerKw)) return false;
    return true;
  });
}

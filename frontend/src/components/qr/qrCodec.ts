export type ParsedEvoraQr =
  | { kind: "charger"; stationId: string; raw: string }
  | { kind: "parcel"; orderId: string; raw: string }
  | { kind: "invalid"; reason: string; raw: string };

const CHARGER_PATTERN = /^EVORA:CHARGER:([A-Z0-9-]+)$/;
const PARCEL_PATTERN = /^EVORA:(ORDER-[A-Z0-9-]+)$/;

/**
 * Strict allowlist parser for EVora QR codes. Rejects URLs, scripts, credentials, or arbitrary payloads.
 */
export function parseEvoraQr(rawValue: string): ParsedEvoraQr {
  const trimmed = rawValue.trim().toUpperCase();
  if (!trimmed) {
    return { kind: "invalid", reason: "Empty QR payload.", raw: rawValue };
  }
  const chargerMatch = CHARGER_PATTERN.exec(trimmed);
  if (chargerMatch) {
    return { kind: "charger", stationId: chargerMatch[1], raw: trimmed };
  }
  const parcelMatch = PARCEL_PATTERN.exec(trimmed);
  if (parcelMatch) {
    return { kind: "parcel", orderId: parcelMatch[1], raw: trimmed };
  }
  return {
    kind: "invalid",
    reason:
      "Unrecognized code format. Expected EVORA:CHARGER:<ID> (e.g. EVORA:CHARGER:CS-12) or EVORA:ORDER-1024.",
    raw: rawValue,
  };
}

import { orsClient } from "../../shared/services/orsClient.js";

export async function calculateChargerDetour({
  chargerStationId,
  origin,
  destination,
  charger,
  profile = "driving-car",
  includeGeometry = true,
  initialWarnings = [],
}) {
  const warnings = [...initialWarnings];

  const [baseRes, leg1Res, leg2Res] = await Promise.all([
    orsClient.getDirections([[origin.lon, origin.lat], [destination.lon, destination.lat]], profile, 1),
    orsClient.getDirections([[origin.lon, origin.lat], [charger.lon, charger.lat]], profile, 1),
    orsClient.getDirections([[charger.lon, charger.lat], [destination.lon, destination.lat]], profile, 1),
  ]);

  for (const w of [...baseRes.warnings, ...leg1Res.warnings, ...leg2Res.warnings]) {
    if (!warnings.includes(w)) warnings.push(w);
  }

  const baseline = baseRes.routes[0];
  const leg1 = leg1Res.routes[0];
  const leg2 = leg2Res.routes[0];

  const detourTotalKm = Number((leg1.distance_km + leg2.distance_km).toFixed(2));
  const detourTotalMin = Number((leg1.duration_min + leg2.duration_min).toFixed(1));
  const extraKm = Number(Math.max(0, detourTotalKm - baseline.distance_km).toFixed(2));
  const extraMin = Number(Math.max(0, detourTotalMin - baseline.duration_min).toFixed(1));

  const detourGeometry = includeGeometry
    ? {
        type: "LineString",
        coordinates: [
          ...leg1.geometry.coordinates,
          ...leg2.geometry.coordinates.slice(1),
        ],
      }
    : null;

  const sources = new Set([baseRes.dataSource, leg1Res.dataSource, leg2Res.dataSource]);
  const dataSource =
    sources.size === 1 && sources.has("openrouteservice")
      ? "openrouteservice"
      : "estimated_fallback";

  return {
    charger_station_id: chargerStationId,
    origin_resolved: origin,
    destination_resolved: destination,
    charger_resolved: charger,
    profile,
    data_source: dataSource,
    baseline_distance_km: baseline.distance_km,
    baseline_duration_min: baseline.duration_min,
    detour_total_distance_km: detourTotalKm,
    detour_total_duration_min: detourTotalMin,
    extra_distance_km: extraKm,
    extra_duration_min: extraMin,
    leg_to_charger: { distance_km: leg1.distance_km, duration_min: leg1.duration_min },
    leg_from_charger: { distance_km: leg2.distance_km, duration_min: leg2.duration_min },
    detour_geometry: detourGeometry,
    warnings,
  };
}

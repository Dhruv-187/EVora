// Pure-JS local metric spatial corridor matcher (replaces Shapely LineString projection).

const KM_PER_DEG_LAT = 111.32;

function kmPerDegLon(latDeg) {
  return Math.max(KM_PER_DEG_LAT * Math.cos((latDeg * Math.PI) / 180), 1e-6);
}

export function routeBboxWithBuffer(coords, corridorKm) {
  const lons = coords.map((c) => c[0]);
  const lats = coords.map((c) => c[1]);
  const meanLat = lats.reduce((s, v) => s + v, 0) / lats.length;

  const padLat = corridorKm / KM_PER_DEG_LAT;
  const padLon = corridorKm / kmPerDegLon(meanLat);
  return [
    Math.min(...lons) - padLon,
    Math.min(...lats) - padLat,
    Math.max(...lons) + padLon,
    Math.max(...lats) + padLat,
  ];
}

function projectPointToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return { dist: Math.hypot(px - ax, py - ay), along: 0, segLen: 0 };
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const segLen = Math.sqrt(lenSq);
  return {
    dist: Math.hypot(px - cx, py - cy),
    along: t * segLen,
    segLen,
  };
}

export function matchChargersAlongRoute(coords, chargers, corridorKm) {
  const meanLon = coords.reduce((s, c) => s + c[0], 0) / coords.length;
  const meanLat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
  const kx = kmPerDegLon(meanLat);
  const ky = KM_PER_DEG_LAT;

  const project = (lon, lat) => [(lon - meanLon) * kx, (lat - meanLat) * ky];
  const linePts = coords.map((c) => project(c[0], c[1]));

  const cumulative = [0];
  for (let i = 0; i < linePts.length - 1; i++) {
    const [ax, ay] = linePts[i];
    const [bx, by] = linePts[i + 1];
    cumulative.push(cumulative[i] + Math.hypot(bx - ax, by - ay));
  }
  const routeLengthKm = Number(cumulative[cumulative.length - 1].toFixed(3));

  const matches = [];
  for (const charger of chargers) {
    const [px, py] = project(charger.location.lon, charger.location.lat);
    let bestDist = Infinity;
    let bestAlong = 0;

    for (let i = 0; i < linePts.length - 1; i++) {
      const [ax, ay] = linePts[i];
      const [bx, by] = linePts[i + 1];
      const res = projectPointToSegment(px, py, ax, ay, bx, by);
      if (res.dist < bestDist) {
        bestDist = res.dist;
        bestAlong = cumulative[i] + res.along;
      }
    }

    if (bestDist <= corridorKm) {
      matches.push({
        charger,
        distance_from_route_km: Number(bestDist.toFixed(3)),
        distance_along_route_km: Number(bestAlong.toFixed(3)),
      });
    }
  }

  matches.sort(
    (a, b) =>
      a.distance_along_route_km - b.distance_along_route_km ||
      a.distance_from_route_km - b.distance_from_route_km
  );

  return { routeLengthKm, matches };
}

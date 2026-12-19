// Pure-JS multi-stop delivery ordering over pairwise route matrices (replaces NetworkX).

export function computeTspStopOrder(
  locations,
  distanceMatrixKm,
  durationMatrixMin,
  fixedEnd = false
) {
  const n = locations.length;
  if (n < 2 || distanceMatrixKm.length !== n || durationMatrixMin.length !== n) {
    return null;
  }

  let order;
  let algorithm;

  if (n === 2) {
    order = [0, 1];
    algorithm = "direct";
  } else {
    const endIdx = fixedEnd ? n - 1 : null;
    const unvisited = [];
    for (let i = 1; i < n; i++) {
      if (i !== endIdx) unvisited.push(i);
    }
    order = [0];
    let current = 0;

    while (unvisited.length > 0) {
      let bestPos = 0;
      let bestWeight = Infinity;
      for (let pos = 0; pos < unvisited.length; pos++) {
        const candidate = unvisited[pos];
        const w = durationMatrixMin[current]?.[candidate];
        if (w != null && w < bestWeight) {
          bestWeight = w;
          bestPos = pos;
        }
      }
      const [next] = unvisited.splice(bestPos, 1);
      order.push(next);
      current = next;
    }
    if (endIdx != null) order.push(endIdx);
    algorithm = fixedEnd ? "nearest_neighbor_fixed_end" : "nearest_neighbor_open_tour";
  }

  let totalKm = 0;
  let totalMin = 0;
  for (let i = 0; i < order.length - 1; i++) {
    const u = order[i];
    const v = order[i + 1];
    totalKm += Number(distanceMatrixKm[u]?.[v] || 0);
    totalMin += Number(durationMatrixMin[u]?.[v] || 0);
  }

  return {
    order_indices: order,
    order_ids: order.map((idx) => locations[idx]?.id || `loc-${idx}`),
    total_distance_km: Number(totalKm.toFixed(2)),
    total_duration_min: Number(totalMin.toFixed(1)),
    algorithm,
  };
}

// Primary and backup charging station ranking with operator diversity.

export function scoreStation({
  charger,
  distanceFromRouteKm,
  corridorKm,
  effectivePowerKw,
  compatibleConnectors,
}) {
  const proximityRatio = Math.max(0, 1 - distanceFromRouteKm / Math.max(corridorKm, 0.1));
  const proximityPts = 35 * proximityRatio;
  const powerPts = 30 * Math.min(effectivePowerKw / 120, 1);

  const statusMap = {
    operational: 20,
    unknown: 10,
    planned: 4,
    temporarily_unavailable: 0,
    decommissioned: 0,
  };
  let opPts = statusMap[charger.operational_status] ?? 8;

  let livePts = 0;
  if (charger.availability_source === "ocpi_live") {
    if (charger.live_availability_status === "available") livePts = 10;
    else if (charger.live_availability_status === "occupied") livePts = 3;
    else if (charger.live_availability_status === "out_of_service") {
      opPts = 0;
      livePts = 0;
    }
  }

  const compatBays = compatibleConnectors.reduce((s, c) => s + (c.quantity || 1), 0);
  const redundancyPts = 5 * Math.min(compatBays / 2, 1);

  return Number(
    Math.min(100, proximityPts + powerPts + opPts + livePts + redundancyPts).toFixed(2)
  );
}

export function selectPrimaryAndBackups(rankedCandidates, maxBackups) {
  if (!rankedCandidates.length) return { primary: null, backups: [] };
  const byScore = [...rankedCandidates].sort((a, b) => b.role_score - a.role_score);
  const primary = byScore[0];
  if (maxBackups <= 0 || byScore.length === 1) return { primary, backups: [] };

  const remaining = byScore.slice(1).sort((a, b) => {
    const scoreA = a.role_score + (a.charger.operator !== primary.charger.operator ? 10 : 0);
    const scoreB = b.role_score + (b.charger.operator !== primary.charger.operator ? 10 : 0);
    return scoreB - scoreA;
  });

  return { primary, backups: remaining.slice(0, maxBackups) };
}

import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { geoJsonToLeaflet } from "../api/routing";
import { NAGPUR_DEPOT } from "../data/nagpurFixtures";
import type { ChargerStation, DemoVehicle } from "../types/voltguard";

export interface NagpurMapProps {
  vehicles?: DemoVehicle[];
  chargers?: ChargerStation[];
  selectedVehicleId?: string;
  selectedStationId?: string | null;
  highlightVehicleId?: string | null;
  recommendedBackupStationIds?: string[];
  stationLabelMode?: "id" | "name";
  depotLocation?: { lat: number; lon: number; label: string } | null;
  destinationLocation?: { lat: number; lon: number; label: string } | null;
  simulatedVehiclePosition?: {
    lat: number;
    lon: number;
    vehicleId: string;
    socPct: number;
    statusLabel: string;
  } | null;
  fitBoundsPoints?: [number, number][]; // [lat, lon][]
  fitBoundsKey?: string;
  onSelectVehicle?: (id: string) => void;
  onSelectStation?: (id: string) => void;
  primaryRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  altRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  disruptedRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  routeIsEstimated?: boolean;
  showAllVehicleRoutes?: boolean;
  darkMode?: boolean;
  heightClassName?: string;
  showRangeRingForSelected?: boolean;
  ocmSourceSummary?: string;
  ocmFetchedAtIst?: string | null;
}

interface ChargerCluster {
  key: string;
  lat: number;
  lon: number;
  items: ChargerStation[];
}

function makeVehicleIcon(v: DemoVehicle, isSelected: boolean, isHighlighted = false) {
  const color =
    v.risk === "Critical" || isHighlighted
      ? "#b42318"
      : v.status === "Charging"
      ? "#7c3aed"
      : v.risk === "Moderate" || (v.risk as string) === "High"
      ? "#b45309"
      : "#08776d";
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [88, 30],
    iconAnchor: [44, 15],
    html: `<div style="display:inline-flex;align-items:center;gap:4px;background:${
      isSelected || isHighlighted ? color : "#ffffff"
    };color:${
      isSelected || isHighlighted ? "#ffffff" : "#102430"
    };border:2px solid ${color};border-radius:999px;padding:2px 7px;font-size:11px;font-weight:700;box-shadow:${
      isHighlighted ? "0 0 0 4px rgba(180,35,24,0.28)" : "0 2px 5px rgba(16,36,48,0.16)"
    };white-space:nowrap;">
      <span>${v.vehicle_id}</span>
      <span style="opacity:${isSelected || isHighlighted ? 0.92 : 0.75};font-weight:600">${v.soc_pct}%</span>
    </div>`,
  });
}

function shortStationTitle(c: ChargerStation, mode: "id" | "name"): string {
  if (mode === "id") return c.id;
  const clean = c.name.replace(/^CS-\d+\s*·\s*/i, "").trim();
  return clean.length > 20 ? `${clean.slice(0, 18)}…` : clean;
}

function makeStationIcon(
  c: ChargerStation,
  isSelected: boolean,
  isRecommendedBackup: boolean,
  labelMode: "id" | "name"
) {
  const isReportedDown = c.driver_reported_status === "unavailable";
  const isReportedQueue = c.driver_reported_status === "queue_delay";
  const isOffline =
    isReportedDown || c.is_offline_simulated || c.operational_status !== "operational";
  const isLiveOcpi = c.availability_source === "ocpi_live";

  const border = isOffline
    ? "#b42318"
    : isReportedQueue
    ? "#b45309"
    : isRecommendedBackup
    ? "#087568"
    : isLiveOcpi
    ? "#08776d"
    : "#526775"; // Neutral slate for unverified static OCM/demo listings

  const bg = isOffline
    ? "#fef2f2"
    : isReportedQueue
    ? "#fff4e5"
    : isRecommendedBackup || isSelected
    ? "#eaf6f3"
    : "#ffffff";

  const fg = isOffline
    ? "#b42318"
    : isReportedQueue
    ? "#8d4514"
    : isRecommendedBackup
    ? "#087568"
    : "#102430";

  const text = shortStationTitle(c, labelMode);
  const badge = isReportedDown
    ? " REPORTED DOWN"
    : isOffline
    ? " OFFLINE"
    : isReportedQueue
    ? ` QUEUE +${c.driver_reported_queue_min ?? 25}m`
    : isRecommendedBackup
    ? " REACHABLE BACKUP"
    : "";

  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [148, 28],
    iconAnchor: [74, 14],
    html: `<div style="display:inline-flex;align-items:center;gap:4px;background:${bg};color:${fg};border:${
      isOffline || isRecommendedBackup || isReportedQueue ? "2px" : "1.5px"
    } solid ${border};border-radius:6px;padding:2px 6px;font-size:10px;font-weight:700;box-shadow:0 1px 3px rgba(16,36,48,0.14);white-space:nowrap;">
      <span style="color:${border}">⚡</span>
      <span>${text}${badge}</span>
    </div>`,
  });
}

function makeClusterIcon(cluster: ChargerCluster) {
  const hasIncident = cluster.items.some(
    (c) =>
      c.driver_reported_status === "unavailable" ||
      c.is_offline_simulated ||
      c.operational_status !== "operational"
  );
  const bg = hasIncident ? "#fef2f2" : "#ffffff";
  const border = hasIncident ? "#b42318" : "#526775";
  const fg = hasIncident ? "#b42318" : "#102430";
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [100, 28],
    iconAnchor: [50, 14],
    html: `<div style="display:inline-flex;align-items:center;gap:4px;background:${bg};color:${fg};border:2px solid ${border};border-radius:999px;padding:2px 8px;font-size:11px;font-weight:700;box-shadow:0 1px 4px rgba(16,36,48,0.18);white-space:nowrap;">
      <span>⚡ ${cluster.items.length} stations</span>
    </div>`,
  });
}

function makeEndpointIcon(label: string, accent: string, symbol: string) {
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [128, 28],
    iconAnchor: [64, 14],
    html: `<div style="display:inline-flex;align-items:center;gap:4px;background:#0f1f2b;color:#f2f6fa;border:1.5px solid ${accent};border-radius:6px;padding:2px 7px;font-size:10px;font-weight:700;box-shadow:0 2px 5px rgba(16,36,48,0.2);white-space:nowrap;">
      <span style="color:${accent}">${symbol}</span>
      <span>${label}</span>
    </div>`,
  });
}

function makeSimulatedMoverIcon(vehicleId: string, socPct: number) {
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [120, 32],
    iconAnchor: [60, 16],
    html: `<div style="display:inline-flex;align-items:center;gap:5px;background:#08776d;color:#ffffff;border:2px solid #ffffff;border-radius:999px;padding:3px 9px;font-size:11px;font-weight:700;box-shadow:0 0 0 4px rgba(8,119,109,0.26), 0 3px 8px rgba(16,36,48,0.28);white-space:nowrap;">
      <span>● ${vehicleId}</span>
      <span style="background:rgba(255,255,255,0.2);border-radius:99px;padding:0 5px;">${socPct}%</span>
    </div>`,
  });
}

function MapFitController({ points, fitKey }: { points?: [number, number][]; fitKey?: string }) {
  const map = useMap();
  const lastFitKeyRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!points || points.length < 2) return;
    const effectiveKey = fitKey ?? `${points.length}-${points[0][0].toFixed(3)}`;
    if (lastFitKeyRef.current === effectiveKey) return;
    lastFitKeyRef.current = effectiveKey;
    const bounds = L.latLngBounds(points);
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13 });
    }
  }, [map, points, fitKey]);
  return null;
}

function ZoomTracker({ onZoom }: { onZoom: (z: number) => void }) {
  useMapEvents({
    zoomend(e) {
      onZoom(e.target.getZoom());
    },
  });
  return null;
}

function clusterChargers(stations: ChargerStation[], zoom: number): ChargerCluster[] {
  // Collapse close markers at city/regional zoom while expanding individually once zoomed in >=13
  if (zoom >= 13) {
    return stations.map((c) => ({
      key: c.id,
      lat: c.location.lat,
      lon: c.location.lon,
      items: [c],
    }));
  }
  const gridDeg = zoom <= 10 ? 0.06 : zoom === 11 ? 0.025 : 0.012;
  const buckets = new Map<string, ChargerStation[]>();
  for (const c of stations) {
    const kLat = Math.round(c.location.lat / gridDeg);
    const kLon = Math.round(c.location.lon / gridDeg);
    const key = `${kLat}:${kLon}`;
    const arr = buckets.get(key) ?? [];
    arr.push(c);
    buckets.set(key, arr);
  }
  const result: ChargerCluster[] = [];
  for (const [key, items] of buckets.entries()) {
    const lat = items.reduce((s, x) => s + x.location.lat, 0) / items.length;
    const lon = items.reduce((s, x) => s + x.location.lon, 0) / items.length;
    result.push({ key: items.length === 1 ? items[0].id : `cluster-${key}`, lat, lon, items });
  }
  return result;
}

export function NagpurMap({
  vehicles = [],
  chargers = [],
  selectedVehicleId,
  selectedStationId,
  highlightVehicleId = null,
  recommendedBackupStationIds = [],
  stationLabelMode = "id",
  depotLocation = null,
  destinationLocation = null,
  simulatedVehiclePosition = null,
  fitBoundsPoints,
  fitBoundsKey,
  onSelectVehicle,
  onSelectStation,
  primaryRouteGeoJson,
  altRouteGeoJson,
  disruptedRouteGeoJson,
  routeIsEstimated = true,
  showAllVehicleRoutes = true,
  darkMode = false,
  heightClassName = "h-[480px]",
  ocmSourceSummary,
  ocmFetchedAtIst,
}: NagpurMapProps) {
  const [zoom, setZoom] = useState<number>(12);
  const [showFleetLayer, setShowFleetLayer] = useState(true);
  const [showChargersLayer, setShowChargersLayer] = useState(true);
  const [showRouteLayer, setShowRouteLayer] = useState(true);
  const [showIncidentsLayer, setShowIncidentsLayer] = useState(true);
  const [tileOffline, setTileOffline] = useState(false);

  const prefersReducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // Dedupe chargers strictly by provider/station id before clustering
  const dedupedChargers = useMemo(() => {
    const seen = new Set<string>();
    return chargers.filter((c) => {
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      const isIncident =
        c.driver_reported_status === "unavailable" ||
        c.driver_reported_status === "queue_delay" ||
        c.is_offline_simulated ||
        c.operational_status !== "operational";
      if (isIncident) return showIncidentsLayer || showChargersLayer;
      return showChargersLayer;
    });
  }, [chargers, showChargersLayer, showIncidentsLayer]);

  const chargerClusters = useMemo(
    () => clusterChargers(dedupedChargers, zoom),
    [dedupedChargers, zoom]
  );

  // Separate counts cleanly: actual OCM listings vs synthetic demo fixtures
  const ocmCount = useMemo(
    () => dedupedChargers.filter((c) => c.id.startsWith("ocm-")).length,
    [dedupedChargers]
  );
  const fixtureCount = useMemo(
    () => dedupedChargers.filter((c) => !c.id.startsWith("ocm-")).length,
    [dedupedChargers]
  );

  // Convert GeoJSON [lon, lat] -> Leaflet [lat, lon] strictly once per polyline
  const primaryLatLng = useMemo(
    () => geoJsonToLeaflet(primaryRouteGeoJson),
    [primaryRouteGeoJson]
  );
  const altLatLng = useMemo(() => geoJsonToLeaflet(altRouteGeoJson), [altRouteGeoJson]);
  const disruptedLatLng = useMemo(
    () => geoJsonToLeaflet(disruptedRouteGeoJson),
    [disruptedRouteGeoJson]
  );

  return (
    <div className="space-y-1.5">
      <div
        className={`relative isolate z-[1] w-full overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] ${
          darkMode ? "evora-dark-map" : "evora-light-map"
        } ${heightClassName}`}
      >
        {/* Map Layer Controls (isolated inside map stacking context) */}
        <div
          aria-label="Map layer controls"
          className="absolute right-2 top-2 z-[450] flex flex-wrap gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-white/95 p-1 text-[11px] font-semibold shadow-sm"
        >
          {[
            { label: "Fleet", active: showFleetLayer, toggle: () => setShowFleetLayer((x) => !x) },
            { label: "Chargers", active: showChargersLayer, toggle: () => setShowChargersLayer((x) => !x) },
            { label: "Selected route", active: showRouteLayer, toggle: () => setShowRouteLayer((x) => !x) },
            { label: "Incidents", active: showIncidentsLayer, toggle: () => setShowIncidentsLayer((x) => !x) },
          ].map((l) => (
            <button
              key={l.label}
              type="button"
              onClick={l.toggle}
              aria-pressed={l.active}
              className={`rounded-[5px] px-2 py-1 transition-colors ${
                l.active
                  ? "bg-[var(--brand-action)] text-white"
                  : "bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>

        <MapContainer
          center={[21.105, 79.062]}
          zoom={12}
          scrollWheelZoom={true}
          className="h-full w-full"
        >
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            eventHandlers={{
              tileerror: () => setTileOffline(true),
            }}
          />
          <ZoomTracker onZoom={setZoom} />
          <MapFitController points={fitBoundsPoints} fitKey={fitBoundsKey} />

          {/* Depot Marker */}
          <Marker
            position={[
              depotLocation?.lat ?? NAGPUR_DEPOT.lat,
              depotLocation?.lon ?? NAGPUR_DEPOT.lon,
            ]}
            icon={makeEndpointIcon(depotLocation?.label ?? "APEX DEPOT", "#45c5b4", "■")}
          >
            <Popup>
              <div className="text-[12px]">
                <strong>{depotLocation?.label ?? NAGPUR_DEPOT.name}</strong>
                <div>Origin Depot Hub · Nagpur</div>
              </div>
            </Popup>
          </Marker>

          {/* Destination Marker */}
          {destinationLocation && (
            <Marker
              position={[destinationLocation.lat, destinationLocation.lon]}
              icon={makeEndpointIcon(destinationLocation.label, "#d97706", "◆")}
            >
              <Popup>
                <div className="text-[12px]">
                  <strong>{destinationLocation.label}</strong>
                  <div>Delivery Destination · Nagpur</div>
                </div>
              </Popup>
            </Marker>
          )}

          {/* Selected / Fleet Route Polylines */}
          {showRouteLayer &&
            showAllVehicleRoutes &&
            vehicles.map((v) => {
              if (!v.route_coords?.length) return null;
              const pts = geoJsonToLeaflet(v.route_coords);
              const isSel = v.vehicle_id === selectedVehicleId;
              return (
                <Polyline
                  key={`route-${v.vehicle_id}`}
                  positions={pts}
                  pathOptions={{
                    color:
                      v.risk === "Critical"
                        ? "#b42318"
                        : isSel
                        ? "#08776d"
                        : "#64748b",
                    weight: isSel ? 4.5 : 2,
                    opacity: isSel ? 0.92 : 0.32,
                    dashArray: routeIsEstimated || v.risk === "Critical" ? "6 5" : undefined,
                  }}
                />
              );
            })}

          {showRouteLayer && disruptedLatLng.length >= 2 && (
            <Polyline
              positions={disruptedLatLng}
              pathOptions={{ color: "#b42318", weight: 3.5, dashArray: "6 6", opacity: 0.85 }}
            />
          )}
          {showRouteLayer && altLatLng.length >= 2 && (
            <Polyline
              positions={altLatLng}
              pathOptions={{ color: "#7c3aed", weight: 3, dashArray: "5 5", opacity: 0.7 }}
            />
          )}
          {showRouteLayer && primaryLatLng.length >= 2 && (
            <Polyline
              positions={primaryLatLng}
              pathOptions={{
                color: "#08776d",
                weight: 4.5,
                opacity: 0.95,
                dashArray: routeIsEstimated ? "7 5" : undefined,
              }}
            />
          )}

          {/* Clustered or Individual Chargers */}
          {chargerClusters.map((cluster) => {
            if (cluster.items.length === 1) {
              const c = cluster.items[0];
              const isBackup = recommendedBackupStationIds.includes(c.id);
              const isOcmReal = c.id.startsWith("ocm-");
              return (
                <Marker
                  key={c.id}
                  position={[c.location.lat, c.location.lon]}
                  icon={makeStationIcon(
                    c,
                    c.id === selectedStationId,
                    isBackup,
                    stationLabelMode
                  )}
                  eventHandlers={{
                    click: () => onSelectStation?.(c.id),
                  }}
                >
                  <Popup>
                    <div className="min-w-[190px] text-[12px]">
                      <div className="font-semibold text-[#102430]">{c.name}</div>
                      <div className="text-[#526775]">
                        {c.operator} · {c.address || "Nagpur Corridor"}
                      </div>
                      <div className="mt-1">
                        Power: <strong>{c.max_power_kw} kW</strong> ·{" "}
                        {c.connectors.map((x) => x.type).join(", ")}
                      </div>
                      <div className="mt-1 text-[11px] font-medium text-[#526775]">
                        {c.driver_reported_status === "unavailable"
                          ? `Driver-reported unavailable · simulated (${c.driver_reported_at_ist ?? "recent"})`
                          : c.driver_reported_status === "queue_delay"
                          ? `Driver-reported queue delay (+${c.driver_reported_queue_min ?? 25} min)`
                          : c.is_offline_simulated
                          ? "Simulated Outage (Offline in scenario only)"
                          : isBackup
                          ? "Reachable backup stop (per-stop reserve checked)"
                          : c.availability_source === "ocpi_live"
                          ? "Live OCPI availability verified"
                          : isOcmReal
                          ? "Actual OCM directory POI · Live bay status unverified"
                          : "Synthetic demo fixture · Live bay status unverified"}
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            }

            return (
              <Marker
                key={cluster.key}
                position={[cluster.lat, cluster.lon]}
                icon={makeClusterIcon(cluster)}
              >
                <Popup>
                  <div className="min-w-[200px] space-y-1.5 text-[12px]">
                    <div className="font-semibold text-[#102430]">
                      {cluster.items.length} nearby stations (zoom in to separate)
                    </div>
                    {cluster.items.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => onSelectStation?.(st.id)}
                        className="flex w-full items-center justify-between rounded bg-[#f8fafc] px-2 py-1 text-left text-[11px] hover:bg-[#eaf6f3]"
                      >
                        <span className="font-medium text-[#102430]">{st.name}</span>
                        <span className="text-[#526775]">{st.max_power_kw} kW</span>
                      </button>
                    ))}
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {/* Fleet Vehicle Markers */}
          {showFleetLayer &&
            vehicles.map((v, idx) => (
              <Marker
                key={v.vehicle_id}
                position={[v.location.lat + idx * 0.00025, v.location.lon + idx * 0.00025]}
                zIndexOffset={v.vehicle_id === selectedVehicleId ? 650 : 450}
                icon={makeVehicleIcon(
                  v,
                  v.vehicle_id === selectedVehicleId,
                  v.vehicle_id === highlightVehicleId
                )}
                eventHandlers={{
                  click: () => onSelectVehicle?.(v.vehicle_id),
                }}
              >
                <Popup>
                  <div className="min-w-[170px] text-[12px]">
                    <div className="font-semibold text-[#102430]">
                      {v.vehicle_id} · {v.model}
                    </div>
                    <div className="text-[#526775]">Driver: {v.driver}</div>
                    <div className="mt-1 tabular-nums">
                      SOC: <strong>{v.soc_pct}%</strong> · {v.current_assignment}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#526775]">
                      Simulated scenario position · SOH: Not measured
                    </div>
                  </div>
                </Popup>
              </Marker>
            ))}

          {/* Animated Replay Vehicle Marker (strictly when active and reduced-motion allowed) */}
          {simulatedVehiclePosition && !prefersReducedMotion && (
            <Marker
              position={[simulatedVehiclePosition.lat, simulatedVehiclePosition.lon]}
              icon={makeSimulatedMoverIcon(
                simulatedVehiclePosition.vehicleId,
                simulatedVehiclePosition.socPct
              )}
              zIndexOffset={1000}
            >
              <Popup>
                <div className="min-w-[180px] text-[12px]">
                  <div className="font-semibold text-[#08776d]">
                    Simulated Replay ({simulatedVehiclePosition.vehicleId})
                  </div>
                  <div className="mt-0.5">
                    Est. Battery SOC: <strong>{simulatedVehiclePosition.socPct}%</strong>
                  </div>
                  <div className="text-[11px] text-[#526775]">
                    {simulatedVehiclePosition.statusLabel}
                  </div>
                </div>
              </Popup>
            </Marker>
          )}
        </MapContainer>

        {tileOffline && (
          <div className="absolute bottom-2 left-2 z-[500] rounded-[6px] border border-[#f3d19e] bg-[var(--status-warning-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-warning-text)]">
            Map tiles partially offline — station &amp; route overlays remain interactive below.
          </div>
        )}
      </div>

      {/* Transparent Map Coverage & Source Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
        <span>
          Stations displayed: <strong>{ocmCount} actual OCM</strong> +{" "}
          <strong>{fixtureCount} demo corridor fixtures</strong>
          {ocmFetchedAtIst ? ` · Fetched ${ocmFetchedAtIst} IST` : ""}
        </span>
        <span>
          {ocmSourceSummary || "Static directory listings (incomplete coverage; OCPI live bay feed unverified)"} ·{" "}
          {routeIsEstimated ? "Dashed line: Estimated geometry" : "Solid line: Routed geometry"}
        </span>
      </div>
    </div>
  );
}

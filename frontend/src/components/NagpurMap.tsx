import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { geoJsonToLeaflet } from "../api/routing";
import { NAGPUR_DEPOT } from "../data/nagpurFixtures";
import type { ChargerStation, DemoVehicle } from "../types/voltguard";
import {
  type RouteEventMarker,
  type RouteSegmentState,
  type RouteTrailSegment,
  type VehicleTrackingPoint,
  sanitizeRouteCoords,
  shortestAngleDelta,
} from "../utils/pathReplay";

export interface GhostComparisonRoute {
  id: string;
  label: string;
  coords: [number, number][]; // GeoJSON [lon, lat]
  color?: string;
}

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
  simulatedVehiclePosition?: VehicleTrackingPoint | null;
  fitBoundsPoints?: [number, number][]; // [lat, lon][]
  fitBoundsKey?: string;
  onSelectVehicle?: (id: string) => void;
  onSelectStation?: (id: string) => void;
  primaryRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  altRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  disruptedRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  remainingRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  traveledSegmentsGeoJson?: RouteTrailSegment[];
  ghostComparisonRoutes?: GhostComparisonRoute[];
  showComparisonLayer?: boolean;
  routeEventMarkers?: RouteEventMarker[];
  selectedEventId?: string | null;
  onSelectEvent?: (id: string | null) => void;
  followVehicle?: boolean;
  onFollowVehicleInterrupted?: () => void;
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

function getVehicleStateColor(pos: Pick<VehicleTrackingPoint, "isCharging" | "risk">): string {
  if (pos.isCharging) return "#7C3AED";
  if (pos.risk === "Critical") return "#B42318";
  if (pos.risk === "Moderate") return "#B45309";
  return "#08776D";
}

function getSegmentColor(state: RouteSegmentState): string {
  if (state === "breach") return "#B42318";
  if (state === "charging_reroute") return "#7C3AED";
  return "#08776D";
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
  labelMode: "id" | "name",
  showFullLabel: boolean
) {
  const isReportedDown = c.driver_reported_status === "unavailable";
  const isReportedQueue = c.driver_reported_status === "queue_delay";
  const isOffline =
    isReportedDown || c.is_offline_simulated || c.operational_status !== "operational";
  const isLiveOcpi = c.availability_source === "ocpi_live";

  const border = isOffline
    ? "#d92d20"
    : isReportedQueue
    ? "#f79009"
    : isRecommendedBackup
    ? "#087f7b"
    : isLiveOcpi
    ? "#087f7b"
    : "#5b6b78";

  const bg = isOffline
    ? "#fef3f2"
    : isReportedQueue
    ? "#fffaeb"
    : isRecommendedBackup || isSelected
    ? "#eaf6f3"
    : "#ffffff";

  const fg = isOffline
    ? "#b42318"
    : isReportedQueue
    ? "#92400e"
    : isRecommendedBackup
    ? "#087f7b"
    : "#0f1f2b";

  const forceExpand =
    showFullLabel || isSelected || isRecommendedBackup || isReportedDown || isReportedQueue || isOffline;

  if (!forceExpand) {
    return L.divIcon({
      className: "custom-map-pin",
      iconSize: [26, 26],
      iconAnchor: [13, 13],
      html: `<div title="${c.name}" style="display:flex;align-items:center;justify-content:center;width:26px;height:26px;background:${bg};color:${border};border:1.5px solid ${border};border-radius:999px;font-size:12px;font-weight:700;box-shadow:0 1px 4px rgba(15,31,43,0.18);">⚡</div>`,
    });
  }

  const text = shortStationTitle(c, labelMode);
  const badge = isReportedDown
    ? " DOWN"
    : isOffline
    ? " OFFLINE"
    : isReportedQueue
    ? ` +${c.driver_reported_queue_min ?? 25}m`
    : isRecommendedBackup
    ? " BACKUP"
    : "";

  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [136, 26],
    iconAnchor: [68, 13],
    html: `<div style="display:inline-flex;align-items:center;gap:4px;background:${bg};color:${fg};border:${
      isOffline || isRecommendedBackup || isReportedQueue ? "2px" : "1.5px"
    } solid ${border};border-radius:6px;padding:2px 7px;font-size:10px;font-weight:700;box-shadow:0 1px 4px rgba(15,31,43,0.16);white-space:nowrap;">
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

function makeEventIcon(evt: RouteEventMarker, isSelected: boolean) {
  const palette: Record<RouteEventMarker["kind"], { bg: string; border: string; fg: string; sym: string }> = {
    start_depot: { bg: "#ecfdf3", border: "#08776D", fg: "#065f5b", sym: "S" },
    simulated_outage: { bg: "#fef3f2", border: "#B42318", fg: "#912018", sym: "!" },
    charging_stop: { bg: "#f5f3ff", border: "#7C3AED", fg: "#5b21b6", sym: "⚡" },
    reserve_breach: { bg: "#fef3f2", border: "#B42318", fg: "#912018", sym: "▼" },
    recovery_reroute: { bg: "#f5f3ff", border: "#7C3AED", fg: "#5b21b6", sym: "↱" },
    destination: { bg: "#fffaeb", border: "#B45309", fg: "#92400e", sym: "D" },
  };
  const st = palette[evt.kind];
  const size = isSelected ? 24 : 20;
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<div title="${evt.label}" style="display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;background:${st.bg};color:${st.fg};border:${
      isSelected ? "2.5px" : "2px"
    } solid ${st.border};border-radius:999px;font-size:10px;font-weight:800;box-shadow:0 2px 5px rgba(15,31,43,0.22);">${st.sym}</div>`,
  });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTruckLabelText(pos: VehicleTrackingPoint): string {
  const speedPart =
    pos.speedKmh != null && Number.isFinite(pos.speedKmh) ? ` · ${Math.round(pos.speedKmh)} km/h` : "";
  return `${pos.vehicleId} · ${pos.socPct}%${speedPart}`;
}

function makeSimulatedMoverIcon(
  vehicleId: string,
  socPct: number,
  headingDeg = 0,
  color = "#08776D",
  speedKmh?: number,
  prefersReducedMotion = false
) {
  const labelText = escapeHtml(
    formatTruckLabelText({ lat: 0, lon: 0, vehicleId, socPct, statusLabel: "", speedKmh })
  );
  // Top-down electric delivery truck/van SVG (~30px wide) pointing North (0 deg)
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [148, 72],
    iconAnchor: [74, 44],
    html: `<div style="position:relative;width:148px;height:72px;pointer-events:auto;">
      <div data-evora-label style="position:absolute;left:50%;top:0;transform:translateX(-50%);display:inline-flex;align-items:center;gap:4px;background:#0f1f2b;color:#ffffff;border:1.5px solid ${color};border-radius:999px;padding:2px 8px;font-size:10.5px;font-weight:700;box-shadow:0 2px 6px rgba(15,31,43,0.26);white-space:nowrap;font-variant-numeric:tabular-nums;">
        <span data-evora-dot style="display:inline-block;width:7px;height:7px;border-radius:999px;background:${color};"></span>
        <span data-evora-label-text>${labelText}</span>
      </div>
      <div style="position:absolute;left:50%;top:44px;transform:translate(-50%,-50%);width:40px;height:40px;display:flex;align-items:center;justify-content:center;">
        <div data-evora-ring class="${
          prefersReducedMotion ? "" : "evora-pulse-ring"
        }" style="position:absolute;inset:0;border-radius:999px;border:2px solid ${color};background:${color}1f;"></div>
        <div data-evora-rotor style="position:relative;width:30px;height:34px;transform:rotate(${headingDeg}deg);transition:${
          prefersReducedMotion ? "none" : "transform 95ms linear"
        };display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 4px rgba(15,31,43,0.36));">
          <svg width="28" height="32" viewBox="0 0 28 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <rect x="1.5" y="7" width="3" height="2" rx="1" fill="#0f1f2b"/>
            <rect x="23.5" y="7" width="3" height="2" rx="1" fill="#0f1f2b"/>
            <rect x="4" y="2" width="20" height="28" rx="4.5" fill="#ffffff" stroke="#0f1f2b" stroke-width="1.5"/>
            <rect data-evora-body x="5.5" y="10.5" width="17" height="17.5" rx="2.5" fill="${color}"/>
            <rect x="11" y="13" width="6" height="12.5" rx="1.5" fill="#ffffff" fill-opacity="0.28"/>
            <path d="M6.5 8.5C6.5 6.2 8 5 14 5C20 5 21.5 6.2 21.5 8.5L20 9.6H8L6.5 8.5Z" fill="#0f1f2b"/>
            <rect x="6" y="2.6" width="3.5" height="1.5" rx="0.7" fill="#fef08a"/>
            <rect x="18.5" y="2.6" width="3.5" height="1.5" rx="0.7" fill="#fef08a"/>
          </svg>
        </div>
      </div>
    </div>`,
  });
}

function AnimatedSimulatedVehicleMarker({
  position,
  prefersReducedMotion,
}: {
  position: VehicleTrackingPoint;
  prefersReducedMotion: boolean;
}) {
  const map = useMap();
  const markerRef = useRef<L.Marker | null>(null);
  const unwrappedHeadingRef = useRef<number>(position.headingDeg ?? 180);

  useEffect(() => {
    const initialColor = getVehicleStateColor(position);
    const icon = makeSimulatedMoverIcon(
      position.vehicleId,
      position.socPct,
      unwrappedHeadingRef.current,
      initialColor,
      position.speedKmh,
      prefersReducedMotion
    );
    const marker = L.marker([position.lat, position.lon], {
      icon,
      zIndexOffset: 1000,
    });
    marker.bindPopup("", { offset: [0, -18] });
    marker.addTo(map);
    markerRef.current = marker;

    return () => {
      marker.remove();
      markerRef.current = null;
    };
    // Marker instance created once per map mount / motion setting
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, prefersReducedMotion]);

  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;

    marker.setLatLng([position.lat, position.lon]);

    if (position.headingDeg != null && Number.isFinite(position.headingDeg)) {
      const delta = shortestAngleDelta(unwrappedHeadingRef.current, position.headingDeg);
      unwrappedHeadingRef.current += delta;
    }

    const color = getVehicleStateColor(position);
    const el = marker.getElement();
    if (el) {
      const rotor = el.querySelector<HTMLElement>("[data-evora-rotor]");
      if (rotor) {
        rotor.style.transform = `rotate(${unwrappedHeadingRef.current.toFixed(1)}deg)`;
      }
      const body = el.querySelector<HTMLElement>("[data-evora-body]");
      if (body) body.setAttribute("fill", color);

      const ring = el.querySelector<HTMLElement>("[data-evora-ring]");
      if (ring) {
        ring.style.borderColor = color;
        ring.style.background = `${color}1f`;
      }

      const labelBox = el.querySelector<HTMLElement>("[data-evora-label]");
      if (labelBox) labelBox.style.borderColor = color;

      const dot = el.querySelector<HTMLElement>("[data-evora-dot]");
      if (dot) dot.style.background = color;

      const labelText = el.querySelector<HTMLElement>("[data-evora-label-text]");
      if (labelText) labelText.textContent = formatTruckLabelText(position);
    }

    const speedRow =
      position.speedKmh != null && Number.isFinite(position.speedKmh)
        ? `<div>Sim Speed: <strong>${Math.round(position.speedKmh)} km/h</strong></div>`
        : "";
    const headingRow =
      position.headingDeg != null && Number.isFinite(position.headingDeg)
        ? ` · Heading ${Math.round(position.headingDeg)}°`
        : "";
    const provenance = escapeHtml(position.provenance ?? "Simulated Replay");
    marker.setPopupContent(
      `<div style="min-width:190px;font-size:12px;">
        <div style="font-weight:700;color:${color};">${provenance} (${escapeHtml(
        position.vehicleId
      )})</div>
        <div style="margin-top:2px;">Est. Battery SOC: <strong>${position.socPct}%</strong>${headingRow}</div>
        ${speedRow}
        <div style="font-size:11px;color:#526775;margin-top:2px;">${escapeHtml(
          position.statusLabel
        )}</div>
      </div>`
    );
  }, [position]);

  return null;
}

function FollowVehicleController({
  position,
  followVehicle,
  prefersReducedMotion,
  onInterrupted,
}: {
  position?: VehicleTrackingPoint | null;
  followVehicle: boolean;
  prefersReducedMotion: boolean;
  onInterrupted?: () => void;
}) {
  const map = useMap();
  const isProgrammaticRef = useRef(false);
  const lastPanTimeRef = useRef(0);
  const clearTimerRef = useRef<number | null>(null);

  useMapEvents({
    dragstart() {
      if (followVehicle && !isProgrammaticRef.current) {
        onInterrupted?.();
      }
    },
    zoomstart() {
      if (followVehicle && !isProgrammaticRef.current) {
        onInterrupted?.();
      }
    },
  });

  useEffect(() => {
    if (!followVehicle || !position) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - lastPanTimeRef.current < 160) return;
    lastPanTimeRef.current = now;

    isProgrammaticRef.current = true;
    map.panTo([position.lat, position.lon], {
      animate: !prefersReducedMotion,
      duration: prefersReducedMotion ? 0 : 0.22,
    });
    if (clearTimerRef.current != null) window.clearTimeout(clearTimerRef.current);
    clearTimerRef.current = window.setTimeout(() => {
      isProgrammaticRef.current = false;
    }, 320);
  }, [map, followVehicle, position, prefersReducedMotion]);

  useEffect(() => {
    return () => {
      if (clearTimerRef.current != null) window.clearTimeout(clearTimerRef.current);
    };
  }, []);

  return null;
}

function MapFitController({
  points,
  fitKey,
  suppress,
}: {
  points?: [number, number][];
  fitKey?: string;
  suppress?: boolean;
}) {
  const map = useMap();
  const lastFitKeyRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (suppress || !points || points.length < 2) return;
    const effectiveKey = fitKey ?? `${points.length}-${points[0][0].toFixed(3)}`;
    if (lastFitKeyRef.current === effectiveKey) return;
    lastFitKeyRef.current = effectiveKey;
    const bounds = L.latLngBounds(points);
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13 });
    }
  }, [map, points, fitKey, suppress]);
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

function clusterChargers(
  stations: ChargerStation[],
  zoom: number,
  pinnedIds: Set<string>
): ChargerCluster[] {
  const result: ChargerCluster[] = [];
  const remaining: ChargerStation[] = [];
  for (const c of stations) {
    const isIncident =
      c.driver_reported_status === "unavailable" ||
      c.driver_reported_status === "queue_delay" ||
      c.is_offline_simulated ||
      c.operational_status !== "operational";
    if (zoom >= 13 || isIncident || pinnedIds.has(c.id)) {
      result.push({
        key: c.id,
        lat: c.location.lat,
        lon: c.location.lon,
        items: [c],
      });
    } else {
      remaining.push(c);
    }
  }
  const gridDeg = zoom <= 10 ? 0.06 : zoom === 11 ? 0.032 : 0.022;
  const buckets = new Map<string, ChargerStation[]>();
  for (const c of remaining) {
    const kLat = Math.round(c.location.lat / gridDeg);
    const kLon = Math.round(c.location.lon / gridDeg);
    const key = `${kLat}:${kLon}`;
    const arr = buckets.get(key) ?? [];
    arr.push(c);
    buckets.set(key, arr);
  }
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
  remainingRouteGeoJson,
  traveledSegmentsGeoJson,
  ghostComparisonRoutes = [],
  showComparisonLayer = false,
  routeEventMarkers = [],
  selectedEventId = null,
  onSelectEvent,
  followVehicle = false,
  onFollowVehicleInterrupted,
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
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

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

  const pinnedIds = useMemo(() => {
    const s = new Set<string>(recommendedBackupStationIds);
    if (selectedStationId) s.add(selectedStationId);
    return s;
  }, [recommendedBackupStationIds, selectedStationId]);

  const chargerClusters = useMemo(
    () => clusterChargers(dedupedChargers, zoom, pinnedIds),
    [dedupedChargers, zoom, pinnedIds]
  );

  const ocmCount = useMemo(
    () => dedupedChargers.filter((c) => c.id.startsWith("ocm-")).length,
    [dedupedChargers]
  );
  const fixtureCount = useMemo(
    () => dedupedChargers.filter((c) => !c.id.startsWith("ocm-")).length,
    [dedupedChargers]
  );

  const primaryLatLng = useMemo(
    () => geoJsonToLeaflet(sanitizeRouteCoords(primaryRouteGeoJson)),
    [primaryRouteGeoJson]
  );
  const altLatLng = useMemo(
    () => geoJsonToLeaflet(sanitizeRouteCoords(altRouteGeoJson)),
    [altRouteGeoJson]
  );
  const disruptedLatLng = useMemo(
    () => geoJsonToLeaflet(sanitizeRouteCoords(disruptedRouteGeoJson)),
    [disruptedRouteGeoJson]
  );
  const remainingLatLng = useMemo(
    () => geoJsonToLeaflet(sanitizeRouteCoords(remainingRouteGeoJson)),
    [remainingRouteGeoJson]
  );

  const resolvedTraveledSegments = useMemo(() => {
    if (traveledSegmentsGeoJson && traveledSegmentsGeoJson.length > 0) {
      return traveledSegmentsGeoJson
        .map((seg) => ({
          state: seg.state,
          pts: geoJsonToLeaflet(sanitizeRouteCoords(seg.coords)),
        }))
        .filter((seg) => seg.pts.length >= 2);
    }
    if (simulatedVehiclePosition?.traveledCoords?.length) {
      const pts = geoJsonToLeaflet(sanitizeRouteCoords(simulatedVehiclePosition.traveledCoords));
      if (pts.length >= 2) {
        const state: RouteSegmentState = simulatedVehiclePosition.isCharging
          ? "charging_reroute"
          : simulatedVehiclePosition.risk === "Critical"
          ? "breach"
          : "normal";
        return [{ state, pts }];
      }
    }
    return [];
  }, [traveledSegmentsGeoJson, simulatedVehiclePosition]);

  const ghostLatLngRoutes = useMemo(() => {
    if (!showComparisonLayer || !ghostComparisonRoutes.length) return [];
    return ghostComparisonRoutes
      .map((g) => ({
        ...g,
        pts: geoJsonToLeaflet(sanitizeRouteCoords(g.coords)),
      }))
      .filter((g) => g.pts.length >= 2);
  }, [showComparisonLayer, ghostComparisonRoutes]);

  const hasSplitRoute = resolvedTraveledSegments.length > 0 || remainingLatLng.length >= 2;

  return (
    <div className="relative isolate z-0 space-y-2">
      {/* Unobstructed Map Layer Controls above map container */}
      <div
        aria-label="Map layer controls"
        className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold"
      >
        <div className="flex flex-wrap items-center gap-1 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-1">
          {[
            { label: "Fleet", active: showFleetLayer, toggle: () => setShowFleetLayer((x) => !x) },
            { label: "Chargers", active: showChargersLayer, toggle: () => setShowChargersLayer((x) => !x) },
            { label: "Route", active: showRouteLayer, toggle: () => setShowRouteLayer((x) => !x) },
            { label: "Incidents", active: showIncidentsLayer, toggle: () => setShowIncidentsLayer((x) => !x) },
          ].map((l) => (
            <button
              key={l.label}
              type="button"
              onClick={l.toggle}
              aria-pressed={l.active}
              className={`min-h-[36px] rounded-[6px] px-2.5 py-1 transition-colors duration-150 sm:min-h-[26px] sm:px-2 sm:py-0.5 ${
                l.active
                  ? "bg-[var(--brand-action)] text-white"
                  : "bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] font-normal text-[var(--text-muted)]">
          Tap pins or route events to inspect · {zoom >= 13 ? "Detailed labels" : "Zoom in for names"}
        </span>
      </div>

      <div
        className={`relative isolate z-[1] w-full overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] ${
          darkMode ? "evora-dark-map" : "evora-light-map"
        } ${heightClassName}`}
      >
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
          <MapFitController points={fitBoundsPoints} fitKey={fitBoundsKey} suppress={followVehicle} />
          <FollowVehicleController
            position={simulatedVehiclePosition}
            followVehicle={followVehicle}
            prefersReducedMotion={prefersReducedMotion}
            onInterrupted={onFollowVehicleInterrupted}
          />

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

          {/* Optional Ghost Comparison Layer */}
          {showRouteLayer &&
            ghostLatLngRoutes.map((g) => (
              <Polyline
                key={`ghost-${g.id}`}
                positions={g.pts}
                pathOptions={{
                  color: g.color ?? "#475569",
                  weight: 3,
                  opacity: 0.3,
                  dashArray: "4 6",
                }}
              />
            ))}

          {showRouteLayer && disruptedLatLng.length >= 2 && (
            <Polyline
              positions={disruptedLatLng}
              pathOptions={{ color: "#b42318", weight: 3.5, dashArray: "6 6", opacity: 0.65 }}
            />
          )}
          {showRouteLayer && altLatLng.length >= 2 && (
            <Polyline
              positions={altLatLng}
              pathOptions={{ color: "#7c3aed", weight: 3, dashArray: "5 5", opacity: 0.7 }}
            />
          )}

          {/* Active Route: Split Traveled + Remaining when available, else full primary polyline */}
          {showRouteLayer && hasSplitRoute ? (
            <>
              {remainingLatLng.length >= 2 && (
                <Polyline
                  positions={remainingLatLng}
                  pathOptions={{
                    color: "#475569",
                    weight: 3.5,
                    opacity: 0.52,
                    dashArray: "6 6",
                  }}
                />
              )}
              {resolvedTraveledSegments.map((seg, idx) => (
                <Polyline
                  key={`traveled-${seg.state}-${idx}`}
                  positions={seg.pts}
                  pathOptions={{
                    color: getSegmentColor(seg.state),
                    weight: 5,
                    opacity: 0.96,
                  }}
                />
              ))}
            </>
          ) : (
            showRouteLayer &&
            primaryLatLng.length >= 2 && (
              <Polyline
                positions={primaryLatLng}
                pathOptions={{
                  color: "#08776d",
                  weight: 4.5,
                  opacity: 0.95,
                  dashArray: routeIsEstimated ? "7 5" : undefined,
                }}
              />
            )
          )}

          {/* Simulation Route Event Markers */}
          {showRouteLayer &&
            routeEventMarkers.map((evt) => (
              <Marker
                key={evt.id}
                position={[evt.lat, evt.lon]}
                zIndexOffset={selectedEventId === evt.id ? 780 : 640}
                icon={makeEventIcon(evt, selectedEventId === evt.id)}
                eventHandlers={{
                  click: () => onSelectEvent?.(evt.id),
                }}
              >
                <Popup>
                  <div className="min-w-[185px] text-[12px]">
                    <div className="font-semibold text-[#0f1f2b]">{evt.label}</div>
                    <div className="mt-0.5 text-[#5b6b78] tabular-nums">
                      Sim time: <strong>{evt.simulatedTimeMin} min</strong> · SOC:{" "}
                      <strong>{evt.socPct}%</strong>
                    </div>
                    {evt.chargeDurationMin != null && evt.chargeDurationMin > 0 && (
                      <div className="text-[#7c3aed] tabular-nums">
                        Est. Charge Duration: <strong>{evt.chargeDurationMin} min</strong>
                      </div>
                    )}
                    <div className="mt-0.5 text-[11px] font-medium text-[#5b6b78]">
                      {evt.status}
                    </div>
                  </div>
                </Popup>
              </Marker>
            ))}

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
                    stationLabelMode,
                    zoom >= 14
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
                position={[v.location.lat + idx * 0.00035, v.location.lon + idx * 0.00035]}
                zIndexOffset={v.vehicle_id === selectedVehicleId ? 750 : 520}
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

          {/* Persistent Animated / Reduced-Motion Vehicle Marker */}
          {simulatedVehiclePosition && (
            <AnimatedSimulatedVehicleMarker
              position={simulatedVehiclePosition}
              prefersReducedMotion={prefersReducedMotion}
            />
          )}
        </MapContainer>

        {tileOffline && (
          <div className="absolute bottom-2 left-2 z-[500] rounded-[6px] border border-[#f3d19e] bg-[var(--status-warning-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-warning-text)]">
            Map tiles partially offline — station &amp; route overlays remain interactive below.
          </div>
        )}
      </div>

      {/* Compact Map Coverage & Provenance Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
        <span title={ocmSourceSummary}>
          <strong>{ocmCount} OCM listings</strong> · <strong>{fixtureCount} corridor stations</strong>
          {ocmFetchedAtIst ? ` · ${ocmFetchedAtIst} IST` : ""} · OCPI bay status unverified
        </span>
        <span>{routeIsEstimated ? "Estimated Route (Dashed remaining)" : "Solid: Road geometry"}</span>
      </div>
    </div>
  );
}

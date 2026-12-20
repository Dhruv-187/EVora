import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { geoJsonToLeaflet } from "../api/routing";
import { NAGPUR_DEPOT } from "../data/nagpurFixtures";
import type { ChargerStation, DemoVehicle } from "../types/voltguard";

export type MapStyleMode = "street" | "dark" | "satellite" | "terrain";

export interface RouteEventMarker {
  id: string;
  lat: number;
  lon: number;
  label: string;
  detail?: string;
  kind: "charging" | "outage" | "reserve_breach" | "relay";
}

export interface SimulatedVehiclePosition {
  lat: number;
  lon: number;
  vehicleId: string;
  socPct: number;
  statusLabel: string;
  headingDeg?: number;
  speedKmh?: number;
  isCharging?: boolean;
  risk?: "Low" | "Moderate" | "Critical";
  traveledCoords?: [number, number][]; // GeoJSON [lon, lat] up to current progress
}

export interface NagpurMapProps {
  vehicles?: DemoVehicle[];
  chargers?: ChargerStation[];
  selectedVehicleId?: string;
  selectedStationId?: string | null;
  primaryStationId?: string | null;
  highlightVehicleId?: string | null;
  recommendedBackupStationIds?: string[];
  stationLabelMode?: "id" | "name";
  defaultShowAllStations?: boolean;
  depotLocation?: { lat: number; lon: number; label: string } | null;
  destinationLocation?: { lat: number; lon: number; label: string } | null;
  simulatedVehiclePosition?: SimulatedVehiclePosition | null;
  animatedFleetPositions?: SimulatedVehiclePosition[];
  eventMarkers?: RouteEventMarker[];
  followVehicle?: boolean;
  onUserMapInteract?: () => void;
  fitBoundsPoints?: [number, number][]; // [lat, lon][]
  fitBoundsKey?: string;
  onSelectVehicle?: (id: string) => void;
  onSelectStation?: (id: string) => void;
  onSimulateOutageStation?: (id: string) => void;
  primaryRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  altRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  disruptedRouteGeoJson?: [number, number][]; // GeoJSON [lon, lat]
  ghostRouteGeoJson?: [number, number][]; // Previous plan faded line GeoJSON [lon, lat]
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

function computeInitialBearing(coords?: [number, number][]): number {
  if (!coords || coords.length < 2) return 0;
  const [lon1, lat1] = coords[0];
  const [lon2, lat2] = coords[Math.min(1, coords.length - 1)];
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

let evSvgUid = 0;

/** Realistic top-down 3D-shaded Electric Commercial Delivery Van / Light EV Truck SVG */
function realisticEvVanSvg(
  accentColor: string,
  opts: { width?: number; height?: number; isCharging?: boolean; showBeams?: boolean; label?: string } = {}
): string {
  const w = opts.width ?? 30;
  const h = opts.height ?? 44;
  const uid = `evg-${++evSvgUid}`;
  const ledStrip = opts.isCharging
    ? "#c084fc"
    : accentColor === "#b42318"
    ? "#fca5a5"
    : accentColor === "#b45309"
    ? "#fcd34d"
    : "#5eead4";

  const beams = opts.showBeams
    ? `<path d="M8.5 7L4 0.5H12L10.5 7Z" fill="url(#${uid}-beam)" opacity="0.75"/>
       <path d="M23.5 7L20 0.5H28L25.5 7Z" fill="url(#${uid}-beam)" opacity="0.75"/>`
    : "";

  return `<svg width="${w}" height="${h}" viewBox="0 0 32 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="${opts.label ?? "EV delivery vehicle"}">
    <defs>
      <linearGradient id="${uid}-beam" x1="16" y1="7" x2="16" y2="0" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#fef08a" stop-opacity="0.65"/>
        <stop offset="100%" stop-color="#fef9c3" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="${uid}-cab" x1="6" y1="6" x2="26" y2="21" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="${accentColor}"/>
        <stop offset="55%" stop-color="${accentColor}"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </linearGradient>
      <linearGradient id="${uid}-glass" x1="8" y1="11" x2="23" y2="18" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#0f172a"/>
        <stop offset="55%" stop-color="#1e3a5f"/>
        <stop offset="100%" stop-color="#38bdf8"/>
      </linearGradient>
      <linearGradient id="${uid}-box" x1="5" y1="21" x2="27" y2="44" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="65%" stop-color="#f1f5f9"/>
        <stop offset="100%" stop-color="#cbd5e1"/>
      </linearGradient>
    </defs>
    ${beams}
    <!-- Ground contact shadow -->
    <ellipse cx="16" cy="26.5" rx="11.5" ry="19.5" fill="#0f172a" fill-opacity="0.22"/>
    <!-- 4 Rubber Tires -->
    <rect x="3.2" y="11" width="2.8" height="6.8" rx="1.2" fill="#0f172a"/>
    <rect x="26" y="11" width="2.8" height="6.8" rx="1.2" fill="#0f172a"/>
    <rect x="3.2" y="32.5" width="2.8" height="7.2" rx="1.2" fill="#0f172a"/>
    <rect x="26" y="32.5" width="2.8" height="7.2" rx="1.2" fill="#0f172a"/>
    <!-- Side-view Wing Mirrors -->
    <path d="M5.5 14.2L2.3 15.1C1.9 15.2 1.8 15.8 2.2 16L5.5 16.4Z" fill="${accentColor}" stroke="#ffffff" stroke-width="0.7"/>
    <path d="M26.5 14.2L29.7 15.1C30.1 15.2 30.2 15.8 29.8 16L26.5 16.4Z" fill="${accentColor}" stroke="#ffffff" stroke-width="0.7"/>
    <!-- Aerodynamic Cab Chassis & Hood -->
    <path d="M6.2 11.5C6.2 7.8 9.2 5.8 16 5.8C22.8 5.8 25.8 7.8 25.8 11.5V22H6.2V11.5Z" fill="url(#${uid}-cab)" stroke="#ffffff" stroke-width="1.3"/>
    <!-- Hood sculpting creases -->
    <path d="M10.5 6.8L11.4 11.2M21.5 6.8L20.6 11.2" stroke="#ffffff" stroke-opacity="0.38" stroke-width="0.8" stroke-linecap="round"/>
    <!-- Front LED DRL Headlights -->
    <path d="M7.3 7.6C8.1 6.9 9.5 6.6 10.8 6.7L10.3 8.1C9.1 8.1 8.1 8.3 7.4 8.8Z" fill="#fef9c3"/>
    <path d="M24.7 7.6C23.9 6.9 22.5 6.6 21.2 6.7L21.7 8.1C22.9 8.1 23.9 8.3 24.6 8.8Z" fill="#fef9c3"/>
    <!-- Curved Panoramic Windshield -->
    <path d="M7.8 12.6C9.6 11.3 12.4 10.8 16 10.8C19.6 10.8 22.4 11.3 24.2 12.6L23 16.8C20.8 16.2 18.5 16 16 16C13.5 16 11.2 16.2 9 16.8L7.8 12.6Z" fill="url(#${uid}-glass)" stroke="#e2e8f0" stroke-width="0.6"/>
    <!-- Windshield Glass Glare Streak -->
    <path d="M10.2 11.9L13.5 11.4L11.4 16.1L8.9 16.4Z" fill="#ffffff" fill-opacity="0.34"/>
    <!-- Side Cab Windows -->
    <path d="M6.9 13.6L8.2 17.1V19.8L6.9 19.3Z" fill="#0f172a" fill-opacity="0.78"/>
    <path d="M25.1 13.6L23.8 17.1V19.8L25.1 19.3Z" fill="#0f172a" fill-opacity="0.78"/>
    <!-- Insulated Commercial EV Cargo Box (3D roof bevel) -->
    <rect x="5.3" y="20.2" width="21.4" height="23.8" rx="3.2" fill="url(#${uid}-box)" stroke="${accentColor}" stroke-width="1.6"/>
    <rect x="7.3" y="22.2" width="17.4" height="19.6" rx="1.8" fill="#ffffff" stroke="#cbd5e1" stroke-width="0.8"/>
    <!-- Aerodynamic Cargo Roof Ribs -->
    <line x1="8.8" y1="26.5" x2="23.2" y2="26.5" stroke="#cbd5e1" stroke-width="0.9" stroke-linecap="round"/>
    <line x1="8.8" y1="31.5" x2="23.2" y2="31.5" stroke="#cbd5e1" stroke-width="0.9" stroke-linecap="round"/>
    <line x1="8.8" y1="36.5" x2="23.2" y2="36.5" stroke="#cbd5e1" stroke-width="0.9" stroke-linecap="round"/>
    <!-- Roof EV Battery Status Module -->
    <rect x="12.2" y="28.2" width="7.6" height="9.2" rx="2" fill="${accentColor}"/>
    <rect x="13.7" y="30" width="4.6" height="5.6" rx="1" fill="${ledStrip}"/>
    <!-- Rear LED Taillights -->
    <rect x="6.8" y="43.1" width="4.2" height="1.5" rx="0.7" fill="#ef4444"/>
    <rect x="21" y="43.1" width="4.2" height="1.5" rx="0.7" fill="#ef4444"/>
  </svg>`;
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
  const heading = computeInitialBearing(v.route_coords);
  const halo =
    isSelected || isHighlighted
      ? `<span style="position:absolute;left:50%;top:21px;transform:translate(-50%,-50%);width:42px;height:42px;border-radius:999px;border:2px solid ${color};background:${color}22;pointer-events:none;"></span>`
      : "";
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [90, 62],
    iconAnchor: [45, 21],
    html: `<div style="position:relative;width:90px;height:62px;display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
      ${halo}
      <div style="width:40px;height:42px;display:flex;align-items:center;justify-content:center;transform:rotate(${heading.toFixed(1)}deg);filter:drop-shadow(0 3px 5px rgba(15,23,42,0.35));">
        ${realisticEvVanSvg(color, {
          width: 26,
          height: 38,
          isCharging: v.status === "Charging",
          showBeams: v.status === "In Transit",
          label: v.vehicle_id,
        })}
      </div>
      <div style="display:inline-flex;align-items:center;gap:3px;background:${
        isSelected || isHighlighted ? "#0f172a" : "#ffffff"
      };color:${
        isSelected || isHighlighted ? "#ffffff" : "#102430"
      };border:1.5px solid ${color};border-radius:999px;padding:1px 6px;font-size:10px;font-weight:700;line-height:13px;box-shadow:0 2px 4px rgba(16,36,48,0.22);white-space:nowrap;">
        <span>${v.vehicle_id}</span>
        <span style="opacity:0.85;font-weight:600">${v.soc_pct}%</span>
      </div>
    </div>`,
  });
}

function shortStationTitle(c: ChargerStation, mode: "id" | "name"): string {
  if (mode === "id") return c.id;
  const clean = c.name.replace(/^CS-\d+\s*·\s*/i, "").trim();
  return clean.length > 20 ? `${clean.slice(0, 18)}…` : clean;
}

/** Clean vector EV Charging Dispenser + Hose & Plug icon (replaces thunder emoji) */
function evChargerSvg(color: string, size = 14, screenColor = "#ffffff"): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="display:block;flex-shrink:0;">
    <rect x="3.5" y="3" width="10.5" height="17" rx="2.2" fill="${color}"/>
    <rect x="5.7" y="5.3" width="6.1" height="4.2" rx="1" fill="${screenColor}"/>
    <circle cx="8.75" cy="14" r="1.35" fill="${screenColor}" fill-opacity="0.9"/>
    <rect x="2.2" y="19.8" width="13.1" height="2" rx="1" fill="${color}"/>
    <path d="M14 9.5H15.4C16.5 9.5 17.4 10.4 17.4 11.5V15.6C17.4 16.93 18.47 18 19.8 18C21.02 18 22 17.02 22 15.8V10.6" stroke="${color}" stroke-width="2" stroke-linecap="round"/>
    <rect x="20.1" y="7.4" width="3.4" height="3.6" rx="0.9" fill="${color}"/>
    <path d="M21.1 5.7V7.4M22.6 5.7V7.4" stroke="${color}" stroke-width="1.4" stroke-linecap="round"/>
  </svg>`;
}

function makeStationIcon(
  c: ChargerStation,
  isSelected: boolean,
  isPrimary: boolean,
  isRecommendedBackup: boolean,
  labelMode: "id" | "name",
  compactPin = false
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
    : isPrimary
    ? "#0284c7"
    : isRecommendedBackup
    ? "#087568"
    : isLiveOcpi
    ? "#08776d"
    : "#0f766e";

  const bg = isOffline
    ? "#fef2f2"
    : isReportedQueue
    ? "#fff4e5"
    : isPrimary
    ? "#e0f2fe"
    : isRecommendedBackup || isSelected
    ? "#eaf6f3"
    : "#ffffff";

  const fg = isOffline
    ? "#b42318"
    : isReportedQueue
    ? "#8d4514"
    : isPrimary
    ? "#0369a1"
    : isRecommendedBackup
    ? "#087568"
    : "#102430";

  // Compact EV dispenser pin for secondary / nearby stations when displaying ALL stations at once
  if (compactPin && !isOffline && !isPrimary && !isRecommendedBackup && !isSelected && !isReportedQueue) {
    return L.divIcon({
      className: "custom-map-pin",
      iconSize: [28, 28],
      iconAnchor: [14, 14],
      html: `<div title="${c.name} (${c.max_power_kw} kW)" style="width:26px;height:26px;display:flex;align-items:center;justify-content:center;border-radius:8px;background:#ffffff;border:1.8px solid ${border};box-shadow:0 2px 6px rgba(15,23,42,0.24);">
        ${evChargerSvg(border, 15)}
      </div>`,
    });
  }

  const text = shortStationTitle(c, labelMode);
  const badge = isReportedDown
    ? " DOWN"
    : isOffline
    ? " OFFLINE"
    : isReportedQueue
    ? ` +${c.driver_reported_queue_min ?? 25}m`
    : isPrimary
    ? ` PRIMARY · ${c.max_power_kw}kW`
    : isRecommendedBackup
    ? " BACKUP"
    : "";

  const pulseHtml = isOffline
    ? `<span class="evora-gps-halo" style="position:absolute;left:50%;top:50%;width:38px;height:38px;border-radius:999px;border:2px solid #b42318;background:rgba(180,35,24,0.16);pointer-events:none;z-index:-1;"></span>`
    : "";

  const leadIcon = isOffline
    ? `<span style="width:16px;height:16px;border-radius:4px;background:#b42318;color:#ffffff;display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;line-height:1;">✕</span>`
    : evChargerSvg(border, 14);

  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [158, 30],
    iconAnchor: [79, 15],
    html: `<div style="position:relative;display:inline-flex;align-items:center;gap:5px;background:${bg};color:${fg};border:${
      isOffline || isPrimary || isRecommendedBackup || isReportedQueue ? "2px" : "1.6px"
    } solid ${border};border-radius:7px;padding:3px 7px;font-size:10px;font-weight:700;box-shadow:0 2px 6px rgba(16,36,48,0.2);white-space:nowrap;">
      ${pulseHtml}
      ${leadIcon}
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
  const border = hasIncident ? "#b42318" : "#0f766e";
  const fg = hasIncident ? "#b42318" : "#102430";
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [110, 28],
    iconAnchor: [55, 14],
    html: `<div style="display:inline-flex;align-items:center;gap:5px;background:${bg};color:${fg};border:2px solid ${border};border-radius:999px;padding:3px 8px;font-size:11px;font-weight:700;box-shadow:0 2px 5px rgba(16,36,48,0.2);white-space:nowrap;">
      ${evChargerSvg(border, 14)}
      <span>${cluster.items.length} stations</span>
    </div>`,
  });
}

function makeEndpointIcon(label: string, accent: string, symbol: string) {
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [128, 28],
    iconAnchor: [64, 14],
    html: `<div style="display:inline-flex;align-items:center;gap:4px;background:#0f1f2b;color:#f2f6fa;border:1.5px solid ${accent};border-radius:6px;padding:2px 7px;font-size:10px;font-weight:700;box-shadow:0 2px 6px rgba(16,36,48,0.28);white-space:nowrap;">
      <span style="color:${accent}">${symbol}</span>
      <span>${label}</span>
    </div>`,
  });
}

function makeEventMarkerIcon(ev: RouteEventMarker) {
  if (ev.kind === "charging") {
    return L.divIcon({
      className: "custom-map-pin",
      iconSize: [28, 28],
      iconAnchor: [14, 14],
      html: `<div style="width:26px;height:26px;display:flex;align-items:center;justify-content:center;border-radius:8px;background:#7c3aed;border:2px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.34);">
        ${evChargerSvg("#ffffff", 14, "#7c3aed")}
      </div>`,
    });
  }
  const palette =
    ev.kind === "outage"
      ? { bg: "#b42318", sym: "✕" }
      : ev.kind === "reserve_breach"
      ? { bg: "#dc2626", sym: "!" }
      : { bg: "#0284c7", sym: "⇄" };
  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `<div style="width:24px;height:24px;display:flex;align-items:center;justify-content:center;border-radius:999px;background:${palette.bg};color:#fff;border:2px solid #fff;font-size:11px;font-weight:800;box-shadow:0 2px 6px rgba(15,23,42,0.32);">${palette.sym}</div>`,
  });
}

/** Realistic 3D top-down rotating Electric Delivery Van icon with pulsing GPS halo & telemetry pill */
function makeSimulatedMoverIcon(pos: SimulatedVehiclePosition, reduceMotion: boolean) {
  const bodyColor = pos.isCharging
    ? "#7c3aed"
    : pos.risk === "Critical" || pos.socPct < 10
    ? "#b42318"
    : pos.risk === "Moderate" || pos.socPct < 20
    ? "#b45309"
    : "#08776d";

  const heading = Number.isFinite(pos.headingDeg) ? Number(pos.headingDeg) : 0;
  const isMoving = !pos.isCharging && (pos.speedKmh ?? 0) > 2;
  const speedText = pos.isCharging
    ? "CHG"
    : pos.speedKmh != null
    ? `${Math.round(pos.speedKmh)} km/h`
    : "";
  const haloStyle = reduceMotion
    ? ""
    : `<span class="evora-gps-halo" style="position:absolute;left:50%;top:24px;width:46px;height:46px;border-radius:999px;border:2px solid ${bodyColor};background:${bodyColor}24;pointer-events:none;"></span>`;

  return L.divIcon({
    className: "custom-map-pin",
    iconSize: [102, 68],
    iconAnchor: [51, 24],
    html: `
      <div style="position:relative;width:102px;height:68px;display:flex;flex-direction:column;align-items:center;pointer-events:auto;">
        ${haloStyle}
        <div style="width:44px;height:46px;display:flex;align-items:center;justify-content:center;transform:rotate(${heading.toFixed(1)}deg);transition:transform 110ms linear;filter:drop-shadow(0 4px 6px rgba(15,23,42,0.4));">
          ${realisticEvVanSvg(bodyColor, {
            width: 30,
            height: 44,
            isCharging: Boolean(pos.isCharging),
            showBeams: isMoving,
            label: pos.vehicleId,
          })}
        </div>
        <div style="margin-top:-1px;display:inline-flex;align-items:center;gap:4px;background:#0f172a;color:#ffffff;border:1px solid #ffffff;border-radius:999px;padding:1px 7px;font-size:10px;font-weight:700;line-height:14px;white-space:nowrap;box-shadow:0 2px 6px rgba(15,23,42,0.34);">
          <span>${pos.vehicleId}</span>
          <span style="color:#5eead4">${pos.socPct.toFixed(0)}%</span>
          ${speedText ? `<span style="opacity:0.84;font-weight:600">· ${speedText}</span>` : ""}
        </div>
      </div>
    `,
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
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 13 });
    }
  }, [map, points, fitKey]);
  return null;
}

function MapResizeController() {
  const map = useMap();
  useEffect(() => {
    const container = map.getContainer();
    const refresh = () => map.invalidateSize({ animate: false });
    const t = window.setTimeout(refresh, 140);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(refresh) : null;
    ro?.observe(container);
    return () => {
      window.clearTimeout(t);
      ro?.disconnect();
    };
  }, [map]);
  return null;
}

function FollowVehicleController({
  position,
  follow,
}: {
  position: SimulatedVehiclePosition | null;
  follow: boolean;
}) {
  const map = useMap();
  const lastPanRef = useRef<number>(0);
  useEffect(() => {
    if (!follow || !position) return;
    const now = performance.now();
    if (now - lastPanRef.current < 160) return;
    lastPanRef.current = now;
    map.panTo([position.lat, position.lon], { animate: true, duration: 0.25, noMoveStart: true });
  }, [map, position, follow]);
  return null;
}

function MapEventsTracker({
  onZoom,
  onUserInteract,
  onMapClick,
}: {
  onZoom: (z: number) => void;
  onUserInteract?: () => void;
  onMapClick?: () => void;
}) {
  useMapEvents({
    zoomend(e) {
      onZoom(e.target.getZoom());
    },
    dragstart() {
      onMapClick?.();
      onUserInteract?.();
    },
    click() {
      onMapClick?.();
    },
  });
  return null;
}

function clusterChargers(
  stations: ChargerStation[],
  zoom: number,
  expandAll: boolean
): ChargerCluster[] {
  if (expandAll || zoom >= 13) {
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

const TILE_CONFIG: Record<MapStyleMode, { url: string; attribution: string; cssClass: string }> = {
  street: {
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors",
    cssClass: "evora-light-map",
  },
  dark: {
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors",
    cssClass: "evora-dark-map",
  },
  satellite: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics",
    cssClass: "evora-satellite-map",
  },
  terrain: {
    url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors &copy; OpenTopoMap",
    cssClass: "evora-light-map",
  },
};

export function NagpurMap({
  vehicles = [],
  chargers = [],
  selectedVehicleId,
  selectedStationId,
  primaryStationId = null,
  highlightVehicleId = null,
  recommendedBackupStationIds = [],
  stationLabelMode = "id",
  defaultShowAllStations = true,
  depotLocation = null,
  destinationLocation = null,
  simulatedVehiclePosition = null,
  animatedFleetPositions = [],
  eventMarkers = [],
  followVehicle = false,
  onUserMapInteract,
  fitBoundsPoints,
  fitBoundsKey,
  onSelectVehicle,
  onSelectStation,
  onSimulateOutageStation,
  primaryRouteGeoJson,
  altRouteGeoJson,
  disruptedRouteGeoJson,
  ghostRouteGeoJson,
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
  const [expandAllStations, setExpandAllStations] = useState(defaultShowAllStations);
  const [prevDefaultShowAll, setPrevDefaultShowAll] = useState(defaultShowAllStations);
  const [showRouteLayer, setShowRouteLayer] = useState(true);
  const [showIncidentsLayer, setShowIncidentsLayer] = useState(true);
  const [mapStyle, setMapStyle] = useState<MapStyleMode>(darkMode ? "dark" : "street");
  const [prevDarkMode, setPrevDarkMode] = useState(darkMode);
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);
  const [layersMenuOpen, setLayersMenuOpen] = useState(false);
  const [tileOffline, setTileOffline] = useState(false);
  const styleMenuRef = useRef<HTMLDivElement | null>(null);
  const layersMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!styleMenuOpen && !layersMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (styleMenuOpen && styleMenuRef.current && !styleMenuRef.current.contains(target)) {
        setStyleMenuOpen(false);
      }
      if (layersMenuOpen && layersMenuRef.current && !layersMenuRef.current.contains(target)) {
        setLayersMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setStyleMenuOpen(false);
        setLayersMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [styleMenuOpen, layersMenuOpen]);

  const mapLayerItems = [
    {
      id: "fleet",
      label: "Fleet",
      checked: showFleetLayer,
      toggle: () => setShowFleetLayer((x) => !x),
    },
    {
      id: "chargers",
      label: "Chargers",
      checked: showChargersLayer,
      toggle: () => setShowChargersLayer((x) => !x),
    },
    {
      id: "all-pins",
      label: "All Pins",
      checked: expandAllStations,
      toggle: () => setExpandAllStations((x) => !x),
    },
    {
      id: "route",
      label: "Route",
      checked: showRouteLayer,
      toggle: () => setShowRouteLayer((x) => !x),
    },
    {
      id: "incidents",
      label: "Incidents",
      checked: showIncidentsLayer,
      toggle: () => setShowIncidentsLayer((x) => !x),
    },
  ];
  const activeLayerCount = mapLayerItems.filter((item) => item.checked).length;

  if (prevDefaultShowAll !== defaultShowAllStations) {
    setPrevDefaultShowAll(defaultShowAllStations);
    setExpandAllStations(defaultShowAllStations);
  }

  if (prevDarkMode !== darkMode) {
    setPrevDarkMode(darkMode);
    if (mapStyle !== "satellite" && mapStyle !== "terrain") {
      setMapStyle(darkMode ? "dark" : "street");
    }
  }

  const prefersReducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // Dedupe chargers strictly by station id before clustering/expanding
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
    () => clusterChargers(dedupedChargers, zoom, expandAllStations),
    [dedupedChargers, zoom, expandAllStations]
  );

  const ocmCount = useMemo(
    () => dedupedChargers.filter((c) => c.id.startsWith("ocm-")).length,
    [dedupedChargers]
  );
  const fixtureCount = useMemo(
    () => dedupedChargers.filter((c) => !c.id.startsWith("ocm-")).length,
    [dedupedChargers]
  );

  const primaryLatLng = useMemo(() => geoJsonToLeaflet(primaryRouteGeoJson), [primaryRouteGeoJson]);
  const altLatLng = useMemo(() => geoJsonToLeaflet(altRouteGeoJson), [altRouteGeoJson]);
  const disruptedLatLng = useMemo(() => geoJsonToLeaflet(disruptedRouteGeoJson), [disruptedRouteGeoJson]);
  const ghostLatLng = useMemo(() => geoJsonToLeaflet(ghostRouteGeoJson), [ghostRouteGeoJson]);
  const traveledLatLng = useMemo(
    () => geoJsonToLeaflet(simulatedVehiclePosition?.traveledCoords),
    [simulatedVehiclePosition?.traveledCoords]
  );

  const traveledColor = simulatedVehiclePosition?.isCharging
    ? "#7c3aed"
    : simulatedVehiclePosition?.risk === "Critical" ||
      (simulatedVehiclePosition?.socPct ?? 100) < 10
    ? "#b42318"
    : "#0d9488";

  const activeTile = TILE_CONFIG[mapStyle];

  return (
    <div className="space-y-1.5">
      <div
        className={`relative isolate z-0 w-full overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-elevated)] ${activeTile.cssClass} ${heightClassName}`}
      >
        {/* Single Compact Map Style Tab + Dropdown Menu (Street | Dark Ops | Satellite | Terrain) */}
        <div ref={styleMenuRef} className="absolute left-12 top-2 z-[500]">
          <button
            type="button"
            onClick={() => {
              setLayersMenuOpen(false);
              setStyleMenuOpen((o) => !o);
            }}
            aria-haspopup="listbox"
            aria-expanded={styleMenuOpen}
            className="inline-flex min-h-[34px] items-center gap-1 rounded-[7px] border border-[var(--border-subtle)] bg-white/95 px-2 py-1 text-[10.5px] font-semibold text-[#0f172a] shadow-sm backdrop-blur-sm hover:bg-white sm:min-h-[30px] sm:gap-1.5 sm:px-2.5 sm:text-[11px]"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#08776d" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
            <span>
              {mapStyle === "street"
                ? "Street"
                : mapStyle === "dark"
                ? "Dark Ops"
                : mapStyle === "satellite"
                ? "Satellite"
                : "Terrain"}
            </span>
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ transform: styleMenuOpen ? "rotate(180deg)" : "none", transition: "transform 150ms" }}
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          {styleMenuOpen && (
            <div
              role="listbox"
              aria-label="Map style options"
              className="absolute left-0 top-full mt-1 min-w-[128px] overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-white/98 p-1 text-[11px] font-semibold shadow-lg backdrop-blur-sm"
            >
              {(
                [
                  { id: "street", label: "Street" },
                  { id: "dark", label: "Dark Ops" },
                  { id: "satellite", label: "Satellite" },
                  { id: "terrain", label: "Terrain" },
                ] as const
              ).map((s) => {
                const active = mapStyle === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      setTileOffline(false);
                      setMapStyle(s.id);
                      setStyleMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-[5px] px-2.5 py-1.5 text-left transition-colors ${
                      active
                        ? "bg-[#0f172a] text-white"
                        : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{s.label}</span>
                    {active && <span className="text-[#5eead4]">✓</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Single Compact Map Layers Dropdown (multi-select checkboxes, mobile-safe & click-outside dismissible) */}
        <div
          ref={layersMenuRef}
          aria-label="Map layer controls"
          className="absolute right-2 top-2 z-[500]"
        >
          <button
            type="button"
            onClick={() => {
              setStyleMenuOpen(false);
              setLayersMenuOpen((o) => !o);
            }}
            aria-haspopup="menu"
            aria-expanded={layersMenuOpen}
            className={`inline-flex min-h-[34px] items-center gap-1 rounded-[7px] border px-2 py-1 text-[10.5px] font-semibold shadow-sm backdrop-blur-sm transition-colors sm:min-h-[30px] sm:gap-1.5 sm:px-2.5 sm:text-[11px] ${
              layersMenuOpen
                ? "border-[var(--brand-action)] bg-[var(--brand-action)] text-white"
                : "border-[var(--border-subtle)] bg-white/95 text-[#0f172a] hover:border-[var(--brand-action)] hover:bg-white"
            }`}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke={layersMenuOpen ? "#ffffff" : "#087f7b"}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="4" y1="6" x2="20" y2="6" />
              <line x1="4" y1="12" x2="20" y2="12" />
              <line x1="4" y1="18" x2="20" y2="18" />
              <circle cx="9" cy="6" r="2" fill={layersMenuOpen ? "#087f7b" : "#ffffff"} />
              <circle cx="15" cy="12" r="2" fill={layersMenuOpen ? "#087f7b" : "#ffffff"} />
              <circle cx="10" cy="18" r="2" fill={layersMenuOpen ? "#087f7b" : "#ffffff"} />
            </svg>
            <span className="whitespace-nowrap">Map Layers</span>
            <span
              className={`rounded-full px-1 py-0.2 text-[9.5px] font-bold tabular-nums sm:px-1.5 sm:text-[10px] ${
                layersMenuOpen
                  ? "bg-white/20 text-white"
                  : "bg-[var(--brand-selected)] text-[var(--brand-action)]"
              }`}
            >
              {activeLayerCount}/5
            </span>
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                transform: layersMenuOpen ? "rotate(180deg)" : "none",
                transition: "transform 150ms",
              }}
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>

          {layersMenuOpen && (
            <div
              role="menu"
              aria-label="Map layer visibility options"
              className="absolute right-0 top-full mt-1.5 w-[198px] max-w-[calc(100vw-32px)] overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-white/98 p-1.5 text-[12px] shadow-lg backdrop-blur-sm"
            >
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Visible Map Layers
              </div>
              <div className="space-y-0.5">
                {mapLayerItems.map((item) => (
                  <label
                    key={item.id}
                    role="menuitemcheckbox"
                    aria-checked={item.checked}
                    className={`flex min-h-[38px] cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 font-medium transition-colors select-none sm:min-h-[32px] ${
                      item.checked
                        ? "bg-[var(--brand-selected)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={item.toggle}
                        className="h-4 w-4 rounded border-[var(--border-strong)] accent-[#087f7b] cursor-pointer"
                      />
                      <span className={item.checked ? "font-semibold text-[var(--brand-pressed)]" : ""}>
                        {item.label}
                      </span>
                    </span>
                    <span
                      className={`text-[10px] font-semibold ${
                        item.checked ? "text-[var(--brand-action)]" : "text-[var(--text-muted)]"
                      }`}
                    >
                      {item.checked ? "On" : "Off"}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <MapContainer
          center={[21.105, 79.062]}
          zoom={12}
          scrollWheelZoom={true}
          className="h-full w-full"
        >
          <TileLayer
            key={mapStyle}
            attribution={activeTile.attribution}
            url={activeTile.url}
            eventHandlers={{
              tileerror: () => setTileOffline(true),
            }}
          />
          <MapEventsTracker
            onZoom={setZoom}
            onMapClick={() => {
              setStyleMenuOpen(false);
              setLayersMenuOpen(false);
            }}
            onUserInteract={onUserMapInteract}
          />
          <MapResizeController />
          <MapFitController points={fitBoundsPoints} fitKey={fitBoundsKey} />
          <FollowVehicleController
            position={
              simulatedVehiclePosition ??
              animatedFleetPositions.find((p) => p.vehicleId === selectedVehicleId) ??
              animatedFleetPositions[0] ??
              null
            }
            follow={followVehicle && !prefersReducedMotion}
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

          {/* Ghost previous plan line for side-by-side comparison */}
          {showRouteLayer && ghostLatLng.length >= 2 && (
            <Polyline
              positions={ghostLatLng}
              pathOptions={{ color: "#64748b", weight: 3, dashArray: "4 8", opacity: 0.45 }}
            />
          )}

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

          {/* Realistic Navigation-Style Route Casing + Remaining Line */}
          {showRouteLayer && primaryLatLng.length >= 2 && (
            <>
              <Polyline
                positions={primaryLatLng}
                pathOptions={{
                  color: mapStyle === "dark" ? "#020617" : "#0f172a",
                  weight: 7,
                  opacity: traveledLatLng.length >= 2 ? 0.16 : 0.28,
                }}
              />
              <Polyline
                positions={primaryLatLng}
                pathOptions={{
                  color: "#08776d",
                  weight: 4,
                  opacity: traveledLatLng.length >= 2 ? 0.45 : 0.92,
                  dashArray:
                    traveledLatLng.length >= 2 || routeIsEstimated ? "7 6" : undefined,
                }}
              />
            </>
          )}

          {/* Live Traveled Breadcrumb Trail Behind Moving Vehicle */}
          {showRouteLayer && traveledLatLng.length >= 2 && (
            <>
              <Polyline
                positions={traveledLatLng}
                pathOptions={{
                  color: "#ffffff",
                  weight: 7.5,
                  opacity: 0.85,
                }}
              />
              <Polyline
                positions={traveledLatLng}
                pathOptions={{
                  color: traveledColor,
                  weight: 5,
                  opacity: 0.98,
                }}
              />
            </>
          )}

          {/* Route Event Landmark Markers */}
          {eventMarkers.map((ev) => (
            <Marker
              key={ev.id}
              position={[ev.lat, ev.lon]}
              icon={makeEventMarkerIcon(ev)}
              zIndexOffset={780}
            >
              <Popup>
                <div className="min-w-[170px] text-[12px]">
                  <div className="font-semibold text-[#102430]">{ev.label}</div>
                  {ev.detail && <div className="mt-0.5 text-[#526775]">{ev.detail}</div>}
                </div>
              </Popup>
            </Marker>
          ))}

          {/* Clustered or Individual Chargers */}
          {chargerClusters.map((cluster) => {
            if (cluster.items.length === 1) {
              const c = cluster.items[0];
              const isBackup = recommendedBackupStationIds.includes(c.id);
              const isPrimary = primaryStationId === c.id;
              const isOcmReal = c.id.startsWith("ocm-");
              const compactPin = expandAllStations && dedupedChargers.length > 10;
              return (
                <Marker
                  key={c.id}
                  position={[c.location.lat, c.location.lon]}
                  zIndexOffset={isPrimary || c.is_offline_simulated ? 760 : isBackup ? 720 : 400}
                  icon={makeStationIcon(
                    c,
                    c.id === selectedStationId,
                    isPrimary,
                    isBackup,
                    stationLabelMode,
                    compactPin
                  )}
                  eventHandlers={{
                    click: () => onSelectStation?.(c.id),
                  }}
                >
                  <Popup>
                    <div className="min-w-[210px] space-y-1 text-[12px]">
                      <div className="font-semibold text-[#102430]">{c.name}</div>
                      <div className="text-[#526775]">
                        {c.operator} · {c.address || "Nagpur Corridor"}
                      </div>
                      <div>
                        Power: <strong>{c.max_power_kw} kW</strong> ·{" "}
                        {c.connectors.map((x) => x.type).join(", ")}
                      </div>
                      {c.distance_from_route_km != null && (
                        <div className="text-[11px] text-[#526775]">
                          Distance from route: <strong>{c.distance_from_route_km} km</strong>
                        </div>
                      )}
                      <div className="text-[11px] font-medium text-[#526775]">
                        {c.driver_reported_status === "unavailable"
                          ? `Driver-reported unavailable · simulated (${c.driver_reported_at_ist ?? "recent"})`
                          : c.driver_reported_status === "queue_delay"
                          ? `Driver-reported queue delay (+${c.driver_reported_queue_min ?? 25} min)`
                          : c.is_offline_simulated
                          ? "Simulated Outage (Offline in scenario only)"
                          : isPrimary
                          ? "Primary Planned Charging Stop"
                          : isBackup
                          ? "Reachable backup stop (per-stop reserve checked)"
                          : c.availability_source === "ocpi_live"
                          ? "Live OCPI availability verified"
                          : isOcmReal
                          ? "Actual OCM directory POI · Live bay status unverified"
                          : "Synthetic demo fixture · Live bay status unverified"}
                      </div>
                      {onSimulateOutageStation && !c.is_offline_simulated && (
                        <button
                          type="button"
                          onClick={() => onSimulateOutageStation(c.id)}
                          className="mt-1.5 w-full rounded bg-[#b42318] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#912018]"
                        >
                          Simulate Outage Here
                        </button>
                      )}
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
                  <div className="min-w-[210px] space-y-1.5 text-[12px]">
                    <div className="font-semibold text-[#102430]">
                      {cluster.items.length} nearby stations (toggle &quot;All Pins&quot; to expand)
                    </div>
                    <div className="max-h-[160px] space-y-1 overflow-y-auto">
                      {cluster.items.map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onClick={() => onSelectStation?.(st.id)}
                          className="flex w-full items-center justify-between rounded bg-[#f8fafc] px-2 py-1 text-left text-[11px] hover:bg-[#eaf6f3]"
                        >
                          <span className="truncate pr-2 font-medium text-[#102430]">{st.name}</span>
                          <span className="shrink-0 text-[#526775]">{st.max_power_kw} kW</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {/* Fleet Vehicle Markers (hidden when animatedFleetPositions is actively driving them) */}
          {showFleetLayer &&
            animatedFleetPositions.length === 0 &&
            vehicles.map((v, idx) => (
              <Marker
                key={v.vehicle_id}
                position={[v.location.lat + idx * 0.00035, v.location.lon + idx * 0.00035]}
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

          {/* Multi-Vehicle Live Fleet Tracking + Breadcrumb Trails (Command Center) */}
          {showFleetLayer &&
            animatedFleetPositions.map((fp) => {
              const trailPts = geoJsonToLeaflet(fp.traveledCoords);
              const isSel = fp.vehicleId === selectedVehicleId;
              const trailCol = fp.isCharging
                ? "#7c3aed"
                : fp.risk === "Critical" || fp.socPct < 10
                ? "#b42318"
                : "#0d9488";
              return (
                <Fragment key={`anim-fleet-${fp.vehicleId}`}>
                  {showRouteLayer && trailPts.length >= 2 && (
                    <>
                      <Polyline
                        positions={trailPts}
                        pathOptions={{ color: "#ffffff", weight: isSel ? 7 : 5, opacity: 0.85 }}
                      />
                      <Polyline
                        positions={trailPts}
                        pathOptions={{ color: trailCol, weight: isSel ? 4.5 : 3.2, opacity: 0.96 }}
                      />
                    </>
                  )}
                  <Marker
                    position={[fp.lat, fp.lon]}
                    icon={makeSimulatedMoverIcon(fp, prefersReducedMotion && !isSel)}
                    zIndexOffset={isSel ? 980 : 740}
                    eventHandlers={{
                      click: () => onSelectVehicle?.(fp.vehicleId),
                    }}
                  >
                    <Popup>
                      <div className="min-w-[185px] text-[12px]">
                        <div className="font-semibold text-[#08776d]">
                          Live Simulation · {fp.vehicleId}
                        </div>
                        <div className="mt-0.5 tabular-nums">
                          SOC: <strong>{fp.socPct.toFixed(1)}%</strong>
                          {fp.speedKmh != null && (
                            <span>
                              {" "}
                              · <strong>{Math.round(fp.speedKmh)} km/h</strong>
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#526775]">{fp.statusLabel}</div>
                      </div>
                    </Popup>
                  </Marker>
                </Fragment>
              );
            })}

          {/* Small Rotating Live-Tracking EV Vehicle Icon */}
          {simulatedVehiclePosition && (
            <Marker
              position={[simulatedVehiclePosition.lat, simulatedVehiclePosition.lon]}
              icon={makeSimulatedMoverIcon(simulatedVehiclePosition, prefersReducedMotion)}
              zIndexOffset={1000}
            >
              <Popup>
                <div className="min-w-[190px] text-[12px]">
                  <div className="font-semibold text-[#08776d]">
                    Simulated Replay ({simulatedVehiclePosition.vehicleId})
                  </div>
                  <div className="mt-0.5 tabular-nums">
                    Est. Battery SOC: <strong>{simulatedVehiclePosition.socPct.toFixed(1)}%</strong>
                    {simulatedVehiclePosition.speedKmh != null && (
                      <span>
                        {" "}
                        · Speed: <strong>{Math.round(simulatedVehiclePosition.speedKmh)} km/h</strong>
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#526775]">
                    {simulatedVehiclePosition.statusLabel}
                  </div>
                </div>
              </Popup>
            </Marker>
          )}
        </MapContainer>

        {tileOffline && (
          <div className="absolute bottom-9 left-2 z-[500] rounded-[6px] border border-[#f3d19e] bg-[var(--status-warning-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--status-warning-text)]">
            Map tiles partially offline — station &amp; route overlays remain interactive below.
          </div>
        )}

        {/* Bottom-Left Compact Real-World Map Legend */}
        <div className="pointer-events-none absolute bottom-2 left-2 z-[450] hidden max-w-[calc(100%-220px)] flex-wrap items-center gap-2 rounded-[7px] border border-slate-200/80 bg-white/92 px-2.5 py-1 text-[10px] font-semibold text-slate-700 shadow-sm backdrop-blur-sm sm:flex">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-[#08776d]" /> EV Moving
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-[#7c3aed]" /> Charging
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-[#b42318]" /> Critical / Offline
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#0284c7]" /> Primary Hub
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#087568]" /> Backup Hub
          </span>
        </div>
      </div>

      {/* Transparent Map Coverage & Source Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] tabular-nums">
        <span>
          Stations displayed: <strong>{ocmCount} actual OCM</strong> +{" "}
          <strong>{fixtureCount} demo corridor fixtures</strong> ({dedupedChargers.length} total)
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

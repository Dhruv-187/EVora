import { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  MapPin,
  Plus,
  Route as RouteIcon,
  Sparkles,
  Trash2,
} from "lucide-react";
import { extractApiError } from "../api/client";
import { isTrainedMlSource } from "../api/optimization";
import {
  calculateDetour,
  evaluateRouteReliability,
  getRouteAlternatives,
  getRouteMatrix,
  planRouteWithCharging,
} from "../api/routing";
import { NagpurMap } from "../components/NagpurMap";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { useAppState } from "../context/AppStateContext";
import type { DemoOrder, RouteEvaluation } from "../types/voltguard";
import { sanitizeDecimalText, validateNumericField } from "../utils/numberInput";

const UNASSIGNED_REASON_LABELS: Record<string, string> = {
  payload_exceeded: "Payload exceeded capacity",
  insufficient_battery: "Insufficient battery reserve",
  deadline_infeasible: "Deadline infeasible",
  no_vehicle_available: "No eligible vehicle available",
};

export function DispatchPage() {
  const {
    vehicles,
    orders,
    upsertOrder,
    chargers,
    fleetOptResult,
    fleetOptLoading,
    fleetOptError,
    runLiveFleetOptimize,
  } = useAppState();

  // Step 1: Enter Delivery Details (string-backed numerics)
  const [orderIdInput, setOrderIdInput] = useState("#1024");
  const [originInput, setOriginInput] = useState("Sitabuldi Central Depot, Nagpur");
  const [destInput, setDestInput] = useState("MIHAN Logistics Park, Nagpur");
  const [originCoords, setOriginCoords] = useState<{ lat: number; lon: number }>({
    lat: 21.1484,
    lon: 79.084,
  });
  const [destCoords, setDestCoords] = useState<{ lat: number; lon: number }>({
    lat: 21.0385,
    lon: 79.037,
  });
  const [useFreeFormAddress, setUseFreeFormAddress] = useState(false);
  const [waypoints, setWaypoints] = useState<string[]>([]);
  const [payloadStr, setPayloadStr] = useState("620");
  const [deadlineStr, setDeadlineStr] = useState("95");
  const [selectedVehicleId, setSelectedVehicleId] = useState("EV-07");
  const [useMlModel, setUseMlModel] = useState(true);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Step 2: Candidate Route Results
  const [planningLoading, setPlanningLoading] = useState(false);
  const [planningError, setPlanningError] = useState<string | null>(null);
  const [routeSource, setRouteSource] = useState<string | null>(null);
  const [energySource, setEnergySource] = useState<string | null>(null);
  const [evaluations, setEvaluations] = useState<RouteEvaluation[]>([]);
  const [matrixResult, setMatrixResult] = useState<any>(null);
  const [planChargingResult, setPlanChargingResult] = useState<any>(null);
  const [selectedCandidateIdx, setSelectedCandidateIdx] = useState(0);
  const [detourStationId, setDetourStationId] = useState("CS-09");
  const [detourLoading, setDetourLoading] = useState(false);
  const [detourResult, setDetourResult] = useState<any>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const routeReqSeqRef = useRef(0);

  const handleFindBestRoute = async () => {
    const errs: Record<string, string> = {};
    if (!originInput.trim()) errs.origin = "Starting location is required.";
    if (!destInput.trim()) errs.dest = "Destination is required.";
    const vPay = validateNumericField(payloadStr, { label: "Payload (kg)", min: 1, max: 10000 });
    const vDead = validateNumericField(deadlineStr, { label: "Delivery deadline (min)", min: 10, max: 1440 });
    if (!vPay.valid) errs.payload = vPay.error;
    if (!vDead.valid) errs.deadline = vDead.error;
    setFormErrors(errs);
    if (Object.keys(errs).length > 0 || !vPay.valid || !vDead.valid) return;

    const seq = ++routeReqSeqRef.current;
    setPlanningLoading(true);
    setPlanningError(null);
    setSavedNotice(null);

    try {
      const targetVeh = vehicles.find((v) => v.vehicle_id === selectedVehicleId) ?? vehicles[0];
      const origPayload = useFreeFormAddress
        ? { address: originInput.trim() }
        : { lat: originCoords.lat, lon: originCoords.lon, address: originInput.trim() };
      const destPayload = useFreeFormAddress
        ? { address: destInput.trim() }
        : { lat: destCoords.lat, lon: destCoords.lon, address: destInput.trim() };
      const wpPayloads = waypoints
        .filter((w) => w.trim().length > 0)
        .map((w) => ({ address: w.trim() }));

      const [altRes, relRes, planRes] = await Promise.all([
        getRouteAlternatives({
          origin: origPayload,
          destination: destPayload,
          waypoints: wpPayloads,
          max_alternatives: 3,
          optimize_waypoint_order: wpPayloads.length >= 2,
        }),
        evaluateRouteReliability({
          vehicle: {
            vehicle_id: targetVeh.vehicle_id,
            ml_vehicle_type: useMlModel ? "Roewe E50" : undefined,
            vehicle_type: targetVeh.model,
            battery_capacity_kwh: targetVeh.battery_capacity_kwh,
            current_soc_pct: targetVeh.soc_pct,
            min_reserve_soc_pct: targetVeh.min_reserve_soc_pct,
            target_charge_soc_pct: targetVeh.target_charge_soc_pct,
            soh_pct: targetVeh.soh_scenario_assumption_pct,
            max_payload_kg: targetVeh.max_payload_kg,
            consumption_kwh_per_km: targetVeh.consumption_kwh_per_km,
            max_dc_power_kw: targetVeh.max_dc_power_kw,
            max_ac_power_kw: targetVeh.max_ac_power_kw,
            supported_connectors: targetVeh.supported_connectors,
          },
          origin: origPayload,
          destination: destPayload,
          payload_kg: vPay.value,
          deadline_min: vDead.value,
          max_alternatives: 3,
          corridor_km: 12,
          station_catalog: chargers,
        }),
        planRouteWithCharging({
          origin: origPayload,
          destination: destPayload,
          waypoints: wpPayloads,
          max_alternatives: 2,
          optimize_waypoint_order: wpPayloads.length >= 2,
          corridor_km: 12,
          include_road_detours: true,
          include_schedule: true,
          station_catalog: chargers,
          vehicle: {
            vehicle_id: targetVeh.vehicle_id,
            ml_vehicle_type: useMlModel ? "Roewe E50" : undefined,
            vehicle_type: targetVeh.model,
            battery_capacity_kwh: targetVeh.battery_capacity_kwh,
            current_soc_pct: targetVeh.soc_pct,
            target_soc_pct: targetVeh.target_charge_soc_pct,
            min_reserve_soc_pct: targetVeh.min_reserve_soc_pct,
            max_dc_power_kw: targetVeh.max_dc_power_kw,
            max_ac_power_kw: targetVeh.max_ac_power_kw,
            supported_connectors: targetVeh.supported_connectors,
            consumption_kwh_per_km: targetVeh.consumption_kwh_per_km,
          },
        }),
      ]);

      if (seq !== routeReqSeqRef.current) return;
      setRouteSource(altRes.data_source);
      setEnergySource(relRes.energy_source);
      setEvaluations(relRes.route_evaluations || []);
      setPlanChargingResult(planRes);
      setSelectedCandidateIdx(0);
      setDetourResult(null);

      if (wpPayloads.length >= 1) {
        const matRes = await getRouteMatrix({
          locations: [origPayload, ...wpPayloads, destPayload],
          compute_tsp_order: true,
        });
        if (seq === routeReqSeqRef.current) setMatrixResult(matRes);
      } else {
        setMatrixResult(null);
      }
    } catch (err) {
      if (seq === routeReqSeqRef.current) setPlanningError(extractApiError(err));
    } finally {
      if (seq === routeReqSeqRef.current) setPlanningLoading(false);
    }
  };

  const handleCalculateDetour = async () => {
    const ch = chargers.find((c) => c.id === detourStationId) ?? chargers[0];
    if (!ch) return;
    setDetourLoading(true);
    setPlanningError(null);
    try {
      const origPayload = useFreeFormAddress
        ? { address: originInput.trim() }
        : { lat: originCoords.lat, lon: originCoords.lon, address: originInput.trim() };
      const destPayload = useFreeFormAddress
        ? { address: destInput.trim() }
        : { lat: destCoords.lat, lon: destCoords.lon, address: destInput.trim() };
      const res = await calculateDetour({
        origin: origPayload,
        destination: destPayload,
        charger_station_id: ch.id,
        charger_location: { lat: ch.location.lat, lon: ch.location.lon },
        include_geometry: true,
      });
      setDetourResult(res);
    } catch (err) {
      setPlanningError(extractApiError(err));
    } finally {
      setDetourLoading(false);
    }
  };

  const handleSaveToQueue = () => {
    const vPay = validateNumericField(payloadStr, { label: "Payload", min: 1, max: 10000 });
    const vDead = validateNumericField(deadlineStr, { label: "Deadline", min: 10, max: 1440 });
    if (!vPay.valid || !vDead.valid) {
      setFormErrors({
        payload: vPay.valid ? "" : vPay.error,
        deadline: vDead.valid ? "" : vDead.error,
      });
      return;
    }
    const chosen = evaluations[selectedCandidateIdx] ?? evaluations[0];
    const id = orderIdInput.trim() || `#${Math.floor(1031 + Math.random() * 60)}`;
    const newOrder: DemoOrder = {
      order_id: id,
      origin: {
        address: originInput.trim(),
        lat: originCoords.lat,
        lon: originCoords.lon,
        label: originInput.trim(),
      },
      destination: {
        address: destInput.trim(),
        lat: destCoords.lat,
        lon: destCoords.lon,
        label: destInput.trim(),
      },
      waypoints: waypoints.filter((w) => w.trim()).map((w) => ({ address: w.trim() })),
      payload_kg: vPay.value,
      deadline_ist: `${vDead.value} min window`,
      deadline_min: vDead.value,
      priority: 1,
      assigned_vehicle_id: selectedVehicleId,
      plan_status: chosen?.is_battery_feasible ? "In transit" : "Reserve risk",
      eta_ist: "14:41",
      distance_km: chosen?.distance_km,
      duration_min: chosen?.duration_min,
      estimated_energy_kwh: chosen?.estimated_energy_kwh,
      conservative_energy_kwh: chosen?.conservative_energy_kwh,
      arrival_soc_pct: chosen?.arrival_soc_without_charge_pct,
      resilience_score: chosen?.resilience_score,
    };
    upsertOrder(newOrder);
    setSavedNotice(`Delivery ${id} saved to Dispatch Queue cleanly.`);
  };

  const activeEval = evaluations[selectedCandidateIdx] ?? evaluations[0];
  const recommendedAssignment = fleetOptResult?.assignments?.[0] ?? null;

  const getStationLabel = (stationId: string | null | undefined) => {
    if (!stationId) return "None required";
    return chargers.find((c) => c.id === stationId)?.name ?? stationId;
  };

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[29px] font-semibold leading-[36px] text-[var(--text-primary)]">
            Plan Delivery
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Three-step route comparison, energy feasibility verification, and vehicle assignment
          </p>
        </div>
        <button
          type="button"
          disabled={fleetOptLoading}
          onClick={() => void runLiveFleetOptimize(orders, useMlModel)}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white transition-colors duration-150 hover:bg-[var(--brand-hover)] disabled:opacity-60 sm:min-h-[36px] sm:w-auto"
        >
          <Sparkles className="h-3.5 w-3.5" />
          {fleetOptLoading ? "Optimizing Queue…" : "Optimize Fleet Queue"}
        </button>
      </div>

      {/* 3-Step Workflow Guide */}
      <div className="grid gap-2 md:grid-cols-3">
        {[
          { step: "1", title: "Enter Delivery Details", sub: "Locations, payload, deadline & vehicle", done: true },
          { step: "2", title: "Compare Routes", sub: "Travel time, energy & charging stops", done: evaluations.length > 0 },
          { step: "3", title: "Confirm Assignment", sub: "Assign recommended vehicle to queue", done: Boolean(fleetOptResult?.assignments?.length) },
        ].map((s) => (
          <div
            key={s.step}
            className={`flex items-center gap-3 rounded-[8px] border px-3.5 py-2.5 ${
              s.done ? "border-[var(--brand-action)] bg-[var(--brand-selected)]" : "border-[var(--border-subtle)] bg-[var(--surface-card)]"
            }`}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-action)] text-[11px] font-bold text-white">
              {s.step}
            </span>
            <div>
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">{s.title}</div>
              <div className="text-[11px] text-[var(--text-secondary)]">{s.sub}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Step 1 & Step 2 Main Split */}
      <div className="grid min-w-0 gap-4 lg:grid-cols-12">
        {/* STEP 1: Enter Delivery Details */}
        <div className="min-w-0 space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-[17px] font-semibold">1. Enter Delivery Details</h2>
            <select
              aria-label="Select Nagpur preset route"
              value=""
              onChange={(e) => {
                if (e.target.value === "mihan") {
                  setOriginInput("Sitabuldi Central Depot, Nagpur");
                  setDestInput("MIHAN Logistics Park, Nagpur");
                  setOriginCoords({ lat: 21.1484, lon: 79.084 });
                  setDestCoords({ lat: 21.0385, lon: 79.037 });
                  setUseFreeFormAddress(false);
                } else if (e.target.value === "hingna") {
                  setOriginInput("Sitabuldi Central Depot, Nagpur");
                  setDestInput("Hingna MIDC Industrial Estate, Nagpur");
                  setOriginCoords({ lat: 21.1484, lon: 79.084 });
                  setDestCoords({ lat: 21.1018, lon: 78.983 });
                  setUseFreeFormAddress(false);
                }
              }}
              className="min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[12px] font-medium sm:min-h-[32px] sm:w-auto"
            >
              <option value="">Nagpur presets…</option>
              <option value="mihan">Sitabuldi → MIHAN</option>
              <option value="hingna">Sitabuldi → Hingna MIDC</option>
            </select>
          </div>

          <div className="grid grid-cols-1 gap-2.5 text-[12px] sm:grid-cols-2">
            <label className="block">
              <span className="text-[var(--text-secondary)]">Order ID</span>
              <input
                type="text"
                value={orderIdInput}
                onChange={(e) => setOrderIdInput(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 font-medium sm:min-h-[36px]"
              />
            </label>
            <label className="block">
              <span className="text-[var(--text-secondary)]">Vehicle</span>
              <select
                value={selectedVehicleId}
                onChange={(e) => setSelectedVehicleId(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 font-medium sm:min-h-[36px]"
              >
                {vehicles.map((v) => (
                  <option key={v.vehicle_id} value={v.vehicle_id}>
                    {v.vehicle_id} · {v.model} ({v.soc_pct}% SOC)
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="space-y-2 text-[12px]">
            <label className="block">
              <span className="text-[var(--text-secondary)]">Starting Location</span>
              <input
                type="text"
                value={originInput}
                onChange={(e) => {
                  setOriginInput(e.target.value);
                  setFormErrors((p) => ({ ...p, origin: "" }));
                }}
                className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 font-medium sm:min-h-[36px]"
              />
              {formErrors.origin && <span className="text-[11px] text-[var(--status-critical-text)]">{formErrors.origin}</span>}
            </label>

            <label className="block">
              <span className="text-[var(--text-secondary)]">Destination</span>
              <input
                type="text"
                value={destInput}
                onChange={(e) => {
                  setDestInput(e.target.value);
                  setFormErrors((p) => ({ ...p, dest: "" }));
                }}
                className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 font-medium sm:min-h-[36px]"
              />
              {formErrors.dest && <span className="text-[11px] text-[var(--status-critical-text)]">{formErrors.dest}</span>}
            </label>
          </div>

          {/* Optional Intermediate Stops */}
          <div className="space-y-1.5 text-[12px]">
            <div className="flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">Optional Intermediate Stops</span>
              <button
                type="button"
                onClick={() => setWaypoints((w) => [...w, "Wardha Road, Nagpur"])}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-[6px] px-2 text-[11px] font-semibold text-[var(--brand-action)] hover:bg-[var(--brand-selected)]"
              >
                <Plus className="h-3 w-3" /> Add Stop
              </button>
            </div>
            {waypoints.map((wp, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={wp}
                  onChange={(e) =>
                    setWaypoints((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                  }
                  className="min-h-[44px] flex-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 sm:min-h-[34px]"
                />
                <button
                  type="button"
                  onClick={() => setWaypoints((prev) => prev.filter((_, i) => i !== idx))}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[6px] text-[var(--status-critical-text)] hover:bg-red-50 sm:min-h-[34px] sm:min-w-[34px]"
                  aria-label="Remove stop"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-[12px]">
            <label className="block">
              <span className="text-[var(--text-secondary)]">Payload (kg)</span>
              <input
                type="text"
                inputMode="decimal"
                value={payloadStr}
                onChange={(e) => {
                  setPayloadStr(sanitizeDecimalText(e.target.value));
                  setFormErrors((p) => ({ ...p, payload: "" }));
                }}
                className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 font-medium sm:min-h-[36px]"
              />
              {formErrors.payload && <span className="text-[11px] text-[var(--status-critical-text)]">{formErrors.payload}</span>}
            </label>
            <label className="block">
              <span className="text-[var(--text-secondary)]">Delivery Deadline (min)</span>
              <input
                type="text"
                inputMode="decimal"
                value={deadlineStr}
                onChange={(e) => {
                  setDeadlineStr(sanitizeDecimalText(e.target.value));
                  setFormErrors((p) => ({ ...p, deadline: "" }));
                }}
                className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 font-medium sm:min-h-[36px]"
              />
              {formErrors.deadline && <span className="text-[11px] text-[var(--status-critical-text)]">{formErrors.deadline}</span>}
            </label>
          </div>

          <div className="flex flex-col gap-2 text-[12px] text-[var(--text-secondary)] sm:flex-row sm:flex-wrap sm:gap-3 sm:text-[11px]">
            <label className="flex min-h-[36px] cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={useMlModel}
                onChange={(e) => setUseMlModel(e.target.checked)}
                className="h-4 w-4 accent-[#087f7b]"
              />
              Use ML Energy Prediction (Roewe E50 proxy)
            </label>
            <label className="flex min-h-[36px] cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={useFreeFormAddress}
                onChange={(e) => setUseFreeFormAddress(e.target.checked)}
                className="h-4 w-4 accent-[#087f7b]"
              />
              Geocode free-form addresses
            </label>
          </div>

          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
            <button
              type="button"
              disabled={planningLoading}
              onClick={() => void handleFindBestRoute()}
              className="min-h-[44px] flex-1 rounded-[6px] bg-[var(--brand-action)] text-[13px] font-semibold text-white transition-colors duration-150 hover:bg-[var(--brand-hover)] disabled:opacity-60 sm:min-h-[36px]"
            >
              {planningLoading ? "Finding Best Route…" : "Find Best Route"}
            </button>
            <button
              type="button"
              onClick={handleSaveToQueue}
              className="min-h-[44px] rounded-[6px] border border-[var(--border-strong)] bg-white px-3 text-[12px] font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--surface-secondary)] sm:min-h-[36px]"
            >
              Save to Queue
            </button>
          </div>

          {planningError && (
            <div className="flex items-start gap-2 rounded-[6px] bg-[var(--status-critical-surface)] p-2.5 text-[12px] text-[var(--status-critical-text)]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{planningError}</span>
            </div>
          )}
          {savedNotice && (
            <div className="rounded-[6px] bg-[var(--brand-selected)] px-3 py-2 text-[12px] font-medium text-[var(--brand-action)]">
              {savedNotice}
            </div>
          )}
        </div>

        {/* STEP 2: Compare Routes + Interactive Map */}
        <div className="min-w-0 space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[17px] font-semibold">2. Compare Routes</h2>
            <div className="flex items-center gap-2">
              {routeSource && <ProvenanceBadge source="Estimated Route" compact />}
              {energySource && (
                <ProvenanceBadge
                  source={
                    activeEval?.within_training_range === false
                      ? "Unverified"
                      : isTrainedMlSource(energySource)
                      ? "Predicted — ML"
                      : "Predicted — Physics"
                  }
                  compact
                />
              )}
            </div>
          </div>

          {evaluations.length > 0 ? (
            <>
              <NagpurMap
                vehicles={vehicles.filter((v) => v.vehicle_id === selectedVehicleId)}
                chargers={chargers.filter((c) => ["CS-12", "CS-09", "CS-19", "CS-04"].includes(c.id))}
                selectedVehicleId={selectedVehicleId}
                stationLabelMode="name"
                primaryRouteGeoJson={
                  detourResult?.detour_geometry?.coordinates ?? activeEval?.geometry?.coordinates
                }
                altRouteGeoJson={
                  detourResult ? activeEval?.geometry?.coordinates : evaluations[1]?.geometry?.coordinates
                }
                showAllVehicleRoutes={false}
                fitBoundsPoints={[
                  [originCoords.lat, originCoords.lon],
                  [destCoords.lat, destCoords.lon],
                ]}
                fitBoundsKey={`dispatch-${originCoords.lat}-${destCoords.lat}`}
                heightClassName="h-[280px]"
              />

              {/* Candidate Route Cards */}
              <div className="grid gap-2.5 md:grid-cols-2">
                {evaluations.map((ev, idx) => {
                  const recStation = getStationLabel(ev.primary_charger_id);
                  const feasibilityLabel =
                    ev.within_training_range === false
                      ? "Prediction Unverified"
                      : ev.is_battery_feasible
                      ? "Feasible"
                      : ev.needs_mandatory_charging
                      ? "Charging Required"
                      : "Reserve Risk";

                  return (
                    <div
                      key={ev.route_id}
                      onClick={() => setSelectedCandidateIdx(idx)}
                      className={`cursor-pointer rounded-[8px] border p-3 text-[12px] ${
                        selectedCandidateIdx === idx
                          ? "border-[var(--brand-action)] bg-[var(--brand-selected)]"
                          : "border-[var(--border-subtle)] bg-[var(--surface-secondary)]"
                      }`}
                    >
                      <div className="flex items-center justify-between font-semibold">
                        <span>{idx === 0 ? "Recommended Route" : `Alternative Route ${idx}`}</span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            ev.is_battery_feasible
                              ? "bg-[#e8f6f5] text-[#087647]"
                              : "bg-[#fffbeb] text-[#925009]"
                          }`}
                        >
                          {feasibilityLabel}
                        </span>
                      </div>

                      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] tabular-nums">
                        <span>Distance: <strong>{ev.distance_km} km</strong></span>
                        <span>Est. Travel Time: <strong>{ev.total_trip_duration_min} min</strong></span>
                        <span>
                          Energy Req.: <strong>{ev.conservative_energy_kwh ?? ev.estimated_energy_kwh} kWh</strong>
                        </span>
                        <span>
                          Arrival SOC: <strong>{ev.arrival_soc_without_charge_pct}%</strong>
                        </span>
                      </div>

                      <div className="mt-1.5 border-t border-[var(--border-subtle)] pt-1.5 text-[11px]">
                        <div>
                          <strong>Recommended Station:</strong> {recStation}
                        </div>
                        <div className="text-[var(--text-secondary)]">
                          <strong>Charging Req.:</strong>{" "}
                          {ev.needs_mandatory_charging
                            ? `Mandatory stop (${ev.estimated_charge_duration_min} min)`
                            : ev.needs_preventive_charging
                            ? "Preventive stop advised"
                            : "Direct trip feasible"}
                        </div>
                        <div className="mt-0.5 text-[var(--text-muted)]">{ev.explanation}</div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Optional Detour Estimator + TSP Sequence */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5 text-[12px]">
                <div className="flex flex-wrap items-center gap-2">
                  <MapPin className="h-3.5 w-3.5 text-[var(--brand-action)]" />
                  <span className="font-medium">Inspect charging detour via:</span>
                  <select
                    value={detourStationId}
                    onChange={(e) => setDetourStationId(e.target.value)}
                    className="h-7 rounded border border-[var(--border-subtle)] bg-white px-2 text-[11px]"
                  >
                    {chargers.slice(0, 6).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.max_power_kw} kW)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={detourLoading}
                    onClick={() => void handleCalculateDetour()}
                    className="h-7 rounded-[5px] border border-[var(--brand-action)] bg-white px-2.5 text-[11px] font-semibold text-[var(--brand-action)]"
                  >
                    {detourLoading ? "Checking…" : "Check Detour"}
                  </button>
                </div>
                {detourResult && (
                  <span className="text-[11px] font-semibold tabular-nums text-[var(--brand-action)]">
                    +{detourResult.extra_distance_km} km · +{detourResult.extra_duration_min} min ({detourResult.detour_total_distance_km} km total)
                  </span>
                )}
              </div>

              {matrixResult?.suggested_stop_order && (
                <div className="rounded-[6px] bg-[var(--brand-selected)] p-2.5 text-[12px]">
                  <strong>Suggested Stop Sequence:</strong> {matrixResult.suggested_stop_order.order_ids.join(" → ")} (
                  {matrixResult.suggested_stop_order.total_distance_km} km · {matrixResult.suggested_stop_order.total_duration_min} min)
                </div>
              )}

              {planChargingResult?.plans?.[0]?.charging?.primary_station && (
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Primary corridor stop: <strong>{planChargingResult.plans[0].charging.primary_station.charger.name}</strong> · Est. charge duration:{" "}
                  <strong>{planChargingResult.plans[0].charging.primary_station.estimated_charge_duration_min} min</strong>
                </div>
              )}
            </>
          ) : (
            <div className="flex h-[320px] flex-col items-center justify-center rounded-[8px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-secondary)] p-6 text-center">
              <RouteIcon className="h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-2 text-[14px] font-semibold text-[var(--text-primary)]">
                Enter delivery details and click Find Best Route
              </p>
              <p className="mt-1 max-w-[380px] text-[12px] text-[var(--text-secondary)]">
                Compare distance, travel duration, energy requirements, battery reserve arrival SOC, and charging stations.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* STEP 3: Confirm Assignment (Queue, Optimization Recommendation & Unassigned Reasons) */}
      <div className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
              3. Confirm Assignment &amp; Unassigned Orders
            </h2>
            <p className="text-[12px] text-[var(--text-secondary)]">
              Click any order row to inspect or edit in the planner above.
            </p>
          </div>
          {recommendedAssignment && (
            <span className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--brand-selected)] px-3 py-1 text-[12px] font-semibold text-[var(--brand-action)]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Top Optimized Match: Order {recommendedAssignment.order_id} → {recommendedAssignment.vehicle_id}
            </span>
          )}
        </div>

        {fleetOptError && (
          <div className="rounded-[6px] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] text-[var(--status-critical-text)]">
            {fleetOptError}
          </div>
        )}

        {/* Mobile Order Cards (<md) */}
        <div className="space-y-2 md:hidden">
          {orders.map((o) => (
            <button
              key={`m-${o.order_id}`}
              type="button"
              onClick={() => {
                setOrderIdInput(o.order_id);
                setOriginInput(o.origin.address);
                setDestInput(o.destination.address);
                setOriginCoords({ lat: o.origin.lat, lon: o.origin.lon });
                setDestCoords({ lat: o.destination.lat, lon: o.destination.lon });
                setPayloadStr(String(o.payload_kg));
                setDeadlineStr(String(o.deadline_min));
                if (o.assigned_vehicle_id) setSelectedVehicleId(o.assigned_vehicle_id);
              }}
              className="w-full rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-left text-[12px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">
                  {o.order_id} · {o.assigned_vehicle_id ?? "Unassigned"}
                </span>
                <span
                  className={`shrink-0 whitespace-nowrap rounded-[5px] px-2 py-0.5 text-[11px] font-semibold ${
                    o.plan_status === "Reserve risk"
                      ? "bg-[var(--status-critical-surface)] text-[var(--status-critical-text)]"
                      : o.plan_status === "Delayed"
                      ? "bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]"
                      : "bg-[var(--brand-selected)] text-[var(--brand-action)]"
                  }`}
                >
                  {o.plan_status}
                </span>
              </div>
              <div className="mt-1 text-[var(--text-secondary)]">
                {o.origin.label ?? "Nagpur Depot"} → {o.destination.label} · {o.payload_kg} kg
              </div>
            </button>
          ))}
        </div>

        {/* Desktop Dispatch Queue Table */}
        <div className="hidden min-w-0 overflow-x-auto rounded-[6px] border border-[var(--border-subtle)] md:block">
          <table className="w-full min-w-[600px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="bg-[var(--surface-secondary)] text-[11px] font-semibold text-[var(--text-secondary)]">
                <th className="px-3 py-2">Order</th>
                <th className="px-3 py-2">Route</th>
                <th className="px-3 py-2">Payload</th>
                <th className="px-3 py-2">Assigned Vehicle</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {orders.map((o) => (
                <tr
                  key={o.order_id}
                  onClick={() => {
                    setOrderIdInput(o.order_id);
                    setOriginInput(o.origin.address);
                    setDestInput(o.destination.address);
                    setOriginCoords({ lat: o.origin.lat, lon: o.origin.lon });
                    setDestCoords({ lat: o.destination.lat, lon: o.destination.lon });
                    setPayloadStr(String(o.payload_kg));
                    setDeadlineStr(String(o.deadline_min));
                    if (o.assigned_vehicle_id) setSelectedVehicleId(o.assigned_vehicle_id);
                  }}
                  className="cursor-pointer hover:bg-[var(--surface-secondary)]"
                >
                  <td className="px-3 py-2 font-semibold">{o.order_id}</td>
                  <td className="px-3 py-2">{o.origin.label ?? "Nagpur Depot"} → {o.destination.label}</td>
                  <td className="px-3 py-2 tabular-nums">{o.payload_kg} kg</td>
                  <td className="px-3 py-2 font-medium">{o.assigned_vehicle_id ?? "Unassigned"}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`inline-block rounded-[5px] px-2 py-0.5 text-[11px] font-semibold ${
                        o.plan_status === "Reserve risk"
                          ? "bg-[var(--status-critical-surface)] text-[var(--status-critical-text)]"
                          : o.plan_status === "Delayed"
                          ? "bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]"
                          : "bg-[var(--brand-selected)] text-[var(--brand-action)]"
                      }`}
                    >
                      {o.plan_status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Optimization Assignment Results & Unassigned Orders */}
        {fleetOptResult && (
          <div className="grid gap-3 pt-1 md:grid-cols-2">
            <div className="space-y-2">
              <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                Optimized Vehicle Assignments ({fleetOptResult.assignments.length})
              </div>
              {fleetOptResult.assignments.map((a) => (
                <div
                  key={`${a.order_id}-${a.vehicle_id}`}
                  className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-2.5 text-[12px]"
                >
                  <div className="flex items-center justify-between font-semibold text-[var(--brand-action)]">
                    <span>Order {a.order_id} → {a.vehicle_id}</span>
                    <span className="tabular-nums">
                      {Number(a.conservative_energy_kwh ?? a.estimated_energy_kwh).toFixed(1)} kWh (cons.)
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {a.selection_explanation}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                Unassigned Orders &amp; Rejection Reasons ({fleetOptResult.unassigned_orders.length})
              </div>
              {fleetOptResult.unassigned_orders.length > 0 ? (
                fleetOptResult.unassigned_orders.map((u) => (
                  <div
                    key={u.order_id}
                    className="rounded-[6px] border border-red-200 bg-[var(--status-critical-surface)] p-2.5 text-[12px]"
                  >
                    <div className="font-semibold text-[var(--status-critical-text)]">
                      Order {u.order_id} · {UNASSIGNED_REASON_LABELS[u.reason] ?? u.reason}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{u.detail}</p>
                  </div>
                ))
              ) : (
                <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px] text-[var(--text-secondary)]">
                  All {fleetOptResult.fleet_summary.total_orders} queued deliveries assigned cleanly within payload, deadline, and battery limits. Unassigned orders appear here automatically if limits are exceeded.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BatteryCharging,
  ChevronDown,
  ChevronUp,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
} from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  analyzeBatteryFeasibility,
  analyzeCommercialTruckBattery,
} from "../api/battery";
import { estimateChargingProgressMl } from "../api/charging";
import { extractApiError } from "../api/client";
import {
  buildReplayWebSocketUrl,
  getCommercialBattery,
  getCommercialCharging,
  getCommercialEnergyHistory,
  getCommercialSummary,
  getCommercialTelemetry,
  getCommercialVehicles,
  getLatestMonitorTelemetry,
  getPassengerVehicles,
  submitGatewayTelemetry,
} from "../api/telemetry";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { useAppState } from "../context/AppStateContext";
import type { BatteryAnalysisResponse, CommercialVehicle } from "../types/voltguard";
import { sanitizeDecimalText, validateNumericField } from "../utils/numberInput";

type FleetTab = "overview" | "battery" | "history";

const STATUS_LABELS: Record<string, string> = {
  ENERGY_FEASIBLE: "Route Feasible",
  CHARGING_REQUIRED: "Charging Required",
  INTERMEDIATE_CHARGING_REQUIRED: "Intermediate Charging Required",
  UNVERIFIED_PREDICTION: "Prediction Unverified",
};

const FEASIBILITY_CASES = [
  { id: "ENERGY_FEASIBLE", label: "Route Feasible", soc: "76", soh: "95", distance: "18", duration: "28" },
  { id: "CHARGING_REQUIRED", label: "Charging Required", soc: "31", soh: "90", distance: "24", duration: "33" },
  {
    id: "INTERMEDIATE_CHARGING_REQUIRED",
    label: "Intermediate Charging Required",
    soc: "31",
    soh: "90",
    distance: "78",
    duration: "95",
  },
  {
    id: "UNVERIFIED_PREDICTION",
    label: "Prediction Unverified",
    soc: "65",
    soh: "92",
    distance: "135",
    duration: "180",
  },
];

function computeLiveFieldError(
  raw: string,
  rule: { label: string; min?: number; max?: number; integer?: boolean }
): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-" || trimmed === "." || trimmed === "-.") {
    return "";
  }
  const res = validateNumericField(raw, rule);
  return res.valid ? "" : res.error;
}

const BATTERY_RULES = {
  cap: { label: "Battery capacity", min: 5, max: 1000 },
  soc: { label: "Current SOC", min: 0, max: 100 },
  soh: { label: "Assumed SOH", min: 20, max: 100 },
  res: { label: "Minimum reserve", min: 0, max: 95 },
  dist: { label: "Route distance", min: 0.5, max: 2000 },
  dur: { label: "Route duration", min: 1, max: 2000 },
} as const;

export function FleetPage() {
  const {
    vehicles,
    selectedVehicle,
    selectVehicle,
    setVehicleDrawerOpen,
    recoveryPlanApplied,
    conflictResolvedToCs09,
  } = useAppState();

  const [activeTab, setActiveTab] = useState<FleetTab>("battery");
  const [registryFilter, setRegistryFilter] = useState<"all" | "risk" | "charging" | "ev07">("all");
  const [sortSocAsc, setSortSocAsc] = useState(false);

  // String-backed numeric fields so clearing / decimal typing NEVER snaps to 0
  const [analysisTarget, setAnalysisTarget] = useState<"Roewe E50" | "A" | "B" | "vehicle_history">("Roewe E50");
  const [capStr, setCapStr] = useState("24");
  const [socStr, setSocStr] = useState("31");
  const [sohStr, setSohStr] = useState("90");
  const [reserveStr, setReserveStr] = useState("10");
  const [distStr, setDistStr] = useState("24");
  const [durStr, setDurStr] = useState("33");

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [batteryLoading, setBatteryLoading] = useState(false);
  const [batteryError, setBatteryError] = useState<string | null>(null);
  const [batteryResult, setBatteryResult] = useState<BatteryAnalysisResponse | null>(null);
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [lastPresetName, setLastPresetName] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  // History & Telemetry state
  const [passengerSourceMsg, setPassengerSourceMsg] = useState<string>("Checking historical vehicle index…");
  const [commercialList, setCommercialList] = useState<CommercialVehicle[]>([]);
  const [selectedRecordNamespace, setSelectedRecordNamespace] = useState<"A" | "B" | "passenger" | "EV-07">("A");
  const [commercialBattery, setCommercialBattery] = useState<any>(null);
  const [commercialSummary, setCommercialSummary] = useState<any>(null);
  const [commercialEnergyHist, setCommercialEnergyHist] = useState<any>(null);
  const [commercialCharging, setCommercialCharging] = useState<any>(null);
  const [telemetryRows, setTelemetryRows] = useState<any[]>([]);
  const [datasetErrorMode, setDatasetErrorMode] = useState<string | null>(null);

  // Replay state
  const [replaySpeed, setReplaySpeed] = useState<120 | 240 | 600>(240);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayRecords, setReplayRecords] = useState<any[]>([]);
  const [replayProgress, setReplayProgress] = useState<{ current: number; total: number }>({
    current: 0,
    total: 0,
  });
  const [replayStatusMsg, setReplayStatusMsg] = useState<string>("Ready for Truck A or B replay");
  const wsRef = useRef<WebSocket | null>(null);

  // String-backed Gateway & Progress estimator inputs
  const [gwVehicleId, setGwVehicleId] = useState("EV-07");
  const [gwSocStr, setGwSocStr] = useState("31");
  const [gwPowerStr, setGwPowerStr] = useState("18.4");
  const [gwLoading, setGwLoading] = useState(false);
  const [gwLatest, setGwLatest] = useState<any>(null);
  const [gwError, setGwError] = useState<string | null>(null);

  const [cpTargetStr, setCpTargetStr] = useState("60");
  const [cpPowerStr, setCpPowerStr] = useState("30");
  const [cpElapsedStr, setCpElapsedStr] = useState("12");
  const [cpResult, setCpResult] = useState<any>(null);
  const [cpError, setCpError] = useState<string | null>(null);
  const [cpLoading, setCpLoading] = useState(false);

  const visibleFleetRows = useMemo(() => {
    const base = vehicles.filter((v) => {
      if (registryFilter === "ev07") return v.vehicle_id === "EV-07";
      if (registryFilter === "risk") return v.risk === "Critical" || (v.risk as string) === "High";
      if (registryFilter === "charging") return v.status === "Charging";
      return true;
    });
    if (sortSocAsc) return [...base].sort((a, b) => a.soc_pct - b.soc_pct);
    return base;
  }, [vehicles, registryFilter, sortSocAsc]);

  // Derived preview capacity strictly bounded to valid numeric ranges (never renders >100% or negative)
  const [committedGauge, setCommittedGauge] = useState({
    cap: 24,
    soc: 31,
    soh: 90,
    res: 10,
    effCap: 21.6,
    currKwh: 6.7,
    resKwh: 2.16,
    availKwh: 4.54,
  });

  const syncGaugeFromStrings = (
    cStr: string,
    sStr: string,
    hStr: string,
    rStr: string
  ) => {
    const vCap = validateNumericField(cStr, BATTERY_RULES.cap);
    const vSoc = validateNumericField(sStr, BATTERY_RULES.soc);
    const vSoh = validateNumericField(hStr, BATTERY_RULES.soh);
    const vRes = validateNumericField(rStr, BATTERY_RULES.res);
    if (!vCap.valid || !vSoc.valid || !vSoh.valid || !vRes.valid) return;
    if (vSoc.value < vRes.value) return;
    const effCap = Number(((vCap.value * vSoh.value) / 100).toFixed(2));
    const currKwh = Number(((effCap * vSoc.value) / 100).toFixed(2));
    const resKwh = Number(((effCap * vRes.value) / 100).toFixed(2));
    const availKwh = Number(Math.max(0, currKwh - resKwh).toFixed(2));
    setCommittedGauge({
      cap: vCap.value,
      soc: vSoc.value,
      soh: vSoh.value,
      res: vRes.value,
      effCap,
      currKwh,
      resKwh,
      availKwh,
    });
  };

  const hasGaugeInputIssue = useMemo(() => {
    const vCap = validateNumericField(capStr, BATTERY_RULES.cap);
    const vSoc = validateNumericField(socStr, BATTERY_RULES.soc);
    const vSoh = validateNumericField(sohStr, BATTERY_RULES.soh);
    const vRes = validateNumericField(reserveStr, BATTERY_RULES.res);
    if (!vCap.valid || !vSoc.valid || !vSoh.valid || !vRes.valid) return true;
    return vSoc.value < vRes.value;
  }, [capStr, socStr, sohStr, reserveStr]);

  const parsedPreview = committedGauge;

  const executeBatteryAnalysis = async (overrideStrings?: {
    soc?: string;
    soh?: string;
    distance?: string;
    duration?: string;
    target?: "Roewe E50" | "A" | "B" | "vehicle_history";
    presetLabel?: string | null;
  }) => {
    const rawCap = capStr;
    const rawSoc = overrideStrings?.soc ?? socStr;
    const rawSoh = overrideStrings?.soh ?? sohStr;
    const rawRes = reserveStr;
    const rawDist = overrideStrings?.distance ?? distStr;
    const rawDur = overrideStrings?.duration ?? durStr;
    const targetMode = overrideStrings?.target ?? analysisTarget;

    if (overrideStrings?.presetLabel !== undefined) {
      if (overrideStrings.soc) setSocStr(overrideStrings.soc);
      if (overrideStrings.soh) setSohStr(overrideStrings.soh);
      if (overrideStrings.distance) setDistStr(overrideStrings.distance);
      if (overrideStrings.duration) setDurStr(overrideStrings.duration);
      syncGaugeFromStrings(
        rawCap,
        overrideStrings.soc ?? socStr,
        overrideStrings.soh ?? sohStr,
        rawRes
      );
      setLastPresetName(overrideStrings.presetLabel);
    } else {
      setLastPresetName(null);
    }

    const vCap = validateNumericField(rawCap, BATTERY_RULES.cap);
    const vSoc = validateNumericField(rawSoc, BATTERY_RULES.soc);
    const vSoh = validateNumericField(rawSoh, BATTERY_RULES.soh);
    const vRes = validateNumericField(rawRes, BATTERY_RULES.res);
    const vDist = validateNumericField(rawDist, BATTERY_RULES.dist);
    const vDur = validateNumericField(rawDur, BATTERY_RULES.dur);

    const errs: Record<string, string> = {};
    if (!vCap.valid) errs.cap = vCap.error;
    if (!vSoc.valid) errs.soc = vSoc.error;
    if (!vSoh.valid) errs.soh = vSoh.error;
    if (!vRes.valid) errs.res = vRes.error;
    if (!vDist.valid) errs.dist = vDist.error;
    if (!vDur.valid) errs.dur = vDur.error;

    if (vSoc.valid && vRes.valid && vSoc.value < vRes.value) {
      errs.res = "Minimum reserve cannot exceed current SOC for feasibility check.";
    }

    setFieldErrors(errs);
    if (Object.keys(errs).length > 0 || !vCap.valid || !vSoc.valid || !vSoh.valid || !vRes.valid || !vDist.valid || !vDur.valid) {
      setBatteryError("Resolve the highlighted validation errors before running battery analysis.");
      return;
    }

    syncGaugeFromStrings(rawCap, rawSoc, rawSoh, rawRes);

    const seq = ++reqSeqRef.current;
    setBatteryLoading(true);
    setBatteryError(null);

    try {
      let data: BatteryAnalysisResponse;
      if (targetMode === "A" || targetMode === "B") {
        data = await analyzeCommercialTruckBattery(targetMode, {
          battery_capacity_kwh: vCap.value,
          soc: vSoc.value,
          soh: vSoh.value,
          distance_km: vDist.value,
          duration_min: vDur.value,
          reserve_soc: vRes.value,
        });
      } else if (targetMode === "vehicle_history") {
        const sampleTrips = [
          { distance_km: 14.0, duration_min: 22, energy_kwh: 2.35 },
          { distance_km: 21.5, duration_min: 31, energy_kwh: 3.62 },
          { distance_km: 26.0, duration_min: 36, energy_kwh: 4.38 },
          { distance_km: 18.2, duration_min: 27, energy_kwh: 3.05 },
          { distance_km: 31.4, duration_min: 44, energy_kwh: 5.29 },
        ];
        data = await analyzeBatteryFeasibility({
          vehicle_type: selectedVehicle.model,
          battery_capacity_kwh: vCap.value,
          soc: vSoc.value,
          soh: vSoh.value,
          distance_km: vDist.value,
          duration_min: vDur.value,
          reserve_soc: vRes.value,
          historical_trips: sampleTrips,
        });
      } else {
        data = await analyzeBatteryFeasibility({
          vehicle_type: "Roewe E50",
          battery_capacity_kwh: vCap.value,
          soc: vSoc.value,
          soh: vSoh.value,
          distance_km: vDist.value,
          duration_min: vDur.value,
          reserve_soc: vRes.value,
        });
      }

      if (seq === reqSeqRef.current) {
        setBatteryResult(data);
      }
    } catch (err) {
      if (seq === reqSeqRef.current) {
        setBatteryError(extractApiError(err));
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setBatteryLoading(false);
      }
    }
  };

  useEffect(() => {
    void executeBatteryAnalysis();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadTelemetryNamespaces = async () => {
    try {
      const p = await getPassengerVehicles();
      setPassengerSourceMsg(
        p.total_vehicles > 0
          ? `${p.total_vehicles} historical passenger IDs loaded`
          : "0 passenger IDs (raw trip archive not attached locally)"
      );
    } catch {
      setPassengerSourceMsg("Historical passenger dataset unavailable");
    }

    try {
      const c = await getCommercialVehicles();
      setCommercialList(c.vehicles || []);
    } catch {
      // keep empty list if offline
    }
  };

  const loadCommercialDetails = async (truckId: "A" | "B") => {
    try {
      const [bat, sum, hist, chg, tel] = await Promise.all([
        getCommercialBattery(truckId),
        getCommercialSummary(truckId),
        getCommercialEnergyHistory(truckId),
        getCommercialCharging(truckId),
        getCommercialTelemetry(truckId, 40),
      ]);
      setCommercialBattery(bat);
      setCommercialSummary(sum);
      setCommercialEnergyHist(hist);
      setCommercialCharging(chg);
      setTelemetryRows(tel.records || []);
    } catch (err) {
      setReplayStatusMsg(`Dataset check failed: ${extractApiError(err)}`);
    }
  };

  useEffect(() => {
    if (activeTab === "history") {
      void loadTelemetryNamespaces();
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === "history" && (selectedRecordNamespace === "A" || selectedRecordNamespace === "B")) {
      void loadCommercialDetails(selectedRecordNamespace);
    }
  }, [activeTab, selectedRecordNamespace]);

  useEffect(() => {
    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  const startWebSocketReplay = (truckId: "A" | "B") => {
    if (wsRef.current) wsRef.current.close();
    setReplayRecords([]);
    setReplayProgress({ current: 0, total: 0 });
    setReplayPlaying(true);
    setReplayStatusMsg(`Streaming Truck ${truckId} historical replay at ${replaySpeed}x…`);

    const ws = new WebSocket(buildReplayWebSocketUrl(truckId, replaySpeed, 45));
    wsRef.current = ws;

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.event === "telemetry_update" && msg.telemetry) {
          setReplayProgress({ current: msg.record_number, total: msg.total_records });
          setReplayRecords((prev) => [
            ...prev.slice(-39),
            {
              idx: msg.record_number,
              time: String(msg.telemetry.timestamp_utc || "").slice(11, 19),
              soc_pct: msg.telemetry.soc_pct ?? null,
              speed_kmh: msg.telemetry.speed_kmh ?? 0,
              range_km: msg.telemetry.range_km ?? 0,
              power_kw: msg.telemetry.charging_power_kw ?? 0,
              temp_c: msg.telemetry.ambient_temp_c ?? 0,
              charging_status: msg.telemetry.charging_status ?? "unknown",
              timestamp_utc: msg.telemetry.timestamp_utc,
            },
          ]);
        } else if (msg.event === "replay_completed") {
          setReplayPlaying(false);
          setReplayStatusMsg(`Historical replay finished for Truck ${truckId}.`);
        } else if (msg.error || msg.event === "replay_error") {
          setReplayPlaying(false);
          setReplayStatusMsg(msg.error || msg.detail || "Replay error");
        }
      } catch {
        // ignore malformed packet
      }
    };

    ws.onerror = () => {
      setReplayPlaying(false);
      setReplayStatusMsg("Replay stream unavailable. Check ML Engine connectivity.");
    };

    ws.onclose = () => {
      setReplayPlaying(false);
    };
  };

  const stopWebSocketReplay = () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setReplayPlaying(false);
  };

  const runGatewayIngestAndVerify = async () => {
    const vSoc = validateNumericField(gwSocStr, { label: "SOC", min: 0, max: 100 });
    const vPow = validateNumericField(gwPowerStr, { label: "Charging power", min: 0, max: 500 });
    if (!vSoc.valid || !vPow.valid) {
      setGwError(!vSoc.valid ? vSoc.error : !vPow.valid ? vPow.error : "Invalid reading");
      return;
    }
    setGwLoading(true);
    setGwError(null);
    try {
      await submitGatewayTelemetry({
        vehicle_id: gwVehicleId.trim() || "EV-07",
        timestamp: new Date().toISOString(),
        soc: vSoc.value,
        battery_temperature_c: 34.2,
        charging_power_kw: vPow.value,
        charging_status: "charging",
        source: "vehicle_gateway",
      });
      const latest = await getLatestMonitorTelemetry(gwVehicleId.trim() || "EV-07");
      setGwLatest(latest);
    } catch (err) {
      setGwError(extractApiError(err));
    } finally {
      setGwLoading(false);
    }
  };

  const runChargingProgressEstimate = async () => {
    const vTarget = validateNumericField(cpTargetStr, { label: "Target SOC", min: 1, max: 100 });
    const vPow = validateNumericField(cpPowerStr, { label: "Charger power", min: 1, max: 500 });
    const vEl = validateNumericField(cpElapsedStr, { label: "Elapsed time", min: 0, max: 600 });
    if (!vTarget.valid || !vPow.valid || !vEl.valid) {
      setCpError(!vTarget.valid ? vTarget.error : !vPow.valid ? vPow.error : !vEl.valid ? vEl.error : "Invalid values");
      return;
    }
    setCpLoading(true);
    setCpError(null);
    try {
      const res = await estimateChargingProgressMl({
        usable_capacity_kwh: Math.max(5, parsedPreview.effCap || 21.6),
        initial_soc: parsedPreview.soc || 31,
        target_soc: vTarget.value,
        charger_power_kw: vPow.value,
        vehicle_max_charging_power_kw: 30,
        elapsed_minutes: vEl.value,
        efficiency: 0.9,
      });
      setCpResult(res);
    } catch (err) {
      setCpError(extractApiError(err));
    } finally {
      setCpLoading(false);
    }
  };

  // Remaining range estimation for overview tab
  const selectedEffCapKwh = Number(
    ((selectedVehicle.battery_capacity_kwh * selectedVehicle.soh_scenario_assumption_pct) / 100).toFixed(2)
  );
  const selectedUsableAboveReserveKwh = Number(
    Math.max(
      0,
      ((selectedVehicle.soc_pct - selectedVehicle.min_reserve_soc_pct) / 100) * selectedEffCapKwh
    ).toFixed(2)
  );
  const selectedEstRangeKm = Math.round(
    selectedUsableAboveReserveKwh / Math.max(0.18, selectedVehicle.consumption_kwh_per_km)
  );

  const conclusionText = batteryResult
    ? STATUS_LABELS[batteryResult.route_analysis.status] ?? batteryResult.route_analysis.status
    : "Ready for analysis";

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[29px] font-semibold leading-[36px] text-[var(--text-primary)]">
            Fleet &amp; Battery Intelligence
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Manage vehicle registry, run battery feasibility analysis, and inspect recorded truck datasets
          </p>
        </div>
        <button
          type="button"
          onClick={() => setVehicleDrawerOpen(true)}
          className="h-9 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
        >
          Inspect Selected Vehicle ({selectedVehicle.vehicle_id})
        </button>
      </div>

      {/* Vehicle Registry */}
      <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">
              Vehicle Registry
            </h2>
            <span className="rounded-[5px] bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
              {visibleFleetRows.length} synthetic demonstration vehicles
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: "all", label: "All" },
              { id: "ev07", label: "EV-07 Only" },
              { id: "risk", label: "At Risk" },
              { id: "charging", label: "Charging" },
            ].map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setRegistryFilter(btn.id as any)}
                className={`h-7 rounded-[6px] border px-2.5 text-[11px] font-semibold ${
                  registryFilter === btn.id
                    ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                    : "border-[var(--border-strong)] bg-[var(--surface-card)] text-[var(--text-secondary)]"
                }`}
              >
                {btn.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSortSocAsc((s) => !s)}
              className={`h-7 rounded-[6px] border px-2.5 text-[11px] font-semibold ${
                sortSocAsc
                  ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                  : "border-[var(--border-strong)] bg-[var(--surface-card)] text-[var(--text-secondary)]"
              }`}
            >
              Sort: SOC Low → High
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border-t border-[var(--border-subtle)]">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="bg-[var(--surface-secondary)] text-[10px] font-semibold text-[var(--text-secondary)]">
                <th className="px-4 py-2">Vehicle</th>
                <th className="px-3 py-2">Driver</th>
                <th className="px-3 py-2">Current SOC</th>
                <th className="px-3 py-2">Measured SOH</th>
                <th className="px-3 py-2">Assigned Delivery</th>
                <th className="px-3 py-2">Risk</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] text-[12px]">
              {visibleFleetRows.map((v) => (
                <tr
                  key={v.vehicle_id}
                  onClick={() => {
                    selectVehicle(v.vehicle_id);
                    setCapStr(String(v.battery_capacity_kwh));
                    setSocStr(String(v.soc_pct));
                    setSohStr(String(v.soh_scenario_assumption_pct));
                    setReserveStr(String(v.min_reserve_soc_pct));
                    setFieldErrors({});
                  }}
                  className={`cursor-pointer hover:bg-[var(--surface-secondary)] ${
                    v.vehicle_id === selectedVehicle.vehicle_id ? "bg-[var(--brand-selected)]/45" : ""
                  }`}
                >
                  <td className="px-4 py-2 font-semibold text-[var(--text-primary)]">
                    {v.vehicle_id} · <span className="font-normal text-[var(--text-secondary)]">{v.model}</span>
                  </td>
                  <td className="px-3 py-2 text-[var(--text-secondary)]">{v.driver}</td>
                  <td className="px-3 py-2 font-semibold tabular-nums">{v.soc_pct}%</td>
                  <td className="px-3 py-2 text-[var(--text-muted)]">Not measured</td>
                  <td className="px-3 py-2">{v.current_assignment}</td>
                  <td className="px-3 py-2">{v.risk}</td>
                  <td className="px-3 py-2">{v.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Primary Sub-Navigation Tabs: Overview | Battery Analysis | History & Telemetry */}
      <div className="flex flex-wrap gap-1 border-b border-[var(--border-subtle)]">
        {[
          { id: "overview", label: "Overview" },
          { id: "battery", label: "Battery Analysis" },
          { id: "history", label: "History & Telemetry" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as FleetTab)}
            className={`px-4 py-2.5 text-[13px] font-medium transition-colors ${
              activeTab === t.id
                ? "border-b-2 border-[var(--brand-action)] font-semibold text-[var(--brand-action)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Overview */}
      {activeTab === "overview" && (
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">VEHICLE &amp; DRIVER</div>
            <div className="mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
              {selectedVehicle.vehicle_id} · {selectedVehicle.model}
            </div>
            <div className="mt-1 text-[13px] text-[var(--text-secondary)]">
              Driver: <strong>{selectedVehicle.driver}</strong>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <ProvenanceBadge source="Simulated" compact />
              <span className="text-[11px] text-[var(--text-muted)]">Status: {selectedVehicle.status}</span>
            </div>
          </div>

          <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">BATTERY &amp; ESTIMATED RANGE</div>
            <div className="mt-1 flex items-baseline gap-3 tabular-nums">
              <span className="text-[26px] font-semibold text-[var(--brand-action)]">
                {selectedVehicle.soc_pct}%
              </span>
              <span className="text-[15px] font-medium text-[var(--text-primary)]">
                ~{selectedEstRangeKm} km remaining
              </span>
            </div>
            <div className="mt-1 text-[12px] text-[var(--text-secondary)]">
              Assumes {selectedVehicle.soh_scenario_assumption_pct}% SOH &amp; {selectedVehicle.min_reserve_soc_pct}% safety reserve
            </div>
            <div className="mt-1 text-[11px] text-[var(--status-warning-text)]">
              Measured SOH: Not measured
            </div>
          </div>

          <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">ASSIGNED DELIVERY</div>
            <div className="mt-1 text-[18px] font-semibold text-[var(--text-primary)]">
              {selectedVehicle.current_assignment}
            </div>
            <div className="mt-1 text-[12px] text-[var(--text-secondary)]">
              Estimated arrival: {selectedVehicle.eta_ist} IST · Connectors: {selectedVehicle.supported_connectors.join(", ")}
            </div>
            <div className="mt-2 text-[11px] text-[var(--text-secondary)]">
              {recoveryPlanApplied
                ? "Updated outage recovery plan active in simulation."
                : conflictResolvedToCs09
                ? "Alternative charging stop active in simulation."
                : "Ready for Battery Analysis."}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Battery Analysis (6 clean string-backed inputs + 1 Analyze Battery button) */}
      {activeTab === "battery" && (
        <div className="space-y-4">
          <div className="grid min-w-0 gap-4 lg:grid-cols-12">
            {/* Left 6 Inputs Form */}
            <div className="min-w-0 space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h3 className="text-[17px] font-semibold text-[var(--text-primary)]">
                  Battery Inputs
                </h3>
                <ProvenanceBadge source="Scenario Assumption" compact />
              </div>

              <div className="grid grid-cols-2 gap-3 text-[12px]">
                <label className="block">
                  <span className="text-[var(--text-secondary)]">Battery capacity (kWh)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={capStr}
                    onChange={(e) => {
                      const next = sanitizeDecimalText(e.target.value);
                      setCapStr(next);
                      setFieldErrors((prev) => ({
                        ...prev,
                        cap: computeLiveFieldError(next, BATTERY_RULES.cap),
                      }));
                      setBatteryError(null);
                      syncGaugeFromStrings(next, socStr, sohStr, reserveStr);
                    }}
                    className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[13px] font-medium sm:min-h-[36px]"
                  />
                  {fieldErrors.cap && <span className="text-[11px] text-[var(--status-critical-text)]">{fieldErrors.cap}</span>}
                </label>

                <label className="block">
                  <span className="text-[var(--text-secondary)]">Current SOC (%)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={socStr}
                    onChange={(e) => {
                      const next = sanitizeDecimalText(e.target.value);
                      setSocStr(next);
                      const socErr = computeLiveFieldError(next, BATTERY_RULES.soc);
                      const vNextSoc = validateNumericField(next, BATTERY_RULES.soc);
                      const vCurRes = validateNumericField(reserveStr, BATTERY_RULES.res);
                      const resOrderErr =
                        vNextSoc.valid && vCurRes.valid && vNextSoc.value < vCurRes.value
                          ? "Minimum reserve cannot exceed current SOC."
                          : computeLiveFieldError(reserveStr, BATTERY_RULES.res);
                      setFieldErrors((prev) => ({ ...prev, soc: socErr, res: resOrderErr }));
                      setBatteryError(null);
                      syncGaugeFromStrings(capStr, next, sohStr, reserveStr);
                    }}
                    className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[13px] font-medium sm:min-h-[36px]"
                  />
                  {fieldErrors.soc && <span className="text-[11px] text-[var(--status-critical-text)]">{fieldErrors.soc}</span>}
                </label>

                <label className="block">
                  <span className="text-[var(--text-secondary)]">Assumed SOH (%)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={sohStr}
                    onChange={(e) => {
                      const next = sanitizeDecimalText(e.target.value);
                      setSohStr(next);
                      setFieldErrors((prev) => ({
                        ...prev,
                        soh: computeLiveFieldError(next, BATTERY_RULES.soh),
                      }));
                      setBatteryError(null);
                      syncGaugeFromStrings(capStr, socStr, next, reserveStr);
                    }}
                    className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[13px] font-medium sm:min-h-[36px]"
                  />
                  {fieldErrors.soh && <span className="text-[11px] text-[var(--status-critical-text)]">{fieldErrors.soh}</span>}
                </label>

                <label className="block">
                  <span className="text-[var(--text-secondary)]">Minimum reserve (%)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={reserveStr}
                    onChange={(e) => {
                      const next = sanitizeDecimalText(e.target.value);
                      setReserveStr(next);
                      const resErr = computeLiveFieldError(next, BATTERY_RULES.res);
                      const vCurSoc = validateNumericField(socStr, BATTERY_RULES.soc);
                      const vNextRes = validateNumericField(next, BATTERY_RULES.res);
                      const orderErr =
                        !resErr && vCurSoc.valid && vNextRes.valid && vCurSoc.value < vNextRes.value
                          ? "Minimum reserve cannot exceed current SOC."
                          : resErr;
                      setFieldErrors((prev) => ({ ...prev, res: orderErr }));
                      setBatteryError(null);
                      syncGaugeFromStrings(capStr, socStr, sohStr, next);
                    }}
                    className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[13px] font-medium sm:min-h-[36px]"
                  />
                  {fieldErrors.res && <span className="text-[11px] text-[var(--status-critical-text)]">{fieldErrors.res}</span>}
                </label>

                <label className="block">
                  <span className="text-[var(--text-secondary)]">Route distance (km)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={distStr}
                    onChange={(e) => {
                      const next = sanitizeDecimalText(e.target.value);
                      setDistStr(next);
                      setFieldErrors((prev) => ({
                        ...prev,
                        dist: computeLiveFieldError(next, BATTERY_RULES.dist),
                      }));
                      setBatteryError(null);
                    }}
                    className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[13px] font-medium sm:min-h-[36px]"
                  />
                  {fieldErrors.dist && <span className="text-[11px] text-[var(--status-critical-text)]">{fieldErrors.dist}</span>}
                </label>

                <label className="block">
                  <span className="text-[var(--text-secondary)]">Route duration (min)</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={durStr}
                    onChange={(e) => {
                      const next = sanitizeDecimalText(e.target.value);
                      setDurStr(next);
                      setFieldErrors((prev) => ({
                        ...prev,
                        dur: computeLiveFieldError(next, BATTERY_RULES.dur),
                      }));
                      setBatteryError(null);
                    }}
                    className="mt-1 min-h-[44px] w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 text-[13px] font-medium sm:min-h-[36px]"
                  />
                  {fieldErrors.dur && <span className="text-[11px] text-[var(--status-critical-text)]">{fieldErrors.dur}</span>}
                </label>
              </div>

              <div className="rounded-[6px] bg-[var(--status-warning-surface)] px-3 py-2 text-[11px] text-[var(--status-warning-text)]">
                Measured battery health (SOH): <strong>Not measured</strong>. Assumed SOH is{" "}
                <span className="whitespace-nowrap font-medium">scenario-only.</span>
              </div>

              <button
                type="button"
                disabled={batteryLoading}
                onClick={() => void executeBatteryAnalysis()}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[6px] bg-[var(--brand-action)] text-[13px] font-semibold text-white transition-colors duration-150 hover:bg-[var(--brand-hover)] disabled:opacity-60 sm:min-h-[36px]"
              >
                <RefreshCw className={`h-4 w-4 ${batteryLoading ? "animate-spin" : ""}`} />
                {batteryLoading ? "Analyzing…" : "Analyze Battery"}
              </button>

              {batteryError && (
                <div className="rounded-[6px] bg-[var(--status-critical-surface)] px-3 py-2 text-[12px] text-[var(--status-critical-text)]">
                  {batteryError}
                </div>
              )}
            </div>

            {/* Right Prominent Results Panel */}
            <div className="min-w-0 space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[17px] font-semibold text-[var(--text-primary)]">
                    Feasibility Conclusion
                  </h3>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    {parsedPreview.cap.toFixed(1)} kWh × {parsedPreview.soh}% assumed SOH = {parsedPreview.effCap} kWh effective capacity
                  </p>
                </div>
                {batteryResult && (
                  <span
                    className={`rounded-[6px] px-3 py-1 text-[12px] font-semibold ${
                      batteryResult.route_analysis.status === "ENERGY_FEASIBLE"
                        ? "bg-[#e8f6f5] text-[#087647]"
                        : batteryResult.route_analysis.status === "UNVERIFIED_PREDICTION"
                        ? "bg-[#fef2f2] text-[#b42318]"
                        : "bg-[#fffbeb] text-[#925009]"
                    }`}
                  >
                    {conclusionText}
                  </span>
                )}
              </div>

              {/* Capacity Bar with Explicit Reserve & SOC Labels */}
              <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-[var(--text-secondary)] tabular-nums">
                  <span>Reserve floor: <strong>{parsedPreview.res}%</strong></span>
                  <span>
                    Current SOC:{" "}
                    <strong className="text-[var(--brand-action)]">{parsedPreview.soc}%</strong>
                    {hasGaugeInputIssue && (
                      <span className="ml-1.5 rounded bg-[var(--status-warning-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-warning-text)]">
                        Paused (invalid/empty input)
                      </span>
                    )}
                  </span>
                  <span>100% pack</span>
                </div>
                <div
                  role="img"
                  aria-label={`Battery capacity bar showing ${parsedPreview.res}% reserve floor and ${parsedPreview.soc}% current SOC`}
                  className="flex h-3.5 w-full overflow-hidden rounded-[6px] bg-[var(--surface-application)]"
                >
                  <div
                    className="h-full bg-[var(--status-warning)]"
                    style={{ width: `${Math.min(100, Math.max(0, parsedPreview.res))}%` }}
                    title={`Reserve floor ${parsedPreview.res}%`}
                  />
                  <div
                    className="h-full bg-[var(--brand-action)]"
                    style={{
                      width: `${Math.max(0, Math.min(100 - parsedPreview.res, parsedPreview.soc - parsedPreview.res))}%`,
                    }}
                    title="Available battery energy above reserve"
                  />
                </div>
              </div>

              {batteryResult ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">Predicted Energy</div>
                    <div className="mt-0.5 text-[18px] font-semibold tabular-nums">
                      {batteryResult.energy_prediction.predicted_energy_kwh.toFixed(2)} kWh
                    </div>
                  </div>
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">Conservative Energy</div>
                    <div className="mt-0.5 text-[18px] font-semibold tabular-nums text-[var(--brand-action)]">
                      {batteryResult.energy_prediction.conservative_energy_kwh.toFixed(2)} kWh
                    </div>
                  </div>
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">Available Energy</div>
                    <div className="mt-0.5 text-[18px] font-semibold tabular-nums">
                      {batteryResult.battery.usable_energy_kwh} kWh
                    </div>
                  </div>
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">Predicted Arrival SOC</div>
                    <div className="mt-0.5 text-[18px] font-semibold tabular-nums">
                      {batteryResult.route_analysis.arrival_soc != null
                        ? `${batteryResult.route_analysis.arrival_soc}%`
                        : "Unavailable"}
                    </div>
                  </div>
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">Charging Required</div>
                    <div className="mt-0.5 text-[18px] font-semibold tabular-nums">
                      {batteryResult.route_analysis.charging_required_kwh} kWh
                    </div>
                  </div>
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-3">
                    <div className="text-[11px] text-[var(--text-secondary)]">Route Feasibility</div>
                    <div className="mt-0.5 text-[15px] font-semibold">
                      {batteryResult.route_analysis.route_feasible === null
                        ? "Unverified"
                        : batteryResult.route_analysis.route_feasible
                        ? "Feasible"
                        : "Charge Needed"}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-[13px] text-[var(--text-secondary)]">
                  Enter battery and route values, then click Analyze Battery.
                </p>
              )}

              {analysisTarget === "Roewe E50" && (
                <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[#f4fbfa] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                  <strong className="text-[var(--text-primary)]">Proxy Notice:</strong> The ML model is trained on the <strong>Roewe E50 passenger EV</strong>. When applied to a Tata Ace EV route, it serves strictly as an external proxy estimate with limited applicability.
                </div>
              )}

              {/* Expandable Technical Details & Dataset Presets */}
              <div className="border-t border-[var(--border-subtle)] pt-2">
                <button
                  type="button"
                  onClick={() => setShowTechDetails((s) => !s)}
                  className="flex w-full items-center justify-between py-1 text-[12px] font-semibold text-[var(--brand-action)]"
                >
                  <span>Technical Details, Estimation Method &amp; Scenario Presets</span>
                  {showTechDetails ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>

                {showTechDetails && (
                  <div className="mt-2 space-y-3 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text-secondary)]">Estimation method:</span>
                      <select
                        value={analysisTarget}
                        onChange={(e) => {
                          const next = e.target.value as any;
                          setAnalysisTarget(next);
                          void executeBatteryAnalysis({ target: next, presetLabel: null });
                        }}
                        className="h-8 rounded border border-[var(--border-subtle)] bg-white px-2 text-[12px]"
                      >
                        <option value="Roewe E50">ML Prediction (Roewe E50 Passenger Proxy)</option>
                        <option value="vehicle_history">Vehicle Trip History (5 Sample Intervals)</option>
                        <option value="A">Commercial eHGV Truck A History</option>
                        <option value="B">Commercial eHGV Truck B History</option>
                      </select>
                    </div>

                    {batteryResult && (
                      <div className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                        <div>
                          Model: <strong>{batteryResult.energy_prediction.model}</strong> · Source:{" "}
                          <strong>{batteryResult.energy_prediction.prediction_source}</strong> · Conservative Margin:{" "}
                          <strong>+{batteryResult.energy_prediction.energy_margin_kwh.toFixed(2)} kWh</strong>
                        </div>
                        {batteryResult.energy_prediction.warnings?.length > 0 && (
                          <div className="text-[var(--status-warning-text)]">
                            {batteryResult.energy_prediction.warnings.join(" · ")}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1.5">
                      {FEASIBILITY_CASES.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            void executeBatteryAnalysis({
                              soc: c.soc,
                              soh: c.soh,
                              distance: c.distance,
                              duration: c.duration,
                              presetLabel: c.label,
                            })
                          }
                          className={`rounded-[5px] border px-2.5 py-1 text-[11px] font-semibold ${
                            lastPresetName === c.label
                              ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                              : "border-[var(--border-strong)] bg-white text-[var(--text-secondary)]"
                          }`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: History & Telemetry (Separated Commercial Benchmarks + Playback + Gateway/Progress) */}
      {activeTab === "history" && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-12">
            {/* Commercial Benchmark Selector & Replay */}
            <div className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-6">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[17px] font-semibold">Historical Benchmark Datasets</h3>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Commercial eHGV datasets are isolated from synthetic Nagpur delivery vehicles
                  </p>
                </div>
                <ProvenanceBadge source="Historical Replay" compact />
              </div>

              <div className="flex flex-wrap gap-2">
                {[
                  { id: "A", label: "Truck A (Renault eHGV)" },
                  { id: "B", label: "Truck B (DAF LF eHGV)" },
                  { id: "passenger", label: "Passenger EV Dataset" },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedRecordNamespace(item.id as any)}
                    className={`h-8 rounded-[6px] border px-3 text-[12px] font-semibold ${
                      selectedRecordNamespace === item.id
                        ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                        : "border-[var(--border-strong)] bg-[var(--surface-card)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {selectedRecordNamespace === "passenger" ? (
                <div className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px] text-[var(--text-secondary)]">
                  <strong>Passenger telemetry status:</strong> {passengerSourceMsg}
                </div>
              ) : (
                <div className="space-y-2 rounded-[6px] bg-[var(--surface-secondary)] p-3">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-semibold">Recorded Telemetry Replay (Truck {selectedRecordNamespace})</span>
                    <span className="tabular-nums text-[var(--text-secondary)]">
                      {replayProgress.current} / {replayProgress.total || "—"} records
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        replayPlaying
                          ? stopWebSocketReplay()
                          : startWebSocketReplay(selectedRecordNamespace as "A" | "B")
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3 text-[12px] font-semibold text-white"
                    >
                      {replayPlaying ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      {replayPlaying ? "Stop Replay" : "Start Replay"}
                    </button>
                    {[120, 240, 600].map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => setReplaySpeed(sp as any)}
                        className={`h-8 rounded-[6px] border px-2.5 text-[11px] font-semibold ${
                          replaySpeed === sp
                            ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                            : "border-[var(--border-strong)] bg-white text-[var(--text-secondary)]"
                        }`}
                      >
                        {sp}x
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        stopWebSocketReplay();
                        setReplayRecords([]);
                        setReplayProgress({ current: 0, total: 0 });
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[11px] font-semibold text-[var(--text-secondary)]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">{replayStatusMsg}</div>
                </div>
              )}

              {replayRecords.length > 0 && (
                <div className="h-[180px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={replayRecords}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                      <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="soc_pct" name="SOC (%)" stroke="#087f7b" strokeWidth={2} dot={false} />
                      <Line type="monotone" dataKey="speed_kmh" name="Speed (km/h)" stroke="#2e6fdb" strokeWidth={1.5} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Right Recorded Summary + Charging History + Live Gateway Check */}
            <div className="space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-6">
              <h3 className="text-[17px] font-semibold">Recorded Commercial Metrics &amp; Charging Sessions</h3>
              {commercialSummary ? (
                <div className="grid grid-cols-3 gap-2 text-[12px] tabular-nums">
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-2.5">
                    <div className="text-[11px] text-[var(--text-secondary)]">Recorded SOC</div>
                    <div className="text-[16px] font-semibold">
                      {replayRecords.length
                        ? `${replayRecords[replayRecords.length - 1].soc_pct ?? "—"}%`
                        : `${commercialBattery?.recorded_soc ?? "—"}%`}
                    </div>
                  </div>
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-2.5">
                    <div className="text-[11px] text-[var(--text-secondary)]">Distance / Energy</div>
                    <div className="text-[16px] font-semibold">
                      {commercialSummary.total_recorded_distance_km} km · {commercialSummary.recorded_energy_kwh} kWh
                    </div>
                  </div>
                  <div className="rounded-[6px] bg-[var(--surface-secondary)] p-2.5">
                    <div className="text-[11px] text-[var(--text-secondary)]">Intervals / Sessions</div>
                    <div className="text-[16px] font-semibold">
                      {commercialEnergyHist?.total_records ?? 0} trips · {commercialCharging?.total_sessions ?? 0} chg
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-[12px] text-[var(--text-secondary)]">Loading Truck {selectedRecordNamespace} metrics…</p>
              )}

              {/* String-backed Charging Progress Estimator */}
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <div className="flex items-center justify-between text-[12px] font-semibold">
                  <span className="flex items-center gap-1.5">
                    <BatteryCharging className="h-4 w-4 text-[var(--brand-action)]" />
                    Estimate Charging Progress
                  </span>
                  <ProvenanceBadge source="Estimated Charging" compact />
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                  <label>
                    <span className="text-[var(--text-secondary)]">Target SOC (%)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cpTargetStr}
                      onChange={(e) => setCpTargetStr(sanitizeDecimalText(e.target.value))}
                      className="mt-1 h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 font-medium"
                    />
                  </label>
                  <label>
                    <span className="text-[var(--text-secondary)]">Power (kW)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cpPowerStr}
                      onChange={(e) => setCpPowerStr(sanitizeDecimalText(e.target.value))}
                      className="mt-1 h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 font-medium"
                    />
                  </label>
                  <label>
                    <span className="text-[var(--text-secondary)]">Elapsed (min)</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={cpElapsedStr}
                      onChange={(e) => setCpElapsedStr(sanitizeDecimalText(e.target.value))}
                      className="mt-1 h-8 w-full rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 font-medium"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={cpLoading}
                  onClick={() => void runChargingProgressEstimate()}
                  className="mt-2 h-8 rounded-[6px] bg-[var(--brand-action)] px-3 text-[11px] font-semibold text-white"
                >
                  {cpLoading ? "Estimating…" : "Estimate Progress"}
                </button>
                {cpError && <p className="mt-1 text-[11px] text-[var(--status-critical-text)]">{cpError}</p>}
                {cpResult && (
                  <div className="mt-1.5 rounded bg-[#f4fbfa] px-2.5 py-1.5 text-[11px] tabular-nums">
                    Estimated SOC: <strong>{cpResult.estimated_current_soc}%</strong> · +{cpResult.estimated_energy_added_kwh} kWh ·{" "}
                    {cpResult.remaining_charging_minutes} min remaining ({cpResult.progress_percent}%)
                  </div>
                )}
              </div>

              {/* String-backed Gateway Reading Simulator */}
              <div className="border-t border-[var(--border-subtle)] pt-3">
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span>Simulated Telemetry Check</span>
                  <ProvenanceBadge source="Simulated" compact />
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px]">
                  <input
                    type="text"
                    value={gwVehicleId}
                    onChange={(e) => setGwVehicleId(e.target.value)}
                    className="h-7 w-20 rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 font-medium"
                    aria-label="Vehicle ID"
                  />
                  <label className="flex items-center gap-1 text-[var(--text-secondary)]">
                    SOC%
                    <input
                      type="text"
                      inputMode="decimal"
                      value={gwSocStr}
                      onChange={(e) => setGwSocStr(sanitizeDecimalText(e.target.value))}
                      className="h-7 w-14 rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-1.5 font-medium"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[var(--text-secondary)]">
                    Power kW
                    <input
                      type="text"
                      inputMode="decimal"
                      value={gwPowerStr}
                      onChange={(e) => setGwPowerStr(sanitizeDecimalText(e.target.value))}
                      className="h-7 w-14 rounded border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-1.5 font-medium"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={gwLoading}
                    onClick={() => void runGatewayIngestAndVerify()}
                    className="h-7 rounded-[5px] bg-[var(--brand-action)] px-2.5 text-[11px] font-semibold text-white"
                  >
                    {gwLoading ? "Sending…" : "Record Snapshot"}
                  </button>
                </div>
                {gwError && <p className="mt-1 text-[11px] text-[var(--status-critical-text)]">{gwError}</p>}
                {gwLatest && (
                  <div className="mt-1.5 rounded bg-[#f4fbfa] px-2.5 py-1.5 text-[11px] tabular-nums">
                    Snapshot recorded for <strong>{gwLatest.reading?.vehicle_id ?? gwVehicleId}</strong>: SOC{" "}
                    <strong>{gwLatest.reading?.soc}%</strong> · Source verified:{" "}
                    <strong>{String(gwLatest.source_verified)}</strong>
                  </div>
                )}
              </div>
            </div>
          </div>

          {telemetryRows.length > 0 && (
            <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-semibold">Recent Commercial Truck Telemetry ({commercialList.find((c) => c.truck_id === selectedRecordNamespace)?.model ?? `Truck ${selectedRecordNamespace}`})</h3>
                <button
                  type="button"
                  onClick={() => setDatasetErrorMode(datasetErrorMode ? null : "Missing dataset")}
                  className="text-[11px] font-medium text-[var(--brand-action)] hover:underline"
                >
                  {datasetErrorMode ? "Hide data guard check" : "Inspect data guardrails"}
                </button>
              </div>
              {datasetErrorMode && (
                <div className="mt-2 flex items-center gap-2 rounded bg-[var(--status-critical-surface)] px-3 py-2 text-[11px] text-[var(--status-critical-text)]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>EVora halts fabricated projections whenever telemetry datasets are missing or out of verified bounds.</span>
                </div>
              )}
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[540px] border-collapse text-left text-[11px] tabular-nums">
                  <thead>
                    <tr className="bg-[var(--surface-secondary)] text-[var(--text-secondary)]">
                      <th className="px-2.5 py-1.5">Timestamp (UTC)</th>
                      <th className="px-2.5 py-1.5">SOC</th>
                      <th className="px-2.5 py-1.5">Speed</th>
                      <th className="px-2.5 py-1.5">Range</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {telemetryRows.slice(0, 6).map((r, i) => (
                      <tr key={i}>
                        <td className="px-2.5 py-1.5">{String(r.timestamp_utc || "").slice(0, 19)}</td>
                        <td className="px-2.5 py-1.5 font-semibold">{r.soc_pct ?? "—"}%</td>
                        <td className="px-2.5 py-1.5">{Number(r.speed_kmh || 0).toFixed(1)} km/h</td>
                        <td className="px-2.5 py-1.5">{Number(r.range_km || 0).toFixed(1)} km</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

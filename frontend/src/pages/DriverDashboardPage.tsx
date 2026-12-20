import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Battery,
  BatteryCharging,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  MapPin,
  Navigation,
  QrCode,
  ShieldCheck,
  Truck,
  User,
  Zap,
} from "lucide-react";
import { EvoraLogoMark } from "../components/EvoraLogo";
import { NagpurMap } from "../components/NagpurMap";
import { DemoLabel } from "../components/qr/DemoLabel";
import type { ParsedEvoraQr } from "../components/qr/qrCodec";
import { QrScanner, type QrScanSourceMethod } from "../components/qr/QrScanner";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { ErrorState } from "../components/ui/ErrorState";
import { StatusBadge } from "../components/ui/StatusBadge";
import { useAppState } from "../context/AppStateContext";
import {
  CONTINUITY_FAILED_CHARGER_CODE,
  CONTINUITY_PARCEL_CODE,
  CONTINUITY_SCENARIO_FACTS,
  formatMinutesAfter1400,
} from "../features/continuity/scenario";
import type { ContinuityDriverId } from "../features/continuity/types";
import type { IncidentEventType } from "../features/incidents/types";
import type { DriverDutyStatus } from "../types/voltguard";
import { sanitizeDecimalText, validateNumericField } from "../utils/numberInput";

type DriverTab = "today" | "map" | "scan" | "profile";
type ScanWorkflow = "charger" | "custody";

export function DriverDashboardPage() {
  const {
    vehicles,
    orders,
    chargers,
    recoveryPlanApplied,
    sharedRecoveryPlan,
    driverDeliveryStatus,
    setDriverDeliveryStatus,
    driverRouteAcknowledged,
    setDriverRouteAcknowledged,
    diversionApprovedToCs09,
    continuityState,
    continuityEvaluation,
    setContinuityDriver,
    submitChargerIncidentReport,
    recordCustodyScan,
    clearContinuityMessage,
    setRoleMode,
    incidentState,
    drivers,
    setDriverDutyStatus,
    startDriverShift,
    endDriverShift,
  } = useAppState();

  const [activeTab, setActiveTab] = useState<DriverTab>("today");
  const [scanWorkflow, setScanWorkflow] = useState<ScanWorkflow>("charger");
  const [stationaryConfirmed, setStationaryConfirmed] = useState(false);

  // Decoded Charger QR inspection state
  const [scannedStationId, setScannedStationId] = useState<string | null>(null);
  const [scannedMethod, setScannedMethod] = useState<QrScanSourceMethod>("manual_id");
  const [reportType, setReportType] = useState<IncidentEventType>("failed");
  const [queueDelayStr, setQueueDelayStr] = useState("25");
  const [reportNote, setReportNote] = useState("");
  const [queueDelayErr, setQueueDelayErr] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [submittingIncident, setSubmittingIncident] = useState(false);

  const activeDriverId: ContinuityDriverId = continuityState.activeDriverId;
  const isSender = activeDriverId === "EV-07";
  const driverVehicle =
    vehicles.find((v) => v.vehicle_id === activeDriverId) ?? vehicles[0];
  const senderDriverObj =
    drivers.find((d) => d.assigned_vehicle_id === "EV-07") ??
    drivers.find((d) => d.driver_id === "DRV-101");
  const receiverDriverObj =
    drivers.find((d) => d.assigned_vehicle_id === "EV-12") ??
    drivers.find((d) => d.driver_id === "DRV-104");
  const matchedDriver =
    drivers.find((d) => d.assigned_vehicle_id === driverVehicle.vehicle_id) ??
    (isSender ? senderDriverObj : receiverDriverObj) ??
    drivers[0];
  const order1024 = orders.find((o) => o.order_id === "#1024") ?? orders[0];

  const { approvedPlan, custodyState, approvedRevision, lastMessage, lastError } =
    continuityState;

  const isTransferred = custodyState === "transferred";

  const currentSoc = useMemo(() => {
    if (isSender && approvedPlan === "charge" && driverDeliveryStatus === "Completed") {
      return continuityEvaluation.plans.find((p) => p.id === "charge")?.ends[0] ?? 10;
    }
    return isSender ? 31 : continuityState.scenario.soc;
  }, [isSender, approvedPlan, driverDeliveryStatus, continuityEvaluation, continuityState.scenario.soc]);

  const effectiveCapKwh = 21.6;
  const availableKwh = Number(
    Math.max(0, ((currentSoc - 10) / 100) * effectiveCapKwh).toFixed(2)
  );
  const estRangeKm = Math.round(availableKwh / 0.24);

  const recommendedStationId = isSender
    ? recoveryPlanApplied
      ? sharedRecoveryPlan?.backupStationId ?? "CS-09"
      : diversionApprovedToCs09
      ? "CS-09"
      : "CS-12"
    : driverVehicle.primary_station_id ?? "CS-09";
  const recommendedStation =
    chargers.find((c) => c.id === recommendedStationId) ?? chargers[0];

  const scannedStation = scannedStationId
    ? chargers.find((c) => c.id === scannedStationId) ?? null
    : null;

  const activeIncidentForDriver = incidentState.reports.find(
    (r) => r.status === "active" && (r.eventType === "failed" || r.eventType === "queue_delay")
  );

  // Driver instruction banner synchronized with Manager approval + atomic Custody state
  const instructionHeadline = useMemo(() => {
    if (!approvedPlan) {
      if (isSender && activeIncidentForDriver?.stationId === "CS-12") {
        return "CS-12 reported unavailable · Awaiting Manager recovery decision";
      }
      return isSender
        ? "Assigned: Urgent Order #1024 → MIHAN Logistics Park (due 14:55 IST)"
        : "Assigned: Order #1025-B standby / Wardha Sector (due 15:15 IST)";
    }
    if (approvedPlan === "charge") {
      return isSender
        ? `Approved Wait & Charge: Proceed to CS-09 at ${formatMinutesAfter1400(
            continuityEvaluation.backupStart
          )} IST (~${continuityEvaluation.chargingMinutes} min charge)`
        : "Continue your scheduled #1025-B route; no cargo transfer needed.";
    }
    // Relay approved
    if (isSender) {
      if (custodyState === "transferred") {
        return "Cargo handed over to EV-12. Return directly to Nagpur Central Depot.";
      }
      if (custodyState === "released") {
        return "Release recorded. Wait at Authorized Hub until EV-12 completes receiver QR scan.";
      }
      return `Relay Approved: Meet EV-12 at Authorized Transfer Hub at ${formatMinutesAfter1400(
        continuityEvaluation.meet
      )} IST and scan Order #1024 release.`;
    }
    // Receiver EV-12
    if (custodyState === "transferred") {
      return `Parcel accepted. Deliver Urgent Order #1024 to MIHAN by ${formatMinutesAfter1400(
        continuityEvaluation.plans.find((p) => p.id === "relay")?.eta[0] ?? 43
      )} IST, then complete own order.`;
    }
    if (custodyState === "released") {
      return "EV-07 released Order #1024 at Hub. Scan Parcel QR to accept manifest ownership.";
    }
    return `Relay Approved: Meet EV-07 at Authorized Hub at ${formatMinutesAfter1400(
      continuityEvaluation.meet
    )} IST and wait for sender release scan.`;
  }, [approvedPlan, isSender, custodyState, continuityEvaluation, activeIncidentForDriver]);

  const canPerformCustodyScan =
    approvedPlan === "relay" &&
    ((isSender && custodyState === "approved") ||
      (!isSender && custodyState === "released"));

  const handleChargerQrDetected = (parsed: ParsedEvoraQr, method: QrScanSourceMethod) => {
    setScanError(null);
    setScanNotice(null);
    if (parsed.kind !== "charger") {
      setScanError("Please scan a charger QR code (e.g. EVORA:CHARGER:CS-12).");
      return;
    }
    const station = chargers.find((c) => c.id === parsed.stationId);
    if (!station) {
      setScanError(`Station ${parsed.stationId} is not in the Nagpur corridor catalog.`);
      return;
    }
    setScannedStationId(station.id);
    setScannedMethod(method);
    setReportType("failed");
  };

  const handleSubmitStationInspection = async () => {
    if (!scannedStation) return;
    if (!stationaryConfirmed) {
      setScanError("Confirm the vehicle is parked before submitting a station report.");
      return;
    }
    let qDelay: number | undefined;
    if (reportType === "queue_delay") {
      const v = validateNumericField(queueDelayStr, {
        label: "Queue delay",
        min: 1,
        max: 120,
        integer: true,
      });
      if (!v.valid) {
        setQueueDelayErr(v.error);
        return;
      }
      setQueueDelayErr(null);
      qDelay = v.value;
    }

    setSubmittingIncident(true);
    setScanError(null);
    try {
      const report = await submitChargerIncidentReport({
        stationId: scannedStation.id,
        eventType: reportType,
        queueDelayMin: qDelay,
        sourceMethod: scannedMethod,
        note: reportNote.trim() || undefined,
      });
      setScanNotice(
        `Submitted ${
          reportType === "failed"
            ? "Station inaccessible / failed"
            : reportType === "queue_delay"
            ? `Queue delay (+${qDelay} min)`
            : "Charging worked (OCPI unverified)"
        } for ${scannedStation.name} (${report.observedAtIst} IST · ID ${report.eventId}).`
      );
      setScannedStationId(null);
      setReportNote("");
    } catch (err: any) {
      setScanError(err?.message ?? "Failed to record incident report.");
    } finally {
      setSubmittingIncident(false);
    }
  };

  const handleParcelQrDetected = (parsed: ParsedEvoraQr, method: QrScanSourceMethod) => {
    clearContinuityMessage();
    setScanError(null);
    if (parsed.kind !== "parcel") {
      setScanError("Expected sealed parcel QR (EVORA:ORDER-1024).");
      return;
    }
    recordCustodyScan({
      action: isSender ? "release" : "accept",
      driverId: activeDriverId,
      code: parsed.raw,
      sourceMethod:
        method === "qr_camera"
          ? "camera QR"
          : method === "qr_upload"
          ? "QR photo upload"
          : "manual ID entry",
      stationaryConfirmed,
    });
  };

  const handleOpenExternalMaps = () => {
    if (!recommendedStation) return;
    const destLat =
      isSender && isTransferred ? 21.1498 : order1024.destination.lat;
    const destLon =
      isSender && isTransferred ? 79.0882 : order1024.destination.lon;
    const url = `https://www.google.com/maps/dir/?api=1&destination=${destLat},${destLon}&travelmode=driving`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="min-h-dvh w-full overflow-x-hidden bg-[var(--surface-application)] pb-32 text-[var(--text-primary)]">
      {/* Compact Top Header matching approved Figma (`128:2616`) */}
      <header className="sticky top-0 z-30 border-b border-[var(--navigation-border)] bg-[var(--surface-sidebar)] px-4 py-3 text-white">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <EvoraLogoMark className="h-[26px] w-[26px] shrink-0" />
            <span className="truncate text-[17px] font-semibold tracking-[-0.01em] text-[#f2f6fa]">
              EVora
            </span>
          </div>

          <div
            role="group"
            aria-label="Demo role switch"
            className="flex shrink-0 items-center gap-0.5 rounded-[6px] border border-[var(--navigation-border)] bg-[var(--navigation-raised)] p-0.5"
          >
            {(
              [
                { key: "admin", label: "Admin" },
                { key: "manager", label: "Ops" },
                { key: "driver", label: "Driver" },
              ] as const
            ).map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRoleMode(r.key)}
                className={`min-h-[44px] whitespace-nowrap rounded-[5px] px-3 py-1 text-[11px] font-semibold transition-colors duration-150 sm:min-h-[36px] sm:px-2.5 ${
                  r.key === "driver"
                    ? "bg-[var(--brand-action)] text-white"
                    : "text-[var(--navigation-secondary)] hover:text-white"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Main Mobile Container */}
      <main className="mx-auto w-full max-w-xl space-y-4 px-4 pt-4 pb-6 scroll-pb-28">
        {/* TAB 1: TODAY (`128:2615`) */}
        {activeTab === "today" && (
          <div className="space-y-4">
            {/* Title + Simulated Badge (`128:3104`) */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <h1 className="text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-[var(--text-primary)]">
                  Today
                </h1>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Nagpur demo · {recommendedStation?.name ?? recommendedStationId}
                </p>
              </div>
              <ProvenanceBadge source="Simulated" />
            </div>

            {/* Driver Identity & Floating Battery SOC Box (`128:3110`) */}
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[17px] font-semibold text-[var(--text-primary)]">
                    {matchedDriver?.name ?? driverVehicle.driver}
                  </span>
                  {matchedDriver && (
                    <StatusBadge
                      tone={
                        matchedDriver.duty_status === "Working"
                          ? "success"
                          : matchedDriver.duty_status === "On Route"
                          ? "brand"
                          : matchedDriver.duty_status === "On Break"
                          ? "warning"
                          : "neutral"
                      }
                      showIcon={false}
                    >
                      {matchedDriver.duty_status}
                    </StatusBadge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                  <span>Assigned vehicle · {driverVehicle.vehicle_id}</span>
                  <select
                    aria-label="Select demo driver vehicle"
                    value={activeDriverId}
                    onChange={(e) => {
                      setContinuityDriver(e.target.value as ContinuityDriverId);
                      setScannedStationId(null);
                      setScanNotice(null);
                      setScanError(null);
                    }}
                    className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-white px-2.5 text-[12px] font-medium text-[var(--text-primary)] sm:min-h-[34px]"
                  >
                    <option value="EV-07">
                      Switch: EV-07 ({senderDriverObj?.name ?? "Sanket Patil"})
                    </option>
                    <option value="EV-12">
                      Switch: EV-12 ({receiverDriverObj?.name ?? "Vikram Deshmukh"})
                    </option>
                  </select>
                </div>
              </div>

              <div className="shrink-0 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3 py-2 text-right tabular-nums">
                <div className="flex items-center justify-end gap-1.5">
                  <Battery
                    className={`h-5 w-5 ${
                      currentSoc <= 35 ? "text-[var(--status-critical-text)]" : "text-[var(--brand-action)]"
                    }`}
                  />
                  <span className="text-[28px] font-semibold leading-[33px] text-[var(--text-primary)]">
                    {currentSoc}%
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Battery SOC · ~{estRangeKm} km
                </div>
              </div>
            </div>

            {/* Live Shift & Duty Status Card (Driver <-> Manager <-> Admin synced) */}
            {matchedDriver && (
              <section
                aria-label="Driver shift and duty controls"
                className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3"
              >
                <div className="space-y-0.5 text-[12px]">
                  <div className="font-semibold text-[var(--text-primary)]">
                    Shift &amp; Duty Controls ({matchedDriver.driver_id})
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {matchedDriver.duty_status === "Duty Off"
                      ? `Off duty${
                          matchedDriver.shift_ended_at_ist
                            ? ` · ended ${matchedDriver.shift_ended_at_ist} IST`
                            : ""
                        }`
                      : `On shift (${matchedDriver.duty_status}) · started ${
                          matchedDriver.shift_started_at_ist ?? "Active"
                        } IST`}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(["Working", "On Route", "On Break"] as DriverDutyStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => void setDriverDutyStatus(matchedDriver.driver_id, st)}
                      aria-pressed={matchedDriver.duty_status === st}
                      className={`min-h-[44px] rounded-[6px] border px-3 text-[11px] font-semibold transition-colors sm:min-h-[38px] sm:px-2.5 ${
                        matchedDriver.duty_status === st
                          ? "border-[var(--brand-action)] bg-[var(--brand-selected)] text-[var(--brand-action)]"
                          : "border-[var(--border-subtle)] bg-white text-[var(--text-secondary)]"
                      }`}
                    >
                      {st}
                    </button>
                  ))}

                  {matchedDriver.duty_status === "Duty Off" ? (
                    <button
                      type="button"
                      onClick={() => void startDriverShift(matchedDriver.driver_id)}
                      className="min-h-[44px] rounded-[6px] bg-[var(--brand-action)] px-3 text-[12px] font-semibold text-white hover:bg-[var(--brand-hover)] sm:min-h-[38px]"
                    >
                      Start Shift
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void endDriverShift(matchedDriver.driver_id)}
                      className="min-h-[44px] rounded-[6px] border border-[var(--status-critical)] bg-[var(--status-critical-surface)] px-3 text-[12px] font-semibold text-[var(--status-critical-text)] hover:bg-red-100 sm:min-h-[38px]"
                    >
                      End Shift
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* Hero Current Delivery Card (`128:3122`) */}
            <section
              className={`space-y-4 rounded-[8px] border bg-[var(--surface-card)] p-5 ${
                approvedPlan
                  ? "border-[var(--brand-action)]"
                  : "border-[var(--border-subtle)]"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[var(--brand-pressed)]">
                  Current delivery
                </span>
                <StatusBadge
                  className="shrink-0 whitespace-nowrap"
                  tone={
                    custodyState === "released"
                      ? "warning"
                      : custodyState === "transferred"
                      ? "success"
                      : approvedPlan
                      ? "brand"
                      : "neutral"
                  }
                >
                  {isSender
                    ? custodyState === "transferred"
                      ? "No active cargo"
                      : custodyState === "released"
                      ? "Pending receiver scan"
                      : "Holding #1024"
                    : custodyState === "transferred"
                    ? "Carrying #1024 + Own"
                    : "Own order #1025-B"}
                </StatusBadge>
              </div>

              <div className="text-[28px] font-semibold leading-[34px] tracking-[-0.02em] text-[var(--text-primary)]">
                {isSender
                  ? isTransferred
                    ? "Return to Depot"
                    : "Order #1024"
                  : custodyState === "transferred"
                  ? "Order #1024"
                  : "Order #1025-B"}
              </div>

              {/* Active Continuity / Incident Update inside Card when triggered */}
              {(approvedPlan || activeIncidentForDriver?.stationId === "CS-12") && (
                <div
                  className={`rounded-[8px] border px-3 py-2.5 text-[12px] leading-snug ${
                    approvedPlan
                      ? "border-[#b2ddda] bg-[var(--brand-selected)] text-[var(--text-primary)]"
                      : "border-[#fedf89] bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]"
                  }`}
                >
                  <div className="font-medium">{instructionHeadline}</div>
                  {approvedPlan && !driverRouteAcknowledged && (
                    <button
                      type="button"
                      onClick={() => setDriverRouteAcknowledged(true)}
                      className="touch-target mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-[6px] bg-white px-3 text-[12px] font-semibold text-[var(--brand-action)] shadow-xs ring-1 ring-[#b2ddda]"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Acknowledge updated instruction
                    </button>
                  )}
                  {driverRouteAcknowledged && (
                    <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--status-success-text)]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Instruction acknowledged locally
                    </div>
                  )}
                </div>
              )}

              {/* Destination & Expected Arrival Box (`128:3129`) */}
              <div className="flex items-start justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
                <div className="min-w-0 space-y-1">
                  <div className="text-[12px] text-[var(--text-secondary)]">Next stop</div>
                  <div className="flex items-center gap-1.5 text-[15px] font-medium text-[var(--text-primary)]">
                    <MapPin className="h-4 w-4 shrink-0 text-[var(--brand-action)]" />
                    <span className="truncate">
                      {isSender && isTransferred
                        ? "Nagpur Central Depot"
                        : isSender && approvedPlan === "relay"
                        ? "Authorized Transfer Hub"
                        : isSender || isTransferred
                        ? "MIHAN, Nagpur"
                        : "Wardha Sector #1025-B"}
                    </span>
                  </div>
                </div>
                <div className="shrink-0 space-y-1 text-right tabular-nums">
                  <div className="text-[12px] text-[var(--text-secondary)]">Expected arrival</div>
                  <div className="text-[15px] font-medium text-[var(--text-primary)]">
                    {isSender
                      ? approvedPlan === "relay" && !isTransferred
                        ? `${formatMinutesAfter1400(continuityEvaluation.meet)} IST`
                        : "14:35 IST"
                      : isTransferred
                      ? `${formatMinutesAfter1400(
                          continuityEvaluation.plans.find((p) => p.id === "relay")?.eta[0] ?? 43
                        )} IST`
                      : "15:10 IST"}
                  </div>
                </div>
              </div>

              {/* Primary Button Stack (`128:3140`) */}
              <div className="space-y-2">
                {canPerformCustodyScan ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setScanWorkflow("custody");
                        setActiveTab("scan");
                      }}
                      className="touch-target inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[6px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                    >
                      <QrCode className="h-4 w-4" />
                      {isSender ? "Scan Release QR" : "Scan Accept QR"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("map")}
                      className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-[6px] border border-[var(--border-strong)] bg-white px-4 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                    >
                      View delivery route
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab("map")}
                    className="touch-target inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[6px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                  >
                    View delivery route
                  </button>
                )}
              </div>
            </section>

            {/* Disrupted Charging Instruction Card (`128:3144`) */}
            <section className="space-y-2 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3">
              <div className="flex items-center gap-2">
                <Zap className="h-[18px] w-[18px] shrink-0 text-[var(--status-warning-text)]" />
                <span className="text-[13px] font-medium text-[var(--status-warning-text)]">
                  If charging is disrupted
                </span>
              </div>
              <p className="text-[13px] leading-[18px] text-[var(--text-primary)]">
                Stop safely and scan the charger QR to report the issue. Follow recovery instructions
                once approved.
              </p>
              <button
                type="button"
                onClick={() => {
                  setScanWorkflow("charger");
                  setActiveTab("scan");
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 text-[12px] font-semibold text-[var(--brand-action)] hover:underline"
              >
                <QrCode className="h-3.5 w-3.5" />
                Open charger QR scanner →
              </button>
            </section>

            {/* Compact Stationary Progress Controls */}
            <section className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-3 py-2 text-[12px] font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={stationaryConfirmed}
                  onChange={(e) => setStationaryConfirmed(e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[#087f7b]"
                />
                <span>Vehicle is parked safely (required before updates or QR scans)</span>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!stationaryConfirmed || driverDeliveryStatus === "En Route"}
                  onClick={() => setDriverDeliveryStatus("En Route")}
                  className="touch-target whitespace-nowrap rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[12px] font-semibold text-[var(--text-primary)] transition-colors duration-150 disabled:opacity-45"
                >
                  Mark En Route
                </button>
                <button
                  type="button"
                  disabled={!stationaryConfirmed || driverDeliveryStatus === "Completed"}
                  onClick={() => setDriverDeliveryStatus("Completed")}
                  className="touch-target whitespace-nowrap rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-2.5 text-[12px] font-semibold text-[var(--brand-action)] transition-colors duration-150 disabled:opacity-45"
                >
                  Complete Stop
                </button>
              </div>
            </section>

            <p className="text-[12px] text-[var(--text-secondary)]">
              Battery and ETA are from the demo snapshot. Cargo load: {continuityState.scenario.weight} kg.
            </p>
          </div>
        )}

        {/* TAB 2: MAP */}
        {activeTab === "map" && (
          <div className="space-y-3">
            <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                    Corridor &amp; Charger View
                  </h2>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Selected route + corridor stations (estimated route geometry)
                  </p>
                </div>
                <ProvenanceBadge source="Estimated Route" compact />
              </div>

              <NagpurMap
                vehicles={[driverVehicle]}
                chargers={chargers.filter(
                  (c) =>
                    c.id === "CS-12" ||
                    c.id === "CS-09" ||
                    c.id === "CS-19" ||
                    c.id === recommendedStationId
                )}
                selectedVehicleId={driverVehicle.vehicle_id}
                selectedStationId={recommendedStationId}
                recommendedBackupStationIds={recoveryPlanApplied ? [recommendedStationId] : []}
                stationLabelMode="name"
                depotLocation={{
                  lat: order1024.origin.lat,
                  lon: order1024.origin.lon,
                  label: "SITABULDI",
                }}
                destinationLocation={{
                  lat: order1024.destination.lat,
                  lon: order1024.destination.lon,
                  label: "MIHAN",
                }}
                primaryRouteGeoJson={driverVehicle.route_coords}
                showAllVehicleRoutes={false}
                heightClassName="h-[300px]"
              />

              <button
                type="button"
                onClick={handleOpenExternalMaps}
                className="touch-target mt-3 inline-flex w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <Navigation className="h-4 w-4" />
                Open Navigation in Google Maps
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: SCAN (Charger Inspection QR + Two-Driver Custody QR) */}
        {activeTab === "scan" && (
          <div className="space-y-3.5">
            {/* Switch between Charger Inspection vs Custody Parcel Scan */}
            <div className="grid grid-cols-2 gap-1.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-1.5">
              <button
                type="button"
                onClick={() => {
                  setScanWorkflow("charger");
                  setScanError(null);
                  clearContinuityMessage();
                }}
                className={`touch-target whitespace-nowrap rounded-[8px] px-2.5 text-[12px] font-semibold transition-colors duration-150 ${
                  scanWorkflow === "charger"
                    ? "bg-[var(--brand-action)] text-white"
                    : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                }`}
              >
                1. Charger QR
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanWorkflow("custody");
                  setScanError(null);
                  setScanNotice(null);
                }}
                className={`touch-target whitespace-nowrap rounded-[8px] px-2.5 text-[12px] font-semibold transition-colors duration-150 ${
                  scanWorkflow === "custody"
                    ? "bg-[var(--brand-action)] text-white"
                    : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                }`}
              >
                2. Parcel Custody QR
              </button>
            </div>

            {scanError && <ErrorState message={scanError} />}
            {lastError && <ErrorState title="Custody Check Rejected" message={lastError} />}

            {scanNotice && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-[8px] border border-[#b6ded8] bg-[var(--status-success-surface)] px-3.5 py-2.5 text-[12px] font-medium text-[var(--status-success-text)]"
              >
                {scanNotice}
              </div>
            )}
            {lastMessage && !lastError && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-[8px] border border-[#b6ded8] bg-[var(--status-success-surface)] px-3.5 py-2.5 text-[12px] font-medium text-[var(--status-success-text)]"
              >
                {lastMessage}
              </div>
            )}

            {/* WORKFLOW A: CHARGER INSPECTION QR */}
            {scanWorkflow === "charger" && (
              <div className="space-y-3">
                {!scannedStation ? (
                  <>
                    <QrScanner
                      title="Scan Charger Bay QR (Simulated Incident Check)"
                      helperText="Validates charger ID against catalog so you can report field outages or delays while stationary."
                      expectedKind="charger"
                      placeholder={CONTINUITY_FAILED_CHARGER_CODE}
                      stationaryConfirmed={stationaryConfirmed}
                      onStationaryChange={setStationaryConfirmed}
                      onDetected={handleChargerQrDetected}
                      resetToken={activeTab + scanWorkflow}
                    />

                    <details className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3.5 text-[12px]">
                      <summary className="cursor-pointer font-semibold text-[var(--text-primary)]">
                        Demo QR label sheet (Download PNG to test real QR upload)
                      </summary>
                      <div className="mt-3">
                        <DemoLabel
                          code={CONTINUITY_FAILED_CHARGER_CODE}
                          title="CS-12 · Manish Nagar Bay QR"
                          subtitle="Simulated station bay label for camera or upload scan test"
                          compact
                        />
                      </div>
                    </details>
                  </>
                ) : (
                  /* Station Inspection Sheet after QR decode */
                  <section className="space-y-3 rounded-[10px] border-2 border-[var(--brand-action)] bg-[var(--surface-card)] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--brand-action)]">
                          Station Inspection Sheet ({scannedMethod.replace("_", " ")})
                        </div>
                        <h3 className="text-[17px] font-semibold text-[var(--text-primary)]">
                          {scannedStation.name}
                        </h3>
                        <p className="text-[12px] text-[var(--text-secondary)]">
                          ID: {scannedStation.id} · {scannedStation.max_power_kw} kW{" "}
                          {scannedStation.connectors.map((c) => c.type).join(", ")} · Static listing
                          (OCPI unverified)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setScannedStationId(null)}
                        className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] px-3 py-1.5 text-[12px] font-semibold text-[var(--text-secondary)]"
                      >
                        Rescan
                      </button>
                    </div>

                    <div className="space-y-2 text-[13px]">
                      <div className="font-semibold text-[var(--text-primary)]">
                        Observed bay status:
                      </div>
                      {(
                        [
                          {
                            id: "failed",
                            title: "Station inaccessible / failed",
                            sub: "Shutter locked, breaker tripped, or screen dead — triggers recovery queue",
                          },
                          {
                            id: "queue_delay",
                            title: "Queue delay",
                            sub: "Charger works, bays occupied by queueing fleet/public vehicles",
                          },
                          {
                            id: "working",
                            title: "Charging worked",
                            sub: "Records field observation only (does not certify live OCPI availability)",
                          },
                        ] as const
                      ).map((opt) => (
                        <label
                          key={opt.id}
                          className={`flex cursor-pointer items-start gap-2.5 rounded-[8px] border p-3 ${
                            reportType === opt.id
                              ? "border-[var(--brand-action)] bg-[var(--brand-selected)]"
                              : "border-[var(--border-subtle)] bg-[var(--surface-secondary)]"
                          }`}
                        >
                          <input
                            type="radio"
                            name="incidentType"
                            checked={reportType === opt.id}
                            onChange={() => setReportType(opt.id)}
                            className="mt-1 h-4 w-4 accent-[#08776d]"
                          />
                          <div>
                            <div className="font-semibold text-[var(--text-primary)]">{opt.title}</div>
                            <div className="text-[11px] text-[var(--text-secondary)]">{opt.sub}</div>
                          </div>
                        </label>
                      ))}
                    </div>

                    {reportType === "queue_delay" && (
                      <div>
                        <label className="block text-[12px] font-semibold text-[var(--text-primary)]">
                          Estimated wait (minutes)
                          <input
                            type="text"
                            inputMode="numeric"
                            value={queueDelayStr}
                            onChange={(e) => {
                              setQueueDelayStr(sanitizeDecimalText(e.target.value));
                              setQueueDelayErr(null);
                            }}
                            className="touch-target mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[13px]"
                          />
                        </label>
                        {queueDelayErr && (
                          <p className="mt-1 text-[11px] font-medium text-[var(--status-critical-text)]">
                            {queueDelayErr}
                          </p>
                        )}
                      </div>
                    )}

                    <label className="block text-[12px] font-semibold text-[var(--text-primary)]">
                      Optional field note
                      <input
                        type="text"
                        placeholder="e.g. Gate locked / MCB off"
                        value={reportNote}
                        onChange={(e) => setReportNote(e.target.value)}
                        className="touch-target mt-1 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[13px]"
                      />
                    </label>

                    <button
                      type="button"
                      disabled={submittingIncident}
                      onClick={() => void handleSubmitStationInspection()}
                      className="touch-target inline-flex w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-50"
                    >
                      <ClipboardCheck className="h-4 w-4" />
                      {submittingIncident ? "Submitting & checking recovery..." : "Confirm & submit report"}
                    </button>
                  </section>
                )}
              </div>
            )}

            {/* WORKFLOW B: TWO-DRIVER PARCEL CUSTODY HANDOFF QR */}
            {scanWorkflow === "custody" && (
              <div className="space-y-3">
                <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-[13px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Custody Phase · {activeDriverId}
                    </span>
                    <StatusBadge
                      tone={
                        custodyState === "transferred"
                          ? "success"
                          : custodyState === "released"
                          ? "warning"
                          : "brand"
                      }
                    >
                      {custodyState}
                    </StatusBadge>
                  </div>
                  <p className="mt-1.5 text-[12px] text-[var(--text-secondary)]">
                    {approvedPlan !== "relay"
                      ? "Approve the Hub Transfer (Relay) plan in Fleet Manager → Resilience Lab before scanning parcel handoff."
                      : isSender
                      ? custodyState === "approved"
                        ? "Step 3: As EV-07 sender, scan sealed Order #1024 QR to record release at Authorized Hub."
                        : `Release recorded. Switch demo driver to EV-12 (${receiverDriverObj?.name ?? "Vikram Deshmukh"}) to scan acceptance.`
                      : custodyState === "released"
                      ? "Step 4: As EV-12 receiver, scan sealed Order #1024 QR to accept manifest ownership."
                      : custodyState === "approved"
                      ? "Waiting for EV-07 sender release scan before EV-12 can accept."
                      : "Custody transferred to EV-12. Deliver Order #1024 to MIHAN."}
                  </p>
                </div>

                {approvedPlan === "relay" && (
                  <>
                    <QrScanner
                      title={
                        isSender
                          ? "EV-07 Release Cargo QR Scan"
                          : "EV-12 Accept Cargo QR Scan"
                      }
                      helperText={`Active relay plan Rev #${approvedRevision}. Validates matching parcel code (${CONTINUITY_PARCEL_CODE}), stationary confirm, and step sequence.`}
                      expectedKind="parcel"
                      placeholder={CONTINUITY_PARCEL_CODE}
                      stationaryConfirmed={stationaryConfirmed}
                      onStationaryChange={setStationaryConfirmed}
                      disabled={custodyState === "transferred"}
                      onDetected={handleParcelQrDetected}
                      resetToken={activeTab + scanWorkflow + activeDriverId + custodyState}
                    />

                    <DemoLabel
                      code={CONTINUITY_PARCEL_CODE}
                      title="Order #1024 · Sealed Cargo Label"
                      subtitle={`${CONTINUITY_SCENARIO_FACTS.senderCargoType} · Use camera or download PNG to test photo decode.`}
                      compact
                    />
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: PROFILE (Strictly existing driver/vehicle & local Demo Role Switch) */}
        {activeTab === "profile" && (
          <div className="space-y-3.5">
            <section className="space-y-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-[13px]">
              <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                <Truck className="h-4 w-4 text-[var(--brand-action)]" />
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                  Driver &amp; Vehicle Profile
                </h2>
              </div>
              <dl className="divide-y divide-[var(--border-subtle)] text-[12px]">
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--text-secondary)]">Assigned Driver</dt>
                  <dd className="font-semibold text-[var(--text-primary)]">
                    {driverVehicle.driver}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--text-secondary)]">Vehicle Unit</dt>
                  <dd className="font-semibold text-[var(--text-primary)]">
                    {driverVehicle.vehicle_id} · {driverVehicle.model}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--text-secondary)]">Supported Connectors</dt>
                  <dd className="font-semibold text-[var(--text-primary)]">
                    {driverVehicle.supported_connectors.join(", ")}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--text-secondary)]">Battery Health (SOH)</dt>
                  <dd className="font-medium text-[var(--status-warning-text)]">
                    Not measured (Scenario assumption)
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--text-secondary)]">Home Depot</dt>
                  <dd className="font-medium text-[var(--text-primary)]">
                    {driverVehicle.depot_name}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="space-y-2.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
                <ShieldCheck className="h-4 w-4 text-[var(--brand-action)]" />
                Demo Role Switch (Local Preview)
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">
                Same-browser demonstration role preview only — no authentication or multi-user
                server enforcement.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRoleMode("manager")}
                  className="touch-target rounded-[8px] bg-[var(--brand-action)] px-3 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                >
                  Open Fleet Manager
                </button>
                <button
                  type="button"
                  onClick={() => setRoleMode("admin")}
                  className="touch-target rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                >
                  Open Administrator
                </button>
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Mobile Sticky Bottom Navigation matching Figma (`128:2618`) */}
      <nav
        aria-label="Driver bottom navigation"
        className="safe-area-bottom fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-2 pt-1.5"
      >
        <div className="mx-auto grid max-w-xl grid-cols-4 gap-1">
          {(
            [
              { id: "today", label: "Today", icon: BatteryCharging },
              { id: "map", label: "Map", icon: MapPin },
              { id: "scan", label: "Scan", icon: QrCode },
              { id: "profile", label: "Profile", icon: User },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`touch-target flex flex-col items-center justify-center gap-1 rounded-[8px] py-1.5 text-[12px] transition-colors ${
                  active
                    ? "bg-[var(--surface-hover)] font-medium text-[var(--brand-action)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Footer note */}
      <div className="mx-auto max-w-xl px-3.5 py-3 text-[11px] text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]" />
          Scenario only · Nagpur. Camera/upload QR runs locally; no live charger control or telemetry
          broadcast.
        </span>
      </div>
    </div>
  );
}

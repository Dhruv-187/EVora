import { useMemo, useState } from "react";
import {
  AlertTriangle,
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
} from "lucide-react";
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
  const driverVehicle =
    vehicles.find((v) => v.vehicle_id === activeDriverId) ?? vehicles[0];
  const order1024 = orders.find((o) => o.order_id === "#1024") ?? orders[0];

  const { approvedPlan, custodyState, approvedRevision, lastMessage, lastError } =
    continuityState;

  const isTransferred = custodyState === "transferred";
  const isSender = activeDriverId === "EV-07";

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
    <div className="min-h-dvh w-full overflow-x-hidden bg-[var(--surface-application)] pb-24 text-[var(--text-primary)]">
      {/* Compact Top Role Bar (Mobile-first, supports direct switch to Admin / Manager) */}
      <header className="sticky top-0 z-30 border-b border-[var(--navigation-border)] bg-[var(--surface-sidebar)] px-3 py-2.5 text-white">
        <div className="mx-auto flex max-w-xl flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[16px] font-bold tracking-[-0.02em] text-[#f2f6fa]">
              <span className="text-[#45c5b4]">ϟ</span> EVora
            </span>
            <span className="rounded bg-[#1b434d] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#45c5b4]">
              Driver App (Preview)
            </span>
          </div>

          <div
            role="group"
            aria-label="Demo role switch"
            className="flex items-center gap-1 rounded-[6px] border border-[#223746] bg-[#172b3a] p-0.5"
          >
            {(
              [
                { key: "admin", label: "Admin" },
                { key: "manager", label: "Manager" },
                { key: "driver", label: "Driver" },
              ] as const
            ).map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setRoleMode(r.key)}
                className={`rounded-[5px] px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  r.key === "driver"
                    ? "bg-[var(--brand-action)] text-white"
                    : "text-[#bdcdd6] hover:text-white"
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Main Mobile Container */}
      <main className="mx-auto w-full max-w-xl space-y-4 px-3.5 pt-4">
        {/* Driver Selector Bar (EV-07 vs EV-12 for Two-Driver Relay & QR Test) */}
        <section className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-sidebar)] text-[13px] font-bold text-[#45c5b4]">
              {driverVehicle.driver_initials}
            </div>
            <div>
              <div className="text-[14px] font-semibold text-[var(--text-primary)]">
                {driverVehicle.driver}
              </div>
              <div className="text-[12px] text-[var(--text-secondary)]">
                {driverVehicle.vehicle_id} · {driverVehicle.model}
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text-secondary)]">
            <span>Demo driver</span>
            <select
              aria-label="Select demo driver vehicle"
              value={activeDriverId}
              onChange={(e) => {
                setContinuityDriver(e.target.value as ContinuityDriverId);
                setScannedStationId(null);
                setScanNotice(null);
                setScanError(null);
              }}
              className="min-h-[38px] rounded-[8px] border border-[var(--border-strong)] bg-white px-2.5 text-[12px] font-semibold text-[var(--text-primary)]"
            >
              <option value="EV-07">EV-07 (Sanket · Urgent)</option>
              <option value="EV-12">EV-12 (Sneha · Rescue)</option>
            </select>
          </label>
        </section>

        {/* TAB 1: TODAY */}
        {activeTab === "today" && (
          <div className="space-y-3.5">
            {/* Battery & Range KPI */}
            <div className="grid grid-cols-2 gap-3 tabular-nums">
              <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Current Battery
                </div>
                <div
                  className={`mt-1 text-[28px] font-bold leading-none ${
                    currentSoc <= 35
                      ? "text-[var(--status-critical-text)]"
                      : "text-[var(--brand-action)]"
                  }`}
                >
                  {currentSoc}%
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                  10% reserve floor
                </div>
              </div>
              <div className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3.5">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Safe Reach Est.
                </div>
                <div className="mt-1 text-[28px] font-bold leading-none text-[var(--text-primary)]">
                  ~{estRangeKm} km
                </div>
                <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                  Scenario assumption
                </div>
              </div>
            </div>

            {/* Active Instruction / Recovery Notice */}
            <section
              className={`rounded-[10px] border p-4 ${
                approvedPlan
                  ? "border-2 border-[var(--brand-action)] bg-[var(--brand-selected)]"
                  : isSender
                  ? "border-[#f3d19e] bg-[var(--status-warning-surface)]"
                  : "border-[var(--border-subtle)] bg-[var(--surface-card)]"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusBadge tone={approvedPlan ? "brand" : isSender ? "warning" : "neutral"}>
                  {approvedPlan
                    ? approvedPlan === "relay"
                      ? `Relay Rev #${approvedRevision}`
                      : `Charge Plan Rev #${approvedRevision}`
                    : "Baseline Shift"}
                </StatusBadge>
                <ProvenanceBadge source="Simulated" compact />
              </div>
              <h1 className="mt-2 text-[18px] font-semibold leading-snug text-[var(--text-primary)]">
                {instructionHeadline}
              </h1>

              {approvedPlan && !driverRouteAcknowledged && (
                <button
                  type="button"
                  onClick={() => setDriverRouteAcknowledged(true)}
                  className="touch-target mt-3 inline-flex w-full items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-action)] px-4 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Acknowledge updated instruction
                </button>
              )}
              {driverRouteAcknowledged && (
                <div className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--status-success-text)]">
                  <CheckCircle2 className="h-4 w-4" />
                  Instruction acknowledged locally
                </div>
              )}
            </section>

            {/* Assigned Manifest Card (Strictly accurate ownership!) */}
            <section className="space-y-2.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-[13px]">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                  Assigned Orders &amp; Next Stop
                </h2>
                <StatusBadge
                  tone={
                    custodyState === "released"
                      ? "warning"
                      : custodyState === "transferred"
                      ? "success"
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

              <dl className="divide-y divide-[var(--border-subtle)] text-[12px]">
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--text-secondary)]">Primary Destination</dt>
                  <dd className="font-semibold text-[var(--text-primary)]">
                    {isSender && isTransferred
                      ? "Nagpur Central Depot"
                      : isSender || isTransferred
                      ? "MIHAN Logistics Park (Dock B)"
                      : "Wardha Sector Stop #1025-B"}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--text-secondary)]">Assigned Charger</dt>
                  <dd className="font-semibold text-[var(--text-primary)]">
                    {recommendedStation?.name ?? recommendedStationId}
                  </dd>
                </div>
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--text-secondary)]">Hub Cargo Constraint</dt>
                  <dd className="font-medium text-[var(--text-primary)]">
                    {continuityState.scenario.weight} kg sealed cargo
                  </dd>
                </div>
              </dl>

              {/* Quick action CTAs */}
              <div className="grid gap-2 pt-1 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setScanWorkflow(canPerformCustodyScan ? "custody" : "charger");
                    setActiveTab("scan");
                  }}
                  className="touch-target inline-flex items-center justify-center gap-2 rounded-[8px] bg-[var(--brand-action)] px-3 text-[13px] font-semibold text-white hover:bg-[var(--brand-hover)]"
                >
                  <QrCode className="h-4 w-4" />
                  {canPerformCustodyScan
                    ? isSender
                      ? "Scan Release QR"
                      : "Scan Accept QR"
                    : "Report / Scan Charger QR"}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("map")}
                  className="touch-target inline-flex items-center justify-center gap-2 rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[13px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                >
                  <MapPin className="h-4 w-4 text-[var(--brand-action)]" />
                  Open Route Map
                </button>
              </div>
            </section>

            {/* Quick Stationary Progress Actions */}
            <section className="space-y-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
              <label className="flex cursor-pointer items-center gap-2 text-[12px] font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={stationaryConfirmed}
                  onChange={(e) => setStationaryConfirmed(e.target.checked)}
                  className="h-4 w-4 accent-[#08776d]"
                />
                <span>Vehicle is parked safely (required before status updates or QR scans)</span>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!stationaryConfirmed || driverDeliveryStatus === "En Route"}
                  onClick={() => setDriverDeliveryStatus("En Route")}
                  className="touch-target rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-[12px] font-semibold text-[var(--text-primary)] disabled:opacity-45"
                >
                  Mark En Route
                </button>
                <button
                  type="button"
                  disabled={!stationaryConfirmed || driverDeliveryStatus === "Completed"}
                  onClick={() => setDriverDeliveryStatus("Completed")}
                  className="touch-target rounded-[8px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-3 text-[12px] font-semibold text-[var(--brand-action)] disabled:opacity-45"
                >
                  Complete Shift Stop
                </button>
              </div>
            </section>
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
                className={`touch-target rounded-[8px] px-3 text-[12px] font-semibold transition-colors ${
                  scanWorkflow === "charger"
                    ? "bg-[var(--brand-action)] text-white"
                    : "text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)]"
                }`}
              >
                1. Inspect Charger QR
              </button>
              <button
                type="button"
                onClick={() => {
                  setScanWorkflow("custody");
                  setScanError(null);
                  setScanNotice(null);
                }}
                className={`touch-target rounded-[8px] px-3 text-[12px] font-semibold transition-colors ${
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
                        className="rounded-[6px] border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)]"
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
                        : "Release recorded. Switch demo driver to EV-12 (Sneha) to scan acceptance."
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

      {/* Mobile Sticky Bottom Navigation with Safe-Area Padding */}
      <nav
        aria-label="Driver bottom navigation"
        className="safe-area-bottom fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--surface-card)]"
      >
        <div className="mx-auto grid max-w-xl grid-cols-4">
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
                className={`touch-target relative flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-semibold transition-colors ${
                  active ? "text-[var(--brand-action)]" : "text-[var(--text-secondary)]"
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 h-[3px] w-10 rounded-b bg-[var(--brand-action)]"
                  />
                )}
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

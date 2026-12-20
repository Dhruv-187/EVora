import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  MapPin,
  QrCode,
  ShieldCheck,
  Truck,
  Zap,
} from "lucide-react";
import { NagpurMap } from "../../components/NagpurMap";
import { ProvenanceBadge } from "../../components/ProvenanceBadge";
import { DemoLabel } from "../../components/qr/DemoLabel";
import type { ParsedEvoraQr } from "../../components/qr/qrCodec";
import { QrScanner, type QrScanSourceMethod } from "../../components/qr/QrScanner";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { useAppState } from "../../context/AppStateContext";
import {
  CONTINUITY_FAILED_CHARGER_CODE,
  CONTINUITY_PARCEL_CODE,
  CONTINUITY_SCENARIO_FACTS,
  formatMinutesAfter1400,
} from "../../features/continuity/scenario";
import type { ContinuityDriverId } from "../../features/continuity/types";
import type { IncidentEventType } from "../../features/incidents/types";
import type { DriverDutyStatus } from "../../types/voltguard";
import { sanitizeDecimalText, validateNumericField } from "../../utils/numberInput";

export type MobileDriverTab = "today" | "map" | "scan" | "profile";
export type MobileScanWorkflow = "charger" | "custody";

const HUB_GEO: [number, number] = [79.0648, 21.092];
const MIHAN_GEO: [number, number] = [79.037, 21.0385];
const EV07_LOC: [number, number] = [79.0642, 21.1135];
const EV12_LOC: [number, number] = [79.0882, 21.1498];

/**
 * Priority 3 Mobile Driver Workforce Experience:
 * Today | Map | Scan | Profile
 * Preserves real QR camera/upload/manual scanning, stationary check, Start/End Shift,
 * cross-role driver duty sync, and atomic parcel custody confirmation.
 */
export function MobileDriverView({
  activeTab,
  onTabChange,
  scanWorkflow,
  onScanWorkflowChange,
}: {
  activeTab: MobileDriverTab;
  onTabChange: (tab: MobileDriverTab) => void;
  scanWorkflow: MobileScanWorkflow;
  onScanWorkflowChange: (wf: MobileScanWorkflow) => void;
}) {
  const {
    vehicles,
    orders,
    chargers,
    recoveryPlanApplied,
    sharedRecoveryPlan,
    driverRouteAcknowledged,
    setDriverRouteAcknowledged,
    diversionApprovedToCs09,
    continuityState,
    continuityEvaluation,
    setContinuityDriver,
    submitChargerIncidentReport,
    recordCustodyScan,
    clearContinuityMessage,
    incidentState,
    drivers,
    setDriverDutyStatus,
    startDriverShift,
    endDriverShift,
    setRoleMode,
    setInspectedStationId,
  } = useAppState();

  const [stationaryConfirmed, setStationaryConfirmed] = useState(false);
  const [scannedStationId, setScannedStationId] = useState<string | null>(null);
  const [scannedMethod, setScannedMethod] = useState<QrScanSourceMethod>("manual_id");
  const [reportType, setReportType] = useState<IncidentEventType>("failed");
  const [queueDelayStr, setQueueDelayStr] = useState("25");
  const [reportNote, setReportNote] = useState("");
  const [queueDelayErr, setQueueDelayErr] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [submittingIncident, setSubmittingIncident] = useState(false);
  const [dutyBusy, setDutyBusy] = useState(false);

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

  const currentSoc = isSender ? 31 : continuityState.scenario.soc;
  const availableKwh = Math.max(0, ((currentSoc - 10) / 100) * 21.6);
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

  const canPerformCustodyScan =
    approvedPlan === "relay" &&
    ((isSender && custodyState === "approved") ||
      (!isSender && custodyState === "released"));

  const instructionHeadline = useMemo(() => {
    if (!approvedPlan) {
      if (isSender && activeIncidentForDriver?.stationId === "CS-12") {
        return "CS-12 reported unavailable · Awaiting Manager recovery decision";
      }
      return isSender
        ? "Assigned: Urgent Order #1024 → MIHAN Logistics Park (due 14:55 IST)"
        : `Assigned: Order #1025-B (due ${formatMinutesAfter1400(continuityEvaluation.due[1])} IST)`;
    }
    if (approvedPlan === "charge") {
      return isSender
        ? "Manager Approved Charge Plan: Proceed to backup CS-09 before MIHAN."
        : "Continue assigned Order #1025-B route.";
    }
    if (isSender) {
      if (custodyState === "transferred") {
        return "Custody transferred to EV-12. Return empty to Nagpur Central Depot.";
      }
      if (custodyState === "released") {
        return `Release scanned. Awaiting ${receiverDriverObj?.name ?? "EV-12"} acceptance scan.`;
      }
      return `Relay Approved: Meet EV-12 at Authorized Hub (${formatMinutesAfter1400(
        continuityEvaluation.meet
      )} IST) & scan Order #1024 release.`;
    }
    if (custodyState === "transferred") {
      return `Parcel accepted. Deliver Order #1024 to MIHAN by ${formatMinutesAfter1400(
        continuityEvaluation.plans.find((p) => p.id === "relay")?.eta[0] ?? 43
      )} IST.`;
    }
    if (custodyState === "released") {
      return "EV-07 released Order #1024 at Hub. Scan Parcel QR to accept manifest.";
    }
    return `Relay Approved: Meet EV-07 at Authorized Hub (${formatMinutesAfter1400(
      continuityEvaluation.meet
    )} IST) & await release scan.`;
  }, [approvedPlan, isSender, custodyState, continuityEvaluation, activeIncidentForDriver, receiverDriverObj]);

  const handleChargerQrDetected = (parsed: ParsedEvoraQr, method: QrScanSourceMethod) => {
    setScanError(null);
    setScanNotice(null);
    if (parsed.kind !== "charger") {
      setScanError("Please scan a charger QR code (e.g. EVORA:CHARGER:CS-12).");
      return;
    }
    const station = chargers.find((c) => c.id === parsed.stationId);
    if (!station) {
      setScanError(`Station ${parsed.stationId} is not in the Nagpur catalog.`);
      return;
    }
    setScannedStationId(station.id);
    setScannedMethod(method);
    setReportType("failed");
  };

  const handleSubmitStationInspection = async () => {
    if (!scannedStation) return;
    if (!stationaryConfirmed) {
      setScanError("Confirm the vehicle is safely parked before submitting a report.");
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
        `Recorded ${
          reportType === "failed"
            ? "Station unavailable"
            : reportType === "queue_delay"
            ? `Queue +${qDelay} min`
            : "Working session note"
        } for ${scannedStation.name} (${report.observedAtIst} IST).`
      );
      setScannedStationId(null);
      setReportNote("");
    } catch (err) {
      setScanError(err instanceof Error ? err.message : "Failed to record incident.");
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

  const handleShiftToggle = async () => {
    if (!matchedDriver || dutyBusy) return;
    setDutyBusy(true);
    try {
      if (matchedDriver.duty_status === "Duty Off") {
        await startDriverShift(matchedDriver.driver_id);
      } else {
        await endDriverShift(matchedDriver.driver_id);
      }
    } finally {
      setDutyBusy(false);
    }
  };

  const handleDutyStatus = async (status: DriverDutyStatus) => {
    if (!matchedDriver || dutyBusy) return;
    setDutyBusy(true);
    try {
      await setDriverDutyStatus(matchedDriver.driver_id, status);
    } finally {
      setDutyBusy(false);
    }
  };

  const activeDriverRouteGeoJson: [number, number][] = useMemo(() => {
    if (approvedPlan === "relay") {
      if (isSender) return [EV07_LOC, HUB_GEO];
      return [EV12_LOC, HUB_GEO, MIHAN_GEO];
    }
    return isSender ? [EV07_LOC, MIHAN_GEO] : [EV12_LOC, [79.095, 21.118]];
  }, [approvedPlan, isSender]);

  const etaLabel = isSender
    ? approvedPlan === "relay" && !isTransferred
      ? `${formatMinutesAfter1400(continuityEvaluation.meet)} IST`
      : "14:35 IST"
    : isTransferred
    ? `${formatMinutesAfter1400(
        continuityEvaluation.plans.find((p) => p.id === "relay")?.eta[0] ?? 43
      )} IST`
    : "15:10 IST";

  const nextStopLabel =
    isSender && isTransferred
      ? "Nagpur Central Depot"
      : isSender && approvedPlan === "relay"
      ? "Authorized Transfer Hub"
      : isSender || isTransferred
      ? "MIHAN Logistics Park"
      : "Wardha Sector #1025-B";

  return (
    <div className="space-y-3.5">
      {/* Demo Driver Switcher Strip (Authoritative Names Synced) */}
      <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[#e3e8ed] bg-white p-2">
        <div className="grid flex-1 grid-cols-2 gap-1.5">
          {(
            [
              {
                id: "EV-07" as const,
                name: senderDriverObj?.name ?? CONTINUITY_SCENARIO_FACTS.senderDriver,
                tag: "Sender",
              },
              {
                id: "EV-12" as const,
                name: receiverDriverObj?.name ?? CONTINUITY_SCENARIO_FACTS.receiverDriver,
                tag: "Receiver",
              },
            ] as const
          ).map((drv) => {
            const active = activeDriverId === drv.id;
            return (
              <button
                key={drv.id}
                type="button"
                onClick={() => setContinuityDriver(drv.id)}
                className={`min-h-[42px] rounded-[8px] px-2.5 py-1.5 text-left transition-colors ${
                  active
                    ? "bg-[#0F1F2B] text-white"
                    : "bg-[#f8fafc] text-[#5b6b78] active:bg-[#eff3f6]"
                }`}
              >
                <div className="truncate text-[11px] font-semibold">
                  {drv.name}
                </div>
                <div className={`text-[10px] ${active ? "text-[#3bd2c4]" : "text-[#64748b]"}`}>
                  {drv.id} · {drv.tag}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: TODAY */}
      {activeTab === "today" && (
        <div className="space-y-3.5">
          {/* Identity, Shift Status & Battery Card */}
          <section className="rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-[16px] font-semibold text-[#142330]">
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
                <div className="text-[12px] text-[#5b6b78]">
                  {driverVehicle.vehicle_id} · {driverVehicle.model}
                </div>
                <div className="pt-1">
                  <button
                    type="button"
                    disabled={dutyBusy || !matchedDriver}
                    onClick={() => void handleShiftToggle()}
                    className={`min-h-[40px] rounded-[8px] px-3.5 text-[12px] font-semibold transition-colors ${
                      matchedDriver?.duty_status === "Duty Off"
                        ? "bg-[#08776D] text-white active:bg-[#065f5b]"
                        : "border border-[#ccd5de] bg-[#f8fafc] text-[#142330]"
                    }`}
                  >
                    {dutyBusy
                      ? "Updating…"
                      : matchedDriver?.duty_status === "Duty Off"
                      ? "Start Shift"
                      : "End Shift"}
                  </button>
                </div>
              </div>

              <div className="shrink-0 rounded-[10px] border border-[#e3e8ed] bg-[#f8fafc] px-3 py-2 text-right tabular-nums">
                <div className="flex items-center justify-end gap-1 text-[10px] font-medium text-[#5b6b78]">
                  <BatteryCharging className="h-3.5 w-3.5 text-[#08776D]" />
                  Battery
                </div>
                <div
                  className={`mt-0.5 text-[22px] font-bold leading-none ${
                    currentSoc <= 35 ? "text-[#b42318]" : "text-[#142330]"
                  }`}
                >
                  {currentSoc}%
                </div>
                <div className="mt-0.5 text-[10px] text-[#5b6b78]">~{estRangeKm} km est</div>
              </div>
            </div>
          </section>

          {/* Current Assignment + Dominant Next Action */}
          <section className="space-y-3 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#5b6b78]">
                Active Delivery
              </span>
              <ProvenanceBadge source="Simulated" compact />
            </div>

            <div className="text-[22px] font-semibold leading-[28px] text-[#142330]">
              {isSender
                ? isTransferred
                  ? "Return to Depot"
                  : "Order #1024"
                : custodyState === "transferred"
                ? "Order #1024"
                : "Order #1025-B"}
            </div>

            {(approvedPlan || activeIncidentForDriver?.stationId === "CS-12") && (
              <div
                className={`rounded-[8px] border px-3 py-2.5 text-[12px] ${
                  approvedPlan
                    ? "border-[#b2ddda] bg-[#e8f6f5] text-[#142330]"
                    : "border-[#fde68a] bg-[#fffaeb] text-[#92400e]"
                }`}
              >
                <div className="font-medium">{instructionHeadline}</div>
                {approvedPlan && !driverRouteAcknowledged && (
                  <button
                    type="button"
                    onClick={() => setDriverRouteAcknowledged(true)}
                    className="mt-2 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-[8px] bg-white px-3 text-[12px] font-semibold text-[#08776D] ring-1 ring-[#b2ddda]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Acknowledge instruction
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-[1.2fr_1fr] gap-2 rounded-[8px] border border-[#e3e8ed] bg-[#f8fafc] p-3">
              <div className="min-w-0">
                <div className="text-[11px] text-[#5b6b78]">Destination</div>
                  <div className="mt-0.5 flex items-start gap-1 text-[13px] font-semibold leading-snug text-[#142330]">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#08776D]" />
                    <span>{nextStopLabel}</span>
                  </div>
              </div>
              <div className="text-right tabular-nums">
                <div className="text-[11px] text-[#5b6b78]">ETA</div>
                <div className="mt-0.5 text-[13px] font-semibold text-[#142330]">{etaLabel}</div>
              </div>
            </div>

            {/* Recommended Charging Stop */}
            {recommendedStation && (
              <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e3e8ed] px-3 py-2 text-[12px]">
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-[#5b6b78]">
                    <Zap className="h-3.5 w-3.5 text-[#08776D]" />
                    Recommended Charger
                  </div>
                  <div className="truncate font-semibold text-[#142330]">
                    {recommendedStation.name}
                  </div>
                </div>
                <span className="shrink-0 text-[11px] font-medium text-[#08776D]">
                  {recommendedStation.max_power_kw} kW
                </span>
              </div>
            )}

            {/* Dominant Next-Action Button: Prioritizes Pending QR Custody Handoff */}
            {canPerformCustodyScan ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => {
                    onScanWorkflowChange("custody");
                    onTabChange("scan");
                  }}
                  className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#08776D] px-4 text-[13px] font-semibold text-white active:bg-[#065f5b]"
                >
                  <QrCode className="h-4 w-4" />
                  {isSender ? "Scan Parcel Release QR" : "Scan Parcel Receipt QR"}
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange("map")}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-[8px] border border-[#ccd5de] bg-white px-4 text-[12px] font-semibold text-[#142330]"
                >
                  Open Assigned Route Map
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onTabChange("map")}
                className="flex min-h-[50px] w-full items-center justify-center rounded-[10px] bg-[#08776D] px-4 text-[13px] font-semibold text-white active:bg-[#065f5b]"
              >
                Open Delivery Route
              </button>
            )}
          </section>

          {/* Disrupted Charger Shortcut */}
          <section className="space-y-2 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#92400e]">
              <AlertTriangle className="h-4 w-4" />
              Charger Blocked or Faulted?
            </div>
            <p className="text-[12px] text-[#5b6b78]">
              Park safely and scan the charger QR to notify dispatch and trigger EVora Continuity.
            </p>
            <button
              type="button"
              onClick={() => {
                onScanWorkflowChange("charger");
                onTabChange("scan");
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[8px] border border-[#ccd5de] bg-[#f8fafc] text-[12px] font-semibold text-[#142330]"
            >
              <QrCode className="h-4 w-4 text-[#08776D]" />
              Report Charger via QR
            </button>
          </section>
        </div>
      )}

      {/* TAB 2: MAP */}
      {activeTab === "map" && (
        <div className="space-y-3">
          <div className="rounded-[10px] border border-[#e3e8ed] bg-white p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div>
                <h1 className="text-[16px] font-semibold text-[#142330]">
                  {activeDriverId} Navigation Corridor
                </h1>
                <p className="text-[11px] text-[#5b6b78]">
                  Simulated position · tap any pin for details
                </p>
              </div>
              <ProvenanceBadge source="Simulated" compact />
            </div>

            <NagpurMap
              vehicles={[driverVehicle]}
              chargers={chargers}
              selectedVehicleId={activeDriverId}
              selectedStationId={recommendedStation?.id ?? null}
              primaryRouteGeoJson={activeDriverRouteGeoJson}
              depotLocation={{
                lat: isSender ? EV07_LOC[1] : EV12_LOC[1],
                lon: isSender ? EV07_LOC[0] : EV12_LOC[0],
                label: activeDriverId,
              }}
              destinationLocation={{
                lat: approvedPlan === "relay" && isSender ? HUB_GEO[1] : MIHAN_GEO[1],
                lon: approvedPlan === "relay" && isSender ? HUB_GEO[0] : MIHAN_GEO[0],
                label: nextStopLabel,
              }}
              onSelectStation={(id) => setInspectedStationId(id)}
              heightClassName="h-[340px]"
            />

            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-[#e3e8ed] pt-2.5">
              <div className="min-w-0 text-[12px]">
                <div className="truncate font-semibold text-[#142330]">Next: {nextStopLabel}</div>
                <div className="text-[11px] text-[#5b6b78]">Expected arrival {etaLabel}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const lat = isSender && isTransferred ? 21.1498 : order1024.destination.lat;
                  const lon = isSender && isTransferred ? 79.0882 : order1024.destination.lon;
                  window.open(
                    `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=driving`,
                    "_blank",
                    "noopener,noreferrer"
                  );
                }}
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-[8px] bg-[#08776D] px-3 text-[12px] font-semibold text-white"
              >
                Navigate
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: SCAN (CHARGER INCIDENT + TWO-DRIVER QR CUSTODY) */}
      {activeTab === "scan" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1.5 rounded-[10px] border border-[#e3e8ed] bg-white p-1.5">
            <button
              type="button"
              onClick={() => {
                onScanWorkflowChange("charger");
                setScanError(null);
              }}
              className={`min-h-[42px] rounded-[8px] text-[12px] font-semibold ${
                scanWorkflow === "charger"
                  ? "bg-[#08776D] text-white"
                  : "text-[#5b6b78]"
              }`}
            >
              Charger Issue QR
            </button>
            <button
              type="button"
              onClick={() => {
                onScanWorkflowChange("custody");
                setScanError(null);
              }}
              className={`min-h-[42px] rounded-[8px] text-[12px] font-semibold ${
                scanWorkflow === "custody"
                  ? "bg-[#08776D] text-white"
                  : "text-[#5b6b78]"
              }`}
            >
              Parcel Custody QR
            </button>
          </div>

          {(scanError || lastError) && (
            <div
              role="alert"
              className="rounded-[8px] border border-[#f5c2bf] bg-[#fef3f2] p-3 text-[12px] font-medium text-[#b42318]"
            >
              {scanError ?? lastError}
            </div>
          )}

          {(scanNotice || lastMessage) && (
            <div
              role="status"
              className="rounded-[8px] border border-[#b2ddda] bg-[#e8f6f5] p-3 text-[12px] font-medium text-[#065f5b]"
            >
              {scanNotice ?? lastMessage}
            </div>
          )}

          {scanWorkflow === "charger" ? (
            <div className="space-y-3">
              <QrScanner
                title="Scan Charger QR"
                helperText="Use camera (HTTPS), image upload, or manual station code (e.g. EVORA:CHARGER:CS-12)."
                expectedKind="charger"
                placeholder={CONTINUITY_FAILED_CHARGER_CODE}
                stationaryConfirmed={stationaryConfirmed}
                onStationaryChange={setStationaryConfirmed}
                onDetected={handleChargerQrDetected}
                resetToken={`charger-${activeTab}`}
              />

              {scannedStation && (
                <section className="space-y-3 rounded-[10px] border border-[#b2ddda] bg-white p-3.5">
                  <div className="text-[14px] font-semibold text-[#142330]">
                    Report Issue · {scannedStation.name}
                  </div>
                  <div className="space-y-2 text-[12px]">
                    {(
                      [
                        { id: "failed", title: "Charger Fault / Offline" },
                        { id: "queue_delay", title: "Long Queue Wait" },
                        { id: "working", title: "Working Session Note" },
                      ] as const
                    ).map((opt) => (
                      <label
                        key={opt.id}
                        className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-[8px] border px-3 ${
                          reportType === opt.id
                            ? "border-[#08776D] bg-[#e8f6f5]"
                            : "border-[#e3e8ed]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="mobileIncidentType"
                          checked={reportType === opt.id}
                          onChange={() => setReportType(opt.id)}
                          className="h-4 w-4 accent-[#08776D]"
                        />
                        <span className="font-semibold text-[#142330]">{opt.title}</span>
                      </label>
                    ))}
                  </div>

                  {reportType === "queue_delay" && (
                    <div>
                      <label className="block text-[12px] font-semibold text-[#142330]">
                        Queue delay (min)
                        <input
                          type="text"
                          inputMode="numeric"
                          value={queueDelayStr}
                          onChange={(e) => {
                            setQueueDelayStr(sanitizeDecimalText(e.target.value));
                            setQueueDelayErr(null);
                          }}
                          className="mt-1 min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] px-3 text-[13px]"
                        />
                      </label>
                      {queueDelayErr && (
                        <p className="mt-1 text-[11px] text-[#b42318]">{queueDelayErr}</p>
                      )}
                    </div>
                  )}

                  <input
                    type="text"
                    placeholder="Optional field note"
                    value={reportNote}
                    onChange={(e) => setReportNote(e.target.value)}
                    className="min-h-[44px] w-full rounded-[8px] border border-[#ccd5de] px-3 text-[13px]"
                  />

                  <button
                    type="button"
                    disabled={submittingIncident}
                    onClick={() => void handleSubmitStationInspection()}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[8px] bg-[#08776D] text-[13px] font-semibold text-white"
                  >
                    <ClipboardCheck className="h-4 w-4" />
                    {submittingIncident ? "Submitting…" : "Confirm & Submit Report"}
                  </button>
                </section>
              )}

              <DemoLabel
                code={CONTINUITY_FAILED_CHARGER_CODE}
                title="Demo Charger QR · CS-12"
                subtitle="Enter or download image to test charger outage submission."
                compact
              />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-[10px] border border-[#e3e8ed] bg-white p-3.5 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#142330]">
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
                <p className="mt-1.5 text-[#5b6b78]">
                  {approvedPlan !== "relay"
                    ? "Approve Parcel Transfer inside Fleet Manager → EVora Continuity first."
                    : isSender
                    ? custodyState === "approved"
                      ? "Step 3: Scan Order #1024 QR to release custody at Authorized Hub."
                      : "Release recorded. Switch driver above to EV-12 to scan receipt."
                    : custodyState === "released"
                    ? "Step 4: Scan Order #1024 QR to accept manifest ownership."
                    : custodyState === "approved"
                    ? "Waiting for EV-07 sender release scan first."
                    : "Custody accepted by EV-12. Order #1024 reassigned."}
                </p>
              </div>

              {approvedPlan === "relay" && (
                <>
                  <QrScanner
                    title={isSender ? "EV-07 Release Parcel QR" : "EV-12 Accept Parcel QR"}
                    helperText={`Plan Rev #${approvedRevision}. Stationary check required before submission.`}
                    expectedKind="parcel"
                    placeholder={CONTINUITY_PARCEL_CODE}
                    stationaryConfirmed={stationaryConfirmed}
                    onStationaryChange={setStationaryConfirmed}
                    disabled={custodyState === "transferred"}
                    onDetected={handleParcelQrDetected}
                    resetToken={`custody-${activeDriverId}-${custodyState}`}
                  />

                  <DemoLabel
                    code={CONTINUITY_PARCEL_CODE}
                    title="Order #1024 · Sealed Cargo QR"
                    subtitle="Use camera, upload image, or paste EVORA:ORDER-1024."
                    compact
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: PROFILE */}
      {activeTab === "profile" && (
        <div className="space-y-3.5">
          <section className="space-y-3 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#0F1F2B] text-white">
                <Truck className="h-5 w-5 text-[#3bd2c4]" />
              </div>
              <div>
                <div className="text-[15px] font-semibold text-[#142330]">
                  {matchedDriver?.name ?? driverVehicle.driver}
                </div>
                <div className="text-[12px] text-[#5b6b78]">
                  {matchedDriver?.driver_id ?? "DRV-101"} · {driverVehicle.vehicle_id}
                </div>
              </div>
            </div>

            {matchedDriver && (
              <div className="space-y-1.5 border-t border-[#e3e8ed] pt-3">
                <div className="text-[11px] font-semibold text-[#5b6b78]">Update Duty Status</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(["Working", "On Route", "On Break", "Duty Off"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={dutyBusy}
                      onClick={() => void handleDutyStatus(st)}
                      className={`min-h-[42px] rounded-[8px] border text-[12px] font-semibold ${
                        matchedDriver.duty_status === st
                          ? "border-[#08776D] bg-[#e8f6f5] text-[#08776D]"
                          : "border-[#e3e8ed] bg-[#f8fafc] text-[#5b6b78]"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <dl className="divide-y divide-[#e3e8ed] border-t border-[#e3e8ed] text-[12px]">
              <div className="flex justify-between py-2">
                <dt className="text-[#5b6b78]">Vehicle</dt>
                <dd className="font-semibold text-[#142330]">{driverVehicle.model}</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-[#5b6b78]">Connectors</dt>
                <dd className="font-semibold text-[#142330]">
                  {driverVehicle.supported_connectors.join(", ")}
                </dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-[#5b6b78]">SOH Status</dt>
                <dd className="font-medium text-[#92400e]">Scenario assumption (unmeasured)</dd>
              </div>
              <div className="flex justify-between py-2">
                <dt className="text-[#5b6b78]">Depot</dt>
                <dd className="font-medium text-[#142330]">{driverVehicle.depot_name}</dd>
              </div>
            </dl>
          </section>

          <section className="space-y-2 rounded-[10px] border border-[#e3e8ed] bg-white p-3.5">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#142330]">
              <ShieldCheck className="h-4 w-4 text-[#08776D]" />
              Local Demo Role Switch
            </div>
            <p className="text-[11px] text-[#5b6b78]">
              Demonstration role switcher only — no multi-user authentication enforced.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRoleMode("manager")}
                className="min-h-[44px] rounded-[8px] bg-[#08776D] text-[12px] font-semibold text-white"
              >
                Fleet Manager
              </button>
              <button
                type="button"
                onClick={() => setRoleMode("admin")}
                className="min-h-[44px] rounded-[8px] border border-[#ccd5de] bg-white text-[12px] font-semibold text-[#142330]"
              >
                Administrator
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

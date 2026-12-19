import { useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Filter,
  RefreshCw,
  ShieldCheck,
  Zap,
} from "lucide-react";
import {
  estimateChargingDurationMl,
  fetchChargers,
  fetchChargersAlongRoute,
  scheduleCharging,
} from "../api/charging";
import { extractApiError } from "../api/client";
import { NagpurMap } from "../components/NagpurMap";
import { ProvenanceBadge } from "../components/ProvenanceBadge";
import { useAppState } from "../context/AppStateContext";
import { sanitizeDecimalText, validateNumericField } from "../utils/numberInput";

type ChargingTab = "stations" | "schedule";

function formatIst(isoStr: string, fallback: string): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
}

export function ChargingPage() {
  const {
    vehicles,
    chargers,
    chargingSessions,
    setChargingSessions,
    setInspectedStationId,
    conflictResolvedToCs09,
    approveChargingConflictCs09,
    recoveryPlanApplied,
    ocmSourceNote,
    refreshHealthAndChargers,
  } = useAppState();

  const [tab, setTab] = useState<ChargingTab>("schedule");
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [showPreventiveModal, setShowPreventiveModal] = useState(false);

  // Live scheduling & estimation states
  const [schedulerLoading, setSchedulerLoading] = useState(false);
  const [schedulerResult, setSchedulerResult] = useState<any>(null);
  const [schedulerError, setSchedulerError] = useState<string | null>(null);
  const [durationEstMl, setDurationEstMl] = useState<any>(null);

  // Charging Stations string-backed filters
  const [connectorFilter, setConnectorFilter] = useState("all");
  const [minPowerStr, setMinPowerStr] = useState("0");
  const [powerFilterError, setPowerFilterError] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState("all");
  const [routeSearchLoading, setRouteSearchLoading] = useState(false);
  const [ocmLiveCount, setOcmLiveCount] = useState<number | null>(null);

  const minPowerNum = Number(minPowerStr) || 0;

  const filteredChargers = useMemo(() => {
    return chargers.filter((c) => {
      if (connectorFilter !== "all" && !c.connectors.some((x) => x.type === connectorFilter)) {
        return false;
      }
      if (minPowerNum > 0 && c.max_power_kw < minPowerNum) return false;
      if (roleFilter !== "all" && c.role_tag !== roleFilter) return false;
      return true;
    });
  }, [chargers, connectorFilter, minPowerNum, roleFilter]);

  const bayGroups = useMemo(() => {
    const groups = new Map<string, typeof chargingSessions>();
    for (const s of chargingSessions) {
      const label = s.slot_index < 0 ? "Unallocated Queue" : s.bay_label;
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(s);
    }
    return Array.from(groups.entries()).map(([key, sessions]) => ({ key, sessions }));
  }, [chargingSessions]);

  const handleResolveConflictAndSchedule = async () => {
    setSchedulerLoading(true);
    setSchedulerError(null);
    try {
      const catalog = chargers.slice(0, 4).map((c) => ({
        ...c,
        connectors: c.connectors.map((conn) => ({ ...conn, quantity: 1 })),
      }));

      const res = await scheduleCharging({
        station_catalog: catalog,
        turnaround_buffer_min: 5,
        charger_efficiency: 0.9,
        allow_backup_reassignment: true,
        jobs: [
          {
            job_id: "job-ev04",
            vehicle_id: "EV-04",
            route_id: "route-hingna-1",
            arrival_time: "2026-12-19T08:50:00Z",
            latest_departure_time: "2026-12-19T10:30:00Z",
            current_soc_pct: 40,
            target_soc_pct: 80,
            battery_capacity_kwh: 32,
            max_dc_power_kw: 50,
            supported_connectors: ["CCS2"],
            priority: 1,
            candidate_station_ids: ["CS-12", "CS-09", "CS-04"],
          },
          {
            job_id: "job-ev21",
            vehicle_id: "EV-21",
            route_id: "route-wardha-2",
            arrival_time: "2026-12-19T08:55:00Z",
            latest_departure_time: "2026-12-19T10:30:00Z",
            current_soc_pct: 48,
            target_soc_pct: 80,
            battery_capacity_kwh: 28,
            max_dc_power_kw: 45,
            supported_connectors: ["CCS2"],
            priority: 2,
            candidate_station_ids: ["CS-12", "CS-09"],
          },
          {
            job_id: "job-ev07",
            vehicle_id: "EV-07",
            route_id: "route-mihan-1",
            arrival_time: "2026-12-19T09:00:00Z",
            latest_departure_time: "2026-12-19T10:45:00Z",
            current_soc_pct: 31,
            target_soc_pct: 75,
            battery_capacity_kwh: 24,
            max_dc_power_kw: 30,
            supported_connectors: ["CCS2"],
            priority: 3,
            candidate_station_ids: ["CS-12", "CS-09", "CS-19"],
          },
        ],
      });
      setSchedulerResult(res);

      // Map exact backend timestamps & durations computed with 90% charging efficiency
      if (Array.isArray(res.scheduled_sessions) && res.scheduled_sessions.length) {
        const refMs = Date.parse("2026-12-19T08:45:00Z"); // 14:15 IST timeline anchor
        const mapped = res.scheduled_sessions.map((s: any, idx: number) => {
          const startMs = Date.parse(s.start_time);
          const offsetMin = Number.isFinite(startMs)
            ? Math.max(0, Math.round((startMs - refMs) / 60000))
            : idx * 8;
          return {
            job_id: s.job_id,
            vehicle_id: s.vehicle_id,
            route_id: s.route_id,
            station_id: s.station_id,
            station_name: s.station_name,
            connector_type: s.connector_type,
            slot_index: Number.isFinite(s.slot_index) ? s.slot_index : 0,
            bay_label: `${s.station_name} · Bay ${(s.slot_index ?? 0) === 0 ? "A" : "B"}`,
            start_label_ist: formatIst(s.start_time, "14:20"),
            end_label_ist: formatIst(s.end_time, "14:44"),
            start_time: s.start_time,
            end_time: s.end_time,
            start_offset_min: offsetMin,
            duration_min: Math.round(Number(s.duration_min)),
            energy_delivered_kwh: Number(Number(s.energy_delivered_kwh).toFixed(1)),
            estimated_end_soc_pct: s.estimated_end_soc_pct,
            effective_power_kw: s.effective_power_kw,
            was_delayed_min: Math.round(Number(s.was_delayed_min || 0)),
            used_backup_station: Boolean(s.used_backup_station),
            availability_source: s.availability_source,
            status_tag: s.used_backup_station
              ? ("Reassigned" as const)
              : s.was_delayed_min > 0
              ? ("Staggered" as const)
              : ("Scheduled" as const),
          };
        });
        setChargingSessions(mapped);
        approveChargingConflictCs09();
      }
    } catch (err) {
      setSchedulerError(extractApiError(err));
    } finally {
      setSchedulerLoading(false);
    }
  };

  const handleOpenPreventive = async () => {
    setShowPreventiveModal(true);
    try {
      const est = await estimateChargingDurationMl({
        required_energy_kwh: 6.5,
        charger_power_kw: 50,
        vehicle_max_charging_power_kw: 30,
        charging_efficiency: 0.9,
      });
      setDurationEstMl(est);
    } catch {
      // keep dialog open gracefully
    }
  };

  const handleRefreshStations = async () => {
    const vPow = validateNumericField(minPowerStr, { label: "Minimum power (kW)", min: 0, max: 500 });
    if (!vPow.valid) {
      setPowerFilterError(vPow.error);
      return;
    }
    setPowerFilterError(null);
    setRouteSearchLoading(true);
    try {
      const [ocmRes] = await Promise.all([
        fetchChargers({
          lat: 21.112,
          lon: 79.055,
          radius_km: 50,
          connectors: connectorFilter === "all" ? undefined : connectorFilter,
          min_power_kw: vPow.value > 0 ? vPow.value : undefined,
          limit: 25,
        }),
        fetchChargersAlongRoute({
          route_id: "ev07-mihan",
          geometry: {
            type: "LineString",
            coordinates: vehicles.find((v) => v.vehicle_id === "EV-07")?.route_coords ?? [
              [79.084, 21.1484],
              [79.037, 21.0385],
            ],
          },
          corridor_km: 15,
          include_road_detours: true,
          vehicle: {
            vehicle_id: "EV-07",
            battery_capacity_kwh: 24,
            max_dc_power_kw: 30,
            max_ac_power_kw: 7.4,
            supported_connectors: ["CCS2", "Type2"],
            current_soc_pct: 31,
            target_soc_pct: 60,
          },
        }),
      ]);
      setOcmLiveCount(ocmRes.meta.total_returned);
      await refreshHealthAndChargers();
    } catch (err) {
      setSchedulerError(extractApiError(err));
    } finally {
      setRouteSearchLoading(false);
    }
  };

  const activeSession =
    chargingSessions.find((s) => s.job_id === selectedSessionId) ?? chargingSessions[0];
  const hasConflict = chargingSessions.some((s) => s.slot_index < 0);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[29px] font-semibold leading-[36px] text-[var(--text-primary)]">
            Charging Stations &amp; Schedule
          </h1>
          <p className="mt-0.5 text-[13px] text-[var(--text-secondary)]">
            Coordinate multi-bay charging schedules, prevent bay overlaps, and inspect Nagpur station compatibility
          </p>
        </div>

        <button
          type="button"
          disabled={schedulerLoading}
          onClick={() => void handleResolveConflictAndSchedule()}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[6px] bg-[var(--brand-action)] px-3.5 text-[12px] font-semibold text-white transition-colors duration-150 hover:bg-[var(--brand-hover)] disabled:opacity-60 sm:min-h-[36px] sm:w-auto"
        >
          <Zap className="h-3.5 w-3.5" />
          {schedulerLoading
            ? "Resolving Conflicts…"
            : hasConflict
            ? "Resolve Conflict & Optimize Bays"
            : "Re-Optimize Charging Schedule"}
        </button>
      </div>

      {/* 2 Clean Tabs: Charging Stations | Charging Schedule */}
      <div className="flex gap-1 border-b border-[var(--border-subtle)]">
        {[
          { id: "stations", label: "Charging Stations" },
          { id: "schedule", label: "Charging Schedule" },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as ChargingTab)}
            className={`min-h-[44px] px-4 py-2 text-[13px] font-medium transition-colors duration-150 sm:min-h-0 sm:py-2.5 ${
              tab === t.id
                ? "border-b-2 border-[var(--brand-action)] font-semibold text-[var(--brand-action)]"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: CHARGING STATIONS */}
      {tab === "stations" && (
        <div className="space-y-3">
          {/* Station Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)]">
                <Filter className="h-3.5 w-3.5" /> Filters:
              </span>
              <select
                value={connectorFilter}
                onChange={(e) => setConnectorFilter(e.target.value)}
                className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 sm:min-h-[34px]"
              >
                <option value="all">All Connectors</option>
                <option value="CCS2">CCS2 (DC Fast)</option>
                <option value="Type2">Type2 (AC)</option>
                <option value="CHAdeMO">CHAdeMO</option>
              </select>
              <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                Min kW
                <input
                  type="text"
                  inputMode="decimal"
                  value={minPowerStr}
                  onChange={(e) => {
                    setMinPowerStr(sanitizeDecimalText(e.target.value));
                    setPowerFilterError(null);
                  }}
                  className="min-h-[44px] w-16 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2 font-medium sm:min-h-[34px]"
                />
              </label>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="min-h-[44px] rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] px-2.5 sm:min-h-[34px]"
              >
                <option value="all">All Roles</option>
                <option value="Primary">Primary</option>
                <option value="Backup">Backup</option>
                <option value="Nearby">Open Charge Map POI</option>
              </select>
              {powerFilterError && (
                <span className="text-[11px] text-[var(--status-critical-text)]">{powerFilterError}</span>
              )}
            </div>

            <button
              type="button"
              disabled={routeSearchLoading}
              onClick={() => void handleRefreshStations()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[6px] border border-[var(--brand-action)] bg-[var(--brand-selected)] px-3 text-[12px] font-semibold text-[var(--brand-action)] sm:min-h-[34px]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${routeSearchLoading ? "animate-spin" : ""}`} />
              {routeSearchLoading ? "Fetching Stations…" : "Refresh Nagpur Stations"}
            </button>
          </div>

          <div className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 text-[12px]">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
              <span className="text-[var(--text-secondary)]">
                {ocmLiveCount != null
                  ? `Showing ${filteredChargers.length} stations (${ocmLiveCount} regional Open Charge Map listings).`
                  : `${ocmSourceNote}.`}
              </span>
              <ProvenanceBadge source="Listed" compact />
            </div>
            <NagpurMap
              vehicles={vehicles.filter((v) => v.vehicle_id === "EV-07")}
              chargers={filteredChargers}
              stationLabelMode="name"
              onSelectStation={(id) => setInspectedStationId(id)}
              heightClassName="h-[310px]"
            />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {filteredChargers.map((ch) => (
              <div
                key={ch.id}
                onClick={() => setInspectedStationId(ch.id)}
                className="cursor-pointer rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3.5 hover:border-[var(--brand-action)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                        {ch.name}
                      </span>
                      {ch.role_tag && (
                        <span className="rounded bg-[var(--brand-selected)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-action)]">
                          {ch.role_tag}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                      {ch.operator} · {ch.address ?? `${ch.location.lat.toFixed(4)}, ${ch.location.lon.toFixed(4)}`}
                    </div>
                  </div>
                  <span className="shrink-0 whitespace-nowrap rounded bg-[var(--status-warning-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-warning-text)]">
                    {ch.availability_source === "ocpi_live" ? "Live Verified" : "Availability Unknown"}
                  </span>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-4 border-t border-[var(--border-subtle)] pt-2 text-[11px] text-[var(--text-secondary)]">
                  <span>
                    Max Power: <strong>{ch.max_power_kw} kW</strong>
                  </span>
                  <span>
                    Connectors: <strong>{ch.connectors.map((c) => c.type).join(", ")}</strong>
                  </span>
                  <span>
                    Status:{" "}
                    <strong className="capitalize">
                      {ch.is_offline_simulated ? "Simulated Offline" : ch.operational_status}
                    </strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: CHARGING SCHEDULE */}
      {tab === "schedule" && (
        <div className="grid min-w-0 gap-4 lg:grid-cols-12">
          <div className="min-w-0 space-y-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[17px] font-semibold">Multi-Bay Charging Schedule</h2>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Bay assignments calculated with 90% charging efficiency and automatic conflict prevention
                </p>
              </div>
              <ProvenanceBadge source="Estimated Charging" compact />
            </div>

            {recoveryPlanApplied && (
              <div className="flex items-center gap-2 rounded-[6px] border border-teal-200 bg-[var(--brand-selected)] p-2.5 text-[12px]">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--brand-action)]" />
                <span>
                  Updated outage recovery charging schedule applied locally from Resilience Lab.
                </span>
              </div>
            )}

            {/* Mobile Stacked Session Cards (<md) — 0px horizontal overflow */}
            <div className="space-y-2 md:hidden">
              {chargingSessions.map((s) => (
                <button
                  key={`m-${s.job_id}`}
                  type="button"
                  onClick={() => setSelectedSessionId(s.job_id)}
                  className={`w-full rounded-[8px] border p-3 text-left transition-colors ${
                    s.job_id === activeSession?.job_id
                      ? "border-[var(--brand-action)] bg-[var(--brand-selected)]"
                      : "border-[var(--border-subtle)] bg-[var(--surface-secondary)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {s.vehicle_id} · {s.bay_label}
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-[5px] px-2 py-0.5 text-[11px] font-semibold ${
                        s.slot_index < 0
                          ? "bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]"
                          : "bg-white text-[var(--brand-action)]"
                      }`}
                    >
                      {s.status_tag}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)] tabular-nums">
                    <span>Window: <strong>{s.start_label_ist}–{s.end_label_ist}</strong></span>
                    <span><strong>{s.energy_delivered_kwh} kWh</strong> @ {s.effective_power_kw} kW</span>
                    <span>Est: <strong>{s.duration_min} min</strong></span>
                  </div>
                </button>
              ))}
            </div>

            {/* Desktop Timeline View */}
            <div className="hidden space-y-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 md:block">
              {bayGroups.map((g) => (
                <div key={g.key} className="grid grid-cols-12 items-center gap-2">
                  <div className="col-span-4 truncate text-[12px] font-semibold text-[var(--text-primary)]">
                    {g.key}
                  </div>
                  <div className="relative col-span-8 h-9 rounded bg-white p-1 border border-[var(--border-subtle)]">
                    {g.sessions.map((s) => {
                      const leftPct = Math.min(72, Math.max(2, (s.start_offset_min / 65) * 100));
                      const widthPct = Math.max(22, Math.min(96 - leftPct, (s.duration_min / 65) * 100));
                      return (
                        <button
                          key={s.job_id}
                          type="button"
                          onClick={() => setSelectedSessionId(s.job_id)}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          className={`absolute top-1 bottom-1 flex items-center justify-between truncate rounded px-2 text-[11px] font-semibold ${
                            s.slot_index < 0
                              ? "border border-[var(--status-warning)] bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]"
                              : "bg-[var(--brand-selected)] text-[var(--brand-action)] border border-[var(--brand-action)]/40"
                          }`}
                        >
                          <span className="truncate">{s.vehicle_id}</span>
                          <span className="text-[10px] opacity-85">{s.duration_min}m</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {schedulerResult && (
              <div className="rounded-[6px] border border-teal-200 bg-[var(--brand-selected)] p-2.5 text-[12px] text-[var(--text-primary)]">
                <strong>Conflicts prevented: {schedulerResult.conflicts_prevented}.</strong>{" "}
                {schedulerResult.conflict_notes?.join(" · ")}
              </div>
            )}

            {schedulerError && (
              <div className="rounded-[6px] bg-[var(--status-critical-surface)] p-2.5 text-[12px] text-[var(--status-critical-text)]">
                {schedulerError}
              </div>
            )}

            {/* Desktop Sessions Table with Fixed Efficiency Duration */}
            <div className="hidden min-w-0 overflow-x-auto rounded-[6px] border border-[var(--border-subtle)] md:block">
              <table className="w-full min-w-[560px] border-collapse text-left text-[12px]">
                <thead>
                  <tr className="bg-[var(--surface-secondary)] text-[11px] font-semibold text-[var(--text-secondary)]">
                    <th className="px-3 py-2">Vehicle</th>
                    <th className="px-3 py-2">Station &amp; Bay</th>
                    <th className="px-3 py-2">Window (IST)</th>
                    <th className="px-3 py-2">Energy / Power</th>
                    <th className="px-3 py-2">Est. Duration</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] tabular-nums">
                  {chargingSessions.map((s) => (
                    <tr
                      key={s.job_id}
                      onClick={() => setSelectedSessionId(s.job_id)}
                      className="cursor-pointer hover:bg-[var(--surface-secondary)]"
                    >
                      <td className="px-3 py-2 font-semibold">{s.vehicle_id}</td>
                      <td className="px-3 py-2">{s.bay_label}</td>
                      <td className="px-3 py-2">
                        {s.start_label_ist} – {s.end_label_ist}
                      </td>
                      <td className="px-3 py-2">
                        {s.energy_delivered_kwh} kWh · {s.effective_power_kw} kW
                      </td>
                      <td className="px-3 py-2 font-medium">{s.duration_min} min</td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded-[5px] px-2 py-0.5 text-[11px] font-semibold ${
                            s.slot_index < 0
                              ? "bg-[var(--status-warning-surface)] text-[var(--status-warning-text)]"
                              : "bg-[var(--brand-selected)] text-[var(--brand-action)]"
                          }`}
                        >
                          {s.status_tag}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right Conflict Resolution & Preventive Recommendation */}
          <div className="min-w-0 space-y-3 lg:col-span-4">
            <div className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[17px] font-semibold">Charging Conflict</h3>
                <ShieldCheck className="h-4 w-4 text-[var(--brand-action)]" />
              </div>
              <p className="text-[12px] text-[var(--text-secondary)]">
                {conflictResolvedToCs09 || !hasConflict
                  ? "Bay overlap cleared across active charging hubs with 5 min turnaround buffer."
                  : "EV-07 (14:30 IST) conflicts with existing bay reservations. Resolve automatically using backup compatible stations."}
              </p>
              <button
                type="button"
                disabled={schedulerLoading}
                onClick={() => void handleResolveConflictAndSchedule()}
                className="min-h-[44px] w-full rounded-[6px] bg-[var(--brand-action)] text-[12px] font-semibold text-white transition-colors duration-150 hover:bg-[var(--brand-hover)] sm:min-h-[36px]"
              >
                {hasConflict ? "Resolve Conflict" : "Re-Check Schedule Conflicts"}
              </button>
            </div>

            <div className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
              <h3 className="text-[17px] font-semibold">Preventive Charging</h3>
              <p className="text-[12px] text-[var(--text-secondary)]">
                A short pre-departure charge (+6.5 kWh) prevents reserve-floor breach on outbound corridors with minimal delay.
              </p>
              <button
                type="button"
                onClick={() => void handleOpenPreventive()}
                className="min-h-[44px] w-full rounded-[6px] border border-[var(--border-strong)] bg-white text-[12px] font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:bg-[var(--surface-secondary)] sm:min-h-[36px]"
              >
                Calculate Pre-Departure Top-Up
              </button>
            </div>

            {activeSession && (
              <div className="space-y-1.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 text-[12px]">
                <div className="font-semibold text-[var(--text-primary)]">
                  Selected Session · {activeSession.vehicle_id}
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Station &amp; Bay</span>
                  <span className="font-medium">{activeSession.bay_label}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Duration</span>
                  <span className="font-medium tabular-nums">
                    {activeSession.duration_min} min (at 90% eff.)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Target End SOC</span>
                  <span className="font-medium tabular-nums">{activeSession.estimated_end_soc_pct}%</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Preventive Charging Duration Modal */}
      {showPreventiveModal && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setShowPreventiveModal(false)}
        >
          <div
            className="w-full max-w-[420px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[18px] font-semibold">Pre-Departure Preventive Charge</h3>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
              Adding 6.5 kWh before dispatch keeps EV-07 above its 10% safety floor without needing an emergency mid-route detour.
            </p>
            {durationEstMl && (
              <div className="mt-3 space-y-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3 text-[12px]">
                <div className="flex items-center justify-between font-semibold text-[var(--brand-action)]">
                  <span className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5" /> Estimated Duration
                  </span>
                  <span>{durationEstMl.estimated_charging_time_minutes} min</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Battery Energy Delivered</span>
                  <span>{durationEstMl.battery_energy_needed_kwh} kWh</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Grid Draw (90% efficiency)</span>
                  <span>{durationEstMl.grid_energy_required_kwh} kWh</span>
                </div>
              </div>
            )}
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowPreventiveModal(false)}
                className="h-9 rounded-[6px] bg-[var(--brand-action)] px-4 text-[12px] font-semibold text-white"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

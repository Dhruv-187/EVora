import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  fetchChargingTimeline,
  fetchCostComparison,
  fetchFleetSummary,
  fetchPredictionAccuracy,
  type AnalyticsDataSource,
  type ChargingTimelineResponse,
  type ChargingTimelineSlot,
  type CostComparisonResponse,
  type FleetSummaryResponse,
  type PredictionAccuracyResponse,
} from "../../api/analytics";
import { extractApiError } from "../../api/client";
import { ErrorState } from "../ui/ErrorState";

const COLOR_EVORA = "#059669";
const COLOR_ACTUAL = "#2563eb";
const COLOR_BASELINE = "#f97316";
const COLOR_NEUTRAL = "#64748b";

const VEHICLE_COLORS: Record<string, string> = {
  "EV-01": "#2563eb",
  "EV-04": "#059669",
  "EV-07": "#d97706",
  "EV-12": "#7c3aed",
  "EV-16": "#0891b2",
};

function DataSourceBadge({ source }: { source: AnalyticsDataSource }) {
  const isModel = source === "model_output";
  return (
    <span
      className={`inline-flex items-center rounded-[6px] border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${
        isModel
          ? "border-[#a7f3d0] bg-[#ecfdf5] text-[#047857]"
          : "border-[#b5e4e1] bg-[#e8f6f5] text-[#087f7b]"
      }`}
    >
      {isModel ? "Model output" : "Simulated"}
    </span>
  );
}

function ChartCard({
  title,
  takeaway,
  dataSource,
  badgeExtra,
  children,
}: {
  title: string;
  takeaway: string;
  dataSource: AnalyticsDataSource;
  badgeExtra?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col justify-between rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">{title}</h3>
          <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{takeaway}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {badgeExtra}
          <DataSourceBadge source={dataSource} />
        </div>
      </div>
      <div className="w-full">{children}</div>
    </div>
  );
}

function formatHourTick(h: number) {
  return `${String(Math.floor(h)).padStart(2, "0")}:00`;
}

export function PastTripsAnalyticsSection() {
  const [vehicleFilter, setVehicleFilter] = useState<string>("ALL");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [timelineDate, setTimelineDate] = useState<string>("");

  const [accuracy, setAccuracy] = useState<PredictionAccuracyResponse | null>(null);
  const [fleetSummary, setFleetSummary] = useState<FleetSummaryResponse | null>(null);
  const [timeline, setTimeline] = useState<ChargingTimelineResponse | null>(null);
  const [costComparison, setCostComparison] = useState<CostComparisonResponse | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<ChargingTimelineSlot | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = {
        vehicle_id: vehicleFilter,
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        timeline_date: timelineDate || undefined,
      };
      const [accRes, fleetRes, timeRes, costRes] = await Promise.all([
        fetchPredictionAccuracy(params),
        fetchFleetSummary(params),
        fetchChargingTimeline(params),
        fetchCostComparison(params),
      ]);
      setAccuracy(accRes);
      setFleetSummary(fleetRes);
      setTimeline(timeRes);
      setCostComparison(costRes);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [vehicleFilter, startDate, endDate, timelineDate]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const dataSource: AnalyticsDataSource = accuracy?.data_source ?? "simulated";
  // Ensure accuracy charts strictly render held-out test split trips (outliers preserved)
  const testTrips = useMemo(
    () => (accuracy?.trips ?? []).filter((t) => t.split === "test"),
    [accuracy]
  );

  // 1. Scatter axis max (shared domain on X & Y so y=x diagonal is 45 deg)
  const scatterMax = useMemo(() => {
    if (!testTrips.length) return 25;
    const maxVal = Math.max(
      ...testTrips.map((t) => Math.max(t.actual_kwh, t.predicted_kwh))
    );
    return Math.ceil(maxVal * 1.1);
  }, [testTrips]);

  // 3. Error distribution histogram bins (predicted - actual, in kWh) computed on frontend
  const errorHistogram = useMemo(() => {
    if (!testTrips.length) return [];
    const errors = testTrips.map((t) => t.predicted_kwh - t.actual_kwh);
    const minErr = Math.min(...errors);
    const maxErr = Math.max(...errors);
    const binCount = 11;
    const span = Math.max(0.5, maxErr - minErr);
    const step = span / binCount;
    const bins = Array.from({ length: binCount }, (_, idx) => {
      const lo = minErr + idx * step;
      const hi = lo + step;
      const mid = (lo + hi) / 2;
      return {
        label: `${mid >= 0 ? "+" : ""}${mid.toFixed(2)}`,
        rangeLabel: `${lo.toFixed(2)} to ${hi.toFixed(2)} kWh`,
        count: 0,
        mid,
      };
    });
    for (const err of errors) {
      const idx = Math.min(binCount - 1, Math.max(0, Math.floor((err - minErr) / step)));
      bins[idx].count += 1;
    }
    return bins;
  }, [testTrips]);

  // 4. EVora vs Fixed-Range bar data
  const comparisonBarData = useMemo(() => {
    if (!accuracy) return [];
    return [
      {
        metric: "MAE (kWh)",
        evora: accuracy.metrics.evora.mae_kwh,
        fixed: accuracy.metrics.fixed_range.mae_kwh,
      },
      {
        metric: "MAPE (%)",
        evora: accuracy.metrics.evora.mape_percent,
        fixed: accuracy.metrics.fixed_range.mape_percent,
      },
    ];
  }, [accuracy]);

  // 6. Battery SoC timeline pivoted by trip date/index per vehicle
  const socChartData = useMemo(() => {
    const timelineRows = fleetSummary?.soc_timeline ?? [];
    const byKey = new Map<string, Record<string, string | number>>();
    for (const row of timelineRows) {
      const key = `${row.date} (${row.trip_id})`;
      if (!byKey.has(key)) {
        byKey.set(key, { label: row.date.slice(5), fullLabel: key });
      }
      byKey.get(key)![row.vehicle_id] = row.end_soc;
    }
    return [...byKey.values()];
  }, [fleetSummary]);

  const activeVehiclesInSoc = useMemo(() => {
    const ids = new Set<string>();
    for (const row of fleetSummary?.soc_timeline ?? []) ids.add(row.vehicle_id);
    return [...ids].sort();
  }, [fleetSummary]);

  // 7. Charger Gantt rows
  const chargerIds = useMemo(() => {
    const defaults = ["CS-04", "CS-09", "CS-12", "CS-19"];
    const fromSlots = (timeline?.slots ?? []).map((s) => s.charger_id);
    return [...new Set([...defaults, ...fromSlots])].sort();
  }, [timeline]);

  // 8. Naive vs Optimized cost & wait data
  const costWaitData = useMemo(() => {
    if (!costComparison) return [];
    return [
      {
        metric: "Energy Cost (₹)",
        naiveCost: costComparison.naive.energy_cost,
        optCost: costComparison.optimized.energy_cost,
      },
      {
        metric: "Avg Wait (min)",
        naiveWait: costComparison.naive.avg_charger_wait_min,
        optWait: costComparison.optimized.avg_charger_wait_min,
      },
    ];
  }, [costComparison]);

  // 9. Peak vs Off-peak donut data
  const tariffDonutData = useMemo(() => {
    const ts = fleetSummary?.tariff_summary;
    if (!ts) return [];
    return [
      { name: "Off-peak", value: ts.offpeak_kwh, share: ts.offpeak_share_percent, fill: COLOR_EVORA },
      { name: "Peak", value: ts.peak_kwh, share: ts.peak_share_percent, fill: COLOR_BASELINE },
    ];
  }, [fleetSummary]);

  // 10. Error vs Temperature bands
  const tempErrorData = useMemo(() => {
    const bands = [
      { label: "Cold (<8°C)", min: -Infinity, max: 8 },
      { label: "Cool (8–18°C)", min: 8, max: 18 },
      { label: "Mild (18–32°C)", min: 18, max: 32 },
      { label: "Hot (>32°C)", min: 32, max: Infinity },
    ];
    return bands.map((b) => {
      const sub = testTrips.filter((t) => t.temperature_c >= b.min && t.temperature_c < b.max);
      if (!sub.length) {
        return { band: b.label, evoraMae: 0, fixedMae: 0, evoraMax: 0, count: 0 };
      }
      const evoraErrs = sub.map((t) => Math.abs(t.predicted_kwh - t.actual_kwh));
      const fixedErrs = sub.map((t) => Math.abs(t.fixed_range_predicted_kwh - t.actual_kwh));
      return {
        band: b.label,
        evoraMae: Number((evoraErrs.reduce((a, c) => a + c, 0) / sub.length).toFixed(3)),
        fixedMae: Number((fixedErrs.reduce((a, c) => a + c, 0) / sub.length).toFixed(3)),
        evoraMax: Number(Math.max(...evoraErrs).toFixed(3)),
        count: sub.length,
      };
    });
  }, [testTrips]);

  // 11. Prediction confidence band (predicted +/- error_margin_kwh with actual overlay)
  const confidenceBandData = useMemo(() => {
    return testTrips.map((t) => {
      const low = Number(Math.max(0, t.predicted_kwh - t.error_margin_kwh).toFixed(3));
      const high = Number((t.predicted_kwh + t.error_margin_kwh).toFixed(3));
      return {
        trip_id: t.trip_id,
        dateLabel: `${t.date.slice(5)}`,
        actual_kwh: t.actual_kwh,
        predicted_kwh: t.predicted_kwh,
        band_base: low,
        band_span: Number((high - low).toFixed(3)),
        band_low: low,
        band_high: high,
      };
    });
  }, [testTrips]);

  const evoraMape = accuracy?.metrics.evora.mape_percent ?? 0;
  const fixedMape = accuracy?.metrics.fixed_range.mape_percent ?? 0;
  const improvementPct = accuracy?.metrics.improvement_percent ?? 0;
  const availableVehicles = accuracy?.available_vehicles ?? [];
  const minBound = accuracy?.date_bounds.min_date ?? "";
  const maxBound = accuracy?.date_bounds.max_date ?? "";

  return (
    <div className="space-y-5">
      {/* Global Filter Bar */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
            Vehicle Filter
            <select
              aria-label="Vehicle Filter"
              value={vehicleFilter}
              onChange={(e) => setVehicleFilter(e.target.value)}
              className="mt-1 block h-9 min-w-[150px] rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
            >
              <option value="ALL">All Vehicles ({availableVehicles.length || 5})</option>
              {availableVehicles.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
            From Date
            <input
              aria-label="From Date"
              type="date"
              value={startDate}
              min={minBound || undefined}
              max={endDate || maxBound || undefined}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 block h-9 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
            />
          </label>

          <label className="block text-[11px] font-semibold text-[var(--text-secondary)]">
            To Date
            <input
              aria-label="To Date"
              type="date"
              value={endDate}
              min={startDate || minBound || undefined}
              max={maxBound || undefined}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 block h-9 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[12px] font-medium text-[var(--text-primary)]"
            />
          </label>

          {(vehicleFilter !== "ALL" || startDate || endDate || timelineDate) && (
            <button
              type="button"
              onClick={() => {
                setVehicleFilter("ALL");
                setStartDate("");
                setEndDate("");
                setTimelineDate("");
              }}
              className="h-9 rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-secondary)] px-3 text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Reset Filters
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
          <span>
            Held-out test trips: <strong className="text-[var(--text-primary)]">{testTrips.length}</strong> · All fleet trips:{" "}
            <strong className="text-[var(--text-primary)]">{fleetSummary?.total_trips ?? 0}</strong>
          </span>
          <DataSourceBadge source={dataSource} />
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-white px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <ErrorState
          title="Unable to load trip analytics"
          message={error}
          onRetry={() => void loadAll()}
        />
      )}

      {loading && !accuracy ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {[1, 2, 3].map((k) => (
            <div
              key={k}
              className="h-[320px] animate-pulse rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4"
            />
          ))}
        </div>
      ) : (
        <>
          {/* ================= KEY RESULTS ROW (Graphs 1, 4, 8) ================= */}
          <section aria-label="Key Results" className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                Key Results (Held-Out Test Split &amp; Operations Impact)
              </h2>
              <span className="text-[11px] text-[var(--text-secondary)]">
                EVora = Green · Actual = Blue · Fixed-range / Naive = Orange
              </span>
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              {/* GRAPH 1: Actual vs Predicted Scatter */}
              <ChartCard
                title="1. Actual vs Predicted Energy (Test Trips)"
                takeaway={`EVora is within ${evoraMape}% MAPE across ${testTrips.length} held-out test trips (outliers shown).`}
                dataSource={dataSource}
              >
                <div className="mb-2 grid grid-cols-3 gap-2 text-center text-[11px] tabular-nums">
                  <div className="rounded bg-[var(--surface-secondary)] px-2 py-1">
                    <div className="text-[var(--text-secondary)]">MAE</div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      {accuracy?.metrics.evora.mae_kwh.toFixed(3)} kWh
                    </div>
                  </div>
                  <div className="rounded bg-[var(--surface-secondary)] px-2 py-1">
                    <div className="text-[var(--text-secondary)]">MAPE</div>
                    <div className="font-semibold text-[#059669]">
                      {accuracy?.metrics.evora.mape_percent.toFixed(2)}%
                    </div>
                  </div>
                  <div className="rounded bg-[var(--surface-secondary)] px-2 py-1">
                    <div className="text-[var(--text-secondary)]">R²</div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      {accuracy?.metrics.evora.r2.toFixed(3)}
                    </div>
                  </div>
                </div>
                <div className="h-[235px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                      <XAxis
                        type="number"
                        dataKey="actual_kwh"
                        name="Actual"
                        unit=" kWh"
                        domain={[0, scatterMax]}
                        tick={{ fontSize: 10 }}
                        label={{ value: "Actual (kWh)", position: "insideBottom", offset: -8, fontSize: 10 }}
                      />
                      <YAxis
                        type="number"
                        dataKey="predicted_kwh"
                        name="EVora Predicted"
                        unit=" kWh"
                        domain={[0, scatterMax]}
                        tick={{ fontSize: 10 }}
                        label={{ value: "Predicted (kWh)", angle: -90, position: "insideLeft", fontSize: 10 }}
                      />
                      <Tooltip
                        cursor={{ strokeDasharray: "3 3" }}
                        formatter={(val: any, name: any) => [`${Number(val).toFixed(2)} kWh`, name]}
                      />
                      <ReferenceLine
                        segment={[
                          { x: 0, y: 0 },
                          { x: scatterMax, y: scatterMax },
                        ]}
                        stroke={COLOR_NEUTRAL}
                        strokeDasharray="5 5"
                        ifOverflow="extendDomain"
                      />
                      <Scatter name="EVora Predicted (kWh)" data={testTrips} fill={COLOR_EVORA} />
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>

              {/* GRAPH 4: EVora vs Fixed-Range Bar Chart */}
              <ChartCard
                title="4. EVora vs Fixed-Range Error"
                takeaway={`EVora is ${improvementPct}% more accurate than the fixed-range baseline (${evoraMape}% vs ${fixedMape}% MAPE).`}
                dataSource={dataSource}
                badgeExtra={
                  <span className="rounded-[6px] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-semibold text-[#047857]">
                    {improvementPct}% more accurate
                  </span>
                }
              >
                <div className="h-[285px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={comparisonBarData} margin={{ top: 12, right: 12, bottom: 8, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                      <XAxis dataKey="metric" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 10 }} label={{ value: "Error (kWh / %)", angle: -90, position: "insideLeft", fontSize: 10 }} />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar dataKey="evora" name="EVora Model" fill={COLOR_EVORA} radius={[4, 4, 0, 0]} />
                      <Bar dataKey="fixed" name="Fixed-Range Baseline" fill={COLOR_BASELINE} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>

              {/* GRAPH 8: Naive vs Optimized Grouped Bar */}
              <ChartCard
                title="8. Naive vs Optimized Cost & Wait"
                takeaway={
                  costComparison
                    ? `Saves ₹${costComparison.savings.cost_saved_inr.toLocaleString("en-IN")} and ${costComparison.savings.wait_saved_min} min avg charger wait.`
                    : "Comparing unscheduled peak charging vs EVora conflict-free scheduling."
                }
                dataSource={costComparison?.data_source ?? dataSource}
              >
                <div className="h-[285px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={costWaitData} margin={{ top: 12, right: 8, bottom: 8, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                      <XAxis dataKey="metric" tick={{ fontSize: 11 }} />
                      <YAxis
                        yAxisId="cost"
                        tick={{ fontSize: 10 }}
                        label={{ value: "Cost (₹)", angle: -90, position: "insideLeft", fontSize: 10 }}
                      />
                      <YAxis
                        yAxisId="wait"
                        orientation="right"
                        tick={{ fontSize: 10 }}
                        label={{ value: "Wait (min)", angle: 90, position: "insideRight", fontSize: 10 }}
                      />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Bar yAxisId="cost" dataKey="naiveCost" name="Naive Cost (₹)" fill={COLOR_BASELINE} radius={[4, 4, 0, 0]} />
                      <Bar yAxisId="cost" dataKey="optCost" name="EVora Optimized Cost (₹)" fill={COLOR_EVORA} radius={[4, 4, 0, 0]} />
                      <Bar yAxisId="wait" dataKey="naiveWait" name="Naive Wait (min)" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                      <Bar yAxisId="wait" dataKey="optWait" name="EVora Wait (min)" fill="#10b981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>
            </div>
          </section>

          {/* ================= MODEL ACCURACY (Graphs 2, 3) ================= */}
          <section aria-label="Model Accuracy" className="space-y-2">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Model Accuracy (Held-Out Test Split)
            </h2>
            <div className="grid gap-4 lg:grid-cols-12">
              {/* GRAPH 2: Actual vs Predicted Line Chart */}
              <div className="lg:col-span-7">
                <ChartCard
                  title="2. Actual vs Predicted Energy by Trip Date"
                  takeaway="EVora closely tracks trip-by-trip consumption spikes across heavy loads and varying speeds."
                  dataSource={dataSource}
                >
                  <div className="h-[240px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={testTrips} margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                        <XAxis
                          dataKey="date"
                          tickFormatter={(d) => String(d).slice(5)}
                          tick={{ fontSize: 10 }}
                          label={{ value: "Trip Date", position: "insideBottom", offset: -8, fontSize: 10 }}
                        />
                        <YAxis
                          tick={{ fontSize: 10 }}
                          unit=" kWh"
                          label={{ value: "Energy (kWh)", angle: -90, position: "insideLeft", fontSize: 10 }}
                        />
                        <Tooltip
                          labelFormatter={(label, payload) => {
                            const row = payload?.[0]?.payload;
                            return row ? `${row.trip_id} · ${row.vehicle_id} (${row.date})` : String(label);
                          }}
                          formatter={(val: any, name: any) => [`${Number(val).toFixed(2)} kWh`, name]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Line
                          type="monotone"
                          dataKey="actual_kwh"
                          name="Actual (kWh)"
                          stroke={COLOR_ACTUAL}
                          strokeWidth={1.8}
                          dot={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="predicted_kwh"
                          name="EVora Predicted (kWh)"
                          stroke={COLOR_EVORA}
                          strokeWidth={1.8}
                          dot={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </ChartCard>
              </div>

              {/* GRAPH 3: Error Distribution Histogram */}
              <div className="lg:col-span-5">
                <ChartCard
                  title="3. Prediction Error Distribution (Predicted − Actual)"
                  takeaway="Errors center tightly near 0 kWh, with extreme-weather outliers explicitly retained."
                  dataSource={dataSource}
                >
                  <div className="h-[240px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={errorHistogram} margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                        <XAxis
                          dataKey="label"
                          tick={{ fontSize: 10 }}
                          label={{ value: "Error (kWh)", position: "insideBottom", offset: -8, fontSize: 10 }}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fontSize: 10 }}
                          label={{ value: "Trips", angle: -90, position: "insideLeft", fontSize: 10 }}
                        />
                        <Tooltip
                          formatter={(val: any) => [`${val} trips`, "Count"]}
                          labelFormatter={(_, payload) => payload?.[0]?.payload?.rangeLabel ?? ""}
                        />
                        <Bar dataKey="count" name="Trip Count" fill={COLOR_EVORA} radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </ChartCard>
              </div>
            </div>
          </section>

          {/* ================= FLEET OPERATIONS (Graphs 5, 6, 7, 9) ================= */}
          <section aria-label="Fleet Operations" className="space-y-2">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Fleet Operations &amp; Charging Schedule
            </h2>
            <div className="grid gap-4 lg:grid-cols-12">
              {/* GRAPH 5: Energy per Vehicle */}
              <div className="lg:col-span-5">
                <ChartCard
                  title="5. Energy Consumed per Vehicle"
                  takeaway="Total kWh delivered per EV with route efficiency (kWh/km) in tooltips."
                  dataSource={fleetSummary?.data_source ?? dataSource}
                >
                  <div className="h-[230px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={fleetSummary?.vehicles ?? []}
                        margin={{ top: 8, right: 12, bottom: 12, left: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                        <XAxis dataKey="vehicle_id" tick={{ fontSize: 11 }} />
                        <YAxis
                          tick={{ fontSize: 10 }}
                          unit=" kWh"
                          label={{ value: "Total (kWh)", angle: -90, position: "insideLeft", fontSize: 10 }}
                        />
                        <Tooltip
                          formatter={(val: any, _name: any, props: any) => [
                            `${Number(val).toFixed(1)} kWh (${props.payload.kwh_per_km} kWh/km · ${props.payload.trip_count} trips)`,
                            "Total Energy",
                          ]}
                        />
                        <Bar dataKey="total_kwh" name="Total Energy (kWh)" fill={COLOR_ACTUAL} radius={[4, 4, 0, 0]}>
                          {(fleetSummary?.vehicles ?? []).map((v) => (
                            <Cell key={v.vehicle_id} fill={VEHICLE_COLORS[v.vehicle_id] ?? COLOR_ACTUAL} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </ChartCard>
              </div>

              {/* GRAPH 6: Battery SoC Timeline per Vehicle */}
              <div className="lg:col-span-7">
                <ChartCard
                  title="6. Battery SoC Timeline per Vehicle"
                  takeaway="Trip-end SoC stays predominantly above the shaded 20% safety reserve floor."
                  dataSource={fleetSummary?.data_source ?? dataSource}
                >
                  <div className="h-[230px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={socChartData} margin={{ top: 8, right: 12, bottom: 12, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                        <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                        <YAxis
                          domain={[0, 100]}
                          tick={{ fontSize: 10 }}
                          unit="%"
                          label={{ value: "SoC (%)", angle: -90, position: "insideLeft", fontSize: 10 }}
                        />
                        <ReferenceArea y1={0} y2={20} fill="#fee2e2" fillOpacity={0.75} />
                        <ReferenceLine y={20} stroke="#dc2626" strokeDasharray="4 4" />
                        <Tooltip
                          labelFormatter={(_, payload) => payload?.[0]?.payload?.fullLabel ?? ""}
                          formatter={(val: any, name: any) => [`${Number(val).toFixed(1)}%`, name]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        {activeVehiclesInSoc.map((vid) => (
                          <Line
                            key={vid}
                            type="monotone"
                            dataKey={vid}
                            name={vid}
                            stroke={VEHICLE_COLORS[vid] ?? COLOR_EVORA}
                            strokeWidth={1.6}
                            dot={false}
                            connectNulls
                          />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </ChartCard>
              </div>

              {/* GRAPH 7: Charger Utilization Timeline (Gantt) */}
              <div className="lg:col-span-8">
                <ChartCard
                  title="7. Charger Utilization Timeline (Gantt)"
                  takeaway={`Conflict-free bay windows across chargers on ${timeline?.timeline_date ?? "latest date"}.`}
                  dataSource={timeline?.data_source ?? dataSource}
                  badgeExtra={
                    timeline && timeline.available_dates.length > 0 ? (
                      <select
                        aria-label="Timeline Date"
                        value={timeline.timeline_date ?? ""}
                        onChange={(e) => setTimelineDate(e.target.value)}
                        className="h-6 rounded border border-[var(--border-strong)] bg-white px-1.5 text-[11px]"
                      >
                        {timeline.available_dates.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    ) : null
                  }
                >
                  <div className="space-y-2">
                    <div className="relative rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-secondary)] p-3">
                      <div className="space-y-2.5">
                        {chargerIds.map((cid) => {
                          const rowSlots = (timeline?.slots ?? []).filter((s) => s.charger_id === cid);
                          return (
                            <div key={cid} className="grid grid-cols-[64px_1fr] items-center gap-2">
                              <span className="text-[11px] font-semibold text-[var(--text-primary)]">{cid}</span>
                              <div className="relative h-7 rounded bg-white border border-[var(--border-subtle)]">
                                {rowSlots.map((slot) => {
                                  const leftPct = (slot.start_hour / 24) * 100;
                                  const widthPct = Math.max(3.5, ((slot.end_hour - slot.start_hour) / 24) * 100);
                                  const bg = VEHICLE_COLORS[slot.vehicle_id] ?? COLOR_EVORA;
                                  return (
                                    <button
                                      key={slot.slot_id}
                                      type="button"
                                      onMouseEnter={() => setHoveredSlot(slot)}
                                      onMouseLeave={() => setHoveredSlot(null)}
                                      onFocus={() => setHoveredSlot(slot)}
                                      style={{ left: `${leftPct}%`, width: `${widthPct}%`, backgroundColor: bg }}
                                      className="absolute top-1 bottom-1 flex items-center justify-center overflow-hidden rounded px-1 text-[10px] font-semibold text-white shadow-xs"
                                      title={`${slot.vehicle_id} · ${slot.start.slice(11, 16)}–${slot.end.slice(11, 16)} (${slot.charge_kwh} kWh)`}
                                    >
                                      {slot.vehicle_id}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {/* 24h X-axis labels */}
                      <div className="mt-2 grid grid-cols-[64px_1fr] gap-2">
                        <span className="text-[10px] text-[var(--text-muted)]">Time (UTC)</span>
                        <div className="flex justify-between text-[10px] text-[var(--text-secondary)] tabular-nums">
                          {[0, 4, 8, 12, 16, 20, 24].map((h) => (
                            <span key={h}>{formatHourTick(h)}</span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                      <div className="flex flex-wrap items-center gap-3">
                        {Object.entries(VEHICLE_COLORS).map(([vid, col]) => (
                          <span key={vid} className="inline-flex items-center gap-1">
                            <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: col }} />
                            {vid}
                          </span>
                        ))}
                      </div>
                      <span className="tabular-nums">
                        {hoveredSlot
                          ? `${hoveredSlot.charger_id} · ${hoveredSlot.vehicle_id} · ${hoveredSlot.start.slice(11, 16)}–${hoveredSlot.end.slice(11, 16)} · ${hoveredSlot.charge_kwh} kWh (${hoveredSlot.charge_tariff})`
                          : "Hover any charging bar for session details"}
                      </span>
                    </div>
                  </div>
                </ChartCard>
              </div>

              {/* GRAPH 9: Peak vs Off-Peak Charging Share */}
              <div className="lg:col-span-4">
                <ChartCard
                  title="9. Peak vs Off-Peak Charging Share"
                  takeaway={`${fleetSummary?.tariff_summary.offpeak_share_percent ?? 0}% of total energy is scheduled in lower-cost off-peak windows.`}
                  dataSource={fleetSummary?.data_source ?? dataSource}
                >
                  <div className="h-[225px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={tariffDonutData}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="48%"
                          innerRadius={48}
                          outerRadius={78}
                          paddingAngle={2}
                        >
                          {tariffDonutData.map((entry) => (
                            <Cell key={entry.name} fill={entry.fill} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val: any, name: any, props: any) => [
                            `${Number(val).toFixed(1)} kWh (${props.payload.share}%)`,
                            name,
                          ]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </ChartCard>
              </div>
            </div>
          </section>

          {/* ================= MODEL INSIGHTS (Graphs 10, 11) ================= */}
          <section aria-label="Model Insights" className="space-y-2">
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              Model Insights &amp; Uncertainty Calibration
            </h2>
            <div className="grid gap-4 lg:grid-cols-12">
              {/* GRAPH 10: Error vs Temperature */}
              <div className="lg:col-span-5">
                <ChartCard
                  title="10. Prediction Error vs Ambient Temperature (°C)"
                  takeaway="Error rises slightly in cold (<8°C) and hot (>32°C) weather due to HVAC & battery thermal effects."
                  dataSource={dataSource}
                >
                  <div className="h-[240px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={tempErrorData} margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                        <XAxis
                          dataKey="band"
                          tick={{ fontSize: 10 }}
                          label={{ value: "Ambient Temperature Band (°C)", position: "insideBottom", offset: -8, fontSize: 10 }}
                        />
                        <YAxis
                          tick={{ fontSize: 10 }}
                          unit=" kWh"
                          label={{ value: "MAE (kWh)", angle: -90, position: "insideLeft", fontSize: 10 }}
                        />
                        <Tooltip
                          formatter={(val: any, name: any, props: any) => [
                            `${Number(val).toFixed(3)} kWh (n=${props.payload.count})`,
                            name,
                          ]}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Bar dataKey="evoraMae" name="EVora MAE (kWh)" fill={COLOR_EVORA} radius={[4, 4, 0, 0]} />
                        <Bar dataKey="fixedMae" name="Fixed-Range MAE (kWh)" fill={COLOR_BASELINE} radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </ChartCard>
              </div>

              {/* GRAPH 11: Prediction Confidence Band */}
              <div className="lg:col-span-7">
                <ChartCard
                  title="11. EVora Prediction Confidence Band (± Margin)"
                  takeaway="Shaded uncertainty margin bounds nearly all held-out test actuals while surfacing outliers."
                  dataSource={dataSource}
                >
                  <div className="h-[240px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={confidenceBandData} margin={{ top: 8, right: 12, bottom: 16, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e3e8ed" />
                        <XAxis
                          dataKey="dateLabel"
                          tick={{ fontSize: 10 }}
                          label={{ value: "Held-Out Test Trips", position: "insideBottom", offset: -8, fontSize: 10 }}
                        />
                        <YAxis
                          tick={{ fontSize: 10 }}
                          unit=" kWh"
                          label={{ value: "Energy (kWh)", angle: -90, position: "insideLeft", fontSize: 10 }}
                        />
                        <Tooltip
                          labelFormatter={(_, payload) => {
                            const row = payload?.[0]?.payload;
                            return row ? `${row.trip_id} (${row.band_low}–${row.band_high} kWh band)` : "";
                          }}
                          formatter={(val: any, name: any) => {
                            if (name === "band_base") return [null, null];
                            return [`${Number(val).toFixed(2)} kWh`, name];
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Area
                          type="monotone"
                          dataKey="band_base"
                          stackId="band"
                          stroke="none"
                          fill="transparent"
                          legendType="none"
                          name="band_base"
                        />
                        <Area
                          type="monotone"
                          dataKey="band_span"
                          stackId="band"
                          stroke="none"
                          fill={COLOR_EVORA}
                          fillOpacity={0.18}
                          name="Confidence Band (± Margin)"
                        />
                        <Line
                          type="monotone"
                          dataKey="predicted_kwh"
                          name="EVora Predicted (kWh)"
                          stroke={COLOR_EVORA}
                          strokeWidth={2}
                          dot={false}
                        />
                        <Line
                          type="monotone"
                          dataKey="actual_kwh"
                          name="Actual (kWh)"
                          stroke="none"
                          strokeWidth={0}
                          dot={{ r: 2.8, fill: COLOR_ACTUAL, strokeWidth: 0 }}
                          activeDot={{ r: 5, fill: COLOR_ACTUAL }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </ChartCard>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

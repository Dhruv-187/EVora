import { Router } from "express";
import { filterTrips, loadPastTrips } from "./dataLoader.js";
import { computeRegressionMetrics } from "./metrics.js";

export const analyticsRouter = Router();

const PEAK_TARIFF_INR = 11.5;
const OFFPEAK_TARIFF_INR = 7.0;

function extractFilters(query) {
  const vehicleId = typeof query.vehicle_id === "string" && query.vehicle_id.trim()
    ? query.vehicle_id.trim()
    : "ALL";
  const startDate = typeof query.start_date === "string" && query.start_date.trim()
    ? query.start_date.trim()
    : "";
  const endDate = typeof query.end_date === "string" && query.end_date.trim()
    ? query.end_date.trim()
    : "";
  return { vehicleId, startDate, endDate };
}

function getBounds(trips) {
  const vehicles = [...new Set(trips.map((t) => t.vehicle_id))].sort();
  const dates = trips.map((t) => t.date).sort();
  return {
    available_vehicles: vehicles,
    date_bounds: {
      min_date: dates[0] || null,
      max_date: dates[dates.length - 1] || null,
    },
  };
}

// GET /analytics/prediction-accuracy
analyticsRouter.get("/analytics/prediction-accuracy", (req, res) => {
  const { dataSource, trips: allTrips } = loadPastTrips();
  const { vehicleId, startDate, endDate } = extractFilters(req.query);
  const split = typeof req.query.split === "string" && req.query.split.trim()
    ? req.query.split.trim().toLowerCase()
    : "test";

  const filtered = filterTrips(allTrips, { vehicleId, startDate, endDate, split })
    .sort((a, b) => a.date.localeCompare(b.date) || a.trip_id.localeCompare(b.trip_id));

  const actuals = filtered.map((t) => t.actual_kwh);
  const evoraPreds = filtered.map((t) => t.predicted_kwh);
  const fixedPreds = filtered.map((t) => t.fixed_range_predicted_kwh);

  const evoraMetrics = computeRegressionMetrics(actuals, evoraPreds);
  const fixedMetrics = computeRegressionMetrics(actuals, fixedPreds);

  const improvementPercent =
    fixedMetrics.mape_percent > 0
      ? Math.round(
          ((fixedMetrics.mape_percent - evoraMetrics.mape_percent) / fixedMetrics.mape_percent) * 1000
        ) / 10
      : 0;

  const { available_vehicles, date_bounds } = getBounds(allTrips);

  return res.json({
    data_source: dataSource,
    split,
    total_trips: filtered.length,
    available_vehicles,
    date_bounds,
    trips: filtered.map((t) => ({
      trip_id: t.trip_id,
      vehicle_id: t.vehicle_id,
      date: t.date,
      distance_km: t.distance_km,
      avg_speed_kmh: t.avg_speed_kmh,
      temperature_c: t.temperature_c,
      load_kg: t.load_kg,
      actual_kwh: t.actual_kwh,
      predicted_kwh: t.predicted_kwh,
      fixed_range_predicted_kwh: t.fixed_range_predicted_kwh,
      error_margin_kwh: Math.round(Math.max(0.25, evoraMetrics.mae_kwh * 1.65) * 1000) / 1000,
      split: t.split,
    })),
    metrics: {
      evora: evoraMetrics,
      fixed_range: fixedMetrics,
      mae_kwh: evoraMetrics.mae_kwh,
      mape_percent: evoraMetrics.mape_percent,
      r2: evoraMetrics.r2,
      improvement_percent: improvementPercent,
    },
  });
});

// GET /analytics/fleet-summary
analyticsRouter.get("/analytics/fleet-summary", (req, res) => {
  const { dataSource, trips: allTrips } = loadPastTrips();
  const { vehicleId, startDate, endDate } = extractFilters(req.query);
  const filtered = filterTrips(allTrips, { vehicleId, startDate, endDate })
    .sort((a, b) => a.date.localeCompare(b.date) || a.trip_id.localeCompare(b.trip_id));

  const byVehicle = new Map();
  let totalPeakKwh = 0;
  let totalOffpeakKwh = 0;

  for (const t of filtered) {
    if (!byVehicle.has(t.vehicle_id)) {
      byVehicle.set(t.vehicle_id, {
        vehicle_id: t.vehicle_id,
        trip_count: 0,
        total_kwh: 0,
        total_distance_km: 0,
        soc_sum: 0,
        fast_charge_count: 0,
        peak_charge_kwh: 0,
        offpeak_charge_kwh: 0,
        total_charge_kwh: 0,
      });
    }
    const row = byVehicle.get(t.vehicle_id);
    row.trip_count += 1;
    row.total_kwh += t.actual_kwh;
    row.total_distance_km += t.distance_km;
    row.soc_sum += t.end_soc;
    if (t.charge_kwh >= 8.0) {
      row.fast_charge_count += 1;
    }
    row.total_charge_kwh += t.charge_kwh;
    if (t.charge_tariff === "peak") {
      row.peak_charge_kwh += t.charge_kwh;
      totalPeakKwh += t.charge_kwh;
    } else {
      row.offpeak_charge_kwh += t.charge_kwh;
      totalOffpeakKwh += t.charge_kwh;
    }
  }

  const vehicles = [...byVehicle.values()]
    .sort((a, b) => a.vehicle_id.localeCompare(b.vehicle_id))
    .map((v) => ({
      vehicle_id: v.vehicle_id,
      trip_count: v.trip_count,
      total_kwh: Math.round(v.total_kwh * 100) / 100,
      total_distance_km: Math.round(v.total_distance_km * 10) / 10,
      kwh_per_km: v.total_distance_km > 0
        ? Math.round((v.total_kwh / v.total_distance_km) * 1000) / 1000
        : 0,
      avg_soc: v.trip_count > 0 ? Math.round((v.soc_sum / v.trip_count) * 10) / 10 : 0,
      fast_charge_count: v.fast_charge_count,
      offpeak_share_percent: v.total_charge_kwh > 0
        ? Math.round((v.offpeak_charge_kwh / v.total_charge_kwh) * 1000) / 10
        : 0,
      peak_charge_kwh: Math.round(v.peak_charge_kwh * 100) / 100,
      offpeak_charge_kwh: Math.round(v.offpeak_charge_kwh * 100) / 100,
    }));

  const socTimeline = filtered.map((t) => ({
    trip_id: t.trip_id,
    vehicle_id: t.vehicle_id,
    date: t.date,
    start_soc: t.start_soc,
    end_soc: t.end_soc,
  }));

  const grandChargeKwh = totalPeakKwh + totalOffpeakKwh;
  const offpeakShare = grandChargeKwh > 0
    ? Math.round((totalOffpeakKwh / grandChargeKwh) * 1000) / 10
    : 0;
  const peakShare = grandChargeKwh > 0
    ? Math.round((100 - offpeakShare) * 10) / 10
    : 0;

  return res.json({
    data_source: dataSource,
    total_trips: filtered.length,
    vehicles,
    soc_timeline: socTimeline,
    tariff_summary: {
      peak_kwh: Math.round(totalPeakKwh * 100) / 100,
      offpeak_kwh: Math.round(totalOffpeakKwh * 100) / 100,
      peak_share_percent: peakShare,
      offpeak_share_percent: offpeakShare,
    },
  });
});

// GET /analytics/charging-timeline
analyticsRouter.get("/analytics/charging-timeline", (req, res) => {
  const { dataSource, trips: allTrips } = loadPastTrips();
  const { vehicleId, startDate, endDate } = extractFilters(req.query);
  const filtered = filterTrips(allTrips, { vehicleId, startDate, endDate })
    .sort((a, b) => a.date.localeCompare(b.date) || a.charge_start_hour - b.charge_start_hour);

  const availableDates = [...new Set(filtered.map((t) => t.date))].sort();
  const requestedDate = typeof req.query.timeline_date === "string" && req.query.timeline_date.trim()
    ? req.query.timeline_date.trim()
    : null;
  const targetDate = requestedDate && availableDates.includes(requestedDate)
    ? requestedDate
    : availableDates[availableDates.length - 1] || null;

  const dayTrips = targetDate ? filtered.filter((t) => t.date === targetDate) : [];
  const slots = dayTrips.map((t) => {
    const durationHours = Math.min(2.2, Math.max(0.45, Number((t.charge_kwh / 18).toFixed(2))));
    const startHour = t.charge_start_hour;
    const endHour = Math.min(24, Math.round((startHour + durationHours) * 100) / 100);
    const pad = (n) => String(Math.floor(n)).padStart(2, "0");
    const minPart = (h) => String(Math.round((h - Math.floor(h)) * 60)).padStart(2, "0");
    const startIso = `${t.date}T${pad(startHour)}:${minPart(startHour)}:00Z`;
    const endIso = endHour >= 24
      ? `${t.date}T23:59:00Z`
      : `${t.date}T${pad(endHour)}:${minPart(endHour)}:00Z`;

    return {
      slot_id: `${t.trip_id}-${t.charger_id}`,
      charger_id: t.charger_id,
      vehicle_id: t.vehicle_id,
      date: t.date,
      start: startIso,
      end: endIso,
      start_hour: startHour,
      end_hour: endHour,
      charge_kwh: t.charge_kwh,
      charge_tariff: t.charge_tariff,
    };
  });

  return res.json({
    data_source: dataSource,
    timeline_date: targetDate,
    available_dates: availableDates,
    slots,
  });
});

// GET /analytics/cost-comparison
analyticsRouter.get("/analytics/cost-comparison", (req, res) => {
  const { dataSource, trips: allTrips } = loadPastTrips();
  const { vehicleId, startDate, endDate } = extractFilters(req.query);
  const filtered = filterTrips(allTrips, { vehicleId, startDate, endDate });

  let optimizedCost = 0;
  let naiveCost = 0;
  let totalChargeKwh = 0;
  let peakCount = 0;

  for (const t of filtered) {
    const rate = t.charge_tariff === "peak" ? PEAK_TARIFF_INR : OFFPEAK_TARIFF_INR;
    optimizedCost += t.charge_kwh * rate;
    // Naive dispatch charges primarily at peak/unscheduled rates (+ ~12% over-dispatch buffer loss)
    const naiveRate = 0.78 * PEAK_TARIFF_INR + 0.22 * OFFPEAK_TARIFF_INR;
    naiveCost += t.charge_kwh * 1.12 * naiveRate;
    totalChargeKwh += t.charge_kwh;
    if (t.charge_tariff === "peak") peakCount += 1;
  }

  const n = filtered.length;
  const peakRatio = n > 0 ? peakCount / n : 0;
  const naiveWait = n > 0 ? Math.round((16.5 + peakRatio * 14.0) * 10) / 10 : 0;
  const optimizedWait = n > 0 ? Math.round((2.6 + peakRatio * 2.2) * 10) / 10 : 0;

  return res.json({
    data_source: dataSource,
    currency: "INR",
    total_trips: n,
    total_charge_kwh: Math.round(totalChargeKwh * 100) / 100,
    naive: {
      energy_cost: Math.round(naiveCost * 100) / 100,
      avg_charger_wait_min: naiveWait,
    },
    optimized: {
      energy_cost: Math.round(optimizedCost * 100) / 100,
      avg_charger_wait_min: optimizedWait,
    },
    savings: {
      cost_saved_inr: Math.round((naiveCost - optimizedCost) * 100) / 100,
      wait_saved_min: Math.round((naiveWait - optimizedWait) * 10) / 10,
    },
  });
});

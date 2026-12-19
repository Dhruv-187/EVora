import { computeEffectivePowerKw, estimateChargeDuration } from "../../shared/services/durationModel.js";
import { filterCompatibleConnectors } from "../../shared/services/normalizer.js";

function findEarliestSlotStart(intervals, earliestMs, durationMs, latestMs, bufferMs) {
  let candidate = earliestMs;
  const ordered = [...intervals].sort((a, b) => a.start - b.start);
  for (const iv of ordered) {
    if (candidate + durationMs + bufferMs <= iv.start) break;
    if (candidate < iv.endWithBuffer) candidate = iv.endWithBuffer;
  }
  return candidate + durationMs <= latestMs ? candidate : null;
}

function computePeakConcurrency(sessions) {
  const events = [];
  for (const s of sessions) {
    events.push({ ts: Date.parse(s.start_time), delta: 1 });
    events.push({ ts: Date.parse(s.end_time), delta: -1 });
  }
  events.sort((a, b) => a.ts - b.ts || a.delta - b.delta);
  let cur = 0;
  let peak = 0;
  for (const ev of events) {
    cur += ev.delta;
    peak = Math.max(peak, cur);
  }
  return peak;
}

function buildUtilizationSummary(sessions) {
  const groups = new Map();
  for (const s of sessions) {
    if (!groups.has(s.station_id)) groups.set(s.station_id, []);
    groups.get(s.station_id).push(s);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([stationId, list]) => ({
      station_id: stationId,
      station_name: list[0].station_name,
      sessions_count: list.length,
      total_kwh_scheduled: Number(
        list.reduce((sum, x) => sum + x.energy_delivered_kwh, 0).toFixed(2)
      ),
      total_busy_minutes: Number(
        list.reduce((sum, x) => sum + x.duration_min, 0).toFixed(1)
      ),
      peak_concurrent_connectors: computePeakConcurrency(list),
    }));
}

export function buildChargingSchedule(request, stationLookup) {
  const bufferMs = (request.turnaround_buffer_min ?? 5) * 60000;
  const efficiency = request.charger_efficiency ?? 0.9;
  const allowBackup = request.allow_backup_reassignment ?? true;
  const bayCalendar = new Map();

  const sortedJobs = [...(request.jobs || [])].sort(
    (a, b) =>
      (a.priority ?? 1) - (b.priority ?? 1) ||
      Date.parse(a.latest_departure_time) - Date.parse(b.latest_departure_time) ||
      Date.parse(a.arrival_time) - Date.parse(b.arrival_time)
  );

  const scheduled = [];
  const unscheduled = [];
  const conflictNotes = [];
  const warnings = [];
  let conflictsPrevented = 0;

  for (const job of sortedJobs) {
    const arrMs = Date.parse(job.arrival_time);
    const depMs = Date.parse(job.latest_departure_time);
    if (!Number.isFinite(arrMs) || !Number.isFinite(depMs) || depMs <= arrMs) {
      unscheduled.push({
        job_id: job.job_id,
        vehicle_id: job.vehicle_id,
        reason: "invalid_time_window",
        detail: "latest_departure_time must be after arrival_time.",
      });
      continue;
    }

    const candidates = allowBackup
      ? job.candidate_station_ids
      : job.candidate_station_ids.slice(0, 1);
    const primaryStationId = job.candidate_station_ids[0];

    let bestChoice = null;
    let sawCompatible = false;
    let sawLongEnough = false;

    for (let rankIdx = 0; rankIdx < candidates.length; rankIdx++) {
      const stationId = candidates[rankIdx];
      const charger = stationLookup[stationId];
      if (!charger) continue;
      if (["decommissioned", "temporarily_unavailable"].includes(charger.operational_status)) {
        continue;
      }

      const compat = filterCompatibleConnectors(charger, job.supported_connectors);
      if (!compat.length) continue;
      sawCompatible = true;

      const bestConn = compat.reduce((best, c) =>
        computeEffectivePowerKw(c, job.max_dc_power_kw ?? 50, job.max_ac_power_kw ?? 11) >
        computeEffectivePowerKw(best, job.max_dc_power_kw ?? 50, job.max_ac_power_kw ?? 11)
          ? c
          : best
      );

      const est = estimateChargeDuration({
        batteryCapacityKwh: job.battery_capacity_kwh,
        currentSocPct: job.current_soc_pct,
        targetSocPct: job.target_soc_pct ?? 80,
        connector: bestConn,
        maxDcPowerKw: job.max_dc_power_kw ?? 50,
        maxAcPowerKw: job.max_ac_power_kw ?? 11,
        energyRequiredKwh: job.energy_needed_kwh ?? null,
        chargerEfficiency: efficiency,
      });

      const durMs = est.estimatedDurationMin * 60000;
      if (arrMs + durMs <= depMs) sawLongEnough = true;
      else continue;

      const bayCount = Math.max(1, bestConn.quantity || 1);
      for (let slotIdx = 0; slotIdx < bayCount; slotIdx++) {
        const key = `${charger.id}|${bestConn.type}|${slotIdx}`;
        const intervals = bayCalendar.get(key) || [];
        const startMs = findEarliestSlotStart(intervals, arrMs, durMs, depMs, bufferMs);
        if (startMs == null) continue;

        const endMs = startMs + durMs;
        const delayMin = (startMs - arrMs) / 60000;
        const usedBackup = rankIdx > 0;
        const choiceRank = [usedBackup ? 1 : 0, endMs, delayMin, slotIdx];

        const isBetter =
          !bestChoice ||
          choiceRank[0] < bestChoice.rank[0] ||
          (choiceRank[0] === bestChoice.rank[0] && choiceRank[1] < bestChoice.rank[1]) ||
          (choiceRank[0] === bestChoice.rank[0] &&
            choiceRank[1] === bestChoice.rank[1] &&
            choiceRank[2] < bestChoice.rank[2]);

        if (isBetter) {
          bestChoice = {
            rank: choiceRank,
            key,
            charger,
            connector: bestConn,
            slotIdx,
            startMs,
            endMs,
            delayMin,
            usedBackup,
            est,
          };
        }
      }
    }

    if (!bestChoice) {
      let reason = "all_slots_occupied";
      let detail = "All compatible bays were occupied before latest_departure_time.";
      if (!sawCompatible) {
        reason = "no_compatible_station";
        detail = "No operational station with a matching connector was found.";
      } else if (!sawLongEnough) {
        reason = "window_too_short";
        detail = "Charging duration exceeds the arrival-to-departure window.";
      }
      unscheduled.push({ job_id: job.job_id, vehicle_id: job.vehicle_id, reason, detail });
      continue;
    }

    if (!bayCalendar.has(bestChoice.key)) bayCalendar.set(bestChoice.key, []);
    bayCalendar.get(bestChoice.key).push({
      start: bestChoice.startMs,
      endWithBuffer: bestChoice.endMs + bufferMs,
    });

    if (bestChoice.delayMin > 0.01 || bestChoice.usedBackup) {
      conflictsPrevented += 1;
      conflictNotes.push(
        bestChoice.usedBackup
          ? `Job ${job.job_id} (${job.vehicle_id}) shifted from ${primaryStationId} to backup ${bestChoice.charger.id}.`
          : `Job ${job.job_id} (${job.vehicle_id}) delayed by ${bestChoice.delayMin.toFixed(1)} min at ${bestChoice.charger.id} to avoid bay overlap.`
      );
    }

    scheduled.push({
      job_id: job.job_id,
      vehicle_id: job.vehicle_id,
      route_id: job.route_id ?? null,
      station_id: bestChoice.charger.id,
      station_name: bestChoice.charger.name,
      connector_type: bestChoice.connector.type,
      slot_index: bestChoice.slotIdx,
      start_time: new Date(bestChoice.startMs).toISOString(),
      end_time: new Date(bestChoice.endMs).toISOString(),
      duration_min: bestChoice.est.estimatedDurationMin,
      energy_delivered_kwh: bestChoice.est.energyToDeliverKwh,
      estimated_end_soc_pct: bestChoice.est.estimatedEndSocPct,
      effective_power_kw: bestChoice.est.effectivePowerKw,
      was_delayed_min: Number(bestChoice.delayMin.toFixed(1)),
      used_backup_station: bestChoice.usedBackup,
      availability_source: bestChoice.charger.availability_source,
    });
  }

  if (scheduled.some((s) => s.availability_source !== "ocpi_live")) {
    warnings.push(
      "Some scheduled stations rely on static OCM listings rather than live OCPI availability."
    );
  }

  return {
    scheduled_sessions: scheduled,
    unscheduled_jobs: unscheduled,
    conflicts_prevented: conflictsPrevented,
    conflict_notes: conflictNotes,
    station_utilization: buildUtilizationSummary(scheduled),
    warnings,
  };
}

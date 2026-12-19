"""Segment-integrated longitudinal vehicle dynamics physics backbone for EV energy estimation."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional

import numpy as np

from ml.advanced_ev_intelligence.configs.settings import (
    GRAVITY_MPS2,
    JOULES_PER_KWH,
    STD_AIR_DENSITY_KG_M3,
    VEHICLE_CLASS_PRIORS,
    VehicleClassPrior,
)


@dataclass
class ResolvedVehicleSpec:
    """Physical vehicle specification with explicit provenance of measured vs assumed priors."""

    vehicle_class: str
    curb_mass_kg: float
    payload_kg: float
    total_mass_kg: float
    cd: float
    frontal_area_m2: float
    crr: float
    drivetrain_efficiency: float
    regen_efficiency: float
    max_regen_power_kw: float
    aux_power_kw: float
    nominal_battery_kwh: float
    measured_fields: List[str] = field(default_factory=list)
    assumed_fields: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class PhysicsEnergyResult:
    """Detailed energy decomposition (kWh) produced by the longitudinal physics model."""

    total_physics_energy_kwh: float
    rolling_work_wheel_kwh: float
    aero_work_wheel_kwh: float
    net_grade_work_wheel_kwh: float
    inertial_kinetic_work_wheel_kwh: float
    tractive_battery_out_kwh: float
    regen_recovered_kwh: float
    auxiliary_energy_kwh: float
    air_density_kg_m3: float
    effective_drivetrain_eff: float
    effective_regen_eff: float
    vehicle_spec: ResolvedVehicleSpec

    def to_dict(self) -> Dict[str, Any]:
        out = asdict(self)
        out["vehicle_spec"] = self.vehicle_spec.to_dict()
        return out


def resolve_vehicle_spec(
    vehicle_class: str = "passenger_bev",
    curb_mass_kg: Optional[float] = None,
    payload_kg: Optional[float] = None,
    cd: Optional[float] = None,
    frontal_area_m2: Optional[float] = None,
    crr: Optional[float] = None,
    drivetrain_efficiency: Optional[float] = None,
    regen_efficiency: Optional[float] = None,
    max_regen_power_kw: Optional[float] = None,
    aux_power_kw: Optional[float] = None,
    nominal_battery_kwh: Optional[float] = None,
) -> ResolvedVehicleSpec:
    """Resolve physical parameters, explicitly separating measured inputs from class priors."""
    prior: VehicleClassPrior = VEHICLE_CLASS_PRIORS.get(
        vehicle_class, VEHICLE_CLASS_PRIORS["passenger_bev"]
    )
    measured: List[str] = []
    assumed: List[str] = []

    def _pick(name: str, val: Optional[float], default: float, low: float, high: float) -> float:
        if val is not None and not np.isnan(float(val)):
            measured.append(name)
            return float(np.clip(float(val), low, high))
        assumed.append(name)
        return float(default)

    c_mass = _pick("curb_mass_kg", curb_mass_kg, prior.curb_mass_kg, 350.0, 45000.0)
    p_mass = _pick("payload_kg", payload_kg, prior.default_payload_kg, 0.0, 38000.0)

    return ResolvedVehicleSpec(
        vehicle_class=prior.vehicle_class,
        curb_mass_kg=c_mass,
        payload_kg=p_mass,
        total_mass_kg=c_mass + p_mass,
        cd=_pick("cd", cd, prior.cd, 0.18, 0.95),
        frontal_area_m2=_pick("frontal_area_m2", frontal_area_m2, prior.frontal_area_m2, 1.2, 12.5),
        crr=_pick("crr", crr, prior.crr, 0.004, 0.030),
        drivetrain_efficiency=_pick("drivetrain_efficiency", drivetrain_efficiency, prior.drivetrain_efficiency, 0.65, 0.96),
        regen_efficiency=_pick("regen_efficiency", regen_efficiency, prior.regen_efficiency, 0.0, 0.85),
        max_regen_power_kw=_pick("max_regen_power_kw", max_regen_power_kw, prior.max_regen_power_kw, 5.0, 500.0),
        aux_power_kw=_pick("aux_power_kw", aux_power_kw, prior.default_aux_power_kw, 0.0, 35.0),
        nominal_battery_kwh=_pick("nominal_battery_kwh", nominal_battery_kwh, prior.nominal_battery_kwh, 5.0, 1000.0),
        measured_fields=measured,
        assumed_fields=assumed,
    )


def air_density_from_temp_c(ambient_temp_c: float) -> float:
    """Ideal-gas dry air density at standard atmospheric pressure (kg/m³)."""
    temp_k = max(233.15, min(333.15, 273.15 + float(ambient_temp_c)))
    rho = STD_AIR_DENSITY_KG_M3 * (288.15 / temp_k)
    return float(np.clip(rho, 1.02, 1.45))


def estimate_segment_physics_energy(
    distance_km: float,
    duration_min: float,
    avg_speed_kmh: float,
    spec: ResolvedVehicleSpec,
    std_speed_kmh: float = 0.0,
    elevation_gain_m: float = 0.0,
    elevation_loss_m: float = 0.0,
    pke_per_km: Optional[float] = None,
    stop_ratio: float = 0.10,
    ambient_temp_c: float = 15.0,
    battery_temp_c: Optional[float] = None,
    hvac_power_kw: Optional[float] = None,
    headwind_mps: float = 0.0,
    start_soc_pct: float = 70.0,
    speed_trace_mps: Optional[np.ndarray] = None,
    dt_trace_s: Optional[np.ndarray] = None,
    elev_diff_trace_m: Optional[np.ndarray] = None,
) -> PhysicsEnergyResult:
    """Compute battery energy consumption (kWh) via segment-integrated longitudinal dynamics.

    Supports both:
    - High-resolution time-series integration (when `speed_trace_mps` & `dt_trace_s` are supplied), and
    - Segment-level integration (using speed variance E[v^2] = v_bar^2 + sigma_v^2 and separate
      uphill/downhill/flat sub-segment force balances so downhill grade recovery and kinetic
      regenerative braking are never double-counted).
    """
    dist_m = max(1.0, float(distance_km) * 1000.0)
    dur_s = max(1.0, float(duration_min) * 60.0)
    dur_hr = dur_s / 3600.0

    rho = air_density_from_temp_c(ambient_temp_c)
    mass = spec.total_mass_kg

    # Thermal battery/inverter adjustments: cold batteries suffer higher I²R losses & BMS regen derating
    pack_temp = float(battery_temp_c) if battery_temp_c is not None else float(ambient_temp_c)
    cold_loss_factor = 1.0 - 0.0035 * max(0.0, 15.0 - pack_temp)
    eff_drive = float(np.clip(spec.drivetrain_efficiency * cold_loss_factor, 0.62, 0.95))

    # BMS charge-acceptance limits regen at high SOC (>88%) and sub-zero pack temperatures
    soc_regen_scale = float(np.clip((98.0 - float(start_soc_pct)) / 10.0, 0.10, 1.0)) if start_soc_pct > 88.0 else 1.0
    temp_regen_scale = float(np.clip(0.35 + 0.65 * ((pack_temp + 10.0) / 18.0), 0.25, 1.0)) if pack_temp < 8.0 else 1.0
    eff_regen = float(spec.regen_efficiency * soc_regen_scale * temp_regen_scale)

    aux_kw = float(hvac_power_kw) + spec.aux_power_kw if hvac_power_kw is not None else spec.aux_power_kw
    e_aux_kwh = max(0.0, aux_kw * dur_hr)

    # ---- Path A: Exact step-by-step time-series segment integration when trace is provided ----
    if speed_trace_mps is not None and dt_trace_s is not None and len(speed_trace_mps) >= 2:
        v = np.clip(np.asarray(speed_trace_mps, dtype=float), 0.0, 45.0)
        dt = np.clip(np.asarray(dt_trace_s, dtype=float), 0.0, 15.0)
        ds = v * dt
        dh = (
            np.asarray(elev_diff_trace_m, dtype=float)
            if elev_diff_trace_m is not None and len(elev_diff_trace_m) == len(v)
            else np.zeros_like(v)
        )
        sin_theta = np.clip(np.divide(dh, np.maximum(ds, 0.5)), -0.25, 0.25)
        cos_theta = np.sqrt(1.0 - sin_theta ** 2)

        w_roll_j = spec.crr * mass * GRAVITY_MPS2 * cos_theta * ds
        v_rel = np.maximum(0.0, v + float(headwind_mps))
        w_aero_j = 0.5 * rho * spec.cd * spec.frontal_area_m2 * (v_rel ** 2) * ds
        w_grade_j = mass * GRAVITY_MPS2 * sin_theta * ds

        dv2 = np.diff(v ** 2, prepend=v[0] ** 2)
        # Include 1.04 rotational inertia mass factor for wheels/rotor
        w_inert_j = 0.5 * (1.04 * mass) * dv2

        # Net mechanical wheel work at each step avoids double-counting downhill + braking regen!
        w_wheel_step_j = w_roll_j + w_aero_j + w_grade_j + w_inert_j
        pos_wheel_j = np.clip(w_wheel_step_j, 0.0, None)
        neg_wheel_j = np.clip(-w_wheel_step_j, 0.0, None)

        max_regen_step_j = spec.max_regen_power_kw * 1000.0 * dt
        regen_elec_j = np.minimum(neg_wheel_j * eff_regen, max_regen_step_j)

        tractive_kwh = float(np.sum(pos_wheel_j) / eff_drive / JOULES_PER_KWH)
        regen_kwh = float(np.sum(regen_elec_j) / JOULES_PER_KWH)
        total_kwh = max(0.005, tractive_kwh - regen_kwh + e_aux_kwh)

        return PhysicsEnergyResult(
            total_physics_energy_kwh=round(total_kwh, 5),
            rolling_work_wheel_kwh=round(float(np.sum(w_roll_j) / JOULES_PER_KWH), 5),
            aero_work_wheel_kwh=round(float(np.sum(w_aero_j) / JOULES_PER_KWH), 5),
            net_grade_work_wheel_kwh=round(float(np.sum(w_grade_j) / JOULES_PER_KWH), 5),
            inertial_kinetic_work_wheel_kwh=round(float(np.sum(np.clip(w_inert_j, 0.0, None)) / JOULES_PER_KWH), 5),
            tractive_battery_out_kwh=round(tractive_kwh, 5),
            regen_recovered_kwh=round(regen_kwh, 5),
            auxiliary_energy_kwh=round(e_aux_kwh, 5),
            air_density_kg_m3=round(rho, 4),
            effective_drivetrain_eff=round(eff_drive, 4),
            effective_regen_eff=round(eff_regen, 4),
            vehicle_spec=spec,
        )

    # ---- Path B: Aggregated segment-level physics integration ----
    v_mean_mps = max(0.5, float(avg_speed_kmh) / 3.6)
    v_std_mps = max(0.0, float(std_speed_kmh) / 3.6)
    up_m = max(0.0, float(elevation_gain_m))
    down_m = max(0.0, float(elevation_loss_m))

    net_sin = float(np.clip((up_m - down_m) / dist_m, -0.20, 0.20))
    cos_theta = float(np.sqrt(1.0 - net_sin ** 2))

    # 1. Rolling work over segment distance: E_roll = Crr * m * g * cos(theta) * d
    w_roll_j = spec.crr * mass * GRAVITY_MPS2 * cos_theta * dist_m

    # 2. Aerodynamic work integrated over distance: E[v_rel^2] = (v_mean + v_wind)^2 + v_std^2
    v_rel_mean = max(0.0, v_mean_mps + float(headwind_mps))
    v_rel_sq_eff = (v_rel_mean ** 2) + (v_std_mps ** 2)
    w_aero_j = 0.5 * rho * spec.cd * spec.frontal_area_m2 * v_rel_sq_eff * dist_m

    # 3. Grade work split into uphill climb work & downhill potential release
    w_up_j = mass * GRAVITY_MPS2 * up_m
    w_down_j = mass * GRAVITY_MPS2 * down_m
    w_grade_net_j = w_up_j - w_down_j

    # 4. Inertial acceleration work from Positive Kinetic Energy (PKE = sum(dv^2)/d_km in m²/s²/km)
    if pke_per_km is not None and pke_per_km >= 0:
        total_delta_v2 = float(pke_per_km) * float(distance_km)
    else:
        # Empirically grounded urban stop-and-go kinetic turnover estimate when raw 1-Hz trace is absent
        est_cycles = max(1.0, float(distance_km) * (0.4 + 3.2 * float(np.clip(stop_ratio, 0.0, 0.8))))
        total_delta_v2 = est_cycles * ((0.85 * v_mean_mps) ** 2 + v_std_mps ** 2)

    w_accel_pos_j = 0.5 * (1.04 * mass) * total_delta_v2
    # On a closed/steady speed profile, deceleration releases ~w_accel_pos_j back toward drag + brakes
    w_decel_avail_j = w_accel_pos_j

    # Partition segment distance into downhill/braking share vs tractive share so drag is subtracted
    # ONCE before regenerative braking (strictly preventing double-counting!)
    typical_slope = 0.035
    down_dist_share = float(np.clip((down_m / typical_slope) / dist_m, 0.0, 0.55))
    braking_dist_share = float(np.clip(0.10 + 0.35 * stop_ratio, 0.05, 0.35))
    coast_brake_share = float(np.clip(down_dist_share + 0.6 * braking_dist_share, 0.05, 0.70))
    tract_share = 1.0 - coast_brake_share

    drag_total_j = w_roll_j + w_aero_j
    # Positive tractive wheel energy required during propulsion + uphill + acceleration
    pos_wheel_j = (drag_total_j * tract_share) + w_up_j + w_accel_pos_j

    # Mechanical surplus available at the wheels during downhill & deceleration AFTER overcoming rolling+aero drag
    neg_surplus_wheel_j = max(0.0, (w_down_j + w_decel_avail_j) - (drag_total_j * coast_brake_share))

    # Apply regenerative efficiency AND max regen power ceiling over braking duration
    brake_time_s = max(2.0, dur_s * coast_brake_share)
    max_regen_j = spec.max_regen_power_kw * 1000.0 * brake_time_s
    regen_elec_j = min(neg_surplus_wheel_j * eff_regen, max_regen_j)

    tractive_kwh = pos_wheel_j / eff_drive / JOULES_PER_KWH
    regen_kwh = regen_elec_j / JOULES_PER_KWH
    total_kwh = max(0.005, tractive_kwh - regen_kwh + e_aux_kwh)

    return PhysicsEnergyResult(
        total_physics_energy_kwh=round(total_kwh, 5),
        rolling_work_wheel_kwh=round(w_roll_j / JOULES_PER_KWH, 5),
        aero_work_wheel_kwh=round(w_aero_j / JOULES_PER_KWH, 5),
        net_grade_work_wheel_kwh=round(w_grade_net_j / JOULES_PER_KWH, 5),
        inertial_kinetic_work_wheel_kwh=round(w_accel_pos_j / JOULES_PER_KWH, 5),
        tractive_battery_out_kwh=round(tractive_kwh, 5),
        regen_recovered_kwh=round(regen_kwh, 5),
        auxiliary_energy_kwh=round(e_aux_kwh, 5),
        air_density_kg_m3=round(rho, 4),
        effective_drivetrain_eff=round(eff_drive, 4),
        effective_regen_eff=round(eff_regen, 4),
        vehicle_spec=spec,
    )

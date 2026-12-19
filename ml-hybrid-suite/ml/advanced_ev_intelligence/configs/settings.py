"""Central reproducible configuration, physical constants, vehicle-class priors, and TCO defaults."""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Dict, List

ADV_ROOT = Path(__file__).resolve().parent.parent
PROJECT_ROOT = ADV_ROOT.parent.parent  # ev-battery-intelligence root

DATA_DIR = ADV_ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"
MANIFESTS_DIR = DATA_DIR / "manifests"
ARTIFACTS_DIR = ADV_ROOT / "artifacts"
EVALUATION_DIR = ADV_ROOT / "evaluation"

# Cached existing eVED directory from Member 3 (reuse without redundant re-download)
EXISTING_EVED_RAW_DIR = PROJECT_ROOT / "data" / "raw" / "eved"
EXISTING_SOH_RAW_DIR = PROJECT_ROOT / "data" / "raw" / "soh"

RANDOM_SEED = 42
MODEL_VERSION = "1.0.0-evora-hybrid"

# Feature flag controlling live fallback vs advanced ML integration
FEATURE_FLAG_ENV = "EVORA_ADVANCED_ML_ENABLED"


def is_advanced_ml_enabled() -> bool:
    """Return True only when EVORA_ADVANCED_ML_ENABLED is explicitly enabled."""
    val = os.environ.get(FEATURE_FLAG_ENV, "false").strip().lower()
    return val in ("1", "true", "yes", "on")


# Physical constants (SI units)
GRAVITY_MPS2 = 9.80665
STD_AIR_DENSITY_KG_M3 = 1.225  # Adjusted dynamically with ambient temperature
JOULES_PER_KWH = 3_600_000.0


@dataclass(frozen=True)
class VehicleClassPrior:
    """Documented prior physical parameters when vehicle-specific measurements are absent.

    Every parameter filled from a class prior is explicitly flagged as `assumed` in outputs.
    """

    vehicle_class: str
    curb_mass_kg: float
    default_payload_kg: float
    cd: float
    frontal_area_m2: float
    crr: float
    drivetrain_efficiency: float
    regen_efficiency: float
    max_regen_power_kw: float
    default_aux_power_kw: float
    nominal_battery_kwh: float
    theta_prior_mean: float = 1.00
    theta_prior_std: float = 0.12


VEHICLE_CLASS_PRIORS: Dict[str, VehicleClassPrior] = {
    "passenger_bev": VehicleClassPrior(
        vehicle_class="passenger_bev",
        curb_mass_kg=1588.0,
        default_payload_kg=90.0,
        cd=0.28,
        frontal_area_m2=2.28,
        crr=0.0105,
        drivetrain_efficiency=0.88,
        regen_efficiency=0.64,
        max_regen_power_kw=45.0,
        default_aux_power_kw=0.65,
        nominal_battery_kwh=40.0,
    ),
    "phev_electric_mode": VehicleClassPrior(
        vehicle_class="phev_electric_mode",
        curb_mass_kg=1725.0,
        default_payload_kg=90.0,
        cd=0.29,
        frontal_area_m2=2.30,
        crr=0.0110,
        drivetrain_efficiency=0.86,
        regen_efficiency=0.60,
        max_regen_power_kw=35.0,
        default_aux_power_kw=0.60,
        nominal_battery_kwh=16.0,
    ),
    "light_commercial_van": VehicleClassPrior(
        vehicle_class="light_commercial_van",
        curb_mass_kg=2250.0,
        default_payload_kg=450.0,
        cd=0.36,
        frontal_area_m2=3.45,
        crr=0.0115,
        drivetrain_efficiency=0.87,
        regen_efficiency=0.62,
        max_regen_power_kw=65.0,
        default_aux_power_kw=1.10,
        nominal_battery_kwh=68.0,
    ),
    "heavy_electric_truck_ehgv": VehicleClassPrior(
        vehicle_class="heavy_electric_truck_ehgv",
        curb_mass_kg=11200.0,
        default_payload_kg=12500.0,
        cd=0.54,
        frontal_area_m2=8.60,
        crr=0.0068,
        drivetrain_efficiency=0.89,
        regen_efficiency=0.66,
        max_regen_power_kw=220.0,
        default_aux_power_kw=3.20,
        nominal_battery_kwh=375.0,
        theta_prior_std=0.14,
    ),
}


@dataclass
class TCODefaultConfig:
    """Operator-configurable economic parameters for multi-objective TCO evaluation."""

    electricity_tariff_per_kwh: float = 0.22
    charger_efficiency: float = 0.91
    pack_replacement_cost_per_kwh: float = 135.0
    eol_soh_threshold_pct: float = 80.0
    sla_penalty_per_late_min: float = 2.50
    currency: str = "USD"
    supported_chemistries: List[str] = field(default_factory=lambda: ["NMC", "LFP", "NCA", "LCO"])

    def to_dict(self) -> dict:
        return asdict(self)


RESIDUAL_FEATURE_COLUMNS: List[str] = [
    "physics_energy_kwh",
    "distance_km",
    "duration_min",
    "avg_speed_kmh",
    "max_speed_kmh",
    "std_speed_kmh",
    "pos_accel_mean_mps2",
    "neg_decel_mean_mps2",
    "pke_per_km",
    "stop_ratio",
    "elevation_gain_m",
    "elevation_loss_m",
    "avg_gradient",
    "total_mass_kg",
    "payload_kg",
    "ambient_temp_c",
    "hvac_power_kw",
    "physics_regen_kwh",
    "intersections_per_km",
    "is_commercial_truck",
    "is_pure_bev",
]


def ensure_adv_directories() -> None:
    """Create all module data, manifest, evaluation, and artifact directories."""
    for d in (
        RAW_DIR,
        RAW_DIR / "open_ehgv",
        RAW_DIR / "kuleuven_bev",
        RAW_DIR / "batterylife",
        PROCESSED_DIR,
        MANIFESTS_DIR,
        ARTIFACTS_DIR,
        EVALUATION_DIR,
        EVALUATION_DIR / "reports",
    ):
        d.mkdir(parents=True, exist_ok=True)


def save_reproducibility_config() -> Path:
    """Persist runtime constants, priors, and feature schema to configs/runtime_config.json."""
    ensure_adv_directories()
    out = ADV_ROOT / "configs" / "runtime_config.json"
    payload = {
        "model_version": MODEL_VERSION,
        "random_seed": RANDOM_SEED,
        "feature_flag_env": FEATURE_FLAG_ENV,
        "residual_feature_columns": RESIDUAL_FEATURE_COLUMNS,
        "vehicle_class_priors": {k: asdict(v) for k, v in VEHICLE_CLASS_PRIORS.items()},
        "tco_defaults": TCODefaultConfig().to_dict(),
    }
    out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return out

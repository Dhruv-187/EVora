"""Cell-grouped Lithium-Ion Battery Degradation Predictor & Throughput Pack Allocator."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    MODEL_VERSION,
    TCODefaultConfig,
)

DEFAULT_AGING_ARTIFACT = ARTIFACTS_DIR / "battery_aging_xgb.joblib"

SUPPORTED_LI_ION_CHEMISTRIES = {"LFP", "NMC", "NCA", "LCO", "NMC_LCO"}
EXCLUDED_NON_LI_ION = {"NA-ION", "NA_ION", "SODIUM", "ZN-ION", "ZN-COIN", "ZINC"}

AGING_FEATURE_COLUMNS = [
    "equivalent_full_cycles",
    "operating_temp_c",
    "charge_c_rate",
    "discharge_c_rate",
    "dod_pct",
    "soc_mean_pct",
    "nominal_cell_capacity_ah",
    "chem_is_lfp",
    "chem_is_nmc",
    "chem_is_nca",
    "chem_is_lco",
    "format_is_cylindrical",
    "format_is_prismatic",
    "format_is_pouch",
]


@dataclass
class BatteryDegradationPrediction:
    """Output of Model 3 (Head B): capacity fade, SOH, throughput trip allocation & wear cost."""

    model_name: str
    model_version: str
    provenance_label: str
    calibrated: bool
    chemistry: str
    chemistry_domain_status: str
    estimated_soh_pct: Optional[float]
    estimated_capacity_fade_pct: Optional[float]
    expected_remaining_capacity_kwh: Optional[float]
    incremental_trip_fade_pct: Optional[float]
    equivalent_full_cycles_delta: Optional[float]
    degradation_uncertainty_pct: Optional[float]
    battery_wear_cost: Optional[float]
    battery_wear_cost_uncertainty: Optional[float]
    pack_thermal_management_mode: str
    assumptions: Dict[str, Any] = field(default_factory=dict)
    warnings: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def build_aging_feature_dict(
    equivalent_full_cycles: float,
    chemistry: str,
    cell_format: str,
    operating_temp_c: float,
    charge_c_rate: float,
    discharge_c_rate: float,
    dod_pct: float,
    soc_mean_pct: float = 55.0,
    nominal_cell_capacity_ah: float = 2.5,
) -> Dict[str, float]:
    """Encode cycling, thermal, format, and Li-ion chemistry indicators."""
    chem = chemistry.strip().upper().replace("-", "_")
    fmt = cell_format.strip().lower()
    return {
        "equivalent_full_cycles": max(0.0, float(equivalent_full_cycles)),
        "operating_temp_c": float(operating_temp_c),
        "charge_c_rate": max(0.05, float(charge_c_rate)),
        "discharge_c_rate": max(0.05, float(discharge_c_rate)),
        "dod_pct": float(np.clip(dod_pct, 5.0, 100.0)),
        "soc_mean_pct": float(np.clip(soc_mean_pct, 5.0, 98.0)),
        "nominal_cell_capacity_ah": max(0.2, float(nominal_cell_capacity_ah)),
        "chem_is_lfp": 1.0 if "LFP" in chem else 0.0,
        "chem_is_nmc": 1.0 if "NMC" in chem else 0.0,
        "chem_is_nca": 1.0 if "NCA" in chem else 0.0,
        "chem_is_lco": 1.0 if "LCO" in chem else 0.0,
        "format_is_cylindrical": 1.0 if ("18650" in fmt or "21700" in fmt or "cyl" in fmt) else 0.0,
        "format_is_prismatic": 1.0 if "pris" in fmt else 0.0,
        "format_is_pouch": 1.0 if "pouch" in fmt else 0.0,
    }


class BatteryAgingPredictor:
    """Predicts Li-ion capacity fade & allocates throughput-based pack wear depreciation."""

    def __init__(self, artifact_path: Path = DEFAULT_AGING_ARTIFACT) -> None:
        self.artifact_path = Path(artifact_path)
        self._bundle: Optional[Dict[str, Any]] = (
            joblib.load(self.artifact_path) if self.artifact_path.exists() else None
        )

    @property
    def is_loaded(self) -> bool:
        return self._bundle is not None

    def _predict_fade_pct_at_efc(
        self,
        efc: float,
        chemistry: str,
        cell_format: str,
        operating_temp_c: float,
        charge_c_rate: float,
        discharge_c_rate: float,
        dod_pct: float,
        soc_mean_pct: float,
        nominal_cell_capacity_ah: float,
    ) -> float:
        assert self._bundle is not None
        cols = self._bundle.get("feature_columns", AGING_FEATURE_COLUMNS)
        row = build_aging_feature_dict(
            equivalent_full_cycles=efc,
            chemistry=chemistry,
            cell_format=cell_format,
            operating_temp_c=operating_temp_c,
            charge_c_rate=charge_c_rate,
            discharge_c_rate=discharge_c_rate,
            dod_pct=dod_pct,
            soc_mean_pct=soc_mean_pct,
            nominal_cell_capacity_ah=nominal_cell_capacity_ah,
        )
        X_df = pd.DataFrame([{c: row[c] for c in cols}], columns=cols)
        pred_fade = float(self._bundle["aging_xgb_pipeline"].predict(X_df)[0])
        return float(np.clip(pred_fade, 0.0, 65.0))

    def predict_degradation(
        self,
        chemistry: str = "NMC",
        cell_format: str = "pouch",
        current_equivalent_full_cycles: float = 250.0,
        operating_temp_c: float = 25.0,
        charge_c_rate: float = 0.8,
        discharge_c_rate: float = 0.5,
        dod_pct: float = 65.0,
        soc_mean_pct: float = 55.0,
        vehicle_nominal_battery_kwh: float = 68.0,
        trip_battery_energy_kwh: Optional[float] = None,
        pack_thermal_management: str = "active_liquid_bms",
        tco_config: Optional[TCODefaultConfig] = None,
        compute_wear_cost: bool = True,
    ) -> BatteryDegradationPrediction:
        """Predict pack SOH, incremental trip capacity fade, and configurable depreciation cost."""
        chem_norm = chemistry.strip().upper().replace("-", "_")
        warnings: List[str] = []

        # Strict domain gate 1: Reject non-Li-ion or unsupported chemistries
        if chem_norm in EXCLUDED_NON_LI_ION or chem_norm not in SUPPORTED_LI_ION_CHEMISTRIES:
            return BatteryDegradationPrediction(
                model_name="evora_batterylife_li_ion_xgb",
                model_version=MODEL_VERSION,
                provenance_label="Out of Training Domain",
                calibrated=False,
                chemistry=chemistry,
                chemistry_domain_status=f"Not Calibrated: unsupported chemistry '{chemistry}' (supported Li-ion: {sorted(SUPPORTED_LI_ION_CHEMISTRIES)})",
                estimated_soh_pct=None,
                estimated_capacity_fade_pct=None,
                expected_remaining_capacity_kwh=None,
                incremental_trip_fade_pct=None,
                equivalent_full_cycles_delta=None,
                degradation_uncertainty_pct=None,
                battery_wear_cost=None,
                battery_wear_cost_uncertainty=None,
                pack_thermal_management_mode=pack_thermal_management,
                warnings=[
                    f"Chemistry '{chemistry}' is outside validated Lithium-Ion domain; returning Not Calibrated instead of fabricated wear."
                ],
            )

        # Strict domain gate 2: Operating temperature & C-rate bounds
        if operating_temp_c < -12.0 or operating_temp_c > 55.0 or charge_c_rate > 4.5 or discharge_c_rate > 4.5:
            return BatteryDegradationPrediction(
                model_name="evora_batterylife_li_ion_xgb",
                model_version=MODEL_VERSION,
                provenance_label="Out of Training Domain",
                calibrated=False,
                chemistry=chem_norm,
                chemistry_domain_status=(
                    f"Not Calibrated: operating point (T={operating_temp_c}°C, C_chg={charge_c_rate}C, "
                    f"C_dis={discharge_c_rate}C) outside validated cycling envelope [-12..55°C, <=4.5C]."
                ),
                estimated_soh_pct=None,
                estimated_capacity_fade_pct=None,
                expected_remaining_capacity_kwh=None,
                incremental_trip_fade_pct=None,
                equivalent_full_cycles_delta=None,
                degradation_uncertainty_pct=None,
                battery_wear_cost=None,
                battery_wear_cost_uncertainty=None,
                pack_thermal_management_mode=pack_thermal_management,
                warnings=["Operating temperature or C-rate exceeds calibrated laboratory cycling domain."],
            )

        if not self.is_loaded:
            return BatteryDegradationPrediction(
                model_name="evora_batterylife_li_ion_xgb",
                model_version=MODEL_VERSION,
                provenance_label="Out of Training Domain",
                calibrated=False,
                chemistry=chem_norm,
                chemistry_domain_status="Not Calibrated: battery aging artifact not yet trained.",
                estimated_soh_pct=None,
                estimated_capacity_fade_pct=None,
                expected_remaining_capacity_kwh=None,
                incremental_trip_fade_pct=None,
                equivalent_full_cycles_delta=None,
                degradation_uncertainty_pct=None,
                battery_wear_cost=None,
                battery_wear_cost_uncertainty=None,
                pack_thermal_management_mode=pack_thermal_management,
                warnings=["Battery aging model artifact missing."],
            )

        assert self._bundle is not None
        chem_rmse_map: Dict[str, float] = self._bundle.get("heldout_rmse_by_chemistry", {})
        base_rmse = float(chem_rmse_map.get(chem_norm, self._bundle.get("overall_heldout_rmse_pct", 2.2)))

        # Pack thermal management moderates cell-level ambient temperature extremes
        thermal_factors = {
            "active_liquid_bms": (0.88, float(np.clip(operating_temp_c, 15.0, 32.0))),
            "active_air_bms": (0.96, float(np.clip(operating_temp_c, 8.0, 38.0))),
            "passive_unmanaged": (1.08, float(operating_temp_c)),
        }
        pack_scale, eff_cell_temp = thermal_factors.get(
            pack_thermal_management, (0.95, float(operating_temp_c))
        )

        ref_ah = float(self._bundle.get("median_cell_ah_by_chemistry", {}).get(chem_norm, 2.4))
        raw_cell_fade = self._predict_fade_pct_at_efc(
            efc=current_equivalent_full_cycles,
            chemistry=chem_norm,
            cell_format=cell_format,
            operating_temp_c=eff_cell_temp,
            charge_c_rate=charge_c_rate,
            discharge_c_rate=discharge_c_rate,
            dod_pct=dod_pct,
            soc_mean_pct=soc_mean_pct,
            nominal_cell_capacity_ah=ref_ah,
        )
        est_fade_pct = round(float(np.clip(raw_cell_fade * pack_scale, 0.0, 60.0)), 4)
        est_soh_pct = round(100.0 - est_fade_pct, 4)
        rem_cap_kwh = round(vehicle_nominal_battery_kwh * (est_soh_pct / 100.0), 3)

        warnings.append(
            "Cell-to-Pack Notice: capacity fade is translated from standardized laboratory cell cycling "
            f"using '{pack_thermal_management}' thermal/pack scaling ({pack_scale:.2f}x); "
            "economic wear is an accounting depreciation estimate, not a measured repair invoice."
        )

        inc_trip_fade: Optional[float] = None
        delta_efc: Optional[float] = None
        wear_cost: Optional[float] = None
        wear_unc: Optional[float] = None
        assumptions: Dict[str, Any] = {
            "pack_thermal_management": pack_thermal_management,
            "pack_applicability_factor": pack_scale,
            "effective_regulated_cell_temp_c": eff_cell_temp,
        }

        if trip_battery_energy_kwh is not None and trip_battery_energy_kwh > 0:
            usable_pack_kwh = max(5.0, rem_cap_kwh * 0.92)
            delta_efc = float(trip_battery_energy_kwh) / usable_pack_kwh
            # Smooth secant derivative over a 25-EFC window to suppress tree step-function noise
            window_efc = 25.0
            fade_ahead = self._predict_fade_pct_at_efc(
                efc=current_equivalent_full_cycles + window_efc,
                chemistry=chem_norm,
                cell_format=cell_format,
                operating_temp_c=eff_cell_temp,
                charge_c_rate=charge_c_rate,
                discharge_c_rate=discharge_c_rate,
                dod_pct=dod_pct,
                soc_mean_pct=soc_mean_pct,
                nominal_cell_capacity_ah=ref_ah,
            ) * pack_scale
            # Enforce physical floor slope (~0.008% per EFC -> 20% over 2500 EFC) if tree leaf is flat locally
            slope_pct_per_efc = max(0.006, (fade_ahead - est_fade_pct) / window_efc)
            inc_trip_fade = round(slope_pct_per_efc * delta_efc, 6)

            if compute_wear_cost and tco_config is not None:
                eol_budget_pct = max(5.0, 100.0 - float(tco_config.eol_soh_threshold_pct))
                total_pack_replacement_cost = (
                    float(vehicle_nominal_battery_kwh) * float(tco_config.pack_replacement_cost_per_kwh)
                )
                wear_cost = round((inc_trip_fade / eol_budget_pct) * total_pack_replacement_cost, 4)
                rel_unc = min(0.65, max(0.18, base_rmse / max(4.0, est_fade_pct + 3.0)))
                wear_unc = round(wear_cost * rel_unc, 4)
                assumptions.update(
                    {
                        "pack_replacement_cost_per_kwh": tco_config.pack_replacement_cost_per_kwh,
                        "total_pack_replacement_cost": round(total_pack_replacement_cost, 2),
                        "eol_soh_threshold_pct": tco_config.eol_soh_threshold_pct,
                        "retireable_fade_budget_pct": eol_budget_pct,
                        "currency": tco_config.currency,
                    }
                )

        return BatteryDegradationPrediction(
            model_name="evora_batterylife_li_ion_xgb",
            model_version=MODEL_VERSION,
            provenance_label="Battery Wear Estimate",
            calibrated=True,
            chemistry=chem_norm,
            chemistry_domain_status=f"Calibrated ({chem_norm} Li-ion cohort)",
            estimated_soh_pct=est_soh_pct,
            estimated_capacity_fade_pct=est_fade_pct,
            expected_remaining_capacity_kwh=rem_cap_kwh,
            incremental_trip_fade_pct=inc_trip_fade,
            equivalent_full_cycles_delta=round(delta_efc, 5) if delta_efc is not None else None,
            degradation_uncertainty_pct=round(base_rmse, 3),
            battery_wear_cost=wear_cost,
            battery_wear_cost_uncertainty=wear_unc,
            pack_thermal_management_mode=pack_thermal_management,
            assumptions=assumptions,
            warnings=warnings,
        )

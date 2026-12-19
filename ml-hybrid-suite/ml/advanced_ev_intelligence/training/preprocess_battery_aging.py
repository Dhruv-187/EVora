"""Preprocess standardized BatteryLife Lithium-Ion cell cycling files into Parquet."""

from __future__ import annotations

import json
import logging
import pickle
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from ml.advanced_ev_intelligence.battery_aging.aging_model import (
    EXCLUDED_NON_LI_ION,
    SUPPORTED_LI_ION_CHEMISTRIES,
)
from ml.advanced_ev_intelligence.configs.settings import (
    PROCESSED_DIR,
    RAW_DIR,
    ensure_adv_directories,
)

logger = logging.getLogger(__name__)

TEMP_IN_NAME_RE = re.compile(r"(?:_|-)(\d{1,2})C?(?:_|-)")


def _normalize_chemistry(raw_cathode: Any, filename: str, cohort: str) -> Optional[str]:
    """Map BatteryLife cathode labels & chemical formulas to standardized Li-ion classes."""
    s = f"{raw_cathode or ''} {filename} {cohort}".upper()
    if any(ex in s for ex in ("NA-ION", "NA_ION", "SODIUM", "ZN-COIN", "ZN-ION", "ZINC", "PB")):
        return None
    has_nmc = ("NMC" in s) or ("NCM" in s) or ("LINI" in s and "MN" in s)
    has_lco = ("LCO" in s) or ("LICOO2" in s)
    if has_nmc and has_lco:
        return "NMC_LCO"
    if "LFP" in s or "LIFEPO4" in s or "FEPO4" in s:
        return "LFP"
    if "NCA" in s or ("LINI" in s and "AL" in s and "CO" in s):
        return "NCA"
    if has_nmc:
        return "NMC"
    if has_lco or cohort.upper() == "CALCE":
        return "LCO"
    return None


def _extract_protocol_c_rate(proto_list: Any, default_c: float = 0.8) -> float:
    if isinstance(proto_list, list) and len(proto_list) > 0 and isinstance(proto_list[0], dict):
        r = proto_list[0].get("rate_in_C")
        if r is not None:
            try:
                val = float(r)
                if 0.02 <= val <= 10.0:
                    return val
            except (TypeError, ValueError):
                pass
    return default_c


def _infer_temperature_c(cycle_obj: Dict[str, Any], filename: str, cohort: str) -> float:
    t_arr = cycle_obj.get("temperature_in_C")
    if isinstance(t_arr, (list, np.ndarray)) and len(t_arr) > 0:
        arr = pd.to_numeric(pd.Series(t_arr), errors="coerce").dropna().to_numpy(dtype=float)
        arr = arr[(arr >= -20.0) & (arr <= 75.0)]
        if len(arr) > 0:
            return float(np.median(arr))

    # Fallback: parse documented chamber temperature encoded in BatteryLife cell ID (e.g. CALB_35_B173, SNL_..._15C_...)
    m = re.search(r"_(-?\d{1,2})C_", filename)
    if m:
        return float(m.group(1))
    if cohort.upper() == "CALB":
        parts = filename.split("_")
        if len(parts) >= 2 and parts[1].isdigit():
            return float(parts[1])
    return 25.0


def preprocess_batterylife_to_parquet(max_samples_per_cell: int = 45) -> pd.DataFrame:
    """Extract cycle-by-cycle capacity retention & aging features across Li-ion cohorts."""
    ensure_adv_directories()
    bl_root = RAW_DIR / "batterylife" / "extracted"
    pkl_files = sorted(bl_root.rglob("*.pkl"))
    if not pkl_files:
        raise FileNotFoundError(f"No BatteryLife .pkl files found in {bl_root}")

    # Load all official Life labels JSONs
    life_labels: Dict[str, float] = {}
    for jf in bl_root.rglob("*labels.json"):
        try:
            data = json.loads(jf.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                for k, v in data.items():
                    if v is not None:
                        life_labels[str(k).replace(".pkl", "")] = float(v)
        except Exception:
            pass

    rows: List[Dict[str, Any]] = []
    skipped_non_li = 0

    for pf in pkl_files:
        cohort = pf.parent.name
        if cohort.upper() in EXCLUDED_NON_LI_ION or cohort in ("NA-ion", "ZN-coin"):
            skipped_non_li += 1
            continue

        try:
            cell = pickle.loads(pf.read_bytes())
        except Exception as exc:
            logger.warning("Skipping unreadable pkl %s: %s", pf.name, exc)
            continue

        if not isinstance(cell, dict) or not cell.get("cycle_data"):
            continue

        chem = _normalize_chemistry(cell.get("cathode_material"), pf.stem, cohort)
        if chem is None or chem not in SUPPORTED_LI_ION_CHEMISTRIES:
            skipped_non_li += 1
            continue

        cell_id = str(cell.get("cell_id") or pf.stem)
        form_factor = str(cell.get("form_factor") or "cylindrical_18650")
        nom_ah_raw = cell.get("nominal_capacity_in_Ah")
        nom_ah = float(nom_ah_raw) if nom_ah_raw is not None and float(nom_ah_raw) > 0 else 2.4

        dod_frac = float(cell.get("depth_of_discharge") or 1.0)
        soc_int = cell.get("SOC_interval")
        if isinstance(soc_int, (list, tuple)) and len(soc_int) == 2:
            s_lo, s_hi = float(soc_int[0]), float(soc_int[1])
            scale = 100.0 if max(abs(s_lo), abs(s_hi)) <= 1.05 else 1.0
            dod_pct = max(5.0, abs(s_hi - s_lo) * scale)
            soc_mean_pct = 0.5 * (s_lo + s_hi) * scale
        else:
            dod_pct = float(np.clip(dod_frac * 100.0, 5.0, 100.0))
            soc_mean_pct = 50.0

        chg_c = _extract_protocol_c_rate(cell.get("charge_protocol"), default_c=0.8)
        dis_c = _extract_protocol_c_rate(cell.get("discharge_protocol"), default_c=1.0)

        cycles = cell["cycle_data"]
        # Extract per-cycle discharge capacity (Ah), cumulative throughput (Ah), and temperature
        cyc_nums: List[int] = []
        q_dis_list: List[float] = []
        temps_list: List[float] = []
        obs_chg_c: List[float] = []
        obs_dis_c: List[float] = []

        for cyc in cycles:
            qd_arr = cyc.get("discharge_capacity_in_Ah")
            if not isinstance(qd_arr, (list, np.ndarray)) or len(qd_arr) < 3:
                continue
            qd_series = pd.to_numeric(pd.Series(qd_arr), errors="coerce").dropna().to_numpy(dtype=float)
            if len(qd_series) == 0:
                continue
            qd_max = float(np.nanpercentile(qd_series, 99))
            # Filter corrupted zero/spike test cycles
            if qd_max <= 0.15 * nom_ah or qd_max > 1.25 * nom_ah:
                continue

            curr_arr = cyc.get("current_in_A")
            if isinstance(curr_arr, (list, np.ndarray)) and len(curr_arr) > 5:
                c_np = pd.to_numeric(pd.Series(curr_arr), errors="coerce").dropna().to_numpy(dtype=float)
                pos_c = c_np[c_np > 0.05 * nom_ah]
                neg_c = -c_np[c_np < -0.05 * nom_ah]
                if len(pos_c) > 0:
                    obs_chg_c.append(float(np.percentile(pos_c, 90) / nom_ah))
                if len(neg_c) > 0:
                    obs_dis_c.append(float(np.percentile(neg_c, 90) / nom_ah))

            cyc_nums.append(int(cyc.get("cycle_number", len(cyc_nums) + 1)))
            q_dis_list.append(qd_max)
            temps_list.append(_infer_temperature_c(cyc, pf.stem, cohort))

        if len(q_dis_list) < 12:
            continue

        q_arr = np.asarray(q_dis_list, dtype=float)
        # Initial reference capacity = median of initial 5 clean cycles
        q_ref = float(np.median(q_arr[: min(5, len(q_arr))]))
        if q_ref <= 0:
            continue

        eff_chg_c = float(np.clip(np.median(obs_chg_c), 0.05, 6.0)) if obs_chg_c else chg_c
        eff_dis_c = float(np.clip(np.median(obs_dis_c), 0.05, 6.0)) if obs_dis_c else dis_c
        cum_throughput_ah = np.cumsum(q_arr)
        efc_arr = cum_throughput_ah / q_ref
        soh_arr = np.clip((q_arr / q_ref) * 100.0, 35.0, 104.0)
        fade_arr = np.maximum(0.0, 100.0 - soh_arr)

        # Evenly sample up to max_samples_per_cell trajectory points per cell so long-lived cells don't dominate
        sample_indices = np.unique(
            np.linspace(0, len(q_arr) - 1, num=min(len(q_arr), max_samples_per_cell), dtype=int)
        )
        eol_label = life_labels.get(pf.stem, life_labels.get(cell_id))

        for idx in sample_indices:
            rows.append(
                {
                    "cohort": cohort,
                    "cell_id": cell_id,
                    "chemistry": chem,
                    "form_factor": form_factor,
                    "nominal_cell_capacity_ah": round(q_ref, 4),
                    "cycle_number": int(cyc_nums[idx]),
                    "equivalent_full_cycles": round(float(efc_arr[idx]), 3),
                    "cumulative_throughput_ah": round(float(cum_throughput_ah[idx]), 3),
                    "operating_temp_c": round(float(temps_list[idx]), 2),
                    "charge_c_rate": round(eff_chg_c, 3),
                    "discharge_c_rate": round(eff_dis_c, 3),
                    "dod_pct": round(dod_pct, 2),
                    "soc_mean_pct": round(soc_mean_pct, 2),
                    "measured_capacity_ah": round(float(q_arr[idx]), 5),
                    "soh_pct": round(float(soh_arr[idx]), 4),
                    "capacity_fade_pct": round(float(fade_arr[idx]), 4),
                    "documented_eol_cycles": float(eol_label) if eol_label is not None else np.nan,
                }
            )

    aging_df = pd.DataFrame(rows)
    if aging_df.empty:
        raise RuntimeError("No valid Lithium-Ion BatteryLife records extracted.")

    out_path = PROCESSED_DIR / "batterylife_li_ion_aging.parquet"
    aging_df.to_parquet(out_path, index=False)
    logger.info(
        "Saved %d standardized Li-ion aging samples across %d unique cells (%d cohorts, skipped %d non-Li-ion) -> %s",
        len(aging_df),
        aging_df["cell_id"].nunique(),
        aging_df["cohort"].nunique(),
        skipped_non_li,
        out_path.name,
    )
    return aging_df


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    preprocess_batterylife_to_parquet()

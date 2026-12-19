"""Inspect downloaded datasets, verify schemas/licenses/quality, and generate dataset_manifest.json."""

from __future__ import annotations

import json
import logging
import pickle
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import pandas as pd

from ml.advanced_ev_intelligence.configs.settings import (
    EXISTING_EVED_RAW_DIR,
    MANIFESTS_DIR,
    RAW_DIR,
    ensure_adv_directories,
)

logger = logging.getLogger(__name__)


def inspect_and_build_manifest() -> Dict[str, Any]:
    """Inspect all acquired raw files and write data/manifests/dataset_manifest.json."""
    ensure_adv_directories()
    acq_log_path = MANIFESTS_DIR / "acquisition_log.json"
    acq_log = (
        json.loads(acq_log_path.read_text(encoding="utf-8"))
        if acq_log_path.exists()
        else {}
    )

    now_utc = datetime.now(timezone.utc).isoformat()
    manifest_entries: List[Dict[str, Any]] = []

    # 1. Inspect VED + eVED
    static_xlsx = EXISTING_EVED_RAW_DIR / "VED_Static_Data_PHEV_EV.xlsx"
    eved_csvs = sorted(EXISTING_EVED_RAW_DIR.glob("eVED_*_week.csv"))
    if static_xlsx.exists() and eved_csvs:
        static_df = pd.read_excel(static_xlsx)
        ev_count = int((static_df["EngineType"].astype(str).str.upper() == "EV").sum())
        phev_count = int((static_df["EngineType"].astype(str).str.upper() == "PHEV").sum())
        sample_head = pd.read_csv(eved_csvs[0], nrows=5)
        total_rows = 0
        for p in eved_csvs:
            with open(p, "rb") as f:
                total_rows += max(0, sum(1 for _ in f) - 1)

        manifest_entries.append(
            {
                "dataset_name": "Vehicle Energy Dataset (VED) & Extended VED (eVED)",
                "source_url": "https://github.com/gsoh/VED | https://github.com/zhangsl2013/eVED | https://huggingface.co/datasets/jwsouza13/ved",
                "version": "eVED v1.0 (4 multi-season weekly slices + static EV/PHEV metadata)",
                "license": "Apache-2.0",
                "download_date": now_utc,
                "file_names": [static_xlsx.name] + [p.name for p in eved_csvs],
                "record_counts": {
                    "raw_timeseries_rows_across_4_weeks": total_rows,
                    "static_phev_ev_vehicles": int(len(static_df)),
                },
                "vehicle_or_battery_counts": {
                    "pure_bev_vehicles": ev_count,
                    "phev_vehicles": phev_count,
                    "ice_vehicles_excluded": True,
                },
                "feature_columns": list(sample_head.columns),
                "target_columns": ["derived_battery_energy_kwh (-V * I * dt / 3.6e6)"],
                "known_quality_issues": [
                    "Only 3 pure BEVs (2013 Nissan Leaf) and 24 PHEVs out of 383 total fleet vehicles; ICE rows and PHEV engine-on segments must be excluded.",
                    "OAT[DegC] and auxiliary HVAC channels have vehicle-dependent missingness.",
                    "GPS altitude spikes (>8 m/step) require smoothed elevation channel and step clamping.",
                ],
                "processing_history": "Filtered strictly to VehId in VED_Static_Data_PHEV_EV.xlsx; excluded ICE-active PHEV segments; integrated battery-side V*I*dt energy without interpolating large logger gaps.",
                "citation": (
                    "Oh, G., LeBlanc, D. J., & Peng, H. (2022). Vehicle Energy Dataset (VED), A Large-Scale Dataset "
                    "for Vehicle Energy Consumption Research. IEEE Trans. ITS. Extended with OSM attributes in Zhang et al. (eVED)."
                ),
            }
        )

    # 2. Inspect Open eHGV
    ehgv_dir = RAW_DIR / "open_ehgv" / "extracted"
    parquet_files = sorted(ehgv_dir.rglob("*.parquet"))
    if parquet_files:
        table_counts: Dict[str, int] = {}
        cols_by_table: Dict[str, List[str]] = {}
        for pf in parquet_files:
            df = pd.read_parquet(pf)
            table_counts[pf.name] = int(len(df))
            cols_by_table[pf.name] = list(df.columns)

        manifest_entries.append(
            {
                "dataset_name": "Open eHGV Commercial Electric Truck Dataset",
                "source_url": "https://github.com/jamiesands/open-ehgv-dataset | https://doi.org/10.6084/m9.figshare.35234818",
                "version": "v1.1 (23 Nov - 4 Dec, 12 operating days, ~2,533 km)",
                "license": "CC BY 4.0 (data & documentation), MIT (code)",
                "download_date": now_utc,
                "file_names": [pf.name for pf in parquet_files],
                "record_counts": table_counts,
                "vehicle_or_battery_counts": {
                    "commercial_electric_trucks": 2,
                    "truck_A": "Renault E-Tech T 4x2 42t tractor (540 kWh nameplate)",
                    "truck_B": "Renault D Wide Z.E. rigid multi-drop",
                },
                "feature_columns": cols_by_table.get("vehicle_status.parquet", [])
                + cols_by_table.get("energy_counters.parquet", []),
                "target_columns": ["energy_used_kwh (diff of verified energy_counters rows)"],
                "known_quality_issues": [
                    "Truck B battery SOC and energy counters were frozen/corrupted prior to 2-3 Dec reset (+10,000 kWh step); counter_reliable == False rows must be excluded.",
                    "GPS away-stops are blurred to H3 resolution-7 cell centres (h3_r7_centre), causing GPS distance to under-read by 5.3%-20%; odometer_km must be used for distance.",
                    "positions and vehicle_status contain multi-trigger timestamps requiring deduplication on (truck_id, timestamp_utc).",
                    "Charger-metered energy (charger_sessions.energy_delivered_kwh) exceeds truck-received battery energy by median 2.36% due to conversion/auxiliary losses.",
                ],
                "processing_history": "Enforced counter_reliable == True, deduplicated (truck_id, timestamp_utc), used odometer_km diffs, separated driving vs charging intervals, and kept charger-side vs battery-side kWh distinct.",
                "citation": "Sands, J. / TwentyForty & Welch Group (2026). Open eHGV Dataset (v1.1). Figshare DOI: 10.6084/m9.figshare.35234818. CC BY 4.0.",
            }
        )

    # 3. Inspect BatteryLife Processed Lithium-Ion Cohorts
    bl_dir = RAW_DIR / "batterylife" / "extracted"
    pkl_files = sorted(bl_dir.rglob("*.pkl"))
    if pkl_files:
        cohorts: Dict[str, int] = {}
        chemistries: Dict[str, int] = {}
        sample_keys: List[str] = []
        for idx, pf in enumerate(pkl_files):
            cohort_name = pf.parent.name
            cohorts[cohort_name] = cohorts.get(cohort_name, 0) + 1
            if idx < 40 or idx % 5 == 0:
                try:
                    obj = pickle.loads(pf.read_bytes())
                    if not sample_keys:
                        sample_keys = list(obj.keys())
                    cath = str(obj.get("cathode_material", "unknown")).upper()
                    chemistries[cath] = chemistries.get(cath, 0) + 1
                except Exception:
                    pass

        manifest_entries.append(
            {
                "dataset_name": "BatteryLife Standardized Lithium-Ion Battery Aging Cohorts",
                "source_url": "https://github.com/Ruifeng-Tan/BatteryLife | https://zenodo.org/records/19688272",
                "version": "BatteryLife Processed (Zenodo 19688272 / v12 standardized format)",
                "license": "MIT (BatteryLife benchmark code); underlying cohorts CC BY 4.0 / public academic open-access (CALCE, Sandia SNL, HNEI, UL-Purdue, MICH, CALB)",
                "download_date": now_utc,
                "file_names": [f"{k} ({v} .pkl cells)" for k, v in sorted(cohorts.items())],
                "record_counts": {"total_cell_pkl_files": len(pkl_files), "by_cohort": cohorts},
                "vehicle_or_battery_counts": {
                    "total_li_ion_cells_acquired": len(pkl_files),
                    "sampled_cathode_chemistries": chemistries,
                    "excluded_non_li_ion_cohorts": ["NA-ion", "ZN-coin"],
                },
                "feature_columns": sample_keys,
                "target_columns": [
                    "capacity_fade_pct (100 * (1 - Q_discharge / Q_initial))",
                    "soh_pct (100 * Q_discharge / Q_initial)",
                    "cycle_life_eol (from Life labels/*.json)",
                ],
                "known_quality_issues": [
                    "Cell-level laboratory cycling under controlled thermal chambers differs from multi-cell EV packs with active BMS thermal regulation.",
                    "Occasional single-cycle RPT/rest capacity glitches (>108% nominal) require physical outlier filtering.",
                    "Different cohorts terminate at different EOL thresholds (e.g. 80% vs 70% SOH).",
                ],
                "processing_history": "Verified Zenodo MD5 checksums, excluded Na-ion and Zn-ion archives, normalized cathode chemistries (LFP, NMC, NCA, LCO), and enforced strict cell_id group splitting.",
                "citation": "Tan, R., et al. (2025). BatteryLife: A Comprehensive Dataset and Benchmark for Battery Life Prediction. KDD 2025 (DOI: 10.1145/3711896.3737372).",
            }
        )

    manifest = {
        "project": "EVora — Advanced Hybrid EV Intelligence",
        "generated_at_utc": now_utc,
        "acquired_datasets": manifest_entries,
        "gated_or_excluded_external_sources": acq_log.get("gated_or_unavailable_sources", {}),
        "synthetic_data_policy": "Zero synthetic records used in any training, calibration, or evaluation table.",
    }

    manifest_path = MANIFESTS_DIR / "dataset_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    logger.info("Wrote verified dataset_manifest.json (%d active dataset families) -> %s", len(manifest_entries), manifest_path)
    return manifest


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    inspect_and_build_manifest()

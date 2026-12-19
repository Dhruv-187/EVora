"""Deterministic chronological, trip-grouped, and held-out-vehicle data splitting protocol."""

from __future__ import annotations

from typing import Dict, List, Tuple

import numpy as np
import pandas as pd

from ml.advanced_ev_intelligence.configs.settings import PROCESSED_DIR


def load_and_split_energy_datasets() -> Tuple[pd.DataFrame, Dict[str, np.ndarray], List[str]]:
    """Load processed eVED + Open eHGV tables and construct leak-free 4-way split indices.

    Splits:
      - `train`: Earliest ~62% chronological complete trips of known vehicles.
      - `cal`: Middle ~20% chronological complete trips of known vehicles (untouched during tree fitting).
      - `test_known`: Latest ~18% chronological complete trips of known vehicles.
      - `test_unseen`: 100% of trips from held-out unseen vehicles (including commercial Truck B
        and held-out eVED passenger vehicles) for cold-start and sequential Kalman evaluation.
    """
    eved_path = PROCESSED_DIR / "eved_energy_segments.parquet"
    ehgv_path = PROCESSED_DIR / "open_ehgv_driving_intervals.parquet"

    frames: List[pd.DataFrame] = []
    if eved_path.exists():
        frames.append(pd.read_parquet(eved_path))
    if ehgv_path.exists():
        frames.append(pd.read_parquet(ehgv_path))
    if not frames:
        raise FileNotFoundError("Processed energy Parquet tables not found. Run preprocess_energy.py first.")

    df = pd.concat(frames, ignore_index=True)

    # Deterministically designate unseen held-out vehicles:
    # - Commercial Truck B (if >= 2 verified intervals exist)
    # - Plus 3 eVED vehicles with moderate trip counts (>= 6 segments)
    unseen_vehicles: List[str] = []
    ehgv_vehs = df[df["dataset_source"] == "open_ehgv"]["vehicle_id"].value_counts()
    if "EHGV-TRUCK-B" in ehgv_vehs and ehgv_vehs["EHGV-TRUCK-B"] >= 2:
        unseen_vehicles.append("EHGV-TRUCK-B")

    eved_counts = df[df["dataset_source"] == "eved"]["vehicle_id"].value_counts()
    eligible_eved = [v for v, c in eved_counts.items() if 6 <= c <= 35]
    # Pick up to 3 deterministic unseen eVED vehicles
    for v in sorted(eligible_eved)[:: max(1, len(eligible_eved) // 3)][:3]:
        unseen_vehicles.append(str(v))

    unseen_set = set(unseen_vehicles)
    is_unseen = df["vehicle_id"].isin(unseen_set).to_numpy()
    test_unseen_idx = np.where(is_unseen)[0]

    # Partition known-vehicle trips chronologically by complete trip_group_id (no segment leakage!)
    known_df = df[~df["vehicle_id"].isin(unseen_set)].copy()
    train_indices: List[int] = []
    cal_indices: List[int] = []
    test_known_indices: List[int] = []

    for src, src_grp in known_df.groupby("dataset_source"):
        # Order trip groups chronologically within each dataset source
        trip_order = (
            src_grp.groupby("trip_group_id")["chronological_sort_key"]
            .min()
            .sort_values()
            .index.tolist()
        )
        n_trips = len(trip_order)
        if n_trips < 5:
            # Tiny source fallback: keep at least 1 cal and 1 test trip
            n_train = max(1, n_trips - 2)
            n_cal = max(1, (n_trips - n_train) // 2)
        else:
            n_train = int(round(0.62 * n_trips))
            n_cal = int(round(0.20 * n_trips))

        train_trips = set(trip_order[:n_train])
        cal_trips = set(trip_order[n_train : n_train + n_cal])
        test_trips = set(trip_order[n_train + n_cal :])

        for idx_val, tg in zip(src_grp.index.to_numpy(), src_grp["trip_group_id"].to_numpy()):
            if tg in train_trips:
                train_indices.append(int(idx_val))
            elif tg in cal_trips:
                cal_indices.append(int(idx_val))
            elif tg in test_trips:
                test_known_indices.append(int(idx_val))

    splits = {
        "train": np.array(sorted(train_indices), dtype=int),
        "cal": np.array(sorted(cal_indices), dtype=int),
        "test_known": np.array(sorted(test_known_indices), dtype=int),
        "test_unseen": np.array(sorted(test_unseen_idx.tolist()), dtype=int),
        "test_all": np.array(sorted(test_known_indices + test_unseen_idx.tolist()), dtype=int),
    }
    return df, splits, unseen_vehicles

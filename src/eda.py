"""Exploratory Data Analysis (EDA) for real-world EV energy and battery SOH datasets."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Dict

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns

from src.config import (
    EDA_OUTPUT_DIR,
    FEATURE_COLUMNS,
    PROCESSED_SEGMENTS_CSV,
    PROCESSED_SOH_CSV,
    PROCESSED_TRIPS_CSV,
    TARGET_COLUMN,
    ensure_directories,
)

logger = logging.getLogger(__name__)


def run_eda(
    segments_csv: Path = PROCESSED_SEGMENTS_CSV,
    trips_csv: Path = PROCESSED_TRIPS_CSV,
    soh_csv: Path = PROCESSED_SOH_CSV,
    output_dir: Path = EDA_OUTPUT_DIR,
) -> Dict[str, Any]:
    """Generate quantitative EDA summaries and visualizations for EV energy & SOH data."""
    ensure_directories()
    output_dir.mkdir(parents=True, exist_ok=True)
    sns.set_theme(style="whitegrid", palette="deep")

    segments_df = pd.read_csv(segments_csv)
    trips_df = pd.read_csv(trips_csv)
    soh_df = pd.read_csv(soh_csv)

    # 1. Compute summary statistics & correlations
    numeric_cols = [c for c in FEATURE_COLUMNS + [TARGET_COLUMN, "energy_intensity_wh_per_km", "regen_recovery_ratio"] if c in segments_df.columns]
    corr_matrix = segments_df[numeric_cols].corr(numeric_only=True)
    target_corrs = (
        corr_matrix[TARGET_COLUMN]
        .drop(labels=[TARGET_COLUMN])
        .sort_values(key=lambda s: s.abs(), ascending=False)
        .round(4)
        .to_dict()
    )

    summary_stats = segments_df[numeric_cols].describe().round(4).to_dict()
    missing_counts = segments_df[numeric_cols].isna().sum().to_dict()

    # Temperature buckets insight
    temp_bins = pd.cut(
        segments_df["ambient_temp_c"],
        bins=[-40, 0, 10, 20, 45],
        labels=["Sub-Zero (<0°C)", "Cold (0–10°C)", "Mild (10–20°C)", "Warm (>20°C)"],
    )
    temp_efficiency = (
        segments_df.groupby(temp_bins, observed=False)["energy_intensity_wh_per_km"]
        .agg(["count", "mean", "median"])
        .round(2)
        .to_dict(orient="index")
    )

    # Plot 1: Energy Consumption (kWh) & Energy Intensity (Wh/km) distributions
    fig, axes = plt.subplots(1, 2, figsize=(13, 5))
    sns.histplot(segments_df[TARGET_COLUMN], bins=40, kde=True, ax=axes[0], color="#1f77b4")
    axes[0].set_title("EV Segment Energy Consumption Distribution (kWh)")
    axes[0].set_xlabel("Energy Consumed (kWh)")
    axes[0].set_ylabel("Count")

    sns.histplot(segments_df["energy_intensity_wh_per_km"], bins=40, kde=True, ax=axes[1], color="#2ca02c")
    axes[1].axvline(
        segments_df["energy_intensity_wh_per_km"].median(),
        color="red",
        linestyle="--",
        label=f"Median: {segments_df['energy_intensity_wh_per_km'].median():.1f} Wh/km",
    )
    axes[1].set_title("Energy Intensity Distribution (Wh/km)")
    axes[1].set_xlabel("Energy Intensity (Wh/km)")
    axes[1].legend()
    plt.tight_layout()
    fig.savefig(output_dir / "01_energy_distributions.png", dpi=150)
    plt.close(fig)

    # Plot 2: Ambient Temperature & HVAC Impact on Energy Intensity (Wh/km)
    fig, axes = plt.subplots(1, 2, figsize=(13, 5))
    plot_df = segments_df.copy()
    plot_df["temp_band"] = temp_bins
    sns.boxplot(data=plot_df, x="temp_band", y="energy_intensity_wh_per_km", ax=axes[0], hue="temp_band", legend=False)
    axes[0].set_title("Ambient Temperature Impact on EV Efficiency")
    axes[0].set_xlabel("Ambient Temperature Band")
    axes[0].set_ylabel("Energy Intensity (Wh/km)")
    axes[0].tick_params(axis="x", rotation=15)

    sns.scatterplot(
        data=segments_df.sample(min(len(segments_df), 1500), random_state=42),
        x="avg_speed_kmh",
        y="energy_intensity_wh_per_km",
        hue="ambient_temp_c",
        palette="coolwarm",
        alpha=0.65,
        ax=axes[1],
    )
    axes[1].set_title("Average Speed vs Energy Intensity (Colored by Temp °C)")
    axes[1].set_xlabel("Average Speed (km/h)")
    axes[1].set_ylabel("Energy Intensity (Wh/km)")
    plt.tight_layout()
    fig.savefig(output_dir / "02_temp_and_speed_impact.png", dpi=150)
    plt.close(fig)

    # Plot 3: Distance & Elevation Gain vs Energy Consumption (kWh)
    fig, axes = plt.subplots(1, 2, figsize=(13, 5))
    sample_df = segments_df.sample(min(len(segments_df), 1500), random_state=42)
    sns.scatterplot(
        data=sample_df,
        x="distance_km",
        y=TARGET_COLUMN,
        hue="is_pure_ev",
        alpha=0.65,
        ax=axes[0],
    )
    axes[0].set_title("Trip/Segment Distance vs Energy Consumption")
    axes[0].set_xlabel("Distance (km)")
    axes[0].set_ylabel("Energy Consumed (kWh)")

    sns.scatterplot(
        data=sample_df,
        x="avg_gradient",
        y="energy_intensity_wh_per_km",
        alpha=0.6,
        color="#ff7f0e",
        ax=axes[1],
    )
    axes[1].set_title("Road Gradient vs Energy Intensity")
    axes[1].set_xlabel("Average Gradient (m/m)")
    axes[1].set_ylabel("Energy Intensity (Wh/km)")
    plt.tight_layout()
    fig.savefig(output_dir / "03_distance_and_gradient.png", dpi=150)
    plt.close(fig)

    # Plot 4: Feature Correlation Heatmap
    fig, ax = plt.subplots(figsize=(12, 9))
    sns.heatmap(
        corr_matrix,
        annot=True,
        fmt=".2f",
        cmap="RdBu_r",
        center=0.0,
        square=True,
        linewidths=0.5,
        annot_kws={"size": 7},
        ax=ax,
    )
    ax.set_title("Real EV Telemetry Feature Correlation Matrix")
    plt.tight_layout()
    fig.savefig(output_dir / "04_correlation_heatmap.png", dpi=150)
    plt.close(fig)

    # Plot 5: Real Battery SOH Degradation Trajectories
    fig, axes = plt.subplots(1, 2, figsize=(13, 5))
    soh_plot = soh_df.copy()
    soh_plot["test_date"] = pd.to_datetime(soh_plot["test_date"], errors="coerce")
    top_batteries = soh_plot["battery_id"].value_counts().head(8).index.tolist()
    for bid in top_batteries:
        sub = soh_plot[soh_plot["battery_id"] == bid].sort_values("rpt_number")
        axes[0].plot(sub["rpt_number"], sub["soh_percent"], marker="o", markersize=3, label=str(bid))
    axes[0].axhline(80.0, color="red", linestyle="--", label="80% SOH Threshold")
    axes[0].set_title("Measured Battery SOH Trajectories Across RPT Cycles")
    axes[0].set_xlabel("Reference Performance Test (RPT #)")
    axes[0].set_ylabel("Measured SOH (%)")
    axes[0].legend(fontsize=8, ncol=2)

    latest_soh = soh_plot.sort_values("rpt_number").groupby("battery_id").last()["soh_percent"]
    sns.histplot(latest_soh, bins=15, kde=True, ax=axes[1], color="#9467bd")
    axes[1].axvline(80.0, color="red", linestyle="--", label="80% Service Threshold")
    axes[1].set_title("Distribution of Latest Measured SOH Across Packs")
    axes[1].set_xlabel("Latest Measured SOH (%)")
    axes[1].legend()
    plt.tight_layout()
    fig.savefig(output_dir / "05_battery_soh_degradation.png", dpi=150)
    plt.close(fig)

    eda_report = {
        "dataset_overview": {
            "full_ev_trips_count": int(len(trips_df)),
            "ml_training_segments_count": int(len(segments_df)),
            "unique_vehicles": int(segments_df["vehicle_id"].nunique()),
            "pure_ev_segments": int((segments_df["is_pure_ev"] == 1).sum()),
            "phev_electric_only_segments": int((segments_df["is_pure_ev"] == 0).sum()),
            "weeks_covered": sorted(segments_df["week_file"].unique().tolist()),
            "soh_records_count": int(len(soh_df)),
            "soh_unique_batteries": int(soh_df["battery_id"].nunique()),
            "soh_min_pct": round(float(soh_df["soh_percent"].min()), 2),
            "soh_max_pct": round(float(soh_df["soh_percent"].max()), 2),
        },
        "energy_highlights": {
            "mean_energy_kwh": round(float(segments_df[TARGET_COLUMN].mean()), 4),
            "median_energy_kwh": round(float(segments_df[TARGET_COLUMN].median()), 4),
            "mean_wh_per_km": round(float(segments_df["energy_intensity_wh_per_km"].mean()), 2),
            "median_wh_per_km": round(float(segments_df["energy_intensity_wh_per_km"].median()), 2),
            "mean_regen_recovery_ratio": round(float(segments_df["regen_recovery_ratio"].mean()), 4),
            "ambient_temp_range_c": [
                round(float(segments_df["ambient_temp_c"].min()), 2),
                round(float(segments_df["ambient_temp_c"].max()), 2),
            ],
        },
        "temperature_band_efficiency_wh_per_km": temp_efficiency,
        "target_correlations": target_corrs,
        "missing_value_counts": {k: int(v) for k, v in missing_counts.items()},
        "summary_statistics": summary_stats,
        "generated_plots": [
            str(output_dir / "01_energy_distributions.png"),
            str(output_dir / "02_temp_and_speed_impact.png"),
            str(output_dir / "03_distance_and_gradient.png"),
            str(output_dir / "04_correlation_heatmap.png"),
            str(output_dir / "05_battery_soh_degradation.png"),
        ],
    }

    report_path = output_dir / "eda_summary.json"
    report_path.write_text(json.dumps(eda_report, indent=2), encoding="utf-8")
    logger.info("EDA complete! Saved 5 plots and summary -> %s", report_path)
    return eda_report


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    run_eda()

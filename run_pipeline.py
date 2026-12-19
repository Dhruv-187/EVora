"""One-command end-to-end runner for the Member 3 ML & Battery Intelligence pipeline."""

from __future__ import annotations

import argparse
import logging

from scripts.demo_fleet_workflow import run_fleet_demo
from src.data_downloader import download_datasets
from src.eda import run_eda
from src.telemetry_processor import preprocess_eved_datasets, preprocess_soh_dataset
from src.train_models import train_and_evaluate


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run the EV Fleet ML & Battery Intelligence end-to-end pipeline."
    )
    parser.add_argument(
        "--skip-download",
        action="store_true",
        help="Skip downloading raw datasets (use already-downloaded local files).",
    )
    parser.add_argument(
        "--force-download",
        action="store_true",
        help="Re-download raw datasets even if cached locally.",
    )
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
    )

    if not args.skip_download:
        logging.info("STEP 1/5: Downloading real-world EV telemetry (eVED) & battery SOH datasets...")
        download_datasets(force=args.force_download)

    logging.info("STEP 2/5: Preprocessing raw EV telemetry and SOH datasets...")
    preprocess_eved_datasets()
    preprocess_soh_dataset()

    logging.info("STEP 3/5: Running Exploratory Data Analysis (EDA)...")
    run_eda()

    logging.info("STEP 4/5: Training & evaluating Random Forest and XGBoost models...")
    best_model, _ = train_and_evaluate()
    logging.info("Selected best model: %s", best_model)

    logging.info("STEP 5/5: Running fleet battery monitoring, telemetry & multi-stop SOC demo...")
    run_fleet_demo()


if __name__ == "__main__":
    main()

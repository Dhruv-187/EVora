"""Download real-world EV driving telemetry (eVED) and battery SOH datasets."""

from __future__ import annotations

import logging
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional

from src.config import (
    DEFAULT_EVED_WEEKS,
    EVED_HF_BASE,
    EVED_RAW_DIR,
    EVED_STATIC_PHEV_EV_URL,
    SOH_DICTIONARY_URL,
    SOH_HEALTH_URL,
    SOH_RAW_DIR,
    ensure_directories,
)

logger = logging.getLogger(__name__)


def _download_file(url: str, destination: Path, force: bool = False) -> Path:
    """Stream-download a remote file to disk with skip-if-exists behavior."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.exists() and destination.stat().st_size > 0 and not force:
        logger.info("Using cached dataset file: %s (%.2f MB)", destination.name, destination.stat().st_size / 1e6)
        return destination

    logger.info("Downloading %s -> %s", url, destination)
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "EV-Battery-Intelligence/1.0"},
    )
    tmp_path = destination.with_suffix(destination.suffix + ".part")
    try:
        with urllib.request.urlopen(request, timeout=180) as response, open(tmp_path, "wb") as out_file:
            while True:
                chunk = response.read(1024 * 256)
                if not chunk:
                    break
                out_file.write(chunk)
        tmp_path.replace(destination)
        logger.info("Downloaded %s (%.2f MB)", destination.name, destination.stat().st_size / 1e6)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise
    return destination


def download_datasets(
    eved_weeks: Optional[List[str]] = None,
    force: bool = False,
) -> Dict[str, object]:
    """Download real-world eVED EV telemetry files and EV battery SOH health dataset.

    Args:
        eved_weeks: List of weekly eVED filenames to download. Defaults to multi-season subset.
        force: If True, re-download files even if already present locally.

    Returns:
        Dictionary of downloaded local file paths.
    """
    ensure_directories()
    weeks = eved_weeks or DEFAULT_EVED_WEEKS

    static_path = _download_file(
        EVED_STATIC_PHEV_EV_URL,
        EVED_RAW_DIR / "VED_Static_Data_PHEV_EV.xlsx",
        force=force,
    )

    eved_csv_paths: List[Path] = []
    for week_filename in weeks:
        url = f"{EVED_HF_BASE}/eVED/{week_filename}"
        dest = EVED_RAW_DIR / week_filename
        eved_csv_paths.append(_download_file(url, dest, force=force))

    soh_health_path = _download_file(
        SOH_HEALTH_URL,
        SOH_RAW_DIR / "final_battery_health_dataset.csv",
        force=force,
    )
    soh_dict_path = _download_file(
        SOH_DICTIONARY_URL,
        SOH_RAW_DIR / "DATA_DICTIONARY.csv",
        force=force,
    )

    return {
        "eved_static": static_path,
        "eved_weeks": eved_csv_paths,
        "soh_health": soh_health_path,
        "soh_dictionary": soh_dict_path,
    }


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    paths = download_datasets()
    print(f"Downloaded {len(paths['eved_weeks'])} eVED weekly files + static metadata + battery SOH dataset.")

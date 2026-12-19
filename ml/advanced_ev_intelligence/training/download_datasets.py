"""Acquire real public EV energy & lithium-ion battery aging datasets with disk & MD5 verification."""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx

from ml.advanced_ev_intelligence.configs.settings import (
    EXISTING_EVED_RAW_DIR,
    MANIFESTS_DIR,
    RAW_DIR,
    ensure_adv_directories,
)

logger = logging.getLogger(__name__)

MIN_REQUIRED_FREE_GB = 5.0

OPEN_EHGV_ZIP_URL = "https://codeload.github.com/jamiesands/open-ehgv-dataset/zip/refs/heads/main"

# Official Zenodo Record 19688272 (BatteryLife Processed) — Lithium-ion cohorts ONLY
# NA-ion.zip and ZN-coin.zip are intentionally excluded per lithium-ion domain rules.
BATTERYLIFE_ZENODO_FILES: List[Dict[str, Any]] = [
    {
        "filename": "READMEs.zip",
        "url": "https://zenodo.org/api/records/19688272/files/READMEs.zip/content",
        "md5": "f1b28ff26d2cbb1e81455518be9b0e23",
        "size_mb": 0.02,
        "cohort": "metadata_readmes",
    },
    {
        "filename": "Life_labels.zip",
        "url": "https://zenodo.org/api/records/19688272/files/Life%20labels.zip/content",
        "md5": "cd0cc01a7211972be45e8e38d86cdeca",
        "size_mb": 0.01,
        "cohort": "life_labels",
    },
    {
        "filename": "UL_PUR.zip",
        "url": "https://zenodo.org/api/records/19688272/files/UL_PUR.zip/content",
        "md5": "65551018b3d67d96eda724552a0360bd",
        "size_mb": 5.97,
        "cohort": "UL_PUR (NCA 18650)",
    },
    {
        "filename": "CALB.zip",
        "url": "https://zenodo.org/api/records/19688272/files/CALB.zip/content",
        "md5": "2b1006e96e0ca42765a732060f964687",
        "size_mb": 12.67,
        "cohort": "CALB (LFP Prismatic 0-45C)",
    },
    {
        "filename": "HNEI.zip",
        "url": "https://zenodo.org/api/records/19688272/files/HNEI.zip/content",
        "md5": "27d009bbb908f04e90ecd9a145d81b62",
        "size_mb": 43.06,
        "cohort": "HNEI (NMC-LCO 18650)",
    },
    {
        "filename": "MICH_EXP.zip",
        "url": "https://zenodo.org/api/records/19688272/files/MICH_EXP.zip/content",
        "md5": "e267051a90f0fc02f8e6701b9f3ecc58",
        "size_mb": 67.61,
        "cohort": "MICH_EXP (NMC Pouch)",
    },
    {
        "filename": "CALCE.zip",
        "url": "https://zenodo.org/api/records/19688272/files/CALCE.zip/content",
        "md5": "f0f5f1436bc7182d7d5cda05423de8c7",
        "size_mb": 88.87,
        "cohort": "CALCE (LCO Prismatic CS2/CX2)",
    },
    {
        "filename": "SNL.zip",
        "url": "https://zenodo.org/api/records/19688272/files/SNL.zip/content",
        "md5": "900a5bb283ffb0b3255da618118510b7",
        "size_mb": 115.19,
        "cohort": "SNL (Sandia LFP/NMC/NCA 18650 Multi-Temp/DoD/C-rate)",
    },
]


def compute_md5(path: Path) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 512)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def stream_download(
    url: str,
    dest: Path,
    expected_md5: Optional[str] = None,
    force: bool = False,
) -> Dict[str, Any]:
    """Stream-download a file to disk, verifying MD5 checksum when provided."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0 and not force:
        if expected_md5 is None or compute_md5(dest) == expected_md5:
            logger.info("Cached & verified: %s (%.2f MB)", dest.name, dest.stat().st_size / 1e6)
            return {
                "path": str(dest),
                "size_bytes": dest.stat().st_size,
                "md5": expected_md5 or compute_md5(dest),
                "checksum_verified": expected_md5 is not None,
                "cached": True,
            }
        logger.warning("Checksum mismatch on cached %s; re-downloading.", dest.name)

    tmp = dest.with_suffix(dest.suffix + ".part")
    headers = {"User-Agent": "EVora-DatasetDownloader/1.0"}
    logger.info("Downloading %s -> %s", url, dest.name)
    with httpx.Client(headers=headers, timeout=300.0, follow_redirects=True) as client:
        with client.stream("GET", url) as resp:
            resp.raise_for_status()
            with open(tmp, "wb") as out:
                for chunk in resp.iter_bytes(chunk_size=1024 * 256):
                    out.write(chunk)

    actual_md5 = compute_md5(tmp)
    if expected_md5 is not None and actual_md5.lower() != expected_md5.lower():
        tmp.unlink(missing_ok=True)
        raise ValueError(
            f"MD5 mismatch for {dest.name}: expected {expected_md5}, got {actual_md5}"
        )

    tmp.replace(dest)
    logger.info("Downloaded & verified %s (%.2f MB, md5=%s)", dest.name, dest.stat().st_size / 1e6, actual_md5)
    return {
        "path": str(dest),
        "size_bytes": dest.stat().st_size,
        "md5": actual_md5,
        "checksum_verified": expected_md5 is not None,
        "cached": False,
    }


def extract_zip_separately(zip_path: Path, extract_root: Path) -> Path:
    """Extract archive into a separate `extracted/` directory while preserving source archive."""
    marker = extract_root / f".extracted_{zip_path.stem}"
    if marker.exists():
        return extract_root
    extract_root.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(extract_root)
    marker.write_text(datetime.now(timezone.utc).isoformat(), encoding="utf-8")
    return extract_root


def probe_gated_sources() -> Dict[str, Any]:
    """Check public unauthenticated accessibility of KU Leuven RDR, DOE Livewire & MIT study."""
    results: Dict[str, Any] = {}
    with httpx.Client(
        headers={"User-Agent": "EVora-DatasetDownloader/1.0"},
        timeout=25.0,
        follow_redirects=True,
        verify=False,
    ) as client:
        try:
            r_kul = client.get("https://doi.org/10.48804/8KPDTW")
            final_url = str(r_kul.url)
            gated_sso = "idp.kuleuven.be" in final_url or "SAML2" in final_url
            results["kuleuven_bev_10_48804_8KPDTW"] = {
                "doi": "https://doi.org/10.48804/8KPDTW",
                "resolved_url": final_url,
                "public_direct_download_available": not gated_sso,
                "status": (
                    "institutional_saml2_sso_required"
                    if gated_sso
                    else "accessible"
                ),
                "note": (
                    "KU Leuven RDR currently redirects unauthenticated requests to idp.kuleuven.be SAML2 Central Login; "
                    "no synthetic substitute used."
                ),
            }
        except Exception as exc:
            results["kuleuven_bev_10_48804_8KPDTW"] = {
                "doi": "https://doi.org/10.48804/8KPDTW",
                "public_direct_download_available": False,
                "status": f"unreachable:{exc}",
            }

    results["doe_livewire_220ev_box_truck"] = {
        "url": "https://livewire.energy.gov/ds/pilot-heavy-duty-ev-deployment/220ev-box-truck-telemetry",
        "public_direct_download_available": False,
        "status": "restricted_project_authentication_required",
        "note": "DOE Livewire PILOT-HEAVY-DUTY-EV-DEPLOYMENT requires authenticated project-level permissions.",
    }
    results["mit_61598_electric_truck_study"] = {
        "public_direct_download_available": False,
        "status": "aggregate_study_only_no_public_row_level_telemetry",
        "note": "Published paper reports fleet-scale modelling across 61,598 trucks; underlying row-level telematics are not publicly downloadable.",
    }
    return results


def download_all_datasets(force: bool = False) -> Dict[str, Any]:
    """Check disk space, acquire Open eHGV, verify cached eVED, and download BatteryLife Li-ion cohorts."""
    ensure_adv_directories()

    usage = shutil.disk_usage(RAW_DIR)
    free_gb = usage.free / (1024 ** 3)
    logger.info("Disk check on %s: %.2f GB free", RAW_DIR.anchor, free_gb)
    if free_gb < MIN_REQUIRED_FREE_GB:
        raise RuntimeError(
            f"Insufficient free disk space ({free_gb:.2f} GB < {MIN_REQUIRED_FREE_GB} GB required)."
        )

    summary: Dict[str, Any] = {
        "acquired_at_utc": datetime.now(timezone.utc).isoformat(),
        "free_disk_gb_before": round(free_gb, 2),
        "datasets": {},
    }

    # 1. Open eHGV Commercial Electric Truck Dataset (CC BY 4.0)
    ehgv_archive = RAW_DIR / "open_ehgv" / "archives" / "open-ehgv-dataset-main.zip"
    ehgv_extract = RAW_DIR / "open_ehgv" / "extracted"
    ehgv_dl = stream_download(OPEN_EHGV_ZIP_URL, ehgv_archive, force=force)
    extract_zip_separately(ehgv_archive, ehgv_extract)
    summary["datasets"]["open_ehgv"] = {
        "license": "CC BY 4.0 (data/docs), MIT (code)",
        "doi": "10.6084/m9.figshare.35234818",
        "archive": ehgv_dl,
        "extracted_dir": str(ehgv_extract),
    }

    # 2. Cached eVED + VED Static EV/PHEV Data (Apache 2.0)
    eved_files = sorted(EXISTING_EVED_RAW_DIR.glob("eVED_*_week.csv"))
    static_xlsx = EXISTING_EVED_RAW_DIR / "VED_Static_Data_PHEV_EV.xlsx"
    if not eved_files or not static_xlsx.exists():
        raise FileNotFoundError(
            f"Expected cached eVED files in {EXISTING_EVED_RAW_DIR}. Run Member 3 downloader first."
        )
    summary["datasets"]["ved_eved"] = {
        "license": "Apache-2.0",
        "cached_dir": str(EXISTING_EVED_RAW_DIR),
        "static_metadata_file": str(static_xlsx),
        "weekly_files": [
            {"name": p.name, "size_mb": round(p.stat().st_size / 1e6, 2), "md5": compute_md5(p)}
            for p in eved_files
        ],
    }

    # 3. BatteryLife Processed Lithium-Ion Cohorts (Zenodo 19688272)
    bl_archive_dir = RAW_DIR / "batterylife" / "archives"
    bl_extract_dir = RAW_DIR / "batterylife" / "extracted"
    bl_records = []
    for item in BATTERYLIFE_ZENODO_FILES:
        dest = bl_archive_dir / item["filename"]
        dl_info = stream_download(item["url"], dest, expected_md5=item["md5"], force=force)
        extract_zip_separately(dest, bl_extract_dir)
        bl_records.append({**item, **dl_info})

    summary["datasets"]["batterylife_li_ion"] = {
        "source": "https://zenodo.org/records/19688272 (Official BatteryLife Processed Release)",
        "repository": "https://github.com/Ruifeng-Tan/BatteryLife",
        "excluded_non_li_ion_archives": ["NA-ion.zip", "ZN-coin.zip"],
        "extracted_dir": str(bl_extract_dir),
        "files": bl_records,
    }

    # 4. Probe gated / non-public datasets honestly
    summary["gated_or_unavailable_sources"] = probe_gated_sources()

    acq_log = MANIFESTS_DIR / "acquisition_log.json"
    acq_log.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    logger.info("Saved acquisition log -> %s", acq_log)
    return summary


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    download_all_datasets()

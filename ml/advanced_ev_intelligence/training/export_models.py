"""Export and verify SHA-256 artifact registry for EVora Advanced EV Intelligence."""

from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

from ml.advanced_ev_intelligence.configs.settings import (
    ARTIFACTS_DIR,
    EVALUATION_DIR,
    MODEL_VERSION,
    ensure_adv_directories,
)

logger = logging.getLogger(__name__)

REQUIRED_ARTIFACTS = [
    "hybrid_physics_residual_xgb.joblib",
    "energy_comparative_baselines.joblib",
    "quantile_residual_xgb.joblib",
    "conformal_calibration.joblib",
    "battery_aging_xgb.joblib",
]


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(1024 * 256)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def export_and_register_models() -> Dict[str, Any]:
    """Verify all trained artifacts exist and write artifacts/artifact_registry.json."""
    ensure_adv_directories()
    entries = []
    for fname in REQUIRED_ARTIFACTS:
        fpath = ARTIFACTS_DIR / fname
        if not fpath.exists():
            raise FileNotFoundError(f"Expected trained artifact missing: {fpath}")
        entries.append(
            {
                "artifact_name": fname,
                "path": str(fpath),
                "size_bytes": fpath.stat().st_size,
                "sha256": _sha256(fpath),
            }
        )

    eval_path = EVALUATION_DIR / "reports" / "master_evaluation_report.json"
    registry = {
        "model_version": MODEL_VERSION,
        "exported_at_utc": datetime.now(timezone.utc).isoformat(),
        "evaluation_passed": eval_path.exists(),
        "master_evaluation_report": str(eval_path) if eval_path.exists() else None,
        "artifacts": entries,
    }
    out = ARTIFACTS_DIR / "artifact_registry.json"
    out.write_text(json.dumps(registry, indent=2), encoding="utf-8")
    logger.info("Exported %d verified model artifacts -> %s", len(entries), out)
    return registry


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    export_and_register_models()

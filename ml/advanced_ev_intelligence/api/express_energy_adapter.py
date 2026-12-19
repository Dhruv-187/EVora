"""Feature-flagged Express / Fleet-Optimizer client adapter for EVora FastAPI ML inference."""

from __future__ import annotations

import os
from typing import Any, Callable, Dict, Optional

import httpx

from ml.advanced_ev_intelligence.configs.settings import FEATURE_FLAG_ENV


class EVoraExpressEnergyAdapter:
    """Feature-flagged client bridge connecting Express/Fleet routing to EVora FastAPI ML.

    Honors `EVORA_ADVANCED_ML_ENABLED`:
      - When disabled (default `false`), returns the existing validated model / physics fallback
        without calling advanced endpoints or mislabeling fallback outputs.
      - When enabled (`true`), queries `/energy/predict/conformal` (or `/fleet/tco/evaluate`)
        and falls back cleanly if the ML service is unreachable or outside its validated domain.
    """

    def __init__(
        self,
        base_url: str = "http://127.0.0.1:8000",
        http_client: Optional[Any] = None,
        fallback_kwh_per_km: float = 0.21,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self._client = http_client
        self.fallback_kwh_per_km = fallback_kwh_per_km

    @staticmethod
    def is_flag_enabled() -> bool:
        val = os.environ.get(FEATURE_FLAG_ENV, "false").strip().lower()
        return val in ("1", "true", "yes", "on")

    def _local_fallback(self, payload: Dict[str, Any], reason: str) -> Dict[str, Any]:
        dist = max(0.0, float(payload.get("distance_km", 0.0)))
        payload_kg = max(0.0, float(payload.get("payload_kg") or 0.0))
        expected_kwh = round(dist * self.fallback_kwh_per_km * (1.0 + 0.00012 * payload_kg), 4)
        return {
            "expected_energy_kwh": expected_kwh,
            "conservative_energy_kwh": round(expected_kwh * 1.18, 4),
            "prediction_source": "mathematical_fallback_adapter",
            "provenance_label": "Scenario Assumption",
            "advanced_ml_used": False,
            "fallback_reason": reason,
        }

    def request_route_energy(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Request route energy estimate respecting EVORA_ADVANCED_ML_ENABLED and fallback safety."""
        if not self.is_flag_enabled():
            # When flag is disabled, call legacy /energy/predict if client exists, else local fallback
            if self._client is not None:
                try:
                    resp = self._client.post(
                        "/energy/predict",
                        json={
                            "distance_km": payload["distance_km"],
                            "avg_speed_kmh": payload.get("avg_speed_kmh", 45.0),
                            "elevation_gain_m": payload.get("elevation_gain_m", 15.0),
                            "elevation_loss_m": payload.get("elevation_loss_m", 15.0),
                            "ambient_temp_c": payload.get("ambient_temp_c", 16.0),
                            "vehicle_weight_kg": float(payload.get("curb_mass_kg") or 1800.0)
                            + float(payload.get("payload_kg") or 0.0),
                        },
                    )
                    if resp.status_code == 200:
                        body = resp.json()
                        kwh = float(body["predicted_energy_kwh"])
                        return {
                            "expected_energy_kwh": kwh,
                            "conservative_energy_kwh": round(kwh * 1.15, 4),
                            "prediction_source": body["prediction_source"],
                            "provenance_label": "Existing Validated Model",
                            "advanced_ml_used": False,
                            "fallback_reason": f"{FEATURE_FLAG_ENV}_disabled",
                        }
                except Exception:
                    pass
            return self._local_fallback(payload, reason=f"{FEATURE_FLAG_ENV}_disabled")

        # Feature flag is ENABLED -> query advanced /energy/predict/conformal
        try:
            if self._client is not None:
                resp = self._client.post("/energy/predict/conformal", json=payload)
            else:
                with httpx.Client(base_url=self.base_url, timeout=5.0) as client:
                    resp = client.post("/energy/predict/conformal", json=payload)

            if resp.status_code != 200:
                return self._local_fallback(payload, reason=f"http_status_{resp.status_code}")

            data = resp.json()
            return {
                "expected_energy_kwh": data["expected_energy_kwh"],
                "conservative_energy_kwh": data["conservative_energy_kwh"],
                "energy_margin_kwh": data["energy_margin_kwh"],
                "prediction_source": data["prediction_source"],
                "provenance_label": data["provenance_label"],
                "within_training_range": data["within_training_range"],
                "vehicle_adaptation_status": data["vehicle_adaptation_status"],
                "warnings": data.get("warnings", []),
                "advanced_ml_used": True,
            }
        except Exception as exc:
            return self._local_fallback(payload, reason=f"service_unavailable:{exc}")

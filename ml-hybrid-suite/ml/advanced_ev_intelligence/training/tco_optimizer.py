"""CLI entrypoint to evaluate Multi-Objective TCO sensitivity and Open eHGV real tariff accuracy."""

from __future__ import annotations

import json
import logging
from typing import Any, Dict

import numpy as np
import pandas as pd

from ml.advanced_ev_intelligence.configs.settings import (
    EVALUATION_DIR,
    PROCESSED_DIR,
    TCODefaultConfig,
    ensure_adv_directories,
)
from ml.advanced_ev_intelligence.tco.tco_optimizer import (
    MultiObjectiveTCOOptimizer,
    RouteOptionInput,
)

__all__ = ["MultiObjectiveTCOOptimizer", "RouteOptionInput", "evaluate_tco_and_sensitivity"]

logger = logging.getLogger(__name__)


def evaluate_tco_and_sensitivity() -> Dict[str, Any]:
    """Audit charger-vs-battery tariff reconciliation on Open eHGV & run TCO sensitivity sweep."""
    ensure_adv_directories()
    opt = MultiObjectiveTCOOptimizer()

    # 1. Real Open eHGV depot charger tariff & conversion-loss verification
    ehgv_charge_path = PROCESSED_DIR / "open_ehgv_charging_tco.parquet"
    tariff_audit: Dict[str, Any] = {}
    if ehgv_charge_path.exists():
        cdf = pd.read_parquet(ehgv_charge_path)
        valid_cost = cdf.dropna(subset=["energy_delivered_kwh", "interval_cost_gbp", "night_energy_share"])
        valid_cost = valid_cost[valid_cost["energy_delivered_kwh"] > 5.0].copy()
        if len(valid_cost) > 0:
            night_rate = float(valid_cost["night_rate_gbp_per_kwh"].iloc[0])
            day_rate = float(valid_cost["day_rate_gbp_per_kwh"].iloc[0])
            calc_cost = valid_cost["energy_delivered_kwh"] * (
                valid_cost["night_energy_share"] * night_rate
                + (1.0 - valid_cost["night_energy_share"]) * day_rate
            )
            cost_mae_gbp = float(np.mean(np.abs(calc_cost - valid_cost["interval_cost_gbp"])))
            eff_s = cdf["observed_charging_efficiency"].dropna()
            eff_s = eff_s[(eff_s > 0.70) & (eff_s <= 1.0)]
            tariff_audit = {
                "n_verified_depot_sessions": int(len(valid_cost)),
                "configured_night_rate_gbp_per_kwh": round(night_rate, 4),
                "configured_day_rate_gbp_per_kwh": round(day_rate, 4),
                "interval_electricity_cost_mae_gbp": round(cost_mae_gbp, 5),
                "median_observed_battery_over_charger_efficiency": (
                    round(float(eff_s.median()), 4) if len(eff_s) > 0 else 0.976
                ),
            }

    # 2. Candidate 4-way route TCO comparison & parameter sensitivity sweep
    sample_routes = [
        RouteOptionInput(
            route_id="R-ECO",
            route_name="Low-Speed Flat Arterial",
            distance_km=42.0,
            duration_min=64.0,
            avg_speed_kmh=39.4,
            elevation_gain_m=35.0,
            elevation_loss_m=35.0,
            resilience_score=82.0,
            charge_c_rate=0.5,
        ),
        RouteOptionInput(
            route_id="R-FAST",
            route_name="Express Highway (DC Fast Charge)",
            distance_km=46.5,
            duration_min=44.0,
            avg_speed_kmh=63.4,
            elevation_gain_m=110.0,
            elevation_loss_m=95.0,
            resilience_score=74.0,
            charge_c_rate=1.8,
        ),
        RouteOptionInput(
            route_id="R-RESILIENT",
            route_name="Multi-Charger Ring Corridor",
            distance_km=44.0,
            duration_min=53.0,
            avg_speed_kmh=49.8,
            elevation_gain_m=50.0,
            elevation_loss_m=50.0,
            resilience_score=93.5,
            charge_c_rate=0.8,
            night_tariff_share=0.5,
        ),
    ]

    base_cmp = opt.compare_routes(sample_routes, deadline_min=58.0, battery_chemistry="NMC")

    # Sensitivity to replacement battery price ($95/kWh, $135/kWh, $190/kWh) and tariff ($0.14, $0.22, $0.36/kWh)
    sensitivity_grid = []
    for rep_price in (95.0, 135.0, 190.0):
        for elec_tariff in (0.14, 0.22, 0.36):
            cfg = TCODefaultConfig(
                electricity_tariff_per_kwh=elec_tariff,
                pack_replacement_cost_per_kwh=rep_price,
            )
            ev_r = opt.evaluate_single_route_tco(
                sample_routes[2], deadline_min=58.0, battery_chemistry="NMC", tco_config=cfg
            )
            sensitivity_grid.append(
                {
                    "pack_replacement_cost_per_kwh": rep_price,
                    "electricity_tariff_per_kwh": elec_tariff,
                    "electricity_cost": ev_r.electricity_cost,
                    "estimated_battery_wear_cost": ev_r.estimated_battery_wear_cost,
                    "total_estimated_cost": ev_r.total_estimated_cost,
                }
            )

    report = {
        "open_ehgv_real_tariff_and_charger_efficiency_audit": tariff_audit,
        "strategic_4way_route_comparison": base_cmp.to_dict(),
        "sensitivity_analysis_r_resilient": sensitivity_grid,
    }
    out = EVALUATION_DIR / "reports" / "tco_evaluation_report.json"
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    logger.info("TCO evaluation & sensitivity report saved -> %s", out)
    return report


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s | %(levelname)s | %(message)s")
    evaluate_tco_and_sensitivity()

"""Multi-Objective TCO Layer combining Head A (Grid Electricity), Head B (Battery Wear), and SLA Lateness."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional

from ml.advanced_ev_intelligence.battery_aging.aging_model import (
    BatteryAgingPredictor,
    BatteryDegradationPrediction,
)
from ml.advanced_ev_intelligence.configs.settings import TCODefaultConfig
from ml.advanced_ev_intelligence.conformal.conformal_quantile import (
    ConformalEnergyPrediction,
    ConformalQuantileEnergyPredictor,
)


@dataclass
class RouteOptionInput:
    """Candidate route & charging plan submitted for multi-objective TCO scoring."""

    route_id: str
    route_name: str
    distance_km: float
    duration_min: float
    avg_speed_kmh: float
    elevation_gain_m: float = 0.0
    elevation_loss_m: float = 0.0
    stop_ratio: float = 0.12
    ambient_temp_c: float = 15.0
    hvac_power_kw: float = 0.6
    resilience_score: float = 75.0
    charge_c_rate: float = 0.8
    discharge_c_rate: float = 0.5
    night_tariff_share: float = 0.0
    night_electricity_tariff_per_kwh: Optional[float] = None


@dataclass
class RouteTCOEvaluation:
    """Full TCO, conformal feasibility, and uncertainty decomposition for one candidate route."""

    route_id: str
    route_name: str
    distance_km: float
    duration_min: float
    resilience_score: float
    expected_battery_energy_kwh: float
    conservative_battery_energy_kwh: float
    charger_grid_energy_kwh: float
    conservative_feasible: bool
    expected_feasible: bool
    electricity_cost: float
    estimated_battery_wear_cost: Optional[float]
    wear_included_in_tco: bool
    configured_sla_penalty: float
    total_estimated_cost: float
    cost_uncertainty: float
    chemistry_domain_status: str
    provenance_labels: List[str]
    assumptions: Dict[str, Any]
    warnings: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class MultiRouteComparisonReport:
    """4-way strategic route comparison required by Section 06."""

    minimum_energy_route_id: Optional[str]
    fastest_feasible_route_id: Optional[str]
    minimum_estimated_tco_route_id: Optional[str]
    most_resilient_feasible_route_id: Optional[str]
    evaluations: List[RouteTCOEvaluation]
    assumptions: Dict[str, Any]
    warnings: List[str]

    def to_dict(self) -> Dict[str, Any]:
        return {
            "minimum_energy_route_id": self.minimum_energy_route_id,
            "fastest_feasible_route_id": self.fastest_feasible_route_id,
            "minimum_estimated_tco_route_id": self.minimum_estimated_tco_route_id,
            "most_resilient_feasible_route_id": self.most_resilient_feasible_route_id,
            "evaluations": [e.to_dict() for e in self.evaluations],
            "assumptions": self.assumptions,
            "warnings": self.warnings,
        }


class MultiObjectiveTCOOptimizer:
    """Evaluates Electricity Cost + Calibrated Battery Wear Cost + SLA Penalty across candidate routes."""

    def __init__(
        self,
        conformal_predictor: Optional[ConformalQuantileEnergyPredictor] = None,
        aging_predictor: Optional[BatteryAgingPredictor] = None,
    ) -> None:
        self.conformal = conformal_predictor or ConformalQuantileEnergyPredictor()
        self.aging = aging_predictor or BatteryAgingPredictor()

    def evaluate_single_route_tco(
        self,
        route: RouteOptionInput,
        vehicle_id: str = "EV-FLEET-01",
        vehicle_class: str = "light_commercial_van",
        curb_mass_kg: Optional[float] = None,
        payload_kg: Optional[float] = None,
        nominal_battery_kwh: float = 68.0,
        usable_battery_kwh: Optional[float] = None,
        start_soc_pct: float = 80.0,
        min_reserve_soc_pct: float = 12.0,
        battery_chemistry: str = "NMC",
        cell_format: str = "pouch",
        current_equivalent_full_cycles: float = 250.0,
        pack_thermal_management: str = "active_liquid_bms",
        deadline_min: Optional[float] = None,
        nominal_coverage: float = 0.95,
        tco_config: Optional[TCODefaultConfig] = None,
    ) -> RouteTCOEvaluation:
        """Compute full TCO breakdown without forcing uncalibrated wear outside validated domains."""
        cfg = tco_config or TCODefaultConfig()
        eff_usable_kwh = usable_battery_kwh if usable_battery_kwh is not None else nominal_battery_kwh * 0.92
        avail_dispatch_kwh = max(0.0, eff_usable_kwh * ((start_soc_pct - min_reserve_soc_pct) / 100.0))

        conf: ConformalEnergyPrediction = self.conformal.predict_conformal(
            nominal_coverage=nominal_coverage,
            distance_km=route.distance_km,
            duration_min=route.duration_min,
            avg_speed_kmh=route.avg_speed_kmh,
            vehicle_id=vehicle_id,
            vehicle_class=vehicle_class,
            curb_mass_kg=curb_mass_kg,
            payload_kg=payload_kg,
            nominal_battery_kwh=nominal_battery_kwh,
            stop_ratio=route.stop_ratio,
            elevation_gain_m=route.elevation_gain_m,
            elevation_loss_m=route.elevation_loss_m,
            ambient_temp_c=route.ambient_temp_c,
            hvac_power_kw=route.hvac_power_kw,
            start_soc_pct=start_soc_pct,
        )

        # Head A: Distinguish battery-side kWh from grid/charger-side kWh
        eta_chg = float(max(0.55, min(0.99, cfg.charger_efficiency)))
        grid_energy_kwh = conf.expected_energy_kwh / eta_chg
        grid_upper_kwh = conf.conservative_energy_kwh / eta_chg

        day_rate = float(cfg.electricity_tariff_per_kwh)
        night_rate = (
            float(route.night_electricity_tariff_per_kwh)
            if route.night_electricity_tariff_per_kwh is not None
            else day_rate * 0.62
        )
        n_share = max(0.0, min(1.0, float(route.night_tariff_share)))
        blended_tariff = (1.0 - n_share) * day_rate + n_share * night_rate
        elec_cost = round(grid_energy_kwh * blended_tariff, 4)
        elec_unc = round((grid_upper_kwh - grid_energy_kwh) * blended_tariff, 4)

        # Head B: Battery degradation & depreciation (only included when domain is calibrated!)
        dod_trip_pct = min(95.0, max(10.0, (conf.expected_energy_kwh / eff_usable_kwh) * 100.0))
        deg: BatteryDegradationPrediction = self.aging.predict_degradation(
            chemistry=battery_chemistry,
            cell_format=cell_format,
            current_equivalent_full_cycles=current_equivalent_full_cycles,
            operating_temp_c=route.ambient_temp_c,
            charge_c_rate=route.charge_c_rate,
            discharge_c_rate=route.discharge_c_rate,
            dod_pct=dod_trip_pct,
            soc_mean_pct=max(15.0, start_soc_pct - 0.5 * dod_trip_pct),
            vehicle_nominal_battery_kwh=nominal_battery_kwh,
            trip_battery_energy_kwh=conf.expected_energy_kwh,
            pack_thermal_management=pack_thermal_management,
            tco_config=cfg,
            compute_wear_cost=True,
        )

        wear_included = bool(deg.calibrated and deg.battery_wear_cost is not None)
        wear_val = float(deg.battery_wear_cost) if wear_included and deg.battery_wear_cost is not None else 0.0
        wear_unc = float(deg.battery_wear_cost_uncertainty or 0.0) if wear_included else 0.0

        # Configured SLA lateness penalty
        late_min = max(0.0, route.duration_min - deadline_min) if deadline_min is not None else 0.0
        sla_cost = round(late_min * float(cfg.sla_penalty_per_late_min), 4)

        total_cost = round(elec_cost + wear_val + sla_cost, 4)
        total_unc = round(float((elec_unc ** 2 + wear_unc ** 2) ** 0.5), 4)

        exp_feasible = bool(conf.expected_energy_kwh <= avail_dispatch_kwh)
        cons_feasible = bool(conf.conservative_energy_kwh <= avail_dispatch_kwh)

        prov = [conf.provenance_label, "Scenario Assumption"]
        if wear_included:
            prov.append("Battery Wear Estimate")
        else:
            prov.append("Out of Training Domain")

        warnings = list(dict.fromkeys([*conf.warnings, *deg.warnings]))
        if not wear_included:
            warnings.append(
                "Battery wear excluded from TCO sum because chemistry/operating domain is Not Calibrated; "
                "optimizer continues safely using electricity + SLA cost."
            )

        assumptions = {
            "electricity_tariff_day_per_kwh": day_rate,
            "blended_tariff_per_kwh": round(blended_tariff, 4),
            "charger_efficiency": eta_chg,
            "sla_penalty_per_late_min": cfg.sla_penalty_per_late_min,
            "currency": cfg.currency,
            **deg.assumptions,
        }

        return RouteTCOEvaluation(
            route_id=route.route_id,
            route_name=route.route_name,
            distance_km=route.distance_km,
            duration_min=route.duration_min,
            resilience_score=route.resilience_score,
            expected_battery_energy_kwh=conf.expected_energy_kwh,
            conservative_battery_energy_kwh=conf.conservative_energy_kwh,
            charger_grid_energy_kwh=round(grid_energy_kwh, 4),
            conservative_feasible=cons_feasible,
            expected_feasible=exp_feasible,
            electricity_cost=elec_cost,
            estimated_battery_wear_cost=deg.battery_wear_cost if wear_included else None,
            wear_included_in_tco=wear_included,
            configured_sla_penalty=sla_cost,
            total_estimated_cost=total_cost,
            cost_uncertainty=total_unc,
            chemistry_domain_status=deg.chemistry_domain_status,
            provenance_labels=prov,
            assumptions=assumptions,
            warnings=warnings,
        )

    def compare_routes(
        self,
        routes: List[RouteOptionInput],
        **kwargs: Any,
    ) -> MultiRouteComparisonReport:
        """Evaluate all candidate routes and identify the 4 required strategic winners."""
        evals = [self.evaluate_single_route_tco(r, **kwargs) for r in routes]
        feasible_pool = [e for e in evals if e.conservative_feasible] or [
            e for e in evals if e.expected_feasible
        ] or evals

        min_energy = min(feasible_pool, key=lambda e: e.expected_battery_energy_kwh) if feasible_pool else None
        fastest = min(feasible_pool, key=lambda e: e.duration_min) if feasible_pool else None
        min_tco = min(feasible_pool, key=lambda e: e.total_estimated_cost) if feasible_pool else None
        most_resilient = max(feasible_pool, key=lambda e: e.resilience_score) if feasible_pool else None

        all_warnings: List[str] = []
        for e in evals:
            for w in e.warnings:
                if w not in all_warnings:
                    all_warnings.append(w)

        return MultiRouteComparisonReport(
            minimum_energy_route_id=min_energy.route_id if min_energy else None,
            fastest_feasible_route_id=fastest.route_id if fastest else None,
            minimum_estimated_tco_route_id=min_tco.route_id if min_tco else None,
            most_resilient_feasible_route_id=most_resilient.route_id if most_resilient else None,
            evaluations=evals,
            assumptions=evals[0].assumptions if evals else {},
            warnings=all_warnings,
        )

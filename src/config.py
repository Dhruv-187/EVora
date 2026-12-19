"""Central configuration for paths, real EV dataset sources, and domain defaults."""

from pathlib import Path

# Project directory structure
PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
RAW_DATA_DIR = DATA_DIR / "raw"
EVED_RAW_DIR = RAW_DATA_DIR / "eved"
SOH_RAW_DIR = RAW_DATA_DIR / "soh"
PROCESSED_DATA_DIR = DATA_DIR / "processed"

MODELS_DIR = PROJECT_ROOT / "models"
OUTPUTS_DIR = PROJECT_ROOT / "outputs"
EDA_OUTPUT_DIR = OUTPUTS_DIR / "eda"
EVAL_OUTPUT_DIR = OUTPUTS_DIR / "evaluation"
REPORTS_OUTPUT_DIR = OUTPUTS_DIR / "reports"

# Real-world public dataset URLs (Hugging Face open mirrors, no API keys needed)
EVED_HF_BASE = "https://huggingface.co/datasets/jwsouza13/ved/resolve/main"
EVED_STATIC_PHEV_EV_URL = f"{EVED_HF_BASE}/VED_Static_Data_PHEV%26EV.xlsx"

# Multi-season selection of weekly eVED files (Fall, Early Winter, Deep Winter, Peak Summer)
# Gives diverse ambient temperatures (-15°C to +32°C), HVAC loads, speeds, and gradients.
DEFAULT_EVED_WEEKS = [
    "eVED_171101_week.csv",  # Nov 2017 (Autumn)
    "eVED_171206_week.csv",  # Dec 2017 (Early Winter)
    "eVED_180110_week.csv",  # Jan 2018 (Deep Winter)
    "eVED_180718_week.csv",  # Jul 2018 (Peak Summer)
]

SOH_HF_BASE = (
    "https://huggingface.co/datasets/TarunSitaraman/"
    "second-life-ev-battery-datasets/resolve/main"
)
SOH_HEALTH_URL = f"{SOH_HF_BASE}/final_battery_health_dataset.csv"
SOH_DICTIONARY_URL = f"{SOH_HF_BASE}/DATA_DICTIONARY.csv"

# Processed dataset file paths
PROCESSED_TRIPS_CSV = PROCESSED_DATA_DIR / "ev_trips_processed.csv"
PROCESSED_SEGMENTS_CSV = PROCESSED_DATA_DIR / "ev_segments_processed.csv"
PROCESSED_SOH_CSV = PROCESSED_DATA_DIR / "battery_soh_processed.csv"
SAMPLE_REAL_TELEMETRY_CSV = PROCESSED_DATA_DIR / "sample_real_ev_telemetry.csv"

# Model artifact paths
BEST_MODEL_PATH = MODELS_DIR / "best_energy_model.joblib"
RF_MODEL_PATH = MODELS_DIR / "random_forest_energy_model.joblib"
XGB_MODEL_PATH = MODELS_DIR / "xgboost_energy_model.joblib"
MODEL_METADATA_PATH = MODELS_DIR / "model_metadata.json"
EVALUATION_METRICS_PATH = MODELS_DIR / "evaluation_metrics.json"

# ML Feature columns used for kWh energy consumption prediction
FEATURE_COLUMNS = [
    "distance_km",
    "duration_min",
    "avg_speed_kmh",
    "max_speed_kmh",
    "std_speed_kmh",
    "stop_ratio",
    "elevation_gain_m",
    "elevation_loss_m",
    "avg_gradient",
    "ambient_temp_c",
    "hvac_power_kw",
    "vehicle_weight_kg",
    "start_soc_pct",
    "avg_speed_limit_kmh",
    "is_pure_ev",
]

TARGET_COLUMN = "energy_consumed_kwh"

# Battery & fleet operational defaults
DEFAULT_RESERVE_SOC_PCT = 15.0       # Minimum recommended arrival/safety SOC buffer
DEFAULT_CRITICAL_SOC_PCT = 10.0      # Critical threshold requiring urgent charging
DEFAULT_TARGET_CHARGE_SOC_PCT = 80.0 # Fast-charging sweet spot target
DEFAULT_USABLE_WINDOW_RATIO = 0.92   # Typical OEM usable vs gross pack ratio if unspecified
DEFAULT_REFERENCE_VEHICLE_WEIGHT_KG = 1600.0
RANDOM_SEED = 42


def ensure_directories() -> None:
    """Create all project data, model, and output directories if absent."""
    for directory in (
        RAW_DATA_DIR,
        EVED_RAW_DIR,
        SOH_RAW_DIR,
        PROCESSED_DATA_DIR,
        MODELS_DIR,
        EDA_OUTPUT_DIR,
        EVAL_OUTPUT_DIR,
        REPORTS_OUTPUT_DIR,
    ):
        directory.mkdir(parents=True, exist_ok=True)

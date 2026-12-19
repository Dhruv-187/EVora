from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Runtime configuration loaded from environment variables or a local .env file."""

    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "VoltGuard Charging Intelligence API"
    app_version: str = "1.0.0"

    ocm_api_key: str = ""
    ocm_base_url: str = "https://api.openchargemap.io/v3/poi/"
    ocm_timeout_sec: float = 15.0
    ocm_max_results: int = 100

    cache_ttl_sec: int = 900
    allow_fallback_snapshot: bool = True
    fallback_snapshot_path: Path = BASE_DIR / "app" / "data" / "fallback_snapshot.json"

    ocpi_locations_url: str = ""
    ocpi_auth_token: str = ""
    ocpi_timeout_sec: float = 10.0

    # Member 1: Route Intelligence settings
    ors_api_key: str = ""
    ors_base_url: str = "https://api.openrouteservice.org"
    ors_timeout_sec: float = 15.0
    allow_route_fallback: bool = True
    nominatim_base_url: str = "https://nominatim.openstreetmap.org"
    nominatim_user_agent: str = "VoltRoute-RouteIntel/1.0"
    nominatim_timeout_sec: float = 10.0


settings = Settings()

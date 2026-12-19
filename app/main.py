from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.routers import along_route, chargers, fleet, integration, routes, scheduling

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description=(
        "VoltRoute API combining Member 1 (Route Intelligence), "
        "Member 2 (Charging Intelligence), and Member 4 "
        "(Fleet Optimization & Resilience) with a pluggable mathematical "
        "energy fallback for Member 3."
    ),
)

# Open CORS for local development with Member 5's React/Vite frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(fleet.router)
app.include_router(integration.router)
app.include_router(routes.router)
app.include_router(chargers.router)
app.include_router(along_route.router)
app.include_router(scheduling.router)


@app.get("/", tags=["Health"])
async def root() -> dict[str, object]:
    return {
        "service": "voltroute-api",
        "version": settings.app_version,
        "docs": "/docs",
        "health": "/health",
        "endpoints": [
            "POST /fleet/optimize",
            "POST /routes/reliability",
            "POST /resilience/simulate",
            "POST /fleet/replan",
            "POST /routes/plan-with-charging",
            "POST /routes/alternatives",
            "POST /routes/matrix",
            "POST /routes/detour",
            "GET /chargers",
            "POST /chargers/along-route",
            "POST /charging/schedule",
        ],
    }


@app.get("/health", tags=["Health"])
async def health() -> dict[str, str]:
    return {
        "status": "ok",
        "service": "voltguard-charging-intelligence",
        "version": settings.app_version,
    }

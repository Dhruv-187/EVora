# VoltRoute Backend — Complete Implementation Documentation (`implement.md`)

> **Stack:** Node.js (v24+, ES Modules) · Express.js · Native `fetch` · Native `node:test`
> **Architecture:** Role-based modular structure (`administrator/`, `driver/`, `shared/`)
> **Members Implemented:** Member 1 (Route Intelligence), Member 2 (Charging Intelligence), Member 4 (Fleet Optimization & Resilience) + pluggable mathematical fallback for Member 3 (ML & Battery Intelligence)

---

## 1. High-Level Architecture

The backend is divided cleanly by **who uses each endpoint** (`administrator` vs `driver`), while keeping common configuration, upstream API clients, physics models, and fallback snapshots inside `shared/` so zero logic is duplicated.

```mermaid
flowchart TB
    FE["Frontend (Member 5: React + Leaflet)"] --> App["Express App (src/app.js)"]

    subgraph Roles["Role-Based Routers"]
        AdminR["administrator/router.js"]
        DriverR["driver/router.js"]
    end

    App --> AdminR
    App --> DriverR

    subgraph AdminS["Administrator Services (Fleet & Dispatch)"]
        Opt["fleetOptimizer.js"]
        Rel["reliability.js"]
        Res["resilience.js"]
        Sched["scheduler.js"]
    end

    subgraph DriverS["Driver Services (Navigation & Charging)"]
        RC["routeCharging.js"]
        Det["detour.js"]
    end

    subgraph SharedS["Shared Infrastructure (src/shared/)"]
        OCM["ocmClient.js + normalizer.js"]
        OCPI["ocpiAdapter.js"]
        ORS["orsClient.js + geocoder.js"]
        Graph["routeGraph.js"]
        Spatial["spatialMatcher.js"]
        Dur["durationModel.js + ranking.js"]
        Eng["energyAdapter.js + feasibility.js"]
        Cfg["config.js + fallback_snapshot.json"]
    end

    AdminR --> Opt
    AdminR --> Rel
    AdminR --> Res
    AdminR --> Sched
    DriverR --> RC
    DriverR --> Det
    DriverR --> OCM
    DriverR --> ORS

    Opt --> Rel
    Opt --> Sched
    Res --> Rel
    Res --> Sched
    Rel --> RC
    Rel --> Eng
    RC --> Det
    RC --> Spatial
    RC --> Dur
    RC --> OCM
    RC --> OCPI
    Det --> ORS
    ORS --> Graph
```

---

## 2. Complete Folder Structure

```text
VoltRoute/Backend/
├── package.json                          # ESM config, scripts (start, dev, test), deps: express, cors, dotenv
├── .env                                  # Local secrets/config (never commit)
├── .env.example                          # Template of all supported environment variables
├── README.md                             # Quick-start guide
├── implement.md                          # This complete technical reference
├── src/
│   ├── server.js                         # Starts HTTP listener on PORT (default 8002)
│   ├── app.js                            # Configures CORS, JSON parser, /, /health, mounts role routers
│   │
│   ├── administrator/                    # Fleet manager / dispatch / outage resilience APIs
│   │   ├── router.js                     # POST /fleet/optimize, /routes/reliability,
│   │   │                                 #      /resilience/simulate, /fleet/replan, /charging/schedule
│   │   └── services/
│   │       ├── fleetOptimizer.js         # Assigns delivery orders to optimal feasible EVs + schedules charging
│   │       ├── reliability.js            # Evaluates candidate routes & computes 0–100 Resilience Score
│   │       ├── resilience.js             # Simulates primary charger outages & dynamically replans affected trips
│   │       └── scheduler.js              # Conflict-free multi-bay charging slot scheduler + station stats
│   │
│   ├── driver/                           # Driver navigation, detour & charger discovery APIs
│   │   ├── router.js                     # GET  /chargers
│   │   │                                 # POST /chargers/along-route, /routes/alternatives,
│   │   │                                 #      /routes/matrix, /routes/detour, /routes/plan-with-charging
│   │   ├── shared-bridge.js              # Re-exports geocoder & GeocoderError for driver router
│   │   └── services/
│   │       ├── detour.js                 # Calculates baseline vs charger-stopover road detour
│   │       └── routeCharging.js          # Matches chargers along a route & attaches road detours
│   │
│   └── shared/                           # Reusable config, data & core algorithms
│       ├── config.js                     # Loads Backend/.env into typed settings object
│       ├── data/
│       │   └── fallback_snapshot.json    # 6 sample Delhi/NCR OCM POIs (incl. 1 non-operational depot)
│       └── services/
│           ├── ocmClient.js              # Open Charge Map v3 client + TTL cache + snapshot fallback
│           ├── ocpiAdapter.js            # Pluggable OCPI 2.2.1 live availability enrichment
│           ├── normalizer.js             # Maps OCM POI & StatusTypeID/ConnectionTypeID to canonical schema
│           ├── spatialMatcher.js         # Pure-JS equirectangular projection & point-to-polyline distance
│           ├── durationModel.js          # Effective kW cap, efficiency loss & CC-CV taper model
│           ├── ranking.js                # 0–100 station score & operator-diverse backup selection
│           ├── geocoder.js               # OSM Nominatim geocoder + TTL cache + offline gazetteer
│           ├── orsClient.js              # OpenRouteService v2 client + honest estimated_fallback
│           ├── routeGraph.js             # Pure-JS nearest-neighbor multi-stop / TSP ordering
│           ├── energyAdapter.js          # Pluggable energy estimator (mathematical_fallback for M3)
│           └── feasibility.js            # SOC reserve margin, mandatory vs preventive charging
│
└── tests/
    ├── core.test.js                      # Unit tests (normalization, spatial, duration, scheduler, OCPI, TSP, energy)
    └── api.test.js                       # End-to-end HTTP tests against Express app
```

---

## 3. How Every Module Works

### 3.1 Shared Infrastructure (`src/shared/`)

| File | Responsibility & Working |
| --- | --- |
| `config.js` | Reads `Backend/.env` using `dotenv` and exports normalized booleans, numbers, timeouts (converted to ms), cache TTL, and file paths. |
| `normalizer.js` | Converts raw Open Charge Map POIs into canonical charger objects. Handles both full and `compact=true` OCM responses by reading `StatusTypeID` and `ConnectionTypeID`. Maps aliases (`"CCS (Type 2)"` → `"CCS2"`, `"Type 2 (Socket Only)"` → `"Type2"`, etc.). **Enforces guardrail:** static listings always set `live_availability_status: "unknown"`. |
| `ocmClient.js` | Queries `https://api.openchargemap.io/v3/poi/` using native `fetch` with `AbortController` timeout and in-memory TTL cache (keyed by rounded `lat/lon/radius` or `bbox`). Indexes fetched stations by ID for scheduler lookups. If `OCM_API_KEY` is missing or the request fails/times out, serves `fallback_snapshot.json` with `availability_source: "ocm_cached_snapshot"`. |
| `ocpiAdapter.js` | Checks if `OCPI_LOCATIONS_URL` is configured. When absent, returns a no-op provider (`isActive: false`) keeping live status `"unknown"`. When active, fetches OCPI `/locations`, maps EVSE statuses (`AVAILABLE`, `CHARGING`, `RESERVED`, `OUTOFORDER`), matches stations by ID or ~50 m proximity, and marks `availability_source: "ocpi_live"`. |
| `spatialMatcher.js` | Pure-JS replacement for Shapely. Projects WGS84 `[lon, lat]` into a local equirectangular metric plane (`km`) around the route centroid. Computes exact point-to-segment perpendicular distance (`distance_from_route_km`) and cumulative progress along the route (`distance_along_route_km`). Filters to `corridor_km` and sorts along the route. |
| `durationModel.js` | Computes `effective_power_kw = min(connector_power_kw, vehicle_max_power_kw)` based on AC/DC type. Applies charger efficiency (`0.90` default) and a **piecewise CC-CV taper**: DC charges at `100%` (0–80% SOC), `55%` (80–90% SOC), and `25%` (90–100% SOC); AC tapers to `65%` above 90%. Adds plug-in overhead (`2 min` default). |
| `ranking.js` | Scores compatible stations **0–100**: proximity to route (`35 pts`), effective power (`30 pts`), operational status (`20 pts`), verified live availability (`10 pts` — **only** when `ocpi_live`), and multi-bay redundancy (`5 pts`). When selecting backups, gives a `+10` tie-break boost to stations operated by a **different operator** than the primary so single-operator outages don't knock out backups. |
| `geocoder.js` | Converts addresses to `[lon, lat]` using free **OpenStreetMap Nominatim** with compliant `User-Agent` and TTL cache. Coordinates passed directly skip geocoding. If Nominatim fails/misses offline and `ALLOW_ROUTE_FALLBACK=true`, checks a small Delhi/NCR gazetteer labeled `source: "fallback_gazetteer"`. |
| `orsClient.js` | Async client for **OpenRouteService v2** (`POST /v2/directions/{profile}/geojson` and `POST /v2/matrix/{profile}`) with TTL cache. Without `ORS_API_KEY`, generates clearly labeled `estimated_fallback` routes using haversine distance × urban tortuosity (`1.28×`–`1.58×`), interpolated curved alternative polylines (so routes separate visually on a map), and profile speeds (`32 km/h` car, `28 km/h` HGV, `18 km/h` e-bike). |
| `routeGraph.js` | Pure-JS replacement for NetworkX ordering. Given pairwise distance/duration matrices, runs a deterministic nearest-neighbor traversal starting at index `0` (supports both open tours and fixed-end `origin → waypoints → destination`) and computes total km/min. |
| `energyAdapter.js` | Pluggable interface for **Member 3**. Uses `mathematical_fallback`: `energy_kwh = distance_km × base_kwh_per_km × (1 + 0.15 × payload_ratio) × traffic_factor`. |
| `feasibility.js` | Projects `arrival_soc = current_soc - (energy_kwh / battery_capacity_kwh) × 100`. Flags **mandatory charging** when `arrival_soc < min_reserve_soc_pct` and **preventive charging** when within `10%` above reserve. |

---

### 3.2 Driver Services (`src/driver/`)

- **`detour.js`**: Computes the baseline route (`origin → destination`) and the two stopover legs (`origin → charger`, `charger → destination`) in parallel via `orsClient.getDirections`. Calculates non-negative `extra_distance_km`, `extra_duration_min`, leg summaries, and optional combined GeoJSON `LineString`.
- **`routeCharging.js`**: Reusable bridge called by both `POST /chargers/along-route` and Member 4's reliability engine.
  1. Expands route bbox by `corridor_km` and fetches chargers via `ocmClient`.
  2. Enriches live availability via `ocpiAdapter` (if active).
  3. Matches chargers along the polyline via `spatialMatcher`.
  4. Filters compatible connectors, calculates CC-CV durations, scores stations, and picks primary + operator-diverse backups.
  5. When `include_road_detours: true`, calls `detour.js` for primary & backup stations and attaches real `road_detour` extra km/min.

---

### 3.3 Administrator Services (`src/administrator/`)

- **`scheduler.js`**: Conflict-free multi-bay charging slot scheduler.
  1. Sorts jobs by `(priority ASC, latest_departure_time ASC, arrival_time ASC)`.
  2. Tracks booked intervals `[start, end + turnaround_buffer_min]` per `(station_id, connector_type, bay_index)`.
  3. Picks the earliest feasible non-overlapping slot on the primary station, or spills over to a backup station when allowed.
  4. Counts `conflicts_prevented` and emits plain-English `conflict_notes`.
  5. Aggregates per-station utilization (sessions count, total kWh scheduled, busy minutes, peak concurrent connectors via sweep-line event sorting).
- **`reliability.js`**: Combines Member 1 candidate routes/detours + Member 2 along-route chargers + `energyAdapter` + `feasibility` to produce a **0–100 Resilience Score** per route:
  - **Battery margin:** `0–30 pts`
  - **Reachable backup diversity:** `0–25 pts` (0 backups = 6 pts w/ primary, 1 backup = 16 pts, 2+ backups = 25 pts)
  - **Detour efficiency:** `0–20 pts` (linear decay to 0 at 15 km detour)
  - **Deadline buffer:** `0–15 pts` (0 if exceeds deadline)
  - **Operational confidence:** `0–10 pts` (`10` for `ocpi_live`, `7.5` for OCM `operational`, `2` otherwise)
  Generates a human-readable explanation sentence for every candidate route.
- **`fleetOptimizer.js`**: Assigns delivery orders to the most suitable EVs.
  1. Filters out `(vehicle, order)` pairs that violate `max_payload_kg`.
  2. Evaluates feasible candidate routes via `reliability.js`.
  3. Scores each feasible pair by priority bonus + resilience score − energy/detour penalties.
  4. Runs deterministic greedy max-utility assignment respecting `max_orders_per_vehicle` (default `1`).
  5. Reports unassigned orders with explicit reasons (`payload_exceeded`, `insufficient_battery`, `deadline_infeasible`, `no_vehicle_available`).
  6. Feeds mandatory (and optional preventive) charging stops into `scheduler.js` to return a conflict-free fleet charging schedule.
- **`resilience.js`**:
  - `simulateOutage`: Takes active `assignments` and `failed_station_ids`, checks which trips relied on a failed primary station, re-evaluates candidate routes excluding failed stations, and classifies each trip as `unaffected`, `rerouted_to_backup`, or `stranded`.
  - `replanFleetAfterOutage`: Keeps unaffected assignments untouched (removing failed IDs from their backup lists), dynamically replans only affected trips to the best remaining operational backup/route, and rebuilds the conflict-free charging schedule.

---

## 4. End-to-End Workflows

### 4.1 Driver Flow — `POST /routes/plan-with-charging`

```mermaid
sequenceDiagram
    participant Client as Driver App / Frontend
    participant DR as driver/router.js
    participant Geo as geocoder.js
    participant ORS as orsClient.js
    participant RC as routeCharging.js
    participant OCM as ocmClient.js
    participant Det as detour.js
    participant Sch as scheduler.js

    Client->>DR: POST /routes/plan-with-charging
    DR->>Geo: Resolve origin, destination, waypoints
    DR->>ORS: Fetch candidate routes (alternatives)
    loop For each candidate route
        DR->>RC: analyzeRouteChargers(route, vehicle)
        RC->>OCM: Fetch stations in buffered bbox
        RC->>Det: Calculate road detour for primary & backups
        RC-->>DR: Ranked stations + durations + detours
    end
    opt include_schedule = true
        DR->>Sch: Build conflict-free charging slot
        Sch-->>DR: Proposed schedule
    end
    DR-->>Client: Recommended route + plans + schedule + warnings
```

### 4.2 Administrator Flow — Optimize → Simulate Outage → Replan

```mermaid
sequenceDiagram
    participant Admin as Fleet Dashboard
    participant AR as administrator/router.js
    participant Opt as fleetOptimizer.js
    participant Rel as reliability.js
    participant Res as resilience.js
    participant Sch as scheduler.js

    Admin->>AR: POST /fleet/optimize (vehicles, orders)
    AR->>Opt: optimizeFleet()
    Opt->>Rel: Evaluate candidate routes per feasible (vehicle, order)
    Opt->>Sch: Schedule mandatory & preventive charging stops
    Opt-->>Admin: Assignments + resilience scores + charging schedule

    Admin->>AR: POST /resilience/simulate (assignments, failed_station_ids)
    AR->>Res: simulateOutage()
    Res-->>Admin: Affected / rerouted / stranded impact summary

    Admin->>AR: POST /fleet/replan (assignments, failed_station_ids)
    AR->>Res: replanFleetAfterOutage()
    Res->>Rel: Re-score routes excluding failed stations
    Res->>Sch: Rebuild conflict-free charging schedule
    Res-->>Admin: Updated assignments + updated schedule
```

---

## 5. Complete API Reference

| Role | Method | Endpoint | Purpose |
| --- | --- | --- | --- |
| Core | `GET` | `/` | Service info + grouped `administrator_endpoints` and `driver_endpoints` |
| Core | `GET` | `/health` | Health check (`{ status: "ok" }`) |
| **Administrator** | `POST` | `/fleet/optimize` | Assign orders to EVs, pick resilient routes, schedule charging |
| **Administrator** | `POST` | `/routes/reliability` | Score candidate routes (0–100), check SOC feasibility & preventive charging |
| **Administrator** | `POST` | `/resilience/simulate` | Simulate primary charging station outages & assess fleet impact |
| **Administrator** | `POST` | `/fleet/replan` | Dynamically replan affected assignments excluding failed stations |
| **Administrator** | `POST` | `/charging/schedule` | Multi-bay conflict-free charging schedule + utilization stats |
| **Driver** | `POST` | `/routes/plan-with-charging` | End-to-end candidate routes + chargers + detours + optional schedule |
| **Driver** | `POST` | `/routes/alternatives` | Geocode addresses & generate candidate routes with GeoJSON geometry |
| **Driver** | `POST` | `/routes/matrix` | Pairwise distance/duration matrix + multi-stop TSP order |
| **Driver** | `POST` | `/routes/detour` | Baseline vs charger-stopover road detour calculation |
| **Driver** | `GET` | `/chargers` | Fetch/filter stations by `lat/lon/radius_km` or `bbox`, connector, power |
| **Driver** | `POST` | `/chargers/along-route` | Corridor matching, CC-CV durations, primary/backup ranking (+ optional detours) |

### Coordinate Convention
All geometries and route endpoints follow **GeoJSON `[lon, lat]`** order:
```json
{
  "type": "LineString",
  "coordinates": [[77.2167, 28.6315], [77.3261, 28.5708]]
}
```
Query parameters on `GET /chargers` use explicit `lat` and `lon` fields.

---

## 6. Data-Honesty Guardrails

Every response explicitly labels where its data came from so the frontend never misleads a fleet manager:

1. **Chargers (`OCM` vs `OCPI`):**
   - Static Open Charge Map listings always report `live_availability_status: "unknown"` and `availability_source: "ocm_static_listing"` (or `"ocm_cached_snapshot"` when offline).
   - Confirmed live status (`"available"`, `"occupied"`, `"out_of_service"`) is set **only** when `availability_source === "ocpi_live"`.
2. **Routing (`ORS` vs Fallback):**
   - Without `ORS_API_KEY` (or when ORS is unreachable), `data_source` is always `"estimated_fallback"` with a warning.
3. **Energy Prediction (`Member 3`):**
   - Until Member 3's ML microservice is connected, `energy_source` is always `"mathematical_fallback"` with a warning.

---

## 7. Environment Variables (`.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8002` | Express server port |
| `OCM_API_KEY` | *(empty)* | Open Charge Map API key (falls back to `fallback_snapshot.json` if empty) |
| `OCM_TIMEOUT_SEC` | `15` | Timeout before falling back to snapshot |
| `CACHE_TTL_SEC` | `900` | In-memory TTL cache duration (15 min) |
| `ALLOW_FALLBACK_SNAPSHOT` | `true` | Toggle offline charger snapshot fallback |
| `OCPI_LOCATIONS_URL` | *(empty)* | Optional OCPI 2.2.1 `/locations` live feed URL |
| `OCPI_AUTH_TOKEN` | *(empty)* | Optional OCPI Bearer/Token credential |
| `ORS_API_KEY` | *(empty)* | Optional OpenRouteService key (`estimated_fallback` used if empty) |
| `ALLOW_ROUTE_FALLBACK` | `true` | Toggle fallback routing/gazetteer |
| `NOMINATIM_USER_AGENT` | `VoltRoute-RouteIntel/1.0` | Required header for OSM Nominatim |

---

## 8. Setup, Run & Verification

```powershell
cd C:\Users\Tushar.LAPTOP-MCPUGNCD\OneDrive\Desktop\My_Projects\VoltRoute\Backend
npm install
Copy-Item .env.example .env   # optional: add OCM_API_KEY / ORS_API_KEY
npm run dev                   # watch mode (auto-reloads on edits)
# or: npm start
npm test                      # runs native node:test suite (10/10 tests)
```

### Current Verification Status
- `tests/core.test.js` — 6 unit tests covering normalization & honesty guardrail, spatial corridor matching, CC-CV duration taper, conflict-free scheduling & backup spillover, OCPI enrichment, fallback routes/matrix/TSP/energy/feasibility.
- `tests/api.test.js` — 4 HTTP integration tests covering `/`, `/health`, `/chargers`, `/routes/plan-with-charging` (M1+M2), and `/fleet/optimize` → `/resilience/simulate` → `/fleet/replan` (M4).
- All **10/10 tests passing**.

---

## 9. Next Integration Steps

- **Member 3 (ML & Battery Intelligence):** Deploy the trained Random Forest/XGBoost model as a small Python FastAPI service (`POST /energy/predict`), then add an HTTP adapter in `src/shared/services/energyAdapter.js` returning `source: "member3_ml"` (keeping `mathematical_fallback` if unreachable).
- **Member 5 (Frontend):** Connect React Leaflet maps directly to GeoJSON `geometry.coordinates` (note Leaflet expects `[lat, lon]`, so flip pairs when rendering), show honest availability badges using `availability_source`, and wire outage simulation controls to `/resilience/simulate` and `/fleet/replan`.
- **Live Routing:** Add a free `ORS_API_KEY` from openrouteservice.org into `.env` to switch `data_source` from `"estimated_fallback"` to `"openrouteservice"` automatically with zero code changes.

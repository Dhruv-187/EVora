# VoltRoute Backend — Node.js + Express.js

Complete ES Module Express.js backend organized into **`administrator/`**, **`driver/`**, and **`shared/`** modules.

## Structure

```text
Backend/
├── package.json
├── .env.example
├── src/
│   ├── server.js                      # HTTP entrypoint (default port 8002)
│   ├── app.js                         # Express app mounting administrator + driver routers
│   ├── administrator/
│   │   ├── router.js                  # Fleet & scheduling endpoints
│   │   └── services/                  # fleetOptimizer, reliability, resilience, scheduler
│   ├── driver/
│   │   ├── router.js                  # Route, detour, charger & plan-with-charging endpoints
│   │   └── services/                  # detour, routeCharging
│   └── shared/
│       ├── config.js                  # Environment configuration
│       ├── data/fallback_snapshot.json
│       └── services/                  # ocmClient, ocpiAdapter, normalizer, spatialMatcher,
│                                      # durationModel, ranking, geocoder, orsClient, routeGraph,
│                                      # energyAdapter, feasibility
└── tests/
    ├── core.test.js
    └── api.test.js
```

## Setup & Run

```powershell
npm install
Copy-Item .env.example .env   # optional: add OCM_API_KEY / ORS_API_KEY
npm run dev                   # auto-reloads on file changes
# or: npm start
```

## Test

```powershell
npm test
```

## Endpoints

### Administrator
- `POST /fleet/optimize`
- `POST /routes/reliability`
- `POST /resilience/simulate`
- `POST /fleet/replan`
- `POST /charging/schedule`

### Driver
- `POST /routes/plan-with-charging`
- `POST /routes/alternatives`
- `POST /routes/matrix`
- `POST /routes/detour`
- `GET /chargers`
- `POST /chargers/along-route`

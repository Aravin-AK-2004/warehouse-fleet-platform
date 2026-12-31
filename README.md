# Intelligent Multi-Robot Fleet Management Platform

A software-based **3D warehouse simulation** with an intelligent multi-robot coordination engine.
Four heterogeneous robot types (cleaning, picking, transport, inspection) operate inside a
grid-based warehouse while a fleet engine performs weighted task allocation, A* navigation,
reservation-based collision avoidance, battery-aware charging, dynamic task reassignment and
deadlock-free traffic management.

Everything is software: no physical robots, hardware, ROS or external services are required.
All dashboard numbers, charts, alerts and logs are derived from the real simulation engine and
persisted simulation events.

- Existing design & audit documents:
  - [`docs/architecture.md`](docs/architecture.md) — implementation architecture & hardening log
  - [`docs/audit-report.md`](docs/audit-report.md) — historical v1.1 engineering audit snapshot
  - [`docs/benchmark-results.json`](docs/benchmark-results.json) — reproducible scale benchmark data
- Final submission reports:
  - [`docs/FINAL_PROJECT_REPORT.md`](docs/FINAL_PROJECT_REPORT.md) — complete project report (abstract → conclusion)
  - [`docs/SYSTEM_ARCHITECTURE.md`](docs/SYSTEM_ARCHITECTURE.md) — architecture, technology stack, database design, modules
  - [`docs/ALGORITHM_EXPLANATION.md`](docs/ALGORITHM_EXPLANATION.md) — A*, allocation, battery, coordination, reassignment, digital twin, guided demo
  - [`docs/TESTING_AND_RESULTS.md`](docs/TESTING_AND_RESULTS.md) — verified test, build, benchmark and browser results
  - [`docs/USER_MANUAL.md`](docs/USER_MANUAL.md) — installation, configuration and page-by-page user guide
  - [`docs/DEMO_SCRIPT.md`](docs/DEMO_SCRIPT.md) — 10-minute final demonstration script
  - [`docs/FINAL_CHECKLIST.md`](docs/FINAL_CHECKLIST.md) — final submission checklist and backup location
- Cloud deployment (Render): [`docs/DEPLOYMENT_RENDER.md`](docs/DEPLOYMENT_RENDER.md) · `render.yaml` · `Dockerfile` · `backend/.env.production.example`

---

## Feature Overview

| Module | What is implemented |
|---|---|
| **Admin interface** | Create tasks (type, pickup, destination, priority, duration, auto-assign or manual), manage robots, monitor battery/availability/progress, alert center, analytics & CSV reports |
| **Real-time dashboard** | 12 live KPIs, live fleet table, task pipeline, activity stream, fleet trend charts — all over WebSocket from the engine |
| **Data management** | SQLAlchemy 2 models + 2 Alembic migrations (SQLite dev / PostgreSQL-ready): robots, robot types, warehouse locations, tasks, task assignments, robot positions (with robot type + session attribution), battery history, activity logs, alerts, simulation sessions, settings, dynamic obstacles |
| **Fleet management engine** | Capability rejection + weighted scoring (ETA, battery, workload, capability match), energy-reserve check, A* with soft congestion penalties for parked robots, **station slot capacity** to prevent gridlock around docking stations, reservation-based coordination, deadlock watchdog with pull-over, automatic reassignment |
| **Robot fleet simulation** | Seeded deterministic fleet across 4 types, full state machine (`IDLE, MOVING, EXECUTING, CHARGING, WAITING, OFFLINE, FAILED`), timed task execution, battery drain, station clearing / parking policy |
| **Communication layer** | REST for commands/config, WebSocket (`/ws`) for state snapshots (~10 Hz) and structured events, slow-client protection (send timeouts), origin validation, optional MQTT adapter |
| **3D warehouse** | Industrial digital-twin scene (React Three Fiber) generated entirely from backend `warehouse.cells` / `locations`: concrete textured floor, steel perimeter walls, pillars, roof trusses/purlins, ceiling fixture glow, instanced multi-level orange/blue racks with pallets & mixed packages **only on `shelf` cells** (visual obstacles match the A* grid), dock doors, exit signs, hanging zone signs & floor decals (STORAGE AREA A/B/C, PICKING, DELIVERY, CHARGING STATION, LOADING/UNLOADING DOCK, INSPECTION, CLEANING), safety lines/bollards, navigation arrows, static crates and striped dynamic-obstacle barriers, four distinct animated robot models with status/charging/warning effects derived purely from backend state, planned-route lines, robot / zone selection inspectors, orbit + top-down + first-person walkthrough cameras with reset |
| **Guided live demo** | Prominent **Launch Live Demo** button opens a dedicated dark control-room page (`#/demo`) with six guided scenarios driven by the real engine: Intelligent Task Allocation, Multi-Robot Coordination, Collision Avoidance, Battery Management & Charging, Robot Failure & Task Reassignment and Complete Warehouse Operation. Includes live statistics, real event timeline, stage-by-stage explanations (what / why / algorithm / expected), scenario-specific evidence (allocation scores & rejections, conflicts, charging milestones, failure/reassignment trace, obstacle handling), Start / Pause / Resume / Restart / Reset / Next / Previous / Exit controls, 1×/2×/4× real simulation-clock speed, automatic condition-based progression (plus manual explanation-only Next step), final performance report with CSV export, WebSocket-synced demo state and integration with the existing session replay and 3D scene. Demo runs in an isolated seeded session and restores the normal fleet/settings on exit |
| **Session replay** | Historical playback of persisted sessions: session picker, timeline slider, play/pause, 1×–8× speed, interpolated robot motion, reconstructed obstacles and recorded event feed |
| **Task management** | PENDING → ASSIGNED → IN_PROGRESS → COMPLETED, plus FAILED / REASSIGNED / CANCELLED; allocation preview with scores + rejection reasons; assignment history; sample task generator |
| **Route planning** | Interactive 2D grid: set start/goal, run A* preview (cost, steps, explored), toggle dynamic obstacles live, view all planned routes |
| **Analytics & reports** | Throughput, battery/utilization trends, per-robot comparison, task breakdown by type, reassignments / collisions / pull-overs counters, downloadable CSV report (formula-injection safe) |
| **Alerts** | Low/critical battery, robot failure, communication loss, path blocked, collision conflicts, deadlock detection, task reassignment, task completion/failure — filterable center with acknowledge one/all |
| **Settings** | Sim controls (start/pause/resume/speed/reset with seed), thresholds, station capacity, deadlock timeout, allocation weights, auto-task generation, session history, activity logs, communication status |
| **Security hardening** | Restricted CORS (configurable), WebSocket origin validation, CSP + security headers, input validation (names/control chars), CSV formula neutralisation |

### The 8 application pages
1. **Overview** – KPI dashboard, live fleet, pipeline, alerts, live activity, trend charts
2. **3D Simulation** – industrial 3D warehouse digital twin, robot & zone inspectors, Perspective / Top-down / First-person cameras, **Live / Session Replay** modes
3. **Robot Fleet** – robot cards, add/remove, inspect (battery history, assignments, activity), inject failure / comm loss / recover
4. **Task Management** – create tasks, generate samples, filter, allocation modal, cancel, history
5. **Route Planning** – A* preview, dynamic obstacle editing, live planned routes
6. **Analytics & Reports** – charts, robot comparison, task breakdown, CSV download
7. **Alerts** – alert center with filters and acknowledgements
8. **System Settings** – simulation controls, thresholds, weights, auto-generation, logs, sessions, comms

Plus the dedicated **Guided Live Demo** control room (opened from the prominent *Launch Live Demo* button on the Overview dashboard, `#/demo`): six guided scenarios, live statistics, event timeline, guided explanations, scenario evidence, final report + CSV export and session replay.

---

## Technology Stack

- **Frontend:** React 18, TypeScript, Vite 5, Tailwind CSS 3, Three.js, React Three Fiber 8, Drei 9, Zustand 4, Recharts 2, Lucide React
- **Frontend tests:** Vitest 2, jsdom, Testing Library
- **Backend:** Python 3.11, FastAPI, Pydantic v2, SQLAlchemy 2, Alembic, Uvicorn
- **Database:** SQLite (default local file `backend/data/fleet.db`); PostgreSQL via `WFP_DATABASE_URL`
- **Realtime:** native WebSocket (`/ws`) with JSON state snapshots + event push
- **Optional:** MQTT mirroring via `paho-mqtt` + `WFP_MQTT_URL` (not required)

---

## Repository Layout

```
warehouse-fleet-platform/
├── README.md  .gitignore  .dockerignore
├── Dockerfile                      # multi-stage production image (Node build + Python runtime)
├── render.yaml                     # Render Blueprint: Docker web service + PostgreSQL
├── docs/
│   ├── FINAL_PROJECT_REPORT.md  SYSTEM_ARCHITECTURE.md  ALGORITHM_EXPLANATION.md
│   ├── TESTING_AND_RESULTS.md   USER_MANUAL.md          DEMO_SCRIPT.md  FINAL_CHECKLIST.md
│   ├── DEPLOYMENT_RENDER.md        # Render production deployment guide
│   ├── architecture.md  audit-report.md  benchmark-results.json
├── backend/
│   ├── requirements.txt  pytest.ini  alembic.ini  .env.example  .env.production.example
│   ├── alembic/                    # env.py + versions/0001_initial_schema.py, 0002_robot_positions_type_session.py
│   ├── scripts/                    # benchmark_scale.py, deploy_migrate.py, render_start.sh
│   ├── app/
│   │   ├── main.py  config.py  database.py  models.py  schemas.py
│   │   ├── simulation/             # PURE engine (no FastAPI/SQLAlchemy imports)
│   │   │   └── models.py  warehouse.py  pathfinding.py  allocation.py
│   │   │       coordinator.py  events.py  engine.py
│   │   ├── services/
│   │   │   ├── simulation_service.py  # live loop, persistence, WS broadcast, hooks
│   │   │   └── demo_service.py        # guided live demo orchestration (real engine)
│   │   ├── communication/          # MessageBus, WebSocket manager, MQTT adapter
│   │   └── api/                    # REST routers (incl. replay + /api/demo) + /ws
│   ├── tests/                      # 139 pytest tests
│   └── data/                       # SQLite database (created on migrate; .gitkeep)
└── frontend/
    ├── package.json  package-lock.json  vite.config.ts  vitest.config.ts  tsconfig.json
    ├── tailwind.config.js  postcss.config.js  index.html
    └── src/
        ├── types.ts  api.ts  store.ts  ui.tsx  replay.ts  demo.ts  useReplay.ts  App.tsx  main.tsx  index.css
        ├── components/             # Layout, ReplayTransport, DemoEvidence, Ui primitives
        ├── three/
        │   ├── WarehouseScene.tsx # scene root: building, racks, zones, lighting, cameras
        │   ├── warehouseLayout.ts # pure layout builders derived from backend warehouse cells
        │   ├── robotModels.tsx    # 4 robot models, animations, charging/status effects, tags
        │   ├── robotVisuals.ts    # pure backend-state → visual-state mapping
        │   ├── firstPerson.ts     # pure first-person movement + collision
        │   ├── textures.ts        # procedural canvas textures (concrete, labels, floor art)
        │   └── assets.ts          # shared unit geometries + cached materials
        ├── pages/                  # Overview, Simulation, Demo (guided control room), Fleet,
        │                           # Tasks, Routes, Analytics, Alerts, Settings
        └── test/                   # Vitest suites (64 tests) + fixtures/setup
```

---

## Getting Started

Prerequisites: Python 3.11+, Node.js 20+ with npm. On the development machine Node was installed
with Homebrew (`/opt/homebrew/bin`), so add it to `PATH` if `node`/`npm` are not found:
`export PATH="/opt/homebrew/bin:$PATH"`.

### 1. Backend

```bash
cd backend
python3.11 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/alembic upgrade head          # creates/upgrades backend/data/fleet.db (0001 → 0002)
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

The API is at `http://127.0.0.1:8000/api` (interactive docs at `/docs`).

### 2. Frontend

**Option A — single server (production build):**

```bash
cd frontend
npm install
npm run build                           # tsc --noEmit && vite build → frontend/dist
```

The backend automatically serves `frontend/dist` at `http://127.0.0.1:8000/` when it exists
(restart uvicorn after the first build).

**Option B — dev server with hot reload:**

```bash
cd frontend
npm run dev                             # http://localhost:5173 (proxies /api and /ws to :8000)
```

Open **http://127.0.0.1:8000/** (Option A) or **http://localhost:5173/** (Option B).
The simulation starts running immediately with seed 42, 8 robots and automatic sample-task
generation every 18 simulated seconds.

### 3. Tests, checks & benchmarks

```bash
# Backend test suite — 139 tests
cd backend && .venv/bin/python -m pytest

# Frontend unit/component tests — 64 tests
cd frontend && npm test

# Frontend type-check + production build
cd frontend && npm run build

# Scale benchmark (10 / 20 / 50 robots) → updates docs/benchmark-results.json
cd backend && .venv/bin/python scripts/benchmark_scale.py
```

---

## Configuration (environment variables)

A ready-to-copy template with comments is provided at [`backend/.env.example`](backend/.env.example)
(the backend reads process environment variables directly — `set -a; source .env; set +a` or
export them in your shell before starting uvicorn).

| Variable | Default | Purpose |
|---|---|---|
| `WFP_DATABASE_URL` | `sqlite:///backend/data/fleet.db` | SQLAlchemy URL (e.g. `postgresql://user:pass@host/db`); accepts Render/Heroku `postgres://` (normalised automatically). Falls back to `DATABASE_URL` when unset. |
| `WFP_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000` | Browser origins allowed for CORS + WebSocket (same-host origins and `RENDER_EXTERNAL_URL` are always allowed) |
| `WFP_ACCESS_PASSWORD` | *(unset)* | Deployment-only shared password protecting write APIs (`X-Access-Password` header) and WebSocket auth; unset disables protection (local dev/tests). Set as a secret on Render. |
| `WFP_TICK_INTERVAL` | `0.05` | Wall-clock seconds between simulation loop frames |
| `WFP_FLUSH_INTERVAL` | `0.5` | Wall-clock seconds between live state DB flushes |
| `WFP_BROADCAST_INTERVAL` | `0.08` | Wall-clock seconds between WebSocket state snapshots |
| `WFP_MQTT_URL` | *(unset)* | Optional MQTT broker (`mqtt://host:1883`) for mirroring events |
| `WFP_MQTT_TOPIC` | `warehouse/fleet` | MQTT topic prefix |

Runtime simulation parameters (battery thresholds, charge rate, **station slot capacity**,
pickup dwell, reroute delay, **deadlock watchdog timeout**, allocation weights, auto-generation
interval, seed, speed) are editable from **System Settings** and persisted in the
`simulation_settings` table.

Production frontend build-time overrides (optional; defaults are same-origin, used by the
single-service Render deployment): `VITE_API_BASE_URL` and `VITE_WS_URL`.

---

## Deployment (Render Free)

The project is ready for a **Render Free** public web service (no paid services, no paid database):

| File | Purpose |
|---|---|
| `render.yaml` | Render Blueprint: single **Docker** web service on the **Free** plan, health check `/api/health`, `autoDeploy: false`, `WFP_ACCESS_PASSWORD` prompt (`sync: false`), `PYTHONUNBUFFERED=1` — no database/paid resource |
| `Dockerfile` / `.dockerignore` | Multi-stage image: Node 20 builds the React frontend; Python 3.11 runs FastAPI (non-root, single Uvicorn worker) and serves API + WebSocket + `frontend/dist` on one origin |
| `backend/scripts/render_start.sh` | Runs migrations (`deploy_migrate.py`) then binds `0.0.0.0:$PORT` with `--workers 1 --proxy-headers` |
| `backend/scripts/deploy_migrate.py` | Safe `alembic upgrade head` runner used at startup (fresh Docker deployments initialize SQLite automatically) |
| `backend/.env.production.example` | Production environment template (`WFP_ACCESS_PASSWORD`, optional overrides; no real secrets) |
| `docs/DEPLOYMENT_RENDER.md` | Full Render Free deployment guide: exact Dashboard steps, access protection, local Docker verification, limitations |

**Free demo database:** SQLite inside the container (`backend/data/fleet.db` → `/app/backend/data/fleet.db`), initialized from Alembic migrations and seeded with the default 8-robot fleet on first start. Render Free has an ephemeral filesystem, so data resets on restart/redeploy/spin-down — acceptable for a temporary free demo; no PostgreSQL service or paid disk is created. Local SQLite development is unchanged.

**Deployment-only access protection:** setting `WFP_ACCESS_PASSWORD` on Render enables a shared-password gate: all mutating API calls (`POST`/`PUT`/`PATCH`/`DELETE`) require the `X-Access-Password` header, and `/ws` requires an `{"type":"auth","password":"..."}` first message (wrong/missing → close `4401`). Read-only endpoints, static assets and `GET /api/health` remain public so Render health checks pass. The frontend shows an **Access protected** unlock screen and stores the password only in `sessionStorage` for the tab. Leaving `WFP_ACCESS_PASSWORD` unset disables protection (local development/tests). No credentials are hardcoded or committed.

Quick deploy summary: push the project to GitHub/GitLab/Bitbucket (not yet a Git repo), then Render Dashboard → **Blueprints → New Blueprint** → select repository → enter a strong `WFP_ACCESS_PASSWORD` when prompted → **Apply** only when you approve. Nothing deploys automatically (`autoDeploy: false`). Keep **one instance / one worker**; the simulation runs single-process in memory. See `docs/DEPLOYMENT_RENDER.md` for manual setup, verification and free-tier limitations (ephemeral DB, spin-down/cold starts).

---

## API Summary

Base path `/api`. Full table in [`docs/architecture.md`](docs/architecture.md#4-api-design-rest--websocket).

- **Simulation:** `GET /simulation/state`, `POST /simulation/{start|pause|resume|reset|speed}`,
  `POST/DELETE /simulation/obstacles`, `GET /simulation/logs`, `GET /simulation/sessions`
- **Robots:** `GET/POST /robots`, `GET/DELETE /robots/{id}`, `POST /robots/{id}/{failure|comm-failure|recover}`,
  `GET /robots/{id}/history`, `GET /robot-types`
- **Tasks:** `GET/POST /tasks`, `POST /tasks/generate`, `GET /tasks/{id}`, `GET /tasks/{id}/allocation`,
  `POST /tasks/{id}/{assign|cancel}`, `GET /tasks/{id}/assignments`
- **Routes:** `GET /routes`, `POST /routes/preview`
- **Alerts:** `GET /alerts`, `POST /alerts/{id}/acknowledge`, `POST /alerts/acknowledge-all`
- **Analytics:** `GET /analytics/{summary|robots|timeseries|tasks}`, `GET /analytics/export.csv`
- **Replay:** `GET /replay/sessions`, `GET /replay/sessions/{session_id}`
- **Settings / meta:** `GET/PUT /settings`, `GET /warehouse`, `GET /health`, `GET /system/communication`
- **Guided demo:** `GET /demo/{scenarios|state}`, `POST /demo/{start|pause|resume|restart|next|previous|advance|reset|cancel}`
- **Access protection:** `GET /access/status` (public), `POST /access/verify` (requires `X-Access-Password` when protection is enabled)
- **WebSocket `/ws`:** sends an initial `{"type":"state","data":{…}}` (plus a `demo` snapshot when a
  guided demo is active), then state snapshots (~10 Hz), `{"type":"event","data":{…,"message":…,"alert":{…}?}}`
  event messages and `{"type":"demo","data":{…}}` updates. Send `ping` → `pong`.
  Cross-origin browser handshakes are rejected unless the origin is allowed; slow clients are
  dropped after a send timeout so they can never stall the simulation loop.

---

## How the Simulation Works

- **Warehouse:** 24 × 14 grid from an ASCII layout — 48 shelf cells, 2 fixed obstacles, 3 charging
  stations, 2 pickup stations, 1 delivery station, loading/unloading zones, 2 inspection areas and
  2 cleaning zones. New robots spawn in dedicated bays, then on plain floor cells farthest from
  stations (never on stations). Idle robots clear stations and prefer parking ≥ 3 cells from any
  station.
- **Task flow:** robot drives to pickup (A*), dwells 1.5 s, drives to destination, executes timed
  work (`estimated_duration` simulated seconds; cleaning/inspection work on-site), then parks on
  free floor to keep stations clear.
- **Allocation:** rejects robots that are unavailable, lack a required capability, are below the
  minimum battery, or lack the energy reserve; remaining robots are scored by
  `0.45·η_norm + 0.25·(1 − battery/100) + 0.20·workload − 0.10·capability_match`.
  **Station slots:** each station/zone accepts at most `station_capacity` (default 1) concurrent
  tasks; extra tasks queue as `PENDING` and are assigned automatically when a slot frees, which
  prevents docking-area gridlock at high fleet density. Manual assignment can override the slot
  limit deliberately.
- **Weighted A* routing:** cells occupied by stationary robots (idle/executing/charging/waiting)
  carry a soft traversal penalty (+12) so routes prefer going around parked robots; failed/offline
  robots and dynamic obstacles are hard blocks.
- **Coordination:** every robot reserves its current cell and next cell before moving; conflicts
  are logged and counted. Only the robot with right-of-way (task priority, tie-break robot id) may
  reroute around another robot, preferring routes that avoid **all** reserved cells — the
  lower-priority robot simply yields (backs up if head-on) or waits, which removes symmetric
  "dodge" livelocks. Idle robots blocking a route are asked to make way (cascading if boxed in).
- **Deadlock watchdog:** if a robot is blocked for `deadlock_timeout` (default 5 s) it pulls over to
  the nearest free floor cell to break the gridlock, then resumes its original phase/route. If no
  free cell exists at all, a `DEADLOCK_DETECTED` alert is raised (never a silent hang).
- **Battery:** drains per cell moved and per second of execution. `≤ 25%` → idle robot claims a
  free charger, A*-navigates to it (no teleporting), charges at 4%/s to 95%, then leaves for free
  floor. `≤ 10%` → active task is aborted, preserved (partial work kept) and reassigned; the robot
  charges. `0%` → robot failure.
- **Reassignment:** robot failure, communication loss, critical battery or an unreachable/blocked
  route releases the task with its progress preserved (`reassign_count` incremented, assignment
  history row closed, alert raised) and immediately offers it to the next best eligible robot. If
  none exists the task stays `PENDING` (or `FAILED` for blocked routes) — never silently discarded.
- **Session replay:** position samples (every ~2 simulated s, attributed to the session and
  annotated with robot type) + battery history + obstacle events reconstruct any archived or
  current session in the 3D viewer with interpolated motion.
- **Determinism:** all randomness comes from `random.Random(seed)`.

---

## Suggested Demonstration Walkthrough

1. Open the app → **Overview**: watch the live KPIs, fleet table and charts update.
2. Click **Launch Live Demo** (prominent button on the Overview dashboard) → **Guided Live Demo**
   control room. Pick a scenario card and press **Start Demo**; use **Pause Demo / Resume Demo**,
   **Restart Scenario**, **Reset Simulation**, **Previous / Next Scenario**, the 1×/2×/4× **Sim
   clock speed** selector, and **Next step** for manual explanation progression. Watch the stage
   progress, live statistics, event timeline, evidence panel and 3D warehouse; when the scenario
   completes, inspect the **Final Performance Report**, click **Export CSV**, or switch to
   **Session Replay** (recorded demo sessions are listed at the bottom and in the session picker).
   **Exit Demo** restores the normal fleet session.
3. Open **3D Simulation**: orbit/zoom the warehouse, switch **Perspective ↔ Top-down**, click a
   robot to inspect it and see it highlighted with its planned route, or click a station tile /
   floor decal / hanging sign to open the **Zone Inspector**. Choose **First-person** to walk the
   aisles with `W A S D` / arrows (`Shift` sprints, drag to look around, collision-aware); **Reset
   camera** restores the default view. Try a 50-robot fleet to see the instanced scene stay smooth.
4. **Task Management** → *New Task*: create e.g. a `TRANSPORT` task from `loading-1` to
   `unloading-1` with priority 5 (or click *Generate sample tasks*).
5. On a `PENDING` task click **Assign**: the allocation modal shows the recommended robot, weighted
   scores for eligible robots, and rejection reasons (capability, battery, station slot busy…).
6. Watch robots navigate in the 3D view; observe `EXECUTING` phases, battery drain and statuses.
7. **Robot Fleet** → *Fail* a busy robot: an alert appears, its task is reassigned to another
   robot (`reassign_count` increments, visible in Task Management → History), and the failed robot
   becomes a routing obstacle until *Recover*. Try *Comm loss* to see auto-recovery.
8. **Robot Fleet** → add a robot with low battery (e.g. 18%): it drives to a charging station,
   charges, and returns to service.
9. **Route Planning**: set start/goal and run the A* preview; toggle a dynamic obstacle on a
   robot's path and watch the route recalculate live.
10. **Analytics & Reports**: inspect charts and robot comparison; download the CSV report.
11. **3D Simulation → Session Replay**: pick a session, press Play and scrub the timeline to replay
    recorded robot motion, obstacles and events (or reset the simulation to archive the current run
    and replay it from Settings). Completed demo sessions are replayed the same way.
12. **Alerts**: filter and acknowledge alerts; **System Settings**: change thresholds, weights and
    station capacity, toggle auto task generation, reset with a chosen seed, view logs & sessions.

---

## Testing

**Backend — 139 pytest tests** (`cd backend && .venv/bin/python -m pytest`):

- `test_pathfinding.py` – A* optimality vs BFS, shelf/obstacle avoidance, dynamic blocks, validation, determinism
- `test_allocation.py` – capability rejection, weighted score formula, battery/energy-reserve rejection, busy/failed/offline rejection
- `test_engine_core.py` – fleet, robot validation, task lifecycle timing, status progression, battery drain, cancellation, removal, charging trip (no teleport), critical-battery abort, depletion failure, seeded generation
- `test_coordination.py` – cell-conflict invariant, head-on corridor resolution, blocked-route replanning, obstacle validation, failure/comm-loss reassignment, conflict throttling
- `test_scenarios.py` – six required demonstration scenarios + seed reproducibility
- `test_scale.py` – **10 / 20 / 50 robots**: station-free spawning, invariants, full task completion without deadlock, performance budgets, station slot queueing, weighted A* avoidance
- `test_deadlock.py` – 4-robot ring deadlock resolved by pull-over, unsolvable ring raises `DEADLOCK_DETECTED`, boxed-in idle robot cascade, 50-robot recalculation-churn regression
- `test_charging.py` – low-battery eligibility, single-charger contention, charger-claim release on failure, partial-work resume
- `test_reassignment_edges.py` – failure at pickup dwell, sequential multi-robot failures, partial-progress preservation
- `test_replay.py` – session listing, frame reconstruction, battery/obstacle/event fidelity, session isolation, 404
- `test_security.py` – headers/CSP, CORS allow/deny, WS origin rejection/acceptance, CSV formula neutralisation, name validation, malformed JSON, deployment shared-password protection (write APIs 401/allow + WebSocket auth 4401)
- `test_websocket.py` – initial snapshot, ping/pong, events, alerts, live stream, multiple clients, reconnect snapshot, slow/dead client eviction, delivery metrics
- `test_database.py` – Alembic upgrade/downgrade (0001→0002), seeded data, persisted lifecycle/history, contained DB failures, session attribution, settings persistence across restart
- `test_api.py` + `test_api_completeness.py` – every documented endpoint registered, smoke-called, error cases
- `test_demo.py` (14 tests) – guided demo catalogue & guards, deterministic engine-driven execution of all six scenarios (allocation decisions with scores/rejections, concurrency peaks, real collision conflicts with zero cell overlaps, battery thresholds/charging, failure + task reassignment, complete operation), manual progression, pause/resume, restart/next/previous, `/reset`, cancellation/cleanup restoring the normal roster/settings/session, external-reset cleanup, replay of completed demo sessions and WebSocket demo-state synchronisation

**Frontend — 64 Vitest tests** (`cd frontend && npm test`): ui formatters/domain helpers, API client errors/query building, replay interpolation helpers, Zustand store + WebSocket connect/resync/reconnect/event buffering, Layout/SimControls/Overview/Alerts component behaviour, plus the 3D digital-twin core: `warehouseLayout.test.ts` (rack/pallet geometry confined to backend `shelf` cells, building shell, required zone signs & station decals, dock doors/exits, navigation arrows on free floor, static obstacle alignment), `robotVisuals.test.ts` (loading/unloading/carrying/charging/warning/failure/scan/brush states driven only by backend state) and `firstPerson.test.ts` (yaw-relative walking, diagonal normalisation, collision blocking/sliding, floor bounds, pitch clamping). Guided demo coverage: `demo.test.ts` (CSV escaping/formula-injection guard, report CSV sections/metrics, event labels/tones), `demoPage.test.tsx` (idle control room + Start Demo, running guide/timeline/allocation evidence, Pause/Resume/Next step/speed/Exit, completed report + evidence + CSV download + Session Replay integration) plus demo WebSocket/REST sync and the dashboard **Launch Live Demo** button in `store.test.ts` / `components.test.tsx`.

**Browser verification — Guided Live Demo (production build, real backend, in-app Chromium):** *Launch Live Demo* on the Overview dashboard opened `#/demo`; all six scenarios were started through the scenario cards and run to completion via the real engine (speed switched with the in-UI 4× control). Observed final evidence: scenario 1 — auto-progressed to stage 4 at 60% mid-run and completed 12/12 tasks with 12 allocation decisions, 16 scored candidates and 31 capability rejections shown; scenario 2 — peak 8 active robots across 4 types, 8/8 completed; scenario 3 — 3 real conflicts, 1 collision reroute, 2 waiting robots, 0 cell overlaps, 2/2 completed; scenario 4 — milestones low-battery → dispatched → charging started → completed → available, live `Spark-1` CHARGING at `charging-3`, 1 charging session; scenario 5 — CRITICAL `ROBOT_FAILURE` alert, reassignment D-01 → D-02, task completed with 1 reassignment; scenario 6 — dynamic obstacle at (7,0) with PATH_BLOCKED reroute then removal, failure reassigned D-05 → D-06, Spark-1 charged 25% → 95.1% and returned available, 8 real conflicts, 8/8 tasks completed with 9/9 robots utilised. The demo page's Session Replay tab listed all six recorded demo sessions (`Session #5–#10`), replayed movement and the recorded `Hauler-1 failed` event at 00:05 in the 3D scene. **Exit Demo** returned to Overview, demo state `idle`, normal fleet restored to `R-01…R-08`, demo obstacles/tasks removed, speed/settings restored and a fresh paused session created — with **zero console errors** throughout.

**Browser verification (production build, real backend on port 8010 while port 8000 was occupied by an unrelated service):** the 3D Simulation page loaded with zero console errors; Perspective, Top-down and First-person cameras were exercised (including a first-person sprint down a rack aisle to the charging station), robot selection and zone selection were triggered through real canvas raycasts, and the charging state was shown live on a real charging robot (`R-14`, pulsing rings + amber beam + battery tag). With **50 robots** loaded and tasks running, both Perspective and Top-down held **~60 fps** over 4-second `requestAnimationFrame` windows (worst frame gap 17 ms) in the in-app Chromium browser; a dynamic obstacle placed via `POST /api/simulation/obstacles` rendered as a hazard barrier at the matching grid cell, and route lines / status effects were visible across the fleet.

---

## Scale & Performance Snapshot

From `backend/scripts/benchmark_scale.py` (see `docs/benchmark-results.json`):

| Robots | Tasks | Completed at | Avg tick | Max tick | Snapshot | Conflicts avoided | Pull-overs | Deadlocks |
|---|---|---|---|---|---|---|---|---|
| 10 | 20 | 197.9 sim s | 0.010 ms | 0.45 ms | 18.8 KB | 18 | 1 | 0 |
| 20 | 20 | 192.3 sim s | 0.015 ms | 0.76 ms | 25.0 KB | 22 | 2 | 0 |
| 50 | 20 | 238.9 sim s | 0.032 ms | 1.86 ms | 43.6 KB | 27 | 2 | 0 |
| 50 (cap 2) | 16 | 155.5 sim s | 0.033 ms | 1.71 ms | 41.5 KB | 58 | 5 | 0 |

---

## Known Limitations / Possible Extensions

- Single-process, in-memory engine with synchronous SQLite persistence (synchronous DB calls run
  on the event loop); suitable for local single-administrator use, not multi-worker scale.
- No authentication/authorization layer — local administrator tool as specified.
- The optional MQTT adapter is implemented but disabled by default and untested against a live
  broker (no `paho-mqtt` dependency installed).
- Each robot carries one task at a time (workload is binary).
- Robot/warehouse visuals are built in-code from primitives, procedural canvas textures and
  shared/instanced materials (no external GLTF/texture assets) to remain fully offline-capable.
- Lighting uses one shadow-casting directional light plus non-shadow fill/point lights; overhead
  trusses/fixtures are hidden in Top-down mode. This is tuned and measured (60 fps) at 50 robots
  on the development machine; very low-end GPUs may need the device pixel ratio / shadow budget
  lowered in `WarehouseScene.tsx`.
- Replay frames are sampled every ~2 simulated seconds and keep at most 900 frames per session;
  obstacles are reconstructed from recorded add/remove events.
- An unsolvable physical gridlock (all cells around robots full, e.g. 4 robots on a 2×2 island)
  cannot be resolved by movement planning; the engine surfaces it as a `DEADLOCK_DETECTED` alert.
- The Guided Live Demo shares the single engine with the rest of the app: starting a demo replaces
  the current run (the previous session is archived/completed as with a normal reset) and Exit
  Demo returns to a fresh paused normal session with the original fleet and settings. Demo runs
  use temporary `D-xx` robots/sessions whose history and tasks remain archived for replay.
- No frontend E2E browser-runner in CI (browser verification is manual + Vitest/pytest component and
  integration tests).

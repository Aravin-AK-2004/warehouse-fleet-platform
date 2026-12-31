# System Architecture
## Intelligent Multi-Robot Fleet Management Platform

This document describes the final implemented architecture, component responsibilities, data design, communication protocols and deployment model. It reflects the actual source code in `/Users/aravindak/warehouse-fleet-platform` as verified on 30 December 2026. A complementary implementation log is in `docs/architecture.md`.

---

## 1. Architectural Overview

The system is a local-first, three-tier web application packaged as a **single deployable unit**:

- **Presentation tier** — React 18 + TypeScript single-page application (Vite build) with a React Three Fiber 3D digital twin.
- **Application tier** — FastAPI backend exposing REST endpoints and a native WebSocket; hosts the simulation loop, orchestration services and static frontend files.
- **Simulation & data tier** — a pure-Python deterministic simulation engine (no web/DB dependencies) plus a SQLAlchemy 2 ORM over SQLite (default) or PostgreSQL.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ BROWSER (single page application)                                            │
│                                                                              │
│  pages/    Overview · Demo (guided) · Simulation · Fleet · Tasks · Routes ·  │
│            Analytics · Alerts · Settings                                     │
│  store.ts  Zustand: page, live state, events (80), unacked alerts, demo      │
│  api.ts    typed REST client              store WS client ──► /ws            │
│  three/    WarehouseScene + warehouseLayout · robotModels · robotVisuals ·   │
│            textures · assets · firstPerson                                   │
│  components/ Layout · ReplayTransport · DemoEvidence                         │
│  useReplay.ts (shared replay controller)        demo.ts (CSV/event helpers)  │
└───────────────────────────────┬──────────────────────────────────────────────┘
             HTTPS/HTTP REST /api/*        WebSocket /ws (JSON)
┌───────────────────────────────▼──────────────────────────────────────────────┐
│ FASTAPI BACKEND (app/main.py)                                                │
│                                                                              │
│  api/         warehouse · robots · tasks · simulation · alerts · analytics   │
│               settings · replay · demo · ws (53 paths / 57 REST methods +WS) │
│  middleware   CORS (allowed origins) · security headers/CSP                  │
│  services/    SimulationService ─────────────────────────────┐                │
│               DemoService (guided orchestration) ◄── hooks ──┤                │
│  communication ConnectionManager (WS fan-out, timeouts)      │                │
│                MqttAdapter (optional, disabled by default)   │                │
│  simulation/  PURE ENGINE (imports no FastAPI/SQLAlchemy)    │                │
│               warehouse.py · pathfinding.py · allocation.py  │                │
│               coordinator.py · events.py · models.py ·       │                │
│               engine.py ─────────────────────────────────────┘                │
│  database/    SQLAlchemy 2 ORM models · Alembic migrations (0001, 0002)      │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │
                  SQLite file backend/data/fleet.db
                  (or PostgreSQL via WFP_DATABASE_URL)
```

Key architectural decisions:

1. **Pure engine.** `app/simulation/*` is deterministic Python with no framework/database imports; it can be unit-tested and benchmarked offline. Persistence and broadcasting are attached through callbacks (`on_event`) and the service layer.
2. **Service owns runtime side effects.** `SimulationService` runs the wall-clock loop, persists events/state, samples replay positions, emits alerts, handles sessions/settings and broadcasts WebSocket messages.
3. **Guided demo composes, never simulates.** `DemoService` calls real engine methods and derives every stage/evidence/report item from real state/events.
4. **Data-driven 3D twin.** All geometry is generated from `GET /api/warehouse`; robot animation is a pure function of backend robot state/phase.
5. **Shared replay infrastructure.** One backend replay API and one frontend controller (`useReplay.ts`) + transport UI (`ReplayTransport.tsx`) are used by both the 3D Simulation page and the Guided Demo page.
6. **Offline/local-first.** No CDN, external fonts, GLTF assets or cloud services are required at runtime.

---

## 2. Runtime Data Flows

### 2.1 Simulation loop (`SimulationService._run_loop`)
Every `WFP_TICK_INTERVAL` (default 0.05 s):

1. If not paused and dt > 0: `dt = min(real_dt, 0.25) × speed`; split into substeps of at most `MAX_SIM_SUBSTEP = 0.25` s; call `engine.tick(sub)`.
2. Engine ticks, in order: process communication auto-recoveries → advance in-transit robots → movement decisions (`_movement_order`: higher task priority first, then robot id) → timers/task work/charging → charging scheduling → pending allocation scan → seeded auto task generation → utilization accounting → advance `sim_time` → maybe sample timeseries.
3. Pending engine events are published as `{"type":"event","data":{...}}`.
4. State snapshot is broadcast at most every `WFP_BROADCAST_INTERVAL` (0.08 s) or when dirty: `{"type":"state","data": state_payload()}`.
5. If a guided demo exists, `demo.poll()` evaluates scenario stages/actions; when the demo revision changes, DB flush is triggered and `demo.publish()` broadcasts state plus `{"type":"demo","data":demo.state()}`.
6. DB state is flushed every `WFP_FLUSH_INTERVAL` (0.5 s) and position/battery samples are written when the engine's `sample_interval` (2 simulated seconds) is reached.

### 2.2 Event → persistence → alert pipeline
`engine._emit(type, **payload)` → `SimulationService._on_engine_event`:
- Appends an `ActivityLog` row for every event (`session_id` attributed).
- Applies event-specific updates (`TASK_*` upserts task & assignment history, `TASK_REASSIGNED` closes active assignment, `ROBOT_FAILED` upserts robot/battery event, `OBSTACLE_*` updates `dynamic_obstacles`, etc.).
- Maps events in `events.ALERT_RULES` to `Alert` rows (`LOW_BATTERY`, `CRITICAL_BATTERY`, `ROBOT_FAILURE`, `COMMUNICATION_FAILURE`, `PATH_BLOCKED`, `ROBOT_UNAVAILABLE`/deadlock, `COLLISION_CONFLICT`, `TASK_REASSIGNMENT`, `TASK_COMPLETION`, `TASK_FAILURE`).
- Calls registered `event_listeners` (the guided-demo timeline recorder).
- Queues the formatted event message for WebSocket broadcast (`format_event`).

### 2.3 Frontend WebSocket & resynchronisation
- `store.connectSocket()` opens `/ws`.
- `onmessage`: `state` → `applyState`, `event` → `pushEvent` (capped at 80, increments alert counters when `alert` present), `demo` → `setDemo`.
- `onopen`: REST resync via `GET /api/simulation/state`, `GET /api/alerts?acknowledged=false&limit=1`, and `GET /api/demo/state` (guarded optional call) so missed messages during disconnects are recovered; reconnect backoff 1.5 s unless intentionally closed.
- Server `/ws` enforces origin validation (`is_origin_allowed`), sends initial `state`, sends an active `demo` snapshot if a demo is running, responds to `ping` with `pong`, and `ConnectionManager` evicts slow/dead clients (1.0 s send timeout).

### 2.4 Guided demo flow
`POST /api/demo/start {scenario_id, autoplay}` → `DemoService.start_scenario`:
1. Capture normal-state backup on first demo start (`settings`, `speed`, `seed`, `paused`).
2. Tear down any previous demo runtime (record history if unfinished; purge `D-xx` rows from `robots`).
3. Apply scenario settings override + seed, call `service.reset(seed=...)` internally, clear in-memory roster and install deterministic demo fleet (`D-01…`) with explicit bays/batteries; delete bootstrap position samples from the new session.
4. Run handler `setup()` (create tasks, initial previews/assignments), flush DB, set running/paused, publish `demo` snapshot.
5. Live loop polls demo → handler performs real engine actions and evaluates stage conditions; on completion the engine is paused, report is built, history entry added.
6. `POST /api/demo/cancel` (or leaving the demo page) removes demo rows, restores backup settings/speed, finalizes the demo session and resets to a fresh paused normal session; the WS broadcasts the idle demo state.

---

## 3. Backend Components

| Package / file | Responsibilities |
|---|---|
| `app/main.py` | `create_app(database_url, tick_interval)`, lifespan (service startup/shutdown, `DemoService` attach), CORS, security headers/CSP, exception handlers (`ValueError→400`, `KeyError→404`), API router mount, static `/` serving `frontend/dist`. |
| `app/config.py` | Env-driven settings: DB URL, loop/broadcast/flush intervals, MQTT config, allowed origins helper (`WFP_ALLOWED_ORIGINS` + same-host). |
| `app/database.py` | SQLAlchemy engine/session factory, `Base`, SQLite foreign-key pragma. |
| `app/models.py` | 12 ORM tables (see §5). |
| `app/schemas.py` | Pydantic request models with validation: robot creation, comm failure, task creation/generation/assignment, obstacle, speed, route preview, settings update, reset, demo start/action. |
| `app/services/simulation_service.py` | Engine lifecycle, settings load/save, sessions, event persistence/alert mapping, sample/flush, broadcasting, controls (`start/pause/resume/set_speed/reset`), robots/tasks/obstacles helpers, route preview, alerts, recent events, event-listener list, `demo` hook. |
| `app/services/demo_service.py` | Scenario catalogue & stage guides, runtime container, six handlers, report builder, backup/restore/cleanup, manual progression, WS publishing. |
| `app/simulation/warehouse.py` | 24×14 layout parse; 14 locations (3 charging, 2 pickup, 1 destination, 1 loading, 1 unloading, 2 inspection, 2 cleaning, 2 static obstacles); 96 shelf cells; 24 spawn cells; walkability/nearest-walkable BFS. |
| `app/simulation/pathfinding.py` | `astar(warehouse, start, goal, blocked, penalties)` returning `PathResult(found, path, cost, explored)`; deterministic tie-breaking. |
| `app/simulation/allocation.py` | `quick_rejection_reason`, `check_eligibility`, `estimate_energy_need`, `task_trip_distance`, `score_candidate`, `select_robot`. |
| `app/simulation/coordinator.py` | `ReservationCoordinator`: owner/try_reserve/reserve/release/release_all/cells_of/cells_owned_by_others. |
| `app/simulation/models.py` | Status/type constants, `ROBOT_TYPE_SPECS`, default durations, `EngineSettings`, `RobotAgent`, `TaskState` with `to_dict()`. |
| `app/simulation/events.py` | Event → human-readable message formatting, alert mapping, severity levels. |
| `app/simulation/engine.py` | The deterministic engine (~1,830 lines): state, tick, transit, task lifecycle, battery/charging, coordination/yield/reroute/pull-over, allocation binding, failures/comm-loss/recovery, obstacles, stats/snapshot/routes. |
| `app/communication/websocket.py` | Fan-out `ConnectionManager`, per-client send timeout, drop counters/metrics. |
| `app/communication/mqtt.py` | Optional MQTT mirroring adapter (no-op unless configured and dependency installed). |
| `app/api/` | Routers listed in §6. |

### Engine configuration defaults (`EngineSettings`)

| Parameter | Default | Meaning |
|---|---|---|
| `low_battery` / `critical_battery` | 25.0 / 10.0 % | Warning and critical thresholds |
| `charge_target` / `charge_rate` | 95.0 % / 4.0 %/s | Charging stop level and rate |
| `min_battery_to_accept` / `reserve_margin` | 25.0 % / 10.0 % | Eligibility floor and reserve margin |
| `station_capacity` | 1 | Max active tasks targeting a pickup/destination station |
| `pickup_dwell` | 1.5 s | Dwell at pickup before driving to destination |
| `reroute_delay` | 1.0 s | Blocked time before resolving a conflict |
| `deadlock_timeout` | 5.0 s | Blocked time before pull-over / deadlock handling |
| `auto_generate` / `auto_generate_interval` | true / 18 s | Seeded sample task generation |
| `sample_interval` | 2.0 s | Timeseries & replay sample interval |
| `weight_eta` / `weight_battery` / `weight_workload` / `weight_capability` | 0.45 / 0.25 / 0.20 / 0.10 | Allocation score weights |
| `seed` | 42 | Deterministic RNG seed |

---

## 4. Frontend Architecture

### Routing and shell
- Hash routing via Zustand `page` state (`readHash`, `hashchange`, `setPage`): `overview`, `simulation`, `demo`, `fleet`, `tasks`, `routes`, `analytics`, `alerts`, `settings`.
- `components/Layout.tsx`: responsive sidebar (desktop) / horizontal nav (mobile), header with sim clock, global `SimControls` (hidden on the guided demo page where dedicated controls exist), alert bell, connection chip.
- `ui.tsx`: shared primitives (`Card`, `CardHeader`, `Button`, `Badge`, `StatCard`, `ProgressBar`, `Field`, `Toggle`, `Modal`, `EmptyState`, `Loading`, `ErrorBanner`, `StatusBadge`), style maps (`STATUS_STYLES`, `STATION_COLORS`, `TASK_TYPE_META`, `SEVERITY_STYLES`), formatters (`fmtSim`, `fmtDateTime`, `fmtNumber`, `batteryTone`, `humanizePhase`), hooks (`useInterval`, `useAction`).

### Pages
| Page | Key features |
|---|---|
| Overview | 12 KPI cards, live fleet table, task pipeline bars, recent alerts, live activity feed, fleet trend charts; quick actions **Launch Live Demo**, Generate 3 sample tasks, Open 3D Simulation. |
| Guided Demo (`Demo.tsx`) | Control-room header/progress/stage, scenario cards, controls, 1×/2×/4× speed, live/replay 3D view, guided explanation, live stats, event timeline, scenario evidence (`DemoEvidence.tsx`), final report + CSV, replay tab with recorded demo sessions, Exit Demo. |
| 3D Simulation | Digital-twin scene, camera toolbar (Perspective/Top-down/First-person/Reset), robot & zone inspectors, route lines, Live Simulation / Session Replay mode with shared transport bar, legend/snapshot cards. |
| Robot Fleet | Filters, robot cards, add/remove robot, inspect modal (battery history chart, assignment history, activity), fail/comm-failure/recover actions. |
| Task Management | Create task modal (type-aware locations, priority, duration, auto-assign), sample generator, filters, allocation preview modal (scores/rejections/station status), assignment history modal, cancel. |
| Route Planning | Interactive 2D grid with tools Inspect / Set start / Set goal / Toggle obstacle, A* preview results (path/cost/steps/explored), live planned routes list, dynamic obstacle list. |
| Analytics & Reports | KPI cards, throughput chart, battery/utilisation chart, per-robot bar charts, robot performance table, task breakdown table, persisted-record counters, CSV download. |
| Alerts | Severity counters, acknowledged/category/severity filters, acknowledge one/all, refresh on alert events. |
| System Settings | Simulation control (via shared `SimControls`, reset with seed), auto-generation, thresholds/station capacity/dwell/deadlock timeout, allocation weights with live weight sum, save actions, communication status, session history, filterable activity logs. |

### State management & API client
- `types.ts` mirrors every REST/WS payload (robots, tasks, stats, demo state/report/evidence, replay data, analytics).
- `api.ts` central typed `request()` wrapper; surfaces API `detail` messages; `ApiError(status, message)`.
- `store.ts` Zustand store: `page`, `connected`, `state`, `events`, `selectedRobotId`, `alertVersion`, `unackedAlerts`, `demo`; WebSocket lifecycle + REST resync; leaving the demo page auto-cancels an active demo.
- `replay.ts` pure interpolation (`locateReplayFrames`, `buildReplayRobots`, `sampleReplay`); `useReplay.ts` controller; `ReplayTransport.tsx` presentational bar shared by Simulation and Demo pages.
- `demo.ts` pure CSV builder (`csvEscape`, `buildDemoReportCsv`, `reportCsvFilename`) and timeline label/tone helpers; `downloadTextFile()`.

### 3D digital-twin modules (`src/three/`)
| Module | Responsibility |
|---|---|
| `warehouseLayout.ts` | Pure layout builders & shared constants: `toWorld`, seeded `mulberry32`, `buildRackLayout` (uprights/beams/decks/pallets/packages per shelf cell), `buildBuildingLayout` (walls, pillars, trusses, purlins, ceiling lights/fixtures, bounds), `buildZoneLayout` (zone tiles, floor decals, hanging signs, safety lines, bollards, dock doors, exits, floor arrows), `shelfCells`, `obstacleCells`, `shelfBands`, `ZONE_SIGN_TEXT`, `ZONE_ACCENTS`. |
| `robotVisuals.ts` | Pure backend-state → visuals mapping (`deriveRobotVisuals`, `beaconPosition`, `ringRadius`, `BEACON_COLORS`). |
| `robotModels.tsx` | Four robot model components, `ChargingEffect`, `CleaningSpray`, `ScanCone`, canvas-sprite `RobotTag`, `RobotMesh` (memoised); wheels/lean/beacon/ring/cargo animations driven only by robot state. |
| `textures.ts` | Procedural canvas textures: concrete floor, hazard stripes, floor text/decals, zone sign boards, arrows, slats, exit signs. |
| `assets.ts` | Cached unit geometries (`GEO`) and shared materials (`std`, `basic`, `MAT`). |
| `firstPerson.ts` | Pure walkthrough logic: `WalkState`, `EYE_HEIGHT = 1.55`, `PITCH_LIMIT = 1.15`, `defaultWalkState`, `stepFirstPerson` (yaw-relative movement, diagonal normalisation, axis-separated collision + sliding, bounds), `applyLook`. |
| `WarehouseScene.tsx` | Scene root: R3F `Canvas` (shadows, `dpr=[1,1.75]`, `fov 45`, `onPointerMissed`), renderer exposure, industrial lights + procedural `Environment`, building, racks (instanced), station/zone geometry, static crates, dynamic obstacle barriers, route lines, robot layer, orbit/top/first-person camera rigs, selection handlers. |

Rendering/performance techniques: instanced meshes for racks/pallets/packages/trusses/pillars/fixtures; shared geometry/material caches; overhead structures hidden in top-down; sprite tags instead of per-robot DOM overlays; memoised robot components; route line geometry rebuilt only when robot path changes; capped pixel ratio.

---

## 5. Database Design

Two Alembic revisions: `0001_initial_schema.py` (all core tables) and `0002_robot_positions_type_session.py` (adds `robot_type` and `session_id` attribution for positions, battery history and activity logs). `backend/alembic/env.py` resolves `WFP_DATABASE_URL` first, else the relative SQLite URL resolved against the backend directory.

```
robot_types 1───* robots
warehouse_locations 1───* tasks (pickup)  / 1───* tasks (destination)
tasks 1───* task_assignments
simulation_sessions 1───* robot_positions / battery_history / activity_logs
simulation_settings (key/value)
alerts, dynamic_obstacles (standalone)
```

| Table | Columns (summary) | Notes |
|---|---|---|
| `robot_types` | `id` PK, `name`, `capabilities` JSON, `default_speed`, `battery_per_cell`, `battery_per_second`, `color`, `description` | 4 seeded: cleaning, picking, transport, inspection |
| `warehouse_locations` | `id` PK, `name`, `kind`, `x`, `y`, `description` | 14 records: 12 stations/zones + 2 obstacles |
| `robots` | `id` PK, `name`, `type_id` FK, `status`, `battery`, `x`, `y`, `cell_x`, `cell_y`, `speed`, `workload`, `current_task_id`, 11 counters/timers, `created_at`, `updated_at` | Current-state mirror of engine fleet |
| `tasks` | `id` PK, `type`, pickup/destination FKs, `priority`, `required_capabilities`, `estimated_duration`, `assigned_robot_id`, `status`, `progress`, `work_done`, `reassign_count`, `auto_assign`, `failure_reason`, sim/real timestamps | History preserved across sessions |
| `task_assignments` | `id` PK, `task_id` FK, `robot_id`, `assigned_at`, `ended_at`, `outcome`, `reason`, `sim_time` | Active/completed/reassigned/failed/cancelled outcomes |
| `robot_positions` | `id`, `robot_id`, `robot_type`, `session_id`, `sim_time`, `x`, `y`, `status`, `recorded_at` | Replay position samples |
| `battery_history` | `id`, `robot_id`, `session_id`, `sim_time`, `battery`, `event`, `recorded_at` | Samples + low/critical/charging/failure events |
| `activity_logs` | `id`, `sim_time`, `category`, `level`, `robot_id`, `task_id`, `message`, `created_at`, `session_id` | Event feed and replay event list |
| `alerts` | `id`, `category`, `severity`, `title`, `message`, `robot_id`, `task_id`, `sim_time`, `created_at`, `acknowledged`, `acknowledged_at` | Alert center |
| `simulation_sessions` | `id`, `seed`, `status`, `speed`, `started_at`, `ended_at`, `sim_time`, `tasks_completed`, `tasks_failed`, `reassignments`, `collisions_avoided`, `note` | Run archive; `current` computed at read |
| `simulation_settings` | `key` PK, `value` JSON text, `updated_at` | `engine` settings + `speed` |
| `dynamic_obstacles` | `id`, `x`, `y`, `created_at`, unique(x,y) | Cleared on reset |

Reference data is created lazily by `SimulationService._ensure_reference_data()` during startup/reset. The completed submission ships a clean local SQLite database with 4 robot types, 14 locations, default 8 robots and no tasks/alerts/test history; the database file is excluded from the source backup and recreated with `alembic upgrade head`.

---

## 6. API and Communication

Full endpoint table is in `docs/architecture.md` §4 and `README.md`. Summary:

| Group | Endpoints (base `/api`) |
|---|---|
| Health / meta | `GET /health`, `/warehouse`, `/robot-types`, `/system/communication` |
| Robots | `GET/POST /robots`, `GET/DELETE /robots/{id}`, `POST /robots/{id}/failure`, `/comm-failure`, `/recover`, `GET /robots/{id}/history` |
| Tasks | `GET/POST /tasks`, `POST /tasks/generate`, `GET /tasks/{id}`, `GET /tasks/{id}/allocation`, `POST /tasks/{id}/assign`, `/cancel`, `GET /tasks/{id}/assignments` |
| Simulation | `GET /simulation/state`, `POST /simulation/{start,pause,resume,reset,speed}`, `POST /simulation/obstacles`, `DELETE /simulation/obstacles/{x}/{y}`, `GET /simulation/logs`, `/simulation/sessions`, `GET /routes`, `POST /routes/preview` |
| Alerts | `GET /alerts`, `POST /alerts/{id}/acknowledge`, `POST /alerts/acknowledge-all` |
| Analytics | `GET /analytics/{summary,robots,timeseries,tasks}`, `GET /analytics/export.csv` |
| Settings | `GET/PUT /settings` |
| Replay | `GET /replay/sessions`, `GET /replay/sessions/{session_id}` |
| Guided demo | `GET /demo/scenarios`, `GET /demo/state`, `POST /demo/{start,pause,resume,restart,next,previous,advance,reset,cancel}` |
| WebSocket | `/ws` |

Totals: **53 REST paths / 57 methods** + `/ws` (verified by `test_api_completeness.py`). Validation errors are structured; API errors use `{"detail": "..."}` with appropriate 4xx/5xx.

### WebSocket messages
```jsonc
{ "type": "state", "data": { "sim_time", "tick", "seed", "robots", "tasks", "stats", "obstacles", "settings", "paused", "speed", "session_id", "running", "ws_connections" } }
{ "type": "event", "data": { "type": "TASK_ASSIGNED", "sim_time", "message", ..., "alert": { "id", "category", "severity", "title", "message", ... } } }
{ "type": "demo",  "data": { "active", "status", "scenario_id", "scenario", "progress", "stages", "guide", "events", "evidence", "report", "history", ... } }
{ "type": "pong",  "data": { "sim_time" } }
```

### Security and robustness
- Restricted CORS (configurable origins + same-host), WebSocket Origin validation (close code 1008 for disallowed browser origins).
- Security headers on all non-docs routes: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, strict `Content-Security-Policy` (self-hosted scripts/styles, `img-src 'self' data: blob:`, `connect-src 'self' ws: wss:`).
- Slow/dead WebSocket clients evicted after 1 s send timeout; bounded event/snapshot sizes.
- CSV exports neutralise formula injection (`= + - @ tab CR` prefixed with `'`), both advanced analytics and guided-demo CSV.
- Robot/task name and payload validation; unknown extra fields rejected by Pydantic models.
- Event persistence failures are logged without crashing the loop; DB flush failures contained where appropriate.

---

## 7. Guided Demonstration Subsystem

| Scenario (seed) | Settings overrides | Demo fleet | Tasks | Stage count |
|---|---|---|---|---|
| Intelligent Task Allocation (101) | `station_capacity=3` | 8 (`D-01…D-08`, 2 per type, batteries 55–95%) | 12 across all types, priorities 1–5, durations 2.5–3.0 s | 5 |
| Multi-Robot Coordination (202) | `station_capacity=2` | 8 (2 per type) | 8 (2 per type) | 4 |
| Collision Avoidance (303) | `station_capacity=2` | 2 picking robots at opposite corridor ends | 2× `pickup-1 → destination-1` | 4 |
| Battery Management & Charging (404) | `station_capacity=2`, battery defaults | 1 cleaning robot at 26.1% | 1 cleaning task | 5 |
| Robot Failure & Task Reassignment (505) | `station_capacity=2` | 2 transport + 1 picking | 1 transport task | 6 |
| Complete Warehouse Operation (606) | `station_capacity=2`, battery defaults | 9 (2 cleaning, 2 picking, 3 transport, 2 inspection) | 8 across all types | 7 |

All scenarios run with `auto_generate=false`, `speed=2.0` default (UI 1×/2×/4×), `low_battery=25`, `charge_target=95`, `charge_rate=4` where relevant. Stage checks inspect live engine state and recorded events/handler evidence only. `DemoService.state()` exposes scenario metadata, stage statuses (`done/active/pending`, reached sim times), current guide, event timeline (newest first, up to 120), evidence dictionary, report, history and runtime status (`idle/starting/running/paused/completed/cancelled/error`). Manual `POST /api/demo/advance` only increments `manual_stage` preview; completion requires `auto_stage == total_stages`.

---

## 8. Configuration and Deployment

### Environment variables (`backend/.env.example`)
`WFP_DATABASE_URL` (default SQLite `backend/data/fleet.db`), `WFP_TICK_INTERVAL` 0.05, `WFP_BROADCAST_INTERVAL` 0.08, `WFP_FLUSH_INTERVAL` 0.5, `WFP_ALLOWED_ORIGINS`, `WFP_MQTT_URL` (optional), `WFP_MQTT_TOPIC` (default `warehouse/fleet`). Backend reads process environment directly.

### Deployment modes
1. **Single server (recommended for demo/submission):** build `frontend/dist` (`cd frontend && npm run build`), run migrations (`cd backend && .venv/bin/alembic upgrade head`), start `uvicorn app.main:app --host 127.0.0.1 --port 8000`. FastAPI serves the SPA at `/` and API/WS on the same origin. If port 8000 is busy choose another (e.g. `--port 8010`); same-host origin validation still permits it.
2. **Development:** backend on `:8000`, frontend Vite dev server on `:5173` with proxies for `/api` and `/ws`.

### Test/verification tooling
`cd backend && .venv/bin/python -m pytest` (139 tests); `cd frontend && npm test` (64 tests), `npm run typecheck`, `npm run build`; `cd backend && .venv/bin/python scripts/benchmark_scale.py` regenerates `docs/benchmark-results.json`.

---

## 9. Non-Functional Characteristics & Constraints

- **Performance:** engine averages ~0.03 ms/tick at 50 robots; 50-robot scene rendered ~60 fps in Perspective and Top-down on the development machine; frontend bundle is single-chunk 1.75 MB (gzip 477 kB) with Vite chunk warning limit raised to 1800 kB.
- **Determinism:** seeded `random.Random(seed)` for fleet generation, sample tasks, task generation timing; engine A* / allocation tie-breaks deterministic; demo scenarios use explicit fleets/tasks/seeds.
- **Portability:** Python 3.11 + Node 20+; SQLite default (PostgreSQL via URL); no external runtime assets.
- **Observability:** structured logger `fleet` / module loggers; `/api/simulation/logs`, `/api/system/communication`, OpenAPI `/docs`, event stream and metrics counters.
- **Constraints:** see `FINAL_PROJECT_REPORT.md` §14 (single process, no auth, optional MQTT untested live, discrete-event kinematics, no CI E2E runner).

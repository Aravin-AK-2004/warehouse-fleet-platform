# Intelligent Multi-Robot Fleet Management Platform — System Design

## 1. System Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            Browser (React + TypeScript)                     │
│  Vite · Tailwind · Three.js / React Three Fiber / Drei · Zustand · Recharts │
│  ┌──────────┐ ┌───────────┐ ┌────────┐ ┌───────┐ ┌────────┐ ┌───────────┐   │
│  │ Overview │ │ 3D Sim    │ │ Fleet  │ │ Tasks │ │ Routes │ │ Analytics │…  │
│  └────┬─────┘ └─────┬─────┘ └────────┘ └───────┘ └────────┘ └───────────┘   │
│       │  REST (commands/config)          WebSocket (real-time state/events) │
└───────┼──────────────────────────────────────────┼──────────────────────────┘
        │                                          │
┌───────▼──────────────────────────────────────────▼──────────────────────────┐
│                          Backend (Python / FastAPI)                         │
│  ┌────────────────────────── API Layer (Pydantic schemas) ────────────────┐ │
│  │ robots · tasks · simulation · routes · analytics · alerts · settings  │ │
│  └───────────────┬──────────────────────────────────────────┬─────────────┘ │
│                  │                                          │               │
│  ┌───────────────▼────────────────┐        ┌────────────────▼─────────────┐ │
│  │ SimulationService (asyncio)    │        │ Communication Layer          │ │
│  │  · background tick loop        │        │  · ConnectionManager (WS)    │ │
│  │  · persistence sync (flush)    │───────▶│  · MessageBus abstraction    │ │
│  │  · session / speed / seed      │        │  · MqttAdapter (optional)    │ │
│  └───────────────┬────────────────┘        └──────────────────────────────┘ │
│                  │ drives (no DB / web imports inside)                       │
│  ┌───────────────▼───────────────────────────────────────────────────────┐  │
│  │ Simulation Engine (pure Python, deterministic, seeded)                │  │
│  │  WarehouseMap · A* Pathfinder · TaskAllocator · ReservationCoordinator│  │
│  │  RobotAgent / TaskState · battery & charging · reassignment           │  │
│  └───────────────────────────────────────────────────────────────────────┘  │
│                  │ SQLAlchemy 2.x ORM                                       │
│  ┌───────────────▼───────────────────────────────────────────────────────┐  │
│  │ SQLite (dev) / PostgreSQL (prod)   —  Alembic migrations              │  │
│  └───────────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

Key principles:
- **The simulation engine is pure and isolated** (`backend/app/simulation/`). It has no
  FastAPI, SQLAlchemy or WebSocket imports, so it can be unit-tested and driven
  deterministically from any clock.
- **The visualization layer is independent** of the engine. The frontend only consumes
  state snapshots / events over REST + WebSocket and renders them with Three.js.
- **The backend is the single source of truth**. Dashboard numbers, charts and alerts are
  all derived from real engine state and persisted events, never from frontend mocks.
- **Communication is abstracted** behind a `MessageBus` / `ConnectionManager`; an optional
  MQTT adapter can mirror events to an MQTT broker without changing the engine.

## 2. Folder Structure

```
warehouse-fleet-platform/
├── README.md
├── docs/
│   └── architecture.md              # this document
├── backend/
│   ├── requirements.txt
│   ├── alembic.ini
│   ├── alembic/                     # env.py + script.py.mako + versions/0001_initial_schema.py
│   ├── app/
│   │   ├── main.py                  # create_app(), lifespan, static frontend serving
│   │   ├── config.py                # env-configurable settings (DB URL, etc.)
│   │   ├── database.py              # engine/session factory, Base, PRAGMA foreign_keys
│   │   ├── models.py                # SQLAlchemy ORM models
│   │   ├── schemas.py               # Pydantic request/response schemas
│   │   ├── simulation/              # PURE engine (no framework / DB imports)
│   │   │   ├── models.py            # RobotAgent, TaskState, enums, type specs
│   │   │   ├── warehouse.py         # grid layout, locations, walkability
│   │   │   ├── pathfinding.py       # A* (4-neighbour, Manhattan heuristic)
│   │   │   ├── allocation.py        # capability checks + weighted robot scoring
│   │   │   ├── coordinator.py       # cell reservation table
│   │   │   ├── events.py            # event → human message / alert mapping
│   │   │   └── engine.py            # SimulationEngine: tick, charging, reassignment
│   │   ├── communication/
│   │   │   ├── base.py              # MessageBus protocol / topics
│   │   │   ├── websocket.py         # ConnectionManager (fan-out broadcast)
│   │   │   └── mqtt.py              # optional MQTT adapter (no-op if unconfigured)
│   │   ├── services/
│   │   │   ├── simulation_service.py# loop, persistence sync, session/settings mgmt
│   │   │   └── demo_service.py      # guided live demo orchestration (real engine actions/stages)
│   │   └── api/
│   │       ├── deps.py
│   │       ├── warehouse.py         # /api/warehouse, /api/robot-types
│   │       ├── robots.py            # /api/robots…
│   │       ├── tasks.py             # /api/tasks…
│   │       ├── simulation.py        # /api/simulation/…, /api/routes…
│   │       ├── alerts.py            # /api/alerts…
│   │       ├── analytics.py         # /api/analytics… + CSV export
│   │       ├── settings.py          # /api/settings
│   │       ├── demo.py              # /api/demo/… (scenarios, start/pause/resume/next/…)
│   │       └── ws.py                # /ws
│   └── tests/                       # pytest: engine, API, WS, demo scenarios…
└── frontend/
    ├── package.json · vite.config.ts · tsconfig.json · tailwind.config.js · index.html
    └── src/
        ├── main.tsx · App.tsx · index.css
        ├── types.ts · api.ts · store.ts · ui.tsx · demo.ts · useReplay.ts
        ├── components/              # Layout, ReplayTransport, DemoEvidence, Ui primitives
        ├── three/                   # R3F digital twin: WarehouseScene.tsx (scene root, cameras,
        │                            #   lighting), warehouseLayout.ts (pure layout builders from
        │                            #   backend cells/locations), robotModels.tsx (4 models, effects,
        │                            #   tags), robotVisuals.ts, firstPerson.ts, textures.ts, assets.ts
        └── pages/                   # Overview, Simulation, Demo (guided control room), Fleet,
                                     # Tasks, Routes, Analytics, Alerts, Settings
```

## 3. Database Schema (SQLite dev / PostgreSQL prod)

| Table | Key columns | Notes |
|---|---|---|
| `robot_types` | `id` PK, `name`, `capabilities` JSON, `default_speed`, `battery_per_cell`, `battery_per_second`, `color` | 4 seeded types: cleaning, picking, transport, inspection |
| `warehouse_locations` | `id` PK, `name`, `kind`, `x`, `y`, `description` | seeded from the warehouse map; `kind` ∈ charging/pickup/destination/loading/unloading/inspection/cleaning/obstacle |
| `robots` | `id` PK, `name`, `type_id` FK→robot_types, `status`, `battery`, `x`, `y`, `cell_x`, `cell_y`, `speed`, `workload`, `current_task_id`, `tasks_completed`, `tasks_failed`, `distance_travelled`, `busy_time`, `idle_time`, `charging_time`, `collisions_avoided`, `battery_consumed`, timestamps | current state mirror of the in-memory engine |
| `tasks` | `id` PK, `type`, `pickup_location_id` FK, `destination_location_id` FK, `priority` (1–5, 5 highest), `required_capabilities` JSON, `estimated_duration`, `assigned_robot_id`, `status`, `progress`, `work_done`, `reassign_count`, `failure_reason`, `created_sim_at`, `assigned_sim_at`, `started_sim_at`, `completed_sim_at`, `created_at`, `assigned_at`, `started_at`, `completed_at` | `status` ∈ PENDING/ASSIGNED/IN_PROGRESS/COMPLETED/FAILED/REASSIGNED/CANCELLED |
| `task_assignments` | `id` PK, `task_id` FK→tasks, `robot_id`, `assigned_at`, `ended_at`, `outcome`, `reason`, `sim_time` | full assignment / reassignment history; `outcome` ∈ ACTIVE/COMPLETED/REASSIGNED/FAILED/CANCELLED |
| `robot_positions` | `id` PK, `robot_id`, `robot_type`, `session_id`, `sim_time`, `x`, `y`, `status` | sampled every 2 simulated seconds; `robot_type` + `session_id` added in migration `0002` for replay isolation |
| `battery_history` | `id` PK, `robot_id`, `session_id`, `sim_time`, `battery`, `event` | sampled + charging/failure/low-battery events |
| `activity_logs` | `id` PK, `session_id`, `sim_time`, `category`, `level`, `robot_id`, `task_id`, `message`, `created_at` | complete simulation event log |
| `alerts` | `id` PK, `category`, `severity`, `title`, `message`, `robot_id`, `task_id`, `sim_time`, `created_at`, `acknowledged`, `acknowledged_at` | alert center |
| `simulation_sessions` | `id` PK, `seed`, `status`, `speed`, `started_at`, `ended_at`, `sim_time`, counters (`tasks_completed`, `tasks_failed`, `reassignments`, `collisions_avoided`) | one row per run / reset |
| `simulation_settings` | `key` PK, `value` JSON text | persisted configuration |
| `dynamic_obstacles` | `id` PK, `x`, `y`, `created_at`, unique(`x`,`y`) | runtime blocked cells added from the UI |

History tables intentionally store `robot_id` as an indexed string (not an FK) so that
removing a robot from the fleet preserves its history. All schema creation is owned by
Alembic (`alembic upgrade head`).

## 4. API Design (REST + WebSocket)

Base: `/api`. All errors return `{"detail": "..."}` with proper 4xx/5xx codes.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | liveness + engine info |
| GET | `/api/warehouse` | grid size, cell kinds, locations, dynamic obstacles |
| GET | `/api/robot-types` | robot type catalog |
| GET | `/api/robots` | fleet snapshot (live) |
| POST | `/api/robots` | add robot `{type, name?, x?, y?}` |
| DELETE | `/api/robots/{id}` | remove robot |
| POST | `/api/robots/{id}/failure` | inject robot failure |
| POST | `/api/robots/{id}/comm-failure` | inject communication loss `{duration?}` |
| POST | `/api/robots/{id}/recover` | recover failed/offline robot |
| GET | `/api/robots/{id}/history` | battery, position & assignment history |
| GET | `/api/tasks` | all tasks (live) with filters |
| POST | `/api/tasks` | create task `{type, pickup_location_id, destination_location_id?, priority, auto_assign, estimated_duration?}` |
| POST | `/api/tasks/generate` | generate seeded sample tasks `{count, auto_assign}` |
| POST | `/api/tasks/{id}/assign` | manual/auto assign `{robot_id?}` (rejects unsuitable robots) |
| POST | `/api/tasks/{id}/cancel` | cancel task |
| GET | `/api/tasks/{id}/assignments` | assignment history |
| GET | `/api/simulation/state` | full live state snapshot + settings |
| POST | `/api/simulation/start` | start / unpause |
| POST | `/api/simulation/pause` | pause clock |
| POST | `/api/simulation/resume` | resume clock |
| POST | `/api/simulation/reset` | reset simulation `{seed?}` |
| POST | `/api/simulation/speed` | set speed `{speed: 0.25–8}` |
| POST | `/api/simulation/obstacles` | block cell `{x, y}` (dynamic obstacle) |
| DELETE | `/api/simulation/obstacles/{x}/{y}` | remove dynamic obstacle |
| GET | `/api/simulation/logs` | activity log (newest first, filters) |
| GET | `/api/simulation/sessions` | session history |
| POST | `/api/routes/preview` | A* preview `{start, goal, blocked?}` → `{found, path, cost, explored}` |
| GET | `/api/routes` | current planned route per robot |
| GET | `/api/alerts` | alert center (filters) |
| POST | `/api/alerts/{id}/acknowledge` | acknowledge one |
| POST | `/api/alerts/acknowledge-all` | acknowledge all |
| GET | `/api/analytics/summary` | KPI metrics from real engine data |
| GET | `/api/analytics/robots` | robot performance comparison |
| GET | `/api/analytics/timeseries` | sampled history for charts |
| GET | `/api/analytics/export.csv` | downloadable CSV report (formula-injection safe) |
| GET | `/api/settings` / PUT `/api/settings` | simulation settings (incl. `station_capacity`, `deadlock_timeout`) |
| GET | `/api/replay/sessions` | replayable sessions with frame/robot/event counts |
| GET | `/api/replay/sessions/{session_id}` | reconstructed replay frames + robots meta + events |
| GET | `/api/demo/scenarios` | catalogue of the 6 guided demo scenarios + stage guides |
| GET | `/api/demo/state` | live demo runtime: scenario, progress, guide, events, evidence, report, history |
| POST | `/api/demo/start` | start a scenario `{scenario_id, autoplay?}` (isolated seeded session) |
| POST | `/api/demo/pause` / `resume` | pause/resume the demo & simulation clock |
| POST | `/api/demo/restart` / `reset` | restart/reset the active scenario `{autoplay?}` |
| POST | `/api/demo/next` / `previous` | switch to the next/previous scenario `{autoplay?}` |
| POST | `/api/demo/advance` | manual explanation progression (never fakes achieved stages) |
| POST | `/api/demo/cancel` | exit demo: remove demo fleet, restore normal roster/settings, archive session |
| WS | `/ws` | initial `state` message (+ active `demo` snapshot), then `state` snapshots (~10 Hz), `event` messages and event-driven `demo` snapshots; origin-checked, slow clients evicted |

WebSocket message shapes:
```jsonc
{ "type": "state", "data": { "sim_time", "paused", "speed", "seed", "session_id",
  "robots": [...], "tasks": [...], "stats": {...}, "obstacles": [...] } }
{ "type": "event", "data": { "type": "TASK_ASSIGNED", "sim_time": 12.4, ...,
  "alert": { "id", "category", "severity", "title", "message" } | null } }
{ "type": "demo", "data": { "active", "status", "scenario_id", "scenario", "progress",
  "stages", "guide", "events", "evidence", "report", "history", ... } }
```

## 5. Simulation Engine Design

### Warehouse & A*
- 24 × 14 grid parsed from an ASCII layout. Cells: floor, shelf (blocked), obstacle (blocked),
  station cells (charging, pickup, destination, loading, unloading, inspection, cleaning).
- `astar(warehouse, start, goal, blocked)` — 4-neighbour, Manhattan heuristic, deterministic
  tie-breaking, returns `PathResult(path, cost, explored, found)`. Destination validation:
  non-walkable / blocked / out-of-bounds → not found. Supports extra dynamic obstacles.

### Task allocation (`allocation.py`)
- **Hard constraints (rejection)**: robot must be `IDLE`, not seeking charge, have all
  `required_capabilities` (cleaning tasks → `clean`, etc.), battery ≥ 25 %, and estimated
  energy need (travel to pickup + pickup→destination + 4-cell reserve + execution drain)
  must leave ≥ 10 % battery.
- **Weighted score** (lower is better):
  `score = 0.45·η_norm + 0.25·(1 − battery/100) + 0.20·workload − 0.10·capability_match`
  where `η = distance_to_pickup / speed + estimated_duration`, normalized over candidates.
  Ties broken by robot id. Every decision returns the full score table + rejection reasons
  (used in tests and logs).

### Battery model
- Drain per moved cell (`battery_per_cell`, 0.14–0.25 %/cell by type) + drain while executing
  (`battery_per_second`, 0.15 %/s).
- `LOW` ≤ 25 % → warning alert; when idle the robot autonomously claims a free charging
  station, A* paths to it, charges at 4 %/s up to 95 %, then moves off the station to a free
  cell. `CRITICAL` ≤ 10 % → critical alert, active task is aborted (preserved for
  reassignment), robot immediately routes to a charger. Never teleports. Battery reaching 0 %
  in transit → robot failure.
- Estimated remaining operating time = `battery / (battery_per_cell·speed + 0.05)`.

### Collision-aware coordination (`coordinator.py` + engine)
- Reservation table: a robot reserves its anchor cell plus the next cell **before** entering
  it; two robots can never own the same cell. During an edge traversal both cells are held.
- If the next cell is reserved, the robot waits (status `WAITING`), a throttled
  `COLLISION_CONFLICT` event / alert is recorded and `collisions_avoided` increments.
- After a wait threshold (`reroute_delay`, default 1.0 s sim time):
  - The lower-priority robot (task priority, tie-break robot id) yields.
  - It tries an A* reroute avoiding the blocker cell (`ROUTE_RECALCULATED`).
  - Head-on in a narrow corridor: it backs up to its previous cell and reroutes around the
    blocker (yielding); if no alternative exists it keeps waiting safely.
- Dynamic obstacles are rejected if placed on an occupied/station cell. Blocking a cell on a
  robot's route triggers immediate A* replanning; if unreachable, the task is reassigned or
  marked `FAILED` with a `PATH_BLOCKED` alert.
- Failed/offline robots coast to the next cell and remain as static obstacles until recovered.
- Station clearing: when a robot finishes work or charging on a station/zone cell it drives to the
  nearest free plain-floor cell before becoming `IDLE`, so stations are never blocked by parked
  robots. If an `IDLE` robot still obstructs another robot's route, it is politely asked to move
  aside (`ROBOT_MAKING_WAY`).

### Task lifecycle
`PENDING → ASSIGNED → IN_PROGRESS → COMPLETED` (plus `FAILED`, `REASSIGNED`, `CANCELLED`).
A robot drives to pickup, dwells 1.5 s, drives to destination, then executes work for
`estimated_duration` simulated seconds (cleaning/inspection have pickup == destination).
`progress` is derived from work done. Pending tasks are auto-assigned every tick by priority.

### Reassignment
Triggers: robot failure, comm loss (`OFFLINE` for a duration or until recovery), critical
battery, blocked/unreachable route, overload (workload ≥ capacity). The current robot is
released, the task state is preserved (work already executed is retained), status returns to
`PENDING` (or `FAILED` if a blocked route leaves no reachable robot), an assignment-history
row is closed with a reason, `reassign_count` increments, then the task is immediately
offered to the next best eligible robot. Alert `TASK_REASSIGNMENT` is emitted.

### Determinism
All randomness (battery initialization, sample task generation, comm-recovery jitter, auto
task generation) uses `random.Random(seed)`. Identical seed + identical action sequence
produces identical state.

### Clock & persistence
`SimulationService` runs an asyncio loop at 20 Hz wall clock. Each frame advances the engine
by `min(real_dt, 0.25) · speed` simulated seconds in sub-steps ≤ 0.25 s. Engine events trigger
immediate DB writes (tasks, assignments, alerts, logs, battery history); live positions,
batteries and statistics flush every 0.5 s wall clock; position/battery samples are recorded
every 2 simulated seconds. Snapshots broadcast over WebSocket at ~10 Hz.

## 6. Development Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 Foundation | project init, architecture, DB models + Alembic migration, FastAPI app, frontend scaffold + theme | implemented |
| 2 Warehouse | grid layout, locations, walkability, 3D floor/shelves/stations | implemented |
| 3 Robot simulation | robot agents, states, movement, battery, task work phases | implemented |
| 4 Fleet engine | allocation scoring/rejection, A*, workload & battery-aware scheduling | implemented |
| 5 Coordination | reservations, collision avoidance, rerouting, reassignment, failures | implemented |
| 6 Real-time dashboard | WS broadcast, live store, all 8 pages, alert center | implemented |
| 7 Analytics | metrics, charts, robot comparison, CSV export, activity log | implemented |
| 8 Testing & docs | pytest suite (incl. scenarios), frontend typecheck/build, README | implemented |

Demo scenarios covered by automated tests: simultaneous multi-type tasks, low battery →
charging trip, two robots meeting in a narrow corridor, robot failure mid-task, automatic
reassignment, blocked route causing path recalculation.

---

## 7. v1.1 — Final Engineering Audit Hardening Update

This section records the architecture changes made during the final engineering audit. See
`docs/audit-report.md` for the complete findings, fixes and regression tests.

### 7.1 Data model changes (migration `0002_robot_positions_type_session`)
- `robot_positions`: added `robot_type` (so replay knows a robot's type even after removal) and
  `session_id` (simulated time restarts at 0 on every reset, so session attribution is mandatory
  to keep replay timelines isolated).
- `battery_history` and `activity_logs`: added indexed `session_id`.
- New Alembic revision upgrades/downgrades cleanly in batch mode for SQLite.

### 7.2 Fleet engine hardening
1. **Spawn & parking policy** — dedicated bays first, then plain-floor cells far from stations
   (never stations). Idle robots leave stations after tasks/charging and prefer parking cells at
   least 3 cells away from any station; buffer cells are a fallback. This keeps docking pockets
   clear when 50 robots share the warehouse.
2. **Idle make-way cascade** — if an idle robot blocks a route and cannot move (boxed in by other
   idle robots), adjacent idle robots are recursively asked to move aside; idle robots still
   stranded on stations are retried every tick.
3. **Station slot capacity** (`station_capacity`, default 1) — automatic allocation refuses to
   send a new task to a station/zone that already has `station_capacity` active tasks; extra tasks
   stay `PENDING` and are picked up as soon as a slot frees. `allocation_preview` reports
   `station_available: false` with reasons. Manual admin assignment may intentionally override.
4. **Weighted A\*** (`astar(..., penalties=...)`) — cells occupied by stationary robots are
   traversable at +12 extra cost so routes naturally flow around parked robots. Failed/offline
   robots and dynamic obstacles remain hard blocks.
5. **Deterministic right-of-way coordination** — only the robot with priority may reroute; reroutes
   prefer paths avoiding *all* currently reserved cells (blocker anchor + in-transit target +
   claims). The lower-priority robot waits, or backs out of the way (`_yield_back`) when head-on.
   This eliminates symmetric "both dodge into the same detour" livelocks (previously burned battery
   until robots failed).
6. **Deadlock watchdog** (`deadlock_timeout`, default 5 s) — a robot blocked for the timeout pulls
   over to the nearest reachable free floor cell (`ROBOT_PULLED_OVER`), then A* resumes its
   original phase/route. If no free cell exists (`DEADLOCK_DETECTED`), a warning alert is raised
   (`ROBOT_UNAVAILABLE` category) instead of silently hanging.
7. **Performance** — hard-constraint checks happen before A* in allocation; pending-task scans are
   dirty-flag driven and throttled to every 0.5 simulated seconds; blocked-cell walkability set is
   cached per tick and invalidated on status/obstacle changes. Average engine tick at 50 robots is
   ~0.03 ms.

### 7.3 Communication & security hardening
- `ConnectionManager` enforces `send_timeout` per client (default 1 s) and drops slow/dead
  sockets, exposing `dropped_connections`, `send_timeouts` in `/api/system/communication`.
- WebSocket handshake validates the `Origin` header (`is_origin_allowed`): same-host origins and
  `WFP_ALLOWED_ORIGINS` are accepted; non-browser clients without `Origin` are allowed; other
  browser origins are closed with code 1008.
- CORS restricted to configured allowed origins (methods GET/POST/PUT/DELETE/OPTIONS; headers
  Content-Type/Authorization). Previously `allow_origins=["*"]`.
- HTTP security headers middleware: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy`, and a strict `Content-Security-Policy`
  for the app/API (Swagger `/docs` excluded because it loads CDN assets).
- Robot names validated (trimmed, non-empty, max 60, no control characters).
- CSV export neutralises spreadsheet formula injection: cells starting with `=`, `+`, `-`, `@`,
  tab or CR are prefixed with `'`.
- Event persistence failures are caught and logged without crashing the simulation loop; unknown
  event types are logged generically.

### 7.4 Session replay
- `GET /api/replay/sessions` lists sessions with frame/robot/event counts and `replayable` flag.
- `GET /api/replay/sessions/{id}` reconstructs frames from `robot_positions` (grouped by simulated
  time, battery filled forward from `battery_history`), robot metadata from recorded `robot_type`,
  obstacles reconstructed from `OBSTACLE_ADDED` / `OBSTACLE_REMOVED` log events, and the session's
  activity event timeline. Payload is bounded to 900 frames (`truncated` flag).
- Frontend `Simulation` page now has **Live Simulation / Session Replay** tabs. Replay mode offers
  a session picker, timeline slider, Play/Pause, 1×/2×/4×/8× playback, linear interpolation of
  robot positions/battery between frames (`src/replay.ts`), replay obstacle rendering, and an
  event feed filtered to the current replay time.

### 7.5 3D smart warehouse digital twin
The Simulation page's Three.js view was upgraded in place (no new app, backend untouched) into a
detailed industrial warehouse whose geometry is derived **only** from the backend warehouse payload:

- **Layout is data-driven and obstacle-exact.** `three/warehouseLayout.ts` builds every rack,
  upright, beam, deck, pallet and package from `warehouse.cells === 'shelf'`, so rack footprints
  match the A* collision grid exactly (nothing is ever placed in a driveable aisle). Static crates
  sit on the backend `obstacle` cells; dynamic obstacles render striped hazard barriers at their
  reported cells. All positioning is pure and unit-tested (`warehouseLayout.test.ts`).
- **Building & environment.** Textured concrete floor with navigation grid, steel perimeter walls
  with hazard band and wainscot, perimeter I-beam pillars/plinths, roof trusses, purlins, deck,
  ceiling light fixtures with emissive panels + glow, two exit doors with signs, and dock doors on
  the wall nearest each LOADING / UNLOADING zone. Overhead structure is hidden in Top-down mode.
- **Zones & signage.** Every backend station/zone gets a coloured floor tile, floor decal and a
  hanging sign; required labels (STORAGE AREA A/B/C, PICKING ZONE, DELIVERY ZONE, CHARGING STATION,
  LOADING DOCK, UNLOADING DOCK, INSPECTION ZONE, CLEANING ZONE) are generated from the data.
  Safety perimeters (yellow floor lines + bollards), directional arrows on free cross-aisle cells
  and dock/exits markings complete the environment.
- **Robots (4 distinct models, pure state-driven animation).** Cleaning (disc chassis, twin
  brushes + spray), picking (arm + tote + parcel cargo), transport (long flatbed hauler + cargo)
  and inspection (mast + LiDAR dome + sweeping scan cone) models share cached geometries/materials.
  Wheels spin and bodies lean only while the backend reports MOVING; loading / unloading / carrying
  states come from task `phase`; charging / warning / failed / idle states drive beacon colour,
  blink rates and ground rings through `deriveRobotVisuals` (unit-tested). Canvas-sprite tags show
  `id · battery%` and status colour (no DOM overlays per robot, keeping 50 robots cheap).
- **Lighting & performance.** Hemisphere + shadow-casting directional key light (1024 map) +
  low-cost fill/point lights and a procedural `Environment`; racks, pallets, packages, trusses,
  pillars and fixtures are `InstancedMesh`es with shared geometries/materials; robot parts reuse
  cached assets; renderer pixel ratio capped at 1.75. Measured in Chromium: **~60 fps at 50 robots**
  in both Perspective and Top-down, zero console errors.
- **Camera & interaction.** Orbit/pan/zoom Perspective camera, Top-down orthographic-style map
  camera, and a **first-person walkthrough** (`W A S D` / arrows, `Shift` sprint, pointer-drag
  look, collision against shelf/obstacle cells and dynamic obstacles via `firstPerson.ts`), plus a Reset
  camera button. Clicking a robot selects it (highlight ring, enlarged tag, highlighted route with
  goal marker, Robot Inspector); clicking a station tile, floor decal or hanging sign selects the
  zone (Zone Inspector: description, active/completed tasks at that zone, nearby robots, quick
  robot buttons). `onPointerMissed` clears the robot selection.

### 7.6 Guided live demonstration mode
The **Launch Live Demo** button on the Overview dashboard opens a dedicated control-room page
(`#/demo`) built on the *same* engine, API and 3D scene. It does not simulate anything client-side.

- **Orchestration (`services/demo_service.py`).** `DemoService` registers as an event listener on
  `SimulationService` and is polled by the service loop after every engine tick (and by the API
  layer). Each scenario runs in an isolated, deterministically seeded session: the demo fleet uses
  temporary `D-xx` robot ids and explicit bays/batteries, while the normal roster rows in the
  database are never modified. The orchestrator only calls real engine operations
  (`add_robot`, `create_task`, `assign_task`, `allocation_preview`, `trigger_failure`,
  `add_obstacle`/`remove_obstacle`) and derives stage progress exclusively from actual engine
  state and recorded events. A stage advances only when its condition is observed; there are no
  timer-based fake transitions. Manual "Next step" only moves the explanation forward and cannot
  complete a stage or scenario.
- **Six scenarios.**
  1. *Intelligent Task Allocation* — 8-robot mixed fleet, 12 tasks with priorities 1–5; per-task
     decisions captured from `allocation_preview` (weighted scores + real rejected candidates and
     reasons) right before `assign_task`; queued tasks dispatch as slots/robots free up; all 12
     complete.
  2. *Multi-Robot Coordination* — 8 robots (2 per type), 8 concurrent tasks across all four types;
     peak simultaneous active robots/types measured from robot statuses.
  3. *Collision Avoidance* — two picking robots at opposite ends of the top corridor both assigned
     `pickup-1 → destination-1`: their shortest paths collide head-on; the real
     `COLLISION_CONFLICT` events, waiting/yield and A* collision reroute are recorded, cell-overlap
     invariant checked every poll, and only genuinely observed conflicts are reported (no conflict
     ⇒ the conflict stage cannot complete).
  4. *Battery Management & Charging* — cleaning robot at a controlled 26.1% battery, cleaning task,
     real drain across the 25% threshold (`ROBOT_LOW_BATTERY`), an real allocator eligibility check
     recorded at that moment, charging dispatch, `ROBOT_CHARGING_STARTED`, recharge to target,
     `ROBOT_CHARGING_COMPLETED` and return to IDLE/available.
  5. *Robot Failure & Task Reassignment* — transport robot executing `loading-1 → unloading-1`
     fails mid-corridor via `trigger_failure`; `ROBOT_FAILED` raises a CRITICAL alert, the task is
     preserved (`TASK_REASSIGNED`, `reassign_count = 1`) and immediately assigned to the spare
     transport robot, which starts and completes it.
  6. *Complete Warehouse Operation* — 9 robots / 8 tasks: real dynamic obstacle placed on a moving
     robot's planned path (A* `ROUTE_RECALCULATED · PATH_BLOCKED`, then obstacle removed), a
     controlled failure with automatic reassignment, a low-battery charging cycle, concurrent
     multi-type execution, real collision conflicts, then the full report.
- **Final performance report.** Built from `engine.build_stats()` and the robot/task objects:
  total/completed/failed/cancelled tasks, average completion time, robots total/utilised, total and
  average idle time, battery consumed, distance travelled, collision-avoidance events,
  reassignments, route recalculations, charging sessions, utilisation, completion rate, plus
  per-robot and per-task tables. The frontend exports it as a formula-safe CSV.
- **Isolation & cleanup.** Starting/switching scenarios first removes any previous `D-xx` rows and
  resets the engine with the scenario seed/settings; original roster rows and their settings backup
  remain intact. On `POST /api/demo/cancel` (Exit Demo or navigating away), demo robots are purged
  from DB/engine, original settings/speed are restored, the demo session is finalized
  (`COMPLETED`) and replayable via the existing replay endpoints, and a fresh paused normal session
  with the original roster is created. An external `POST /api/simulation/reset` during a demo is
  intercepted (`before_service_reset`) to perform the same restore before rebuilding the roster.
- **WebSocket sync.** `SimulationService` exposes a small event-listener hook; `DemoService`
  broadcasts a `{"type": "demo", "data": state}` message whenever its revision changes (new engine
  event, evidence update, stage/status change, manual advance, completion). A newly connected
  client receives the active demo snapshot right after the initial `state`; `/ws` also re-sends the
  latest demo state on reconnect via REST (`api.demoState()`), and the page polls the REST state
  every 2.5 s as a fallback.
- **Frontend (`pages/Demo.tsx`).** Premium dark control-room layout: header with Live Demo badge,
  status pill, scenario description, progress bar and stage indicator; scenario selector cards;
  controls (Start / Pause / Resume / Restart Scenario / Reset Simulation / Previous / Next /
  Exit Demo, 1×/2×/4× speed buttons calling `/api/simulation/speed`); existing interactive
  `WarehouseScene` (live or replay, camera modes, robot/zone selection); guided explanation panel
  (what / why / algorithm / expected + stage stepper + manual Next step); live statistics (8 KPI
  tiles from WebSocket state); event timeline (readable labels + real messages + severity dots);
  scenario-specific evidence panels (allocation decisions with expandable scores/rejections,
  concurrency peaks, conflict records, charging milestones, failure/reassignment timeline,
  complete-operation checklist); final report card with CSV export; and a Session Replay tab that
  reuses `useReplay` + shared `ReplayTransport` (also used by the 3D Simulation page) with quick
  buttons for recorded demo sessions. Global header SimControls are hidden on the demo page to
  avoid conflicting controls.

### 7.7 Frontend robustness & UX
- WebSocket client resynchronises on (re)connect via REST (`/api/simulation/state` +
  unacknowledged alert count) so events missed while disconnected are recovered. Fixed a stale
  socket-close handler race and ensured `disconnectSocket()` clears the connected flag.
- 3D scene robustness: pulsing status rings for charging / waiting / failed robots, amber charging
  beacon beams, selected robot highlight + highlighted path with goal marker, dynamic-obstacle
  warning barriers; the Simulation page keeps its loading / error guards for missing warehouse data.
- New Settings fields: `station_capacity`, `deadlock_timeout`; Simulation snapshot panel shows
  pull-overs and deadlock alerts.
- Automated frontend tests added with Vitest + Testing Library + jsdom (60 tests at this point,
  including layout, robot-visual-state, first-person movement, demo CSV helpers, demo WebSocket
  sync and demo control-room page suites).

### 7.8 Testing summary after audit
- Backend: **139 pytest tests** (123 before this iteration; +14 in `test_demo.py` + 2 deployment access-protection tests in `test_security.py`: scenario
  initialisation, sequencing, manual progression, pause/resume, restart/next/previous, all six
  scenarios against the real engine, cancellation/cleanup, external reset cleanup, session replay
  of demo sessions and WebSocket sync).
- Frontend: **64 Vitest tests** (47 before the guided demo + 13 for demo helpers, store WS sync, + 4 deployment access-protection tests,
  dashboard Launch Live Demo button and the demo page: controls, guide, evidence, report, CSV
  export, replay integration).
- Scale verified: 10 / 20 / 50 robots complete 100% of tasks with zero deadlocks and worst wait
  ≤ 6.5 s across the benchmark matrix; 50 robots average ~0.03 ms per tick with a ~44 KB snapshot.
- Rendering verified live in Chromium on the production build against the real backend: 50 robots,
  Perspective and Top-down at ~60 fps (4 s rAF windows, worst frame gap 17 ms), first-person
  walkthrough, robot and zone selection by canvas click, live charging effects, dynamic obstacle
  barrier placement, and zero console errors.
- Guided demo verified in the browser on the production build: *Launch Live Demo* → all six
  scenarios run to completion through the UI (scenario 1 observed auto-progressing stage 4 at 60%
  with 9/12 decisions and finishing 12/12; scenario 2 peak 8 robots / 4 types; scenario 3 3 real
  conflicts / 1 collision reroute / 0 cell overlaps; scenario 4 live `Spark-1` CHARGING at
  `charging-3`; scenario 5 CRITICAL ROBOT_FAILURE alert and reassignment D-01 → D-02; scenario 6
  obstacle at (7,0) with PATH_BLOCKED reroute, failure reassigned D-05 → D-06, charging completed
  95.1% and 8/8 tasks completed). Session Replay listed all six recorded demo sessions, played
  back the recorded movement/events (e.g. `Hauler-1 failed` at 00:05), and Exit Demo restored the
  8-robot normal fleet, settings, paused fresh session and zero leftovers with zero console errors.

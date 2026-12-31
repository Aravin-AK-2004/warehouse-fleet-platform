# Final Project Report
## Intelligent Multi-Robot Fleet Management Platform
### A Software-Based 3D Smart Warehouse Digital Twin with Guided Live Demonstration

| | |
|---|---|
| **Project directory** | `/Users/aravindak/warehouse-fleet-platform` |
| **Report date** | 30 December 2026 |
| **Submission deadline** | 1 January 2027 |
| **Final verification status** | Backend **139/139 tests passed** · Frontend **64/64 tests passed** · TypeScript clean · Production build successful · Six guided scenarios browser-verified · Zero browser console errors |
| **Companion documents** | `SYSTEM_ARCHITECTURE.md`, `ALGORITHM_EXPLANATION.md`, `TESTING_AND_RESULTS.md`, `USER_MANUAL.md`, `DEMO_SCRIPT.md`, `FINAL_CHECKLIST.md`, existing `architecture.md`, historical `audit-report.md`, `benchmark-results.json` |

---

## Abstract

This project delivers a software-based **Intelligent Multi-Robot Fleet Management Platform** for a smart warehouse. It combines a deterministic, framework-independent multi-robot simulation engine with a FastAPI backend, a SQLAlchemy/Alembic persistence layer, a REST + WebSocket communication layer, a React/Three.js 3D digital twin and a guided live demonstration control room. The engine coordinates four heterogeneous robot types (cleaning, picking, transport and inspection) through capability-aware weighted task allocation, A* pathfinding, reservation-based collision avoidance, battery-aware charging, dynamic obstacle replanning, fault detection with automatic task reassignment, and deadlock handling. Every dashboard number, alert, 3D animation and report metric is derived from real recorded simulation state — no robot motion or performance figure is scripted or fabricated.

The final iteration upgraded the existing application in place. The 3D view was rebuilt as an industrial digital twin generated entirely from backend warehouse cells and locations (instanced racks, pallets, packages, building shell, signage, safety markings, four animated robot models, orbital/top-down/first-person cameras, robot and zone inspectors). A **Guided Live Demo** mode was added with six deterministic scenarios and an event-driven orchestrator that advances only when the real engine satisfies each stage condition. Final automated verification passed **137 backend pytest tests** and **60 frontend Vitest tests** at the 30 December submission (extended to **139 backend** and **64 frontend** tests with Render deployment access-protection tests on 31 December); TypeScript type-checking and the Vite production build succeeded; all six demo scenarios were re-run end-to-end in the production build on a fresh database with a real backend, completing successfully with zero browser console errors, and the normal fleet/settings were restored cleanly after exit.

**Keywords:** multi-robot coordination, warehouse automation, A* search, task allocation, battery-aware scheduling, collision avoidance, fault tolerance, digital twin, 3D visualisation, FastAPI, React Three Fiber.

---

## 1. Introduction

Warehouse logistics is increasingly automated by fleets of specialised mobile robots rather than a single homogeneous machine. Cleaning robots, picking robots, transport robots and inspection robots have different speeds, energy profiles, capabilities and task types. Coordinating such a fleet requires more than moving robots independently: work must be matched to capable robots, routes must avoid static and dynamic obstacles, robots must not occupy the same grid cell, battery levels must be managed, and failures must not silently destroy in-progress work.

This project implements a complete, local-first software platform that models this problem at the level of a grid-based warehouse and exposes it through an administrative dashboard, a 3D digital twin, analytics, alerts, session replay and a guided demonstration mode. It is intended for academic evaluation and for demonstrating the interaction of several classical AI and software-engineering techniques in one working system. No physical robots, ROS, cloud infrastructure or external services are required.

The report describes the problem, objectives, the existing system before this final iteration, the proposed and delivered system, its architecture and data design, the core algorithms, the 3D and guided-demo features, and the verified results.

---

## 2. Problem Statement

Given a warehouse grid with static shelves/obstacles, special stations and zones, and a heterogeneous fleet of battery-powered robots that can fail, we need a system that can answer, continuously and traceably:

1. **Which robot should execute which task?** Tasks differ in type, pickup/destination locations and priority; robots differ in capability, position, battery, speed and current workload.
2. **How does a robot reach its destination safely?** Paths must avoid shelves, static obstacles and dynamic obstacles while minimising travel cost.
3. **How do multiple robots move without collisions or deadlocks?** Robot movement must respect shared corridors and stations; no two robots may claim the same cell.
4. **How is energy managed?** Robots must not accept tasks beyond their energy reserve, must be routed to chargers when low, and must recharge before returning to service.
5. **What happens when a robot fails or loses communication?** The interrupted task must be preserved, reassigned to an eligible replacement, and the route recalculated; an operator alert must be raised.
6. **How can a human understand and inspect this behaviour?** The system needs live KPIs, task/robot inspectors, explainable allocation decisions, alerts, analytics, session replay, a faithful 3D visualisation and a guided demonstration for evaluation.

Manually coordinating such a fleet is error-prone and opaque. A simulation-based digital twin with a real coordination engine addresses the problem directly in software.

---

## 3. Objectives

The project objectives were:

1. Preserve the existing simulation platform (engine, A*, allocation, coordination, charging, reassignment, WebSocket, analytics, replay) and all existing passing tests.
2. Build a professional, data-accurate **3D warehouse digital twin** using the existing 3D view as the starting point, not a separate application.
3. Provide **guided demonstration** of the core algorithms through six real scenarios: intelligent task allocation, multi-robot coordination, collision avoidance, battery management and charging, robot failure/reassignment, and a complete warehouse operation.
4. Ensure that all visual state, demo evidence and report metrics are derived from the **real backend engine** (deterministic seeds, real events, real statistics).
5. Produce final academic documentation, a 10-minute demonstration script, a clean source backup and a verified submission checklist.

---

## 4. Existing System

Before this final iteration the project already consisted of a working full-stack platform:

- **Backend:** FastAPI application with a pure Python simulation engine (`app/simulation`), SQLAlchemy models and two Alembic migrations, a simulation service with a 20 Hz wall-clock loop, REST endpoints, WebSocket state/event streaming, alert generation, analytics/CSV export and session replay. It already implemented A* pathfinding, capability-aware weighted allocation, station-slot control, battery/charging logic, reservation-based coordination, deadlock recovery and dynamic reassignment.
- **Frontend:** React + TypeScript + Vite dashboard with eight pages (Overview, 3D Simulation, Robot Fleet, Task Management, Route Planning, Analytics & Reports, Alerts, System Settings), a Zustand store, WebSocket client with REST resynchronisation, Recharts charts and a session replay player.
- **3D view:** a React Three Fiber scene with a floor/grid, simple shelf blocks, station tiles, obstacles, basic robot models, labels and navigation lines. It was functional but visually sparse and lacked detailed industrial environment, instancing, zone signage/inspectors, first-person walkthrough and status effects comparable to a digital twin.
- **Demonstration:** no guided demonstration mode existed; an evaluator had to know which pages to open and which actions to perform, and allocation evidence/conflict handling were spread across pages.

An engineering audit snapshot of that earlier state is retained in `docs/audit-report.md` (123 backend / 26 frontend tests at that time).

---

## 5. Proposed System

The delivered system keeps the existing engine and architecture and adds three major themes. Each change was verified in a real browser as well as by automated tests.

### 5.1 Industrial 3D Digital Twin
- A scene generated solely from `GET /api/warehouse` data: 24×14 grid; 96 shelf cells arranged as 24 racks in three shelf levels; concrete-textured floor; steel perimeter walls; perimeter pillars; roof trusses, purlins, ceiling deck and emissive light fixtures (hidden appropriately in top-down view); dock doors for loading/unloading zones; exit doors; hanging zone signs and floor decals for every required zone; safety lines, bollards, navigation arrows, static crates and striped dynamic-obstacle barriers.
- Racks, pallets, packages, pillars, trusses and fixtures use shared geometries/materials with `InstancedMesh`; racks exist **only** on backend `shelf` cells, so visual obstacles match the A* collision grid exactly.
- Four distinct robot models (cleaning, picking, transport, inspection) with wheels, lean, cargo, brushes/spray, scan cone, charging beam/rings and status tags. Every animation is driven by backend robot state/phase (`robotVisuals.ts`), never random.
- Selection: clicking a robot highlights it and opens the Robot Inspector; clicking a station tile, floor decal or hanging sign opens a new **Zone Inspector** (description, active/completed tasks, nearby robots, quick robot buttons).
- Cameras: Perspective orbit/pan/zoom, Top-down, **First-person walkthrough** (`WASD`/arrows, Shift sprint, drag to look, collision-aware), Reset camera.
- Measured rendering performance: ~60 fps at 50 robots in both Perspective and Top-down in the development browser (see `TESTING_AND_RESULTS.md`).

### 5.2 Guided Live Demonstration Mode
- Prominent **“Launch Live Demo”** button on the Overview dashboard opens a dedicated control-room page (`#/demo`).
- **Six scenarios** with deterministic seeds and controlled parameters:
  1. Intelligent Task Allocation
  2. Multi-Robot Coordination
  3. Collision Avoidance
  4. Battery Management & Charging
  5. Robot Failure & Task Reassignment
  6. Complete Warehouse Operation
- A backend **DemoService** orchestrates real engine operations and derives stage progress only from real engine state/events. It captures explainable evidence: per-task allocation scores and rejection reasons, concurrency peaks, real conflicts/reroutes, charging milestones, failure alerts/reassignment trace and obstacle replan results.
- Control-room UI: Live Demo indicator, scenario description, progress bar, current stage, stage stepper, Start/Pause/Resume/Restart/Reset/Previous/Next/Exit controls, 1×/2×/4× speed affecting the real simulation clock, guided explanation (what/why/algorithm/expected), 8 live statistics, real event timeline, scenario evidence panel, final performance report with formula-safe CSV export, and a Session Replay tab reusing the existing replay infrastructure.
- Each demo runs in an isolated seeded session with temporary `D-xx` robots; exiting restores the normal fleet, settings, speed and a fresh paused normal session. Completed demo sessions remain archived and replayable.

### 5.3 Preservation & Completion
- No backend simulation algorithm was changed for the completion sprint. All original tests still pass.
- One genuine frontend defect discovered during the final page tour — a duplicate, redundant “Start” button in System Settings — was removed. An empty leftover directory was removed, and `.gitignore` and `backend/.env.example` were added for a clean deliverable.
- The local development database was regenerated clean (default 8-robot fleet, no leftover alerts/tasks/demo history) after verification.

---

## 6. System Architecture

A detailed description is in `docs/SYSTEM_ARCHITECTURE.md`; the summary is:

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Browser — React 18 / TypeScript / Vite / Tailwind CSS                      │
│  Pages: Overview · Demo (guided) · 3D Simulation · Fleet · Tasks ·          │
│         Routes · Analytics · Alerts · Settings                             │
│  Zustand store  ← WebSocket (state, event, demo) + REST resync             │
│  React Three Fiber 3D digital twin (WarehouseScene + 3D modules)           │
└───────────────────────────────┬────────────────────────────────────────────┘
                 HTTP REST /api │ WebSocket /ws
┌───────────────────────────────▼────────────────────────────────────────────┐
│ FastAPI backend                                                             │
│  api/: warehouse, robots, tasks, simulation, alerts, analytics, settings,  │
│        replay, demo, ws                                                     │
│  services/: SimulationService (loop, persistence, broadcast, hooks)        │
│             DemoService (scenario orchestration, evidence, report, cleanup)│
│  communication/: ConnectionManager (slow-client eviction), MqttAdapter     │
│  simulation/ (PURE, no web/DB imports):                                   │
│     WarehouseMap · A* · allocation · coordinator · events · engine         │
│  SQLAlchemy 2 ORM + Alembic migrations  →  SQLite (dev) / PostgreSQL       │
└────────────────────────────────────────────────────────────────────────────┘
```

Key design choices: the simulation engine is deterministic and framework-independent; persistence and broadcasting are attached via callbacks; the demo layer composes real engine operations without duplicating physics; the 3D scene derives all geometry and animation from backend data; the single FastAPI server also serves the built frontend (`frontend/dist`).

---

## 7. Technology Stack

| Layer | Technologies |
|---|---|
| Backend runtime | Python 3.11, FastAPI, Uvicorn, Pydantic v2 |
| Simulation engine | Pure Python dataclasses/heapq; seeded `random.Random`; no FastAPI/SQLAlchemy imports |
| Persistence | SQLAlchemy 2.0 ORM, Alembic migrations (2 revisions), SQLite (default) / PostgreSQL-ready via `WFP_DATABASE_URL` |
| Realtime | Native WebSocket `/ws`, JSON snapshots ~10 Hz + event push; optional MQTT adapter (disabled unless configured) |
| Backend tests | pytest 139 tests, httpx/Starlette TestClient, temporary migrated SQLite DBs |
| Frontend | React 18, TypeScript 5.6, Vite 5, Tailwind CSS 3, Zustand 4, Lucide icons |
| 3D | Three.js 0.169, `@react-three/fiber` 8, `@react-three/drei` 9 |
| Charts | Recharts 2 |
| Frontend tests | Vitest 2, jsdom, Testing Library |
| Tooling | Node.js (v26.15.1 used for final verification), npm 11.21.3 |

---

## 8. Database Design

Twelve tables are defined in `backend/app/models.py` and created by two migrations (`0001_initial_schema`, `0002_robot_positions_type_session`):

| Table | Purpose / key fields |
|---|---|
| `robot_types` | 4 seeded robot types: `id`, `name`, `capabilities` JSON, `default_speed`, `battery_per_cell`, `battery_per_second`, `color`, `description` |
| `warehouse_locations` | Station/zone/obstacle records: `id`, `name`, `kind` (charging, pickup, destination, loading, unloading, inspection, cleaning, obstacle), `x`, `y`, description |
| `robots` | Current fleet mirror: `id`, `name`, `type_id` FK, `status`, `battery`, `x`, `y`, `cell_x`, `cell_y`, `speed`, `workload`, `current_task_id`, counts/times (`tasks_completed`, `distance_travelled`, `busy_time`, `idle_time`, `charging_time`, `collisions_avoided`, `battery_consumed`, …), timestamps |
| `tasks` | `id`, `type`, pickup/destination FK, `priority` 1–5, `required_capabilities`, `estimated_duration`, `assigned_robot_id`, `status`, `progress`, `work_done`, `reassign_count`, `auto_assign`, `failure_reason`, sim/real timestamps |
| `task_assignments` | Assignment history rows (`task_id`, `robot_id`, `outcome` ACTIVE/COMPLETED/REASSIGNED/FAILED/CANCELLED, `reason`, `sim_time`, timestamps) |
| `robot_positions` | Replay position samples: `robot_id`, `robot_type`, `session_id`, `sim_time`, `x`, `y`, `status` |
| `battery_history` | Battery samples & events: `robot_id`, `session_id`, `sim_time`, `battery`, `event` |
| `activity_logs` | Every engine/system event: `sim_time`, `category`, `level`, `robot_id`, `task_id`, `message`, `session_id`, timestamp |
| `alerts` | Alert center records: `category`, `severity`, `title`, `message`, robot/task ids, `sim_time`, `acknowledged`, `acknowledged_at` |
| `simulation_sessions` | Run archive: `id`, `seed`, `status`, `speed`, `started_at`, `ended_at`, `sim_time`, `tasks_completed`, `tasks_failed`, `reassignments`, `collisions_avoided` |
| `simulation_settings` | Key/value JSON persisted settings (`engine`, `speed`) |
| `dynamic_obstacles` | Runtime-placed blocked cells (`x`, `y`, unique pair, `created_at`) |

Reference data (4 robot types, 14 warehouse locations) is ensured at startup/reset. Sample intervals (~2 simulated seconds for positions, events and ≥1% battery changes) bound replay size; replay frames are capped at 900 per session (`MAX_REPLAY_FRAMES`). The completion sprint regenerated a fresh local database (8 default robots, no tasks/alerts, one stopped session).

---

## 9. Module Descriptions

### Backend
- **`app/simulation/warehouse.py`** — parses the 24×14 ASCII layout, 96 shelf cells, 2 static obstacles, 12 stations plus 2 extra zones (14 locations), spawn cells, walkability, nearest-walkable BFS.
- **`app/simulation/pathfinding.py`** — deterministic 4-neighbour A* with Manhattan heuristic and optional soft cell penalties.
- **`app/simulation/allocation.py`** — eligibility checks / human-readable rejection reasons and weighted robot scoring.
- **`app/simulation/coordinator.py`** — reservation table; atomic reserve/try_reserve/release, ownership queries.
- **`app/simulation/engine.py`** — tick pipeline, robot transit, task lifecycle, battery/charging, traffic coordination and yielding, deadlock watchdog, dynamic obstacles, failures/communication loss/recovery, statistics, snapshots, route overview.
- **`app/simulation/events.py` / `models.py`** — event formatting + alert mapping; robot/task/settings definitions and constants.
- **`app/services/simulation_service.py`** — lifecycle, 20 Hz loop, event persistence, alerts, DB flush/sampling, sessions, broadcast, event-listener hook, demo loop hook, external-reset interception.
- **`app/services/demo_service.py`** — six scenario definitions/guides, deterministic setup, stage engine, evidence capture, report builder, backup/cleanup, WS demo publishing.
- **`app/api/*`** — 11 routers: warehouse/robot-types, robots, tasks, simulation/routes, alerts, analytics, settings, replay, demo, health/communication, WebSocket `/ws` (53 REST paths / 57 methods + `/ws`).
- **`app/communication/*`** — WebSocket fan-out manager with per-client timeout and slow-client eviction; optional MQTT adapter.

### Frontend
- **`pages/Overview.tsx`** — KPI cards, live fleet table, task pipeline, alerts, activity, trends; **Launch Live Demo** entry.
- **`pages/Demo.tsx` + `components/DemoEvidence.tsx` + `demo.ts`** — guided control room, scenario evidence, CSV export, timeline, report.
- **`pages/Simulation.tsx` + `three/*`** — 3D digital twin, cameras, inspectors, live/replay modes.
- **`pages/Fleet.tsx`, `Tasks.tsx`, `Routes.tsx`, `Analytics.tsx`, `Alerts.tsx`, `Settings.tsx`** — robot management/inspection/fault injection, task creation/assignment/history, 2D A* planning grid and obstacles, charts/tables/CSV, alert acknowledgement, simulation & engine settings/logs/sessions/comms.
- **`store.ts`, `api.ts`, `types.ts`, `ui.tsx`** — Zustand state + WebSocket client, typed REST client, shared contracts, UI primitives/formatters/hooks.
- **`useReplay.ts`, `components/ReplayTransport.tsx`, `replay.ts`** — shared replay controller/UI and pure interpolation helpers.
- **`components/Layout.tsx`** — navigation, page metadata, global simulation controls (hidden on the guided demo page).
- **`three/`** — `warehouseLayout.ts` (pure layout builders), `textures.ts`, `assets.ts`, `robotVisuals.ts`, `robotModels.tsx`, `firstPerson.ts`, `WarehouseScene.tsx`.

---

## 10. Core Algorithms

Detailed formulas, pseudocode and edge cases are in `docs/ALGORITHM_EXPLANATION.md`.

### 10.1 A* Pathfinding
The warehouse is a 4-neighbour grid with unit movement cost plus optional soft penalties for cells occupied by parked/non-moving robots (penalty 12, so routes prefer going around unless unavoidable). Static shelves/obstacles, dynamic obstacles and cells of failed/offline robots are hard-blocked. The start cell is always allowed. The open set is a binary heap ordered by `(f, g, x, y)` for deterministic tie-breaking; the heuristic is Manhattan distance. Worst-case complexity is O(E log V) with O(V) memory. A* is used for initial task routes, rerouting around blocked cells (`PATH_BLOCKED`), collision reroutes, dynamic obstacle avoidance, charging dispatch, parking and pull-over.

### 10.2 Intelligent Task Allocation
For every task the engine evaluates all robots. Hard constraints first: robot must be IDLE, have no task, not be charging-intent, possess all required capabilities, meet `min_battery_to_accept` (default 25%), have a feasible route, and satisfy the energy-reserve check:
`need = (trip_distance + 4) × battery_per_cell + remaining_work × battery_per_second`, require `battery − need ≥ reserve_margin` (default 10%). Rejections are reported with reasons (e.g. “missing capability: transport”, “unavailable (status MOVING)”, “battery 18.0% below 25% threshold”, “insufficient battery for task …”). Among eligible robots the score (lower is better) is:

`raw = w_eta·η_norm + w_battery·(1 − battery/100) + w_workload·min(1, workload) − w_capability·capable`
`score = raw / Σw`, defaults `w_eta=0.45, w_battery=0.25, w_workload=0.20, w_capability=0.10`.

`η = distance / max(speed, 0.1) + remaining_work`, normalised by the maximum η among candidates. Ties are broken by robot id. Station-slot control refuses new tasks targeting a pickup/destination that already has `station_capacity` active tasks; such tasks stay `PENDING` and are retried when slots free (dirty-flag scan at most every 0.5 simulated seconds). `GET /api/tasks/{id}/allocation` exposes the explainable decision.

### 10.3 Battery-Aware Scheduling
Each robot type has per-cell and per-second battery drain. Movement drains `distance × battery_per_cell`; pickup dwell and main work drain `battery_per_second`. Crossing `low_battery` (25%) or `critical_battery` (10%) emits events (and alerts for low/critical). A robot at/below 25% is rejected for new tasks; an idle/task-finished low-battery robot sets `charging_intent` and is routed to the nearest reachable free charging station (tie by station id). Charging raises battery at 4%/s from the actual depleted level (no instant refill); on reaching `charge_target` (95%) `ROBOT_CHARGING_COMPLETED` is emitted and the robot drives to a parking cell away from stations, then returns to IDLE/available. Critical battery during work aborts the task (reassignable) and forces charging; depletion fails the robot with a `BATTERY_DEPLETED` reassignment.

### 10.4 Collision Avoidance
A reservation coordinator grants ownership of cells. Before moving into the next cell a robot atomically reserves it; while traversing an edge it holds both source and destination cells. If the next cell is owned by another robot, the robot stops, becomes `WAITING` after 0.25 s and records a throttled (≥1.5 s) `COLLISION_CONFLICT` event. Right-of-way is decided by (higher task priority, then lower robot id). Only the robot with right-of-way may independently reroute around the blocker using A* with the blocker’s reserved cells excluded (preferred: avoid all other robots’ reservations; fallback: avoid just the blocker); the lower-priority robot waits, or in a head-on situation backs out along its trail (`_yield_back`) and resumes when the way is clear. A deadlock watchdog triggers after `deadlock_timeout` (default 5 s): a stuck robot pulls over to the nearest reachable free plain-floor cell (cascading idle “make way” moves for boxed-in robots) and resumes its original phase; if no cell exists, a `DEADLOCK_DETECTED` alert is raised. The invariant “no two robots own/occupy the same cell” is checked in tests and polls continuously.

### 10.5 Dynamic Obstacle Replanning
Operators can place/remove dynamic obstacles on walkable non-station cells that are not reserved. A robot about to enter a blocked cell calls `_replan` with A*; if a different route exists, `ROUTE_RECALCULATED (PATH_BLOCKED)` is emitted and travel continues; otherwise the existing unreachable/parking logic applies. The 3D twin renders a striped hazard barrier at the exact cells.

### 10.6 Dynamic Task Reassignment
When a robot fails, loses communication, depletes its battery or becomes unable to reach a task, `_abort_task_for_robot` releases the task, keeps `work_done` progress, increments `reassign_count`, closes the active assignment row and emits `TASK_REASSIGNED`; the engine immediately attempts `_try_assign` using the same allocation scoring (eligible spare robot) and then emits `TASK_ASSIGNED`. A communication-loss robot auto-recovers after its duration (or manually). A failed robot stays `FAILED` as a routing obstacle until recovered. If no replacement exists, the task remains `PENDING` (auto-assignable later) or `FAILED` when explicitly unrecoverable (e.g. no route).

---

## 11. 3D Digital Twin

(Also see `docs/ALGORITHM_EXPLANATION.md` §3D and `docs/architecture.md` §7.5.)

- **Data-driven layout:** `three/warehouseLayout.ts` derives every structural element from `warehouse.cells` and `locations`. Racks/uprights/beams/decks/pallets/packages are allowed only inside `shelf` cells; obstacles only on obstacle cells; zone tiles/decals/hanging signs from location records. Required labels are generated from data: STORAGE AREA A/B/C, PICKING ZONE, DELIVERY ZONE, CHARGING STATION, LOADING DOCK, UNLOADING DOCK, INSPECTION ZONE, CLEANING ZONE, plus EXIT signs.
- **Environment:** procedural concrete floor texture + navigation grid, steel perimeter walls with hazard band, perimeter pillars, roof trusses, purlins, ceiling deck and emissive light fixtures, dock doors, safety lines/bollards, directional arrows on free cross-aisle cells, static crates and striped dynamic-obstacle barriers.
- **Lighting & rendering:** hemisphere + shadow-casting directional light (1024 map) + low-cost fill/point lights + procedural `Environment` reflections; shared geometry/material caches and instancing; renderer pixel ratio capped `[1, 1.75]`; overhead structures hidden in top-down mode.
- **Robots:** four distinct models — cleaning (disc chassis, twin brushes + spray), picking (mast/arm, tote + parcel), transport (long flatbed hauler + cargo), inspection (mast, LiDAR dome, sweeping scan cone). Wheels spin and bodies lean only while backend status is MOVING; loading/unloading/carrying come from task phase; charging/warning/failed states drive beacon colour, rings, blink rates and ground rings (`robotVisuals.ts`); canvas-sprite tags show `id · battery%` and status colour. All pure mappings are unit-tested.
- **Interaction:** Perspective orbit controls, Top-down camera, First-person walkthrough (`W A S D` / arrows, Shift sprint, drag to look, collision against shelves/obstacles/dynamic obstacles, boundary clamp, pitch clamp), Reset camera; click robot/zone selection with highlight rings, enlarged tag, planned-route lines, goal marker and inspector panels.

---

## 12. Guided Demonstration

(Also see `docs/architecture.md` §7.6 and `docs/DEMO_SCRIPT.md`.)

- **Orchestration:** `DemoService` (backend) is notified of every engine event and polled by the live loop. For each scenario it resets the engine with a deterministic seed and controlled parameters, installs a temporary demo fleet (`D-xx`) without touching the normal roster rows, runs real engine actions and advances stages only when actual state/events satisfy each condition. Manual “Next step” merely previews later explanation stages and cannot complete a scenario.
- **Evidence recorded:** allocation preview snapshots before each assignment (scores, candidates, rejected robots with reasons), concurrency peaks, real conflict/reroute/wait lists and cell-overlap invariant, charging milestones, failure alert + reassignment pair, obstacle/replan records, and the complete-operation checklist.
- **Report:** computed from `engine.build_stats()` and actual robot/task objects; exported client-side as formula-safe CSV.
- **Isolation:** settings/speed/roster backed up and restored on exit; demo robots purged from DB; the demo session is finalized as `COMPLETED` and remains available through the existing replay API. An external `POST /api/simulation/reset` during a demo also triggers cleanup before rebuilding the normal roster.
- **UI:** the control room presents all required sections (header, 3D scene live/replay, guide, live statistics, event timeline, evidence, report, replay). WebSocket `demo` snapshots keep multiple tabs/new connections synchronised; REST polling is a fallback.

---

## 13. Testing Results

Full details and per-file coverage are in `docs/TESTING_AND_RESULTS.md`.

| Verification | Result |
|---|---|
| Backend `pytest` (fresh temp SQLite DBs) | **139 passed** (16 test files; 123 pre-existing + 14 demo + 2 deployment access-protection tests; 137 at 30 Dec submission) |
| Frontend `npm test` (Vitest/jsdom) | **64 passed** (10 files; 47 pre-existing + 13 demo + 4 deployment access-protection tests; 60 at 30 Dec submission) |
| TypeScript `tsc --noEmit` | **clean** |
| Production build (`npm run build`) | **success** — JS 1,754.91 kB (gzip 478.46 kB), CSS 34.03 kB (gzip 6.84 kB), HTML 0.85 kB |
| Scale benchmark (`benchmark_scale.py`) | 10/20/50 robots: 100% tasks completed, 0 deadlocks; 50-robot avg tick 0.032 ms, snapshot 43.6–44 KB |
| Browser — all 9 pages (final sprint, fresh DB, production build) | Loaded with expected content; **0 console errors** |
| Browser — six guided scenarios (final sprint, fresh DB, production build) | All **completed** with real evidence/report; **0 console errors** |
| Browser — demo Session Replay | All six demo sessions listed; playback advanced to 00:05 and showed recorded events |
| Browser — Exit Demo cleanup | Demo idle, fleet restored to `R-01…R-08`, 0 tasks/obstacles, paused fresh session, 6 completed demo sessions archived |
| Browser — Export CSV click | No CSP or console error (CSV content separately unit-tested) |

Two independent browser runs were performed on the production build and a fresh database (the second after the Settings-page cleanup, on bundle `index-DjuW4QV6.js`); both completed all six scenarios with zero console errors. Final-run values (simulated seconds; wall-clock stepping causes small timing differences between runs, while scenario outcomes and event counts are deterministic):

| Scenario | Sim time | Final evidence / report |
|---|---|---|
| 1. Intelligent Task Allocation | 68.92 s | 12/12 completed, 0 failed, 8/8 robots utilised, 12 decisions captured, 18 conflicts avoided |
| 2. Multi-Robot Coordination | 41.14 s | 8/8 completed, peak 8 active robots / 4 types, 11 conflicts avoided |
| 3. Collision Avoidance | 22.41 s | 2/2 completed, 3 real conflicts, 1 collision reroute, 0 cell overlaps |
| 4. Battery Management & Charging | 26.83 s | 1/1 completed, milestones `low_battery → dispatched → charging_started → charging_completed → available`, 1 charging session |
| 5. Robot Failure & Task Reassignment | 25.96 s | CRITICAL `ROBOT_FAILURE`, reassigned `D-01 → D-02`, 1/1 completed, 1 reassignment |
| 6. Complete Warehouse Operation | 47.96 s | 8/8 completed, 9/9 robots utilised, obstacle (7,0) `PATH_BLOCKED` replan then removed, reassignment `D-05 → D-06`, 1 charging session, 8 conflicts avoided |

In both runs Session Replay listed all six recorded demo sessions and played back recorded movement/events, Export CSV executed without CSP/console errors, and Exit Demo restored the normal `R-01…R-08` fleet, settings, zero demo tasks/obstacles and a fresh paused session. Detailed evidence captured during the first run included peak values 8 robots / 4 robot types, 3 conflicts with 1 reroute and 2 waiting robots for scenario 3, the real low-battery eligibility rejection reason for scenario 4, the `ROBOT_FAILURE` alert and `D-01 → D-02` reassignment for scenario 5, and the dynamic obstacle at `(7,0)` recalculated by `Picker-1` for scenario 6. All nine pages were loaded in the browser on the final build with expected content and zero console errors.

Earlier 3D rendering verification measured 60.2 fps (Top-down) and 60.1 fps (Perspective) at 50 robots over 4-second rAF windows with zero console errors; robot models, first-person walkthrough, charging visuals, selection raycasts and dynamic obstacle barrier were verified visually in the same browser.

---

## 14. Limitations

- Single-process in-memory engine with synchronous SQLite persistence on the event loop; suitable for a local single-administrator scenario, not multi-worker production scale.
- No authentication/authorization layer (local administrator tool).
- Optional MQTT adapter is implemented but disabled by default and not tested against a live broker.
- Each robot carries one task at a time (binary workload).
- 3D assets are generated in code from primitives/procedural canvas textures (no external GLTF/texture assets) to stay fully offline; 50-robot 60 fps was measured on the development machine — very low-end GPUs may need the pixel ratio/shadow budget lowered in `WarehouseScene.tsx`.
- Replay frames are sampled every ~2 simulated seconds and capped at 900 frames; interpolated motion is approximate between samples; obstacles are reconstructed from add/remove events.
- Guided demo runs on the shared engine: starting a demo archives the current run (like a reset) and Exit returns to a fresh paused normal session; demo history/tasks remain archived for replay.
- Physics/kinematics are grid/time abstractions, not continuous dynamics; communication loss is simulated via timed/offline state rather than a real network model.
- No frontend E2E runner is wired into CI; browser verification is scripted/manual on the production build, while logic/UI behaviour is covered by pytest and Vitest. No human user study was conducted.

---

## 15. Future Enhancements

- Optional authentication/RBAC and multi-user read-only dashboards.
- PostgreSQL deployment, background workers or event streaming for larger fleets.
- Richer traffic planning (time-window reservation / MAPF prioritised planning), battery-degradation modelling, task batching/preemption.
- Live MQTT/ROS bridge for physical robot integration and hardware-in-the-loop testing.
- GLTF asset pipeline, LODs/WebGPU renderer, and automated Playwright E2E + visual regression tests in CI.
- Demo-mode persistence of scenario metadata in the database, downloadable PDF reports and multi-session comparison analytics.

---

## 16. Conclusion

The project delivers a complete, tested and demonstrable software platform for intelligent multi-robot warehouse fleet management. It combines a deterministic coordination engine (capability/weighted allocation, A*, reservation-based collision avoidance, battery-aware charging, dynamic obstacle handling, fault detection and reassignment) with a professional industrial 3D digital twin and a guided live demonstration control room that explains and proves the algorithms using real engine data. The final verification confirmed all **137 backend** and **60 frontend** automated tests passing at submission (now **139 backend** and **64 frontend** with deployment access-protection coverage), clean TypeScript checks, a successful production build, and all six guided scenarios plus session replay and cleanup working in a real browser on a fresh database with zero console errors. The delivered source, documentation, demonstration script and backup provide a stable academic submission ready for evaluation.

---

## References

1. Hart, P. E., Nilsson, N. J., & Raphael, B. (1968). A Formal Basis for the Heuristic Determination of Minimum Cost Paths. *IEEE Transactions on Systems Science and Cybernetics*, 4(2), 100–107.
2. Russell, S., & Norvig, P. (2020). *Artificial Intelligence: A Modern Approach* (4th ed.). Pearson.
3. Silver, D. (2005). Cooperative Pathfinding. *Proceedings of the First AAAI Conference on Artificial Intelligence and Interactive Digital Entertainment (AIIDE)*, 117–122.
4. LaValle, S. M. (2006). *Planning Algorithms*. Cambridge University Press.
5. Fette, I., & Melnikov, A. (2011). *The WebSocket Protocol* (RFC 6455). IETF.
6. FastAPI Documentation. https://fastapi.tiangolo.com/ (accessed 30 December 2026).
7. SQLAlchemy 2.0 Documentation. https://docs.sqlalchemy.org/ (accessed 30 December 2026).
8. Alembic Documentation. https://alembic.sqlalchemy.org/ (accessed 30 December 2026).
9. Pydantic Documentation. https://docs.pydantic.dev/ (accessed 30 December 2026).
10. React Documentation. https://react.dev/ (accessed 30 December 2026).
11. Three.js Documentation. https://threejs.org/docs/ (accessed 30 December 2026).
12. React Three Fiber Documentation. https://docs.pmnd.rs/react-three-fiber (accessed 30 December 2026).
13. Drei Documentation. https://github.com/pmndrs/drei (accessed 30 December 2026).
14. Zustand Documentation. https://zustand.docs.pmnd.rs/ (accessed 30 December 2026).
15. Recharts Documentation. https://recharts.org/ (accessed 30 December 2026).
16. Vite Documentation. https://vitejs.dev/ (accessed 30 December 2026).
17. Vitest Documentation. https://vitest.dev/ (accessed 30 December 2026).
18. pytest Documentation. https://docs.pytest.org/ (accessed 30 December 2026).
19. Testing Library Documentation. https://testing-library.com/ (accessed 30 December 2026).
20. Tailwind CSS Documentation. https://tailwindcss.com/ (accessed 30 December 2026).

*All quantitative results in this report were measured from the actual implementation and test runs documented in `TESTING_AND_RESULTS.md`; no external research findings or user-study claims are made.*

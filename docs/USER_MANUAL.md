# User Manual
## Intelligent Multi-Robot Fleet Management Platform

Version: final academic submission (30 December 2026)
Project directory: `/Users/aravindak/warehouse-fleet-platform`

This manual explains how to install, start, configure and use the platform, including the 3D digital twin and the Guided Live Demonstration control room.

---

## 1. Prerequisites

| Component | Requirement |
|---|---|
| Operating system | macOS, Linux or Windows with a modern browser (tested on macOS 26.5 with in-app Chromium) |
| Python | 3.11 or newer |
| Node.js | 20 or newer with npm (v26.15.1 / npm 11.21.3 used for final verification) |
| Disk | ~450 MB including `node_modules` and Python virtual environment |
| Network | None required at runtime (all assets are local; install steps need package access once) |

On the development machine Node was installed via Homebrew; if `node`/`npm` are not on `PATH` run `export PATH="/opt/homebrew/bin:$PATH"` first.

---

## 2. Installation and Startup

### 2.1 Backend dependencies and database

```bash
cd /Users/aravindak/warehouse-fleet-platform/backend
python3.11 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/alembic upgrade head          # creates/upgrades backend/data/fleet.db to revision 0002
```

> The submission already contains a fresh migrated `backend/data/fleet.db` with the default 8-robot fleet. Running `alembic upgrade head` is safe and idempotent; to start over, delete `backend/data/fleet.db` and run the upgrade again.

### 2.2 Option A — single server (recommended for demos and evaluation)

```bash
cd /Users/aravindak/warehouse-fleet-platform/frontend
npm install
npm run build                           # tsc --noEmit && vite build → frontend/dist
cd ../backend
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000/** in a modern browser. The FastAPI backend serves the built single-page app at `/` and the API at `/api` (interactive Swagger docs at `/docs`).

If port 8000 is already used by another program, choose another port, e.g.:

```bash
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8010
# open http://127.0.0.1:8010/
```

Same-host browser origins are automatically allowed, so any local port works for the single-server mode.

### 2.3 Option B — development mode (hot reload)

Keep the backend running on port 8000 as above, then:

```bash
cd /Users/aravindak/warehouse-fleet-platform/frontend
npm run dev        # http://localhost:5173 — proxies /api and /ws to 127.0.0.1:8000
```

### 2.4 What happens on first launch
The backend starts the simulation loop immediately with seed 42, an 8-robot fleet (2 cleaning, 2 picking, 2 transport, 2 inspection) and automatic sample-task generation every 18 simulated seconds. The dashboard opens on **Overview**.

---

## 3. Configuration

Copy `backend/.env.example` to `backend/.env` (or export variables directly; the app reads process environment variables — it does not auto-load `.env`, so use `set -a; source .env; set +a` or your shell/service manager before starting uvicorn).

| Variable | Default | Description |
|---|---|---|
| `WFP_DATABASE_URL` | `sqlite:///<backend>/data/fleet.db` | SQLAlchemy URL; PostgreSQL DSN also supported (e.g. `postgresql://user:pass@host/db`). Alembic reads the same variable. |
| `WFP_TICK_INTERVAL` | `0.05` | Seconds between loop iterations |
| `WFP_BROADCAST_INTERVAL` | `0.08` | Minimum seconds between WebSocket state snapshots |
| `WFP_FLUSH_INTERVAL` | `0.5` | Seconds between live DB flushes |
| `WFP_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000` | Comma-separated browser origins for CORS/WebSocket (same-host always allowed) |
| `WFP_MQTT_URL` | unset | Optional MQTT broker URL; requires `paho-mqtt` (not installed by default) |
| `WFP_MQTT_TOPIC` | `warehouse/fleet` | MQTT topic prefix |

Runtime simulation parameters (battery thresholds, charge rate/target, reserve margin, station capacity, pickup dwell, reroute delay, deadlock timeout, allocation weights, auto-generation, seed, speed) are edited on **System Settings** and persisted in the `simulation_settings` table across restarts.

---

## 4. Understanding the Interface

- **Top bar:** page title, live sim clock (`SIM mm:ss`), state (`RUNNING`/`PAUSED`), simulation controls (Start/Pause/Resume, Reset, speed `0.5×–8×`), alert bell with unacknowledged count, real-time connection chip. On the Guided Demo page the global simulation controls are replaced by the demo's own controls.
- **Navigation (sidebar on wide screens, horizontal tabs on narrow screens):** Overview · 3D Simulation · Robot Fleet · Task Management · Route Planning · Analytics & Reports · Alerts · System Settings. The Guided Live Demo is opened from the dashboard and is not in the sidebar.
- **Colour language:** dark navy background; cyan/blue for live/active elements; amber for warnings/paused/charging; red for failures; emerald for success/completed; violet for executing/work.
- **Status badges:** `IDLE` (sky), `MOVING` (cyan), `EXECUTING` (violet), `CHARGING` (amber), `WAITING` (orange), `OFFLINE` (slate), `FAILED` (red). Task statuses: `PENDING`, `ASSIGNED`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `CANCELLED`, `REASSIGNED`.
- **Priority badges:** P5 Critical, P4 High, P3 Normal, P2 Low, P1 Minimal.

---

## 5. Page-by-Page Guide

### 5.1 Overview (dashboard)
- **Header chips:** sim clock, seed, auto-task status (interval or “Auto tasks off”).
- **Actions:** **Launch Live Demo** (primary gradient button), Generate 3 sample tasks, Open 3D Simulation.
- **12 KPI cards:** total/active/idle/charging robots, offline/failed, average battery, active/pending/completed tasks, fleet utilisation, completion rate, average completion time.
- **Panels:** Live Fleet Status table (click a row to select a robot), Task Pipeline, Recent Alerts, Live Activity feed, Fleet Trends charts (task throughput and battery vs utilisation).
- Data is pushed over WebSocket (~10 Hz); no manual refresh is needed.

### 5.2 Guided Live Demo (control room)
Open from **Overview → Launch Live Demo**. URL: `#/demo`.

**Scenario cards (6):**
1. Intelligent Task Allocation
2. Multi-Robot Coordination
3. Collision Avoidance
4. Battery Management & Charging
5. Robot Failure & Task Reassignment
6. Complete Warehouse Operation

**Header:** Live Demo badge, status pill (Ready / Running / Paused / Completed), scenario number/seed/session, title & description, progress bar with current stage, sim clock state. **Exit Demo** (or Back to Dashboard when idle) returns to Overview; leaving the page by any navigation also exits and cleans up an active demo.

**Controls:**
- **Start Demo** (idle state) — initialises and runs the selected scenario.
- **Pause Demo / Resume Demo** — pauses/resumes the real simulation clock.
- **Restart Scenario** — resets the engine/tasks/stages and reruns the current scenario from the beginning.
- **Reset Simulation** — same fresh engine reset for the current scenario.
- **Previous Scenario / Next Scenario** — switch scenarios (wraps around; never runs two scenarios simultaneously).
- **Sim clock speed (1× / 2× / 4×)** — changes the real simulation speed via `/api/simulation/speed` (not just animation speed). Default scenario speed is 2×.
- Clicking a different scenario card while a demo is active switches to and starts that scenario.

**3D view:** *Live 3D View* / *Session Replay* tabs; camera buttons Perspective, Top-down, First-person, Reset camera. Click a robot or station tile to highlight it (live view). Overlay chips show live/final/paused status, sim clock, speed and selected robot/zone.

**Guided Explanation panel:** stage stepper chips (done/active/pending), current step title, and four blocks — **What is happening?**, **Why is it happening?**, **Algorithm responsible**, **Expected result**. Stages advance automatically only when real engine conditions are satisfied. **Next step** manually previews the next explanation stage (marked “Previewing ahead — waiting for the real condition”); it never fakes completion.

**Right column:**
- **Live Statistics:** Total robots, Active robots, Idle robots, Charging robots, Completed tasks, Pending tasks, Failed tasks, Battery average.
- **Event Timeline:** newest-first real engine events with sim time, colour dot by severity, readable label and message (task created/assigned/completed, path conflict, battery warning, charging, failure, reassignment, obstacle, demo notes).
- **Scenario Evidence panel** (depends on scenario):
  - *Allocation Decisions:* one row per task with chosen robot & score; click to expand scored candidates (lower is better) and rejected robots with reasons; counters for decisions/scored/capability rejections.
  - *Coordination Evidence:* peak active robots/types/utilisation, live utilisation, assignments to distinct robots.
  - *Conflict Evidence:* conflicts detected, collision reroutes, waiting robots, cell overlaps (must be 0), conflict records and reroute entries.
  - *Battery & Charging Evidence:* start battery, threshold, charge target/station, live battery bar, milestone checklist and recorded allocator rejection at low battery.
  - *Failure & Reassignment Evidence:* chronological trace (failure injection → CRITICAL alert → task reassigned → replacement started) with live robot state.
  - *Operation Evidence:* dynamic obstacle lifecycle, failure/reassignment, charging cycle, concurrency/conflict tiles.

**Final Performance Report:** appears when the scenario completes (the simulation pauses automatically). Shows Total tasks, Completed, Failed, Avg completion time, Robots utilized, Robot idle time, Battery consumption, Distance travelled, Collision avoidance, Reassignment events, plus per-robot and per-task tables. **Export CSV** downloads `demo-report-<scenario>-session-<id>.csv`.

**Session Replay tab:** lists recorded demo sessions as quick buttons and in the session selector (`Session #N · Demo: <title> …`). Use Play/Pause, speed 1×–8×, timeline slider, and the Replay Events card (updates with replay time). It reuses the same replay API as the 3D Simulation page.

**Demo behaviour to know:** starting a demo archives the current normal run (like a reset) and uses temporary `D-xx` robots; **Exit Demo** restores the normal fleet/settings/speed and starts a fresh paused normal session. Completed demo sessions remain archived and replayable.

### 5.3 3D Simulation
- Mode toggle: **Live Simulation** / **Session Replay**.
- Camera toolbar: **Perspective**, **Top-down**, **First-person**, **Reset camera**.
  - Perspective/Top-down: drag to orbit/pan, right-drag to pan/rotate, scroll to zoom; click a robot or station tile/sign/decal to select.
  - First-person: `W A S D` or arrow keys walk, `Shift` sprint, drag to look around; collision with shelves/obstacles/dynamic obstacles/bounds; `Reset camera` returns to the starting viewpoint.
- Legend chips: robot types, planned route, status colours; warehouse legend lists station kinds, shelf and dynamic obstacle.
- **Robot Inspector** (when a robot is selected): battery bar, activity/phase, position, speed, workload, tasks completed, distance, capability badges, charging/conflict badges, current task card with progress, Open in Fleet / Clear selection.
- **Zone Inspector** (when a station/zone is clicked): kind, id/cell, description, active tasks, completed count, nearby robots (≤2.5 cells) with quick-select buttons, zone task list.
- **Session Replay:** choose a session from the selector (all replayable sessions, including completed demo sessions), Play/Pause, replay speed 1×/2×/4×/8×, timeline slider, sampling metadata, and the Replay Events list. The live simulation keeps running in the background while replaying.
- Snapshot card shows live sim time, tick, active tasks, conflicts avoided, pull-overs, deadlock alerts.

### 5.4 Robot Fleet
- Filter robots by type and status; each card shows name/id, type, status badge, battery, current task/activity and quick actions.
- **Add Robot** modal: type, optional name, optional starting battery; new robot joins as IDLE.
- Robot card actions: inspect, fail (injects `ROBOT_FAILED`, reassigns task), simulate comm loss (auto-recovers after 15 s), recover, remove.
- **Inspect modal:** identity/status, KPI tiles, battery history chart, assignment history, activity log.
- Failed/offline robots are routing obstacles until recovered.

### 5.5 Task Management
- Status tabs/filters; **Generate** sample tasks; **New Task** modal (type, pickup location, destination when applicable, priority 1–5, optional estimated duration, auto-assign toggle).
- Each task row shows type, priority, route, status, assigned robot, progress and actions: **Assign** (opens Allocation Preview modal with recommended robot, weighted scores for eligible robots, rejected reasons, station availability; manual override allowed), **History** (assignment history), **Cancel**.
- Auto-generated tasks arrive every 18 simulated seconds by default (can be disabled in Settings).

### 5.6 Route Planning
- Interactive **Warehouse Navigation Grid** (2D): tools Inspect, Set start, Set goal, Toggle obstacle. Click cells to place start/goal or add/remove dynamic obstacles on free floor cells (stations/occupied cells are rejected with a message).
- **A\* Preview Result:** path found/not found, cost, steps, explored cells, path cells. Preview reruns automatically when obstacles change.
- **Live Planned Routes:** robots currently navigating with phase/goal/remaining steps/path; **Dynamic Obstacles** list with remove actions.

### 5.7 Analytics & Reports
- KPI summary cards.
- Charts: Task Throughput Over Time, Battery & Fleet Utilization, Tasks Completed per Robot, Robot Utilization Comparison (Recharts).
- **Robot Performance Comparison** table: status, battery, tasks, distance, busy/idle/charging time, utilisation, energy consumed, conflicts.
- **Task Breakdown by Type** table: total/completed/failed/pending/in-progress/average completion.
- **Persisted Records** counters from the database (alerts, assignments, reassignments, sessions).
- **Download CSV** (`/api/analytics/export.csv`, formula-injection safe) contains summary, robot performance and task tables.

### 5.8 Alerts
- Counters by severity for unacknowledged alerts; tabs All / Unacknowledged / Acknowledged; filters by category and severity.
- **Acknowledge all**, per-alert **Acknowledge**, **Refresh**.
- Alerts are generated for low/critical battery, robot failure, communication failure, path blocked, deadlock, collision conflict avoided, task reassignment, task completion and task failure.

### 5.9 System Settings
- **Simulation Control:** Start/Pause/Resume & speed via the shared controls; reset with a reproducible seed (`Reset with seed`; blank keeps current seed); session/sim time/seed/speed tiles.
- **Automatic Task Generation:** enable/disable and interval; save.
- **Thresholds & Timing:** low/critical battery, charge target/rate, min battery to accept, reserve margin, station capacity, pickup dwell, reroute delay, deadlock timeout; save thresholds.
- **Allocation Weights:** ETA, battery, workload, capability with live weight sum; reset to defaults / save.
- **Communication Status:** REST, WebSocket (active/total connections, dropped, timeouts, interval), optional MQTT status; refresh.
- **Session History** table and **Activity Logs** with category filter.

---

## 6. Common Tasks

| Goal | Steps |
|---|---|
| Run a guided evaluation | Overview → **Launch Live Demo** → scenario card → **Start Demo** → optionally **4×** → read guide/evidence → inspect **Final Performance Report** → **Export CSV** → **Session Replay** tab → **Exit Demo**. |
| Create & assign a task manually | Task Management → **New Task** → choose type/pickup/destination/priority → leave Auto-assign on (or off and use **Assign**). |
| See why a robot was rejected | Task Management → **Assign** on a PENDING task, or run Demo Scenario 1 and expand an allocation decision. |
| Simulate a robot failure | Robot Fleet → **Fail** on a busy robot (or Demo Scenario 5). Watch Alerts and the task's reassignment/History. |
| Place an obstacle | Route Planning → **Toggle obstacle** → click a free floor cell (or POST `/api/simulation/obstacles`). Remove via the obstacle list or DELETE endpoint. |
| Replay a past run | 3D Simulation → **Session Replay** → choose session → Play / scrub timeline. Demo sessions are also listed in the Demo page replay tab. |
| Clean reset | Header **Reset** (or Settings **Reset with seed**) archives the current session and returns robots to bays; delete `backend/data/fleet.db` and run `alembic upgrade head` for a completely fresh database. |

---

## 7. Keyboard and Mouse Controls

| Context | Input | Action |
|---|---|---|
| Orbit/Top-down camera | Left-drag | Orbit / pan |
| | Right-drag | Pan / rotate |
| | Scroll wheel | Zoom |
| | Click robot/station | Select robot / zone |
| First-person camera | `W A S D` or arrow keys | Walk relative to view direction |
| | `Shift` (hold) | Sprint (2.9 vs 1.55 units/s) |
| | Pointer drag | Look around (pitch clamped ±1.15 rad) |
| Global | Sidebar / nav buttons | Switch pages (leaving demo auto-cancels it) |

---

## 8. API and WebSocket Quick Reference

Base URL: `http://127.0.0.1:<port>/api`. OpenAPI docs at `/docs`.

- Simulation: `GET /simulation/state`; `POST /simulation/{start,pause,resume,reset,speed}`; `POST /simulation/obstacles`; `DELETE /simulation/obstacles/{x}/{y}`; `GET /simulation/logs`, `/simulation/sessions`; `GET /routes`; `POST /routes/preview`.
- Robots: `GET/POST /robots`; `GET/DELETE /robots/{id}`; `POST /robots/{id}/{failure,comm-failure,recover}`; `GET /robots/{id}/history`; `GET /robot-types`.
- Tasks: `GET/POST /tasks`; `POST /tasks/generate`; `GET /tasks/{id}`; `GET /tasks/{id}/allocation`; `POST /tasks/{id}/{assign,cancel}`; `GET /tasks/{id}/assignments`.
- Alerts: `GET /alerts`; `POST /alerts/{id}/acknowledge`; `POST /alerts/acknowledge-all`.
- Analytics: `GET /analytics/{summary,robots,timeseries,tasks}`; `GET /analytics/export.csv`.
- Replay: `GET /replay/sessions`; `GET /replay/sessions/{session_id}`.
- Guided demo: `GET /demo/scenarios`, `GET /demo/state`; `POST /demo/{start,pause,resume,restart,next,previous,advance,reset,cancel}`.
- Settings/meta: `GET/PUT /settings`; `GET /warehouse`, `/health`, `/system/communication`.

WebSocket `/ws` (same host/port): connect to receive `{"type":"state","data":…}` (plus an active `{"type":"demo","data":…}` snapshot), periodic `state` snapshots (~10 Hz), `{"type":"event","data":…}` events and `demo` updates. Send `{"type":"ping"}` or `ping` to receive `pong`.

Example curl commands:

```bash
curl -s http://127.0.0.1:8000/api/health
curl -s -X POST http://127.0.0.1:8000/api/simulation/pause
curl -s -X POST http://127.0.0.1:8000/api/demo/start -H 'Content-Type: application/json' \
     -d '{"scenario_id":"collision_avoidance","autoplay":true}'
curl -s http://127.0.0.1:8000/api/demo/state
curl -s -X POST http://127.0.0.1:8000/api/demo/cancel
```

---

## 9. Data Management

- **Default database:** `backend/data/fleet.db` (SQLite), created/upgraded with Alembic (two revisions).
- **Reset demo data:** stop the server, delete `backend/data/fleet.db`, run `.venv/bin/alembic upgrade head`, start the server. Reference data and the 8-robot fleet are recreated on startup.
- **Backup:** copy `backend/data/fleet.db` while the server is stopped (or use a PostgreSQL dump when configured with `WFP_DATABASE_URL`). A clean source backup excludes the database and can regenerate it from migrations.
- **Session history:** each Reset/Startup/demo start creates a new session; completed sessions stay replayable through `GET /api/replay/sessions`.

---

## 10. Troubleshooting

| Symptom | Likely cause / solution |
|---|---|
| `Cannot reach the backend API` in UI | Backend not running or wrong port; start uvicorn and open the same host/port as the API. |
| `Address already in use` on port 8000 | Another service is using it. Use `--port 8010` (and open `http://127.0.0.1:8010/`), or stop the other process with `lsof -nP -iTCP:8000 -sTCP:LISTEN`. |
| `no such table` / startup DB error | Run `cd backend && .venv/bin/alembic upgrade head` (or delete `fleet.db` and rerun). |
| `node`/`npm` not found | Add Homebrew/npm path, e.g. `export PATH="/opt/homebrew/bin:$PATH"`. |
| Blank page or old UI after rebuild | Hard-refresh the browser (the hashed asset name changes each build); ensure `frontend/dist` exists and restart uvicorn if it was started before the first build. |
| Demo page shows “Loading guided demonstration…” | Backend `/api/demo/state` failed or old backend process; confirm `/api/demo/scenarios` responds and restart uvicorn after code updates. |
| Replay shows “No replay frames” | Session ran too briefly to reach the ~2 simulated-second sampling interval; run longer, or select another session (demo sessions record samples every ~2 sim s). |
| 3D scene slow on low-end GPU | Lower `dpr` range and/or shadow map size in `frontend/src/three/WarehouseScene.tsx`; overhead structures are already hidden in Top-down. |
| Browser console CSP error after editing frontend | Rebuild with `npm run build`; the backend CSP only allows same-origin scripts/styles. |
| Alerts/activity look busy after testing | Use Settings Reset or regenerate a fresh database as described in §9. |

---

## 11. Support Files

- `README.md` — quick overview, API summary, test commands.
- `docs/FINAL_PROJECT_REPORT.md` — full academic report.
- `docs/SYSTEM_ARCHITECTURE.md`, `docs/ALGORITHM_EXPLANATION.md`, `docs/TESTING_AND_RESULTS.md`.
- `docs/DEMO_SCRIPT.md` — 10-minute evaluation walkthrough.
- `docs/FINAL_CHECKLIST.md` — submission checklist and backup details.
- `docs/architecture.md`, `docs/audit-report.md` (historical), `docs/benchmark-results.json`.
- `backend/.env.example`, `.gitignore`.

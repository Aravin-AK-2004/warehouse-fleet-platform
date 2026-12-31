# Final Engineering Audit Report
## Intelligent Multi-Robot Fleet Management Platform (v1.1)

> **Historical document.** This report records the engineering audit performed on 2026-12-30
> (123 backend / 26 frontend tests at that time) before the later 3D digital-twin upgrade and the
> Guided Live Demonstration Mode were added. For the current, verified state of the project see
> `docs/TESTING_AND_RESULTS.md` and the other final reports in this folder
> (`FINAL_PROJECT_REPORT.md`, `SYSTEM_ARCHITECTURE.md`, `ALGORITHM_EXPLANATION.md`,
> `USER_MANUAL.md`, `DEMO_SCRIPT.md`).

**Audit date:** 2026-12-30
**Scope:** `/Users/aravindak/warehouse-fleet-platform` (backend, simulation engine, database, REST/WebSocket API, frontend, 3D visualisation, documentation)
**Constraint honoured:** no rebuild from scratch; existing functionality and all previously passing tests were preserved and extended.

---

## 1. Audit Method

1. Inspected the complete backend (`app/simulation`, `app/services`, `app/communication`, `app/api`, `app/models.py`, `app/schemas.py`, Alembic migrations) and frontend (`pages/*`, `components`, `three`, `store`, `api`, `ui`).
2. Established a baseline: `83` backend tests passing, frontend typecheck/build clean.
3. Ran bespoke scale benchmarks (10 / 20 / 50 robots, multiple seeds/tasks) and invariant checkers on **every tick** (no cell owned by two robots, coordinator ownership matches robot cells, battery within 0–100).
4. Reproduced every failure deterministically, diagnosed root causes, implemented minimal fixes, added regression tests, and re-ran the full suites.
5. Exercised the production build in a real browser (Chromium in-app): all 8 pages, live WebSocket updates, task creation, A* preview + obstacle toggling, and session replay playback.
6. Reviewed API validation, error paths, CORS/headers/WebSocket origin handling and CSV export for injection.

---

## 2. Features Verified

### Frontend modules (all 8 pages, production build, zero console errors)
| Page | Verified |
|---|---|
| Overview | 12 KPI cards from live engine stats, live fleet table, task pipeline, recent alerts, live activity feed, Recharts trend charts, quick actions work |
| 3D Simulation | Interactive R3F warehouse: shelves, stations, obstacles, 4 distinct robot models, labels, status rings, resource paths, orbit/zoom/pan, perspective/top-down cameras, robot inspector; **Live Simulation / Session Replay** tabs with timeline & playback |
| Robot Fleet | Type/status filters, robot cards (battery, task, stats), inspect modal (battery history chart, assignment history, activity), add robot (type/name/battery), fail/comm-loss/recover/remove |
| Task Management | Create-task modal (type-aware pickup/destination lists, priority, duration, auto-assign), sample generator, status tabs, filters, allocation modal (eligible scores + rejection reasons + station-slot status), cancel, assignment history |
| Route Planning | 2D grid map with live robots/routes/obstacles, Set start/Set goal/Toggle obstacle tools, A* preview (cost/steps/explored) with automatic rerun on obstacle changes, live route list, obstacle list |
| Analytics & Reports | KPI cards, task throughput chart, battery/utilization dual-axis chart, per-robot bar charts, robot performance table, task breakdown table, persisted-record counters, CSV download |
| Alerts | Unacknowledged counters by severity, acknowledgement/category/severity filters, acknowledge one / acknowledge all, live refresh on new alert events |
| System Settings | Start/pause/reset with seed, speed, thresholds incl. station capacity & deadlock watchdog, allocation weights with formula, auto task generation, communication status (REST/WS/MQTT + WS delivery metrics), session history, filterable activity logs |

### Backend modules
- **Simulation engine** (pure Python, framework-free): warehouse map, A* (+ penalties), capability & weighted allocation, station slot control, battery/charging, reservation coordinator, yielding, pull-over deadlock watchdog, dynamic obstacles, failures/comm-loss/recovery, reassignment with preserved partial work, deterministic seeded RNG, timeseries samples.
- **Persistence**: 12 tables, 2 migrations (`0001_initial_schema`, `0002_robot_positions_type_session`) verified for upgrade & downgrade; session attribution on positions, battery history and activity logs.
- **Service layer**: 20 Hz clock loop, event persistence with contained failures, alert generation, session lifecycle, settings persistence across restart.
- **Communication**: 42 REST endpoints + WebSocket `/ws`; slow-client eviction; reconnect resync; optional MQTT adapter (disabled by default).
- **All API endpoints**: registered set checked against documented contract via OpenAPI + smoke calls (`test_api_completeness.py`).

---

## 3. Tests Executed

| Suite | Command | Result |
|---|---|---|
| Backend (pytest) | `cd backend && .venv/bin/python -m pytest` | **123 passed** (baseline 83 + 40 new) |
| Frontend (Vitest) | `cd frontend && npm test` | **26 passed** (5 files) |
| Frontend typecheck | `cd frontend && npx tsc --noEmit` | clean |
| Frontend production build | `cd frontend && npm run build` | success (dist ~1.59 MB JS / 431 KB gzip) |
| Scale benchmark | `cd backend && .venv/bin/python scripts/benchmark_scale.py` | all cases 100% tasks completed, 0 deadlocks |
| Extra stress matrix | 12 runs (seeds 11/23/42/7, 10–50 robots, 30–40 tasks, station capacity 1 & 2) | 12/12 complete, 0 deadlocks in final engine |
| Browser smoke | Chromium via in-app browser on `http://localhost:8000` | all 8 pages 0 console errors; replay verified; A* preview + obstacle detour verified |

New/expanded test files: `test_scale.py`, `test_deadlock.py`, `test_charging.py`, `test_reassignment_edges.py`, `test_replay.py`, `test_security.py`, `test_api_completeness.py`, plus additions to `test_websocket.py`, `test_database.py`, `test_api.py`, `test_engine_core.py`; frontend `src/test/{ui,api,store,replay,components}.test.*`.

---

## 4. Performance Results

From `docs/benchmark-results.json` (single local Python process, CPython 3.11):

| Robots | Tasks | All completed at | Avg tick | Max tick | Snapshot | Conflicts avoided | Pull-overs | Deadlocks | Worst wait |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 20 | 197.9 sim s | 0.010 ms | 0.45 ms | 18.8 KB | 18 | 1 | 0 | 4.4 s |
| 20 | 20 | 192.3 sim s | 0.015 ms | 0.76 ms | 25.0 KB | 22 | 2 | 0 | 4.4 s |
| 50 | 20 | 238.9 sim s | 0.032 ms | 1.86 ms | 43.6 KB | 27 | 2 | 0 | 4.4 s |
| 50 (cap 2) | 16 | 155.5 sim s | 0.033 ms | 1.71 ms | 41.5 KB | 58 | 5 | 0 | 4.4 s |

- 50-robot engine tick is ~0.03 ms average (far below the 50 ms budget of a 20 Hz loop); snapshot ~44 KB at 10 Hz is trivial for local WebSocket.
- Before optimisation (baseline audit), a 50-robot / 40-task stress run showed extended gridlocks, 200+ pull-overs and robots exhausting battery in livelocks; after fixes the same class of workload finishes with low conflict counts and zero deadlocks.

---

## 5. Issues Discovered, Impact, Fixes and Regression Tests

### Issue 1 — Spawn fallback placed robots on stations and docking pockets (50-robot scale)
- **Problem:** After the 24 dedicated bays were used, `_find_spawn_cell` scanned the grid from row 0, placing robots on/around `pickup-1`, `destination-1` and chargers.
- **Impact:** At 50 robots the docking area was immediately clogged; idle robots blocked station access and tasks starved.
- **Fix:** Spawn order is now (1) dedicated bays, (2) plain-floor cells sorted by distance from stations (farthest first), (3) any free plain-floor, (4) last resort any free walkable cell. Robots never spawn on stations.
- **Tests:** `test_scale.py::test_fleet_scale_completes_all_tasks_without_deadlock` asserts no robot cell is in `location_at`; boxed-in cascade test in `test_deadlock.py`.

### Issue 2 — Deadlock: yielding robot stuck after backing onto a pickup station
- **Problem:** A robot yielding head-on backed out of the corridor onto `pickup-2`; its `path` was empty while `yielding=True`, so the other robot could not detect a head-on, the yielder could not back up further, and there was no free cell to resume into. Both waited forever (~30 s+ observed).
- **Impact:** Permanent gridlock of all tasks using that station; robots waited until the end of the test.
- **Fix:** Added deadlock watchdog: after `deadlock_timeout` (default 5 s) a stuck robot **pulls over** to the nearest reachable free floor cell (`ROBOT_PULLED_OVER`), then `RESUME_AFTER_PULLOVER` re-plans to its phase goal. Yielding robots check the watchdog inside `_continue_yield`.
- **Tests:** `test_deadlock.py::test_four_robot_ring_deadlock_resolved_by_pull_over`, `test_scale.py`, `test_deadlock.py::test_dense_fleet_does_not_suffer_recalculation_churn`.

### Issue 3 — Deadlock: idle robot boxed in on a station by other idle robots
- **Problem:** A robot finishing work on a station could not find a parking route (all exits occupied) and became idle on the station. Two other idle robots then parked around it, boxing it in; incoming task robots could never reach the station.
- **Impact:** All future tasks for that station stalled indefinitely; make-way failed for the same reason.
- **Fix:**
  - Parking prefers plain-floor cells at least 3 cells from every station (tiered: ≥3 → ≥2 → any), keeping docking pockets clear.
  - `_make_way` now cascades: if an idle robot cannot move, adjacent idle robots blocking its exits are recursively asked to move aside (depth-limited, visited set).
  - `_schedule_charging` retries evacuating idle robots still sitting on station cells each tick.
- **Tests:** `test_deadlock.py::test_boxed_in_idle_robot_on_station_is_cleared_by_cascade`.

### Issue 4 — Livelock: two robots rerouted simultaneously into the same alternate corridor
- **Problem:** Two robots blocked each other head-on; both independently ran A* around the other and picked the same alternative cells (row 0 / row 1 pocket). Each tick they swapped positions/routes, burning battery until they hit 0% and FAILED, permanently blocking `destination-1`/`pickup-1` for remaining tasks.
- **Impact:** Tasks could never complete; robots died from battery drain while "moving".
- **Fix:**
  - Only the robot with **right-of-way** (task priority, tie-break robot id) may reroute around another robot. The lower-priority robot waits, or `_yield_back`s when head-on. This removes the symmetric dodge.
  - Reroutes prefer paths avoiding **all currently reserved cells** (blocker anchor/target/claims + other robots), falling back to blocker-only route only when no all-free route exists.
  - Stationary robots add a soft traversal penalty (+12) in A* (`pathfinding.astar(..., penalties=...)`), so routes naturally flow around parked/moving groups.
  - Replanning no longer resets `blocked_time`, so futile replan loops cannot postpone the deadlock watchdog.
  - `_replan` ignores identical candidate paths (no recalculation event spam / no reset).
- **Tests:** `test_engine_core.py::test_low_battery_...` etc. remain; `test_scale.py::test_weighted_astar_prefers_routes_around_parked_robots`, `test_scale.py` 50-robot completion, `test_deadlock.py::test_dense_fleet_does_not_suffer_recalculation_churn`.

### Issue 5 — Livelock: make-way robot parked on the requester's alternative route (flip-flop)
- **Problem:** An idle robot asked to move parked on the exact cell the blocked robot would use when replanning around the old blocker, so they alternated forever.
- **Impact:** A task robot and idle robot oscillated without progressing; battery drained.
- **Fix:** When asking an idle robot to make way, the avoid-set includes the requester's entire remaining path plus its current cell and target; reroutes also exclude the blocker's mid-move target cell so planners never chase a robot that is still in transit.
- **Tests:** covered by the 50-robot scale/deadlock/churn suites and `test_coordination.py` corridor tests.

### Issue 6 — Gridlock/livelock under heavy station contention (station overcrowding)
- **Problem:** Random workloads funnel most PICKING/TRANSPORT tasks through a single destination station. With many robots, crowds formed around stations: hundreds of pull-overs, deadlock alerts, tasks stuck, 50-robot runs not completing within 600 s.
- **Impact:** Poor throughput at scale; unbounded traffic jams.
- **Fix:** **Station slot capacity** (`station_capacity`, default 1, range 1–4) enforced by automatic allocation: a new task is only dispatched when each of its stations/zones has fewer than capacity active tasks; otherwise it stays `PENDING` and is assigned automatically when a slot frees. `allocation_preview` reports `station_available: false` and reasons; manual assignment may override intentionally. Added to settings API/validation and Settings UI.
- **Tests:** `test_scale.py::test_station_slot_capacity_queues_extra_tasks`, `test_api.py::test_settings_update_get_and_validation` (bounds and deadlock_timeout > reroute_delay).

### Issue 7 — An unsolvable physical gridlock could hang silently
- **Problem:** In a fully occupied ring (no free cell anywhere) no sequential move exists.
- **Impact:** Silent stall with no administrator feedback.
- **Fix:** Watchdog reports `DEADLOCK_DETECTED` (alert category `ROBOT_UNAVAILABLE`, warning) if pull-over cannot find a free cell; throttled per robot; counted in `stats.deadlocks_detected`.
- **Tests:** `test_deadlock.py::test_unsolvable_full_ring_raises_deadlock_alert_instead_of_hanging_silently`.

### Issue 8 — Allocation performance: A* run for incapable/unavailable robots
- **Problem:** `select_robot` computed A* trip distances for every robot before checking capability/status/battery. Pending-task scans ran every tick for every pending task.
- **Impact:** Avoidable CPU cost at 50 robots / many queued tasks.
- **Fix:** Hard constraints (status, charging, capabilities, min battery) checked first; pending-task scans are dirty-flag driven and throttled to 0.5 simulated seconds; blocked-cell walkability set is cached per tick and invalidated on status/obstacle changes; station loads computed from active tasks only. Benchmark now 0.032 ms/tick at 50 robots.
- **Tests:** `test_scale.py::test_50_robots_scale_metrics_and_performance` enforces avg < 8 ms, max < 250 ms, snapshot < 150 KB; `test_allocation.py`.

### Issue 9 — WebSocket slow client could stall the whole realtime stream
- **Problem:** `ConnectionManager.broadcast` awaited `ws.send_json()` without a timeout; one stalled TCP client would block the loop, delaying state/events for everyone and the simulation loop.
- **Impact:** Denial-of-service style stall from a slow/hung client.
- **Fix:** Per-client send timeout (1 s default) with `asyncio.wait_for`; timed-out/dead sockets are removed and counted (`dropped_connections`, `send_timeouts`) and exposed in `/api/system/communication`.
- **Tests:** `test_websocket.py::test_connection_manager_drops_slow_client_without_stalling_broadcast`, `test_connection_manager_removes_broken_connections`, `test_communication_status_exposes_ws_delivery_metrics`.

### Issue 10 — Security: wildcard CORS, no security headers, no WebSocket origin check
- **Problem:** `allow_origins=["*"]`; no CSP/XFO/etc.; any website could open a WebSocket to the local server (cross-site WebSocket hijacking).
- **Impact:** Malicious web pages could read/control the local fleet API from the user's browser.
- **Fix:** `WFP_ALLOWED_ORIGINS` (default localhost dev + prod ports; same-host always allowed); restricted CORS methods/headers; `is_origin_allowed` enforced on the WebSocket handshake (non-browser clients allowed, untrusted browser origins closed with code 1008); HTTP middleware adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and CSP (Swagger excluded).
- **Tests:** `test_security.py::test_security_headers_present_on_api_and_spa`, `test_cors_allows_only_configured_origins`, `test_origin_helper_allows_same_host_and_configured_only`, `test_websocket_rejects_untrusted_origin_and_accepts_local`.

### Issue 11 — CSV formula injection & unvalidated robot names
- **Problem:** Robot names accepted `=`, `+`, `-`, `@` prefixes and control characters; CSV export wrote them verbatim (Excel/Sheets formula execution). Blank/control-char names were accepted.
- **Fix:** CSV cells starting with `= + - @ \t \r` are prefixed with `'`; `RobotCreate.name` is trimmed, non-empty and rejects control characters (max 60).
- **Tests:** `test_security.py::test_csv_export_neutralises_formula_injection`, `test_robot_name_validation_rejects_blank_and_control_chars`, `test_malformed_json_and_method_errors_are_clean`.

### Issue 12 — Session samples/logs not attributable to sessions (blocked reliable replay)
- **Problem:** `sim_time` resets to 0 on each reset; `robot_positions`, `battery_history` and `activity_logs` had no `session_id`; robot type could be lost when robots were removed.
- **Impact:** Replay of an archived session would mix samples from other sessions; replay impossible to implement correctly.
- **Fix:** Migration `0002_robot_positions_type_session` adds `robot_type` + `session_id` to `robot_positions`, `session_id` to `battery_history` and `activity_logs` (indexed); service writes them and creates the session row before bootstrapping robots; implemented `GET /api/replay/sessions` and `GET /api/replay/sessions/{id}` (frames, batteries, robot metadata, reconstructed obstacles, events, 900-frame cap).
- **Tests:** `test_replay.py` (5 tests), `test_database.py` (migration columns, session attribution), `test_database.py::test_reset_archives_session_and_cancels_open_tasks`.

### Issue 13 — Frontend WebSocket reconnect race & missing resync after reconnect
- **Problem:** `connectSocket`'s `onclose` handler compared a module-level `intentionallyClosed` flag, which could cause a stale socket close to schedule reconnects or leave `connected` true after `disconnectSocket`; after a reconnect the store relied solely on the initial WS message and did not refresh missed alerts/state via REST.
- **Impact:** Stale/inconsistent UI after network hiccups; incorrect connection indicator.
- **Fix:** `onclose` ignores stale sockets (`socket !== ws`), `disconnectSocket` explicitly clears `connected`; `onopen` resynchronises via `api.state()` and unacknowledged alert count. Store/resync covered by Vitest tests.
- **Tests:** `frontend/src/test/store.test.ts` (connect, resync, events/alert counters, cap, reconnect + stop reconnecting).

### Issue 14 — Frontend automated tests were absent
- **Problem:** Only typecheck/build verified the frontend.
- **Fix:** Added Vitest + jsdom + Testing Library, 5 suites / 26 tests: formatting & domain helpers, API client error/query handling, replay interpolation, Zustand store + WebSocket lifecycle, Layout/SimControls/Overview/Alerts components (mocked API).
- **Tests:** `cd frontend && npm test` → 26 passing.

### Issue 15 — 3D visualisation gaps
- **Problem:** No clear indication of charging activity, no goal indicator for selected robot, stationary states hard to notice, no warehouse boundary.
- **Fix:** Pulsing status rings (charging/waiting/failed/selected), amber charging beacon beams, selected-robot route highlighted in bright white-blue with a goal ring/marker, dynamic-obstacle floor warning ring, warehouse perimeter boundary frame.
- **Verification:** Production build rendered in browser (screenshots reviewed), zero console errors, replay overlays verified.

### Issue 16 — Missing replay UI (feature request "if feasible")
- **Fix:** `Simulation` page now has Live Simulation / Session Replay tabs with session picker, timeline slider, play/pause, 1×–8× playback speed, interpolated positions/battery between persisted frames, replay barriers/obstacles, historical event feed, and session metadata card.
- **Tests:** `frontend/src/test/replay.test.ts` (interpolation, obstacle timing, missing robots), backend `test_replay.py`; browser E2E verified playback advancing (REPLAY 00:10) with 24 frames and events.

### Minor fixes / hardening
- Settings validation now rejects `deadlock_timeout <= reroute_delay` and enforces `station_capacity` 1–4; verified by API test.
- `_on_engine_event` contains DB exceptions per event (simulation keeps running, event still broadcast); unknown event types are logged generically (`test_database.py`).
- Test-only corrections made during audit: A* test blocked set, corridor path cost, timing tolerance for parking move; no production behaviour weakened.
- Added `Station slot capacity` and `Deadlock watchdog timeout` to Settings UI and types; simulation snapshot card shows pull-overs and deadlock alerts.

---

## 6. Remaining Limitations

- Single-process in-memory engine with synchronous SQLite persistence; suitable for local/single-admin usage, not horizontal multi-worker deployment.
- No authentication/authorisation (by design for a local administrator tool); if exposed on a network, put it behind an authenticating reverse proxy and set `WFP_ALLOWED_ORIGINS`.
- Optional MQTT adapter is present but inactive without `paho-mqtt` / `WFP_MQTT_URL`; not integration-tested against a live broker.
- Each robot executes one task at a time.
- Physically unsolvable gridlocks (zero free cells in a closed ring) cannot be resolved by movement planning; the engine raises `DEADLOCK_DETECTED` and counts them.
- Replay is sampled every ~2 simulated seconds (interpolated visually), capped at 900 frames per session; obstacles are reconstructed from add/remove events.
- 3D visuals are stylised in-code primitives (no external assets) to keep the app fully offline.
- No browser E2E test runner in CI (browser smoke checks are manual; unit/component logic is covered by Vitest).

---

## 7. Final Instructions to Run the Application

```bash
# one-time Node PATH (Homebrew install)
export PATH="/opt/homebrew/bin:$PATH"

# --- Backend (terminal 1)
cd /Users/aravindak/warehouse-fleet-platform/backend
.venv/bin/alembic upgrade head            # upgrades to revision 0002 (already applied in dev DB)
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000

# --- Frontend: either open the production build directly (served by backend)
#     http://127.0.0.1:8000/
# or run the Vite dev server
cd /Users/aravindak/warehouse-fleet-platform/frontend
npm install
npm run build      # then restart/open http://127.0.0.1:8000/
# or: npm run dev  → http://localhost:5173

# --- Tests
cd /Users/aravindak/warehouse-fleet-platform/backend && .venv/bin/python -m pytest      # 123 tests
cd /Users/aravindak/warehouse-fleet-platform/frontend && npm test                     # 26 tests
cd /Users/aravindak/warehouse-fleet-platform/frontend && npm run build                # typecheck + bundle
cd /Users/aravindak/warehouse-fleet-platform/backend && .venv/bin/python scripts/benchmark_scale.py
```

Default URL: **http://127.0.0.1:8000/** (seed 42, 8 robots, simulation running, sample tasks auto-generated every 18 simulated seconds). Demo script: `README.md` → "Suggested Demonstration Walkthrough".

# Algorithm Explanation
## Intelligent Multi-Robot Fleet Management Platform

This document explains the algorithms that drive the platform, using the actual formulas, parameters and control flow implemented in `backend/app/simulation/*`, `backend/app/services/demo_service.py` and `frontend/src/three/*`. It is intended for evaluators who want to understand *why* the system behaves the way it does, independent of the UI.

---

## 1. Warehouse Model and Coordinates

- **Grid:** 24 columns × 14 rows (0-indexed `(x, y)` with `x` right, `y` down).
- **Cell kinds:** floor, shelf, static obstacle, station/zone. The layout is a 24-character × 14-row ASCII map parsed by `WarehouseMap`.
- **Static obstacles:** 96 shelf cells (rows 2–3, 5–6, 8–9; four 4-cell-wide blocks per row separated by vertical lanes at columns 0, 5–6, 11–12, 17–18, 23) and 2 static obstacles at `(6,13)` and `(12,13)`.
- **Locations (14):**

| kind | id | cell | | kind | id | cell |
|---|---|---|---|---|---|---|
| charging | `charging-1` | (2, 0) | | loading | `loading-1` | (0, 11) |
| charging | `charging-2` | (22, 0) | | unloading | `unloading-1` | (7, 11) |
| charging | `charging-3` | (23, 13) | | inspection | `inspection-1` | (14, 11) |
| pickup | `pickup-1` | (8, 0) | | inspection | `inspection-2` | (15, 12) |
| pickup | `pickup-2` | (23, 11) | | cleaning | `cleaning-1` | (19, 11) |
| destination | `destination-1` | (16, 0) | | cleaning | `cleaning-2` | (22, 12) |
| obstacle | `obstacle-1` | (6, 13) | | obstacle | `obstacle-2` | (12, 13) |

- **Free cells:** all other cells. Stations/zones are walkable and can be occupied while a robot dwells/works there, but are not used for parking.
- **3D mapping:** `toWorld(x, y) = (x − (W−1)/2, y − (H−1)/2)` on the floor plane (floor world X = grid x offset, world Z = grid y offset); heights are in world units. The pure function is unit-tested.
- **Spawn bays:** 24 deterministic free cells (`SPAWN_CELLS`) around the bottom and top rows; fallback spawn scans free cells while avoiding stations and their direct buffers.

---

## 2. Task and Robot Models

### Robot types

| Type | Capability | Speed (cells/s) | Battery/cell | Battery/s | Colour |
|---|---|---|---|---|---|
| cleaning | `clean` | 1.5 | 0.22 % | 0.18 % | `#22d3ee` |
| picking | `pick` | 1.3 | 0.18 % | 0.15 % | `#60a5fa` |
| transport | `transport` | 1.1 | 0.25 % | 0.16 % | `#fb923c` |
| inspection | `inspect` | 1.7 | 0.14 % | 0.12 % | `#a78bfa` |

Default fleet: 2 of each type (`Spark-1/2`, `Picker-1/2`, `Hauler-1/2`, `Scout-1/2`). States: `IDLE`, `MOVING`, `EXECUTING`, `CHARGING`, `WAITING`, `OFFLINE`, `FAILED`.

### Task types and lifecycle
- **CLEANING / INSPECTION:** single-zone tasks (`pickup = destination` = cleaning/inspection zone); robot drives there, then executes `main_work` for `estimated_duration` seconds.
- **PICKING / TRANSPORT:** pickup and destination differ; robot drives to pickup, dwells `pickup_dwell = 1.5 s` (status `EXECUTING`, task marked `IN_PROGRESS`), then drives to destination and executes `main_work`.
- Default durations: cleaning 10 s, picking 6 s, transport 8 s, inspection 9 s (custom durations 0.5–600 s allowed; demo scenarios use shorter values for brisk evaluation). Priority 1–5 (5 highest).
- Status flow: `PENDING → ASSIGNED → IN_PROGRESS → COMPLETED`, with `FAILED`, `CANCELLED`; `reassign_count` and assignment history rows track releases.
- Progress: `work_done` accumulates only during `main_work`; `progress = work_done / estimated_duration` capped at 99% until completion.

---

## 3. A* Pathfinding

Implementation: `backend/app/simulation/pathfinding.py`.

### Problem
Find a minimum-cost path from `start` to `goal` on the 4-neighbour grid, avoiding blocked cells, optionally with soft penalties.

### Algorithm
```
astar(start, goal, blocked, penalties):
    reject out-of-bounds / non-walkable start or goal / blocked goal
    if start == goal: return [start] cost 0
    g[start] = 0
    heap = [(manhattan(start, goal), 0, start.x, start.y, start)]
    while heap not empty:
        pop (f, g, _, _, current)          # deterministic ordering
        skip if current already closed
        close current; explored += 1
        if current == goal: reconstruct path from came_from; return
        for each neighbour nxt in (E, W, S, N):
            skip if closed, non-walkable, or in blocked
            tentative = g[current] + 1 + penalty[nxt]     # penalty defaults to 0
            if tentative < g[nxt]:
                update g, came_from
                push (tentative + manhattan(nxt, goal), tentative, nxt.x, nxt.y, nxt)
    return not found
```

### Details
- **Heuristic:** Manhattan distance; admissible because every true step costs at least 1 (penalties are non-negative), and consistent because `h(n) − h(n') ≤ 1 ≤ cost(n, n')`.
- **Determinism:** heap tuples include `g`, `x`, `y`, so equal-`f` states pop in a stable order.
- **Blocked set:** `static_blocked` (shelves + static obstacles) ∪ dynamic obstacles ∪ cells/target cells of `FAILED`/`OFFLINE` robots. The moving robot's own start cell is never blocked for itself.
- **Soft penalties (`_route_penalties`):** for other robots that are not `MOVING` (e.g. IDLE, EXECUTING, WAITING, CHARGING), their cell receives penalty `12.0` (max over robots). Routes therefore prefer going around parked/manipulating robots but can pass if no reasonable alternative exists. Failed/offline robots are hard blocks and get no penalty.
- **Complexity:** O(E log V) time with E≈4V, O(V) memory; typical warehouse V≈336 cells.
- **Outputs:** `PathResult(found, path, cost, steps, explored)`, used by `POST /api/routes/preview` (with optional extra blocked cells and `ignore_dynamic_obstacles`) and internally by the engine.
- **Replanning (`_replan`):** recomputes the route with the current blocked set/penalties; if the new path equals the current one, no event is emitted (prevents churn). Different path → `_apply_route` increments `routes_recalculated` and emits `ROUTE_RECALCULATED` with reason (`PATH_BLOCKED`, `COLLISION_REROUTE`, `YIELD`, `RESUME_AFTER_PULLOVER`, `REPLAN`, etc.).

**Worked example (demo scenario 6):** a dynamic obstacle is placed at `(7, 0)` on `Picker-1`'s planned path (path index 3). When the robot is about to enter the blocked cell, `_replan(reason="PATH_BLOCKED")` runs A*; a 4-step alternate route is applied and `ROUTE_RECALCULATED` is emitted. The obstacle is later removed.

---

## 4. Intelligent Task Allocation

Implementation: `backend/app/simulation/allocation.py`, orchestrated by `SimulationEngine._try_assign`, `_bind`, `_assign_pending` and `allocation_preview`.

### 4.1 Hard constraints (with rejection reasons)
`quick_rejection_reason(robot, task, settings)` checks, in order:

| Check | Rejection reason |
|---|---|
| `robot.status == IDLE` | `unavailable (status MOVING/EXECUTING/CHARGING/WAITING/...)` |
| not `charging_intent` | `charging scheduled` |
| `task_id is None` | `already assigned` (defensive) |
| required capabilities ⊆ robot capabilities | `missing capability: <cap>` |
| `battery ≥ min_battery_to_accept` (25%) | `battery 18.0% below 25% threshold` |

Then `select_robot` computes the trip distance `start → pickup → destination` with A* on the blocked set. If unreachable → `no route to pickup/destination`. Energy check:

```
need = (trip_distance + 4) × battery_per_cell + task.remaining_work × battery_per_second
reject if robot.battery − need < reserve_margin (10%)
reason: "insufficient battery for task (need XX.X%, reserve 10%)"
```

### 4.2 Weighted scoring
Eligible candidates only:

```
eta_i           = trip_distance_i / max(speed_i, 0.1) + remaining_work
eta_norm_i      = eta_i / max_j(eta_j)
capable_bonus_i = 1 (all candidates already satisfy capabilities, so 1)
raw_i           = w_eta·eta_norm_i
                + w_battery·(1 − battery_i / 100)
                + w_workload·min(1, workload_i)
                − w_capability·capable_bonus_i
score_i         = raw_i / (w_eta + w_battery + w_workload + w_capability)
```

Defaults: `w_eta=0.45`, `w_battery=0.25`, `w_workload=0.20`, `w_capability=0.10` (editable in Settings). **Lower score wins**; ties are broken deterministically by robot id. The result includes `best_robot_id`, `best_score`, all `scores` and `rejected` reasons — returned verbatim by `GET /api/tasks/{id}/allocation` and captured by the guided demo before each assignment.

### 4.3 Station-slot control and dispatch
- `_station_loads()` counts active (`ASSIGNED`/`IN_PROGRESS`) tasks per station id, counting `{pickup_id, destination_id}` (a single-zone task counts once).
- `_busy_stations(task)` returns stations whose load ≥ `station_capacity` (default 1; demo scenarios use 2–3). If any → allocation is refused with `station slot busy: … at capacity` in preview; the task stays `PENDING`.
- `_try_assign(task)` calls `select_robot`; if `_bind` fails (e.g. route to pickup vanished), the robot is excluded and the next candidate is tried.
- `_bind` performs A* to pickup, sets `ASSIGNED`, stores `robot.task_id`, `phase="to_pickup"`, status `MOVING`, `workload=1.0`, appends `TASK_ASSIGNED` with reason `AUTO`/`MANUAL` and score. Immediate pickup arrival (empty path or same zone) is handled via `_on_path_complete`.
- **Pending scan:** `_assign_pending` runs every tick, but recomputes only if the dirty flag is set (availability changed) or at least 0.5 simulated seconds passed; tasks are sorted by priority desc, creation time, id. Created tasks with `auto_assign=true` also try immediately. `generate_sample_tasks` selects random type/priority and valid station pairs from the seeded RNG.

### 4.4 Explainability
`allocation_preview(task_id)` returns `{task_id, station_available, best_robot_id, best_score, scores, rejected}`. In the guided demo scenario 1, the orchestrator calls `allocation_preview` immediately before `engine.assign_task(task_id)` for each task and stores the result as the transparent decision record (candidate list sorted ascending by score, rejected robots with reasons).

---

## 5. Battery-Aware Scheduling and Charging

Implementation: `SimulationEngine._drain_battery`, `_process_timers`, `_schedule_charging`, `_begin_charging_route`, `_start_charging`, `_finish_charging`, `_go_idle_or_charge`, `_find_parking_route`.

### 5.1 Energy model
- **Travel:** every moved distance fraction `moved` (fraction of a cell) drains `moved × battery_per_cell`.
- **Work/dwell:** each second in `pickup_dwell` or `main_work` drains `battery_per_second × dt`. Movement time itself does not drain `battery_per_second` (only per-cell).
- `battery_consumed` accumulates actual drain; `stats["battery_consumed"]` sums fleet consumption.
- **Threshold events:** when battery crosses from above to at/below `low_battery` (25%) → `ROBOT_LOW_BATTERY` (WARNING alert); crossing `critical_battery` (10%) → `ROBOT_CRITICAL_BATTERY` (CRITICAL alert). Reaching 0% → `_deplete_robot` sets `FAILED`, aborts the task with reason `BATTERY_DEPLETED` (reassignment attempted), emits `ROBOT_FAILED`.

### 5.2 Scheduling rules
- A robot with `battery < min_battery_to_accept` (25%) is rejected by `quick_rejection_reason` for any new task; additionally at/below 25% it is rejected by the energy-reserve check for long trips.
- While executing, if battery falls to `critical_battery` (10%) during work, `_process_timers` aborts the task (`CRITICAL_BATTERY`, eligible for reassignment), clears its path and immediately dispatches it to charge.
- `_schedule_charging` runs every tick: a robot with no task, IDLE, battery ≤ low_battery, and not already charging sets `charging_intent`; a robot with intent, no task/target and not already charging/leaving, waiting/idle, battery < charge_target begins a charging route. `_go_idle_or_charge` also sends any robot that finishes a task with `battery ≤ low_battery` (or intent) to charge instead of idling.
- **Charger selection (`_begin_charging_route`):** charging stations sorted by `(Manhattan distance, station id)`. The first station whose cell is not owned by another robot, not a dynamic obstacle, and reachable by A* (with blocked cells + all other reservations + soft penalties) is chosen. The station cell is reserved, `ROBOT_CHARGING_DISPATCHED` is emitted with the station/battery, and the robot drives there (status `MOVING`, phase `charging`). If no charger is reachable it sets status `WAITING` and emits `PATH_BLOCKED` (“No reachable free charging station”) throttled every 3 s.
- **Charging:** on arrival, `_start_charging` sets status `CHARGING`, increments `charging_sessions`, emits `ROBOT_CHARGING_STARTED`. Battery increases by `charge_rate × dt` (4%/s) up to 100%; at `charge_target` (95%) `_finish_charging` emits `ROBOT_CHARGING_COMPLETED` and sends the robot to a parking cell away from stations (phase `leaving_charger`), after which it becomes `IDLE`/available (battery ≈94–95% after the short drive).
- **Parking policy (`_find_parking_route`):** BFS over plain-floor free cells (never stations), preferring cells at least 3 cells away from every station, then 2, then nearest; A* confirms reachability. `_go_idle_or_charge` also moves an idle robot off a station cell, keeping docking areas clear.
- A robot that completes charging but still has `charging_intent` and battery below target will recharge again; otherwise it returns to the allocatable pool.

**Guided demo scenario 4 trace (verified):** start 26.1% → task started ~2.2 s → `ROBOT_LOW_BATTERY` at 25.0% (~4.6 s), an actual `quick_rejection_reason` was recorded as `unavailable (status EXECUTING)` → task completed → `ROBOT_CHARGING_DISPATCHED` (`charging-3`) → `ROBOT_CHARGING_STARTED` at ~24.5% → `ROBOT_CHARGING_COMPLETED` at 95.3% → robot leaves charger, returns `IDLE`/available at ~26.4 s.

---

## 6. Collision Avoidance

Implementation: `backend/app/simulation/coordinator.py`, `SimulationEngine._process_movement`, `_resolve_block`, `_reroute_around`, `_yield_back`, `_continue_yield`, `_attempt_pull_over`, `_make_way`, `_maybe_report_deadlock`.

### 6.1 Reservation invariant
Every robot reserves its current `cell`. To move from `cell` to `nxt`:
1. If `nxt` is not reserved (or reserved by the same robot), `coordinator.try_reserve(robot.id, nxt)` succeeds atomically → `target_cell = nxt`, `progress = 0`, status `MOVING`.
2. While traversing, both origin and target stay reserved (`_advance_transit` releases the origin on arrival). Therefore **no two robots ever own the same cell** and grid collisions are prevented by construction.
3. `assert_no_cell_conflicts` in backend tests checks on every tick that no cell is claimed/owned twice.

### 6.2 Conflict detection and right-of-way
If `nxt` is owned by another robot:
- `blocked_time += dt`; after 0.25 s of being blocked while MOVING the robot switches to `WAITING`.
- A `COLLISION_CONFLICT` event is emitted at most once per 1.5 s per robot: `{robot_id, other_robot_id, cell: nxt, action}` where `action = "WAIT"` if the robot lacks right-of-way and `"YIELD"` if it has priority. The counter `collisions_avoided` increments.
- **Right-of-way:** higher task priority wins; if equal priority, the lexicographically smaller robot id wins (`_has_right_of_way`). This is total and deterministic, so deadlocks from symmetric decisions are avoided.

After `blocked_time ≥ reroute_delay` (1.0 s), `_resolve_block` runs:
1. **Idle blocker:** if the blocker is IDLE without a task, intent or target, ask it to move aside (`_make_way`) to the nearest reachable non-station parking cell avoiding the requester's current cell and remaining path; if boxed in by other idle robots, those are asked to move first (cascading up to depth 3, with visited set).
2. **Lower-priority robot:** it never independently dodges around the other (that could make both robots pick the same detour). If the situation is head-on (`_wants_cell(other, robot.cell)`), it starts **yield-back** (`_yield_back`): stores its remaining path in `yield_resume`, clears `path`, enters `yielding`, and `_continue_yield` backs it along its trail one cell at a time (each step reserved atomically) when the cell behind is free. Once the forward cell (`yield_stack[-1]`) becomes free for it, it restores `[reversed backed cells] + yield_resume` and resumes MOVING. If it has no trail to back up, it restores its path and waits.
3. **Higher-priority robot:** tries `_reroute_around(other)`:
   - Candidate 1: A* route avoiding every cell currently reserved by any other robot plus the blocker (`blocker ∪ all_other`).
   - Candidate 2 (if different): A* route avoiding only the blocker's reserved cells.
   - The first candidate that produces a non-empty path different from the current path is applied (`COLLISION_REROUTE`, increments `routes_recalculated`).
   - If no reroute is possible and the blocker is unavailable/head-on, the robot may back up to `prev_cell` and follow an A* path to its goal around the blocked cells (`YIELD` route event).

### 6.3 Deadlock watchdog and pull-over
- A blocked robot with `blocked_time ≥ deadlock_timeout` (5 s) attempts `_attempt_pull_over`: chooses the nearest reachable free plain-floor cell (`_find_parking_route`) excluding its own cell/reservations and drives there (phase/path replaced, `pull_over=True`, `pullovers` counter, `ROBOT_PULLED_OVER` event). On arrival `_on_path_complete` clears `pull_over` and calls `_replan(reason="RESUME_AFTER_PULLOVER")`; if it cannot reach its original phase goal it falls back to charging/idle handling.
- If no free cell is reachable, `_maybe_report_deadlock` (throttled every 4 s) increments `deadlocks_detected` and emits `DEADLOCK_DETECTED` (WARNING alert category `ROBOT_UNAVAILABLE`).
- The watchdog also applies to a yielding robot in `_continue_yield`. Note `blocked_time` is not reset by futile replans — only when the robot actually starts moving — so repeated replanning cannot postpone the watchdog forever.

### 6.4 Safety properties guaranteed by design
- Invariant: at most one owner per cell at all times.
- Deterministic conflict resolution, so head-on conflicts cannot oscillate forever.
- Hard blocks (shelves, static obstacles, dynamic obstacles, failed/offline robot cells) are never traversed.
- Verified with a real head-on corridor in `test_coordination.py` and guided demo scenario 3 (3 real conflicts, 1 collision reroute, 2 robots observed waiting, 0 cell overlaps, both tasks completed).

**Guided demo scenario 3 configuration:** two picking robots at `(4,0)` and `(19,0)` both assigned `pickup-1 → destination-1` (priorities 5 and 3). Their shortest paths enter the one-cell-wide top corridor from opposite ends. At ~6.3 s the conflict is detected in cell `(11,0)`; the lower-priority robot waits/yields, the higher-priority robot reroutes with A*, and both tasks complete by ~21.5 s with no shared cell.

---

## 7. Dynamic Obstacles

- `add_obstacle(x, y)` validates: in bounds, walkable (not shelf/static obstacle), not a station/zone cell, not already a dynamic obstacle, and not reserved by any robot. On success it adds the cell to `dynamic_obstacles`, invalidates the blocked-cell cache and emits `OBSTACLE_ADDED`; persistence stores a `DynamicObstacle` row.
- `remove_obstacle(x, y)` removes it, invalidates the cache and emits `OBSTACLE_REMOVED`.
- Robots whose next cell becomes blocked call `_replan(reason="PATH_BLOCKED")`; if a route exists, they follow it (`ROUTE_RECALCULATED`); if none exists, `_handle_unreachable` aborts to the pending queue/FAILED (`PATH_BLOCKED` event) with reassignment attempt, or moves to parking/charging as appropriate. Dynamic obstacles also affect `POST /api/routes/preview` unless `ignore_dynamic_obstacles` is set.
- `reset()` clears all dynamic obstacles and the DB table.

---

## 8. Dynamic Task Reassignment and Fault Tolerance

Implementation: `trigger_failure`, `trigger_comm_failure`, `_deplete_robot`, `_abort_task_for_robot`, `_try_assign`, `recover_robot`, `_handle_comm_recovery`, `_handle_unreachable`.

### Triggers
| Trigger | Robot state | Task handling | Robot availability |
|---|---|---|---|
| `POST /api/robots/{id}/failure` (`trigger_failure`) | `FAILED` | `_abort_task_for_robot(reason="ROBOT_FAILURE")`; robot's cell hard-blocks routes | stays `FAILED` until `/recover` |
| Comm failure (`trigger_comm_failure`, duration) | `OFFLINE` | `reason="COMMUNICATION_LOSS"`; auto-recover at `sim_time + duration` when no target_cell, or manual recover if duration null/0 | becomes IDLE (or goes to charge if low battery) |
| Battery depletion at 0% | `FAILED` | task aborted with `BATTERY_DEPLETED` | until `/recover` |
| Critical battery during work (≤10%) | set IDLE then routed to charger | task aborted with `CRITICAL_BATTERY` (reassignment attempted) | `charging_intent` set, charging route started immediately |
| Route unreachable (blocked/permanent) | unchanged | `_handle_unreachable` tries replan/park/pull-over; aborts task with `PATH_BLOCKED` (and fails task if unassigned and `fail_if_unassigned`) | idle/charge |

### Reassignment sequence (`_abort_task_for_robot`)
1. `task.assigned_robot_id = None`, `task.reassign_count += 1`, `task.status = PENDING`, `failure_reason = None`; `stats["reassignments"] += 1`.
2. Robot loses `task_id`, `phase`, timers, workload, yield/pull-over flags (preserving position/status set by the trigger).
3. Emits `TASK_REASSIGNED` with `from_robot_id`, `reason`, `count` (and `to_robot_id=None`); the service layer closes the active `TaskAssignment` row with outcome `REASSIGNED` and raises a `TASK_REASSIGNMENT` alert.
4. Immediately calls `_try_assign(task)` — the full weighted allocator runs against currently available robots. **Preserved state:** `task.work_done`, `progress`, `created_sim_time`, `first_assigned_sim_time`, `reassign_count` remain; the replacement begins at `to_pickup` (because the physical cargo remains at the original pickup) while previously completed work reduces `remaining_work` in `main_work` (`phase_timer = max(0.5, task.remaining_work)`).
5. If a replacement is found, `TASK_ASSIGNED` is emitted (with the new robot and score); otherwise the task stays `PENDING` (auto-assignable by `_assign_pending` when a robot frees up). If `fail_if_unassigned=True` and no replacement exists, the task becomes `FAILED` with `TASK_FAILED`.
6. `ROBOT_FAILED` / `ROBOT_COMM_FAILURE` events raise CRITICAL/WARNING alerts respectively; the failed robot remains an obstacle in `_blocked_cells` until recovered.

### Recovery
`recover_robot` clears communication/charging-intent flags, releases the failed block, sets IDLE or MOVING (if it had a target), emits `ROBOT_RECOVERED`/`ROBOT_COMM_RESTORED`, and triggers idle-or-charge logic. Communication failures with a duration auto-recover in `_handle_comm_recovery` at the scheduled simulated time.

**Guided demo scenario 5 trace (verified):** `Hauler-1` (D-01) executes transport task `loading-1 → unloading-1`; at 4.6 s, while in transit in the bottom corridor, the orchestrator calls real `trigger_failure`. The engine emits `TASK_REASSIGNED (ROBOT_FAILURE)` and `TASK_ASSIGNED` to spare `Hauler-2` (D-02), then `ROBOT_FAILED` with a CRITICAL `ROBOT_FAILURE` alert. `Hauler-2` starts the preserved task (~9.7 s) and completes it (~25.1 s) with `reassign_count = 1`.

---

## 9. 3D Digital Twin Mapping

Implementation: `frontend/src/three/*`.

- **World layout is pure and data-driven.** `buildRackLayout(warehouse)` iterates only `warehouse.cells[y][x] === 'shelf'`: for each shelf cell it emits 4 uprights, 12 beams (4 per level × 3 levels), 3 decks, deterministic pallets and mixed packages via seeded `mulberry32` hash of cell coordinates. Unit tests verify every element maps back to a shelf cell and never to an aisle. `buildBuildingLayout` derives walls, pillars, trusses/purlins, ceiling fixtures from warehouse dimensions; `buildZoneLayout` derives floor tiles/decals/hanging signs for every location, plus safety lines, bollards, dock doors, exits, arrows on free cross-aisle cells and static obstacle crates from `obstacleCells`.
- **Robot position:** `toWorld(robot.x, robot.y, width, height)` maps continuous engine coordinates to the floor plane; heading is derived from `target_cell − cell` when moving.
- **State → animation (`deriveRobotVisuals` pure function):**
  - `moving = status === 'MOVING'` → wheel rotation and body lean; otherwise stationary.
  - `loading` when `phase === 'pickup_dwell'`; `unloading` when `phase === 'main_work'`; `carrying` when a transport/picking robot has a task and phase is `to_destination` or `main_work` (inspection robots never carry).
  - `charging` only when `status === 'CHARGING'` → amber beacon, tall soft additive light beam, rising/pulsing rings, animated battery tag. `warning` and blinking for `WAITING` or `FAILED`/`OFFLINE`; failed robots use a red beacon and dimmed body; idle uses a slate beacon; moving uses sky-blue.
  - Cleaning: brushes spin while `brushActive = type==='cleaning' && (MOVING || EXECUTING)` and a translucent spray appears during `main_work`; inspection: LiDAR rotor spins, mast sways and a scan cone is rendered while `scanActive = type==='inspection' && (MOVING || EXECUTING)`; wheels spin and body leans only while MOVING; cargo (picking/transport) is visible during `to_destination` or `main_work`; pickup dwell shows the loading state and `main_work` the unloading state.
- **Performance:** shared cached geometries/materials (`GEO`, `MAT`, `std`, `basic`), `InstancedMesh` for repeated structural/cargo elements, memoised robots, canvas-sprite tags instead of DOM overlays, hidden overhead geometry in top-down mode, capped pixel ratio 1.75, single shadow-casting directional light with 1024 shadow map plus cheap fill/point lights and a procedural `Environment`. Measured ~60 fps at 50 robots.
- **Cameras:** Orbit (`Perspective`) at default `(12.5, 10.5, 14.5)` looking at origin; Top-down at `(0, 26, 0.02)`; First-person start at south edge `(0, height/2 − 1.1)` facing north, eye height 1.55, walk speed 1.55 / sprint 2.9 world-units/s, yaw/pitch look with sensitivity 0.0035 and pitch clamp ±1.15 rad; `stepFirstPerson` normalises diagonals, clamps to floor bounds minus 0.3 margin and tests the target cell against shelves, static/dynamic obstacles with axis sliding. Overhead structures are hidden in top-down.

---

## 10. Guided Demonstration Orchestration

Implementation: `backend/app/services/demo_service.py`, `frontend/src/pages/Demo.tsx`, `components/DemoEvidence.tsx`, `demo.ts`.

1. **Catalogue:** `SCENARIOS` defines id, number, title, short/objective/description/expected result, algorithms, deterministic seed (101, 202, 303, 404, 505, 606), default speed 2.0, settings overrides (station capacity 3 for scenario 1, 2 for others; battery defaults) and 4–7 stages. Each stage has `what`, `why`, `algorithm`, `expected`.
2. **Isolation:** `DemoService.start_scenario` backs up normal settings/speed/seed/paused, records/cleans previous runtime, deletes any old `D-xx` robot rows, applies scenario settings and calls `service.reset(seed)` internally, clears the in-memory roster and installs explicit `D-xx` demo robots (normal roster rows in DB are untouched). Bootstrap position samples from the reset are deleted so replay shows only demo robots.
3. **Event-driven sequencing:** handlers implement `setup()` (real `create_task`, initial previews/assignments) and `poll()`. `DemoService.poll()` runs only while the demo is running and the simulation is not paused. Handlers call real engine methods for orchestration (scenario 6: `add_obstacle`/`remove_obstacle`, `trigger_failure`; scenario 5: `trigger_failure`; scenario 1: `allocation_preview` then `assign_task`) and compute a boolean list of stage conditions from engine state + recorded events/evidence. `advance_stages` advances sequentially while conditions are true and records `reached_sim_time`; when `auto_stage == total` the demo completes: engine paused, report built from `engine.build_stats()` + robots/tasks, history entry added.
4. **Timeline:** `DemoService` listens to every engine event through `SimulationService.event_listeners`, keeps the subset in `TIMELINE_TYPES` plus orchestrator `DEMO_NOTE` entries with sim time, level, message and alert summary; timeline is returned newest-first (up to 120).
5. **Evidence captured per scenario:**
   - *Allocation:* decisions list with candidates/scores, rejected reasons, chosen robot, sim time.
   - *Coordination:* 8 assignments, peak active robots/types, peak instant utilisation.
   - *Collision:* tasks, real conflict list (robot, other robot, cell, action), collision reroutes, waiting robots, cell-overlap counter, zero-overlap invariant.
   - *Battery:* robot config, milestones (`low_battery`, `dispatched`, `charging_started`, `charging_completed`, `available`), real `quick_rejection_reason` at low battery, station, available time.
   - *Failure:* injected failure snapshot (task state before failure), ROBOT_FAILED alert, reassignment from→to with score/reassign_count, replacement start time.
   - *Complete operation:* obstacle record + A* recalculation details, failure/reassignment, charging cycle record, collision counts, peak concurrency, assignment table.
6. **Report:** `build_report()` returns actual totals (tasks, completed, failed, cancelled, pending), average completion time, robots total/used, idle time total/avg, battery consumed, distance, collision-avoidance events, reassignments, route recalculations, charging sessions, isolation/utilisation/completion rate, average battery, plus per-robot and per-task rows. Frontend CSV export serialises this with formula-injection protection.
7. **Controls:** start/pause/resume/restart/reset/next/previous/advance/cancel; `advance` only changes the displayed guide (`manual_stage`) and never sets `auto_stage` or completion. Speed buttons call `/api/simulation/speed` so the real engine clock changes.
8. **Sync:** `DemoService.publish()` flushes DB, sends pending events/state (`notify_now`) and broadcasts `{"type":"demo","data":state}`. `/ws` sends the active demo snapshot to newly connected clients; frontend store receives `demo` messages and also polls REST every 2.5 s as fallback.
9. **Cleanup:** `cancel()` records cancelled history if unfinished, deletes `D-xx` rows, restores backup settings/speed, internal-resets to the normal fleet/seed (fresh paused session), and publishes idle demo state. Leaving the demo page via navigation triggers the same cancel. An external `/api/simulation/reset` is intercepted (`before_service_reset`) to perform cleanup before the normal roster is read.

---

## 11. Determinism, Statistics and Complexity Notes

- **Determinism:** all randomness comes from `random.Random(seed)` (seeded task generation, random battery defaults, sample task selection); A* tie-breaks, allocation ties, right-of-way and movement order are deterministic. Fixed seeds + identical actions yield identical trajectories (tested in `test_engine_core.py` and `test_scenarios.py`).
- **Statistics (`build_stats`):** counts by robot/task status, average battery, time-weighted fleet utilisation `busy / (busy+idle+charging)`, instant utilisation `active/total`, completion rate, average creation→completion time, average first-assignment→completion service time, idle/busy averages, reassignments, collisions avoided, route recalculations, paths blocked, pull-overs, deadlocks, charging sessions, total distance, battery consumed, generated tasks.
- **Scale benchmark:** 10/20/50 robots (20 tasks) complete all tasks with zero deadlocks; 50 robots average 0.032 ms/tick and a 43.6 KB snapshot (50 robots, capacity 2: 0.033 ms/tick, 41.5 KB). Details in `docs/benchmark-results.json` and `TESTING_AND_RESULTS.md`.
- **Time complexity:** per tick, movement O(R log V) in the worst case for replans, allocation scans O(P·R·A*) but throttled by dirty flag/0.5 s; blocked-cell cache computed once per tick and invalidated on obstacle/status changes.

---

## 12. References for Algorithms

1. Hart, Nilsson & Raphael (1968), *A Formal Basis for the Heuristic Determination of Minimum Cost Paths* — A* search.
2. Russell & Norvig (2020), *Artificial Intelligence: A Modern Approach* — search, constraint satisfaction, multi-agent systems.
3. Silver (2005), *Cooperative Pathfinding* — reservation-based multi-agent routing background.
4. LaValle (2006), *Planning Algorithms* — path planning foundations.

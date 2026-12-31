# 10-Minute Final Demonstration Script
## Intelligent Multi-Robot Fleet Management Platform

**Goal:** In ten minutes, show the complete platform — dashboard, 3D digital twin, robot fleet, intelligent task allocation, collision avoidance, battery management, robot failure, task reassignment, analytics and session replay — using **real simulation behaviour only**.

**Total time:** 10:00 (600 s). Timings are guidelines; scenario wall-clock times vary slightly, but outcomes are deterministic. If a segment runs long, skip items marked *(optional)* or use the 4× clock speed.

---

## 0. Preparation (2 minutes before the session)

1. Start the backend on a free port and confirm the home page returns HTTP 200:

   ```bash
   cd /Users/aravindak/warehouse-fleet-platform/frontend && npm run build      # only needed after source changes
   cd ../backend
   .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000                 # use --port 8010 if 8000 is busy
   curl -s http://127.0.0.1:8000/api/health
   ```

2. Open **http://127.0.0.1:8000/** (or the chosen port) in a Chromium/Chrome/Firefox window; browser zoom 100%, width ≥ 1400 px if possible (narrower layouts stack vertically and require scrolling).
3. If you want a fresh start, stop the server, delete `backend/data/fleet.db`, run `cd backend && .venv/bin/alembic upgrade head`, and restart. The normal simulation starts running with seed 42 and 8 robots.
4. Note before you begin:
   - Starting a guided scenario uses a deterministic seed and **resets the speed to 2×** — after switching to a new scenario card, click **4×** again if you want faster playback.
   - Speeds shown are the **real simulation clock** (engine ticks are multiplied), not just animation speed.
   - **Exit Demo** (or navigating away) restores the normal 8-robot fleet/settings and archives the demo session for replay.
5. Keep this script on a second screen/phone. Do not refresh the browser during the guided demo.

---

## 1. Dashboard — 0:00–0:45 (45 s)

**Exact actions**
1. You are on **Overview** (`Fleet Overview`).
2. Point to the top bar: live sim clock (`SIM mm:ss · RUNNING`), speed controls, alert bell.
3. Point to the big cyan gradient button **Launch Live Demo** (do **not** click yet).
4. Point to the KPI cards: **Total Robots 8**, Active/Idle, Charging, Offline/Failed, Avg Battery, Active/Pending/Completed Tasks, Fleet Utilization, Completion Rate, Avg Completion Time.
5. Invite the evaluator to watch the **Live Fleet Status** table, **Task Pipeline**, **Recent Alerts / Live Activity** and **Fleet Trends** updating (auto-tasks are generated every 18 s).

**Expected observations to say aloud**
- “All eight robots are live telemetry from the backend engine over WebSocket; nothing on this page is hard-coded.”
- As auto tasks appear, active/pending/completed counts and activity entries change within a couple of seconds.
- `Launch Live Demo` is the entry point for the guided evaluation; `Open 3D Simulation` opens the digital twin directly.

---

## 2. 3D Warehouse — 0:45–1:55 (70 s)

**Exact actions**
1. Click **3D Simulation** in the sidebar/top navigation (or **Open 3D Simulation** on Overview).
2. Wait for the warehouse scene. Drag to orbit; scroll to zoom; right-drag to pan.
3. Click **Top-down** — show the complete 24×14 warehouse from above (racks in four blocks with three shelf levels, station tiles, zone signs, safety markings, arrows, dynamic obstacle barriers if any).
4. Click **Perspective** again. Click a moving robot (e.g. a cleaning/picking robot) → **Robot Inspector** on the right shows battery, activity/phase, position, speed, workload, tasks, distance and current task; the robot gets a highlight ring, enlarged tag and its planned route is highlighted with a goal marker.
5. Click a station tile or hanging sign (e.g. **CHARGING STATION** tile top-left) → **Zone Inspector** opens with kind, cell coordinates, active tasks, completed tasks and nearby robots.
6. Click **First-person**; hold `W` for ~2 seconds to walk down an aisle, drag to look around; click **Reset camera**.
7. Click **Perspective** to finish.

**Expected observations**
- Industrial digital twin: concrete floor with navigation grid, steel walls/pillars, roof trusses/purlins, glowing ceiling fixtures, instanced racks with orange uprights/blue beams/pallets/packages and zone signage; overhead trusses are hidden in Top-down for a clear map view.
- Racks appear only on shelf cells and crates/barriers only on obstacle cells — visual obstacles match A* collision cells.
- Four distinct robot models (cleaning with brushes, picking with arm/tote, long transport hauler, inspection with mast/LiDAR); status rings/beacons and route lines are visible.
- First-person walking is collision-aware and starts at the south side of the warehouse.

---

## 3. Robot Fleet — 1:55–2:35 (40 s)

**Exact actions**
1. Click **Robot Fleet** in the navigation.
2. Point to the type/status filters and the 8 robot cards (Spark-1/2, Picker-1/2, Hauler-1/2, Scout-1/2) showing status, battery and current activity.
3. Click a robot card (e.g. **Spark-1**) to open its inspection modal: KPI tiles, battery history chart, assignment history and activity log. Close the modal.
4. *(Optional, only if you want to show controls)* point to **Add Robot**, and the Fail / Comm loss / Recover actions on each card — do not trigger them now (guided demo covers failure).

**Expected observations**
- Robot cards and inspector data match live engine state; battery history samples appear every ~2 simulated seconds.
- Available actions include adding/removing robots, injecting failure or communication loss and recovering.

---

## 4. Task Allocation — 2:35–4:00 (85 s)

**Exact actions**
1. Click **Overview**, then click **Launch Live Demo**.
2. On the Guided Live Demo page, ensure scenario **1 · Intelligent Task Allocation** is selected and click **Start Demo**.
3. Immediately click **4×** in the *Sim clock speed* group.
4. Watch the header progress bar / current stage. While it runs, point to the **Guided Explanation** panel: *What is happening?*, *Why is it happening?*, *Algorithm responsible*, *Expected result*.
5. Wait until the status pill shows **Completed** and **Export CSV** appears (about 17–20 s wall time at 4×; 68–70 simulated seconds). If it is already done, continue.
6. Scroll down to the **Allocation Decisions** evidence panel (right column on wide screens; below on narrow screens): point to the chips (12 decisions, 16 candidates scored, 31 capability rejections, 80 total rejections — counts deterministic from the scenario).
7. Click the **details** button on the first decision (e.g. a P5 transport task) to expand it: show **Scored candidates** with weights (chosen robot highlighted) and **Rejected candidates & reasons** such as `missing capability: transport`.
8. Point to the **Final Performance Report**: 12/12 completed, 0 failed, 8/8 robots utilised, average completion time, collision avoidance count, distance, battery consumption and per-robot/per-task tables.

**Expected observations to say aloud**
- “The allocator first rejects robots that cannot do the task or lack energy/battery/availability, then ranks eligible robots by score (ETA 45%, battery 25%, workload 20%, capability 10%, lower is better).”
- “Those scores and rejection reasons are copied directly from the engine's real `allocation_preview` immediately before each `assign_task` call.”
- Critical (P5) tasks appear first; queued tasks are assigned as robots and station slots free up; all 12 complete.

---

## 5. Collision Avoidance — 4:00–5:05 (65 s)

**Exact actions**
1. Click scenario card **3 · Collision Avoidance** (this replaces scenario 1 and starts it running).
2. Click **4×** again (new scenarios start at 2×).
3. Watch the progress: *Set up a shared-corridor conflict → Detect the path conflict → Reservation-based coordination resolves the conflict → Safe passage — both tasks complete* (~6 s wall time; ~22 s simulated).
4. When **Completed** appears, scroll to the **Conflict Evidence** panel.
5. Point out: **Conflicts detected 3**, **Collision reroutes 1**, **Robots that waited 2**, **Cell overlaps 0**. Read one conflict line: e.g. *Picker-A yields to Picker-B at cell (11, 0)* (or the analogous WAIT/YIELD pair).
6. Point to the **Event Timeline** entries `Path conflict detected` and `Route recalculated`.

**Expected observations to say aloud**
- “Two picking robots start at opposite ends of the top corridor and are both assigned pickup-1 → destination-1. Their shortest A* paths collide head-on.”
- “Only the robot with right-of-way may reroute; the other waits or yields back. The coordinator reserves both source and destination cells during traversal, so the robots never share a cell.”
- “The panel only reports conflicts that actually occurred in this deterministic run; if none occurred, nothing would be shown.”

---

## 6. Battery Management — 5:05–5:50 (45 s)

**Exact actions**
1. Click scenario card **4 · Battery Management & Charging**, then click **4×**.
2. *(Optional)* Click **Top-down** on the 3D view to see the charging bay at the bottom-right; the 3D view may need scrolling into view.
3. Watch the stage line progress and the **Battery & Charging Evidence** panel: **Live battery** bar falls below the **threshold 25%**, then rises to **target 95%**.
4. When **Completed** appears (~7 s wall time at 4×; ~27 s simulated), read the milestones: `low_battery`, `dispatched`, `charging_started`, `charging_completed`, `available` with times and battery values.
5. Point to the **Energy-aware scheduling check** callout showing the real allocator rejection recorded when low battery was crossed (e.g. `unavailable (status EXECUTING)`, battery 25.0%, threshold 25%).
6. Point to the report: 1/1 completed, 1 charging session, 1/1 robot utilised.

**Expected observations to say aloud**
- “Spark-1 starts at a controlled 26.1%, drains below 25% while working, finishes the task, is routed to the nearest free charging station (charging-3), charges at 4%/s from the real depleted level, leaves the charger and becomes IDLE/available again.”
- During charging, the 3D robot shows the amber charging beam/rings/battery tag (status `CHARGING`).

---

## 7. Robot Failure — 5:50–6:25 (35 s)

**Exact actions**
1. Click scenario card **5 · Robot Failure & Task Reassignment**.
2. Leave speed at the default **2×** for this scenario so the failure is easy to narrate (or use 4× if short on time).
3. Watch stage 2–3: the setup assigns a transport task to **Hauler-1**; the robot begins executing and enters the bottom corridor; the demo injects a controlled failure.
4. As soon as the status shows the failure (or **Pause Demo** briefly if needed), point to the **Failure & Reassignment Evidence** panel:
   - *Controlled failure injected → Hauler-1* with cell and task id,
   - *Failure detected — alert CRITICAL (ROBOT_FAILURE)*.
5. Point to the **Event Timeline** entry `Robot failure` and the alert bell badge increasing (CRITICAL alert raised).

**Expected observations to say aloud**
- “The failure is a real `trigger_failure` call on the engine while the task is IN_PROGRESS, not an animation.”
- “The failed robot becomes a blocked cell for routing, an alert is persisted, and the task state is preserved rather than lost.”

---

## 8. Task Reassignment — 6:25–7:00 (35 s)

**Exact actions**
1. If paused, click **Resume Demo**; optionally click **4×** now to finish quickly.
2. Read the next evidence entries:
   - *Task reassigned → Hauler-2*: `D-01 → D-02`, `reassign_count 1`, replacement score,
   - *Replacement robot starts executing the task*.
3. Wait for **Completed** and point to the report: 1/1 completed, 0 failed, **1 reassignment**, 2/3 robots utilised (the spare transport robot finished the task; the failed robot remains FAILED).
4. Point to the timeline entries `Task reassigned`, `Task assigned`, `Task completed`.

**Expected observations to say aloud**
- “The weighted allocator immediately found the only eligible spare transport robot; the replacement planned a fresh A* route around the failed robot, collected the load and completed the preserved task on `reassign_count = 1`.”
- “If no replacement were available, the task would stay PENDING for later or be explicitly failed — never silently dropped.”

---

## 9. Analytics — 7:00–7:50 (50 s)

**Exact actions**
1. Click **Exit Demo** (top-right of the demo header). The app returns to **Overview** and restores the normal 8-robot fleet in a fresh paused session.
2. Generate some fresh normal-run telemetry to populate the charts: click **Generate 3 sample tasks**; set speed to **8×** in the top bar; wait ~8–10 seconds (3 tasks complete/advance).
3. Click **Analytics & Reports** in the navigation.
4. Point to: KPI cards, **Task Throughput Over Time**, **Battery & Fleet Utilization**, **Tasks Completed per Robot**, **Robot Utilization Comparison**, **Robot Performance Comparison** table, **Task Breakdown by Type**, and **Persisted Records**.
5. *(Optional)* Click **Download CSV** to show the formula-safe report download (`fleet-report-session-<id>.csv`).
6. Explaining persisted records: orders/alerts/assignments from earlier normal and demo runs remain archived in the database, so persisted counters continue across resets/sessions.

**Expected observations**
- Charts and the task breakdown show the sample tasks just executed; robot performance lists all 8 robots with real distance/energy/time metrics.
- Persisted Records reflects database history across sessions (sessions, assignments, reassignments, alerts); no synthetic data.

---

## 10. Session Replay — 7:50–9:35 (105 s)

**Exact actions**
1. Click **Overview** → **Launch Live Demo**.
2. Click scenario card **6 · Complete Warehouse Operation**, then click **Start Demo** if it is not already running (it starts on click) and click **4×**.
3. Narrate while it runs (~12–15 s wall time at 4×; ~48 s simulated):
   - 9 robots (2 cleaning, 2 picking, 3 transport, 2 inspection), 8 tasks covering all four task types.
   - A dynamic obstacle is placed at **(7, 0)** on Picker-1's planned route → A* replan `PATH_BLOCKED` → obstacle removed.
   - A transport robot fails mid-route → CRITICAL `ROBOT_FAILURE` → reassigned to the spare transport robot.
   - Spark-1 runs low on battery, charges at **charging-3** and returns available; 8 real conflicts are coordinated.
4. When **Completed** appears, point to the **Operation Evidence** panel (obstacle/recalc/removed, failure & reassignment, charging cycle, concurrency/conflict tiles) and the report: **8/8 completed, 9/9 robots utilised, 1 reassignment, 1 charging session, 8 collisions avoided**.
5. Click the **Session Replay** tab in the 3D viewport card toolbar.
6. Point to **Recorded demo sessions** buttons (`#N · Complete Warehouse Operation (completed)` etc. — one per completed demo scenario) and the session selector showing `Session #N · Demo: <scenario> · … · (current)` selected.
7. Wait for the replay to load; click **Play** (speed 4×). Let it run ~1.4 s so the replay clock reaches ~00:05 (you can also drag the timeline to ~00:05).
8. Point to the **Replay · 00:05** chip, the interpolated robots/obstacle barrier in Top-down, and the **Replay Events** card showing recorded events such as `Hauler-1 failed: DEMO_CONTROLLED_FAILURE`.
9. *(Optional)* Select another demo session from **Recorded demo sessions** (e.g. `Collision Avoidance`) to show it is also replayable.
10. Click **Exit Demo** → returns to Overview with the normal fleet restored and the demo sessions archived.

**Expected observations to say aloud**
- “Replay uses persisted position samples (every ~2 simulated seconds), battery history and recorded obstacle/activity events; it reuses the same replay infrastructure as the 3D Simulation page.”
- “The demo session is archived as COMPLETED and can be opened anytime, even after exiting the demo.”

---

## Closing — 9:35–10:00 (25 s)

Say: “The project is fully software-based and runs locally. Verification on the final build: 139 backend tests, 64 frontend tests, clean TypeScript, successful production build, all six guided scenarios and replay verified in Chromium with zero console errors. The code, algorithms, database, 3D digital twin, guided demonstration, documentation and backup are ready for review. Thank you — questions?”

---

## Appendix A — Timing Summary

| Segment | Time | Duration |
|---|---|---|
| 1 Dashboard | 0:00–0:45 | 45 s |
| 2 3D Warehouse | 0:45–1:55 | 70 s |
| 3 Robot Fleet | 1:55–2:35 | 40 s |
| 4 Task Allocation | 2:35–4:00 | 85 s |
| 5 Collision Avoidance | 4:00–5:05 | 65 s |
| 6 Battery Management | 5:05–5:50 | 45 s |
| 7 Robot Failure | 5:50–6:25 | 35 s |
| 8 Task Reassignment | 6:25–7:00 | 35 s |
| 9 Analytics | 7:00–7:50 | 50 s |
| 10 Session Replay (incl. Complete Operation) | 7:50–9:35 | 105 s |
| Closing / Q&A | 9:35–10:00 | 25 s |

## Appendix B — Contingency Notes

| Situation | Action |
|---|---|
| Running late | Use **4×** for every guided scenario (6 scenarios ≈ 60–70 s wall time total); skip First-person walk and CSV download. |
| A scenario card was clicked while another was active | It automatically replaces it; only one executes at a time. Click **4×** again. |
| Scenario already completed from an earlier attempt | Click **Restart Scenario** or choose the card again to rerun deterministically. |
| Browser is narrow / content below fold | Scroll the page or use Ctrl/Cmd+minus to zoom out so side panels are visible beside the 3D view. |
| Port 8000 busy | Start uvicorn with `--port 8010` and open `http://127.0.0.1:8010/`; same-host origins are allowed. |
| Need a clean slate | Exit Demo, stop the server, delete `backend/data/fleet.db`, run `.venv/bin/alembic upgrade head`, restart. |
| No time for Analytics warm-up | Open Analytics right after exiting demo and show **Persisted Records** (accumulated demo sessions/assignments) and robot performance, then move to Session Replay. |

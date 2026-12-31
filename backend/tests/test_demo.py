"""Guided live demonstration mode: real-engine orchestration, API, WS sync and cleanup."""
from __future__ import annotations

import pytest

from app import models as m

SCENARIO_TITLES = [
    "Intelligent Task Allocation",
    "Multi-Robot Coordination",
    "Collision Avoidance",
    "Battery Management & Charging",
    "Robot Failure & Task Reassignment",
    "Complete Warehouse Operation",
]


def start_demo(client, scenario_id: str, autoplay: bool = False) -> dict:
    r = client.post("/api/demo/start", json={"scenario_id": scenario_id, "autoplay": autoplay})
    assert r.status_code == 200, r.text
    return r.json()


def drive(client, max_sim: float = 160.0, dt: float = 0.1) -> dict:
    """Deterministically advance the paused demo engine and poll the orchestrator."""
    svc = client.app.state.service
    demo = svc.demo
    for _ in range(int(max_sim / dt)):
        if demo.rt is None or demo.rt.status in ("completed", "error"):
            break
        svc.engine.tick(dt)
        demo.poll(manual=True)
        # periodically flush persistence samples so replay frames are recorded
        if int(round(svc.engine.sim_time / dt)) % 20 == 0:
            svc.flush_db()
    svc.flush_db()
    return client.get("/api/demo/state").json()


def baseline_of(client) -> dict:
    svc = client.app.state.service
    return {
        "robots": sorted((r.id, r.name, r.type) for r in svc.engine.robots.values()),
        "settings": svc.settings.to_dict(),
        "speed": svc.speed,
    }


def db_robots(client) -> list:
    svc = client.app.state.service
    with svc.Session() as s:
        rows = s.query(m.Robot).order_by(m.Robot.id).all()
        return [(r.id, r.name, r.type_id) for r in rows]


# --------------------------------------------------------------------------- catalogue & guards
def test_demo_catalogue_lists_six_scenarios_with_guided_stages(client):
    scenarios = client.get("/api/demo/scenarios").json()
    assert [s["title"] for s in scenarios] == SCENARIO_TITLES
    assert [s["number"] for s in scenarios] == [1, 2, 3, 4, 5, 6]
    for s in scenarios:
        assert s["objective"] and s["description"] and s["expected_result"]
        assert len(s["algorithms"]) >= 2
        assert len(s["stages"]) >= 4
        for stage in s["stages"]:
            for field in ("id", "title", "what", "why", "algorithm", "expected"):
                assert stage[field], (s["id"], stage)
    state = client.get("/api/demo/state").json()
    assert state["active"] is False and state["status"] == "idle" and state["scenario"] is None


def test_demo_guards_and_unknown_scenario(client):
    assert client.post("/api/demo/start", json={"scenario_id": "does_not_exist"}).status_code == 404
    for path in ("pause", "resume", "restart", "advance", "reset"):
        assert client.post(f"/api/demo/{path}").status_code == 409, path
    cancel = client.post("/api/demo/cancel")
    assert cancel.status_code == 200 and cancel.json()["status"] == "idle"


# --------------------------------------------------------------------------- scenarios 1-6
def test_scenario_1_intelligent_task_allocation(client):
    baseline = baseline_of(client)
    st = start_demo(client, "intelligent_allocation")
    svc = client.app.state.service
    assert st["status"] == "paused" and len(svc.engine.robots) == 8 and len(svc.engine.tasks) == 12
    assert {r.type for r in svc.engine.robots.values()} == {"cleaning", "picking", "transport", "inspection"}
    assert all(r.id.startswith("D-") for r in svc.engine.robots.values())
    # the persisted normal roster is untouched while the demo runs (demo robots are extra rows)
    rows = db_robots(client)
    assert [r for r in rows if not r[0].startswith("D-")] == baseline["robots"]
    assert {r[0] for r in rows if r[0].startswith("D-")} == {f"D-{i:02d}" for i in range(1, 9)}

    final = drive(client)
    assert final["status"] == "completed" and final["error"] is None
    assert all(s["status"] == "done" for s in final["stages"])
    assert final["auto_stage"] == final["total_stages"] == 5
    assert [s["id"] for s in final["stages"]] == [
        "fleet_ready",
        "tasks_created",
        "initial_allocated",
        "executing_queued",
        "completed",
    ]
    decisions = final["evidence"]["decisions"]
    assert len(decisions) == 12
    for d in decisions:
        assert d["best_robot_id"] == d["assigned_robot_id"]
        assert d["best_robot_name"]
        scores = [c["score"] for c in d["candidates"]]
        assert scores == sorted(scores)
        assert d["candidates"][0]["robot_id"] == d["assigned_robot_id"]
        assert d["best_score"] == d["candidates"][0]["score"]
        # every task is evaluated against all 8 robots: eligible scored, the rest rejected with reasons
        assert len(d["candidates"]) + len(d["rejected"]) == 8
        assert all(r["reason"] for r in d["rejected"])
    assert any("missing capability" in r["reason"] for d in decisions for r in d["rejected"])
    # priorities were processed in descending order: the first decision is a priority-5 task
    assert decisions[0]["priority"] == 5
    report = final["report"]
    assert report["total_tasks"] == 12 and report["completed_tasks"] == 12 and report["failed_tasks"] == 0
    assert report["robots_utilized"] == 8 and report["robots_total"] == 8
    assert report["avg_task_completion_time"] > 0
    assert report["distance_travelled"] > 0 and report["battery_consumed"] > 0
    assert report["collision_avoidance_events"] >= 0 and report["reassignment_events"] == 0
    assert len(report["robots"]) == 8 and len(report["tasks"]) == 12
    types = {e["type"] for e in final["events"]}
    assert {"TASK_CREATED", "TASK_ASSIGNED", "TASK_STARTED", "TASK_COMPLETED", "DEMO_NOTE"} <= types
    # every event belongs to the real engine timeline with real messages
    assert all(isinstance(e["sim_time"], (int, float)) and e["message"] for e in final["events"])


def test_scenario_2_multi_robot_coordination(client):
    start_demo(client, "multi_robot_coordination")
    final = drive(client)
    assert final["status"] == "completed"
    ev = final["evidence"]
    assert ev["peak_active_robots"] == 8 and ev["peak_active_types"] == 4
    assert set(ev["peak_active_type_list"]) == {"cleaning", "picking", "transport", "inspection"}
    assert ev["peak_instant_utilization"] == 100.0
    assert len(ev["assignments"]) == 8 and len({a["robot_id"] for a in ev["assignments"]}) == 8
    assert {a["type"] for a in ev["assignments"]} == {"CLEANING", "PICKING", "TRANSPORT", "INSPECTION"}
    report = final["report"]
    assert report["completed_tasks"] == 8 and report["failed_tasks"] == 0
    assert report["robots_utilized"] == 8 and report["avg_task_completion_time"] > 0
    assert report["collision_avoidance_events"] >= 1
    started = [e for e in final["events"] if e["type"] == "TASK_STARTED"]
    assert len(started) == 8


def test_scenario_3_collision_avoidance_only_reports_real_conflicts(client):
    start_demo(client, "collision_avoidance")
    final = drive(client)
    assert final["status"] == "completed"
    ev = final["evidence"]
    assert len(ev["tasks"]) == 2
    assert len(ev["conflicts"]) >= 1, "the head-on corridor setup must produce a real conflict"
    first = ev["conflicts"][0]
    assert first["robot_id"] != first["other_robot_id"]
    assert len(first["cell"]) == 2 and first["action"] in ("WAIT", "YIELD")
    assert first["sim_time"] > 0
    assert len(ev["reroutes"]) >= 1 or len(ev["waiting_robots"]) >= 1
    assert ev["cell_overlaps"] == 0
    assert final["report"]["completed_tasks"] == 2 and final["report"]["failed_tasks"] == 0
    assert final["report"]["collision_avoidance_events"] >= len(ev["conflicts"])
    conflict_events = [e for e in final["events"] if e["type"] == "COLLISION_CONFLICT"]
    assert len(conflict_events) == len(ev["conflicts"])
    assert any(e["type"] == "ROUTE_RECALCULATED" for e in final["events"]) or len(ev["waiting_robots"]) >= 1
    stages = {s["id"]: s for s in final["stages"]}
    assert stages["conflict_detected"]["reached_sim_time"] > 0
    assert stages["safe_passage"]["reached_sim_time"] > stages["conflict_detected"]["reached_sim_time"]


def test_scenario_4_battery_management_and_charging(client):
    start_demo(client, "battery_charging")
    final = drive(client)
    assert final["status"] == "completed"
    ev = final["evidence"]
    keys = [m["key"] for m in ev["milestones"]]
    assert keys == ["low_battery", "dispatched", "charging_started", "charging_completed", "available"]
    low = ev["milestones"][0]
    assert low["battery"] <= ev["robot"]["threshold"] == 25.0
    rej = ev["scheduling_rejection"]
    assert rej and rej["reason"] and rej["battery"] <= 25.0
    assert ev["robot"]["station"] in {"charging-1", "charging-2", "charging-3"}
    assert ev["available_sim_time"] is not None
    milestones = {m["key"]: m for m in ev["milestones"]}
    assert milestones["charging_started"]["battery"] < milestones["charging_completed"]["battery"]
    assert milestones["charging_completed"]["battery"] >= 95.0
    svc = client.app.state.service
    robot = svc.engine.robots["D-01"]
    assert robot.status == "IDLE" and robot.battery > 90.0 and robot.charging_time > 10.0
    report = final["report"]
    assert report["completed_tasks"] == 1 and report["failed_tasks"] == 0
    assert report["charging_sessions"] == 1 and report["robots_utilized"] == 1
    ev_types = [e["type"] for e in final["events"]]
    for expected in ("ROBOT_LOW_BATTERY", "ROBOT_CHARGING_STARTED", "ROBOT_CHARGING_COMPLETED", "TASK_COMPLETED"):
        assert expected in ev_types, expected


def test_scenario_5_robot_failure_and_task_reassignment(client):
    st = start_demo(client, "failure_reassignment")
    assert st["evidence"]["initial_robot_id"] == "D-01"
    final = drive(client)
    assert final["status"] == "completed"
    ev = final["evidence"]
    injected = ev["failure_injected"]
    assert injected["robot_id"] == "D-01" and injected["task_id"] == ev["task_id"]
    assert injected["task_state_before_failure"]["status"] == "IN_PROGRESS"
    failure = ev["failure"]
    assert failure["robot_id"] == "D-01" and failure["reason"] == "DEMO_CONTROLLED_FAILURE"
    assert failure["alert"]["category"] == "ROBOT_FAILURE" and failure["alert"]["severity"] == "CRITICAL"
    reassignment = ev["reassignment"]
    assert reassignment["to_robot_id"] == "D-02" and reassignment["to_robot_id"] != "D-01"
    assert reassignment["to_robot_name"] == "Hauler-2" and reassignment["reassign_count"] == 1
    assert ev["replacement_started_sim"] is not None
    assert ev["replacement_started_sim"] > injected["sim_time"]
    svc = client.app.state.service
    task = svc.engine.tasks[ev["task_id"]]
    assert task.status == "COMPLETED" and task.assigned_robot_id == "D-02" and task.reassign_count == 1
    assert svc.engine.robots["D-01"].status == "FAILED"
    report = final["report"]
    assert report["completed_tasks"] == 1 and report["failed_tasks"] == 0
    assert report["reassignment_events"] == 1 and report["robots_utilized"] == 2
    types = [e["type"] for e in final["events"]]
    for expected in ("TASK_ASSIGNED", "TASK_STARTED", "TASK_REASSIGNED", "ROBOT_FAILED", "TASK_COMPLETED"):
        assert expected in types, expected
    # the reassignment/failure events are recorded before the replacement completes the task
    chronological = list(reversed(types))
    assert chronological.index("ROBOT_FAILED") < chronological.index("TASK_COMPLETED")
    assert chronological.index("TASK_REASSIGNED") < chronological.index("TASK_COMPLETED")
    assert chronological.count("TASK_COMPLETED") == 1


def test_scenario_6_complete_warehouse_operation(client):
    st = start_demo(client, "complete_operation")
    assert st["scenario"]["number"] == 6
    final = drive(client, max_sim=140.0)
    assert final["status"] == "completed" and final["error"] is None
    ev = final["evidence"]
    obstacle = ev["obstacle"]
    assert obstacle and obstacle["added_sim_time"] is not None and obstacle["removed_sim_time"] is not None
    assert obstacle["removed_sim_time"] > obstacle["added_sim_time"]
    assert obstacle["recalculated"]["reason"] == "PATH_BLOCKED"
    assert obstacle["recalculated"]["sim_time"] >= obstacle["added_sim_time"]
    assert obstacle["recalculated"]["robot_id"] == obstacle["robot_id"]
    assert ev["failure"] is not None and ev["failure"]["alert"]["category"] == "ROBOT_FAILURE"
    assert ev["reassignment"] is not None and ev["reassignment"]["to_robot_id"] != ev["failure"]["robot_id"]
    assert ev["failure_injected"]["spare_robot_id"] == ev["reassignment"]["to_robot_id"]
    charging = ev["charging"]
    assert charging["low_battery_sim"] is not None
    assert charging["started_sim"] > charging["dispatched_sim"] > 0
    assert charging["completed_sim"] > charging["started_sim"]
    assert charging["available_sim"] > charging["completed_sim"]
    assert charging["station_id"] in {"charging-1", "charging-2", "charging-3"}
    assert ev["collisions_observed"] >= 1
    assert ev["peak_active_robots"] >= 6 and ev["peak_active_types"] >= 3
    report = final["report"]
    assert report["total_tasks"] == 8 and report["completed_tasks"] == 8 and report["failed_tasks"] == 0
    assert report["reassignment_events"] == 1 and report["charging_sessions"] == 1
    assert report["collision_avoidance_events"] >= 1
    assert report["route_recalculations"] >= 1
    assert report["robots_utilized"] == 9 and report["robots_total"] == 9
    assert report["avg_task_completion_time"] > 0 and report["distance_travelled"] > 0
    svc = client.app.state.service
    assert svc.engine.robots["D-01"].status == "IDLE" and svc.engine.robots["D-01"].battery > 90
    assert svc.engine.robots["D-05"].status == "FAILED"
    assert all(t.status == "COMPLETED" for t in svc.engine.tasks.values())
    assert svc.paused is True  # the engine pauses on scenario completion so the report can be inspected
    obs_events = [e["type"] for e in final["events"]]
    for expected in ("OBSTACLE_ADDED", "OBSTACLE_REMOVED", "ROUTE_RECALCULATED", "ROBOT_FAILED", "TASK_REASSIGNED"):
        assert expected in obs_events, expected


# --------------------------------------------------------------------------- controls & sequencing
def test_manual_progression_and_pause_resume_controls(client):
    start_demo(client, "intelligent_allocation")
    # manual progression advances the guide only; it cannot fabricate achieved stages or completion
    st = client.get("/api/demo/state").json()
    assert st["auto_stage"] == 0 and st["stage_index"] == 0
    for _ in range(6):
        st = client.post("/api/demo/advance").json()
    assert st["stage_index"] == st["total_stages"] - 1
    assert st["auto_stage"] == 0 and st["progress"] == 0.0
    assert st["status"] == "paused" and st["report"] is None
    assert st["guide"]["manual_preview"] is True
    assert "completed" not in [s["status"] for s in st["stages"]]
    # real work drives auto_stage forward independently of the manual preview
    svc = client.app.state.service
    for _ in range(10):
        svc.engine.tick(0.1)
        svc.demo.poll(manual=True)
    st = client.get("/api/demo/state").json()
    assert st["auto_stage"] >= 2 and 0 < st["progress"] < 100
    assert st["report"] is None

    # pause / resume toggle the real simulation clock
    started = start_demo(client, "collision_avoidance", autoplay=True)
    assert started["status"] == "running" and started["paused"] is False
    paused = client.post("/api/demo/pause").json()
    assert paused["status"] == "paused" and paused["paused"] is True
    resumed = client.post("/api/demo/resume").json()
    assert resumed["status"] == "running" and resumed["paused"] is False
    assert client.post("/api/demo/pause").status_code == 200
    assert client.post("/api/demo/cancel").json()["status"] == "idle"


def test_restart_next_previous_prevent_simultaneous_runs(client):
    baseline = baseline_of(client)
    # complete a short scenario first so the demo history contains a completed session
    start_demo(client, "collision_avoidance")
    first_done = drive(client)
    assert first_done["status"] == "completed"
    first_session = first_done["session_id"]
    assert first_done["history"][0]["status"] == "completed" and first_done["history"][0]["session_id"] == first_session

    st1 = start_demo(client, "intelligent_allocation")
    session1 = st1["session_id"]
    assert session1 != first_session
    adv = client.post("/api/demo/advance").json()
    assert adv["stage_index"] >= 1

    # Restart resets the engine/tasks/stage progression for the same scenario
    restarted = client.post("/api/demo/restart", json={"autoplay": False}).json()
    assert restarted["scenario_id"] == "intelligent_allocation"
    assert restarted["auto_stage"] == 0 and restarted["stage_index"] == 0
    assert restarted["session_id"] != session1 and len(client.app.state.service.engine.robots) == 8
    history = restarted["history"]
    assert any(h["session_id"] == first_session and h["status"] == "completed" for h in history)
    assert any(h["session_id"] == session1 and h["status"] == "cancelled" for h in history)

    # Next scenario replaces the running scenario (never two simultaneously); 8 demo robots only
    nxt = client.post("/api/demo/next", json={"autoplay": False}).json()
    assert nxt["scenario_id"] == "multi_robot_coordination"
    svc = client.app.state.service
    assert len(svc.engine.robots) == 8 and all(r.id.startswith("D-") for r in svc.engine.robots.values())
    assert len({r.id for r in svc.engine.robots.values()}) == 8
    assert client.get("/api/demo/state").json()["scenario_id"] == "multi_robot_coordination"
    # Previous wraps backwards; from the first scenario it wraps to the last
    prev = client.post("/api/demo/previous", json={"autoplay": False}).json()
    assert prev["scenario_id"] == "intelligent_allocation"
    prev2 = client.post("/api/demo/previous", json={"autoplay": False}).json()
    assert prev2["scenario_id"] == "complete_operation"
    svc2 = client.app.state.service
    assert len(svc2.engine.robots) == 9 and len(svc2.engine.tasks) == 8
    rows = db_robots(client)
    assert [r for r in rows if not r[0].startswith("D-")] == baseline["robots"]
    assert {r[0] for r in rows if r[0].startswith("D-")} == {f"D-{i:02d}" for i in range(1, 10)}
    client.post("/api/demo/cancel")
    assert db_robots(client) == baseline["robots"]


def test_reset_simulation_restarts_active_scenario(client):
    st = start_demo(client, "collision_avoidance")
    svc = client.app.state.service
    for _ in range(30):
        svc.engine.tick(0.1)
        svc.demo.poll(manual=True)
    progressed = client.get("/api/demo/state").json()
    assert progressed["sim_time"] > 2
    reset = client.post("/api/demo/reset", json={"autoplay": False}).json()
    assert reset["scenario_id"] == "collision_avoidance"
    assert reset["auto_stage"] == 0 and reset["sim_time"] == 0.0
    assert reset["session_id"] != st["session_id"]
    assert len(svc.engine.tasks) == 2 and len(svc.engine.robots) == 2
    assert all(e["sim_time"] == 0 for e in reset["events"] if e["type"] != "DEMO_NOTE") or reset["events"]
    client.post("/api/demo/cancel")


# --------------------------------------------------------------------------- cleanup, replay & WS
def test_cancel_cleanup_restores_normal_session_and_keeps_demo_replay(client):
    baseline = baseline_of(client)
    start_demo(client, "collision_avoidance")
    final = drive(client)
    assert final["status"] == "completed"
    demo_session = final["session_id"]
    history = final["history"]
    assert history[0]["scenario_id"] == "collision_avoidance" and history[0]["status"] == "completed"

    # replay infrastructure works for the completed demo session (no duplicated replay code)
    sessions = client.get("/api/replay/sessions").json()
    demo_row = next(s for s in sessions if s["id"] == demo_session)
    assert demo_row["replayable"] is True and demo_row["frames_count"] >= 2
    replay = client.get(f"/api/replay/sessions/{demo_session}")
    assert replay.status_code == 200
    data = replay.json()
    assert data["session"]["id"] == demo_session
    assert sorted(r["name"] for r in data["robots"]) == ["Picker-A", "Picker-B"]
    assert len(data["events"]) >= 1 and any("collision" in e["message"].lower() or e["category"] == "COLLISION_CONFLICT" for e in data["events"])
    categories = {e["category"] for e in data["events"]}
    assert "COLLISION_CONFLICT" in categories
    assert any(len(f["robots"]) == 2 for f in data["frames"])

    # exit the demo → normal fleet/settings restored, demo session archived, fresh paused session
    cancelled = client.post("/api/demo/cancel").json()
    assert cancelled["active"] is False and cancelled["status"] == "idle"
    svc = client.app.state.service
    restored = baseline_of(client)
    assert restored["robots"] == baseline["robots"]
    assert restored["settings"] == baseline["settings"]
    assert restored["speed"] == baseline["speed"]
    assert db_robots(client) == baseline["robots"]
    assert svc.paused is True and svc.engine.sim_time == 0.0
    assert svc.session_id != demo_session
    assert svc.engine.tasks == {} and svc.engine.dynamic_obstacles == set()
    assert all(r.id.startswith("R-") for r in svc.engine.robots.values())
    with svc.Session() as s:
        sess = s.get(m.SimulationSession, demo_session)
        assert sess.status == "COMPLETED" and sess.tasks_completed == 2
    # archived demo session remains replayable after exit
    replay_after = client.get(f"/api/replay/sessions/{demo_session}")
    assert replay_after.status_code == 200 and replay_after.json()["session"]["id"] == demo_session

    # the normal simulation still works after the demo
    r = client.post(
        "/api/tasks",
        json={"type": "CLEANING", "pickup_location_id": "cleaning-1", "estimated_duration": 1.0},
    )
    assert r.status_code == 201
    task = r.json()
    assert task["assigned_robot_id"] in {"R-01", "R-02"}
    for _ in range(600):
        svc.engine.tick(0.1)
        if svc.engine.tasks[task["id"]].status == "COMPLETED":
            break
    assert svc.engine.tasks[task["id"]].status == "COMPLETED"


def test_external_simulation_reset_cancels_demo_and_restores_normal_fleet(client):
    baseline = baseline_of(client)
    start_demo(client, "complete_operation")
    svc = client.app.state.service
    for _ in range(25):
        svc.engine.tick(0.1)
        svc.demo.poll(manual=True)
    assert len(svc.engine.robots) == 9
    r = client.post("/api/simulation/reset", json={})
    assert r.status_code == 200
    state = r.json()
    assert [(x["id"], x["name"], x["type"]) for x in state["robots"]] == baseline["robots"]
    demo = client.get("/api/demo/state").json()
    assert demo["active"] is False and demo["status"] == "idle"
    assert db_robots(client) == baseline["robots"]
    assert svc.settings.station_capacity == baseline["settings"]["station_capacity"]
    assert svc.settings.auto_generate == baseline["settings"]["auto_generate"]
    assert svc.speed == baseline["speed"]
    assert svc.engine.dynamic_obstacles == set() and svc.engine.tasks == {}


def test_websocket_synchronises_demo_state(client):
    with client.websocket_connect("/ws") as ws:
        first = ws.receive_json()
        assert first["type"] == "state"
        r = client.post("/api/demo/start", json={"scenario_id": "battery_charging", "autoplay": False})
        assert r.status_code == 200
        got = None
        for _ in range(80):
            msg = ws.receive_json()
            if msg["type"] == "demo" and msg["data"]["scenario_id"] == "battery_charging":
                got = msg["data"]
                break
        assert got is not None
        assert got["active"] is True and got["status"] == "paused"
        assert got["scenario"]["number"] == 4 and got["guide"]["step"] == 1
    # a second client connecting while the demo is active is synchronised immediately
    with client.websocket_connect("/ws") as ws2:
        kinds = []
        late = None
        for _ in range(20):
            msg = ws2.receive_json()
            kinds.append(msg["type"])
            if msg["type"] == "demo":
                late = msg["data"]
                break
        assert kinds[0] == "state" and late is not None
        assert late["scenario_id"] == "battery_charging"
        # manual progression is published over the WebSocket
        client.post("/api/demo/advance")
        updated = None
        for _ in range(40):
            msg = ws2.receive_json()
            if msg["type"] == "demo" and msg["data"]["stage_index"] == 1:
                updated = msg["data"]
                break
        assert updated is not None and updated["auto_stage"] == 0 and updated["guide"]["step"] == 2
        # cancel publishes the idle state to every connected client
        client.post("/api/demo/cancel")
        idle = None
        for _ in range(60):
            msg = ws2.receive_json()
            if msg["type"] == "demo" and msg["data"]["status"] == "idle":
                idle = msg["data"]
                break
        assert idle is not None and idle["active"] is False

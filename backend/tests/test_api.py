"""REST API endpoint tests (real app + migrated SQLite DB, deterministic manual clock)."""
from __future__ import annotations

from conftest import run_client_until, tick_engine


def _robot_of_type(client, robot_type):
    for r in client.get("/api/robots").json():
        if r["type"] == robot_type:
            return r
    raise AssertionError(f"no robot of type {robot_type}")


def test_health_warehouse_and_robot_types(client):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["robots"] == 8 and h["paused"] is True
    wh = client.get("/api/warehouse").json()
    assert wh["width"] == 24 and wh["height"] == 14
    assert len(wh["cells"]) == 14 and len(wh["cells"][0]) == 24
    kinds = {loc["kind"] for loc in wh["locations"]}
    assert {"charging", "pickup", "destination", "loading", "unloading", "inspection", "cleaning"} <= kinds
    assert wh["dynamic_obstacles"] == []
    types = client.get("/api/robot-types").json()
    by_id = {t["id"]: t for t in types}
    assert set(by_id) == {"cleaning", "picking", "transport", "inspection"}
    assert by_id["cleaning"]["capabilities"] == ["clean"]
    assert by_id["transport"]["capabilities"] == ["transport"]
    comm = client.get("/api/system/communication").json()
    assert comm["rest"]["active"] is True
    assert comm["websocket"]["path"] == "/ws"
    assert comm["mqtt"]["configured"] is False


def test_robot_endpoints_crud_and_failures(client):
    robots = client.get("/api/robots").json()
    assert len(robots) == 8

    created = client.post("/api/robots", json={"type": "cleaning", "name": "Washer-X", "battery": 80})
    assert created.status_code == 201
    data = created.json()
    assert data["id"] == "R-09" and data["name"] == "Washer-X" and data["battery"] == 80
    assert data["status"] == "IDLE" and data["capabilities"] == ["clean"]

    assert client.get("/api/robots/R-09").json()["name"] == "Washer-X"
    assert client.get("/api/robots/R-99").status_code == 404
    assert client.post("/api/robots", json={"type": "drone"}).status_code == 422
    # non-walkable cell -> engine ValueError -> 400
    assert client.post("/api/robots", json={"type": "cleaning", "x": 1, "y": 2}).status_code == 400
    assert client.post("/api/robots", json={"type": "cleaning", "x": 5, "y": 12}).status_code == 400  # occupied

    # failure / recover
    r = client.post("/api/robots/R-09/failure")
    assert r.status_code == 200
    assert client.get("/api/robots/R-09").json()["status"] == "FAILED"
    assert client.post("/api/robots/R-09/failure").status_code == 400
    assert client.post("/api/robots/R-09/recover").status_code == 200
    assert client.get("/api/robots/R-09").json()["status"] == "IDLE"
    assert client.post("/api/robots/R-09/recover").status_code == 400

    # communication failure / recovery
    r = client.post("/api/robots/R-09/comm-failure", json={"duration": 20})
    assert r.status_code == 200
    assert client.get("/api/robots/R-09").json()["status"] == "OFFLINE"
    assert client.post("/api/robots/R-09/comm-failure", json={"duration": 5}).status_code == 400
    assert client.post("/api/robots/R-09/recover").status_code == 200
    assert client.get("/api/robots/R-09").json()["status"] == "IDLE"
    assert client.post("/api/robots/R-99/failure").status_code == 404

    # delete
    assert client.delete("/api/robots/R-09").status_code == 200
    assert client.get("/api/robots/R-09").status_code == 404
    assert client.delete("/api/robots/R-09").status_code == 404


def test_task_creation_validation_and_lifecycle(client):
    # invalid payloads
    assert client.post("/api/tasks", json={"type": "TELEPORT", "pickup_location_id": "pickup-1"}).status_code == 422
    assert client.post("/api/tasks", json={"type": "PICKING", "pickup_location_id": "pickup-1"}).status_code == 400
    assert client.post("/api/tasks", json={"type": "PICKING", "pickup_location_id": "nope", "destination_location_id": "destination-1"}).status_code == 400
    assert client.post("/api/tasks", json={"type": "PICKING", "pickup_location_id": "pickup-1", "destination_location_id": "destination-1", "priority": 9}).status_code == 422

    # auto-assigned picking task
    r = client.post("/api/tasks", json={"type": "PICKING", "pickup_location_id": "pickup-1", "destination_location_id": "destination-1", "priority": 5})
    assert r.status_code == 201
    task = r.json()
    assert task["id"] == "T-0001" and task["status"] == "ASSIGNED"
    robot = next(x for x in client.get("/api/robots").json() if x["id"] == task["assigned_robot_id"])
    assert robot["type"] == "picking" and robot["task_id"] == task["id"]
    assert len(client.get("/api/tasks").json()) == 1
    assert client.get("/api/tasks?status=ASSIGNED").json()[0]["id"] == task["id"]
    assert client.get("/api/tasks?status=COMPLETED").json() == []
    assert client.get("/api/tasks/T-9999").status_code == 404

    # pending task: manual assignment rejects unsuitable robot, accepts suitable one
    r = client.post("/api/tasks", json={"type": "CLEANING", "pickup_location_id": "cleaning-1", "auto_assign": False})
    pending = r.json()
    assert pending["status"] == "PENDING" and pending["destination_location_id"] == "cleaning-1"
    preview = client.get(f"/api/tasks/{pending['id']}/allocation").json()
    assert preview["best_robot_id"] in {"R-01", "R-02"}
    transport = _robot_of_type(client, "transport")
    rejected = client.post(f"/api/tasks/{pending['id']}/assign", json={"robot_id": transport["id"]})
    assert rejected.status_code == 409 and "capability" in rejected.json()["detail"]
    ok = client.post(f"/api/tasks/{pending['id']}/assign", json={"robot_id": preview["best_robot_id"]})
    assert ok.status_code == 200
    assert client.get(f"/api/tasks/{pending['id']}").json()["assigned_robot_id"] == preview["best_robot_id"]
    # cannot assign a task that is no longer pending
    assert client.post(f"/api/tasks/{pending['id']}/assign", json={}).status_code == 409

    # cancel task -> robot released, assignment history updated
    cancel = client.post(f"/api/tasks/{pending['id']}/cancel")
    assert cancel.status_code == 200
    assert client.get(f"/api/tasks/{pending['id']}").json()["status"] == "CANCELLED"
    assert client.post(f"/api/tasks/{pending['id']}/cancel").status_code == 409
    history = client.get(f"/api/tasks/{pending['id']}/assignments").json()
    assert len(history) == 1 and history[0]["outcome"] == "CANCELLED"
    robot_after = client.get(f"/api/robots/{preview['best_robot_id']}").json()
    assert robot_after["task_id"] is None
    assert client.get("/api/tasks/T-9999/assignments").status_code == 404


def test_generate_sample_tasks_endpoint(client):
    r = client.post("/api/tasks/generate", json={"count": 4, "auto_assign": True})
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True and len(body["tasks"]) == 4
    tasks = client.get("/api/tasks").json()
    assert len(tasks) == 4
    assert len({t["id"] for t in tasks}) == 4
    assert all(t["type"] in ("CLEANING", "PICKING", "TRANSPORT", "INSPECTION") for t in tasks)
    assert client.post("/api/tasks/generate", json={"count": 99}).status_code == 422


def test_simulation_controls_speed_reset_and_start(client):
    state = client.get("/api/simulation/state").json()
    assert state["paused"] is True and state["speed"] == 1.0 and state["running"] is False
    assert state["settings"]["auto_generate"] is False  # set by fixture

    resumed = client.post("/api/simulation/resume").json()
    assert resumed["paused"] is False
    paused = client.post("/api/simulation/pause").json()
    assert paused["paused"] is True

    sp = client.post("/api/simulation/speed", json={"speed": 3.5}).json()
    assert sp["speed"] == 3.5
    assert client.post("/api/simulation/speed", json={"speed": 100}).status_code == 422
    assert client.post("/api/simulation/speed", json={"speed": 0.1}).status_code == 422

    # create some state, then reset with a new seed
    client.post("/api/tasks", json={"type": "INSPECTION", "pickup_location_id": "inspection-1"})
    tick_engine(client, 2.0)
    old_session = client.get("/api/simulation/state").json()["session_id"]
    reset = client.post("/api/simulation/reset", json={"seed": 7}).json()
    assert reset["paused"] is True
    assert reset["seed"] == 7 and reset["sim_time"] == 0.0
    assert reset["session_id"] != old_session
    assert reset["tasks"] == []
    assert len(reset["robots"]) == 8
    assert all(r["status"] == "IDLE" for r in reset["robots"])
    assert all(r["tasks_completed"] == 0 for r in reset["robots"])
    sessions = client.get("/api/simulation/sessions").json()
    assert sessions[0]["id"] == reset["session_id"] and sessions[0]["current"] is True
    assert sessions[0]["seed"] == 7
    assert any(s["id"] == old_session and s["status"] == "COMPLETED" and s["ended_at"] for s in sessions)

    started = client.post("/api/simulation/start").json()
    assert started["paused"] is False
    # reset without body is also accepted
    assert client.post("/api/simulation/reset").status_code == 200


def test_obstacles_and_route_preview(client):
    direct = client.post("/api/routes/preview", json={"start": [1, 7], "goal": [7, 7]}).json()
    assert direct["found"] is True and direct["cost"] == 6 and direct["steps"] == 6
    assert direct["path"][0] == [1, 7] and direct["path"][-1] == [7, 7]
    assert direct["explored"] > 0

    with_block = client.post("/api/routes/preview", json={"start": [1, 7], "goal": [7, 7], "blocked": [[4, 7]]}).json()
    assert with_block["found"] is True and with_block["cost"] > 6
    assert [4, 7] not in with_block["path"]

    # start on a shelf cell -> not found (not a crash)
    bad_start = client.post("/api/routes/preview", json={"start": [1, 2], "goal": [7, 7]}).json()
    assert bad_start["found"] is False
    assert client.post("/api/routes/preview", json={"start": [99, 7], "goal": [7, 7]}).status_code == 422
    assert client.post("/api/routes/preview", json={"start": [1, 7], "goal": [7, 7], "blocked": [[1]]}).status_code == 422

    # dynamic obstacle affects simulation + route preview until removed
    assert client.post("/api/simulation/obstacles", json={"x": 4, "y": 7}).status_code == 200
    assert [4, 7] in client.get("/api/simulation/state").json()["obstacles"]
    detour = client.post("/api/routes/preview", json={"start": [1, 7], "goal": [7, 7]}).json()
    assert detour["cost"] > 6 and [4, 7] not in detour["path"]
    assert client.post("/api/simulation/obstacles", json={"x": 4, "y": 7}).status_code == 409
    assert client.post("/api/simulation/obstacles", json={"x": 1, "y": 2}).status_code == 409  # shelf
    assert client.post("/api/simulation/obstacles", json={"x": 2, "y": 0}).status_code == 409  # station
    assert client.delete("/api/simulation/obstacles/4/7").status_code == 200
    assert client.delete("/api/simulation/obstacles/4/7").status_code == 404
    assert client.post("/api/routes/preview", json={"start": [1, 7], "goal": [7, 7]}).json()["cost"] == 6


def test_planned_routes_endpoint_and_task_progress(client):
    task = client.post("/api/tasks", json={"type": "PICKING", "pickup_location_id": "pickup-1", "destination_location_id": "destination-1"}).json()
    tick_engine(client, 2.0)
    routes = client.get("/api/routes").json()
    assert routes and any(r["task_id"] == task["id"] for r in routes)
    entry = next(r for r in routes if r["task_id"] == task["id"])
    assert entry["phase"] == "to_pickup" and len(entry["path"]) >= 1
    assert client.get(f"/api/tasks/{task['id']}").json()["status"] == "ASSIGNED"


def test_alerts_listing_acknowledge_and_acknowledge_all(client):
    assert client.get("/api/alerts").json()["unacknowledged"] == 0
    client.post("/api/robots/R-03/failure")
    body = client.get("/api/alerts").json()
    assert body["unacknowledged"] >= 1
    failure_alert = next(a for a in body["alerts"] if a["category"] == "ROBOT_FAILURE")
    assert failure_alert["severity"] == "CRITICAL" and failure_alert["robot_id"] == "R-03"
    assert body["unacknowledged_by_severity"].get("CRITICAL", 0) >= 1
    filtered = client.get("/api/alerts?category=ROBOT_FAILURE&acknowledged=false").json()
    assert all(a["category"] == "ROBOT_FAILURE" and a["acknowledged"] is False for a in filtered["alerts"])
    ack = client.post(f"/api/alerts/{failure_alert['id']}/acknowledge")
    assert ack.status_code == 200 and ack.json()["alert"]["acknowledged"] is True
    assert client.post("/api/alerts/999999/acknowledge").status_code == 404

    client.post("/api/robots/R-04/comm-failure", json={"duration": 30})
    remaining = client.get("/api/alerts").json()["unacknowledged"]
    assert remaining >= 1
    all_ack = client.post("/api/alerts/acknowledge-all").json()
    assert all_ack["acknowledged"] == remaining
    assert client.get("/api/alerts").json()["unacknowledged"] == 0


def test_settings_update_get_and_validation(client):
    g = client.get("/api/settings").json()
    assert g["settings"]["low_battery"] == 25.0 and g["speed"] == 1.0
    r = client.put("/api/settings", json={"auto_generate": True, "auto_generate_interval": 12, "low_battery": 30, "critical_battery": 12})
    assert r.status_code == 200
    settings = r.json()["settings"]
    assert settings["auto_generate"] is True and settings["auto_generate_interval"] == 12
    assert settings["low_battery"] == 30 and settings["critical_battery"] == 12
    state = client.get("/api/simulation/state").json()
    assert state["settings"]["low_battery"] == 30
    assert client.put("/api/settings", json={"critical_battery": 40}).status_code == 422
    assert client.put("/api/settings", json={"low_battery": 10, "critical_battery": 20}).status_code == 422
    assert client.put("/api/settings", json={"charge_target": 20}).status_code == 422
    assert client.put("/api/settings", json={"bogus": 1}).status_code == 422
    assert client.put("/api/settings", json={"weight_eta": 0.5, "weight_battery": 0.2, "weight_workload": 0.2, "weight_capability": 0.1}).status_code == 200
    # station capacity and deadlock watchdog validation
    assert client.put("/api/settings", json={"station_capacity": 5}).status_code == 422
    assert client.put("/api/settings", json={"station_capacity": 0}).status_code == 422
    assert client.put("/api/settings", json={"deadlock_timeout": 0.5}).status_code == 422
    # deadlock_timeout must stay above the reroute delay
    assert client.put("/api/settings", json={"deadlock_timeout": 0.8, "reroute_delay": 1.0}).status_code == 422
    r = client.put("/api/settings", json={"station_capacity": 2, "deadlock_timeout": 8.0})
    assert r.status_code == 200
    assert r.json()["settings"]["station_capacity"] == 2 and r.json()["settings"]["deadlock_timeout"] == 8.0
    bad = client.put("/api/settings", json={"reroute_delay": 9.0, "deadlock_timeout": 8.0})
    assert bad.status_code == 422


def test_analytics_summary_robots_timeseries_tasks_and_csv(client):
    task = client.post("/api/tasks", json={"type": "INSPECTION", "pickup_location_id": "inspection-1", "estimated_duration": 2.0}).json()
    ok = run_client_until(client, lambda eng: task["id"] in eng.tasks and eng.tasks[task["id"]].status == "COMPLETED", max_seconds=60)
    assert ok
    client.app.state.service.flush_db()

    summary = client.get("/api/analytics/summary").json()
    assert summary["stats"]["completed_tasks"] == 1
    assert summary["stats"]["total_robots"] == 8
    assert summary["stats"]["task_completion_rate"] == 100.0
    assert len(summary["robots"]) == 8
    assert summary["task_breakdown"]["INSPECTION"]["completed"] == 1
    assert len(summary["history"]) >= 1
    assert summary["database"]["alerts_total"] >= 1  # TASK_COMPLETION alert
    assert summary["session"]["id"] == client.get("/api/simulation/state").json()["session_id"]

    robots = client.get("/api/analytics/robots").json()
    inspector = next(r for r in robots if r["tasks_completed"] == 1)
    assert inspector["distance_travelled"] > 0 and inspector["busy_time"] > 0
    assert 0 <= inspector["utilization"] <= 100

    ts = client.get("/api/analytics/timeseries").json()
    assert ts["samples"] and {"t", "avg_battery", "completed_tasks", "fleet_utilization"} <= set(ts["samples"][0])
    assert all(b["t"] <= c["t"] for b, c in zip(ts["samples"], ts["samples"][1:]))

    task_stats = client.get("/api/analytics/tasks").json()
    assert task_stats["breakdown"]["INSPECTION"]["avg_completion_time"] > 0
    assert task_stats["completed"][0]["id"] == task["id"]

    csv_resp = client.get("/api/analytics/export.csv")
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    assert "attachment" in csv_resp.headers["content-disposition"]
    text = csv_resp.text
    for needle in ["SUMMARY", "ROBOT PERFORMANCE", "TASKS", task["id"], "INSPECTION", "avg_battery"]:
        assert needle in text


def test_robot_history_logs_and_sessions_endpoints(client):
    task = client.post("/api/tasks", json={"type": "TRANSPORT", "pickup_location_id": "loading-1", "destination_location_id": "unloading-1", "estimated_duration": 1.0}).json()
    assert run_client_until(client, lambda eng: eng.tasks[task["id"]].status == "COMPLETED", max_seconds=60)
    client.app.state.service.flush_db()
    rid = task["assigned_robot_id"]
    hist = client.get(f"/api/robots/{rid}/history").json()
    assert hist["robot_id"] == rid
    assert len(hist["battery"]) >= 1 and len(hist["positions"]) >= 1
    assert any(a["task_id"] == task["id"] and a["outcome"] == "COMPLETED" for a in hist["assignments"])
    assert any("completed" in a["message"].lower() for a in hist["activity"])
    assert client.get("/api/robots/R-99/history").status_code == 404

    logs = client.get("/api/simulation/logs?limit=50").json()
    assert logs["logs"] and len(logs["logs"]) <= 50
    messages = " | ".join(l["message"] for l in logs["logs"])
    assert "T-0001" in messages
    filtered = client.get("/api/simulation/logs?category=TASK_COMPLETED").json()
    assert filtered["logs"] and all(l["category"] == "TASK_COMPLETED" for l in filtered["logs"])
    assert logs["live_events"]
    sessions = client.get("/api/simulation/sessions").json()
    assert len(sessions) == 1 and sessions[0]["current"] is True and sessions[0]["status"] == "PAUSED"

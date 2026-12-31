"""Database / migration / persistence tests."""
from __future__ import annotations

import os
from pathlib import Path

from sqlalchemy import inspect

BACKEND_DIR = Path(__file__).resolve().parents[1]

EXPECTED_TABLES = {
    "robot_types",
    "warehouse_locations",
    "robots",
    "tasks",
    "task_assignments",
    "robot_positions",
    "battery_history",
    "activity_logs",
    "alerts",
    "simulation_sessions",
    "simulation_settings",
    "dynamic_obstacles",
}


def _migrate(db_url: str) -> None:
    from alembic import command
    from alembic.config import Config

    previous = os.environ.get("WFP_DATABASE_URL")
    os.environ["WFP_DATABASE_URL"] = db_url
    try:
        cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        command.upgrade(cfg, "head")
    finally:
        if previous is None:
            os.environ.pop("WFP_DATABASE_URL", None)
        else:
            os.environ["WFP_DATABASE_URL"] = previous


def test_alembic_migration_creates_full_schema_and_can_downgrade(tmp_path):
    from app.database import create_db_engine

    db_url = f"sqlite:///{tmp_path / 'migrated.db'}"
    _migrate(db_url)
    engine = create_db_engine(db_url)
    insp = inspect(engine)
    tables = set(insp.get_table_names())
    assert EXPECTED_TABLES <= tables
    assert "alembic_version" in tables
    # key columns / constraints exist
    task_cols = {c["name"] for c in insp.get_columns("tasks")}
    assert {"id", "type", "priority", "status", "assigned_robot_id", "reassign_count", "completed_sim_at"} <= task_cols
    alert_cols = {c["name"] for c in insp.get_columns("alerts")}
    assert {"category", "severity", "acknowledged", "acknowledged_at"} <= alert_cols
    pos_cols = {c["name"] for c in insp.get_columns("robot_positions")}
    assert {"robot_type", "session_id"} <= pos_cols
    assert "session_id" in {c["name"] for c in insp.get_columns("activity_logs")}
    assert "session_id" in {c["name"] for c in insp.get_columns("battery_history")}
    assert "0002_robot_positions_type_session" in {
        row[0] for row in engine.connect().exec_driver_sql("select version_num from alembic_version").fetchall()
    }
    task_fks = insp.get_foreign_keys("tasks")
    assert any(fk["referred_table"] == "warehouse_locations" for fk in task_fks)
    robot_fks = insp.get_foreign_keys("robots")
    assert any(fk["referred_table"] == "robot_types" for fk in robot_fks)
    engine.dispose()

    # downgrade then upgrade again works
    from alembic import command
    from alembic.config import Config

    previous = os.environ.get("WFP_DATABASE_URL")
    os.environ["WFP_DATABASE_URL"] = db_url
    try:
        cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        command.downgrade(cfg, "base")
        engine = create_db_engine(db_url)
        assert set(inspect(engine).get_table_names()) == {"alembic_version"}
        engine.dispose()
        command.upgrade(cfg, "head")
    finally:
        if previous is None:
            os.environ.pop("WFP_DATABASE_URL", None)
        else:
            os.environ["WFP_DATABASE_URL"] = previous
    engine = create_db_engine(db_url)
    assert EXPECTED_TABLES <= set(inspect(engine).get_table_names())
    engine.dispose()


def _db(client):
    return client.app.state.service.Session()


def test_reference_data_and_default_fleet_seeded(client):
    from app import models as m
    from app.simulation.warehouse import WarehouseMap

    with _db(client) as s:
        assert s.query(m.RobotType).count() == 4
        assert s.query(m.WarehouseLocation).count() == len(WarehouseMap().locations)
        assert s.query(m.Robot).count() == 8
        sessions = s.query(m.SimulationSession).all()
        assert len(sessions) == 1 and sessions[0].seed == 42 and sessions[0].status == "PAUSED"
        assert s.get(m.SimulationSetting, "engine") is not None
        assert s.get(m.SimulationSetting, "speed") is not None
        robot = s.get(m.Robot, "R-01")
        assert robot.robot_type.id == "cleaning" and robot.status == "IDLE"


def test_task_lifecycle_and_samples_persisted(client):
    from app import models as m
    from conftest import run_client_until

    task = client.post(
        "/api/tasks",
        json={"type": "PICKING", "pickup_location_id": "pickup-1", "destination_location_id": "destination-1", "estimated_duration": 2.0},
    ).json()
    assert run_client_until(client, lambda eng: eng.tasks[task["id"]].status == "COMPLETED", max_seconds=60)
    from conftest import tick_engine

    tick_engine(client, 3.0)  # give the robot time to clear the station and park
    client.app.state.service.flush_db()

    with _db(client) as s:
        row = s.get(m.Task, task["id"])
        assert row.status == "COMPLETED" and row.progress == 1.0
        assert row.assigned_at is not None and row.completed_at is not None
        assert row.completed_sim_at is not None and row.completed_sim_at > row.created_sim_at
        assert row.reassign_count == 0 and row.failure_reason is None

        assignments = s.query(m.TaskAssignment).filter(m.TaskAssignment.task_id == task["id"]).all()
        assert len(assignments) == 1
        assert assignments[0].outcome == "COMPLETED" and assignments[0].ended_at is not None
        assert assignments[0].robot_id == task["assigned_robot_id"]

        categories = {r.category for r in s.query(m.ActivityLog).filter(m.ActivityLog.task_id == task["id"]).all()}
        assert {"TASK_CREATED", "TASK_ASSIGNED", "TASK_STARTED", "TASK_COMPLETED"} <= categories

        rid = task["assigned_robot_id"]
        assert s.query(m.RobotPosition).filter(m.RobotPosition.robot_id == rid).count() >= 1
        assert s.query(m.BatteryHistory).filter(m.BatteryHistory.robot_id == rid).count() >= 1
        robot = s.get(m.Robot, rid)
        assert robot.tasks_completed == 1 and robot.status == "IDLE"
        assert robot.distance_travelled > 0 and robot.battery < 100

        alerts = s.query(m.Alert).filter(m.Alert.task_id == task["id"], m.Alert.category == "TASK_COMPLETION").all()
        assert len(alerts) == 1 and alerts[0].severity == "INFO"

        session = s.get(m.SimulationSession, client.get("/api/simulation/state").json()["session_id"])
        assert session.sim_time > 0 and session.tasks_completed >= 1


def test_failure_reassignment_history_and_alerts_persisted(client):
    from app import models as m
    from conftest import tick_engine

    task = client.post("/api/tasks", json={"type": "CLEANING", "pickup_location_id": "cleaning-1", "estimated_duration": 5.0}).json()
    first_robot = task["assigned_robot_id"]
    tick_engine(client, 0.5)
    assert client.post(f"/api/robots/{first_robot}/failure").status_code == 200
    state_task = client.get(f"/api/tasks/{task['id']}").json()
    assert state_task["assigned_robot_id"] is not None and state_task["assigned_robot_id"] != first_robot
    second_robot = state_task["assigned_robot_id"]
    client.app.state.service.flush_db()

    with _db(client) as s:
        row = s.get(m.Task, task["id"])
        assert row.reassign_count == 1 and row.assigned_robot_id == second_robot
        rows = s.query(m.TaskAssignment).filter(m.TaskAssignment.task_id == task["id"]).order_by(m.TaskAssignment.id).all()
        assert len(rows) == 2
        assert rows[0].robot_id == first_robot and rows[0].outcome == "REASSIGNED"
        assert rows[0].reason == "ROBOT_FAILURE" and rows[0].ended_at is not None
        assert rows[1].robot_id == second_robot and rows[1].outcome == "ACTIVE"
        first = s.get(m.Robot, first_robot)
        assert first.status == "FAILED" and first.current_task_id is None
        alert_categories = {a.category for a in s.query(m.Alert).all()}
        assert {"ROBOT_FAILURE", "TASK_REASSIGNMENT"} <= alert_categories
        reassign_alert = s.query(m.Alert).filter(m.Alert.category == "TASK_REASSIGNMENT").first()
        assert reassign_alert.task_id == task["id"] and reassign_alert.robot_id == first_robot
        assert s.query(m.ActivityLog).filter(m.ActivityLog.category == "ROBOT_FAILED", m.ActivityLog.robot_id == first_robot).count() == 1
        assert s.query(m.BatteryHistory).filter(m.BatteryHistory.robot_id == first_robot, m.BatteryHistory.event == "ROBOT_FAILED").count() == 1


def test_obstacles_alerts_ack_and_robot_history_survive_removal(client):
    from app import models as m

    assert client.post("/api/simulation/obstacles", json={"x": 4, "y": 7}).status_code == 200
    with _db(client) as s:
        assert s.query(m.DynamicObstacle).filter(m.DynamicObstacle.x == 4, m.DynamicObstacle.y == 7).count() == 1
    assert client.delete("/api/simulation/obstacles/4/7").status_code == 200
    with _db(client) as s:
        assert s.query(m.DynamicObstacle).count() == 0
        log_cats = {r.category for r in s.query(m.ActivityLog).all()}
        assert {"OBSTACLE_ADDED", "OBSTACLE_REMOVED"} <= log_cats

    client.post("/api/robots/R-02/failure")
    with _db(client) as s:
        alert = s.query(m.Alert).filter(m.Alert.category == "ROBOT_FAILURE").first()
        assert alert.acknowledged is False and alert.acknowledged_at is None
        alert_id = alert.id
    client.post(f"/api/alerts/{alert_id}/acknowledge")
    with _db(client) as s:
        alert = s.get(m.Alert, alert_id)
        assert alert.acknowledged is True and alert.acknowledged_at is not None

    # removing a robot preserves its history rows
    assert client.delete("/api/robots/R-02").status_code == 200
    with _db(client) as s:
        assert s.get(m.Robot, "R-02") is None
        assert s.query(m.ActivityLog).filter(m.ActivityLog.robot_id == "R-02").count() >= 1
        assert s.query(m.BatteryHistory).filter(m.BatteryHistory.robot_id == "R-02").count() >= 1


def test_reset_archives_session_and_cancels_open_tasks(client):
    from app import models as m

    task = client.post("/api/tasks", json={"type": "INSPECTION", "pickup_location_id": "inspection-1", "auto_assign": False}).json()
    old_session = client.get("/api/simulation/state").json()["session_id"]
    reset = client.post("/api/simulation/reset", json={"seed": 1234}).json()
    with _db(client) as s:
        old_task = s.get(m.Task, task["id"])
        assert old_task.status == "CANCELLED" and old_task.failure_reason == "SESSION_RESET"
        sessions = s.query(m.SimulationSession).order_by(m.SimulationSession.id).all()
        assert len(sessions) == 2
        assert sessions[0].id == old_session and sessions[0].status == "COMPLETED" and sessions[0].ended_at is not None
        assert sessions[1].id == reset["session_id"] and sessions[1].seed == 1234 and sessions[1].status == "PAUSED"
        settings = s.get(m.SimulationSetting, "engine")
        assert '"seed": 1234' in settings.value


def test_settings_persistence_across_service_restart(tmp_path):
    """Settings written through the API are loaded again when the app restarts."""
    from fastapi.testclient import TestClient

    from app.main import create_app

    db_url = f"sqlite:///{tmp_path / 'restart.db'}"
    _migrate(db_url)
    app = create_app(db_url, tick_interval=0.02)
    with TestClient(app) as client:
        assert client.put("/api/settings", json={"auto_generate": False, "low_battery": 30, "critical_battery": 11}).status_code == 200
        assert client.post("/api/simulation/speed", json={"speed": 2.5}).status_code == 200
    app2 = create_app(db_url, tick_interval=0.02)
    with TestClient(app2) as client2:
        g = client2.get("/api/settings").json()
        assert g["settings"]["auto_generate"] is False
        assert g["settings"]["low_battery"] == 30 and g["settings"]["critical_battery"] == 11
        assert g["speed"] == 2.5
        # robot roster is restored as well
        robots = client2.get("/api/robots").json()
        assert len(robots) == 8
        sessions = client2.get("/api/simulation/sessions").json()
        assert len(sessions) == 2 and sessions[0]["current"] is True


def test_event_persistence_failure_is_contained_and_recovers(client, monkeypatch):
    """A transient database error while persisting an event must never crash the simulation."""
    service = client.app.state.service

    def boom(*args, **kwargs):
        raise RuntimeError("simulated database outage")

    monkeypatch.setattr(service, "_apply_event", boom)
    before = len(service._pending_events)
    service._on_engine_event("ROBOT_IDLE", {"robot_id": "R-01", "robot_name": "Spark-1", "sim_time": 1.0})
    assert len(service._pending_events) == before + 1  # event still queued for broadcast
    monkeypatch.undo()
    # persistence works again afterwards
    from app import models as m

    with _db(client) as s:
        s.query(m.ActivityLog).filter(m.ActivityLog.category == "ROBOT_IDLE").delete()
        s.commit()
    engine = service.engine
    engine.tick(0.1)
    service._on_engine_event("ROBOT_IDLE", {"robot_id": "R-01", "robot_name": "Spark-1", "sim_time": round(engine.sim_time, 2)})
    with _db(client) as s:
        row = s.query(m.ActivityLog).filter(m.ActivityLog.category == "ROBOT_IDLE").order_by(m.ActivityLog.id.desc()).first()
        assert row is not None and "idle" in row.message.lower()


def test_unknown_event_types_are_logged_safely(client):
    from app import models as m

    service = client.app.state.service
    service._on_engine_event("FUTURE_EVENT_TYPE", {"robot_id": "R-01", "sim_time": 1.25, "detail": "x"})
    with _db(client) as s:
        row = s.query(m.ActivityLog).filter(m.ActivityLog.category == "FUTURE_EVENT_TYPE").first()
        assert row is not None
        assert row.robot_id == "R-01"
        assert s.query(m.Alert).filter(m.Alert.sim_time == 1.25).count() == 0


def test_samples_and_logs_are_attributed_to_sessions(client):
    from app import models as m
    from conftest import tick_engine

    tick_engine(client, 2.5)
    client.app.state.service.flush_db()
    session_1 = client.get("/api/simulation/state").json()["session_id"]
    client.post("/api/simulation/reset", json={"seed": 5})
    session_2 = client.get("/api/simulation/state").json()["session_id"]
    tick_engine(client, 2.5)
    client.app.state.service.flush_db()
    with _db(client) as s:
        pos_sessions = {row.session_id for row in s.query(m.RobotPosition).all()}
        assert {session_1, session_2} <= pos_sessions
        assert all(row.robot_type for row in s.query(m.RobotPosition).all())
        batt_sessions = {row.session_id for row in s.query(m.BatteryHistory).all()}
        assert {session_1, session_2} <= batt_sessions
        log_sessions = {row.session_id for row in s.query(m.ActivityLog).all()}
        assert {session_1, session_2} <= log_sessions
        assert s.query(m.ActivityLog).filter(m.ActivityLog.category == "SIM_RESET", m.ActivityLog.session_id == session_2).count() == 1

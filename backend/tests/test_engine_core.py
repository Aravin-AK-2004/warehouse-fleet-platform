"""Core engine tests: robot lifecycle, task execution timing, battery & charging."""
from __future__ import annotations

import math

import pytest

from conftest import assert_no_cell_conflicts, run_until
from app.simulation.models import RobotStatus, TaskStatus


def test_default_fleet_has_four_robot_types(engine_factory):
    eng = engine_factory()
    eng.add_default_fleet()
    assert len(eng.robots) == 8
    types = [r.type for r in eng.robots.values()]
    for robot_type in ("cleaning", "picking", "transport", "inspection"):
        assert types.count(robot_type) == 2
    cells = [r.cell for r in eng.robots.values()]
    assert len(set(cells)) == 8
    for r in eng.robots.values():
        assert r.status == RobotStatus.IDLE
        assert r.id.startswith("R-")
        assert r.capabilities
        assert eng.coordinator.owner(r.cell) == r.id
    assert_no_cell_conflicts(eng)


def test_add_robot_validation(engine_factory):
    eng = engine_factory()
    r = eng.add_robot("cleaning", cell=(5, 12), battery=88)
    assert r.type == "cleaning" and r.capabilities == ["clean"] and r.battery == 88
    assert r.name == "Spark-1"
    with pytest.raises(ValueError):
        eng.add_robot("teleporter")
    with pytest.raises(ValueError):
        eng.add_robot("cleaning", robot_id=r.id)
    with pytest.raises(ValueError):
        eng.add_robot("cleaning", cell=(5, 12))  # occupied
    with pytest.raises(ValueError):
        eng.add_robot("cleaning", cell=(1, 2))  # shelf cell
    with pytest.raises(ValueError):
        eng.add_robot("cleaning", cell=(6, 13))  # static obstacle


def test_task_lifecycle_timing_and_execution(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("picking", robot_id="R-01", cell=(8, 1), battery=95)
    task = eng.create_task("PICKING", "pickup-1", "destination-1", estimated_duration=6.0)
    assert task.status == TaskStatus.ASSIGNED
    assert task.assigned_robot_id == "R-01"
    assert task.assigned_sim_time == 0.0
    assert robot.status == RobotStatus.MOVING and robot.phase == "to_pickup"
    assert robot.path == [(8, 0)]

    # travel to pickup (1 cell at speed 1.3 ≈ 0.77s)
    assert run_until(eng, lambda: task.status == TaskStatus.IN_PROGRESS, max_seconds=5)
    assert robot.status == RobotStatus.EXECUTING and robot.phase == "pickup_dwell"
    assert robot.phase_timer == pytest.approx(1.5, abs=0.2)
    assert task.started_sim_time is not None
    # a robot must NOT complete a task instantly upon arrival
    assert task.status == TaskStatus.IN_PROGRESS

    # dwell finishes -> robot drives to the destination
    assert run_until(eng, lambda: robot.phase == "to_destination", max_seconds=5)
    assert robot.status == RobotStatus.MOVING

    # arrives at destination and begins timed work; progress grows gradually
    assert run_until(eng, lambda: robot.phase == "main_work", max_seconds=15)
    work_started_at = eng.sim_time
    assert robot.status == RobotStatus.EXECUTING
    assert task.status == TaskStatus.IN_PROGRESS
    eng.tick(0.1)
    assert 0 < task.progress < 1
    assert task.status == TaskStatus.IN_PROGRESS

    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=15)
    work_elapsed = task.completed_sim_time - work_started_at
    assert work_elapsed >= 6.0 - 0.25  # execution really took ~estimated_duration
    assert task.progress == 1.0
    assert task.completed_sim_time is not None
    assert task.completion_time == pytest.approx(eng.sim_time, abs=0.2)
    assert task.completion_time > 6.0 + 1.5  # travel + dwell + work
    assert robot.tasks_completed == 1
    assert robot.task_id is None and robot.workload == 0.0
    # after finishing on a station the robot drives to a free floor cell before going IDLE
    assert run_until(eng, lambda: robot.status == RobotStatus.IDLE, max_seconds=15)
    assert robot.cell not in eng.warehouse.location_at


def test_clean_task_with_same_pickup_and_destination_runs_work_in_place(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("cleaning", robot_id="R-01", cell=(18, 12), battery=95)
    task = eng.create_task("CLEANING", "cleaning-1", None, estimated_duration=4.0)
    assert task.destination_id == "cleaning-1"
    assert run_until(eng, lambda: task.status == TaskStatus.IN_PROGRESS, max_seconds=10)
    assert robot.phase == "main_work" and robot.status == RobotStatus.EXECUTING
    assert task.status == TaskStatus.IN_PROGRESS
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=10)
    assert robot.tasks_completed == 1


def test_robot_status_progression_and_workload(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("inspection", robot_id="R-07", cell=(13, 11), battery=95)
    task = eng.create_task("INSPECTION", "inspection-1", None, estimated_duration=3.0)
    assert robot.workload == 1.0
    seen = {robot.status}
    for _ in range(200):
        eng.tick(0.05)
        seen.add(robot.status)
        if task.status == TaskStatus.COMPLETED:
            break
    assert RobotStatus.MOVING in seen
    assert RobotStatus.EXECUTING in seen
    assert task.status == TaskStatus.COMPLETED
    assert robot.workload == 0.0
    assert run_until(eng, lambda: robot.status == RobotStatus.IDLE, max_seconds=2)


def test_battery_decreases_during_movement_and_execution(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("transport", robot_id="R-01", cell=(0, 10), battery=98)
    task = eng.create_task("TRANSPORT", "loading-1", "unloading-1", estimated_duration=5.0)
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=60)
    assert robot.battery < 98
    assert robot.battery_consumed > 0
    assert robot.battery == pytest.approx(98 - robot.battery_consumed, abs=0.05)
    assert robot.distance_travelled > 5
    assert robot.est_operating_time() < 98 / (robot.battery_per_cell * robot.speed + 0.05)


def test_cancel_task_releases_robot(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("picking", robot_id="R-01", cell=(8, 4), battery=95)
    task = eng.create_task("PICKING", "pickup-1", "destination-1")
    assert run_until(eng, lambda: eng.sim_time >= 1.0, max_seconds=3)
    ok, msg = eng.cancel_task(task.id)
    assert ok is True and "cancelled" in msg
    assert task.status == TaskStatus.CANCELLED
    assert robot.task_id is None and robot.workload == 0.0
    assert run_until(eng, lambda: robot.status == RobotStatus.IDLE, max_seconds=5)
    ok, msg = eng.cancel_task(task.id)
    assert ok is False and "CANCELLED" in msg
    ok, msg = eng.cancel_task("T-9999")
    assert ok is False and "not found" in msg.lower()


def test_remove_robot_reassigns_its_task(engine_factory):
    eng = engine_factory()
    r1 = eng.add_robot("cleaning", robot_id="R-01", cell=(17, 12), battery=95)
    r2 = eng.add_robot("cleaning", robot_id="R-02", cell=(1, 12), battery=95)
    task = eng.create_task("CLEANING", "cleaning-1", None, estimated_duration=4.0)
    assert task.assigned_robot_id == "R-01"
    old_cell = r1.cell
    eng.remove_robot("R-01")
    assert "R-01" not in eng.robots
    assert eng.coordinator.owner(old_cell) is None
    assert task.assigned_robot_id == "R-02"
    assert task.reassign_count == 1
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=60)
    with pytest.raises(KeyError):
        eng.remove_robot("R-99")


def test_low_battery_triggers_drive_to_charger_charge_and_leave(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("cleaning", robot_id="R-01", battery=24.9)
    assert robot.charging_intent is True
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    max_step = 0.0
    charging_seen = False
    charger_cell = None
    for _ in range(2000):
        prev = (robot.x, robot.y)
        eng.tick(0.1)
        max_step = max(max_step, math.hypot(robot.x - prev[0], robot.y - prev[1]))
        assert_no_cell_conflicts(eng)
        if robot.status == RobotStatus.CHARGING:
            charging_seen = True
            charger_cell = robot.cell
            loc = eng.warehouse.location_at.get(robot.cell)
            assert loc is not None and loc.kind == "charging"
        if charging_seen and robot.status == RobotStatus.IDLE and robot.battery >= 95:
            break
    # never teleported: max per-tick displacement equals speed * dt
    assert max_step <= robot.speed * 0.1 + 1e-6
    assert charging_seen is True
    assert robot.status == RobotStatus.IDLE
    assert robot.battery > 92  # charged to >= 95 then drove off the station (small drain)
    completed_evt = next(p for t, p in events if t == "ROBOT_CHARGING_COMPLETED")
    assert completed_evt["battery"] >= 95
    assert robot.charging_time > 10
    assert robot.distance_travelled > 5
    assert eng.warehouse.location_at.get(robot.cell) is None  # left the station for free floor
    names = [t for t, _ in events]
    assert "ROBOT_CHARGING_DISPATCHED" in names
    assert "ROBOT_CHARGING_STARTED" in names
    assert "ROBOT_CHARGING_COMPLETED" in names
    started = next(p for t, p in events if t == "ROBOT_CHARGING_STARTED")
    assert started["cell"] == list(charger_cell)


def test_low_battery_threshold_alert_emitted_once_on_crossing(engine_factory):
    eng = engine_factory(low_battery=25.0)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    robot = eng.add_robot("picking", robot_id="R-01", cell=(8, 1), battery=25.1)
    task = eng.create_task("PICKING", "pickup-1", "destination-1", estimated_duration=2.0)
    assert task.assigned_robot_id == "R-01"
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=30)
    low_events = [p for t, p in events if t == "ROBOT_LOW_BATTERY"]
    assert len(low_events) == 1
    assert low_events[0]["robot_id"] == "R-01"
    assert low_events[0]["battery"] <= 25.0
    # after finishing the task the low-battery robot heads off to charge
    assert robot.charging_intent is True
    assert run_until(eng, lambda: robot.status == RobotStatus.CHARGING, max_seconds=30)


def test_critical_battery_aborts_task_preserves_it_and_charges(engine_factory):
    # reserve_margin=0 lets a 26% robot accept a long task; it then drains to 10% while working
    eng = engine_factory(reserve_margin=0.0)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    robot = eng.add_robot("picking", robot_id="R-01", cell=(8, 0), battery=26.0)  # starts at pickup-1
    task = eng.create_task("PICKING", "pickup-1", "destination-1", estimated_duration=100.0)
    assert task.assigned_robot_id == "R-01"
    assert task.status == TaskStatus.IN_PROGRESS  # already at pickup, work begins immediately
    aborted = False
    for _ in range(1600):
        prev = (robot.x, robot.y)
        eng.tick(0.1)
        assert math.hypot(robot.x - prev[0], robot.y - prev[1]) <= robot.speed * 0.1 + 1e-6
        if task.status == TaskStatus.PENDING:
            aborted = True
            break
    assert aborted is True
    assert task.reassign_count == 1
    assert task.assigned_robot_id is None
    assert task.failure_reason is None  # preserved, not failed
    assert 0 < task.work_done < task.estimated_duration  # partial work kept
    assert robot.task_id is None
    reassigned = [p for t, p in events if t == "TASK_REASSIGNED"]
    assert reassigned and reassigned[0]["reason"] == "CRITICAL_BATTERY"
    assert any(t == "ROBOT_CRITICAL_BATTERY" for t, _ in events)
    assert robot.charging_intent is True
    # robot drives to a charger and recharges (no teleport)
    assert run_until(eng, lambda: robot.status == RobotStatus.CHARGING, max_seconds=40)
    assert run_until(eng, lambda: any(t == "ROBOT_CHARGING_COMPLETED" for t, _ in events), max_seconds=60)
    completed = next(p for t, p in events if t == "ROBOT_CHARGING_COMPLETED")
    assert completed["battery"] >= 95
    for _ in range(40):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
    # once recharged the robot is available again (and may pick up the preserved task)
    assert robot.status != RobotStatus.FAILED
    assert robot.battery > 80


def test_battery_depletion_causes_robot_failure(engine_factory):
    eng = engine_factory()
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    robot = eng.add_robot("picking", robot_id="R-01", cell=(8, 4), battery=0.4)
    for _ in range(200):
        eng.tick(0.1)
        if robot.status == RobotStatus.FAILED:
            break
    assert robot.status == RobotStatus.FAILED
    failed = [p for t, p in events if t == "ROBOT_FAILED"]
    assert failed and "depleted" in failed[0]["reason"].lower()
    assert robot.battery == 0.0


def test_auto_task_generation_is_seeded(engine_factory):
    def build(seed):
        eng = engine_factory(seed=seed, auto_generate=True, auto_generate_interval=5.0)
        eng.add_default_fleet()
        return eng

    a, b = build(5), build(5)
    for _ in range(160):  # 16 simulated seconds -> tasks at t=5,10,15
        a.tick(0.1)
        b.tick(0.1)
    assert len(a.tasks) == 3
    assert a.stats["tasks_generated"] == 3
    assert [(t.id, t.type, t.pickup_id, t.destination_id, t.priority) for t in a.tasks.values()] == [
        (t.id, t.type, t.pickup_id, t.destination_id, t.priority) for t in b.tasks.values()
    ]
    for task in a.tasks.values():
        assert 1 <= task.priority <= 5
        assert task.type in ("CLEANING", "PICKING", "TRANSPORT", "INSPECTION")


def test_remove_robot_without_task_and_add_back(engine_factory):
    eng = engine_factory()
    r1 = eng.add_robot("transport", robot_id="R-01", cell=(5, 12))
    eng.remove_robot("R-01")
    assert len(eng.robots) == 0
    eng.tick(0.5)  # no robots: must not crash
    r2 = eng.add_robot("transport")
    assert r2.id == "R-02"  # ids are monotonic and never reused
    assert r2.cell not in eng.warehouse.static_blocked


def test_snapshot_contains_expected_fields(engine_factory):
    eng = engine_factory()
    eng.add_default_fleet()
    eng.create_task("CLEANING", "cleaning-1", None)
    snap = eng.snapshot()
    assert set(["sim_time", "tick", "seed", "robots", "tasks", "stats", "obstacles", "settings"]).issubset(snap)
    assert len(snap["robots"]) == 8 and len(snap["tasks"]) == 1
    robot = snap["robots"][0]
    for key in ("id", "name", "type", "status", "battery", "x", "y", "path", "capabilities", "est_operating_time"):
        assert key in robot

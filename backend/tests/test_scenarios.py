"""End-to-end demonstration scenarios required by the specification + determinism."""
from __future__ import annotations

import math

from conftest import assert_no_cell_conflicts, run_until
from app.simulation.models import RobotStatus, TaskStatus


def _scenario_seed_run(seed: int) -> dict:
    from app.simulation.engine import SimulationEngine
    from app.simulation.models import EngineSettings
    from app.simulation.warehouse import WarehouseMap

    settings = EngineSettings(auto_generate=True, auto_generate_interval=7.0, seed=seed)
    eng = SimulationEngine(WarehouseMap(), settings=settings, seed=seed)
    eng.add_default_fleet()
    eng.generate_sample_tasks(3)
    for _ in range(450):  # 45 simulated seconds
        eng.tick(0.1)
    return eng.snapshot()


def test_scenario_1_multiple_robots_executing_different_tasks_simultaneously(engine_factory):
    eng = engine_factory(seed=1)
    eng.add_default_fleet()
    tasks = [
        eng.create_task("CLEANING", "cleaning-1", None, priority=3),
        eng.create_task("PICKING", "pickup-1", "destination-1", priority=4),
        eng.create_task("TRANSPORT", "loading-1", "unloading-1", priority=2),
        eng.create_task("INSPECTION", "inspection-1", None, priority=5),
    ]
    robots = {t.assigned_robot_id for t in tasks}
    assert len(robots) == 4
    assert {eng.robots[r].type for r in robots} == {"cleaning", "picking", "transport", "inspection"}
    assert all(t.status == TaskStatus.ASSIGNED for t in tasks)
    max_simultaneous_active = 0
    for _ in range(1200):
        eng.tick(0.05)
        assert_no_cell_conflicts(eng)
        active = sum(1 for r in eng.robots.values() if r.status in (RobotStatus.MOVING, RobotStatus.EXECUTING))
        max_simultaneous_active = max(max_simultaneous_active, active)
        if all(t.status == TaskStatus.COMPLETED for t in tasks):
            break
    assert max_simultaneous_active >= 4
    assert all(t.status == TaskStatus.COMPLETED for t in tasks)
    assert all(eng.robots[t.assigned_robot_id].tasks_completed == 1 for t in tasks)


def test_scenario_2_low_battery_causes_visit_to_charging_station(engine_factory):
    eng = engine_factory(seed=2)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    robot = eng.add_robot("transport", robot_id="R-05", cell=(10, 4), battery=24.5)
    assert robot.charging_intent
    assert run_until(eng, lambda: robot.status == RobotStatus.CHARGING, max_seconds=60)
    charger_loc = eng.warehouse.location_at[robot.cell]
    assert charger_loc.kind == "charging"
    charging_start = next(p for t, p in events if t == "ROBOT_CHARGING_STARTED")
    assert charging_start["station_id"] == charger_loc.id
    assert robot.battery < 25  # charging starts from the real (low) battery level, no instant fill
    assert run_until(eng, lambda: any(t == "ROBOT_CHARGING_COMPLETED" for t, _ in events), max_seconds=60)
    completed_evt = next(p for t, p in events if t == "ROBOT_CHARGING_COMPLETED")
    assert completed_evt["battery"] >= 95
    assert run_until(eng, lambda: robot.status == RobotStatus.IDLE, max_seconds=10)
    assert robot.tasks_completed == 0
    assert robot.battery > 90
    assert robot.distance_travelled >= 3


def test_scenario_3_two_robots_approaching_same_narrow_pathway(engine_factory, corridor_warehouse):
    eng = engine_factory(warehouse_map=corridor_warehouse, seed=3)
    eng.add_robot("picking", robot_id="R-01", cell=(1, 1), battery=95)
    eng.add_robot("picking", robot_id="R-02", cell=(5, 4), battery=95)
    t1 = eng.create_task("PICKING", "pickup-1", "destination-2", priority=3, estimated_duration=1.0)
    t2 = eng.create_task("PICKING", "pickup-2", "destination-1", priority=3, estimated_duration=1.0)
    conflict_times = []
    orig_on_event = eng.on_event
    eng.on_event = lambda t, p: (conflict_times.append(t) if t == "COLLISION_CONFLICT" else None)
    for _ in range(1000):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
        if t1.status == TaskStatus.COMPLETED and t2.status == TaskStatus.COMPLETED:
            break
    assert t1.status == TaskStatus.COMPLETED and t2.status == TaskStatus.COMPLETED
    assert "COLLISION_CONFLICT" in conflict_times
    assert eng.build_stats()["collisions_avoided"] >= 1


def test_scenario_4_robot_fails_during_task_execution(engine_factory):
    eng = engine_factory(seed=4)
    eng.add_default_fleet()
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    task = eng.create_task("PICKING", "pickup-1", "destination-1", priority=4, estimated_duration=5.0)
    robot = eng.robots[task.assigned_robot_id]
    assert robot.type == "picking"
    # in progress and driving from the pickup station to the destination
    assert run_until(eng, lambda: task.status == TaskStatus.IN_PROGRESS and robot.phase == "to_destination", max_seconds=30)
    for _ in range(8):
        eng.tick(0.1)
    assert robot.status == RobotStatus.MOVING and task.status == TaskStatus.IN_PROGRESS
    eng.trigger_failure(robot.id)
    assert robot.status == RobotStatus.FAILED
    assert any(t == "ROBOT_FAILED" for t, _ in events)
    for _ in range(15):
        eng.tick(0.1)
    fixed_pos = (robot.x, robot.y)
    for _ in range(10):
        eng.tick(0.1)
    assert (robot.x, robot.y) == fixed_pos  # failed robot stopped moving in place
    assert task.status != TaskStatus.FAILED
    assert task.assigned_robot_id is not None and task.assigned_robot_id != robot.id
    assert task.reassign_count == 1
    assert task.assigned_robot_id != robot.id


def test_scenario_5_automatic_reassignment_of_interrupted_task(engine_factory):
    eng = engine_factory(seed=5)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    eng.add_robot("transport", robot_id="R-01", cell=(3, 11), battery=92)
    eng.add_robot("transport", robot_id="R-02", cell=(20, 12), battery=92)
    task = eng.create_task("TRANSPORT", "loading-1", "unloading-1", priority=5, estimated_duration=5.0)
    original = task.assigned_robot_id
    assert original == "R-01"
    for _ in range(15):
        eng.tick(0.1)
    # interrupt with a critical battery condition while the task is underway
    eng.robots["R-01"].battery = 10.5
    assert run_until(eng, lambda: task.reassign_count == 1, max_seconds=30)
    assert task.assigned_robot_id == "R-02"
    assert task.status in (TaskStatus.ASSIGNED, TaskStatus.IN_PROGRESS)
    reassigned = [p for t, p in events if t == "TASK_REASSIGNED"]
    assert reassigned and reassigned[0]["from_robot_id"] == "R-01"
    assert any(t == "TASK_ASSIGNED" and p["robot_id"] == "R-02" for t, p in events)
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=120)
    assert task.assigned_robot_id == "R-02"
    assert eng.robots["R-02"].tasks_completed == 1
    # the interrupted robot went charging rather than being discarded
    assert run_until(eng, lambda: eng.robots["R-01"].battery >= 90, max_seconds=120)


def test_scenario_6_blocked_route_causes_path_recalculation(engine_factory):
    eng = engine_factory(seed=6)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    robot = eng.add_robot("transport", robot_id="R-01", cell=(2, 7), battery=95)
    task = eng.create_task("TRANSPORT", "loading-1", "unloading-1", estimated_duration=3.0)
    for _ in range(10):
        eng.tick(0.1)
    # place a dynamic obstacle ahead on the robot's chosen route
    future = [c for c in robot.path[1:] if eng.coordinator.owner(c) is None]
    assert future
    obstacle = future[0]
    original_goal = robot.path[-1]
    eng.add_obstacle(*obstacle)
    recalcs = []
    for _ in range(1200):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
        if task.status == TaskStatus.COMPLETED:
            break
    recalcs = [p for t, p in events if t == "ROUTE_RECALCULATED" and p["reason"] == "PATH_BLOCKED"]
    assert recalcs, "blocked route should trigger A* recalculation"
    assert obstacle not in robot.path
    assert task.status == TaskStatus.COMPLETED
    assert task.assigned_robot_id == "R-01"
    assert eng.build_stats()["routes_recalculated"] >= 1


def test_simulation_is_reproducible_with_same_seed():
    a = _scenario_seed_run(123)
    b = _scenario_seed_run(123)
    # strip timestamps/purely transient parts: snapshot() is deterministic by construction
    assert a == b


def test_different_seed_changes_outcome():
    a = _scenario_seed_run(123)
    b = _scenario_seed_run(999)
    assert a["robots"] != b["robots"] or a["tasks"] != b["tasks"]

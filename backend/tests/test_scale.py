"""Scale tests with 10, 20 and 50 robots: coordination invariants, completion, performance."""
from __future__ import annotations

import json
import time

import pytest

from conftest import assert_no_cell_conflicts
from app.simulation.engine import SimulationEngine
from app.simulation.models import EngineSettings, RobotStatus, TaskStatus

TYPES = ["cleaning", "picking", "transport", "inspection"]


def _build_fleet(engine_factory, n: int, tasks: int, seed: int, **settings):
    eng = engine_factory(seed=seed, **settings)
    for i in range(n):
        eng.add_robot(TYPES[i % len(TYPES)], cell=None, battery=90)
    eng.generate_sample_tasks(tasks)
    return eng


def _run_fleet(eng: SimulationEngine, max_seconds: float = 1200.0, dt: float = 0.1):
    worst_wait = 0.0
    stuck_since: dict[str, float] = {}
    for i in range(int(max_seconds / dt)):
        eng.tick(dt)
        if i % 25 == 0:
            assert_no_cell_conflicts(eng)
        for robot in eng.robots.values():
            assert 0.0 <= robot.battery <= 100.0001
            if robot.status == RobotStatus.WAITING and robot.blocked_time > 0.5:
                stuck_since.setdefault(robot.id, eng.sim_time)
                worst_wait = max(worst_wait, eng.sim_time - stuck_since[robot.id])
            else:
                stuck_since.pop(robot.id, None)
        if all(t.status in TaskStatus.TERMINAL for t in eng.tasks.values()):
            break
    assert_no_cell_conflicts(eng)
    return worst_wait


@pytest.mark.parametrize("n,tasks", [(10, 14), (20, 18), (50, 20)])
def test_fleet_scale_completes_all_tasks_without_deadlock(engine_factory, n, tasks):
    eng = _build_fleet(engine_factory, n=n, tasks=tasks, seed=11)
    # spawn placement must never put robots on stations/zones
    for robot in eng.robots.values():
        assert robot.cell not in eng.warehouse.location_at, f"{robot.id} spawned on a station cell"
    worst_wait = _run_fleet(eng, max_seconds=1200.0)
    stats = eng.build_stats()
    assert stats["total_robots"] == n
    assert stats["completed_tasks"] == tasks, [(t.id, t.status) for t in eng.tasks.values() if t.status != "COMPLETED"]
    assert stats["failed_tasks"] == 0
    assert stats["deadlocks_detected"] == 0
    assert worst_wait <= eng.settings.deadlock_timeout + 8.0, f"robot waited {worst_wait:.1f}s"
    assert stats["collisions_avoided"] >= 1


def test_50_robots_scale_metrics_and_performance(engine_factory):
    eng = _build_fleet(engine_factory, n=50, tasks=24, seed=23)
    ticks = 1500  # 150 simulated seconds
    t0 = time.perf_counter()
    max_tick = 0.0
    for i in range(ticks):
        ts = time.perf_counter()
        eng.tick(0.1)
        max_tick = max(max_tick, time.perf_counter() - ts)
        if i % 50 == 0:
            assert_no_cell_conflicts(eng)
    wall = time.perf_counter() - t0
    avg_ms = wall / ticks * 1000.0
    snapshot_kb = len(json.dumps(eng.snapshot())) / 1024.0
    stats = eng.build_stats()
    # Performance budgets for a local, single-process simulation loop (20 Hz = 50 ms/frame).
    assert avg_ms < 8.0, f"average tick too slow: {avg_ms:.2f} ms"
    assert max_tick < 0.25, f"worst single tick too slow: {max_tick * 1000:.1f} ms"
    assert snapshot_kb < 150.0, f"snapshot too large: {snapshot_kb:.1f} KB"
    # Work must be flowing: a good share of the 24 tasks completed within 150 simulated seconds.
    assert stats["completed_tasks"] >= 5
    assert stats["deadlocks_detected"] == 0


def test_50_robots_with_higher_station_capacity_complete(engine_factory):
    eng = _build_fleet(engine_factory, n=50, tasks=16, seed=42, station_capacity=2)
    worst_wait = _run_fleet(eng, max_seconds=1500.0)
    stats = eng.build_stats()
    assert stats["completed_tasks"] == 16
    assert stats["deadlocks_detected"] == 0
    assert worst_wait <= eng.settings.deadlock_timeout * 4 + 10.0


def test_station_slot_capacity_queues_extra_tasks(engine_factory):
    eng = engine_factory()
    for i, cell in enumerate([(1, 12), (3, 12), (4, 12)]):
        eng.add_robot("cleaning", robot_id=f"R-0{i+1}", cell=cell, battery=95)
    t1 = eng.create_task("CLEANING", "cleaning-1", None, auto_assign=False)
    t2 = eng.create_task("CLEANING", "cleaning-1", None, auto_assign=False)
    assert eng.assign_task(t1.id, "R-01")[0] is True
    # station slot is full: automatic allocation leaves the second task queued
    preview = eng.allocation_preview(t2.id)
    assert preview["station_available"] is False
    assert preview["best_robot_id"] is None
    assert "station slot busy" in preview["rejected"]["R-02"]
    assert eng.assign_task(t2.id)[0] is False
    assert t2.status == TaskStatus.PENDING
    # once the first task completes the slot frees and the queued task is assigned automatically
    for _ in range(1200):
        eng.tick(0.1)
        if t2.status == TaskStatus.COMPLETED:
            break
    assert t1.status == TaskStatus.COMPLETED
    assert t2.status == TaskStatus.COMPLETED
    assert eng.build_stats()["deadlocks_detected"] == 0


def test_weighted_astar_prefers_routes_around_parked_robots(engine_factory):
    eng = engine_factory()
    eng.add_robot("picking", robot_id="R-01", cell=(1, 1), battery=95)
    eng.add_robot("picking", robot_id="R-02", cell=(3, 1), battery=95)  # idle robot directly ahead
    task = eng.create_task("PICKING", "pickup-1", "destination-1", auto_assign=False)
    eng.assign_task(task.id, "R-01")
    # R-01's route to pickup-1 (8,0) should avoid stepping through the parked robot at (3,1)
    # if a reasonable detour exists (row 0 is open and 1 extra step away).
    assert (3, 1) not in eng.robots["R-01"].path

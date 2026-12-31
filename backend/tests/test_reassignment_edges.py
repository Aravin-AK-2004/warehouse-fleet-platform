"""Task reassignment edge-case regression tests."""
from __future__ import annotations

import pytest

from conftest import assert_no_cell_conflicts, run_until
from app.simulation.models import RobotStatus, TaskStatus


def test_failure_at_pickup_dwell_keeps_task_pending_until_robot_recovers(engine_factory):
    eng = engine_factory()
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    r1 = eng.add_robot("picking", robot_id="R-01", cell=(8, 1), battery=95)
    r2 = eng.add_robot("picking", robot_id="R-02", cell=(5, 1), battery=95)
    task = eng.create_task("PICKING", "pickup-1", "destination-1", estimated_duration=2.0)
    assert task.assigned_robot_id == "R-01"
    assert run_until(eng, lambda: r1.phase == "pickup_dwell", max_seconds=10)
    assert task.status == TaskStatus.IN_PROGRESS
    # failure while standing on the pickup station blocks that station cell for R-02
    eng.trigger_failure("R-01")
    assert r1.status == RobotStatus.FAILED
    assert task.status == TaskStatus.PENDING
    assert task.assigned_robot_id is None
    assert task.reassign_count == 1
    for _ in range(40):
        eng.tick(0.1)
    assert task.status == TaskStatus.PENDING  # preserved, not silently discarded
    assert r2.task_id is None
    # recovering the robot frees the pickup station and the task resumes
    eng.recover_robot("R-01")
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=60)
    assert task.reassign_count == 1
    assert eng.build_stats()["deadlocks_detected"] == 0
    assert_no_cell_conflicts(eng)


def test_sequential_robot_failures_reassign_through_remaining_robots(engine_factory):
    eng = engine_factory()
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    for i, cell in enumerate([(7, 1), (5, 1), (23, 12)]):
        eng.add_robot("picking", robot_id=f"R-0{i+1}", cell=cell, battery=95)
    task = eng.create_task("PICKING", "pickup-1", "destination-1", estimated_duration=2.0)
    first = task.assigned_robot_id
    assert first is not None
    for _ in range(5):
        eng.tick(0.1)
    eng.trigger_failure(first)
    second = task.assigned_robot_id
    assert second is not None and second != first
    assert task.reassign_count == 1
    for _ in range(5):
        eng.tick(0.1)
    eng.trigger_failure(second)
    third = task.assigned_robot_id
    assert third is not None and third not in (first, second)
    assert task.reassign_count == 2
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=120)
    assert task.assigned_robot_id == third
    assert eng.robots[third].tasks_completed == 1
    reassigned_events = [p for t, p in events if t == "TASK_REASSIGNED"]
    assert [p["from_robot_id"] for p in reassigned_events] == [first, second]
    assigned_to = [p["robot_id"] for t, p in events if t == "TASK_ASSIGNED" and p.get("task_id") == task.id]
    assert assigned_to == [first, second, third]
    assert eng.build_stats()["deadlocks_detected"] == 0
    assert_no_cell_conflicts(eng)


def test_failure_of_robot_doing_work_does_not_lose_partial_progress(engine_factory):
    eng = engine_factory()
    eng.add_robot("inspection", robot_id="R-01", cell=(13, 12), battery=95)
    eng.add_robot("inspection", robot_id="R-02", cell=(20, 12), battery=95)
    task = eng.create_task("INSPECTION", "inspection-1", None, estimated_duration=10.0)
    robot = eng.robots[task.assigned_robot_id]
    assert run_until(eng, lambda: robot.phase == "main_work" and task.work_done >= 2.0, max_seconds=60)
    progress_before = task.work_done
    eng.trigger_failure(robot.id)
    assert task.status == TaskStatus.PENDING
    assert task.work_done == progress_before  # partial work preserved for the replacement
    # the failed robot occupies the inspection station itself, so no other robot can reach it
    for _ in range(30):
        eng.tick(0.1)
    assert task.status == TaskStatus.PENDING
    # once recovered, the station frees up and the task finishes the remaining work (not from 0)
    eng.recover_robot(robot.id)
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=120)
    assert task.reassign_count == 1
    assert task.work_done == pytest.approx(task.estimated_duration, abs=1e-6)

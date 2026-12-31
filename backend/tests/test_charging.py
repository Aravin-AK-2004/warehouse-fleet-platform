"""Battery-aware scheduling and charging behaviour regression tests."""
from __future__ import annotations

import math

from conftest import assert_no_cell_conflicts
from app.simulation.models import RobotStatus, TaskStatus
from app.simulation.warehouse import WarehouseMap

SINGLE_CHARGER_LAYOUT = [
    ".C........",
    ".########.",
    "..........",
    ".########.",
    "..........",
]


def _single_charger_map() -> WarehouseMap:
    return WarehouseMap(layout=SINGLE_CHARGER_LAYOUT, extra_locations=[])


def test_low_battery_robot_is_skipped_and_healthy_robot_takes_task(engine_factory):
    eng = engine_factory()
    low = eng.add_robot("cleaning", robot_id="R-01", cell=(1, 12), battery=20)
    healthy = eng.add_robot("cleaning", robot_id="R-02", cell=(3, 12), battery=95)
    assert low.charging_intent is True and healthy.charging_intent is False
    task = eng.create_task("CLEANING", "cleaning-1", None, estimated_duration=2.0)
    assert task.assigned_robot_id == "R-02"
    preview = eng.allocation_preview(eng.create_task("CLEANING", "cleaning-2", None, auto_assign=False).id)
    assert "charging" in preview["rejected"]["R-01"] or "already assigned" in preview["rejected"]["R-01"]
    # the low-battery robot heads for a charger and never moves above the speed limit (no teleport)
    max_step = 0.0
    for _ in range(2000):
        prev = (low.x, low.y)
        eng.tick(0.1)
        max_step = max(max_step, math.hypot(low.x - prev[0], low.y - prev[1]))
        if low.status == RobotStatus.CHARGING and low.battery >= 80:
            break
    assert max_step <= low.speed * 0.1 + 1e-6
    assert low.charging_time > 0 or low.status == RobotStatus.CHARGING
    assert low.tasks_completed == 0


def test_single_charger_contention_serialises_robots(engine_factory):
    wh = _single_charger_map()
    eng = engine_factory(warehouse_map=wh, seed=5)
    r1 = eng.add_robot("cleaning", robot_id="R-01", cell=(6, 4), battery=24.0)
    r2 = eng.add_robot("cleaning", robot_id="R-02", cell=(7, 4), battery=24.5)
    charger_cell = (1, 0)
    charger_occupants: set[str] = set()
    both_charged = False
    for _ in range(4000):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
        assert eng.coordinator.owner(charger_cell) in (None, r1.id, r2.id)
        # at most one robot may physically stand on / traverse the charger cell at a time
        on_charger = {r.id for r in eng.robots.values() if r.cell == charger_cell or r.target_cell == charger_cell}
        assert len(on_charger) <= 1, f"two robots on single charger: {on_charger}"
        if r1.status == RobotStatus.IDLE and r2.status == RobotStatus.IDLE and r1.battery > 85 and r2.battery > 85:
            both_charged = True
            break
    assert both_charged, (r1.status, r1.battery, r2.status, r2.battery)
    stats = eng.build_stats()
    assert stats["charging_sessions"] == 2  # each robot charged exactly once, sequentially
    assert stats["deadlocks_detected"] == 0
    for r in (r1, r2):
        assert r.cell != charger_cell  # chargers are released after charging
        assert r.charging_time > 5


def test_failed_robot_releases_charger_claim_for_waiting_robot(engine_factory):
    wh = _single_charger_map()
    eng = engine_factory(warehouse_map=wh, seed=6)
    r1 = eng.add_robot("cleaning", robot_id="R-01", cell=(7, 4), battery=22.0)
    r2 = eng.add_robot("cleaning", robot_id="R-02", cell=(1, 4), battery=22.5)
    for _ in range(15):
        eng.tick(0.1)
    # one robot owns the charger claim; the other waits
    owners = [r for r in (r1, r2) if (1, 0) in eng.coordinator.cells_of(r.id)]
    assert len(owners) == 1
    owner, waiter = (r1, r2) if owners[0] is r1 else (r2, r1)
    eng.trigger_failure(owner.id)
    assert owner.status == RobotStatus.FAILED
    # the claim must have been released so the waiting robot can charge
    for _ in range(4000):
        eng.tick(0.1)
        if waiter.status == RobotStatus.IDLE and waiter.battery > 85:
            break
    assert waiter.battery > 85
    assert waiter.charging_time > 5
    assert eng.build_stats()["deadlocks_detected"] == 0
    # recovery puts the failed robot back into service and it charges too
    eng.recover_robot(owner.id)
    assert owner.status in (RobotStatus.IDLE, RobotStatus.MOVING, RobotStatus.CHARGING)
    for _ in range(4000):
        eng.tick(0.1)
        if owner.battery > 85 and owner.status == RobotStatus.IDLE:
            break
    assert owner.battery > 85
    assert owner.status == RobotStatus.IDLE
    assert eng.build_stats()["charging_sessions"] == 2


def test_critical_battery_robot_partially_completed_pending_task_resumes(engine_factory):
    eng = engine_factory(reserve_margin=0.0)
    eng.add_robot("picking", robot_id="R-01", cell=(8, 0), battery=26.0)
    task = eng.create_task("PICKING", "pickup-1", "destination-1", estimated_duration=100.0)
    assert task.assigned_robot_id == "R-01"
    for _ in range(1600):
        eng.tick(0.1)
        if task.status == TaskStatus.PENDING:
            break
    assert task.status == TaskStatus.PENDING
    assert 0 < task.work_done < task.estimated_duration
    preserved = task.work_done
    # after recharging the robot finishes the remaining work instead of restarting from zero
    for _ in range(5000):
        eng.tick(0.1)
        if task.status == TaskStatus.COMPLETED:
            break
    assert task.status == TaskStatus.COMPLETED
    assert abs(task.remaining_work) < 1e-6
    assert task.reassign_count == 1
    assert preserved > 0
    assert eng.build_stats()["completed_tasks"] == 1

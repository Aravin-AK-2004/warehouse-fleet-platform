"""Deadlock / livelock regression tests: watchdog pull-over, ring cycles, boxed-in robots."""
from __future__ import annotations

from conftest import assert_no_cell_conflicts
from app.simulation.engine import SimulationEngine
from app.simulation.models import EngineSettings, RobotStatus, TaskStatus
from app.simulation.warehouse import WarehouseMap


def _ring_map(with_pocket: bool) -> WarehouseMap:
    if with_pocket:
        layout = [
            "#####",
            "#....",
            "#....",
            "#####",
        ]
    else:
        layout = [
            "####",
            "#..#",
            "#..#",
            "####",
        ]
    locs = [
        {"id": "goal-a", "kind": "pickup", "x": 2, "y": 1},
        {"id": "goal-b", "kind": "pickup", "x": 2, "y": 2},
        {"id": "goal-c", "kind": "pickup", "x": 1, "y": 2},
        {"id": "goal-d", "kind": "pickup", "x": 1, "y": 1},
    ]
    return WarehouseMap(layout=layout, extra_locations=locs)


def _four_robot_cycle(eng: SimulationEngine):
    """Four robots on a 2x2 ring, each tasked to the next cell clockwise (true 4-cycle)."""
    positions = [("R-01", (1, 1), "goal-a"), ("R-02", (2, 1), "goal-b"), ("R-03", (2, 2), "goal-c"), ("R-04", (1, 2), "goal-d")]
    tasks = []
    for rid, cell, goal in positions:
        eng.add_robot("picking", robot_id=rid, cell=cell, battery=95)
    for (rid, cell, goal), _ in zip(positions, positions):
        task = eng.create_task("PICKING", goal, goal, auto_assign=False, estimated_duration=0.5)
        ok, msg = eng.assign_task(task.id, rid)
        assert ok, msg
        tasks.append(task)
    return tasks


def test_four_robot_ring_deadlock_resolved_by_pull_over(engine_factory):
    wh = _ring_map(with_pocket=True)
    eng = engine_factory(warehouse_map=wh, seed=1, deadlock_timeout=2.0)
    tasks = _four_robot_cycle(eng)
    # initially every robot is blocked by the next robot in the ring
    eng.tick(0.1)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    for _ in range(4000):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
        if all(t.status == TaskStatus.COMPLETED for t in tasks):
            break
    assert all(t.status == TaskStatus.COMPLETED for t in tasks), [(t.id, t.status) for t in tasks]
    stats = eng.build_stats()
    assert stats["pullovers"] >= 1
    assert any(t == "ROBOT_PULLED_OVER" for t, _ in events)
    assert stats["deadlocks_detected"] == 0


def test_unsolvable_full_ring_raises_deadlock_alert_instead_of_hanging_silently(engine_factory):
    wh = _ring_map(with_pocket=False)
    # In a 2x2 ring with four robots and zero free cells no sequential move is possible.
    eng = engine_factory(warehouse_map=wh, seed=2, deadlock_timeout=1.5)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    tasks = _four_robot_cycle(eng)
    for _ in range(120):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
    deadlock_events = [p for t, p in events if t == "DEADLOCK_DETECTED"]
    assert deadlock_events, "expected DEADLOCK_DETECTED alerts for an unsolvable gridlock"
    assert eng.build_stats()["deadlocks_detected"] >= 1
    assert any(t == "DEADLOCK_DETECTED" for t, _ in events)
    assert all(t.status != TaskStatus.COMPLETED for t in tasks)
    from app.simulation.events import alert_for_event

    alert = alert_for_event("DEADLOCK_DETECTED", deadlock_events[0])
    assert alert is not None and alert["category"] == "ROBOT_UNAVAILABLE"


def test_boxed_in_idle_robot_on_station_is_cleared_by_cascade(engine_factory):
    eng = engine_factory(seed=3)
    # idle robot on destination-1 (16,0) boxed in by two idle neighbours
    eng.add_robot("cleaning", robot_id="R-01", cell=(16, 0), battery=95)
    eng.add_robot("cleaning", robot_id="R-02", cell=(17, 0), battery=95)
    eng.add_robot("cleaning", robot_id="R-03", cell=(16, 1), battery=95)
    picker = eng.add_robot("picking", robot_id="R-04", cell=(5, 0), battery=95)
    task = eng.create_task("PICKING", "pickup-1", "destination-1", estimated_duration=1.0)
    assert task.assigned_robot_id == "R-04"
    for i in range(1800):
        eng.tick(0.1)
        if i % 20 == 0:
            assert_no_cell_conflicts(eng)
        if task.status == TaskStatus.COMPLETED and all(r.status == RobotStatus.IDLE for r in eng.robots.values()):
            break
    assert task.status == TaskStatus.COMPLETED
    assert picker.tasks_completed == 1
    assert eng.build_stats()["deadlocks_detected"] == 0
    for robot in eng.robots.values():
        assert robot.status == RobotStatus.IDLE
        assert robot.cell not in eng.warehouse.location_at


def test_dense_fleet_does_not_suffer_recalculation_churn():
    """Regression for the 50-robot ping-pong / replan livelock observed during the audit.

    Uses the real warehouse with 50 robots; the fleet must finish every task without
    endless ROUTE_RECALCULATED churn (previously >1100 recalcs in 200s for one robot).
    """
    wh = WarehouseMap()
    eng = SimulationEngine(wh, EngineSettings(auto_generate=False, station_capacity=1), seed=42)
    types = ["cleaning", "picking", "transport", "inspection"]
    for i in range(50):
        eng.add_robot(types[i % 4])
    eng.generate_sample_tasks(12)
    recalcs = 0
    orig_emit = eng._emit

    def counting_emit(event_type, **payload):
        nonlocal recalcs
        if event_type == "ROUTE_RECALCULATED":
            recalcs += 1
        orig_emit(event_type, **payload)

    eng._emit = counting_emit  # type: ignore[method-assign]
    for i in range(12000):
        eng.tick(0.1)
        if i % 50 == 0:
            assert_no_cell_conflicts(eng)
        if all(t.status in TaskStatus.TERMINAL for t in eng.tasks.values()):
            break
    stats = eng.build_stats()
    assert stats["completed_tasks"] == 12, [(t.id, t.status) for t in eng.tasks.values()]
    assert stats["deadlocks_detected"] == 0
    assert recalcs < 600, f"excessive route recalculation churn: {recalcs}"

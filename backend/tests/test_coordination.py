"""Multi-robot coordination tests: reservations, conflicts, rerouting, reassignment."""
from __future__ import annotations

from conftest import assert_no_cell_conflicts, run_until
from app.simulation.pathfinding import astar
from app.simulation.models import RobotStatus, TaskStatus


def test_busy_fleet_never_shares_a_cell(engine_factory):
    eng = engine_factory(seed=11)
    eng.add_default_fleet()
    tasks = [
        eng.create_task("CLEANING", "cleaning-1", None),
        eng.create_task("CLEANING", "cleaning-2", None),
        eng.create_task("PICKING", "pickup-1", "destination-1"),
        eng.create_task("PICKING", "pickup-2", "destination-1"),
        eng.create_task("TRANSPORT", "loading-1", "unloading-1"),
        eng.create_task("TRANSPORT", "pickup-1", "destination-1"),
        eng.create_task("INSPECTION", "inspection-1", None),
        eng.create_task("INSPECTION", "inspection-2", None),
    ]
    for _ in range(5000):
        eng.tick(0.05)
        assert_no_cell_conflicts(eng)
        if all(t.status == TaskStatus.COMPLETED for t in tasks):
            break
    completed = sum(1 for t in tasks if t.status == TaskStatus.COMPLETED)
    assert completed == len(tasks), [(t.id, t.status) for t in tasks]
    stats = eng.build_stats()
    assert stats["completed_tasks"] == 8
    assert stats["collisions_avoided"] >= 1  # real conflicts were detected and avoided


def test_head_on_conflict_in_narrow_corridor_resolves_without_deadlock(engine_factory, corridor_warehouse):
    eng = engine_factory(warehouse_map=corridor_warehouse, seed=7)
    a = eng.add_robot("picking", robot_id="R-01", cell=(1, 1), battery=95)
    b = eng.add_robot("picking", robot_id="R-02", cell=(5, 4), battery=95)
    t1 = eng.create_task("PICKING", "pickup-1", "destination-2", priority=3, estimated_duration=1.0)
    t2 = eng.create_task("PICKING", "pickup-2", "destination-1", priority=3, estimated_duration=1.0)
    assert t1.assigned_robot_id == "R-01" and t2.assigned_robot_id == "R-02"
    for _ in range(1200):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
        if t1.status == TaskStatus.COMPLETED and t2.status == TaskStatus.COMPLETED:
            break
    assert t1.status == TaskStatus.COMPLETED
    assert t2.status == TaskStatus.COMPLETED
    stats = eng.build_stats()
    assert stats["collisions_avoided"] >= 1
    assert a.tasks_completed >= 1 and b.tasks_completed >= 1


def test_blocked_route_triggers_dynamic_replanning(engine_factory):
    eng = engine_factory(seed=3)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    robot = eng.add_robot("picking", robot_id="R-01", cell=(3, 12), battery=95)
    task = eng.create_task("PICKING", "pickup-1", "destination-1", estimated_duration=3.0)
    assert task.assigned_robot_id == "R-01"
    for _ in range(5):
        eng.tick(0.1)
    # choose a future plain-floor cell on the route that nobody occupies
    candidates = [
        c for c in robot.path
        if eng.coordinator.owner(c) is None
        and c not in eng.dynamic_obstacles
        and eng.warehouse.location_at.get(c) is None
    ]
    assert candidates, "robot should have a multi-cell path through free floor"
    blocked_cell = candidates[len(candidates) // 2]
    eng.add_obstacle(*blocked_cell)
    assert eng.sim_time == 0.5 or len(eng.dynamic_obstacles) == 1
    # run until the robot reaches the cell before the obstacle and replans
    for _ in range(1200):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
        if any(t == "ROUTE_RECALCULATED" and p["robot_id"] == "R-01" for t, p in events):
            assert blocked_cell not in robot.path
        if task.status == TaskStatus.COMPLETED:
            break
    replanned = [p for t, p in events if t == "ROUTE_RECALCULATED" and p["robot_id"] == "R-01"]
    assert replanned, "expected a ROUTE_RECALCULATED event for the blocked route"
    assert task.status == TaskStatus.COMPLETED
    assert blocked_cell not in robot.path


def test_obstacle_validation_rules(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("cleaning", robot_id="R-01", cell=(5, 12))
    eng.add_obstacle(6, 12)
    assert (6, 12) in eng.dynamic_obstacles
    # duplicate, occupied, station, shelf, out-of-bounds and static obstacle cells are rejected
    for bad in [(6, 12), (5, 12), (2, 0), (1, 2), (6, 13), (99, 99)]:
        try:
            eng.add_obstacle(*bad)
            raise AssertionError(f"expected rejection for {bad}")
        except ValueError:
            pass
    eng.remove_obstacle(6, 12)
    assert (6, 12) not in eng.dynamic_obstacles
    try:
        eng.remove_obstacle(6, 12)
        raise AssertionError("expected KeyError")
    except KeyError:
        pass


def test_dynamic_obstacle_blocks_pathfinding_for_other_robots(engine_factory):
    eng = engine_factory()
    eng.add_robot("transport", robot_id="R-01", cell=(5, 12))
    eng.add_obstacle(6, 12)
    res = astar(eng.warehouse, (5, 12), (7, 12), eng.dynamic_obstacles)
    assert res.found and (6, 12) not in res.path and res.cost > 2


def test_failure_mid_task_reassigns_to_eligible_robot_and_completes(engine_factory):
    eng = engine_factory()
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    r1 = eng.add_robot("cleaning", robot_id="R-01", cell=(17, 12), battery=95)
    r2 = eng.add_robot("cleaning", robot_id="R-02", cell=(1, 12), battery=95)
    task = eng.create_task("CLEANING", "cleaning-1", None, priority=4, estimated_duration=5.0)
    assert task.assigned_robot_id == "R-01"
    for _ in range(6):
        eng.tick(0.1)
    assert task.status in (TaskStatus.ASSIGNED, TaskStatus.IN_PROGRESS)
    eng.trigger_failure("R-01")
    assert r1.status == RobotStatus.FAILED
    assert task.assigned_robot_id == "R-02"
    assert task.reassign_count == 1
    assert task.status in (TaskStatus.ASSIGNED, TaskStatus.IN_PROGRESS)
    reassigned = [p for t, p in events if t == "TASK_REASSIGNED"]
    assert len(reassigned) == 1
    assert reassigned[0]["from_robot_id"] == "R-01" and reassigned[0]["reason"] == "ROBOT_FAILURE"
    assert any(t == "ROBOT_FAILED" for t, _ in events)
    assert any(t == "TASK_ASSIGNED" and p["robot_id"] == "R-02" for t, p in events)
    # the failed robot coasts to the next cell and stays there as a routing obstacle
    for _ in range(15):
        eng.tick(0.1)
    stop_cell = r1.cell
    assert r1.status == RobotStatus.FAILED
    assert r2.path and stop_cell not in r2.path
    for _ in range(1200):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
        if task.status == TaskStatus.COMPLETED:
            break
    assert r1.cell == stop_cell
    assert r1.status == RobotStatus.FAILED
    assert task.status == TaskStatus.COMPLETED
    assert task.assigned_robot_id == "R-02"
    assert r2.tasks_completed == 1
    assert r1.tasks_completed == 0
    # path of R-02 never entered the failed robot's occupied cell
    assert stop_cell not in r2.path
    # trying to fail an already failed robot is rejected
    try:
        eng.trigger_failure("R-01")
        raise AssertionError("expected ValueError")
    except ValueError:
        pass


def test_failure_without_alternate_robot_keeps_task_then_recovery_reassigns(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("cleaning", robot_id="R-01", cell=(10, 12), battery=95)
    task = eng.create_task("CLEANING", "cleaning-1", None, estimated_duration=3.0)
    assert task.assigned_robot_id == "R-01"
    eng.tick(0.5)
    eng.trigger_failure("R-01")
    assert task.status == TaskStatus.PENDING
    assert task.assigned_robot_id is None
    assert task.reassign_count == 1
    for _ in range(20):
        eng.tick(0.1)
    assert task.status == TaskStatus.PENDING  # not silently discarded
    eng.recover_robot("R-01")
    assert robot.status in (RobotStatus.IDLE, RobotStatus.MOVING)
    assert run_until(eng, lambda: task.status == TaskStatus.ASSIGNED and task.assigned_robot_id == "R-01", max_seconds=5)
    assert task.reassign_count == 1  # recovery did not add another reassignment
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=60)
    # recovering a healthy robot is rejected
    try:
        eng.recover_robot("R-01")
        raise AssertionError("expected ValueError")
    except ValueError:
        pass


def test_communication_failure_reassigns_and_auto_recovers(engine_factory):
    eng = engine_factory()
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    r1 = eng.add_robot("inspection", robot_id="R-01", cell=(12, 12), battery=95)
    r2 = eng.add_robot("inspection", robot_id="R-02", cell=(1, 12), battery=95)
    task = eng.create_task("INSPECTION", "inspection-1", None, estimated_duration=4.0)
    assert task.assigned_robot_id == "R-01"
    eng.tick(0.5)
    eng.trigger_comm_failure("R-01", duration=3.0)
    assert r1.status == RobotStatus.OFFLINE
    assert task.assigned_robot_id == "R-02"
    assert task.reassign_count == 1
    comm_events = [p for t, p in events if t == "ROBOT_COMM_FAILURE"]
    assert comm_events and comm_events[0]["robot_id"] == "R-01"
    assert run_until(eng, lambda: any(t == "ROBOT_COMM_RESTORED" for t, _ in events), max_seconds=10)
    assert r1.status != RobotStatus.OFFLINE
    assert r1.comm_loss_until is None
    assert run_until(eng, lambda: task.status == TaskStatus.COMPLETED, max_seconds=80)
    assert task.assigned_robot_id == "R-02"


def test_comm_failure_with_zero_duration_requires_manual_recovery(engine_factory):
    eng = engine_factory()
    r = eng.add_robot("picking", robot_id="R-01", cell=(8, 4), battery=95)
    eng.trigger_comm_failure("R-01", duration=0)
    assert r.status == RobotStatus.OFFLINE and r.comm_loss_until is None
    for _ in range(100):
        eng.tick(0.1)
    assert r.status == RobotStatus.OFFLINE
    eng.recover_robot("R-01")
    assert r.status in (RobotStatus.IDLE, RobotStatus.MOVING)


def test_collision_conflict_events_are_throttled(engine_factory, corridor_warehouse):
    eng = engine_factory(warehouse_map=corridor_warehouse, seed=9)
    eng.add_robot("picking", robot_id="R-01", cell=(1, 1), battery=95)
    eng.add_robot("picking", robot_id="R-02", cell=(5, 4), battery=95)
    events = []
    eng.on_event = lambda t, p: events.append((t, p))
    t1 = eng.create_task("PICKING", "pickup-1", "destination-2", estimated_duration=1.0)
    t2 = eng.create_task("PICKING", "pickup-2", "destination-1", estimated_duration=1.0)
    for _ in range(400):
        eng.tick(0.1)
        if t1.status == "COMPLETED" and t2.status == "COMPLETED":
            break
    conflicts = [p for t, p in events if t == "COLLISION_CONFLICT"]
    assert conflicts
    # same robot never emits two conflict alerts within 1.5 simulated seconds
    last: dict[str, float] = {}
    for p in conflicts:
        rt = p["sim_time"]
        if p["robot_id"] in last:
            assert rt - last[p["robot_id"]] >= 1.5 - 1e-6
        last[p["robot_id"]] = rt
    assert eng.build_stats()["collisions_avoided"] == len(conflicts)
    assert sum(r.collisions_avoided for r in eng.robots.values()) == len(conflicts)


def test_route_recalculation_helper_keeps_reservation_consistency(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("transport", robot_id="R-01", cell=(5, 7), battery=95)
    task = eng.create_task("TRANSPORT", "loading-1", "unloading-1", estimated_duration=2.0)
    for _ in range(40):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
    eng.add_obstacle(4, 7)
    for _ in range(600):
        eng.tick(0.1)
        assert_no_cell_conflicts(eng)
        if task.status == TaskStatus.COMPLETED:
            break
    assert task.status == TaskStatus.COMPLETED

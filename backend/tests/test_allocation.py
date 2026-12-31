"""Task allocation tests: capability rejection, weighted scoring, battery awareness."""
from __future__ import annotations

from app.simulation.allocation import check_eligibility, select_robot
from app.simulation.models import EngineSettings, TaskStatus


def _pending_task(engine, task_type, pickup, dest, **kw):
    kw.setdefault("auto_assign", False)
    return engine.create_task(task_type, pickup, dest, **kw)


def test_cleaning_task_never_assigned_to_transport_only_robot(engine_factory):
    eng = engine_factory()
    transport = eng.add_robot("transport", robot_id="R-01", cell=(5, 12), battery=95)
    task = _pending_task(eng, "CLEANING", "cleaning-1", None, priority=4)
    preview = eng.allocation_preview(task.id)
    assert preview["best_robot_id"] is None
    assert "missing capability: clean" in preview["rejected"]["R-01"]
    assert task.status == TaskStatus.PENDING
    ok, msg = eng.assign_task(task.id, "R-01")
    assert ok is False and "rejected" in msg and "capability" in msg
    assert task.status == TaskStatus.PENDING


def test_cleaning_task_selects_cleaning_robot_only(engine_factory):
    eng = engine_factory()
    eng.add_robot("transport", robot_id="R-01", cell=(5, 12), battery=95)
    cleaner = eng.add_robot("cleaning", robot_id="R-02", cell=(6, 12), battery=95)
    picker = eng.add_robot("picking", robot_id="R-03", cell=(7, 12), battery=95)
    task = _pending_task(eng, "CLEANING", "cleaning-1", None)
    preview = eng.allocation_preview(task.id)
    assert preview["best_robot_id"] == cleaner.id
    assert set(preview["scores"].keys()) == {"R-02"}
    assert "missing capability" in preview["rejected"]["R-01"]
    assert "missing capability" in preview["rejected"]["R-03"]
    ok, msg = eng.assign_task(task.id, picker.id)
    assert ok is False and "capability" in msg
    ok, msg = eng.assign_task(task.id)
    assert ok is True
    assert task.assigned_robot_id == cleaner.id


def test_each_task_type_gets_matching_robot_type(engine_factory):
    eng = engine_factory()
    eng.add_default_fleet()
    tasks = {
        "CLEANING": eng.create_task("CLEANING", "cleaning-1", None, priority=3),
        "PICKING": eng.create_task("PICKING", "pickup-1", "destination-1", priority=3),
        "TRANSPORT": eng.create_task("TRANSPORT", "loading-1", "unloading-1", priority=3),
        "INSPECTION": eng.create_task("INSPECTION", "inspection-1", None, priority=3),
    }
    for task_type, task in tasks.items():
        robot = eng.robots[task.assigned_robot_id]
        assert robot.type == task_type.lower(), f"{task_type} assigned to {robot.type}"
        assert task.status == TaskStatus.ASSIGNED


def test_weighted_allocation_prefers_closer_robot(engine_factory):
    eng = engine_factory()
    near = eng.add_robot("picking", robot_id="R-01", cell=(8, 1), battery=90)
    far = eng.add_robot("picking", robot_id="R-02", cell=(23, 12), battery=90)
    task = _pending_task(eng, "PICKING", "pickup-1", "destination-1")
    preview = eng.allocation_preview(task.id)
    assert preview["best_robot_id"] == near.id
    assert preview["scores"][near.id] < preview["scores"][far.id]


def test_tie_on_distance_prefers_higher_battery(engine_factory):
    eng = engine_factory()
    # symmetric distance to pickup-1 (8,0): both 4 cells away
    healthy = eng.add_robot("picking", robot_id="R-01", cell=(5, 1), battery=95)
    tired = eng.add_robot("picking", robot_id="R-02", cell=(11, 1), battery=60)
    task = _pending_task(eng, "PICKING", "pickup-1", "destination-1")
    preview = eng.allocation_preview(task.id)
    assert preview["best_robot_id"] == healthy.id
    assert preview["scores"][healthy.id] < preview["scores"][tired.id]


def test_robot_below_minimum_battery_is_rejected(engine_factory):
    eng = engine_factory(low_battery=5.0)  # keep the robot idle so the min-battery check is exercised
    low = eng.add_robot("picking", robot_id="R-01", cell=(8, 1), battery=20)
    task = _pending_task(eng, "PICKING", "pickup-1", "destination-1")
    preview = eng.allocation_preview(task.id)
    assert preview["best_robot_id"] is None
    assert "below" in preview["rejected"]["R-01"] and "threshold" in preview["rejected"]["R-01"]
    reason = check_eligibility(low, task, eng.warehouse, eng.settings)
    assert reason is not None and "battery" in reason


def test_robot_without_energy_reserve_for_long_task_is_rejected(engine_factory):
    eng = engine_factory()
    robot = eng.add_robot("transport", robot_id="R-01", cell=(0, 10), battery=26)
    task = _pending_task(eng, "TRANSPORT", "loading-1", "unloading-1", estimated_duration=120)
    preview = eng.allocation_preview(task.id)
    assert "insufficient battery" in preview["rejected"]["R-01"]
    # making the task short enough lets the same robot qualify
    short_task = _pending_task(eng, "TRANSPORT", "loading-1", "unloading-1", estimated_duration=5)
    assert eng.allocation_preview(short_task.id)["best_robot_id"] == robot.id


def test_busy_failed_and_offline_robots_are_rejected(engine_factory):
    eng = engine_factory()
    busy = eng.add_robot("inspection", robot_id="R-01", cell=(9, 13), battery=90)
    failed = eng.add_robot("inspection", robot_id="R-02", cell=(10, 13), battery=90)
    offline = eng.add_robot("inspection", robot_id="R-03", cell=(11, 13), battery=90)
    idle = eng.add_robot("inspection", robot_id="R-04", cell=(13, 13), battery=90)
    eng.trigger_failure(failed.id)
    eng.trigger_comm_failure(offline.id, duration=10)
    busy_task = _pending_task(eng, "INSPECTION", "inspection-2", None)
    ok, _ = eng.assign_task(busy_task.id, "R-01")
    assert ok and busy.id and busy_task.assigned_robot_id == "R-01"
    task = _pending_task(eng, "INSPECTION", "inspection-1", None)
    preview = eng.allocation_preview(task.id)
    assert preview["best_robot_id"] == idle.id
    assert "unavailable (status MOVING)" in preview["rejected"]["R-01"]
    assert "unavailable (status FAILED)" in preview["rejected"]["R-02"]
    assert "unavailable (status OFFLINE)" in preview["rejected"]["R-03"]


def test_no_eligible_robot_leaves_task_pending(engine_factory):
    eng = engine_factory()
    eng.add_robot("cleaning", robot_id="R-01", cell=(5, 12), battery=95)
    eng.add_robot("cleaning", robot_id="R-02", cell=(6, 12), battery=95)
    t1 = eng.create_task("CLEANING", "cleaning-1", None)
    t2 = eng.create_task("CLEANING", "cleaning-2", None)
    t3 = eng.create_task("CLEANING", "cleaning-1", None)
    statuses = [t.status for t in (t1, t2, t3)]
    assert statuses == ["ASSIGNED", "ASSIGNED", "PENDING"]
    t3.auto_assign = True
    # finishing a task frees a robot and the pending task is picked up automatically
    from conftest import run_until

    assert run_until(eng, lambda: t3.status == "COMPLETED", max_seconds=120)
    assert t3.status == "COMPLETED"


def test_score_follows_weighted_formula(engine_factory):
    eng = engine_factory()
    a = eng.add_robot("picking", robot_id="R-01", cell=(8, 1), battery=90)
    b = eng.add_robot("picking", robot_id="R-02", cell=(12, 1), battery=70)
    task = _pending_task(eng, "PICKING", "pickup-1", "destination-1")
    preview = eng.allocation_preview(task.id)
    s = eng.settings
    # trip distances: pickup-1 (8,0) -> destination-1 (16,0) = 8 cells
    dist_a = abs(8 - 8) + abs(1 - 0) + 8
    dist_b = abs(12 - 8) + abs(1 - 0) + 8
    eta_a = dist_a / a.speed + task.estimated_duration
    eta_b = dist_b / b.speed + task.estimated_duration
    max_eta = max(eta_a, eta_b)
    wsum = s.weight_eta + s.weight_battery + s.weight_workload + s.weight_capability
    expected_a = (s.weight_eta * (eta_a / max_eta) + s.weight_battery * (1 - 90 / 100) + s.weight_workload * 0 - s.weight_capability * 1) / wsum
    expected_b = (s.weight_eta * (eta_b / max_eta) + s.weight_battery * (1 - 70 / 100) + s.weight_workload * 0 - s.weight_capability * 1) / wsum
    assert abs(preview["scores"]["R-01"] - expected_a) < 1e-4
    assert abs(preview["scores"]["R-02"] - expected_b) < 1e-4
    assert preview["best_robot_id"] == "R-01"


def test_select_robot_excludes_failed_cell_from_route(engine_factory):
    settings = EngineSettings(auto_generate=False)
    eng = engine_factory()
    # Failed robot blocking the only corridor makes the destination unreachable for pickers.
    wh = eng.warehouse
    # corridor path from pickup-1 (8,0) to destination-1 (16,0) goes along row 0 (open), so
    # instead verify via custom blocked set on select_robot directly
    picker = eng.add_robot("picking", robot_id="R-01", cell=(9, 1), battery=90)
    task = _pending_task(eng, "PICKING", "pickup-1", "destination-1")
    blocked = {(8, 0)}  # pickup cell blocked
    result = select_robot(eng.robots.values(), task, wh, settings, blocked=blocked)
    assert result.best_robot_id is None
    assert "no route" in result.rejected["R-01"]

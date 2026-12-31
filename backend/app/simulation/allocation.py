"""Capability-aware, battery/workload-aware weighted task allocation."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable, Optional

from .models import EngineSettings, RobotAgent, RobotStatus, TaskState
from .pathfinding import astar
from .warehouse import WarehouseMap

Cell = tuple[int, int]


@dataclass
class AllocationResult:
    best_robot_id: Optional[str]
    best_score: Optional[float]
    scores: dict[str, float] = field(default_factory=dict)
    rejected: dict[str, str] = field(default_factory=dict)


def task_trip_distance(warehouse: WarehouseMap, task: TaskState, start: Cell,
                       blocked: set[Cell] | frozenset[Cell] = frozenset()) -> Optional[int]:
    """Total path length start -> pickup -> destination (in cells), or None if unreachable."""
    res1 = astar(warehouse, start, task.pickup_cell, blocked)
    if not res1.found:
        return None
    res2 = astar(warehouse, task.pickup_cell, task.destination_cell, blocked)
    if not res2.found:
        return None
    return int(res1.cost + res2.cost)


def estimated_energy_need(robot: RobotAgent, task: TaskState, distance: int) -> float:
    """Battery % required to reach pickup, reach destination, execute and keep a reserve."""
    travel_cells = distance + 4  # 4-cell safety reserve
    return travel_cells * robot.battery_per_cell + task.remaining_work * robot.battery_per_second


def quick_rejection_reason(robot: RobotAgent, task: TaskState, settings: EngineSettings) -> Optional[str]:
    """Cheap eligibility checks that need no pathfinding (checked first for performance)."""
    if robot.status != RobotStatus.IDLE:
        return f"unavailable (status {robot.status})"
    if robot.charging_intent:
        return "charging scheduled"
    if robot.task_id is not None:
        return "already assigned"
    missing = [cap for cap in task.required_capabilities if cap not in robot.capabilities]
    if missing:
        return f"missing capability: {', '.join(missing)}"
    if robot.battery < settings.min_battery_to_accept:
        return f"battery {robot.battery:.1f}% below {settings.min_battery_to_accept:.0f}% threshold"
    return None


def check_eligibility(
    robot: RobotAgent,
    task: TaskState,
    warehouse: WarehouseMap,
    settings: EngineSettings,
    blocked: set[Cell] | frozenset[Cell] = frozenset(),
    distance: Optional[int] = None,
) -> Optional[str]:
    """Return a human-readable rejection reason, or None when the robot is suitable."""
    reason = quick_rejection_reason(robot, task, settings)
    if reason is not None:
        return reason
    if distance is None:
        distance = task_trip_distance(warehouse, task, robot.cell, blocked)
        if distance is None:
            return "no route to pickup/destination"
    need = estimated_energy_need(robot, task, distance)
    if robot.battery - need < settings.reserve_margin:
        return (
            f"insufficient battery for task (need {need:.1f}%, reserve "
            f"{settings.reserve_margin:.0f}%)"
        )
    return None


def cap_match_ratio(robot: RobotAgent, task: TaskState) -> float:
    return len(robot.capabilities) / max(1, len(robot.capabilities))


def score_candidate(robot: RobotAgent, task: TaskState, distance: int,
                    settings: EngineSettings, eta_norm: float) -> float:
    """Weighted score; lower is better."""
    weight_sum = (
        settings.weight_eta
        + settings.weight_battery
        + settings.weight_workload
        + settings.weight_capability
    ) or 1.0
    eta_component = eta_norm
    battery_component = 1.0 - (robot.battery / 100.0)
    workload_component = min(1.0, robot.workload)
    capability_bonus = 1.0 if set(task.required_capabilities) <= set(robot.capabilities) else 0.0
    raw = (
        settings.weight_eta * eta_component
        + settings.weight_battery * battery_component
        + settings.weight_workload * workload_component
        - settings.weight_capability * capability_bonus
    )
    return raw / weight_sum


def select_robot(
    robots: Iterable[RobotAgent],
    task: TaskState,
    warehouse: WarehouseMap,
    settings: EngineSettings,
    blocked: set[Cell] | frozenset[Cell] = frozenset(),
    exclude: set[str] | None = None,
) -> AllocationResult:
    """Choose the best suitable robot for a task.

    Unsuitable robots are rejected with reasons. Among eligible robots the robot with the
    lowest weighted score (estimated completion time, battery health, workload and
    capability match) wins; ties are broken deterministically by robot id.
    """
    exclude = exclude or set()
    candidates: list[tuple[RobotAgent, int, float]] = []
    rejected: dict[str, str] = {}

    for robot in sorted(robots, key=lambda r: r.id):
        if robot.id in exclude:
            rejected[robot.id] = "excluded"
            continue
        # Cheap hard constraints first: never run A* for incapable/unavailable robots.
        reason = quick_rejection_reason(robot, task, settings)
        if reason is None:
            distance = task_trip_distance(warehouse, task, robot.cell, blocked)
            if distance is None:
                reason = "no route to pickup/destination"
            else:
                need = estimated_energy_need(robot, task, distance)
                if robot.battery - need < settings.reserve_margin:
                    reason = (
                        f"insufficient battery for task (need {need:.1f}%, reserve "
                        f"{settings.reserve_margin:.0f}%)"
                    )
        if reason is not None:
            rejected[robot.id] = reason
            continue
        assert distance is not None
        eta = distance / max(robot.speed, 0.1) + task.remaining_work
        candidates.append((robot, distance, eta))

    if not candidates:
        return AllocationResult(best_robot_id=None, best_score=None, rejected=rejected)

    max_eta = max(eta for _, _, eta in candidates) or 1.0
    scores: dict[str, float] = {}
    best_id: Optional[str] = None
    best_score: Optional[float] = None
    for robot, distance, eta in candidates:
        score = round(score_candidate(robot, task, distance, settings, eta / max_eta), 6)
        scores[robot.id] = score
        if best_score is None or score < best_score or (score == best_score and robot.id < (best_id or "")):
            best_score = score
            best_id = robot.id

    return AllocationResult(best_robot_id=best_id, best_score=best_score, scores=scores, rejected=rejected)

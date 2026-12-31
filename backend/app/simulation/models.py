"""Core data models for the warehouse simulation engine.

This module (and the whole `simulation` package) is pure Python: it must not import
FastAPI, SQLAlchemy or any web/DB framework so the engine stays deterministic,
portable and directly unit-testable.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional


class RobotStatus:
    IDLE = "IDLE"
    MOVING = "MOVING"
    EXECUTING = "EXECUTING"
    CHARGING = "CHARGING"
    WAITING = "WAITING"
    OFFLINE = "OFFLINE"
    FAILED = "FAILED"

    ALL = (IDLE, MOVING, EXECUTING, CHARGING, WAITING, OFFLINE, FAILED)
    ACTIVE = (MOVING, EXECUTING, WAITING)
    UNAVAILABLE = (OFFLINE, FAILED)


class TaskStatus:
    PENDING = "PENDING"
    ASSIGNED = "ASSIGNED"
    IN_PROGRESS = "IN_PROGRESS"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    REASSIGNED = "REASSIGNED"
    CANCELLED = "CANCELLED"

    TERMINAL = (COMPLETED, FAILED, CANCELLED)
    ALL = (PENDING, ASSIGNED, IN_PROGRESS, COMPLETED, FAILED, REASSIGNED, CANCELLED)


class TaskType:
    CLEANING = "CLEANING"
    PICKING = "PICKING"
    TRANSPORT = "TRANSPORT"
    INSPECTION = "INSPECTION"

    ALL = (CLEANING, PICKING, TRANSPORT, INSPECTION)


ROBOT_TYPE_SPECS: dict[str, dict] = {
    "cleaning": {
        "name": "Cleaning Robot",
        "capabilities": ["clean"],
        "speed": 1.5,
        "battery_per_cell": 0.22,
        "battery_per_second": 0.18,
        "color": "#22d3ee",
        "description": "Circular autonomous floor-cleaning unit.",
    },
    "picking": {
        "name": "Picking Robot",
        "capabilities": ["pick"],
        "speed": 1.3,
        "battery_per_cell": 0.18,
        "battery_per_second": 0.15,
        "color": "#60a5fa",
        "description": "Mobile shelf-picking unit with a manipulator mast.",
    },
    "transport": {
        "name": "Transport Robot",
        "capabilities": ["transport"],
        "speed": 1.1,
        "battery_per_cell": 0.25,
        "battery_per_second": 0.16,
        "color": "#fb923c",
        "description": "Heavy autonomous goods carrier with a cargo bed.",
    },
    "inspection": {
        "name": "Inspection Robot",
        "capabilities": ["inspect"],
        "speed": 1.7,
        "battery_per_cell": 0.14,
        "battery_per_second": 0.12,
        "color": "#a78bfa",
        "description": "Fast inspection vehicle with an elevated camera mast.",
    },
}

TASK_REQUIRED_CAPABILITIES: dict[str, list[str]] = {
    TaskType.CLEANING: ["clean"],
    TaskType.PICKING: ["pick"],
    TaskType.TRANSPORT: ["transport"],
    TaskType.INSPECTION: ["inspect"],
}

DEFAULT_TASK_DURATIONS: dict[str, float] = {
    TaskType.CLEANING: 10.0,
    TaskType.PICKING: 6.0,
    TaskType.TRANSPORT: 8.0,
    TaskType.INSPECTION: 9.0,
}

TASK_TYPE_LABELS: dict[str, str] = {
    TaskType.CLEANING: "Cleaning",
    TaskType.PICKING: "Picking",
    TaskType.TRANSPORT: "Transport",
    TaskType.INSPECTION: "Inspection",
}

PRIORITY_MIN = 1
PRIORITY_MAX = 5


@dataclass
class EngineSettings:
    """Tunable simulation parameters (persisted in the settings table)."""

    low_battery: float = 25.0
    critical_battery: float = 10.0
    charge_target: float = 95.0
    charge_rate: float = 4.0
    min_battery_to_accept: float = 25.0
    reserve_margin: float = 10.0
    station_capacity: int = 1
    pickup_dwell: float = 1.5
    reroute_delay: float = 1.0
    deadlock_timeout: float = 5.0
    auto_generate: bool = True
    auto_generate_interval: float = 18.0
    sample_interval: float = 2.0
    weight_eta: float = 0.45
    weight_battery: float = 0.25
    weight_workload: float = 0.20
    weight_capability: float = 0.10
    default_speed: float = 1.0
    seed: int = 42

    def to_dict(self) -> dict:
        return {
            "low_battery": self.low_battery,
            "critical_battery": self.critical_battery,
            "charge_target": self.charge_target,
            "charge_rate": self.charge_rate,
            "min_battery_to_accept": self.min_battery_to_accept,
            "reserve_margin": self.reserve_margin,
            "station_capacity": self.station_capacity,
            "pickup_dwell": self.pickup_dwell,
            "reroute_delay": self.reroute_delay,
            "deadlock_timeout": self.deadlock_timeout,
            "auto_generate": self.auto_generate,
            "auto_generate_interval": self.auto_generate_interval,
            "sample_interval": self.sample_interval,
            "weight_eta": self.weight_eta,
            "weight_battery": self.weight_battery,
            "weight_workload": self.weight_workload,
            "weight_capability": self.weight_capability,
            "default_speed": self.default_speed,
            "seed": self.seed,
        }

    @classmethod
    def from_dict(cls, data: dict | None) -> "EngineSettings":
        s = cls()
        if not data:
            return s
        for key, value in data.items():
            if hasattr(s, key) and value is not None:
                setattr(s, key, value)
        return s


@dataclass
class RobotAgent:
    id: str
    name: str
    type: str
    capabilities: list[str]
    speed: float
    battery: float
    color: str
    battery_per_cell: float = 0.2
    battery_per_second: float = 0.15
    status: str = RobotStatus.IDLE
    # Position: `cell` is the anchor cell; when traversing an edge to `target_cell`
    # the continuous position is interpolated via `progress` in [0, 1].
    x: float = 0.0
    y: float = 0.0
    cell: tuple[int, int] = (0, 0)
    target_cell: Optional[tuple[int, int]] = None
    prev_cell: Optional[tuple[int, int]] = None
    progress: float = 0.0
    # Remaining path after the anchor cell; path[0] is the next cell to enter.
    path: list[tuple[int, int]] = field(default_factory=list)
    # Yield / back-off state used to resolve head-on corridor conflicts.
    yielding: bool = False
    yield_stack: list[tuple[int, int]] = field(default_factory=list)
    yield_resume: list[tuple[int, int]] = field(default_factory=list)
    trail: list[tuple[int, int]] = field(default_factory=list)
    # Deadlock watchdog: robot temporarily moves to a free floor cell, then resumes its phase.
    pull_over: bool = False
    last_deadlock_alert: float = -999.0
    task_id: Optional[str] = None
    # phase: to_pickup | pickup_dwell | to_destination | main_work | charging |
    #        leaving_charger | None
    phase: Optional[str] = None
    phase_timer: float = 0.0
    blocked_time: float = 0.0
    charging_intent: bool = False
    charge_done: bool = False
    charge_station: Optional[tuple[int, int]] = None
    charge_station_id: Optional[str] = None
    comm_loss_until: Optional[float] = None
    last_conflict_emit: float = -999.0
    last_charge_alert: float = -999.0
    workload: float = 0.0
    # statistics
    tasks_completed: int = 0
    tasks_failed: int = 0
    distance_travelled: float = 0.0
    busy_time: float = 0.0
    idle_time: float = 0.0
    charging_time: float = 0.0
    collisions_avoided: int = 0
    battery_consumed: float = 0.0
    tasks_assigned_total: int = 0

    @property
    def available(self) -> bool:
        return (
            self.status == RobotStatus.IDLE
            and not self.charging_intent
            and self.task_id is None
        )

    def est_operating_time(self) -> float:
        rate = self.battery_per_cell * self.speed + 0.05
        return round(self.battery / rate, 1) if rate > 0 else 0.0

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "type": self.type,
            "type_name": ROBOT_TYPE_SPECS.get(self.type, {}).get("name", self.type),
            "capabilities": list(self.capabilities),
            "speed": self.speed,
            "color": self.color,
            "battery": round(self.battery, 2),
            "battery_per_cell": self.battery_per_cell,
            "battery_per_second": self.battery_per_second,
            "status": self.status,
            "x": round(self.x, 4),
            "y": round(self.y, 4),
            "cell": list(self.cell),
            "target_cell": list(self.target_cell) if self.target_cell else None,
            "progress": round(self.progress, 4),
            "path": [list(c) for c in self.path],
            "task_id": self.task_id,
            "phase": self.phase,
            "charging_intent": self.charging_intent,
            "workload": self.workload,
            "est_operating_time": self.est_operating_time(),
            "tasks_completed": self.tasks_completed,
            "tasks_failed": self.tasks_failed,
            "tasks_assigned_total": self.tasks_assigned_total,
            "distance_travelled": round(self.distance_travelled, 3),
            "busy_time": round(self.busy_time, 2),
            "idle_time": round(self.idle_time, 2),
            "charging_time": round(self.charging_time, 2),
            "collisions_avoided": self.collisions_avoided,
            "battery_consumed": round(self.battery_consumed, 2),
        }


@dataclass
class TaskState:
    id: str
    type: str
    pickup_id: str
    destination_id: str
    priority: int
    required_capabilities: list[str]
    estimated_duration: float
    status: str = TaskStatus.PENDING
    assigned_robot_id: Optional[str] = None
    progress: float = 0.0
    work_done: float = 0.0
    reassign_count: int = 0
    auto_assign: bool = True
    failure_reason: Optional[str] = None
    created_sim_time: float = 0.0
    assigned_sim_time: Optional[float] = None
    started_sim_time: Optional[float] = None
    completed_sim_time: Optional[float] = None
    first_assigned_sim_time: Optional[float] = None
    pickup_cell: tuple[int, int] = (0, 0)
    destination_cell: tuple[int, int] = (0, 0)

    @property
    def remaining_work(self) -> float:
        return max(0.0, self.estimated_duration - self.work_done)

    @property
    def completion_time(self) -> Optional[float]:
        if self.completed_sim_time is None:
            return None
        return round(self.completed_sim_time - self.created_sim_time, 2)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "type": self.type,
            "type_label": TASK_TYPE_LABELS.get(self.type, self.type),
            "pickup_location_id": self.pickup_id,
            "destination_location_id": self.destination_id,
            "pickup_cell": list(self.pickup_cell),
            "destination_cell": list(self.destination_cell),
            "priority": self.priority,
            "required_capabilities": list(self.required_capabilities),
            "estimated_duration": self.estimated_duration,
            "assigned_robot_id": self.assigned_robot_id,
            "status": self.status,
            "progress": round(self.progress, 4),
            "work_done": round(self.work_done, 2),
            "reassign_count": self.reassign_count,
            "auto_assign": self.auto_assign,
            "failure_reason": self.failure_reason,
            "created_sim_time": round(self.created_sim_time, 2),
            "assigned_sim_time": self.assigned_sim_time,
            "started_sim_time": self.started_sim_time,
            "completed_sim_time": self.completed_sim_time,
            "completion_time": self.completion_time,
        }

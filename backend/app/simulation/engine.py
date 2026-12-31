"""Deterministic, framework-independent multi-robot warehouse simulation engine.

The engine owns all runtime simulation state (robots, tasks, reservations, dynamic
obstacles, statistics). It has no knowledge of FastAPI, SQLAlchemy or WebSockets:
persistence and broadcasting are attached through the `on_event` callback.
"""
from __future__ import annotations

import logging
import random
from collections import deque
from typing import Callable, Iterable, Optional

from .allocation import AllocationResult, check_eligibility, select_robot, task_trip_distance
from .coordinator import ReservationCoordinator
from .events import format_event
from .models import (
    DEFAULT_TASK_DURATIONS,
    PRIORITY_MAX,
    PRIORITY_MIN,
    ROBOT_TYPE_SPECS,
    TASK_REQUIRED_CAPABILITIES,
    EngineSettings,
    RobotAgent,
    RobotStatus,
    TaskState,
    TaskStatus,
    TaskType,
)
from .pathfinding import astar
from .warehouse import SPAWN_CELLS, Location, WarehouseMap

logger = logging.getLogger(__name__)
Cell = tuple[int, int]

DEFAULT_FLEET: list[str] = [
    "cleaning", "cleaning", "picking", "picking",
    "transport", "transport", "inspection", "inspection",
]

TYPE_NAME_PREFIX = {
    "cleaning": "Spark",
    "picking": "Picker",
    "transport": "Hauler",
    "inspection": "Scout",
}


class SimulationEngine:
    def __init__(
        self,
        warehouse: WarehouseMap | None = None,
        settings: EngineSettings | None = None,
        seed: int | None = None,
        on_event: Callable[[str, dict], None] | None = None,
    ) -> None:
        self.warehouse = warehouse or WarehouseMap()
        self.settings = settings or EngineSettings()
        self.seed = int(self.settings.seed if seed is None else seed)
        self.settings.seed = self.seed
        self.rng = random.Random(self.seed)
        self.coordinator = ReservationCoordinator()
        self.robots: dict[str, RobotAgent] = {}
        self.tasks: dict[str, TaskState] = {}
        self.dynamic_obstacles: set[Cell] = set()
        self.sim_time = 0.0
        self.tick_count = 0
        self.on_event = on_event
        self._task_seq = 0
        self._robot_seq = 0
        self._next_auto_task_time = self.settings.auto_generate_interval
        self.history: list[dict] = []
        self._last_sample_time = 0.0
        self._blocked_cache: set[Cell] | None = None
        self._assign_dirty = True
        self._last_assign_scan = -999.0
        self.stats: dict = {
            "tasks_created": 0,
            "tasks_completed": 0,
            "tasks_failed": 0,
            "tasks_cancelled": 0,
            "tasks_generated": 0,
            "reassignments": 0,
            "collisions_avoided": 0,
            "routes_recalculated": 0,
            "paths_blocked": 0,
            "pullovers": 0,
            "deadlocks_detected": 0,
            "charging_sessions": 0,
            "total_distance": 0.0,
            "battery_consumed": 0.0,
            "completion_times": [],
            "service_times": [],
        }

    # ------------------------------------------------------------------ events
    def _emit(self, event_type: str, **payload) -> None:
        payload.setdefault("sim_time", round(self.sim_time, 3))
        if self.on_event is not None:
            try:
                self.on_event(event_type, payload)
            except Exception:  # never let a listener break the simulation
                logger.exception("on_event listener failed for %s", event_type)

    # ------------------------------------------------------------------ setup
    def _default_robot_name(self, robot_type: str) -> str:
        prefix = TYPE_NAME_PREFIX.get(robot_type, "Robot")
        n = sum(1 for r in self.robots.values() if r.type == robot_type) + 1
        return f"{prefix}-{n}"

    def _cell_is_free_for_spawn(self, cell: Cell) -> bool:
        return (
            self.warehouse.is_walkable(cell)
            and cell not in self.dynamic_obstacles
            and self.coordinator.owner(cell) is None
            and cell not in self.warehouse.location_at
        )

    def _station_distance(self, cell: Cell) -> int:
        dists = [
            abs(cell[0] - loc.x) + abs(cell[1] - loc.y)
            for loc in self.warehouse.locations.values()
            if loc.kind != "obstacle"
        ]
        return min(dists) if dists else 99

    def _find_spawn_cell(self) -> Cell:
        # 1) dedicated bays, 2) plain-floor cells farthest from stations first (keeps docking
        # areas clear when many robots are added), 3) any free plain-floor cell, 4) any free cell
        for cell in SPAWN_CELLS:
            if self._cell_is_free_for_spawn(cell):
                return cell
        candidates: list[Cell] = []
        for y in range(self.warehouse.height):
            for x in range(self.warehouse.width):
                cell = (x, y)
                if self._cell_is_free_for_spawn(cell):
                    candidates.append(cell)
        if candidates:
            candidates.sort(key=lambda c: (-self._station_distance(c), c[1], c[0]))
            return candidates[0]
        for y in range(self.warehouse.height):
            for x in range(self.warehouse.width):
                cell = (x, y)
                if (
                    self.warehouse.is_walkable(cell)
                    and cell not in self.dynamic_obstacles
                    and self.coordinator.owner(cell) is None
                ):
                    return cell
        raise ValueError("No free cell available to spawn robot")

    def add_robot(
        self,
        robot_type: str,
        name: str | None = None,
        robot_id: str | None = None,
        cell: Cell | None = None,
        battery: float | None = None,
    ) -> RobotAgent:
        if robot_type not in ROBOT_TYPE_SPECS:
            raise ValueError(f"Unknown robot type: {robot_type}")
        spec = ROBOT_TYPE_SPECS[robot_type]
        if robot_id is None:
            n = self._robot_seq + 1
            while f"R-{n:02d}" in self.robots:
                n += 1
            robot_id = f"R-{n:02d}"
        elif robot_id in self.robots:
            raise ValueError(f"Robot id {robot_id} already exists")
        suffix = robot_id.split("-")[-1]
        if suffix.isdigit():
            self._robot_seq = max(self._robot_seq, int(suffix))
        if cell is not None:
            cell = (int(cell[0]), int(cell[1]))
            if not self.warehouse.is_walkable(cell):
                raise ValueError(f"Cell {cell} is not walkable")
            if cell in self.dynamic_obstacles:
                raise ValueError(f"Cell {cell} is blocked by an obstacle")
            if self.coordinator.owner(cell) is not None:
                raise ValueError(f"Cell {cell} is already occupied")
        else:
            cell = self._find_spawn_cell()
        batt = round(self.rng.uniform(75, 100), 1) if battery is None else max(0.0, min(100.0, float(battery)))
        robot = RobotAgent(
            id=robot_id,
            name=name or self._default_robot_name(robot_type),
            type=robot_type,
            capabilities=list(spec["capabilities"]),
            speed=float(spec["speed"]),
            battery=batt,
            color=spec["color"],
            battery_per_cell=float(spec["battery_per_cell"]),
            battery_per_second=float(spec["battery_per_second"]),
            x=float(cell[0]),
            y=float(cell[1]),
            cell=cell,
        )
        if robot.battery <= self.settings.low_battery:
            robot.charging_intent = True
        self.robots[robot_id] = robot
        self.coordinator.reserve(robot_id, cell)
        self._mark_assign_dirty()
        self._emit("ROBOT_ADDED", robot_id=robot.id, robot_name=robot.name, robot_type=robot.type)
        return robot

    def add_default_fleet(self) -> list[RobotAgent]:
        return [self.add_robot(t) for t in DEFAULT_FLEET]

    def remove_robot(self, robot_id: str) -> None:
        robot = self.robots.get(robot_id)
        if robot is None:
            raise KeyError(robot_id)
        task = self.tasks.get(robot.task_id) if robot.task_id else None
        if task is not None and task.status not in TaskStatus.TERMINAL:
            self._abort_task_for_robot(robot, task, "ROBOT_REMOVED")
        self.coordinator.release_all(robot_id)
        del self.robots[robot_id]
        self._invalidate_blocked()
        self._mark_assign_dirty()
        self._emit("ROBOT_REMOVED", robot_id=robot_id, robot_name=robot.name)

    def set_task_sequence(self, n: int) -> None:
        self._task_seq = max(self._task_seq, int(n))

    def set_robot_sequence(self, n: int) -> None:
        self._robot_seq = max(self._robot_seq, int(n))

    # ------------------------------------------------------------------ tasks
    def create_task(
        self,
        task_type: str,
        pickup_id: str,
        destination_id: str | None = None,
        priority: int = 3,
        auto_assign: bool = True,
        estimated_duration: float | None = None,
        task_id: str | None = None,
    ) -> TaskState:
        if task_type not in TaskType.ALL:
            raise ValueError(f"Unknown task type: {task_type}")
        pickup = self.warehouse.location(pickup_id)
        if pickup is None or pickup.kind == "obstacle":
            raise ValueError(f"Invalid pickup location: {pickup_id}")
        if destination_id is None:
            if task_type in (TaskType.CLEANING, TaskType.INSPECTION):
                destination_id = pickup_id
            else:
                raise ValueError("destination_location_id is required for this task type")
        dest = self.warehouse.location(destination_id)
        if dest is None or dest.kind == "obstacle":
            raise ValueError(f"Invalid destination location: {destination_id}")
        priority = int(priority)
        if not (PRIORITY_MIN <= priority <= PRIORITY_MAX):
            raise ValueError(f"Priority must be between {PRIORITY_MIN} and {PRIORITY_MAX}")
        duration = (
            float(estimated_duration)
            if estimated_duration is not None
            else DEFAULT_TASK_DURATIONS[task_type]
        )
        if not (0.5 <= duration <= 600.0):
            raise ValueError("estimated_duration must be between 0.5 and 600 seconds")

        if task_id is None:
            self._task_seq += 1
            task_id = f"T-{self._task_seq:04d}"
        elif task_id in self.tasks:
            raise ValueError(f"Task id {task_id} already exists")
        elif task_id.startswith("T-") and task_id[2:].isdigit():
            self._task_seq = max(self._task_seq, int(task_id[2:]))

        task = TaskState(
            id=task_id,
            type=task_type,
            pickup_id=pickup_id,
            destination_id=destination_id,
            priority=priority,
            required_capabilities=list(TASK_REQUIRED_CAPABILITIES[task_type]),
            estimated_duration=duration,
            auto_assign=bool(auto_assign),
            created_sim_time=round(self.sim_time, 3),
            pickup_cell=(pickup.x, pickup.y),
            destination_cell=(dest.x, dest.y),
        )
        self.tasks[task_id] = task
        self.stats["tasks_created"] += 1
        self._emit(
            "TASK_CREATED",
            task_id=task_id,
            task_type=task_type,
            priority=priority,
            pickup_location_id=pickup_id,
            destination_location_id=destination_id,
            auto_assign=bool(auto_assign),
        )
        if auto_assign:
            self._try_assign(task)
        return task

    def _random_task_spec(self) -> tuple[str, str, str]:
        task_type = self.rng.choice(list(TaskType.ALL))
        if task_type in (TaskType.CLEANING, TaskType.INSPECTION):
            kind = "cleaning" if task_type == TaskType.CLEANING else "inspection"
            zone = self.rng.choice(self.warehouse.stations(kind))
            return task_type, zone.id, zone.id
        if task_type == TaskType.PICKING:
            pickup = self.rng.choice(self.warehouse.stations("pickup"))
            dest = self.rng.choice(self.warehouse.stations("destination"))
            return task_type, pickup.id, dest.id
        origins = self.warehouse.stations("pickup") + self.warehouse.stations("loading")
        dests = self.warehouse.stations("destination") + self.warehouse.stations("unloading")
        return task_type, self.rng.choice(origins).id, self.rng.choice(dests).id

    def generate_sample_tasks(self, count: int = 3, auto_assign: bool = True) -> list[TaskState]:
        count = max(0, min(int(count), 50))
        created: list[TaskState] = []
        for _ in range(count):
            task_type, pickup_id, dest_id = self._random_task_spec()
            priority = self.rng.choice([2, 3, 3, 4, 5])
            created.append(self.create_task(task_type, pickup_id, dest_id, priority, auto_assign))
        self.stats["tasks_generated"] += len(created)
        self._emit("TASK_GENERATED", count=len(created))
        return created

    def assign_task(self, task_id: str, robot_id: str | None = None) -> tuple[bool, str]:
        task = self.tasks.get(task_id)
        if task is None:
            return False, "Task not found"
        if task.status != TaskStatus.PENDING:
            return False, f"Task is {task.status}; only PENDING tasks can be assigned"
        blocked = self._blocked_cells()
        if robot_id:
            robot = self.robots.get(robot_id)
            if robot is None:
                return False, "Robot not found"
            distance = task_trip_distance(self.warehouse, task, robot.cell, blocked)
            reason = check_eligibility(robot, task, self.warehouse, self.settings, blocked, distance)
            if reason is not None:
                return False, f"Robot {robot_id} rejected: {reason}"
            if not self._bind(robot, task, reason="MANUAL"):
                return False, f"Robot {robot_id} cannot reach the task locations"
            return True, f"Task {task_id} assigned to {robot_id}"
        task.auto_assign = True
        if self._try_assign(task):
            return True, f"Task {task_id} assigned to {task.assigned_robot_id}"
        return False, "No eligible robot available"

    def cancel_task(self, task_id: str) -> tuple[bool, str]:
        task = self.tasks.get(task_id)
        if task is None:
            return False, "Task not found"
        if task.status in TaskStatus.TERMINAL:
            return False, f"Task already {task.status}"
        robot = self.robots.get(task.assigned_robot_id) if task.assigned_robot_id else None
        robot_id = robot.id if robot else None
        if robot is not None:
            robot.task_id = None
            robot.phase = None
            robot.phase_timer = 0.0
            robot.workload = 0.0
            robot.yielding = False
            robot.yield_stack = []
            robot.yield_resume = []
            robot.pull_over = False
            if robot.target_cell is None:
                robot.path = []
                robot.blocked_time = 0.0
                if robot.status not in RobotStatus.UNAVAILABLE:
                    self._set_status(robot, RobotStatus.IDLE)
                    self._go_idle_or_charge(robot)
            else:
                robot.path = [robot.target_cell]
        task.assigned_robot_id = None
        task.status = TaskStatus.CANCELLED
        task.failure_reason = "CANCELLED_BY_ADMIN"
        self.stats["tasks_cancelled"] += 1
        self._emit("TASK_CANCELLED", task_id=task.id, task_type=task.type, robot_id=robot_id, reason="CANCELLED_BY_ADMIN")
        return True, f"Task {task_id} cancelled"

    # ------------------------------------------------------------------ allocation helpers
    def _invalidate_blocked(self) -> None:
        self._blocked_cache = None

    def _blocked_cells(self) -> set[Cell]:
        """Walkability obstacles: static + dynamic obstacles + unavailable robots' cells.

        The result is cached for the duration of a tick; callers must not mutate it.
        """
        if self._blocked_cache is None:
            blocked: set[Cell] = set(self.warehouse.static_blocked) | set(self.dynamic_obstacles)
            for robot in self.robots.values():
                if robot.status in RobotStatus.UNAVAILABLE:
                    blocked.add(robot.cell)
                    if robot.target_cell is not None:
                        blocked.add(robot.target_cell)
            self._blocked_cache = blocked
        return self._blocked_cache

    def _mark_assign_dirty(self) -> None:
        self._assign_dirty = True

    def _task_priority(self, robot: RobotAgent) -> int:
        task = self.tasks.get(robot.task_id) if robot.task_id else None
        return task.priority if task is not None else 0

    def _station_loads(self) -> dict[str, int]:
        """Number of active (assigned/in-progress) tasks targeting each station/zone."""
        loads: dict[str, int] = {}
        for t in self.tasks.values():
            if t.status in (TaskStatus.ASSIGNED, TaskStatus.IN_PROGRESS):
                for sid in {t.pickup_id, t.destination_id}:
                    loads[sid] = loads.get(sid, 0) + 1
        return loads

    def _busy_stations(self, task: TaskState) -> list[str]:
        capacity = max(1, int(self.settings.station_capacity))
        loads = self._station_loads()
        return [sid for sid in sorted({task.pickup_id, task.destination_id}) if loads.get(sid, 0) >= capacity]

    def _try_assign(self, task: TaskState, excluded: Iterable[str] | None = None) -> bool:
        if task.status != TaskStatus.PENDING:
            return False
        # Station slot control: avoid crowding docking stations beyond their capacity.
        if self._busy_stations(task):
            return False
        excluded_set = set(excluded or ())
        while True:
            blocked = self._blocked_cells()
            result: AllocationResult = select_robot(
                self.robots.values(), task, self.warehouse, self.settings, blocked, exclude=excluded_set
            )
            if result.best_robot_id is None:
                return False
            robot = self.robots[result.best_robot_id]
            if self._bind(robot, task, reason="AUTO", score=result.best_score):
                return True
            excluded_set.add(robot.id)

    def allocation_preview(self, task_id: str) -> dict:
        """Explain the current allocation decision for a pending task."""
        task = self.tasks.get(task_id)
        if task is None:
            raise KeyError(task_id)
        busy = self._busy_stations(task)
        if busy:
            return {
                "task_id": task_id,
                "best_robot_id": None,
                "best_score": None,
                "scores": {},
                "rejected": {
                    r.id: f"station slot busy: {', '.join(busy)} at capacity "
                    f"({self.settings.station_capacity}) — task queued"
                    for r in sorted(self.robots.values(), key=lambda x: x.id)
                },
                "station_available": False,
            }
        result = select_robot(self.robots.values(), task, self.warehouse, self.settings, self._blocked_cells())
        return {
            "task_id": task_id,
            "best_robot_id": result.best_robot_id,
            "best_score": result.best_score,
            "scores": result.scores,
            "rejected": result.rejected,
            "station_available": True,
        }

    def _bind(self, robot: RobotAgent, task: TaskState, reason: str = "AUTO", score: float | None = None) -> bool:
        if robot.target_cell is not None:
            return False
        blocked = self._blocked_cells()
        res = astar(self.warehouse, robot.cell, task.pickup_cell, blocked, self._route_penalties(robot))
        if not res.found:
            self.stats["paths_blocked"] += 1
            self._emit(
                "PATH_BLOCKED",
                robot_id=robot.id,
                robot_name=robot.name,
                task_id=task.id,
                cell=list(task.pickup_cell),
                message=f"no route from {robot.cell} to pickup {task.pickup_id}",
            )
            return False
        task.assigned_robot_id = robot.id
        task.status = TaskStatus.ASSIGNED
        task.assigned_sim_time = round(self.sim_time, 3)
        if task.first_assigned_sim_time is None:
            task.first_assigned_sim_time = self.sim_time
        robot.task_id = task.id
        robot.workload = 1.0
        robot.phase = "to_pickup"
        robot.phase_timer = 0.0
        robot.blocked_time = 0.0
        robot.charging_intent = False
        robot.charge_done = False
        robot.yielding = False
        robot.yield_stack = []
        robot.yield_resume = []
        robot.pull_over = False
        robot.trail = [robot.cell]
        robot.path = [tuple(c) for c in res.path[1:]]
        robot.tasks_assigned_total += 1
        self._set_status(robot, RobotStatus.MOVING)
        self._emit(
            "TASK_ASSIGNED",
            task_id=task.id,
            task_type=task.type,
            robot_id=robot.id,
            robot_name=robot.name,
            reason=reason,
            score=score,
        )
        if not robot.path:
            self._on_path_complete(robot)
        return True

    def _abort_task_for_robot(
        self, robot: RobotAgent, task: TaskState, reason: str, fail_if_unassigned: bool = False
    ) -> bool:
        """Release a task from a robot, preserve its progress and try to reassign it."""
        task.assigned_robot_id = None
        task.reassign_count += 1
        task.status = TaskStatus.PENDING
        task.failure_reason = None
        self.stats["reassignments"] += 1
        robot.task_id = None
        robot.phase = None
        robot.phase_timer = 0.0
        robot.workload = 0.0
        robot.yielding = False
        robot.yield_stack = []
        robot.yield_resume = []
        robot.pull_over = False
        self._emit(
            "TASK_REASSIGNED",
            task_id=task.id,
            task_type=task.type,
            from_robot_id=robot.id,
            from_robot_name=robot.name,
            to_robot_id=None,
            reason=reason,
            count=task.reassign_count,
        )
        assigned = self._try_assign(task)
        if assigned:
            # enrich the reassignment alert with the new robot id (already emitted)
            pass
        if not assigned and fail_if_unassigned:
            task.status = TaskStatus.FAILED
            task.failure_reason = reason
            robot.tasks_failed += 1
            self.stats["tasks_failed"] += 1
            self._emit("TASK_FAILED", task_id=task.id, task_type=task.type, reason=reason)
        return assigned

    # ------------------------------------------------------------------ tick
    def tick(self, dt: float) -> None:
        if dt <= 0:
            return
        dt = min(float(dt), 2.0)
        self._handle_comm_recovery()
        for robot in sorted(self.robots.values(), key=lambda r: r.id):
            self._advance_transit(robot, dt)
        for robot in self._movement_order():
            self._process_movement(robot, dt)
        for robot in self.robots.values():
            self._process_timers(robot, dt)
        self._schedule_charging()
        self._assign_pending()
        self._auto_generate()
        for robot in self.robots.values():
            self._account_utilization(robot, dt)
        self.sim_time = round(self.sim_time + dt, 6)
        self.tick_count += 1
        self._maybe_sample()

    def _movement_order(self) -> list[RobotAgent]:
        return sorted(self.robots.values(), key=lambda r: (-self._task_priority(r), r.id))

    def _set_status(self, robot: RobotAgent, status: str) -> None:
        robot.status = status

    # ------------------------------------------------------------------ transit
    def _advance_transit(self, robot: RobotAgent, dt: float) -> None:
        if robot.target_cell is None:
            return
        origin = robot.cell
        dest = robot.target_cell
        step = robot.speed * dt
        remaining = 1.0 - robot.progress
        moved = min(step, remaining)
        robot.progress += moved
        active = robot.status not in RobotStatus.UNAVAILABLE
        if active and moved > 0:
            robot.distance_travelled += moved
            self.stats["total_distance"] += moved
            self._drain_battery(robot, moved * robot.battery_per_cell)
        frac = min(1.0, robot.progress)
        robot.x = origin[0] + (dest[0] - origin[0]) * frac
        robot.y = origin[1] + (dest[1] - origin[1]) * frac
        if robot.progress >= 1.0 - 1e-9:
            robot.progress = 0.0
            robot.cell = dest
            robot.prev_cell = origin
            robot.target_cell = None
            robot.x = float(dest[0])
            robot.y = float(dest[1])
            self.coordinator.release(robot.id, origin)
            if not robot.trail or robot.trail[-1] != dest:
                robot.trail.append(dest)
                if len(robot.trail) > 64:
                    robot.trail = robot.trail[-64:]
            if robot.path and robot.path[0] == dest:
                robot.path.pop(0)
            if robot.yielding:
                return  # back-off in progress; _continue_yield decides when to resume
            if robot.status in RobotStatus.UNAVAILABLE:
                self._invalidate_blocked()
                return
            if not robot.path:
                self._on_path_complete(robot)

    def _on_path_complete(self, robot: RobotAgent) -> None:
        if robot.status in RobotStatus.UNAVAILABLE:
            return
        if robot.pull_over:
            # Arrived at the pull-over cell: resume the original phase/route from here.
            robot.pull_over = False
            robot.path = []
            if self._replan(robot, reason="RESUME_AFTER_PULLOVER"):
                return
            if self._phase_goal(robot) is None:
                self._go_idle_or_charge(robot)
            else:
                self._handle_unreachable(robot)
            return
        phase = robot.phase
        if phase == "charging":
            self._start_charging(robot)
        elif phase in ("leaving_charger", "parking"):
            robot.phase = None
            robot.charge_done = False
            if phase == "leaving_charger":
                robot.charge_station = None
                robot.charge_station_id = None
            self._go_idle_or_charge(robot)
        elif phase == "to_pickup":
            task = self.tasks.get(robot.task_id) if robot.task_id else None
            if task is None:
                robot.phase = None
                self._go_idle_or_charge(robot)
                return
            if task.pickup_id == task.destination_id:
                self._begin_work(robot, task)
            else:
                robot.phase = "pickup_dwell"
                robot.phase_timer = self.settings.pickup_dwell
                self._set_status(robot, RobotStatus.EXECUTING)
                self._mark_in_progress(task)
        elif phase == "to_destination":
            task = self.tasks.get(robot.task_id) if robot.task_id else None
            if task is None:
                robot.phase = None
                self._go_idle_or_charge(robot)
                return
            self._begin_work(robot, task)
        else:
            self._go_idle_or_charge(robot)

    def _mark_in_progress(self, task: TaskState) -> None:
        if task.status == TaskStatus.IN_PROGRESS:
            return
        task.status = TaskStatus.IN_PROGRESS
        if task.started_sim_time is None:
            task.started_sim_time = round(self.sim_time, 3)
        robot = self.robots.get(task.assigned_robot_id) if task.assigned_robot_id else None
        self._emit(
            "TASK_STARTED",
            task_id=task.id,
            task_type=task.type,
            robot_id=robot.id if robot else task.assigned_robot_id,
            robot_name=robot.name if robot else None,
        )

    def _begin_work(self, robot: RobotAgent, task: TaskState) -> None:
        self._mark_in_progress(task)
        robot.phase = "main_work"
        robot.phase_timer = max(0.5, task.remaining_work)
        self._set_status(robot, RobotStatus.EXECUTING)

    def _complete_task(self, robot: RobotAgent, task: TaskState) -> None:
        task.status = TaskStatus.COMPLETED
        task.progress = 1.0
        task.completed_sim_time = round(self.sim_time, 3)
        task.assigned_robot_id = robot.id
        robot.tasks_completed += 1
        robot.task_id = None
        robot.phase = None
        robot.phase_timer = 0.0
        robot.workload = 0.0
        robot.path = []
        self.stats["tasks_completed"] += 1
        created_to_done = max(0.0, task.completed_sim_time - task.created_sim_time)
        self.stats["completion_times"].append(created_to_done)
        if task.first_assigned_sim_time is not None:
            self.stats["service_times"].append(
                max(0.0, task.completed_sim_time - task.first_assigned_sim_time)
            )
        self._emit(
            "TASK_COMPLETED",
            task_id=task.id,
            task_type=task.type,
            robot_id=robot.id,
            robot_name=robot.name,
            completion_time=round(created_to_done, 2),
        )
        self._go_idle_or_charge(robot)

    # ------------------------------------------------------------------ battery
    def _drain_battery(self, robot: RobotAgent, amount: float) -> bool:
        """Returns True when the robot failed due to battery depletion."""
        if amount <= 0 or robot.status in RobotStatus.UNAVAILABLE:
            return False
        before = robot.battery
        after = max(0.0, before - amount)
        robot.battery = after
        consumed = before - after
        robot.battery_consumed += consumed
        self.stats["battery_consumed"] += consumed
        low = self.settings.low_battery
        critical = self.settings.critical_battery
        if before > low >= after:
            self._emit("ROBOT_LOW_BATTERY", robot_id=robot.id, robot_name=robot.name, battery=round(after, 1))
        if before > critical >= after:
            self._emit("ROBOT_CRITICAL_BATTERY", robot_id=robot.id, robot_name=robot.name, battery=round(after, 1))
        if after <= 0.0:
            self._deplete_robot(robot)
            return True
        return False

    def _deplete_robot(self, robot: RobotAgent) -> None:
        task = self.tasks.get(robot.task_id) if robot.task_id else None
        robot.status = RobotStatus.FAILED
        self._invalidate_blocked()
        robot.charging_intent = False
        robot.pull_over = False
        if task is not None:
            if robot.target_cell is None:
                robot.path = []
            self._abort_task_for_robot(robot, task, "BATTERY_DEPLETED")
        robot.phase = None
        robot.phase_timer = 0.0
        if robot.target_cell is None:
            robot.path = []
        self._emit("ROBOT_FAILED", robot_id=robot.id, robot_name=robot.name, reason="Battery depleted", cell=list(robot.cell))

    # ------------------------------------------------------------------ movement
    def _has_right_of_way(self, robot: RobotAgent, other: RobotAgent | None) -> bool:
        if other is None:
            return True
        mine = self._task_priority(robot)
        theirs = self._task_priority(other)
        if mine != theirs:
            return mine > theirs
        return robot.id < other.id

    def _process_movement(self, robot: RobotAgent, dt: float) -> None:
        if robot.status in RobotStatus.UNAVAILABLE:
            robot.blocked_time = 0.0
            return
        if robot.target_cell is not None:
            return
        if robot.yielding:
            self._continue_yield(robot, dt)
            return
        if robot.status in (RobotStatus.EXECUTING, RobotStatus.CHARGING):
            return
        if not robot.path:
            if (
                robot.status == RobotStatus.MOVING
                and robot.task_id is None
                and not robot.charging_intent
                and robot.phase is None
            ):
                self._go_idle_or_charge(robot)
            return
        nxt = robot.path[0]
        blocked = self._blocked_cells()
        if not self.warehouse.is_walkable(nxt) or nxt in blocked:
            if not self._replan(robot, reason="PATH_BLOCKED"):
                self._handle_unreachable(robot)
            return
        owner = self.coordinator.owner(nxt)
        if owner is None or owner == robot.id:
            if not self.coordinator.try_reserve(robot.id, nxt):
                return
            robot.target_cell = nxt
            robot.progress = 0.0
            robot.blocked_time = 0.0
            self._set_status(robot, RobotStatus.MOVING)
            return
        # Next cell is reserved by another robot: wait and record the conflict.
        other = self.robots.get(owner)
        robot.blocked_time += dt
        if robot.status == RobotStatus.MOVING and robot.blocked_time > 0.25:
            self._set_status(robot, RobotStatus.WAITING)
        if self.sim_time - robot.last_conflict_emit >= 1.5:
            robot.last_conflict_emit = self.sim_time
            robot.collisions_avoided += 1
            self.stats["collisions_avoided"] += 1
            self._emit(
                "COLLISION_CONFLICT",
                robot_id=robot.id,
                robot_name=robot.name,
                other_robot_id=owner,
                cell=list(nxt),
                action="WAIT" if not self._has_right_of_way(robot, other) else "YIELD",
            )
        if robot.blocked_time >= self.settings.reroute_delay:
            self._resolve_block(robot, other, nxt)

    @staticmethod
    def _reset_yield(robot: RobotAgent) -> None:
        robot.yielding = False
        robot.yield_stack = []
        robot.yield_resume = []

    def _yield_back(self, robot: RobotAgent) -> None:
        """The lower-priority robot in a head-on situation backs out of the way."""
        if robot.target_cell is not None or not robot.path or robot.yielding:
            return
        robot.yielding = True
        robot.yield_stack = []
        robot.yield_resume = list(robot.path)
        robot.path = []
        robot.blocked_time = 0.0
        self._continue_yield(robot, 0.0)

    def _continue_yield(self, robot: RobotAgent, dt: float) -> None:
        if robot.target_cell is not None:
            return
        # If we have backed out of some cells, try to resume once the way is clear.
        if robot.yield_stack:
            fwd = robot.yield_stack[-1]
            blocked = self._blocked_cells()
            if (
                self.coordinator.is_free_for(fwd, robot.id)
                and self.warehouse.is_walkable(fwd)
                and fwd not in blocked
            ):
                robot.path = list(reversed(robot.yield_stack)) + list(robot.yield_resume)
                robot.yield_stack = []
                robot.yield_resume = []
                robot.yielding = False
                robot.blocked_time = 0.0
                return
        # Otherwise keep backing up along the trail while it is safe to do so.
        if len(robot.trail) >= 2:
            back = robot.trail[-2]
            blocked = self._blocked_cells()
            if (
                back != robot.cell
                and self.coordinator.is_free_for(back, robot.id)
                and self.warehouse.is_walkable(back)
                and back not in blocked
            ):
                if not self.coordinator.try_reserve(robot.id, back):
                    return
                robot.yield_stack.append(robot.trail.pop())
                robot.target_cell = back
                robot.progress = 0.0
                robot.blocked_time = 0.0
                self._set_status(robot, RobotStatus.MOVING)
                return
        if not robot.yield_stack and len(robot.trail) < 2:
            # Nowhere to back up: abandon the yield and restore the original route.
            robot.path = list(robot.yield_resume)
            robot.yield_resume = []
            robot.yielding = False
            robot.blocked_time = 0.0
            return
        robot.blocked_time += dt
        if robot.status == RobotStatus.MOVING:
            self._set_status(robot, RobotStatus.WAITING)
        # Deadlock watchdog: a yielding robot that cannot resume or back up further pulls
        # over to the nearest free floor cell so the conflict can clear.
        if robot.blocked_time >= self.settings.deadlock_timeout and not robot.pull_over:
            forward = robot.yield_stack[-1] if robot.yield_stack else (robot.path[0] if robot.path else robot.cell)
            if not self._attempt_pull_over(robot):
                self._maybe_report_deadlock(robot, forward)

    def _wants_cell(self, other: RobotAgent, cell: Cell) -> bool:
        """True when `other` is trying to enter `cell` (including while backing out of it)."""
        if other.target_cell == cell:
            return True
        if other.path and other.path[0] == cell:
            return True
        if other.yielding:
            if other.yield_stack and other.yield_stack[-1] == cell:
                return True
            if not other.yield_stack and other.yield_resume and other.yield_resume[0] == cell:
                return True
        return False

    def _attempt_pull_over(self, robot: RobotAgent) -> bool:
        """Move a stuck robot to the nearest reachable free floor cell, then resume its phase."""
        if robot.pull_over or robot.target_cell is not None:
            return False
        if robot.status in RobotStatus.UNAVAILABLE or robot.status in (RobotStatus.EXECUTING, RobotStatus.CHARGING):
            return False
        route = self._find_parking_route(robot)
        if not route:
            return False
        origin = robot.cell
        self._reset_yield(robot)
        robot.pull_over = True
        robot.path = route
        robot.trail = [origin]
        robot.blocked_time = 0.0
        self._set_status(robot, RobotStatus.MOVING)
        self.stats["pullovers"] = self.stats.get("pullovers", 0) + 1
        self._emit(
            "ROBOT_PULLED_OVER",
            robot_id=robot.id,
            robot_name=robot.name,
            cell=list(origin),
            to=list(route[-1]),
        )
        return True

    def _maybe_report_deadlock(self, robot: RobotAgent, cell: Cell) -> None:
        if self.sim_time - robot.last_deadlock_alert < 4.0:
            return
        robot.last_deadlock_alert = self.sim_time
        self.stats["deadlocks_detected"] = self.stats.get("deadlocks_detected", 0) + 1
        self._emit(
            "DEADLOCK_DETECTED",
            robot_id=robot.id,
            robot_name=robot.name,
            cell=list(cell),
            other_robot_id=None,
            detail="no reachable free floor cell available to pull over",
        )

    def _blocker_cells(self, other: RobotAgent) -> set[Cell]:
        """Every cell currently reserved by a robot (anchor, in-transit target, claims)."""
        cells = set(self.coordinator.cells_of(other.id))
        cells.add(other.cell)
        if other.target_cell is not None:
            cells.add(other.target_cell)
        return cells

    def _reroute_around(self, robot: RobotAgent, other: RobotAgent) -> bool:
        """Replan for a blocked robot.

        Preference 1: a route that avoids every cell currently reserved by other robots
        (prevents flip-flopping between two blocked alternatives). Preference 2, only when
        no all-free route exists: a route that avoids just the blocker (normal traffic
        where waiting behind other moving robots is expected).
        """
        if robot.target_cell is not None:
            return False
        blocker = self._blocker_cells(other)
        all_other = self.coordinator.cells_owned_by_others(robot.id) | {other.cell}
        candidates: list[list[Cell]] = []
        free_route = self._compute_route(robot, blocker | all_other)
        if free_route is not None:
            candidates.append(free_route)
        blocker_only = self._compute_route(robot, blocker)
        if blocker_only is not None and blocker_only not in candidates:
            candidates.append(blocker_only)
        for cand in candidates:
            if not cand:
                continue
            if robot.path and cand == robot.path:
                continue
            self._apply_route(robot, cand, "COLLISION_REROUTE")
            return True
        return False

    def _resolve_block(self, robot: RobotAgent, other: RobotAgent | None, nxt: Cell) -> None:
        if other is None:
            return
        # A parked idle robot blocking the way is politely asked to move aside.
        if (
            other.status == RobotStatus.IDLE
            and other.task_id is None
            and not other.charging_intent
            and other.target_cell is None
        ):
            # Avoid the requester's whole remaining path so the idle robot never parks on
            # the alternative route the requester would switch to (prevents flip-flopping).
            avoid = {robot.cell, nxt} | set(robot.path)
            if self._make_way(other, avoid=avoid):
                return
        head_on = self._wants_cell(other, robot.cell)
        threshold = self.settings.deadlock_timeout
        if robot.blocked_time >= threshold:
            # Deadlock watchdog: any robot stuck too long pulls over to break the gridlock.
            if self._attempt_pull_over(robot):
                return
            if robot.blocked_time >= threshold * 2 and not self._has_right_of_way(robot, other):
                self._maybe_report_deadlock(robot, robot.cell)
        if not self._has_right_of_way(robot, other):
            # Only the robot with right-of-way may independently reroute around the other
            # robot. If both dodged each other simultaneously they can pick the same
            # detour and livelock, so the lower-priority robot just yields (backs up when
            # head-on) or waits for the other robot to clear.
            if head_on:
                self._yield_back(robot)
            return
        if self._reroute_around(robot, other):
            return
        if not head_on and other.status not in RobotStatus.UNAVAILABLE:
            return
        prev = robot.prev_cell
        if prev is None or prev == robot.cell:
            return
        if prev in self._blocked_cells() or not self.warehouse.is_walkable(prev):
            return
        if self.coordinator.owner(prev) not in (None, robot.id):
            return
        if not robot.path:
            return
        goal = robot.path[-1]
        blocked = (
            self._blocked_cells()
            | {nxt, robot.cell}
            | self.coordinator.cells_owned_by_others(robot.id)
        )
        res = astar(self.warehouse, prev, goal, blocked)
        if not res.found:
            return
        if not self.coordinator.try_reserve(robot.id, prev):
            return
        # Back up to the previous cell, then follow the rerouted path around the blocker.
        robot.path = [prev] + [tuple(c) for c in res.path[1:]]
        robot.target_cell = prev
        robot.progress = 0.0
        robot.blocked_time = 0.0
        self._set_status(robot, RobotStatus.MOVING)
        self.stats["routes_recalculated"] += 1
        self._emit(
            "ROUTE_RECALCULATED",
            robot_id=robot.id,
            robot_name=robot.name,
            reason="YIELD",
            steps=len(robot.path),
            cost=len(robot.path),
        )

    def _phase_goal(self, robot: RobotAgent) -> Cell | None:
        if robot.phase in ("to_pickup", "pickup_dwell", "to_destination", "main_work"):
            task = self.tasks.get(robot.task_id) if robot.task_id else None
            if task is None:
                return None
            if robot.phase == "to_pickup":
                return task.pickup_cell
            return task.destination_cell
        if robot.phase == "charging":
            return robot.charge_station
        return None

    def _route_penalties(self, robot: RobotAgent) -> dict[Cell, float]:
        """Soft traversal costs for cells occupied by stationary robots.

        Routing prefers to go around parked/executing/waiting robots instead of walking
        into them and triggering make-way churn; the penalty is finite so a robot can
        still push through when there is no reasonable alternative.
        """
        penalties: dict[Cell, float] = {}
        for other in self.robots.values():
            if other.id == robot.id:
                continue
            if other.status in (RobotStatus.OFFLINE, RobotStatus.FAILED):
                continue  # hard-blocked already
            if other.status != RobotStatus.MOVING:
                penalties[other.cell] = max(penalties.get(other.cell, 0.0), 12.0)
        return penalties

    def _compute_route(
        self,
        robot: RobotAgent,
        extra_blocked: Iterable[Cell] = frozenset(),
        use_penalties: bool = True,
    ) -> list[Cell] | None:
        """A* from the robot's cell to its current goal; None when unreachable."""
        goal = robot.path[-1] if robot.path else self._phase_goal(robot)
        if goal is None:
            return None
        blocked = self._blocked_cells() | set(extra_blocked)
        penalties = self._route_penalties(robot) if use_penalties else None
        res = astar(self.warehouse, robot.cell, goal, blocked, penalties)
        if not res.found:
            return None
        return [tuple(c) for c in res.path[1:]]

    def _apply_route(self, robot: RobotAgent, new_path: list[Cell], reason: str) -> None:
        robot.path = new_path
        # Note: blocked_time is only reset once the robot actually starts moving, so a
        # futile sequence of replans cannot postpone the deadlock watchdog forever.
        self.stats["routes_recalculated"] += 1
        self._emit(
            "ROUTE_RECALCULATED",
            robot_id=robot.id,
            robot_name=robot.name,
            reason=reason,
            steps=len(new_path),
            cost=len(new_path),
        )
        if not new_path:
            self._on_path_complete(robot)

    def _replan(self, robot: RobotAgent, extra_blocked: Iterable[Cell] = frozenset(), reason: str = "REPLAN") -> bool:
        if robot.target_cell is not None:
            return False
        new_path = self._compute_route(robot, extra_blocked)
        if new_path is None:
            return False
        if robot.path and new_path == robot.path:
            # No better route exists; keep waiting without spamming recalculation events.
            return False
        self._apply_route(robot, new_path, reason)
        return True

    def _handle_unreachable(self, robot: RobotAgent) -> None:
        if robot.pull_over:
            # The pull-over route itself was blocked: abandon it and retry the original goal.
            robot.pull_over = False
            robot.path = []
            if self._replan(robot, reason="PATH_BLOCKED"):
                return
        task = self.tasks.get(robot.task_id) if robot.task_id else None
        if task is not None:
            self.stats["paths_blocked"] += 1
            self._emit(
                "PATH_BLOCKED",
                robot_id=robot.id,
                robot_name=robot.name,
                task_id=task.id,
                cell=list(robot.cell),
                message=f"no route for {task.id}",
            )
            self._abort_task_for_robot(robot, task, "PATH_BLOCKED", fail_if_unassigned=True)
            robot.path = []
            robot.phase = None
            if robot.target_cell is None:
                self._set_status(robot, RobotStatus.IDLE)
                self._go_idle_or_charge(robot)
            return
        if robot.phase == "leaving_charger":
            # Could not leave the charger cell right now; retry shortly.
            robot.path = []
            robot.phase = "charging"
            robot.charge_done = True
            self._set_status(robot, RobotStatus.CHARGING)
            return
        if robot.phase == "parking":
            # The chosen parking cell became unavailable; find another one.
            route = self._find_parking_route(robot)
            if route:
                robot.path = route
                robot.trail = [robot.cell]
                robot.blocked_time = 0.0
                self._set_status(robot, RobotStatus.MOVING)
                return
            robot.path = []
            robot.phase = None
            self._set_status(robot, RobotStatus.IDLE)
            return
        self.stats["paths_blocked"] += 1
        if self.sim_time - robot.last_charge_alert > 3.0:
            robot.last_charge_alert = self.sim_time
            self._emit(
                "PATH_BLOCKED",
                robot_id=robot.id,
                robot_name=robot.name,
                task_id=None,
                cell=list(robot.cell),
                message="Charging station unreachable",
            )
        if robot.phase == "charging" and robot.charge_station and robot.charge_station != robot.cell:
            self.coordinator.release(robot.id, robot.charge_station)
        robot.phase = None
        robot.charge_station = None
        robot.charge_station_id = None
        robot.path = []
        if robot.status not in RobotStatus.UNAVAILABLE:
            self._set_status(robot, RobotStatus.WAITING)

    # ------------------------------------------------------------------ timers
    def _process_timers(self, robot: RobotAgent, dt: float) -> None:
        if robot.target_cell is not None:
            return
        if robot.status == RobotStatus.EXECUTING and robot.phase in ("pickup_dwell", "main_work"):
            task = self.tasks.get(robot.task_id) if robot.task_id else None
            if task is None:
                robot.phase = None
                self._set_status(robot, RobotStatus.IDLE)
                self._go_idle_or_charge(robot)
                return
            if self._drain_battery(robot, robot.battery_per_second * dt):
                return
            if robot.battery <= self.settings.critical_battery:
                self._abort_task_for_robot(robot, task, "CRITICAL_BATTERY")
                robot.charging_intent = True
                robot.phase = None
                robot.path = []
                self._set_status(robot, RobotStatus.IDLE)
                self._begin_charging_route(robot)
                return
            if robot.phase == "main_work":
                robot.phase_timer = max(0.0, robot.phase_timer - dt)
                task.work_done = min(task.estimated_duration, task.work_done + dt)
                task.progress = min(0.99, task.work_done / task.estimated_duration)
                if robot.phase_timer <= 1e-9:
                    self._complete_task(robot, task)
                    return
            else:  # pickup_dwell
                robot.phase_timer = max(0.0, robot.phase_timer - dt)
                if robot.phase_timer <= 1e-9:
                    self._finish_pickup_dwell(robot, task)
            return
        if robot.status == RobotStatus.CHARGING:
            robot.battery = min(100.0, robot.battery + self.settings.charge_rate * dt)
            if robot.battery >= self.settings.charge_target - 1e-9:
                self._finish_charging(robot)

    def _finish_pickup_dwell(self, robot: RobotAgent, task: TaskState) -> None:
        blocked = self._blocked_cells()
        res = astar(self.warehouse, robot.cell, task.destination_cell, blocked, self._route_penalties(robot))
        if not res.found:
            self.stats["paths_blocked"] += 1
            self._emit(
                "PATH_BLOCKED",
                robot_id=robot.id,
                robot_name=robot.name,
                task_id=task.id,
                cell=list(task.destination_cell),
                message=f"no route from {task.pickup_id} to {task.destination_id}",
            )
            self._abort_task_for_robot(robot, task, "PATH_BLOCKED", fail_if_unassigned=True)
            robot.path = []
            robot.phase = None
            self._set_status(robot, RobotStatus.IDLE)
            self._go_idle_or_charge(robot)
            return
        robot.phase = "to_destination"
        robot.path = [tuple(c) for c in res.path[1:]]
        robot.blocked_time = 0.0
        robot.trail = [robot.cell]
        self._reset_yield(robot)
        self._set_status(robot, RobotStatus.MOVING)
        if not robot.path:
            self._on_path_complete(robot)

    # ------------------------------------------------------------------ charging
    def _schedule_charging(self) -> None:
        for robot in self.robots.values():
            if (
                robot.task_id is None
                and robot.status == RobotStatus.IDLE
                and not robot.charging_intent
                and robot.battery <= self.settings.low_battery
            ):
                robot.charging_intent = True
            if (
                robot.charging_intent
                and robot.task_id is None
                and robot.target_cell is None
                and robot.phase != "charging"
                and robot.phase != "leaving_charger"
                and robot.status in (RobotStatus.IDLE, RobotStatus.WAITING)
                and robot.battery < self.settings.charge_target
            ):
                self._begin_charging_route(robot)
            elif (
                robot.task_id is None
                and robot.status == RobotStatus.IDLE
                and not robot.charging_intent
                and robot.phase is None
                and robot.cell in self.warehouse.location_at
            ):
                # Retry evacuating an idle robot that is still sitting on a station (it may
                # have been boxed in when it first tried to park).
                route = self._find_parking_route(robot)
                if route:
                    self._start_parking(robot, route)

    def _begin_charging_route(self, robot: RobotAgent) -> bool:
        if robot.target_cell is not None:
            return False
        robot.charging_intent = True
        robot.blocked_time = 0.0
        blocked = self._blocked_cells() | self.coordinator.cells_owned_by_others(robot.id)
        chargers = sorted(
            self.warehouse.stations("charging"),
            key=lambda loc: (abs(loc.x - robot.cell[0]) + abs(loc.y - robot.cell[1]), loc.id),
        )
        chosen: tuple[Location, object] | None = None
        for loc in chargers:
            cell = (loc.x, loc.y)
            owner = self.coordinator.owner(cell)
            if owner is not None and owner != robot.id:
                continue
            if cell in self.dynamic_obstacles:
                continue
            res = astar(self.warehouse, robot.cell, cell, blocked, self._route_penalties(robot))
            if not res.found:
                continue
            chosen = (loc, res)
            break
        if chosen is None:
            if self.sim_time - robot.last_charge_alert > 3.0:
                robot.last_charge_alert = self.sim_time
                self.stats["paths_blocked"] += 1
                self._emit(
                    "PATH_BLOCKED",
                    robot_id=robot.id,
                    robot_name=robot.name,
                    task_id=None,
                    cell=list(robot.cell),
                    message="No reachable free charging station",
                )
            self._set_status(robot, RobotStatus.WAITING)
            return False
        loc, res = chosen
        station_cell = (loc.x, loc.y)
        if not self.coordinator.try_reserve(robot.id, station_cell):
            self._set_status(robot, RobotStatus.WAITING)
            return False
        robot.charge_station = station_cell
        robot.charge_station_id = loc.id
        robot.phase = "charging"
        robot.trail = [robot.cell]
        self._reset_yield(robot)
        robot.path = [tuple(c) for c in res.path[1:]]
        self._emit(
            "ROBOT_CHARGING_DISPATCHED",
            robot_id=robot.id,
            robot_name=robot.name,
            station_id=loc.id,
            cell=list(station_cell),
            battery=round(robot.battery, 1),
        )
        if not robot.path:
            self._start_charging(robot)
        else:
            self._set_status(robot, RobotStatus.MOVING)
        return True

    def _start_charging(self, robot: RobotAgent) -> None:
        robot.target_cell = None
        robot.progress = 0.0
        robot.path = []
        robot.phase = "charging"
        robot.charging_intent = False
        robot.charge_done = False
        robot.blocked_time = 0.0
        robot.pull_over = False
        self._reset_yield(robot)
        if robot.charge_station is None:
            robot.charge_station = robot.cell
            loc = self.warehouse.location_at.get(robot.cell)
            robot.charge_station_id = loc.id if loc else "charging"
        self._set_status(robot, RobotStatus.CHARGING)
        self.stats["charging_sessions"] += 1
        self._emit(
            "ROBOT_CHARGING_STARTED",
            robot_id=robot.id,
            robot_name=robot.name,
            station_id=robot.charge_station_id,
            cell=[robot.cell[0], robot.cell[1]],
            battery=round(robot.battery, 1),
        )

    def _is_station_buffer(self, cell: Cell) -> bool:
        """True for floor cells directly adjacent to a station/zone (kept clear for docking)."""
        cx, cy = cell
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if (cx + dx, cy + dy) in self.warehouse.location_at:
                return True
        return False

    def _find_parking_route(self, robot: RobotAgent, avoid: Iterable[Cell] = frozenset()) -> list[Cell] | None:
        """Route (excluding the start cell) to the nearest reachable free plain-floor cell.

        Stations/zones are never used for parking so other robots can always reach them.
        Preferred cells are also not directly adjacent to a station (keeps docking areas and
        their exits free); a plain-floor cell in the station buffer is the fallback.
        """
        occupied = self._blocked_cells() | set(avoid)
        occupied |= self.coordinator.cells_owned_by_others(robot.id)
        start = robot.cell
        seen = {start}
        q: deque[tuple[Cell, int]] = deque([(start, 0)])
        best: tuple[int, int, Cell] | None = None  # (tier, dist, cell) — lower tier is better
        first_dist = -1
        while q:
            (cx, cy), dist = q.popleft()
            if first_dist >= 0 and dist > first_dist + 8:
                break
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                nxt = (cx + dx, cy + dy)
                if nxt in seen:
                    continue
                seen.add(nxt)
                if not self.warehouse.is_walkable(nxt) or nxt in occupied:
                    continue
                if nxt not in self.warehouse.location_at:
                    sd = self._station_distance(nxt)
                    tier = 1 if sd >= 3 else (2 if sd >= 2 else 3)
                    if first_dist < 0:
                        first_dist = dist + 1
                    if best is None or (tier, dist + 1) < (best[0], best[1]):
                        if astar(self.warehouse, start, nxt, occupied).found:
                            best = (tier, dist + 1, nxt)
                            if tier == 1:
                                # nearest cell sufficiently far from every station
                                res = astar(self.warehouse, start, nxt, occupied)
                                if len(res.path) >= 2:
                                    return [tuple(c) for c in res.path[1:]]
                q.append((nxt, dist + 1))
        if best is not None:
            res = astar(self.warehouse, start, best[2], occupied)
            if res.found and len(res.path) >= 2:
                return [tuple(c) for c in res.path[1:]]
        return None

    def _finish_charging(self, robot: RobotAgent) -> None:
        if not robot.charge_done:
            robot.charge_done = True
            self._emit(
                "ROBOT_CHARGING_COMPLETED",
                robot_id=robot.id,
                robot_name=robot.name,
                station_id=robot.charge_station_id,
                battery=round(robot.battery, 1),
            )
        route = self._find_parking_route(robot)
        if route is None:
            return
        robot.phase = "leaving_charger"
        robot.path = route
        robot.trail = [robot.cell]
        robot.blocked_time = 0.0
        self._reset_yield(robot)
        self._set_status(robot, RobotStatus.MOVING)

    def _go_idle_or_charge(self, robot: RobotAgent) -> None:
        if robot.task_id is not None:
            return
        if robot.target_cell is not None:
            return
        if robot.status in RobotStatus.UNAVAILABLE:
            return
        if robot.charging_intent or robot.battery <= self.settings.low_battery:
            robot.charging_intent = True
            if not self._begin_charging_route(robot):
                self._set_status(robot, RobotStatus.WAITING)
            return
        # Free up stations/zones: an idle robot must not park on a station cell.
        if robot.cell in self.warehouse.location_at:
            route = self._find_parking_route(robot)
            if route:
                self._start_parking(robot, route)
                return
        previous = robot.status
        robot.phase = None
        robot.blocked_time = 0.0
        robot.pull_over = False
        self._set_status(robot, RobotStatus.IDLE)
        self._mark_assign_dirty()
        if previous != RobotStatus.IDLE:
            self._emit("ROBOT_IDLE", robot_id=robot.id, robot_name=robot.name)

    def _start_parking(self, robot: RobotAgent, route: list[Cell]) -> None:
        robot.phase = "parking"
        robot.path = route
        robot.trail = [robot.cell]
        robot.blocked_time = 0.0
        robot.pull_over = False
        self._reset_yield(robot)
        self._set_status(robot, RobotStatus.MOVING)
        self._mark_assign_dirty()

    def _make_way(self, idle: RobotAgent, avoid: set[Cell], depth: int = 0, visited: set[str] | None = None) -> bool:
        """Ask an idle robot blocking another robot to step aside to free floor.

        If the idle robot is boxed in by other idle robots, those are asked to move first
        (cascading make-way) so the docking area can be cleared.
        """
        if (
            idle.status != RobotStatus.IDLE
            or idle.target_cell is not None
            or idle.task_id is not None
            or idle.charging_intent
        ):
            return False
        visited = visited or set()
        if idle.id in visited or depth > 3:
            return False
        visited.add(idle.id)
        route = self._find_parking_route(idle, avoid=avoid)
        if route is not None:
            self._start_parking(idle, route)
            self._emit("ROBOT_MAKING_WAY", robot_id=idle.id, robot_name=idle.name, cell=list(idle.cell))
            return True
        # Boxed in: ask adjacent idle robots that block the exits to move first.
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            neighbor_cell = (idle.cell[0] + dx, idle.cell[1] + dy)
            owner = self.coordinator.owner(neighbor_cell)
            if owner is None or owner == idle.id:
                continue
            neighbor = self.robots.get(owner)
            if neighbor is None:
                continue
            if (
                neighbor.status == RobotStatus.IDLE
                and neighbor.task_id is None
                and not neighbor.charging_intent
                and neighbor.target_cell is None
            ):
                self._make_way(neighbor, set(avoid) | {idle.cell}, depth + 1, visited)
        return False

    # ------------------------------------------------------------------ assignment loop
    def _assign_pending(self) -> None:
        # Scanning every pending task against every robot on every tick is O(tasks x robots x A*).
        # Instead scan when availability changed (dirty flag) or every 0.5 simulated seconds.
        if not self._assign_dirty and self.sim_time - self._last_assign_scan < 0.5:
            return
        self._assign_dirty = False
        self._last_assign_scan = self.sim_time
        pending = sorted(
            (t for t in self.tasks.values() if t.status == TaskStatus.PENDING and t.auto_assign),
            key=lambda t: (-t.priority, t.created_sim_time, t.id),
        )
        for task in pending:
            if self._try_assign(task):
                continue

    def _auto_generate(self) -> None:
        if not self.settings.auto_generate or self.settings.auto_generate_interval <= 0:
            return
        interval = max(2.0, float(self.settings.auto_generate_interval))
        guard = 0
        while self.sim_time >= self._next_auto_task_time and guard < 5:
            guard += 1
            task_type, pickup_id, dest_id = self._random_task_spec()
            priority = self.rng.choice([2, 3, 3, 4, 5])
            self.create_task(task_type, pickup_id, dest_id, priority, True)
            self.stats["tasks_generated"] += 1
            self._next_auto_task_time += interval
        if self._next_auto_task_time < self.sim_time:
            self._next_auto_task_time = self.sim_time + interval

    def reschedule_auto_generate(self) -> None:
        self._next_auto_task_time = self.sim_time + max(2.0, float(self.settings.auto_generate_interval))

    # ------------------------------------------------------------------ failures
    def _prepare_unavailable(self, robot: RobotAgent) -> None:
        for cell in self.coordinator.cells_of(robot.id):
            if cell != robot.cell and cell != robot.target_cell:
                self.coordinator.release(robot.id, cell)
        robot.charging_intent = False
        robot.phase_timer = 0.0
        robot.blocked_time = 0.0
        robot.pull_over = False
        self._reset_yield(robot)
        if robot.target_cell is None:
            robot.path = []
        else:
            robot.path = [robot.target_cell]

    def trigger_failure(self, robot_id: str, reason: str = "MANUAL_TRIGGER") -> None:
        robot = self.robots.get(robot_id)
        if robot is None:
            raise KeyError(robot_id)
        if robot.status == RobotStatus.FAILED:
            raise ValueError("Robot is already failed")
        if robot.status == RobotStatus.OFFLINE:
            raise ValueError("Robot is offline; recover it first")
        task = self.tasks.get(robot.task_id) if robot.task_id else None
        self._prepare_unavailable(robot)
        robot.status = RobotStatus.FAILED
        self._invalidate_blocked()
        robot.phase = None
        robot.charge_station = None
        robot.charge_station_id = None
        if task is not None:
            self._abort_task_for_robot(robot, task, "ROBOT_FAILURE")
        self._emit(
            "ROBOT_FAILED",
            robot_id=robot.id,
            robot_name=robot.name,
            reason=reason,
            cell=list(robot.cell),
        )

    def trigger_comm_failure(self, robot_id: str, duration: float | None = 15.0) -> None:
        robot = self.robots.get(robot_id)
        if robot is None:
            raise KeyError(robot_id)
        if robot.status == RobotStatus.OFFLINE:
            raise ValueError("Robot already offline")
        if robot.status == RobotStatus.FAILED:
            raise ValueError("Robot has failed; recover it first")
        task = self.tasks.get(robot.task_id) if robot.task_id else None
        self._prepare_unavailable(robot)
        robot.status = RobotStatus.OFFLINE
        self._invalidate_blocked()
        robot.phase = None
        robot.charge_station = None
        robot.charge_station_id = None
        robot.comm_loss_until = (
            None if duration is None or float(duration) <= 0 else round(self.sim_time + float(duration), 3)
        )
        if task is not None:
            self._abort_task_for_robot(robot, task, "COMMUNICATION_LOSS")
        self._emit(
            "ROBOT_COMM_FAILURE",
            robot_id=robot.id,
            robot_name=robot.name,
            duration=(None if robot.comm_loss_until is None else round(float(duration), 1)),
            auto_recover_at=robot.comm_loss_until,
            cell=list(robot.cell),
        )

    def recover_robot(self, robot_id: str) -> None:
        robot = self.robots.get(robot_id)
        if robot is None:
            raise KeyError(robot_id)
        if robot.status not in (RobotStatus.FAILED, RobotStatus.OFFLINE):
            raise ValueError("Robot is not failed or offline")
        was_offline = robot.status == RobotStatus.OFFLINE
        robot.comm_loss_until = None
        robot.phase = None
        robot.blocked_time = 0.0
        robot.charging_intent = False
        robot.charge_done = False
        robot.pull_over = False
        self._reset_yield(robot)
        self._invalidate_blocked()
        self._mark_assign_dirty()
        if robot.target_cell is not None:
            robot.path = [robot.target_cell]
            self._set_status(robot, RobotStatus.MOVING)
        else:
            robot.path = []
            self._set_status(robot, RobotStatus.IDLE)
        if was_offline:
            self._emit("ROBOT_COMM_RESTORED", robot_id=robot.id, robot_name=robot.name)
        else:
            self._emit("ROBOT_RECOVERED", robot_id=robot.id, robot_name=robot.name)
        if robot.target_cell is None:
            self._go_idle_or_charge(robot)

    def _handle_comm_recovery(self) -> None:
        for robot in self.robots.values():
            if (
                robot.status == RobotStatus.OFFLINE
                and robot.comm_loss_until is not None
                and self.sim_time >= robot.comm_loss_until
                and robot.target_cell is None
            ):
                self.recover_robot(robot.id)

    # ------------------------------------------------------------------ obstacles
    def add_obstacle(self, x: int, y: int) -> None:
        cell = (int(x), int(y))
        if not self.warehouse.in_bounds(cell):
            raise ValueError("Cell is out of bounds")
        if not self.warehouse.is_walkable(cell):
            raise ValueError("Cell is not walkable (shelf or static obstacle)")
        loc = self.warehouse.location_at.get(cell)
        if loc is not None and loc.kind != "obstacle":
            raise ValueError("Cannot place an obstacle on a station or zone")
        if cell in self.dynamic_obstacles:
            raise ValueError("Cell is already blocked by a dynamic obstacle")
        owner = self.coordinator.owner(cell)
        if owner is not None:
            raise ValueError(f"Cell is occupied or reserved by robot {owner}")
        self.dynamic_obstacles.add(cell)
        self._invalidate_blocked()
        self._emit("OBSTACLE_ADDED", x=cell[0], y=cell[1])

    def remove_obstacle(self, x: int, y: int) -> None:
        cell = (int(x), int(y))
        if cell not in self.dynamic_obstacles:
            raise KeyError(cell)
        self.dynamic_obstacles.discard(cell)
        self._invalidate_blocked()
        self._emit("OBSTACLE_REMOVED", x=cell[0], y=cell[1])

    # ------------------------------------------------------------------ statistics
    def _account_utilization(self, robot: RobotAgent, dt: float) -> None:
        if robot.status in RobotStatus.ACTIVE:
            robot.busy_time += dt
        elif robot.status == RobotStatus.IDLE:
            robot.idle_time += dt
        elif robot.status == RobotStatus.CHARGING:
            robot.charging_time += dt

    def _maybe_sample(self) -> None:
        interval = max(0.5, float(self.settings.sample_interval))
        if self.sim_time - self._last_sample_time < interval:
            return
        self._last_sample_time = self.sim_time
        stats = self.build_stats()
        sample = {
            "t": round(self.sim_time, 1),
            "avg_battery": stats["avg_battery"],
            "active_tasks": stats["active_tasks"],
            "pending_tasks": stats["pending_tasks"],
            "completed_tasks": stats["completed_tasks"],
            "failed_tasks": stats["failed_tasks"],
            "task_completion_rate": stats["task_completion_rate"],
            "fleet_utilization": stats["fleet_utilization"],
            "instant_utilization": stats["instant_utilization"],
            "charging_robots": stats["charging_robots"],
            "active_robots": stats["active_robots"],
            "reassignments": stats["reassignments"],
            "collisions_avoided": stats["collisions_avoided"],
            "routes_recalculated": stats["routes_recalculated"],
        }
        self.history.append(sample)
        if len(self.history) > 600:
            self.history = self.history[-600:]

    def build_stats(self) -> dict:
        robots = list(self.robots.values())
        total = len(robots)
        by_status = {s: 0 for s in RobotStatus.ALL}
        for r in robots:
            by_status[r.status] = by_status.get(r.status, 0) + 1
        tasks = list(self.tasks.values())
        t_status = {s: 0 for s in TaskStatus.ALL}
        for t in tasks:
            t_status[t.status] = t_status.get(t.status, 0) + 1
        completed = t_status[TaskStatus.COMPLETED]
        failed = t_status[TaskStatus.FAILED]
        cancelled = t_status[TaskStatus.CANCELLED]
        active = by_status[RobotStatus.MOVING] + by_status[RobotStatus.EXECUTING] + by_status[RobotStatus.WAITING]
        avg_battery = sum(r.battery for r in robots) / total if total else 0.0
        busy = sum(r.busy_time for r in robots)
        idle = sum(r.idle_time for r in robots)
        charging = sum(r.charging_time for r in robots)
        accounted = busy + idle + charging
        util_time = (busy / accounted * 100.0) if accounted > 0 else 0.0
        inst_util = (active / total * 100.0) if total else 0.0
        completion_times = self.stats["completion_times"]
        service_times = self.stats["service_times"]
        avg_completion = sum(completion_times) / len(completion_times) if completion_times else 0.0
        avg_service = sum(service_times) / len(service_times) if service_times else 0.0
        return {
            "total_robots": total,
            "active_robots": active,
            "idle_robots": by_status[RobotStatus.IDLE],
            "charging_robots": by_status[RobotStatus.CHARGING],
            "waiting_robots": by_status[RobotStatus.WAITING],
            "offline_robots": by_status[RobotStatus.OFFLINE],
            "failed_robots": by_status[RobotStatus.FAILED],
            "offline_or_failed_robots": by_status[RobotStatus.OFFLINE] + by_status[RobotStatus.FAILED],
            "robots_by_status": by_status,
            "tasks_total": len(tasks),
            "active_tasks": t_status[TaskStatus.ASSIGNED] + t_status[TaskStatus.IN_PROGRESS],
            "assigned_tasks": t_status[TaskStatus.ASSIGNED],
            "in_progress_tasks": t_status[TaskStatus.IN_PROGRESS],
            "pending_tasks": t_status[TaskStatus.PENDING],
            "completed_tasks": completed,
            "failed_tasks": failed,
            "cancelled_tasks": cancelled,
            "tasks_by_status": t_status,
            "avg_battery": round(avg_battery, 1),
            "fleet_utilization": round(util_time, 1),
            "instant_utilization": round(inst_util, 1),
            "task_completion_rate": round((completed / len(tasks) * 100.0) if tasks else 0.0, 1),
            "avg_completion_time": round(avg_completion, 2),
            "avg_service_time": round(avg_service, 2),
            "avg_idle_time": round(idle / total, 2) if total else 0.0,
            "avg_busy_time": round(busy / total, 2) if total else 0.0,
            "reassignments": self.stats["reassignments"],
            "collisions_avoided": self.stats["collisions_avoided"],
            "routes_recalculated": self.stats["routes_recalculated"],
            "paths_blocked": self.stats["paths_blocked"],
            "pullovers": self.stats.get("pullovers", 0),
            "deadlocks_detected": self.stats.get("deadlocks_detected", 0),
            "charging_sessions": self.stats["charging_sessions"],
            "total_distance": round(self.stats["total_distance"], 2),
            "battery_consumed": round(self.stats["battery_consumed"], 2),
            "tasks_generated": self.stats["tasks_generated"],
        }

    # ------------------------------------------------------------------ snapshot
    def snapshot(self) -> dict:
        return {
            "sim_time": round(self.sim_time, 2),
            "tick": self.tick_count,
            "seed": self.seed,
            "robots": [r.to_dict() for r in sorted(self.robots.values(), key=lambda r: r.id)],
            "tasks": [t.to_dict() for t in sorted(self.tasks.values(), key=lambda t: t.id)],
            "stats": self.build_stats(),
            "obstacles": [list(c) for c in sorted(self.dynamic_obstacles)],
            "settings": self.settings.to_dict(),
        }

    def route_overview(self) -> list[dict]:
        routes: list[dict] = []
        for robot in sorted(self.robots.values(), key=lambda r: r.id):
            if not robot.path and robot.target_cell is None:
                continue
            task = self.tasks.get(robot.task_id) if robot.task_id else None
            cells = [[robot.cell[0], robot.cell[1]]]
            if robot.target_cell is not None:
                cells.append(list(robot.target_cell))
            cells.extend([list(c) for c in robot.path])
            routes.append(
                {
                    "robot_id": robot.id,
                    "robot_name": robot.name,
                    "robot_type": robot.type,
                    "status": robot.status,
                    "phase": robot.phase,
                    "task_id": robot.task_id,
                    "task_type": task.type if task else None,
                    "goal": list(cells[-1]) if cells else None,
                    "remaining_steps": len(robot.path),
                    "path": cells,
                }
            )
        return routes

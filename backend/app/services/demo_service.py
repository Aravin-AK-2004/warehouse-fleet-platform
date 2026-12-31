"""Guided live demonstration orchestration on top of the real simulation service.

The demo layer own no physics and fabricates no metrics: every stage transition is derived
from the real engine state/events (tasks, robots, coordinator, charging, obstacle and failure
handling) and the final report is computed from the recorded engine statistics.

Scenarios run in isolated, deterministically seeded sessions. The normal fleet roster (DB
rows) is left untouched; demo robots use ``D-xx`` ids and are removed again when the demo is
cancelled, restarted across scenarios or exited. On exit the previous settings, speed and
normal fleet session are restored and a fresh paused normal session is created.
"""
from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import delete

from .. import models as m
from ..simulation.allocation import quick_rejection_reason
from ..simulation.events import event_level
from ..simulation.models import (
    ROBOT_TYPE_SPECS,
    TASK_TYPE_LABELS,
    EngineSettings,
    RobotStatus,
    TaskStatus,
)

logger = logging.getLogger(__name__)

ACTIVE_ROBOT_STATUSES = (RobotStatus.MOVING, RobotStatus.EXECUTING, RobotStatus.WAITING)
TERMINAL_TASK_STATUSES = (TaskStatus.COMPLETED, TaskStatus.FAILED, TaskStatus.CANCELLED)

TIMELINE_TYPES = {
    "TASK_CREATED",
    "TASK_ASSIGNED",
    "TASK_STARTED",
    "TASK_COMPLETED",
    "TASK_REASSIGNED",
    "TASK_FAILED",
    "TASK_CANCELLED",
    "COLLISION_CONFLICT",
    "ROUTE_RECALCULATED",
    "PATH_BLOCKED",
    "ROBOT_LOW_BATTERY",
    "ROBOT_CRITICAL_BATTERY",
    "ROBOT_CHARGING_DISPATCHED",
    "ROBOT_CHARGING_STARTED",
    "ROBOT_CHARGING_COMPLETED",
    "ROBOT_FAILED",
    "ROBOT_RECOVERED",
    "ROBOT_PULLED_OVER",
    "ROBOT_MAKING_WAY",
    "DEADLOCK_DETECTED",
    "OBSTACLE_ADDED",
    "OBSTACLE_REMOVED",
}

STAGE_FIELDS = ("id", "title", "what", "why", "algorithm", "expected")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _stage(id: str, title: str, what: str, why: str, algorithm: str, expected: str) -> dict:
    return {"id": id, "title": title, "what": what, "why": why, "algorithm": algorithm, "expected": expected}


# --------------------------------------------------------------------------- scenario catalogue
SCENARIOS: dict[str, dict] = {
    "intelligent_allocation": {
        "id": "intelligent_allocation",
        "number": 1,
        "title": "Intelligent Task Allocation",
        "short": "Weighted, capability-aware allocation",
        "objective": "Demonstrate automatic task assignment.",
        "description": (
            "An 8-robot mixed fleet receives 12 warehouse tasks with priorities from 1 to 5. "
            "For every task the real allocator validates capabilities, availability and energy, "
            "scores the remaining candidates by ETA, battery, workload and capability, and binds "
            "the best suitable robot. Queued tasks are dispatched as station slots and robots free up."
        ),
        "expected_result": (
            "Suitable robots receive tasks based on capabilities, battery, distance and workload, "
            "and every task completes."
        ),
        "algorithms": [
            "Capability hard-constraint validation",
            "Weighted scoring: ETA 45% · battery 25% · workload 20% · capability 10%",
            "A* route cost & station-slot capacity",
        ],
        "seed": 101,
        "default_speed": 2.0,
        "settings": {"station_capacity": 3},
        "stages": [
            _stage(
                "fleet_ready",
                "Initialize 8 robots",
                "Eight robots — two cleaning, two picking, two transport and two inspection — are placed in their bays with different battery levels.",
                "Capability-aware allocation needs matching and non-matching candidates to show validation and scoring.",
                "Fleet bootstrap · capability profiles",
                "All 8 robots are IDLE and available.",
            ),
            _stage(
                "tasks_created",
                "Create 12 prioritized tasks",
                "Twelve tasks across all four task types are created with priorities 1–5; allocation is deferred so each decision can be inspected first.",
                "Priorities decide the allocation order and later determine right-of-way during traffic conflicts.",
                "Seeded task generator",
                "12 PENDING tasks are queued for allocation.",
            ),
            _stage(
                "initial_allocated",
                "Initial allocation — validation and weighted scoring",
                "For each task the engine rejects unsuitable robots with a reason (e.g. missing capability) and ranks eligible robots by weighted score.",
                "Hard constraints protect feasibility; the score picks the robot with the best combined ETA, battery, workload and capability fit.",
                "allocation.select_robot() · weighted score",
                "The first wave of tasks is assigned with scores and rejected candidates recorded.",
            ),
            _stage(
                "executing_queued",
                "Concurrent execution and queued allocation",
                "Assigned robots follow A* routes and execute work. Critical tasks are dispatched first; queued tasks are assigned as robots and station slots become free.",
                "Station-slot control avoids crowding pickup/delivery zones, while pending tasks wait for the next suitable robot.",
                "Weighted A* · reservation coordinator · station slot control",
                "All 12 tasks have been allocated and are progressing.",
            ),
            _stage(
                "completed",
                "All tasks completed — inspect the report",
                "Every task reached COMPLETED. The final report is computed from recorded engine statistics.",
                "Real completion time, utilisation, energy and distance data show the effect of good allocation.",
                "Engine statistics",
                "12/12 tasks completed with zero failures.",
            ),
        ],
    },
    "multi_robot_coordination": {
        "id": "multi_robot_coordination",
        "number": 2,
        "title": "Multi-Robot Coordination",
        "short": "Eight robots, four task types, simultaneously",
        "objective": "Demonstrate simultaneous robot operations.",
        "description": (
            "Eight robots (two per type) receive eight tasks covering cleaning, inspection, picking "
            "and transport. All robots start together, share aisles and stations, and must finish "
            "their work without ever occupying the same grid cell."
        ),
        "expected_result": "Different robot types execute their assigned tasks concurrently and all tasks complete.",
        "algorithms": [
            "Weighted A* navigation",
            "Reservation-based cell coordination",
            "Deadlock watchdog & traffic yielding",
        ],
        "seed": 202,
        "default_speed": 2.0,
        "settings": {"station_capacity": 2},
        "stages": [
            _stage(
                "fleet_ready",
                "Initialize the 8-robot mixed fleet",
                "Two robots of each type — cleaning, picking, transport and inspection — are placed in the warehouse bays.",
                "All four capabilities must be represented to run every task type at the same time.",
                "Fleet bootstrap",
                "8 IDLE robots with complete capability coverage.",
            ),
            _stage(
                "tasks_dispatched",
                "Create and allocate all four task types",
                "Eight tasks (two per type) are created and bound to eight distinct robots before the clock starts.",
                "Assigning before start guarantees genuinely simultaneous execution.",
                "Weighted allocation · equal task mix",
                "8 tasks assigned to 8 different robots.",
            ),
            _stage(
                "concurrent_execution",
                "Observe concurrent multi-type execution",
                "All robots navigate and work at the same time, reserving each next cell atomically and yielding or rerouting when another robot holds a cell.",
                "The coordinator prevents two robots from ever claiming the same cell while keeping traffic flowing.",
                "Reservation coordinator · A* · collision resolution",
                "8 robots active simultaneously across all 4 robot types.",
            ),
            _stage(
                "completed",
                "All eight tasks complete",
                "Every task reaches COMPLETED and the report summarises utilisation, throughput and conflicts avoided.",
                "The report makes concurrency measurable from real recorded data.",
                "Engine statistics",
                "8/8 tasks completed with zero cell conflicts.",
            ),
        ],
    },
    "collision_avoidance": {
        "id": "collision_avoidance",
        "number": 3,
        "title": "Collision Avoidance",
        "short": "Head-on conflict in a shared corridor",
        "objective": "Demonstrate safe multi-robot movement.",
        "description": (
            "Two picking robots start at opposite ends of the top corridor and are both assigned "
            "the same pickup → delivery route. Their shortest paths collide head-on. The engine "
            "must detect the real conflict and resolve it through reservations, waiting, yielding "
            "or rerouting — only an actually observed conflict is reported."
        ),
        "expected_result": "Robots coordinate movement without ever occupying the same grid cell.",
        "algorithms": [
            "Reservation-based cell locking",
            "Right-of-way priority (task priority, then robot id)",
            "Waiting, yield-back and collision reroute",
        ],
        "seed": 303,
        "default_speed": 2.0,
        "settings": {"station_capacity": 2},
        "stages": [
            _stage(
                "shared_corridor",
                "Set up a shared-corridor conflict",
                "Picker-A starts at the west end of the top corridor and Picker-B at the east end; both receive the same pickup-1 → destination-1 task.",
                "Their shortest A* routes run head-on through the same one-cell-wide corridor.",
                "A* route planning · reservation claim",
                "Both robots begin moving toward each other in the top corridor.",
            ),
            _stage(
                "conflict_detected",
                "Detect the path conflict",
                "One robot requests the next cell while the other already holds its reservation; the engine records a real collision conflict and lets the higher-priority robot proceed.",
                "Without coordination the two robots would collide in the corridor.",
                "Reservation check · right-of-way",
                "At least one real conflict is observed in the timeline.",
            ),
            _stage(
                "coordinated_response",
                "Reservation-based coordination resolves the conflict",
                "The lower-priority robot waits or backs out of the way while the higher-priority robot reroutes around the blocked cell.",
                "Only the robot with right-of-way reroutes, which prevents both robots dodging into the same detour.",
                "Yielding · collision reroute",
                "A waiting robot and/or a collision reroute is recorded.",
            ),
            _stage(
                "safe_passage",
                "Safe passage — both tasks complete",
                "Both robots finish pickup-1 → destination-1 in sequence and every cell-conflict invariant check stays clean.",
                "Completing both tasks proves the conflict was resolved without deadlock or overlap.",
                "Coordinator invariants · engine statistics",
                "2/2 tasks completed and zero cell overlaps observed.",
            ),
        ],
    },
    "battery_charging": {
        "id": "battery_charging",
        "number": 4,
        "title": "Battery Management & Charging",
        "short": "Low-battery detection, dispatch and recharge",
        "objective": "Demonstrate energy-aware scheduling.",
        "description": (
            "A cleaning robot starts with a controlled low battery (just above the 25% threshold) "
            "and is given a short cleaning task. Battery drains below the threshold while working; "
            "once the task finishes the robot is routed to a charging station, charges to the "
            "target level and returns to availability."
        ),
        "expected_result": "The robot autonomously manages its battery and charging requirements.",
        "algorithms": [
            "Battery-aware eligibility & energy reserve",
            "Low-battery threshold events",
            "Charging station dispatch and recharge",
        ],
        "seed": 404,
        "default_speed": 2.0,
        "settings": {"station_capacity": 2, "low_battery": 25.0, "charge_target": 95.0, "charge_rate": 4.0},
        "stages": [
            _stage(
                "low_battery_start",
                "Initialize a robot with controlled low battery",
                "Cleaning robot Spark-1 starts at 26.1% (threshold 25%) and is assigned a cleaning task near the charging bay.",
                "This leaves just enough energy to finish the task and trigger the low-battery logic during real work.",
                "Fleet bootstrap · energy model",
                "Robot IDLE with a task assigned.",
            ),
            _stage(
                "task_running",
                "Execute the task and monitor battery drain",
                "The robot drives to the cleaning zone and works; every travelled cell and worked second drains battery according to its energy profile.",
                "The low-battery logic must react to real consumption, not a scripted timer.",
                "Per-cell and per-second battery drain",
                "Task IN_PROGRESS and battery falling toward 25%.",
            ),
            _stage(
                "threshold_crossed",
                "Low-battery threshold crossed",
                "Battery drops to 25% or below while the robot is still working; the engine emits a low-battery warning and the robot becomes ineligible for new work.",
                "Energy-aware scheduling must reserve remaining energy for finishing the current task and reaching a charger.",
                "Battery-aware eligibility (quick_rejection_reason)",
                "Low-battery event recorded and the robot excluded from allocation.",
            ),
            _stage(
                "charging_started",
                "Navigate to a charging station",
                "After finishing the task the robot drives to the nearest free charging station and starts charging.",
                "Charging must start from the real depleted level — no instant refill.",
                "Charging dispatch · A* to charger",
                "Robot status CHARGING at a charging station.",
            ),
            _stage(
                "battery_restored",
                "Battery restored and robot available again",
                "Battery recharges at the configured rate until the charge target is reached; the robot leaves the charger and becomes available.",
                "The robot can only accept new work once it is idle again with sufficient energy.",
                "Charging controller · charge target",
                "Charging completed and robot IDLE again with battery above the threshold.",
            ),
        ],
    },
    "failure_reassignment": {
        "id": "failure_reassignment",
        "number": 5,
        "title": "Robot Failure & Task Reassignment",
        "short": "Fault tolerance with state preservation",
        "objective": "Demonstrate system fault tolerance.",
        "description": (
            "Three robots are available. A transport robot picks up a loading → unloading task "
            "and begins executing it. Mid-corridor the demo injects a controlled robot failure; "
            "the engine must raise an alert, preserve the task, find the eligible spare transport "
            "robot, reassign the task and finish it."
        ),
        "expected_result": "An interrupted task is recovered without silently losing its state.",
        "algorithms": [
            "Fault detection & alerting",
            "Automatic task reassignment (capability + availability)",
            "Route recalculation for the replacement robot",
        ],
        "seed": 505,
        "default_speed": 2.0,
        "settings": {"station_capacity": 2},
        "stages": [
            _stage(
                "task_assigned",
                "Assign a transport task",
                "Hauler-1 receives a critical loading-1 → unloading-1 transport task while Hauler-2 stays free as a spare and Picker-1 adds background fleet activity.",
                "Automatic recovery needs an eligible replacement robot available at failure time.",
                "Weighted allocation",
                "Task ASSIGNED to Hauler-1; spare transport robot IDLE.",
            ),
            _stage(
                "robot_executing",
                "Robot begins executing the task",
                "Hauler-1 collects the load and drives into the bottom corridor toward unloading. The demo triggers a controlled failure once it is actively executing.",
                "Failing an active task is the real test of fault tolerance.",
                "Controlled fault injection (real trigger_failure)",
                "Robot is executing IN_PROGRESS work when the failure occurs.",
            ),
            _stage(
                "failure_detected",
                "Failure detected and alert generated",
                "The robot status becomes FAILED and the engine raises a critical ROBOT_FAILURE alert; the robot's cell becomes a routing obstacle.",
                "Operators and the allocation layer must know the robot is unavailable.",
                "ROBOT_FAILED event · alert pipeline",
                "ROBOT_FAILURE alert recorded for the failed robot.",
            ),
            _stage(
                "task_reassigned",
                "Interrupted task preserved and reassigned",
                "The task is released from the failed robot, its state is kept, and the idle spare transport robot is selected and assigned the same task.",
                "No work should be silently lost when a robot fails.",
                "Automatic reassignment (TASK_REASSIGNED → TASK_ASSIGNED)",
                "Task reassigned to a different eligible robot with reassign_count = 1.",
            ),
            _stage(
                "replacement_executing",
                "Replacement robot recalculates route and continues",
                "Hauler-2 plans a fresh A* route around the failed robot, collects the load and starts executing the task.",
                "The task must continue from its preserved state on the replacement robot.",
                "A* rerouting · task continuation",
                "Replacement robot starts work on the reassigned task.",
            ),
            _stage(
                "task_completed",
                "Task completes without losing state",
                "The task reaches COMPLETED by the replacement robot and the report shows the reassignment event.",
                "Successful completion proves the fault was fully recovered.",
                "Engine statistics · reassignment counter",
                "1/1 task completed with 1 reassignment.",
            ),
        ],
    },
    "complete_operation": {
        "id": "complete_operation",
        "number": 6,
        "title": "Complete Warehouse Operation",
        "short": "All subsystems working together",
        "objective": "Demonstrate the complete system.",
        "description": (
            "A 9-robot fleet runs an 8-task mixed operation covering allocation, A* navigation, "
            "multi-robot coordination, a dynamic obstacle placed on an active route, a controlled "
            "robot failure with automatic reassignment, and a low-battery robot that charges and "
            "returns to service — followed by the full performance summary."
        ),
        "expected_result": "The complete warehouse operation finishes with all tasks resolved and real performance metrics.",
        "algorithms": [
            "Weighted allocation · A* navigation",
            "Reservation coordination & conflict avoidance",
            "Dynamic obstacle replanning",
            "Battery-aware charging & fault-tolerant reassignment",
        ],
        "seed": 606,
        "default_speed": 2.0,
        "settings": {"station_capacity": 2, "low_battery": 25.0, "charge_target": 95.0, "charge_rate": 4.0},
        "stages": [
            _stage(
                "operation_ready",
                "Initialize fleet and allocate the full task mix",
                "Nine robots (2 cleaning, 2 picking, 3 transport, 2 inspection) receive eight tasks covering every task type; one transport robot remains as a spare.",
                "The full operation needs every capability plus a replacement robot for the failure test.",
                "Weighted allocation",
                "8 tasks assigned to 8 distinct robots; 1 spare transport IDLE.",
            ),
            _stage(
                "concurrent_operations",
                "All robots execute concurrently",
                "All four robot types move and work together while the reservation coordinator and A* keep traffic safe and efficient.",
                "This is the baseline multi-robot load before injected disruptions.",
                "Weighted A* · reservation coordinator",
                "At least 6 robots active simultaneously across 3+ robot types.",
            ),
            _stage(
                "obstacle_handled",
                "Dynamic obstacle on an active route",
                "A dynamic obstacle is placed on a cell ahead of a moving robot's planned path; the robot detects the blocked cell, replans with A*, and the obstacle is later removed.",
                "Warehouses are dynamic environments; routes must adapt without manual intervention.",
                "A* replanning · ROUTE_RECALCULATED (PATH_BLOCKED)",
                "Obstacle added, a robot reroutes, obstacle removed.",
            ),
            _stage(
                "failure_recovered",
                "Robot failure and automatic reassignment",
                "A transport robot executing its task fails mid-route; the engine raises an alert and immediately reassigns the task to the spare transport robot.",
                "Fault tolerance keeps the operation running without losing work.",
                "ROBOT_FAILED alert · automatic reassignment",
                "Failure detected and task reassigned to the spare robot.",
            ),
            _stage(
                "charging_cycle",
                "Low-battery robot charges and returns",
                "A cleaning robot with a controlled low battery finishes its task below the threshold, drives to a charger, recharges to target and rejoins the available fleet.",
                "Energy-aware behaviour is part of normal operations, not a separate mode.",
                "Battery-aware dispatch · charging controller",
                "Charging completed and robot IDLE/available again.",
            ),
            _stage(
                "conflict_coordination",
                "Reservation-based collision avoidance",
                "Multi-robot traffic produces real cell conflicts; the coordinator makes robots wait, yield or reroute so no two robots ever share a cell.",
                "Safe concurrent movement is a prerequisite for the whole operation.",
                "Reservation coordinator · right-of-way",
                "At least one real conflict observed (or all tasks finished cleanly).",
            ),
            _stage(
                "operation_complete",
                "Operation complete — final performance summary",
                "All tasks are resolved and the obstacle, failure, charging and conflict stages have occurred. The final report shows real recorded metrics.",
                "The summary proves the complete system worked end-to-end with real data.",
                "Engine statistics",
                "All 8 tasks resolved; report available for CSV export and session replay.",
            ),
        ],
    },
}

SCENARIO_ORDER: list[str] = [
    "intelligent_allocation",
    "multi_robot_coordination",
    "collision_avoidance",
    "battery_charging",
    "failure_reassignment",
    "complete_operation",
]


def scenario_meta_public(meta: dict) -> dict:
    return {
        "id": meta["id"],
        "number": meta["number"],
        "title": meta["title"],
        "short": meta["short"],
        "objective": meta["objective"],
        "description": meta["description"],
        "expected_result": meta["expected_result"],
        "algorithms": list(meta["algorithms"]),
        "seed": meta["seed"],
        "default_speed": meta["default_speed"],
        "stages": [{k: st[k] for k in STAGE_FIELDS} for st in meta["stages"]],
    }


# --------------------------------------------------------------------------- runtime containers
@dataclass
class NormalBackup:
    settings: dict
    speed: float
    seed: int
    paused: bool


@dataclass
class DemoRuntime:
    scenario_id: str
    seed: int
    status: str = "starting"
    started_sim: float = 0.0
    completed_sim: Optional[float] = None
    auto_stage: int = 0
    manual_stage: int = 0
    stage_times: dict = field(default_factory=dict)
    events: list = field(default_factory=list)
    event_seq: int = 0
    evidence: dict = field(default_factory=dict)
    handler: Any = None
    report: Optional[dict] = None
    error: Optional[str] = None
    rev: int = 0
    demo_robot_ids: list = field(default_factory=list)
    finished_at: Optional[str] = None

    def touch(self) -> None:
        self.rev += 1


# --------------------------------------------------------------------------- scenario handlers
class _BaseHandler:
    scenario_id = ""

    def __init__(self, demo: "DemoService", rt: DemoRuntime) -> None:
        self.demo = demo
        self.rt = rt
        self.actions: dict = {}

    @property
    def svc(self):
        return self.demo.service

    @property
    def engine(self):
        return self.demo.service.engine

    @property
    def evidence(self) -> dict:
        return self.rt.evidence

    @property
    def meta(self) -> dict:
        return SCENARIOS[self.scenario_id]

    def now(self) -> float:
        return round(float(self.engine.sim_time), 2)

    # ---- setup helpers
    def setup_fleet(self, specs: list) -> None:
        eng = self.engine
        for robot_id, robot_type, name, cell, battery in specs:
            eng.add_robot(robot_type, name=name, robot_id=robot_id, cell=cell, battery=battery)
            self.rt.demo_robot_ids.append(robot_id)
            self.demo._demo_ids.add(robot_id)

    def create_task(
        self,
        task_type: str,
        pickup_id: str,
        destination_id: Optional[str] = None,
        priority: int = 3,
        duration: Optional[float] = None,
        auto_assign: bool = True,
    ):
        return self.engine.create_task(
            task_type,
            pickup_id,
            destination_id,
            priority=priority,
            auto_assign=auto_assign,
            estimated_duration=duration,
        )

    # ---- event helpers
    def new_events(self) -> list:
        cursor = self.actions.get("ev_cursor", 0)
        new = self.rt.events[cursor:]
        self.actions["ev_cursor"] = len(self.rt.events)
        return new

    # ---- stage progression (sequential, evidence-driven)
    def advance_stages(self, checks: list) -> None:
        n = len(self.meta["stages"])
        while self.rt.auto_stage < n and self.rt.auto_stage < len(checks) and checks[self.rt.auto_stage]:
            idx = self.rt.auto_stage
            self.rt.stage_times[self.meta["stages"][idx]["id"]] = self.now()
            self.rt.auto_stage += 1
            self.rt.rev += 1

    def task_rows(self, tasks: list) -> list:
        eng = self.engine
        rows = []
        for t in tasks:
            robot = eng.robots.get(t.assigned_robot_id) if t.assigned_robot_id else None
            rows.append(
                {
                    "task_id": t.id,
                    "type": t.type,
                    "priority": t.priority,
                    "pickup_location_id": t.pickup_id,
                    "destination_location_id": t.destination_id,
                    "robot_id": t.assigned_robot_id,
                    "robot_name": robot.name if robot else None,
                }
            )
        return rows


class IntelligentAllocationHandler(_BaseHandler):
    scenario_id = "intelligent_allocation"

    FLEET = [
        ("D-01", "cleaning", "Spark-1", (2, 12), 92),
        ("D-02", "cleaning", "Spark-2", (3, 12), 70),
        ("D-03", "picking", "Picker-1", (4, 12), 86),
        ("D-04", "picking", "Picker-2", (5, 12), 62),
        ("D-05", "transport", "Hauler-1", (9, 13), 95),
        ("D-06", "transport", "Hauler-2", (10, 13), 73),
        ("D-07", "inspection", "Scout-1", (11, 13), 80),
        ("D-08", "inspection", "Scout-2", (13, 13), 55),
    ]
    TASKS = [
        ("TRANSPORT", "loading-1", "unloading-1", 5, 3.0),
        ("CLEANING", "cleaning-1", "cleaning-1", 5, 2.5),
        ("INSPECTION", "inspection-1", "inspection-1", 4, 2.5),
        ("PICKING", "pickup-1", "destination-1", 4, 2.5),
        ("CLEANING", "cleaning-2", "cleaning-2", 4, 2.5),
        ("TRANSPORT", "pickup-2", "destination-1", 3, 3.0),
        ("INSPECTION", "inspection-2", "inspection-2", 3, 2.5),
        ("PICKING", "pickup-2", "destination-1", 2, 2.5),
        ("TRANSPORT", "loading-1", "unloading-1", 2, 3.0),
        ("CLEANING", "cleaning-2", "cleaning-2", 1, 2.5),
        ("INSPECTION", "inspection-2", "inspection-2", 1, 2.5),
        ("PICKING", "pickup-1", "destination-1", 3, 2.5),
    ]

    def setup(self) -> None:
        self.setup_fleet(self.FLEET)
        self.evidence["decisions"] = []
        self.evidence["tasks_planned"] = len(self.TASKS)
        self.actions["pending"] = []
        for task_type, pickup, destination_id, priority, duration in self.TASKS:
            task = self.create_task(
                task_type, pickup, destination_id, priority=priority, duration=duration, auto_assign=False
            )
            self.actions["pending"].append(task.id)

    def poll(self) -> None:
        eng = self.engine
        decisions = self.evidence["decisions"]
        pending = [tid for tid in self.actions["pending"] if tid in eng.tasks]
        for tid in sorted(pending, key=lambda t: (-eng.tasks[t].priority, t)):
            task = eng.tasks[tid]
            if task.status != TaskStatus.PENDING or task.assigned_robot_id is not None:
                continue
            preview = eng.allocation_preview(tid)
            best = preview.get("best_robot_id")
            if not preview.get("station_available") or not best:
                continue
            robots = eng.robots
            scores = preview.get("scores") or {}
            rejected = preview.get("rejected") or {}
            candidates = sorted(
                (
                    {
                        "robot_id": rid,
                        "name": robots[rid].name if rid in robots else rid,
                        "robot_type": robots[rid].type if rid in robots else "",
                        "score": round(float(score), 4),
                    }
                    for rid, score in scores.items()
                ),
                key=lambda c: (c["score"], c["robot_id"]),
            )
            rejected_rows = []
            for rid in sorted(rejected):
                robot = robots.get(rid)
                rejected_rows.append(
                    {
                        "robot_id": rid,
                        "name": robot.name if robot else rid,
                        "robot_type": robot.type if robot else "",
                        "reason": str(rejected[rid]),
                    }
                )
            ok, _message = eng.assign_task(tid)
            if not ok or task.assigned_robot_id is None:
                continue
            assigned_robot = robots.get(task.assigned_robot_id)
            decisions.append(
                {
                    "task_id": task.id,
                    "type": task.type,
                    "priority": task.priority,
                    "pickup_location_id": task.pickup_id,
                    "destination_location_id": task.destination_id,
                    "sim_time": self.now(),
                    "best_robot_id": best,
                    "best_robot_name": robots[best].name if best in robots else None,
                    "best_score": round(float(preview["best_score"]), 4) if preview.get("best_score") is not None else None,
                    "candidates": candidates,
                    "rejected": rejected_rows,
                    "assigned_robot_id": task.assigned_robot_id,
                    "assigned_robot_name": assigned_robot.name if assigned_robot else None,
                }
            )
            self.rt.rev += 1
        self.actions["pending"] = [tid for tid in pending if tid in eng.tasks and eng.tasks[tid].status == TaskStatus.PENDING]
        tasks = list(eng.tasks.values())
        checks = [
            len(eng.robots) == 8,
            len(tasks) == 12,
            len(decisions) >= 8,
            len(decisions) >= 12 and len({d["task_id"] for d in decisions}) == 12,
            len(tasks) == 12 and all(t.status == TaskStatus.COMPLETED for t in tasks),
        ]
        self.advance_stages(checks)


class MultiRobotCoordinationHandler(_BaseHandler):
    scenario_id = "multi_robot_coordination"

    FLEET = [
        ("D-01", "cleaning", "Spark-1", (1, 12), 92),
        ("D-02", "cleaning", "Spark-2", (2, 12), 90),
        ("D-03", "picking", "Picker-1", (3, 12), 88),
        ("D-04", "picking", "Picker-2", (4, 12), 87),
        ("D-05", "transport", "Hauler-1", (5, 12), 92),
        ("D-06", "transport", "Hauler-2", (6, 12), 90),
        ("D-07", "inspection", "Scout-1", (9, 13), 90),
        ("D-08", "inspection", "Scout-2", (10, 13), 88),
    ]
    TASKS = [
        ("CLEANING", "cleaning-1", "cleaning-1", 4, 2.5),
        ("CLEANING", "cleaning-2", "cleaning-2", 3, 2.5),
        ("INSPECTION", "inspection-1", "inspection-1", 4, 2.5),
        ("INSPECTION", "inspection-2", "inspection-2", 3, 2.5),
        ("PICKING", "pickup-1", "destination-1", 5, 2.5),
        ("PICKING", "pickup-2", "destination-1", 3, 2.5),
        ("TRANSPORT", "loading-1", "unloading-1", 5, 3.0),
        ("TRANSPORT", "pickup-1", "unloading-1", 4, 3.0),
    ]

    def setup(self) -> None:
        self.setup_fleet(self.FLEET)
        tasks = [
            self.create_task(t, p, d, priority=pr, duration=dur, auto_assign=True)
            for t, p, d, pr, dur in self.TASKS
        ]
        self.evidence.update(
            {
                "assignments": self.task_rows(tasks),
                "peak_active_robots": 0,
                "peak_active_types": 0,
                "peak_active_type_list": [],
                "peak_instant_utilization": 0.0,
            }
        )
        distinct = {t.assigned_robot_id for t in tasks if t.assigned_robot_id}
        if len(distinct) != 8:
            raise RuntimeError(f"Scenario setup expected 8 distinct robots, got {len(distinct)}")

    def poll(self) -> None:
        eng = self.engine
        active = [r for r in eng.robots.values() if r.status in ACTIVE_ROBOT_STATUSES]
        types = sorted({r.type for r in active})
        ev = self.evidence
        changed = False
        if len(active) > ev["peak_active_robots"]:
            ev["peak_active_robots"] = len(active)
            ev["peak_instant_utilization"] = round(len(active) / max(1, len(eng.robots)) * 100.0, 1)
            changed = True
        if len(types) > ev["peak_active_types"]:
            ev["peak_active_types"] = len(types)
            ev["peak_active_type_list"] = types
            changed = True
        if changed:
            self.rt.rev += 1
        tasks = list(eng.tasks.values())
        checks = [
            len(eng.robots) == 8 and all(sum(1 for r in eng.robots.values() if r.type == t) == 2 for t in ROBOT_TYPE_SPECS),
            len(tasks) == 8
            and all(t.assigned_robot_id for t in tasks)
            and len({t.assigned_robot_id for t in tasks}) == 8,
            ev["peak_active_robots"] >= 8 and ev["peak_active_types"] >= 4,
            len(tasks) == 8 and all(t.status == TaskStatus.COMPLETED for t in tasks),
        ]
        self.advance_stages(checks)


class CollisionAvoidanceHandler(_BaseHandler):
    scenario_id = "collision_avoidance"

    FLEET = [
        ("D-01", "picking", "Picker-A", (4, 0), 95),
        ("D-02", "picking", "Picker-B", (19, 0), 95),
    ]

    def setup(self) -> None:
        self.setup_fleet(self.FLEET)
        t1 = self.create_task("PICKING", "pickup-1", "destination-1", priority=5, duration=3.0, auto_assign=True)
        t2 = self.create_task("PICKING", "pickup-1", "destination-1", priority=3, duration=3.0, auto_assign=True)
        self.evidence.update(
            {
                "tasks": self.task_rows([t1, t2]),
                "conflicts": [],
                "reroutes": [],
                "waiting_robots": [],
                "cell_overlaps": 0,
            }
        )
        self.actions["waiting_seen"] = set()
        if not all(t.assigned_robot_id for t in (t1, t2)):
            raise RuntimeError("Collision scenario setup could not assign both tasks")

    def poll(self) -> None:
        eng = self.engine
        ev = self.evidence
        for rec in self.new_events():
            etype = rec["type"]
            ex = rec.get("extra") or {}
            if etype == "COLLISION_CONFLICT":
                other_id = ex.get("other_robot_id")
                other = eng.robots.get(other_id) if other_id else None
                ev["conflicts"].append(
                    {
                        "sim_time": rec["sim_time"],
                        "robot_id": rec.get("robot_id"),
                        "robot_name": rec.get("robot_name"),
                        "other_robot_id": other_id,
                        "other_robot_name": other.name if other else other_id,
                        "cell": ex.get("cell"),
                        "action": ex.get("action"),
                    }
                )
                self.rt.rev += 1
            elif etype == "ROUTE_RECALCULATED" and ex.get("reason") in ("COLLISION_REROUTE", "YIELD"):
                ev["reroutes"].append(
                    {
                        "sim_time": rec["sim_time"],
                        "robot_id": rec.get("robot_id"),
                        "robot_name": rec.get("robot_name"),
                        "reason": ex.get("reason"),
                        "steps": ex.get("steps"),
                    }
                )
                self.rt.rev += 1
        for robot in eng.robots.values():
            if robot.status == RobotStatus.WAITING and robot.id not in self.actions["waiting_seen"]:
                self.actions["waiting_seen"].add(robot.id)
                ev["waiting_robots"].append({"robot_id": robot.id, "robot_name": robot.name, "sim_time": self.now()})
                self.rt.rev += 1
        cells = [r.cell for r in eng.robots.values()]
        overlaps = len(cells) - len(set(cells))
        if overlaps:
            ev["cell_overlaps"] += overlaps
            self.rt.rev += 1
        tasks = list(eng.tasks.values())
        checks = [
            len(eng.robots) == 2 and len(tasks) == 2 and all(t.assigned_robot_id for t in tasks),
            len(ev["conflicts"]) >= 1,
            len(ev["reroutes"]) >= 1 or len(ev["waiting_robots"]) >= 1,
            len(tasks) == 2 and all(t.status == TaskStatus.COMPLETED for t in tasks) and ev["cell_overlaps"] == 0,
        ]
        self.advance_stages(checks)


class BatteryChargingHandler(_BaseHandler):
    scenario_id = "battery_charging"

    start_battery = 26.1

    def setup(self) -> None:
        self.setup_fleet([("D-01", "cleaning", "Spark-1", (20, 11), self.start_battery)])
        task = self.create_task("CLEANING", "cleaning-2", "cleaning-2", priority=3, duration=3.0, auto_assign=True)
        settings = self.engine.settings
        self.evidence.update(
            {
                "robot": {
                    "id": "D-01",
                    "name": "Spark-1",
                    "type": "cleaning",
                    "start_battery": self.start_battery,
                    "threshold": settings.low_battery,
                    "charge_target": settings.charge_target,
                    "station": None,
                },
                "task_id": task.id,
                "milestones": [],
                "scheduling_rejection": None,
                "available_sim_time": None,
            }
        )
        if task.assigned_robot_id != "D-01":
            raise RuntimeError("Battery scenario expected the cleaning robot to receive the task")

    def _milestone(self, key: str, label: str, detail: str = "", battery: Optional[float] = None) -> None:
        milestones = self.evidence["milestones"]
        if any(m["key"] == key for m in milestones):
            return
        milestones.append(
            {
                "key": key,
                "label": label,
                "detail": detail,
                "sim_time": self.now(),
                "battery": round(float(battery), 1) if battery is not None else None,
            }
        )
        self.rt.rev += 1

    def poll(self) -> None:
        eng = self.engine
        ev = self.evidence
        robot = eng.robots.get("D-01")
        task = eng.tasks.get(self.evidence["task_id"])
        if robot is None or task is None:
            return
        settings = eng.settings
        for rec in self.new_events():
            etype = rec["type"]
            ex = rec.get("extra") or {}
            if etype == "ROBOT_LOW_BATTERY" and rec.get("robot_id") == "D-01":
                battery = float(ex.get("battery", robot.battery))
                self._milestone(
                    "low_battery",
                    "Low-battery threshold crossed",
                    f"Battery {battery:.1f}% ≤ {settings.low_battery:.0f}% threshold",
                    battery,
                )
                if ev["scheduling_rejection"] is None:
                    reason = quick_rejection_reason(robot, task, settings)
                    ev["scheduling_rejection"] = {
                        "reason": reason or "unavailable",
                        "battery": round(battery, 1),
                        "threshold": settings.low_battery,
                        "sim_time": rec["sim_time"],
                    }
                    self.rt.rev += 1
            elif etype == "ROBOT_CHARGING_DISPATCHED" and rec.get("robot_id") == "D-01":
                station = ex.get("station_id")
                ev["robot"]["station"] = station
                self._milestone("dispatched", "Charging route dispatched", f"Station {station}", ex.get("battery"))
            elif etype == "ROBOT_CHARGING_STARTED" and rec.get("robot_id") == "D-01":
                station = ex.get("station_id")
                ev["robot"]["station"] = station
                self._milestone("charging_started", "Charging started", f"Station {station}", ex.get("battery"))
            elif etype == "ROBOT_CHARGING_COMPLETED" and rec.get("robot_id") == "D-01":
                station = ex.get("station_id")
                ev["robot"]["station"] = station
                self._milestone("charging_completed", "Battery restored", f"Station {station}", ex.get("battery"))
        if (
            any(m["key"] == "charging_completed" for m in ev["milestones"])
            and robot.status == RobotStatus.IDLE
            and not robot.charging_intent
            and robot.battery > settings.low_battery
            and ev["available_sim_time"] is None
        ):
            ev["available_sim_time"] = self.now()
            self._milestone("available", "Robot available again", "IDLE and above threshold", robot.battery)
        milestones = {m["key"] for m in ev["milestones"]}
        checks = [
            len(eng.robots) == 1 and task.assigned_robot_id == "D-01",
            task.started_sim_time is not None or robot.status == RobotStatus.EXECUTING,
            "low_battery" in milestones,
            "charging_started" in milestones,
            "charging_completed" in milestones
            and ev["available_sim_time"] is not None
            and robot.status == RobotStatus.IDLE
            and robot.battery > settings.low_battery,
        ]
        self.advance_stages(checks)


class FailureReassignmentHandler(_BaseHandler):
    scenario_id = "failure_reassignment"

    FLEET = [
        ("D-01", "transport", "Hauler-1", (1, 11), 92),
        ("D-02", "transport", "Hauler-2", (4, 12), 88),
        ("D-03", "picking", "Picker-1", (12, 12), 90),
    ]

    def setup(self) -> None:
        self.setup_fleet(self.FLEET)
        task = self.create_task("TRANSPORT", "loading-1", "unloading-1", priority=5, duration=5.0, auto_assign=True)
        if task.assigned_robot_id != "D-01":
            raise RuntimeError(f"Failure scenario expected D-01 to be assigned, got {task.assigned_robot_id}")
        self.evidence.update(
            {
                "task_id": task.id,
                "initial_robot_id": "D-01",
                "initial_robot_name": "Hauler-1",
                "spare_robot_ids": ["D-02"],
                "failure_injected": None,
                "failure": None,
                "reassignment": None,
                "replacement_started_sim": None,
            }
        )
        self.actions.update({"failure_injected": False, "failed_robot_id": None, "replacement_robot_id": None, "replacement_started": False})

    def _consume(self) -> None:
        eng = self.engine
        ev = self.evidence
        task = eng.tasks.get(ev["task_id"])
        for rec in self.new_events():
            etype = rec["type"]
            ex = rec.get("extra") or {}
            if etype == "ROBOT_FAILED" and rec.get("robot_id") == self.actions.get("failed_robot_id"):
                alert = rec.get("alert")
                ev["failure"] = {
                    "robot_id": rec.get("robot_id"),
                    "robot_name": rec.get("robot_name"),
                    "sim_time": rec["sim_time"],
                    "reason": ex.get("reason"),
                    "cell": ex.get("cell"),
                    "alert": (
                        {k: alert.get(k) for k in ("id", "category", "severity", "title", "message")} if alert else None
                    ),
                }
                self.rt.rev += 1
            elif etype == "TASK_REASSIGNED" and rec.get("task_id") == ev["task_id"]:
                ev["reassignment_event"] = {
                    "sim_time": rec["sim_time"],
                    "from_robot_id": ex.get("from_robot_id"),
                    "from_robot_name": ex.get("from_robot_name"),
                    "reason": ex.get("reason"),
                    "count": ex.get("count"),
                }
                self.rt.rev += 1
            elif (
                etype == "TASK_ASSIGNED"
                and rec.get("task_id") == ev["task_id"]
                and rec.get("robot_id") != ev["initial_robot_id"]
            ):
                ev["reassignment"] = {
                    "from_robot_id": ev["initial_robot_id"],
                    "from_robot_name": ev["initial_robot_name"],
                    "to_robot_id": rec.get("robot_id"),
                    "to_robot_name": rec.get("robot_name"),
                    "sim_time": rec["sim_time"],
                    "reassign_count": task.reassign_count if task else None,
                    "score": ex.get("score"),
                }
                self.actions["replacement_robot_id"] = rec.get("robot_id")
                self.rt.rev += 1
            elif (
                etype == "TASK_STARTED"
                and rec.get("task_id") == ev["task_id"]
                and rec.get("robot_id") is not None
                and rec.get("robot_id") == self.actions.get("replacement_robot_id")
            ):
                ev["replacement_started_sim"] = rec["sim_time"]
                self.actions["replacement_started"] = True
                self.rt.rev += 1

    def poll(self) -> None:
        eng = self.engine
        ev = self.evidence
        task = eng.tasks[ev["task_id"]]
        self._consume()
        if not self.actions["failure_injected"] and task.status == TaskStatus.IN_PROGRESS and task.assigned_robot_id:
            robot = eng.robots.get(task.assigned_robot_id)
            if (
                robot is not None
                and robot.phase == "to_destination"
                and robot.target_cell is not None
                and robot.cell[1] == 11
                and 2 <= robot.cell[0] <= 5
            ):
                progress = {"status": task.status, "progress": round(task.progress, 3), "work_done": task.work_done, "started_sim_time": task.started_sim_time, "reassign_count": task.reassign_count}
                self.actions["failure_injected"] = True
                self.actions["failed_robot_id"] = robot.id
                ev["failure_injected"] = {
                    "sim_time": self.now(),
                    "robot_id": robot.id,
                    "robot_name": robot.name,
                    "task_id": task.id,
                    "cell": list(robot.cell),
                    "target_cell": list(robot.target_cell),
                    "phase": robot.phase,
                    "task_state_before_failure": progress,
                }
                self.rt.touch()
                self.demo._add_note(
                    f"Controlled failure injected for {robot.name} while executing {task.id} at cell {tuple(robot.cell)}",
                    level="warning",
                )
                eng.trigger_failure(robot.id, reason="DEMO_CONTROLLED_FAILURE")
                self._consume()
        checks = [
            len(eng.robots) == 3 and ev["task_id"] in eng.tasks,
            self.actions["failure_injected"] and ev["failure"] is not None,
            ev["failure"] is not None and bool(ev["failure"].get("alert")),
            ev["reassignment"] is not None and task.reassign_count >= 1,
            bool(self.actions["replacement_started"]),
            task.status == TaskStatus.COMPLETED,
        ]
        self.advance_stages(checks)


class CompleteOperationHandler(_BaseHandler):
    scenario_id = "complete_operation"

    FLEET = [
        ("D-01", "cleaning", "Spark-1", (20, 11), 25.5),
        ("D-02", "cleaning", "Spark-2", (21, 12), 94),
        ("D-03", "picking", "Picker-1", (1, 1), 90),
        ("D-04", "picking", "Picker-2", (20, 1), 87),
        ("D-05", "transport", "Hauler-1", (2, 12), 93),
        ("D-06", "transport", "Hauler-2", (10, 12), 88),
        ("D-07", "transport", "Hauler-3", (13, 13), 91),
        ("D-08", "inspection", "Scout-1", (12, 12), 86),
        ("D-09", "inspection", "Scout-2", (17, 12), 80),
    ]
    TASKS = [
        ("CLEANING", "cleaning-1", "cleaning-1", 4, 2.5),
        ("CLEANING", "cleaning-2", "cleaning-2", 3, 2.5),
        ("PICKING", "pickup-1", "destination-1", 5, 2.5),
        ("PICKING", "pickup-2", "destination-1", 3, 2.5),
        ("TRANSPORT", "loading-1", "unloading-1", 5, 3.0),
        ("TRANSPORT", "pickup-2", "unloading-1", 3, 3.0),
        ("INSPECTION", "inspection-1", "inspection-1", 4, 2.5),
        ("INSPECTION", "inspection-2", "inspection-2", 2, 2.5),
    ]

    def setup(self) -> None:
        self.setup_fleet(self.FLEET)
        tasks = [
            self.create_task(t, p, d, priority=pr, duration=dur, auto_assign=True)
            for t, p, d, pr, dur in self.TASKS
        ]
        spare = [r.id for r in self.engine.robots.values() if r.task_id is None and r.type == "transport"]
        self.evidence.update(
            {
                "tasks": self.task_rows(tasks),
                "spare_robot_ids": spare,
                "peak_active_robots": 0,
                "peak_active_types": 0,
                "obstacle": None,
                "failure_injected": None,
                "failure": None,
                "reassignment": None,
                "replacement_started_sim": None,
                "charging": {
                    "robot_id": "D-01",
                    "robot_name": "Spark-1",
                    "station_id": None,
                    "low_battery_sim": None,
                    "low_battery_battery": None,
                    "dispatched_sim": None,
                    "started_sim": None,
                    "completed_sim": None,
                    "completed_battery": None,
                    "available_sim": None,
                },
                "collisions_observed": 0,
                "collision_reroutes": 0,
            }
        )
        self.actions.update(
            {
                "obstacle_added": False,
                "obstacle_removed": False,
                "obstacle_added_sim": None,
                "obstacle_cell": None,
                "obstacle_recalc_seen": False,
                "failure_injected": False,
                "failed_robot_id": None,
                "spare_robot_id": spare[0] if spare else None,
                "replacement_robot_id": None,
                "replacement_started": False,
            }
        )
        if len({t.assigned_robot_id for t in tasks if t.assigned_robot_id}) != 8 or not spare:
            raise RuntimeError("Complete operation setup requires 8 distinct assigned robots and one spare transport")

    # ---------------------------------------------------------------- orchestrated actions
    def _try_add_obstacle(self) -> None:
        if self.actions["obstacle_added"] or self.now() < 2.5:
            return
        eng = self.engine
        for robot in sorted(eng.robots.values(), key=lambda r: r.id):
            if robot.status != RobotStatus.MOVING or len(robot.path) < 5:
                continue
            for idx in range(len(robot.path) - 1, 1, -1):
                cell = robot.path[idx]
                if (
                    eng.warehouse.is_walkable(cell)
                    and eng.warehouse.kind_at(cell) == "floor"
                    and cell not in eng.warehouse.location_at
                    and eng.coordinator.owner(cell) is None
                ):
                    try:
                        eng.add_obstacle(*cell)
                    except ValueError:
                        continue
                    self.actions["obstacle_added"] = True
                    self.actions["obstacle_added_sim"] = self.now()
                    self.actions["obstacle_cell"] = cell
                    self.evidence["obstacle"] = {
                        "x": cell[0],
                        "y": cell[1],
                        "added_sim_time": self.now(),
                        "removed_sim_time": None,
                        "robot_id": robot.id,
                        "robot_name": robot.name,
                        "path_index": idx,
                        "recalculated": None,
                    }
                    self.rt.touch()
                    self.demo._add_note(
                        f"Dynamic obstacle placed at {cell} on {robot.name}'s planned route (path index {idx})",
                        level="warning",
                    )
                    return

    def _try_remove_obstacle(self) -> None:
        if not self.actions["obstacle_added"] or self.actions["obstacle_removed"]:
            return
        if self.now() - float(self.actions["obstacle_added_sim"] or 0.0) < 3.0:
            return
        cell = self.actions["obstacle_cell"]
        if cell is None:
            return
        try:
            self.engine.remove_obstacle(*cell)
        except KeyError:
            pass
        self.actions["obstacle_removed"] = True
        if self.evidence.get("obstacle"):
            self.evidence["obstacle"]["removed_sim_time"] = self.now()
        self.rt.touch()
        self.demo._add_note(f"Dynamic obstacle at {cell} removed — routes are clear again", level="info")

    def _try_inject_failure(self) -> None:
        if self.actions["failure_injected"] or self.now() < 3.5:
            return
        eng = self.engine
        spare = eng.robots.get(self.actions.get("spare_robot_id") or "")
        if spare is None or spare.status != RobotStatus.IDLE or spare.task_id is not None or spare.charging_intent:
            return
        candidate = None
        for robot in sorted(eng.robots.values(), key=lambda r: r.id):
            if robot.id == spare.id or robot.type != "transport":
                continue
            if (
                robot.task_id
                and robot.phase == "to_destination"
                and robot.target_cell is not None
                and robot.cell not in eng.warehouse.location_at
                and robot.target_cell not in eng.warehouse.location_at
            ):
                candidate = robot
                break
        if candidate is None:
            return
        task = eng.tasks.get(candidate.task_id or "")
        state_before = None
        if task is not None:
            state_before = {
                "status": task.status,
                "progress": round(task.progress, 3),
                "work_done": task.work_done,
                "started_sim_time": task.started_sim_time,
                "reassign_count": task.reassign_count,
            }
        self.actions["failure_injected"] = True
        self.actions["failed_robot_id"] = candidate.id
        self.evidence["failure_injected"] = {
            "sim_time": self.now(),
            "robot_id": candidate.id,
            "robot_name": candidate.name,
            "task_id": candidate.task_id,
            "cell": list(candidate.cell),
            "target_cell": list(candidate.target_cell) if candidate.target_cell else None,
            "phase": candidate.phase,
            "spare_robot_id": spare.id,
            "spare_robot_name": spare.name,
            "task_state_before_failure": state_before,
        }
        self.rt.touch()
        self.demo._add_note(
            f"Controlled failure injected for {candidate.name} while executing {candidate.task_id} at cell {tuple(candidate.cell)}",
            level="warning",
        )
        eng.trigger_failure(candidate.id, reason="DEMO_CONTROLLED_FAILURE")

    def _consume(self) -> None:
        eng = self.engine
        ev = self.evidence
        charging = ev["charging"]
        for rec in self.new_events():
            etype = rec["type"]
            ex = rec.get("extra") or {}
            rid = rec.get("robot_id")
            if etype == "COLLISION_CONFLICT":
                ev["collisions_observed"] += 1
                self.rt.rev += 1
            elif etype == "ROUTE_RECALCULATED":
                reason = ex.get("reason")
                if reason == "COLLISION_REROUTE":
                    ev["collision_reroutes"] += 1
                    self.rt.rev += 1
                if (
                    reason == "PATH_BLOCKED"
                    and self.actions["obstacle_added"]
                    and not self.actions["obstacle_recalc_seen"]
                    and rec["sim_time"] >= float(self.actions["obstacle_added_sim"] or 0.0)
                ):
                    self.actions["obstacle_recalc_seen"] = True
                    if ev.get("obstacle") is not None:
                        ev["obstacle"]["recalculated"] = {
                            "sim_time": rec["sim_time"],
                            "robot_id": rid,
                            "robot_name": rec.get("robot_name"),
                            "reason": reason,
                            "steps": ex.get("steps"),
                        }
                    self.demo._add_note(
                        f"{rec.get('robot_name')} recalculated its route around the dynamic obstacle with A* ({ex.get('steps')} steps)",
                        level="info",
                    )
                    self.rt.rev += 1
            elif etype == "ROBOT_LOW_BATTERY" and rid == charging["robot_id"]:
                charging["low_battery_sim"] = rec["sim_time"]
                charging["low_battery_battery"] = ex.get("battery")
                self.rt.rev += 1
            elif etype == "ROBOT_CHARGING_DISPATCHED" and rid == charging["robot_id"]:
                charging["dispatched_sim"] = rec["sim_time"]
                charging["station_id"] = ex.get("station_id")
                self.rt.rev += 1
            elif etype == "ROBOT_CHARGING_STARTED" and rid == charging["robot_id"]:
                charging["started_sim"] = rec["sim_time"]
                charging["station_id"] = ex.get("station_id")
                self.rt.rev += 1
            elif etype == "ROBOT_CHARGING_COMPLETED" and rid == charging["robot_id"]:
                charging["completed_sim"] = rec["sim_time"]
                charging["completed_battery"] = ex.get("battery")
                charging["station_id"] = ex.get("station_id")
                self.rt.rev += 1
            elif etype == "ROBOT_FAILED" and rid == self.actions.get("failed_robot_id"):
                alert = rec.get("alert")
                ev["failure"] = {
                    "robot_id": rid,
                    "robot_name": rec.get("robot_name"),
                    "sim_time": rec["sim_time"],
                    "reason": ex.get("reason"),
                    "cell": ex.get("cell"),
                    "alert": (
                        {k: alert.get(k) for k in ("id", "category", "severity", "title", "message")} if alert else None
                    ),
                }
                self.rt.rev += 1
            elif etype == "TASK_ASSIGNED" and rec.get("robot_id") == self.actions.get("spare_robot_id"):
                task = eng.tasks.get(rec.get("task_id") or "")
                if task is not None and task.reassign_count >= 1:
                    ev["reassignment"] = {
                        "task_id": task.id,
                        "from_robot_id": self.actions.get("failed_robot_id"),
                        "to_robot_id": rec.get("robot_id"),
                        "to_robot_name": rec.get("robot_name"),
                        "sim_time": rec["sim_time"],
                        "reassign_count": task.reassign_count,
                        "score": ex.get("score"),
                    }
                    self.actions["replacement_robot_id"] = rec.get("robot_id")
                    self.rt.rev += 1
            elif (
                etype == "TASK_STARTED"
                and rec.get("robot_id") is not None
                and rec.get("robot_id") == self.actions.get("replacement_robot_id")
            ):
                ev["replacement_started_sim"] = rec["sim_time"]
                self.actions["replacement_started"] = True
                self.rt.rev += 1

    def poll(self) -> None:
        eng = self.engine
        ev = self.evidence
        self._consume()
        self._try_add_obstacle()
        self._try_remove_obstacle()
        self._try_inject_failure()
        self._consume()

        active = [r for r in eng.robots.values() if r.status in ACTIVE_ROBOT_STATUSES]
        types = {r.type for r in active}
        if len(active) > ev["peak_active_robots"]:
            ev["peak_active_robots"] = len(active)
            self.rt.rev += 1
        if len(types) > ev["peak_active_types"]:
            ev["peak_active_types"] = len(types)
            self.rt.rev += 1

        charging = ev["charging"]
        charge_robot = eng.robots.get(charging["robot_id"])
        if (
            charging["completed_sim"] is not None
            and charging["available_sim"] is None
            and charge_robot is not None
            and charge_robot.status == RobotStatus.IDLE
            and not charge_robot.charging_intent
            and charge_robot.battery > eng.settings.low_battery
        ):
            charging["available_sim"] = self.now()
            self.rt.rev += 1

        tasks = list(eng.tasks.values())
        terminal = len(tasks) == 8 and all(t.status in TERMINAL_TASK_STATUSES for t in tasks)
        obstacle_done = bool(
            self.actions["obstacle_added"]
            and self.actions["obstacle_removed"]
            and (
                self.actions["obstacle_recalc_seen"]
                or (
                    self.actions["obstacle_added_sim"] is not None
                    and self.now() - float(self.actions["obstacle_added_sim"]) >= 8.0
                )
            )
        )
        failure_recovered = bool(
            self.actions["failure_injected"] and ev["failure"] is not None and ev["reassignment"] is not None
        )
        charging_done = bool(charging["completed_sim"] is not None and charging["available_sim"] is not None)
        checks = [
            len(eng.robots) == 9 and len(tasks) == 8 and all(t.assigned_robot_id for t in tasks),
            ev["peak_active_robots"] >= 6 and ev["peak_active_types"] >= 3,
            obstacle_done,
            failure_recovered,
            charging_done,
            ev["collisions_observed"] >= 1 or terminal,
            terminal and obstacle_done and failure_recovered and charging_done,
        ]
        self.advance_stages(checks)


HANDLERS: dict[str, type] = {
    "intelligent_allocation": IntelligentAllocationHandler,
    "multi_robot_coordination": MultiRobotCoordinationHandler,
    "collision_avoidance": CollisionAvoidanceHandler,
    "battery_charging": BatteryChargingHandler,
    "failure_reassignment": FailureReassignmentHandler,
    "complete_operation": CompleteOperationHandler,
}


# --------------------------------------------------------------------------- report builder
def build_report(demo: "DemoService", rt: DemoRuntime, meta: dict) -> dict:
    service = demo.service
    eng = service.engine
    stats = eng.build_stats()
    robots = sorted(eng.robots.values(), key=lambda r: r.id)
    tasks = sorted(eng.tasks.values(), key=lambda t: t.id)
    utilized = [r for r in robots if r.tasks_assigned_total > 0 or r.tasks_completed > 0 or r.charging_time > 0]
    return {
        "scenario_id": rt.scenario_id,
        "scenario_title": meta["title"],
        "session_id": service.session_id,
        "seed": eng.seed,
        "sim_time": round(eng.sim_time, 2),
        "duration_sim_s": round(max(0.0, eng.sim_time - rt.started_sim), 2),
        "generated_at": _now_iso(),
        "total_tasks": stats["tasks_total"],
        "completed_tasks": stats["completed_tasks"],
        "failed_tasks": stats["failed_tasks"],
        "cancelled_tasks": stats["cancelled_tasks"],
        "pending_tasks": stats["pending_tasks"],
        "avg_task_completion_time": stats["avg_completion_time"],
        "robots_total": stats["total_robots"],
        "robots_utilized": len(utilized),
        "robot_idle_time_total": round(sum(r.idle_time for r in robots), 2),
        "robot_idle_time_avg": stats["avg_idle_time"],
        "battery_consumed": stats["battery_consumed"],
        "distance_travelled": stats["total_distance"],
        "collision_avoidance_events": stats["collisions_avoided"],
        "reassignment_events": stats["reassignments"],
        "route_recalculations": stats["routes_recalculated"],
        "charging_sessions": stats["charging_sessions"],
        "fleet_utilization": stats["fleet_utilization"],
        "task_completion_rate": stats["task_completion_rate"],
        "avg_battery": stats["avg_battery"],
        "robots": [
            {
                "id": r.id,
                "name": r.name,
                "type": r.type,
                "type_name": ROBOT_TYPE_SPECS.get(r.type, {}).get("name", r.type),
                "status": r.status,
                "battery": round(r.battery, 2),
                "tasks_completed": r.tasks_completed,
                "tasks_assigned_total": r.tasks_assigned_total,
                "idle_time": round(r.idle_time, 2),
                "busy_time": round(r.busy_time, 2),
                "charging_time": round(r.charging_time, 2),
                "distance_travelled": round(r.distance_travelled, 2),
                "battery_consumed": round(r.battery_consumed, 2),
                "collisions_avoided": r.collisions_avoided,
            }
            for r in robots
        ],
        "tasks": [
            {
                "id": t.id,
                "type": t.type,
                "type_label": TASK_TYPE_LABELS.get(t.type, t.type),
                "priority": t.priority,
                "status": t.status,
                "assigned_robot_id": t.assigned_robot_id,
                "reassign_count": t.reassign_count,
                "created_sim_time": t.created_sim_time,
                "completed_sim_time": t.completed_sim_time,
                "completion_time": t.completion_time,
            }
            for t in tasks
        ],
    }


# --------------------------------------------------------------------------- demo service
class DemoService:
    def __init__(self, service) -> None:
        self.service = service
        self.rt: Optional[DemoRuntime] = None
        self._backup: Optional[NormalBackup] = None
        self._lock = asyncio.Lock()
        self._internal_reset = False
        self._demo_ids: set[str] = set()
        self.history: list[dict] = []
        self._last_published_rev = -1
        service.demo = self
        service.event_listeners.append(self._on_engine_event)

    # ---------------------------------------------------------------- catalogue / state
    def scenarios(self) -> list[dict]:
        return [scenario_meta_public(SCENARIOS[sid]) for sid in SCENARIO_ORDER]

    def _stage_index(self, rt: DemoRuntime) -> int:
        n = len(SCENARIOS[rt.scenario_id]["stages"])
        if rt.auto_stage >= n:
            return n - 1
        return min(n - 1, max(rt.auto_stage, rt.manual_stage))

    def state(self) -> dict:
        svc = self.service
        rt = self.rt
        eng = svc.engine
        sim_time = round(eng.sim_time, 2) if eng is not None else 0.0
        base: dict[str, Any] = {
            "active": rt is not None,
            "status": rt.status if rt is not None else "idle",
            "scenario_id": rt.scenario_id if rt is not None else None,
            "scenario": None,
            "seed": rt.seed if rt is not None else (eng.seed if eng is not None else None),
            "session_id": svc.session_id,
            "speed": round(float(svc.speed), 2),
            "paused": bool(svc.paused),
            "sim_time": sim_time,
            "started_sim_time": 0.0,
            "completed_sim_time": None,
            "elapsed_sim_time": 0.0,
            "auto_stage": 0,
            "stage_index": 0,
            "total_stages": 0,
            "progress": 0.0,
            "stages": [],
            "guide": None,
            "events": [],
            "evidence": {},
            "report": None,
            "error": None,
            "history": list(self.history[:20]),
            "server_time": _now_iso(),
        }
        if rt is None:
            return base
        meta = SCENARIOS[rt.scenario_id]
        stages_meta = meta["stages"]
        n = len(stages_meta)
        display = self._stage_index(rt)
        stages_out = []
        for idx, st in enumerate(stages_meta):
            status = "done" if idx < rt.auto_stage else ("active" if idx == display else "pending")
            stages_out.append(
                {
                    **{k: st[k] for k in STAGE_FIELDS},
                    "status": status,
                    "reached_sim_time": rt.stage_times.get(st["id"]),
                }
            )
        current = stages_meta[display]
        guide = {
            **{k: current[k] for k in STAGE_FIELDS},
            "step": display + 1,
            "total_steps": n,
            "status": stages_out[display]["status"],
            "manual_preview": rt.status != "completed" and display > rt.auto_stage,
        }
        events_out = []
        for rec in reversed(rt.events[-120:]):
            item = {
                "seq": rec.get("seq"),
                "type": rec.get("type"),
                "sim_time": rec.get("sim_time"),
                "message": rec.get("message"),
                "level": rec.get("level"),
                "robot_id": rec.get("robot_id"),
                "robot_name": rec.get("robot_name"),
                "task_id": rec.get("task_id"),
            }
            if rec.get("alert"):
                item["alert"] = rec["alert"]
            events_out.append(item)
        elapsed = (rt.completed_sim if rt.completed_sim is not None else sim_time) - rt.started_sim
        base.update(
            {
                "scenario": scenario_meta_public(meta),
                "started_sim_time": rt.started_sim,
                "completed_sim_time": rt.completed_sim,
                "elapsed_sim_time": round(max(0.0, elapsed), 2),
                "auto_stage": rt.auto_stage,
                "stage_index": display,
                "total_stages": n,
                "progress": round(min(100.0, 100.0 * rt.auto_stage / max(1, n)), 1),
                "stages": stages_out,
                "guide": guide,
                "events": events_out,
                "evidence": rt.evidence,
                "report": rt.report,
                "error": rt.error,
            }
        )
        return base

    # ---------------------------------------------------------------- timeline
    def _on_engine_event(self, event_type: str, data: dict) -> None:
        rt = self.rt
        if rt is None or rt.status in ("completed", "error"):
            return
        if event_type not in TIMELINE_TYPES:
            return
        alert = data.get("alert")
        rec = {
            "seq": rt.event_seq + 1,
            "type": event_type,
            "sim_time": round(float(data.get("sim_time", 0.0) or 0.0), 2),
            "message": str(data.get("message") or event_type),
            "level": event_level(event_type),
            "robot_id": data.get("robot_id"),
            "robot_name": data.get("robot_name"),
            "task_id": data.get("task_id"),
            "alert": (
                {k: alert.get(k) for k in ("id", "category", "severity", "title", "message")} if alert else None
            ),
            "extra": {
                k: v
                for k, v in data.items()
                if k
                not in (
                    "type",
                    "message",
                    "sim_time",
                    "robot_id",
                    "robot_name",
                    "task_id",
                    "alert",
                    "task_type",
                    "task_type_label",
                )
            },
        }
        rt.event_seq += 1
        rt.events.append(rec)
        rt.rev += 1

    def _add_note(self, message: str, level: str = "info") -> None:
        rt = self.rt
        if rt is None or rt.status in ("completed", "error"):
            return
        rt.event_seq += 1
        rt.events.append(
            {
                "seq": rt.event_seq,
                "type": "DEMO_NOTE",
                "sim_time": round(float(self.service.engine.sim_time), 2),
                "message": message,
                "level": level,
                "robot_id": None,
                "robot_name": None,
                "task_id": None,
                "alert": None,
                "extra": {},
            }
        )
        rt.rev += 1

    # ---------------------------------------------------------------- backup / cleanup
    def _capture_backup(self) -> None:
        svc = self.service
        self._backup = NormalBackup(
            settings=svc.settings.to_dict(),
            speed=float(svc.speed),
            seed=int(svc.settings.seed),
            paused=bool(svc.paused),
        )

    def _purge_demo_rows_db(self, ids: Optional[set] = None) -> None:
        ids = set(ids if ids is not None else self._demo_ids)
        if not ids:
            return
        try:
            with self.service.Session() as s:
                s.execute(delete(m.Robot).where(m.Robot.id.in_(sorted(ids))))
                s.commit()
        except Exception:
            logger.exception("Failed to purge demo robot rows %s", sorted(ids))

    def _record_finish(self, rt: Optional[DemoRuntime], status: str) -> None:
        if rt is None:
            return
        meta = SCENARIOS.get(rt.scenario_id, {})
        entry = {
            "scenario_id": rt.scenario_id,
            "title": meta.get("title", rt.scenario_id),
            "session_id": self.service.session_id,
            "status": status,
            "sim_time": round(float(self.service.engine.sim_time), 2) if self.service.engine else None,
            "seed": rt.seed,
            "finished_at": _now_iso(),
        }
        if status != "completed":
            rt.status = "cancelled" if status == "cancelled" else rt.status
            rt.finished_at = entry["finished_at"]
        self.history.insert(0, entry)
        del self.history[20:]

    async def _teardown_demo(self, restore_normal: bool, record_history: bool = True) -> None:
        svc = self.service
        rt = self.rt
        if rt is not None and record_history and rt.status != "completed":
            self._record_finish(rt, "cancelled")
        ids = set(self._demo_ids) | set(rt.demo_robot_ids if rt is not None else [])
        self.rt = None
        self._purge_demo_rows_db(ids)
        self._demo_ids.clear()
        self._last_published_rev = -1
        if restore_normal:
            backup = self._backup
            self._backup = None
            if backup is not None:
                svc.settings = EngineSettings(**backup.settings)
                svc.speed = backup.speed
                self._internal_reset = True
                try:
                    await svc.reset(seed=backup.seed, initial=False, notify=False)
                finally:
                    self._internal_reset = False

    async def before_service_reset(self) -> None:
        """Called at the top of SimulationService.reset(); cleans up demo footprints on external resets."""
        if self._internal_reset:
            return
        if self.rt is None and self._backup is None and not self._demo_ids:
            return
        rt = self.rt
        if rt is not None and rt.status != "completed":
            self._record_finish(rt, "cancelled")
        self.rt = None
        self._purge_demo_rows_db()
        self._demo_ids.clear()
        self._last_published_rev = -1
        if self._backup is not None:
            self.service.settings = EngineSettings(**self._backup.settings)
            self.service.speed = self._backup.speed
            self._backup = None

    # ---------------------------------------------------------------- engine preparation
    async def _prepare_engine(self, meta: dict) -> None:
        svc = self.service
        base_settings = dict(self._backup.settings if self._backup is not None else svc.settings.to_dict())
        merged = {**base_settings, **(meta.get("settings") or {}), "auto_generate": False, "seed": int(meta["seed"])}
        svc.settings = EngineSettings(**merged)
        svc.speed = float(meta.get("default_speed", 2.0))
        self._purge_demo_rows_db()
        self._internal_reset = True
        try:
            await svc.reset(seed=int(meta["seed"]), initial=False, notify=False)
        finally:
            self._internal_reset = False
        eng = svc.engine
        # Keep the persisted normal roster rows untouched; only swap the in-memory fleet for the demo.
        eng.on_event = None
        try:
            for rid in list(eng.robots):
                eng.coordinator.release_all(rid)
            eng.robots.clear()
            eng.dynamic_obstacles.clear()
            eng._invalidate_blocked()
            eng._mark_assign_dirty()
        finally:
            eng.on_event = svc._on_engine_event
        svc._pending_events.clear()
        # Drop the bootstrap samples of the normal roster from this demo session so that
        # session replay shows only the robots that actually operate in the demonstration.
        with svc.Session() as s:
            s.execute(delete(m.RobotPosition).where(m.RobotPosition.session_id == svc.session_id))
            s.execute(delete(m.BatteryHistory).where(m.BatteryHistory.session_id == svc.session_id))
            s.commit()
        svc._last_pos_sample.clear()
        svc._last_batt_sample.clear()

    # ---------------------------------------------------------------- lifecycle actions
    async def start_scenario(self, scenario_id: str, autoplay: bool = True) -> dict:
        meta = SCENARIOS.get(scenario_id)
        if meta is None:
            raise KeyError(f"Unknown demo scenario: {scenario_id}")
        async with self._lock:
            if self._backup is None:
                self._capture_backup()
            await self._teardown_demo(restore_normal=False, record_history=True)
            rt = DemoRuntime(scenario_id=scenario_id, seed=int(meta["seed"]), status="starting")
            self.rt = rt
            try:
                await self._prepare_engine(meta)
                handler = HANDLERS[scenario_id](self, rt)
                rt.handler = handler
                handler.setup()
                svc = self.service
                svc.flush_db()
                rt.started_sim = round(float(svc.engine.sim_time), 2)
                rt.status = "running" if autoplay else "paused"
                svc.paused = not autoplay
                self._add_note(
                    f"Demo started — {meta['title']} (scenario {meta['number']}, seed {rt.seed}, session #{svc.session_id})",
                    level="info",
                )
                rt.rev += 1
            except Exception as exc:  # keep the runtime visible with an honest error state
                logger.exception("Failed to initialise demo scenario %s", scenario_id)
                rt.status = "error"
                rt.error = str(exc)
                rt.rev += 1
            await self.publish()
        return self.state()

    async def pause(self) -> Optional[dict]:
        async with self._lock:
            rt = self.rt
            if rt is None:
                return None
            if rt.status == "running":
                await self.service.pause()
                rt.status = "paused"
                rt.touch()
                await self.publish()
            return self.state()

    async def resume(self) -> Optional[dict]:
        async with self._lock:
            rt = self.rt
            if rt is None:
                return None
            if rt.status == "paused":
                rt.status = "running"
                rt.touch()
                await self.service.resume()
                await self.publish()
            return self.state()

    async def restart(self, autoplay: bool = True) -> Optional[dict]:
        async with self._lock:
            if self.rt is None:
                return None
            scenario_id = self.rt.scenario_id
        return await self.start_scenario(scenario_id, autoplay=autoplay)

    async def switch(self, step: int, autoplay: bool = True) -> dict:
        async with self._lock:
            if self.rt is not None:
                idx = SCENARIO_ORDER.index(self.rt.scenario_id)
                target = SCENARIO_ORDER[(idx + step) % len(SCENARIO_ORDER)]
            else:
                target = SCENARIO_ORDER[0] if step >= 0 else SCENARIO_ORDER[-1]
        return await self.start_scenario(target, autoplay=autoplay)

    async def advance(self) -> Optional[dict]:
        async with self._lock:
            rt = self.rt
            if rt is None:
                return None
            n = len(SCENARIOS[rt.scenario_id]["stages"])
            if rt.status in ("running", "paused") and rt.auto_stage < n:
                display = self._stage_index(rt)
                new_manual = min(n - 1, max(display + 1, rt.manual_stage))
                if new_manual != rt.manual_stage:
                    rt.manual_stage = new_manual
                    rt.touch()
                    await self.publish()
            return self.state()

    async def cancel(self) -> dict:
        async with self._lock:
            await self._teardown_demo(restore_normal=True, record_history=True)
            await self.publish()
        return self.state()

    # ---------------------------------------------------------------- orchestration tick
    def poll(self, manual: bool = False) -> bool:
        rt = self.rt
        if rt is None:
            return False
        svc = self.service
        if manual:
            allowed = rt.status in ("running", "paused", "starting")
        else:
            allowed = rt.status == "running" and not svc.paused
        if not allowed:
            return False
        rev_before = rt.rev
        try:
            if rt.status == "starting":
                rt.status = "running"
                rt.touch()
            if rt.handler is not None:
                rt.handler.poll()
            meta = SCENARIOS[rt.scenario_id]
            if rt.auto_stage >= len(meta["stages"]) and rt.status in ("running", "paused"):
                rt.completed_sim = round(float(svc.engine.sim_time), 2)
                rt.report = build_report(self, rt, meta)
                rt.status = "completed"
                rt.finished_at = _now_iso()
                svc.paused = True
                rt.touch()
                self._record_finish(rt, "completed")
        except Exception as exc:
            logger.exception("Demo orchestration error in scenario %s", rt.scenario_id)
            rt.status = "error"
            rt.error = str(exc)
            rt.touch()
        return rt.rev != rev_before

    # ---------------------------------------------------------------- broadcast
    async def publish(self) -> None:
        svc = self.service
        try:
            svc.flush_db()
        except Exception:
            logger.exception("Failed to flush DB during demo publish")
        if self.rt is not None:
            self._last_published_rev = self.rt.rev
        await svc.notify_now()
        try:
            await svc.ws.broadcast({"type": "demo", "data": self.state()})
        except Exception:
            logger.exception("Failed to broadcast demo state")


__all__ = ["DemoService", "SCENARIOS", "SCENARIO_ORDER", "scenario_meta_public"]

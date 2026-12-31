"""SimulationService: owns the engine, the real-time loop, DB persistence and broadcast."""
from __future__ import annotations

import asyncio
import json
import logging
import math
import time
from collections import deque
from datetime import datetime, timezone
from typing import Any, Callable, Optional

from sqlalchemy import delete, select, update
from sqlalchemy.orm import sessionmaker

from .. import models as m
from ..communication.base import TOPIC_EVENT, TOPIC_STATE
from ..communication.mqtt import MqttAdapter
from ..communication.websocket import ConnectionManager
from ..config import (
    DB_FLUSH_INTERVAL_SECONDS,
    MAX_SIM_SUBSTEP,
    STATE_BROADCAST_INTERVAL_SECONDS,
    TICK_INTERVAL_SECONDS,
)
from ..simulation.engine import SimulationEngine
from ..simulation.events import alert_for_event, event_level, format_event
from ..simulation.models import ROBOT_TYPE_SPECS, EngineSettings, TaskStatus
from ..simulation.pathfinding import astar
from ..simulation.warehouse import WarehouseMap

logger = logging.getLogger(__name__)

DEFAULT_SETTINGS_DICT: dict = EngineSettings(auto_generate=True).to_dict()


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class SimulationService:
    def __init__(
        self,
        session_factory: sessionmaker,
        ws_manager: ConnectionManager,
        mqtt_adapter: MqttAdapter | None = None,
        tick_interval: float | None = None,
    ) -> None:
        self.Session = session_factory
        self.ws = ws_manager
        self.mqtt = mqtt_adapter or MqttAdapter()
        self.tick_interval = tick_interval or TICK_INTERVAL_SECONDS
        self.warehouse = WarehouseMap()
        self.engine: SimulationEngine | None = None
        self.settings = EngineSettings(**DEFAULT_SETTINGS_DICT)
        self.speed = 1.0
        self.paused = False
        self.started = False
        self.session_id: int | None = None
        self._loop_task: asyncio.Task | None = None
        self._pending_events: deque = deque()
        self._recent_events: deque = deque(maxlen=120)
        self._state_dirty = False
        self._last_broadcast = 0.0
        self._last_flush = time.perf_counter()
        self._last_pos_sample: dict[str, float] = {}
        self._last_batt_sample: dict[str, float] = {}
        # Hooks used by the guided-demo layer (kept optional so the core service works standalone).
        self.demo: Any = None
        self.event_listeners: list[Callable[[str, dict], None]] = []

    # =============================================================== lifecycle
    async def startup(self) -> None:
        await self.mqtt.start()
        self._load_settings()
        await self.reset(seed=self.settings.seed, initial=True, notify=False)
        self.started = True
        self._loop_task = asyncio.create_task(self._run_loop(), name="fleet-simulation-loop")

    async def shutdown(self) -> None:
        if self._loop_task is not None:
            self._loop_task.cancel()
            try:
                await self._loop_task
            except (asyncio.CancelledError, Exception):
                pass
            self._loop_task = None
        self._finalize_session("STOPPED")
        await self.mqtt.stop()

    # =============================================================== settings persistence
    def _load_settings(self) -> None:
        merged = dict(DEFAULT_SETTINGS_DICT)
        with self.Session() as s:
            row = s.get(m.SimulationSetting, "engine")
            if row is not None:
                try:
                    stored = json.loads(row.value)
                    if isinstance(stored, dict):
                        merged.update(stored)
                except Exception:
                    logger.warning("Could not parse stored settings; using defaults")
            speed_row = s.get(m.SimulationSetting, "speed")
            if speed_row is not None:
                try:
                    self.speed = max(0.25, min(8.0, float(json.loads(speed_row.value))))
                except Exception:
                    pass
        valid_keys = set(EngineSettings().to_dict().keys())
        cleaned = {k: v for k, v in merged.items() if k in valid_keys}
        self.settings = EngineSettings(**cleaned)

    def _save_settings(self) -> None:
        with self.Session() as s:
            self._write_setting(s, "engine", self.settings.to_dict())
            self._write_setting(s, "speed", self.speed)
            s.commit()

    @staticmethod
    def _write_setting(s, key: str, value: Any) -> None:
        row = s.get(m.SimulationSetting, key)
        payload = json.dumps(value)
        if row is None:
            s.add(m.SimulationSetting(key=key, value=payload))
        else:
            row.value = payload

    def _ensure_reference_data(self) -> None:
        with self.Session() as s:
            for type_id, spec in ROBOT_TYPE_SPECS.items():
                if s.get(m.RobotType, type_id) is None:
                    s.add(
                        m.RobotType(
                            id=type_id,
                            name=spec["name"],
                            capabilities=spec["capabilities"],
                            default_speed=spec["speed"],
                            battery_per_cell=spec["battery_per_cell"],
                            battery_per_second=spec["battery_per_second"],
                            color=spec["color"],
                            description=spec["description"],
                        )
                    )
            for loc in self.warehouse.locations.values():
                if s.get(m.WarehouseLocation, loc.id) is None:
                    s.add(
                        m.WarehouseLocation(
                            id=loc.id, name=loc.name, kind=loc.kind, x=loc.x, y=loc.y, description=loc.description
                        )
                    )
            if s.get(m.SimulationSetting, "engine") is None:
                s.add(m.SimulationSetting(key="engine", value=json.dumps(self.settings.to_dict())))
            s.commit()

    def _finalize_session(self, status: str) -> None:
        if self.session_id is None:
            return
        try:
            with self.Session() as s:
                row = s.get(m.SimulationSession, self.session_id)
                if row is not None:
                    row.status = status
                    row.ended_at = _utcnow()
                    row.speed = self.speed
                    if self.engine is not None:
                        st = self.engine.build_stats()
                        row.sim_time = round(self.engine.sim_time, 2)
                        row.tasks_completed = st["completed_tasks"]
                        row.tasks_failed = st["failed_tasks"]
                        row.reassignments = st["reassignments"]
                        row.collisions_avoided = st["collisions_avoided"]
                    s.commit()
        except Exception:
            logger.exception("Failed to finalize session %s", self.session_id)

    # =============================================================== reset / init
    async def reset(self, seed: int | None = None, initial: bool = False, notify: bool = True) -> dict:
        if self.demo is not None:
            # A guided demo owns the engine while active; an external reset cancels it cleanly
            # (demo rows/settings are restored before the normal roster is read from the DB).
            await self.demo.before_service_reset()
        new_seed = int(self.settings.seed if seed is None else seed)
        self.settings.seed = new_seed
        self._finalize_session("COMPLETED")
        now = _utcnow()

        with self.Session() as s:
            s.execute(
                update(m.Task)
                .where(m.Task.status.in_([TaskStatus.PENDING, TaskStatus.ASSIGNED, TaskStatus.IN_PROGRESS]))
                .values(status=TaskStatus.CANCELLED, failure_reason="SESSION_RESET", completed_at=now)
            )
            s.execute(delete(m.DynamicObstacle))
            roster = [
                {"id": r.id, "name": r.name, "type_id": r.type_id}
                for r in s.execute(select(m.Robot).order_by(m.Robot.id)).scalars().all()
            ]
            task_ids = list(s.execute(select(m.Task.id)).scalars().all())
            s.commit()
        max_task_num = 0
        for tid in task_ids:
            if tid.startswith("T-") and tid[2:].isdigit():
                max_task_num = max(max_task_num, int(tid[2:]))

        self._ensure_reference_data()
        self._save_settings()

        engine_settings = EngineSettings(**{**self.settings.to_dict(), "seed": new_seed})
        engine = SimulationEngine(
            self.warehouse, settings=engine_settings, seed=new_seed, on_event=self._on_engine_event
        )
        engine.set_task_sequence(max_task_num)
        self.engine = engine  # assigned before adding robots so event handlers can read state
        self.paused = not initial
        with self.Session() as s:
            sess = m.SimulationSession(
                seed=new_seed, status="PAUSED" if self.paused else "RUNNING", speed=self.speed
            )
            s.add(sess)
            s.commit()
            s.refresh(sess)
            self.session_id = sess.id
        self._pending_events.clear()
        self._recent_events.clear()
        self._last_pos_sample = {}
        self._last_batt_sample = {}
        for rec in roster:
            try:
                engine.add_robot(rec["type_id"], name=rec["name"], robot_id=rec["id"])
            except Exception:
                logger.exception("Could not restore robot %s", rec["id"])
        if not engine.robots:
            engine.add_default_fleet()
        self._pending_events.clear()  # ROBOT_ADDED events from bootstrapping need no replay
        engine.reschedule_auto_generate()
        engine._maybe_sample()
        self.flush_db(sample_now=True)
        if initial:
            self._system_event("SIM_STARTED", f"Simulation session #{self.session_id} started (seed {new_seed})")
        else:
            self._system_event("SIM_RESET", f"Simulation reset — session #{self.session_id} (seed {new_seed})")
        if notify:
            await self.notify_now()
        return self.state_payload()

    # =============================================================== event persistence
    def _on_engine_event(self, event_type: str, payload: dict) -> None:
        now = _utcnow()
        sim_time = float(payload.get("sim_time", self.engine.sim_time if self.engine else 0.0))
        alert_dict: Optional[dict] = None
        try:
            with self.Session() as s:
                alert_dict = self._apply_event(s, event_type, payload, now, sim_time)
                s.commit()
        except Exception:
            logger.exception("Failed to persist event %s", event_type)
        data = {**payload, "type": event_type, "message": format_event(event_type, payload)}
        if alert_dict is not None:
            data["alert"] = alert_dict
        for listener in list(self.event_listeners):
            try:
                listener(event_type, data)
            except Exception:
                logger.exception("Event listener failed for %s", event_type)
        message = {"type": "event", "data": data}
        self._pending_events.append(message)
        self._recent_events.append(data)
        self._state_dirty = True

    def _apply_event(self, s, etype: str, payload: dict, now: datetime, sim_time: float) -> Optional[dict]:
        engine = self.engine
        # activity log for every engine event
        s.add(
            m.ActivityLog(
                sim_time=sim_time,
                category=etype,
                level=event_level(etype),
                robot_id=payload.get("robot_id"),
                task_id=payload.get("task_id"),
                message=format_event(etype, payload),
                created_at=now,
                session_id=self.session_id,
            )
        )
        # alert mapping
        alert_dict: Optional[dict] = None
        spec = alert_for_event(etype, payload)
        if spec is not None:
            alert = m.Alert(
                category=spec["category"],
                severity=spec["severity"],
                title=spec["title"],
                message=spec["message"],
                robot_id=spec.get("robot_id"),
                task_id=spec.get("task_id"),
                sim_time=sim_time,
                created_at=now,
                acknowledged=False,
            )
            s.add(alert)
            s.flush()
            alert_dict = {
                "id": alert.id,
                "category": alert.category,
                "severity": alert.severity,
                "title": alert.title,
                "message": alert.message,
                "robot_id": alert.robot_id,
                "task_id": alert.task_id,
                "sim_time": alert.sim_time,
                "acknowledged": False,
            }

        if etype == "TASK_CREATED":
            self._upsert_task_row(s, payload["task_id"])
        elif etype == "TASK_ASSIGNED":
            task_id = payload["task_id"]
            self._upsert_task_row(s, task_id)
            row = s.get(m.Task, task_id)
            if row is not None:
                row.assigned_at = now
            s.add(
                m.TaskAssignment(
                    task_id=task_id,
                    robot_id=payload["robot_id"],
                    assigned_at=now,
                    outcome="ACTIVE",
                    sim_time=sim_time,
                )
            )
            self._upsert_robot_row(s, payload["robot_id"])
        elif etype == "TASK_STARTED":
            task_id = payload["task_id"]
            row = s.get(m.Task, task_id)
            if row is not None:
                row.status = "IN_PROGRESS"
                if row.started_at is None:
                    row.started_at = now
                if row.started_sim_at is None:
                    row.started_sim_at = sim_time
            self._upsert_task_row(s, task_id)
        elif etype == "TASK_COMPLETED":
            task_id = payload["task_id"]
            self._upsert_task_row(s, task_id)
            row = s.get(m.Task, task_id)
            if row is not None:
                row.completed_at = now
            self._close_assignment(s, task_id, "COMPLETED", None, now)
            if payload.get("robot_id"):
                self._upsert_robot_row(s, payload["robot_id"])
        elif etype == "TASK_REASSIGNED":
            task_id = payload["task_id"]
            self._upsert_task_row(s, task_id)
            self._close_assignment(s, task_id, "REASSIGNED", payload.get("reason"), now)
            if payload.get("from_robot_id"):
                self._upsert_robot_row(s, payload["from_robot_id"])
        elif etype == "TASK_FAILED":
            task_id = payload["task_id"]
            self._upsert_task_row(s, task_id)
            self._close_assignment(s, task_id, "FAILED", payload.get("reason"), now)
        elif etype == "TASK_CANCELLED":
            task_id = payload["task_id"]
            self._upsert_task_row(s, task_id)
            self._close_assignment(s, task_id, "CANCELLED", payload.get("reason"), now)
            if payload.get("robot_id"):
                self._upsert_robot_row(s, payload["robot_id"])
        elif etype == "ROBOT_REMOVED":
            row = s.get(m.Robot, payload["robot_id"])
            if row is not None:
                s.delete(row)
        elif etype in ("ROBOT_LOW_BATTERY", "ROBOT_CRITICAL_BATTERY"):
            robot_id = payload.get("robot_id")
            if engine is not None and robot_id in engine.robots:
                r = engine.robots[robot_id]
                self._upsert_robot_row(s, robot_id)
                s.add(
                    m.BatteryHistory(
                        robot_id=robot_id,
                        session_id=self.session_id,
                        sim_time=sim_time,
                        battery=round(r.battery, 2),
                        event=etype,
                        recorded_at=now,
                    )
                )
        elif etype == "OBSTACLE_ADDED":
            s.add(m.DynamicObstacle(x=payload["x"], y=payload["y"], created_at=now))
        elif etype == "OBSTACLE_REMOVED":
            ob = s.execute(
                select(m.DynamicObstacle).where(m.DynamicObstacle.x == payload["x"], m.DynamicObstacle.y == payload["y"])
            ).scalars().first()
            if ob is not None:
                s.delete(ob)
        elif etype in ("ROBOT_FAILED", "ROBOT_RECOVERED", "ROBOT_CHARGING_STARTED", "ROBOT_CHARGING_COMPLETED"):
            robot_id = payload.get("robot_id")
            self._upsert_robot_row(s, robot_id)
            if engine is not None and robot_id in engine.robots:
                r = engine.robots[robot_id]
                s.add(
                    m.BatteryHistory(
                        robot_id=robot_id,
                        session_id=self.session_id,
                        sim_time=sim_time,
                        battery=round(r.battery, 2),
                        event=etype,
                        recorded_at=now,
                    )
                )
        elif etype in ("ROBOT_COMM_FAILURE", "ROBOT_COMM_RESTORED", "ROBOT_ADDED", "ROBOT_IDLE", "ROBOT_CHARGING_DISPATCHED"):
            if payload.get("robot_id"):
                self._upsert_robot_row(s, payload["robot_id"])
        return alert_dict

    def _close_assignment(self, s, task_id: str, outcome: str, reason: Optional[str], now: datetime) -> None:
        row = s.execute(
            select(m.TaskAssignment)
            .where(m.TaskAssignment.task_id == task_id, m.TaskAssignment.outcome == "ACTIVE")
            .order_by(m.TaskAssignment.id.desc())
        ).scalars().first()
        if row is not None:
            row.outcome = outcome
            row.reason = reason
            row.ended_at = now

    def _upsert_task_row(self, s, task_id: str) -> None:
        if self.engine is None:
            return
        task = self.engine.tasks.get(task_id)
        if task is None:
            return
        row = s.get(m.Task, task_id)
        if row is None:
            row = m.Task(id=task.id, type=task.type, created_at=_utcnow())
            s.add(row)
        row.type = task.type
        row.pickup_location_id = task.pickup_id
        row.destination_location_id = task.destination_id
        row.priority = task.priority
        row.required_capabilities = list(task.required_capabilities)
        row.estimated_duration = task.estimated_duration
        row.assigned_robot_id = task.assigned_robot_id
        row.status = task.status
        row.progress = round(task.progress, 4)
        row.work_done = round(task.work_done, 3)
        row.reassign_count = task.reassign_count
        row.auto_assign = task.auto_assign
        row.failure_reason = task.failure_reason
        row.created_sim_at = task.created_sim_time
        row.assigned_sim_at = task.assigned_sim_time
        row.started_sim_at = task.started_sim_time
        row.completed_sim_at = task.completed_sim_time

    def _upsert_robot_row(self, s, robot_id: str) -> None:
        if self.engine is None:
            return
        robot = self.engine.robots.get(robot_id)
        if robot is None:
            return
        row = s.get(m.Robot, robot_id)
        if row is None:
            row = m.Robot(id=robot.id, name=robot.name, type_id=robot.type, created_at=_utcnow())
            s.add(row)
        row.name = robot.name
        row.type_id = robot.type
        row.status = robot.status
        row.battery = round(max(0.0, robot.battery), 2)
        row.x = round(robot.x, 3)
        row.y = round(robot.y, 3)
        row.cell_x = robot.cell[0]
        row.cell_y = robot.cell[1]
        row.speed = robot.speed
        row.workload = robot.workload
        row.current_task_id = robot.task_id
        row.tasks_completed = robot.tasks_completed
        row.tasks_failed = robot.tasks_failed
        row.tasks_assigned_total = robot.tasks_assigned_total
        row.distance_travelled = round(robot.distance_travelled, 3)
        row.busy_time = round(robot.busy_time, 2)
        row.idle_time = round(robot.idle_time, 2)
        row.charging_time = round(robot.charging_time, 2)
        row.collisions_avoided = robot.collisions_avoided
        row.battery_consumed = round(robot.battery_consumed, 2)
        row.updated_at = _utcnow()

    def flush_db(self, sample_now: bool = False) -> None:
        engine = self.engine
        if engine is None:
            return
        now = _utcnow()
        with self.Session() as s:
            for robot in engine.robots.values():
                self._upsert_robot_row(s, robot.id)
            for task in engine.tasks.values():
                self._upsert_task_row(s, task.id)
            if self.session_id is not None:
                sess = s.get(m.SimulationSession, self.session_id)
                if sess is not None:
                    stats = engine.build_stats()
                    sess.sim_time = round(engine.sim_time, 2)
                    sess.speed = self.speed
                    sess.status = "PAUSED" if self.paused else "RUNNING"
                    sess.tasks_completed = stats["completed_tasks"]
                    sess.tasks_failed = stats["failed_tasks"]
                    sess.reassignments = stats["reassignments"]
                    sess.collisions_avoided = stats["collisions_avoided"]
            interval = max(0.5, float(engine.settings.sample_interval))
            for robot in engine.robots.values():
                last_pos = self._last_pos_sample.get(robot.id)
                reset_detected = last_pos is not None and last_pos > engine.sim_time
                if sample_now or last_pos is None or reset_detected or engine.sim_time - last_pos >= interval:
                    s.add(
                        m.RobotPosition(
                            robot_id=robot.id,
                            robot_type=robot.type,
                            session_id=self.session_id,
                            sim_time=round(engine.sim_time, 2),
                            x=round(robot.x, 3),
                            y=round(robot.y, 3),
                            status=robot.status,
                            recorded_at=now,
                        )
                    )
                    self._last_pos_sample[robot.id] = engine.sim_time
                last_batt = self._last_batt_sample.get(robot.id)
                if sample_now or last_batt is None or reset_detected or abs(robot.battery - last_batt) >= 1.0:
                    s.add(
                        m.BatteryHistory(
                            robot_id=robot.id,
                            session_id=self.session_id,
                            sim_time=round(engine.sim_time, 2),
                            battery=round(robot.battery, 2),
                            event="sample",
                            recorded_at=now,
                        )
                    )
                    self._last_batt_sample[robot.id] = robot.battery
            s.commit()

    # =============================================================== broadcasting
    def state_payload(self) -> dict:
        assert self.engine is not None
        snap = self.engine.snapshot()
        snap.update(
            {
                "paused": self.paused,
                "speed": self.speed,
                "session_id": self.session_id,
                "running": (not self.paused) and self.started,
                "ws_connections": self.ws.active_connections,
            }
        )
        return snap

    async def _publish(self, message: dict) -> None:
        await self.ws.broadcast(message)
        if self.mqtt.available:
            topic = TOPIC_STATE if message.get("type") == "state" else TOPIC_EVENT
            await self.mqtt.publish(topic, message)

    async def _broadcast_state(self) -> None:
        await self._publish({"type": "state", "data": self.state_payload()})

    async def notify_now(self) -> None:
        if self._pending_events:
            events = list(self._pending_events)
            self._pending_events.clear()
            for msg in events:
                await self._publish(msg)
        self._state_dirty = False
        await self._broadcast_state()
        self._last_broadcast = time.perf_counter()

    def _system_event(self, etype: str, message: str, level: str = "info", extra: dict | None = None) -> None:
        now = _utcnow()
        sim_time = round(self.engine.sim_time, 3) if self.engine else 0.0
        try:
            with self.Session() as s:
                s.add(
                    m.ActivityLog(
                        sim_time=sim_time,
                        category=etype,
                        level=level,
                        message=message,
                        created_at=now,
                        session_id=self.session_id,
                    )
                )
                s.commit()
        except Exception:
            logger.exception("Failed to persist system event %s", etype)
        data = {"type": etype, "sim_time": sim_time, "message": message, **(extra or {})}
        self._pending_events.append({"type": "event", "data": data})
        self._recent_events.append(data)
        self._state_dirty = True

    async def _run_loop(self) -> None:
        last = time.perf_counter()
        while True:
            try:
                await asyncio.sleep(self.tick_interval)
                now = time.perf_counter()
                real_dt = now - last
                last = now
                if not self.paused and self.engine is not None:
                    dt = min(real_dt, 0.25) * self.speed
                    if dt > 0:
                        steps = max(1, int(math.ceil(dt / MAX_SIM_SUBSTEP)))
                        sub = dt / steps
                        for _ in range(steps):
                            self.engine.tick(sub)
                    if now - self._last_flush >= DB_FLUSH_INTERVAL_SECONDS:
                        self.flush_db()
                        self._last_flush = now
                if self._pending_events:
                    events = list(self._pending_events)
                    self._pending_events.clear()
                    for msg in events:
                        await self._publish(msg)
                if self.engine is not None and not self.paused and now - self._last_broadcast >= STATE_BROADCAST_INTERVAL_SECONDS:
                    await self._broadcast_state()
                    self._last_broadcast = now
                    self._state_dirty = False
                elif self._state_dirty and self.engine is not None:
                    await self._broadcast_state()
                    self._last_broadcast = now
                    self._state_dirty = False
                if self.demo is not None:
                    try:
                        if self.demo.poll():
                            self.flush_db()
                            await self.demo.publish()
                    except Exception:
                        logger.exception("Guided demo tick error")
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Simulation loop error")
                await asyncio.sleep(0.2)

    # =============================================================== control actions
    async def start(self) -> dict:
        was_paused = self.paused
        self.paused = False
        self._system_event("SIM_STARTED" if was_paused else "SIM_RUNNING", "Simulation started" if was_paused else "Simulation is running")
        await self.notify_now()
        return self.state_payload()

    async def pause(self) -> dict:
        if not self.paused:
            self.paused = True
            self._system_event("SIM_PAUSED", "Simulation paused")
            self.flush_db()
        await self.notify_now()
        return self.state_payload()

    async def resume(self) -> dict:
        if self.paused:
            self.paused = False
            self._system_event("SIM_RESUMED", "Simulation resumed")
        await self.notify_now()
        return self.state_payload()

    async def set_speed(self, speed: float) -> dict:
        self.speed = float(speed)
        with self.Session() as s:
            self._write_setting(s, "speed", self.speed)
            s.commit()
        self._system_event("SPEED_CHANGED", f"Simulation speed set to {self.speed:g}×", extra={"speed": self.speed})
        await self.notify_now()
        return self.state_payload()

    async def update_settings(self, updates: dict) -> dict:
        merged = {**self.settings.to_dict(), **updates}
        candidate = EngineSettings(**merged)
        if candidate.critical_battery >= candidate.low_battery:
            raise ValueError("critical_battery must be lower than low_battery")
        if candidate.charge_target <= candidate.low_battery:
            raise ValueError("charge_target must be higher than low_battery")
        if candidate.deadlock_timeout <= candidate.reroute_delay:
            raise ValueError("deadlock_timeout must be greater than reroute_delay")
        weights = [candidate.weight_eta, candidate.weight_battery, candidate.weight_workload, candidate.weight_capability]
        if sum(weights) <= 0:
            raise ValueError("At least one allocation weight must be positive")
        self.settings = candidate
        if self.engine is not None:
            self.engine.settings = candidate
            if "auto_generate" in updates or "auto_generate_interval" in updates:
                self.engine.reschedule_auto_generate()
        self._save_settings()
        self._system_event("SETTINGS_UPDATED", "Simulation settings updated")
        await self.notify_now()
        return self.settings.to_dict()

    async def reset_action(self, seed: int | None = None) -> dict:
        await self.reset(seed=seed, initial=False, notify=True)
        return self.state_payload()

    # =============================================================== robots
    async def add_robot(self, robot_type: str, name=None, robot_id=None, x=None, y=None, battery=None) -> dict:
        assert self.engine is not None
        cell = (x, y) if x is not None and y is not None else None
        robot = self.engine.add_robot(robot_type, name=name, robot_id=robot_id, cell=cell, battery=battery)
        self.flush_db()
        await self.notify_now()
        return robot.to_dict()

    async def remove_robot(self, robot_id: str) -> None:
        assert self.engine is not None
        self.engine.remove_robot(robot_id)
        self.flush_db()
        await self.notify_now()

    async def trigger_failure(self, robot_id: str) -> None:
        assert self.engine is not None
        self.engine.trigger_failure(robot_id)
        self.flush_db()
        await self.notify_now()

    async def trigger_comm_failure(self, robot_id: str, duration: float | None = 15.0) -> None:
        assert self.engine is not None
        self.engine.trigger_comm_failure(robot_id, duration=duration)
        self.flush_db()
        await self.notify_now()

    async def recover_robot(self, robot_id: str) -> None:
        assert self.engine is not None
        self.engine.recover_robot(robot_id)
        self.flush_db()
        await self.notify_now()

    # =============================================================== tasks
    async def create_task(self, payload: dict) -> dict:
        assert self.engine is not None
        task = self.engine.create_task(
            task_type=payload["type"],
            pickup_id=payload["pickup_location_id"],
            destination_id=payload.get("destination_location_id"),
            priority=payload.get("priority", 3),
            auto_assign=payload.get("auto_assign", True),
            estimated_duration=payload.get("estimated_duration"),
        )
        self.flush_db()
        await self.notify_now()
        return task.to_dict()

    async def generate_tasks(self, count: int = 3, auto_assign: bool = True) -> list[dict]:
        assert self.engine is not None
        tasks = self.engine.generate_sample_tasks(count=count, auto_assign=auto_assign)
        self.flush_db()
        await self.notify_now()
        return [t.to_dict() for t in tasks]

    async def assign_task(self, task_id: str, robot_id: str | None = None) -> tuple[bool, str]:
        assert self.engine is not None
        ok, msg = self.engine.assign_task(task_id, robot_id)
        if ok:
            self.flush_db()
            await self.notify_now()
        return ok, msg

    async def cancel_task(self, task_id: str) -> tuple[bool, str]:
        assert self.engine is not None
        ok, msg = self.engine.cancel_task(task_id)
        if ok:
            self.flush_db()
            await self.notify_now()
        return ok, msg

    # =============================================================== obstacles / routes
    async def add_obstacle(self, x: int, y: int) -> None:
        assert self.engine is not None
        self.engine.add_obstacle(x, y)
        self.flush_db()
        await self.notify_now()

    async def remove_obstacle(self, x: int, y: int) -> None:
        assert self.engine is not None
        self.engine.remove_obstacle(x, y)
        self.flush_db()
        await self.notify_now()

    def route_preview(self, start: list[int], goal: list[int], blocked: list[list[int]], ignore_dynamic_obstacles: bool = False) -> dict:
        assert self.engine is not None
        s_cell = (int(start[0]), int(start[1]))
        g_cell = (int(goal[0]), int(goal[1]))
        if not self.warehouse.in_bounds(s_cell) or not self.warehouse.in_bounds(g_cell):
            raise ValueError("start/goal cell is out of bounds")
        blocked_set = set(self.warehouse.static_blocked)
        if not ignore_dynamic_obstacles:
            blocked_set |= set(self.engine.dynamic_obstacles)
        for cell in blocked:
            c = (int(cell[0]), int(cell[1]))
            if self.warehouse.in_bounds(c):
                blocked_set.add(c)
        result = astar(self.warehouse, s_cell, g_cell, blocked_set)
        out = result.to_dict()
        out["start"] = list(s_cell)
        out["goal"] = list(g_cell)
        out["blocked"] = [list(c) for c in sorted(blocked_set - self.warehouse.static_blocked)]
        return out

    def map_for_preview(self) -> dict:
        assert self.engine is not None
        payload = self.warehouse.to_dict()
        payload["dynamic_obstacles"] = [list(c) for c in sorted(self.engine.dynamic_obstacles)]
        return payload

    # =============================================================== alerts
    async def acknowledge_alert(self, alert_id: int) -> dict | None:
        now = _utcnow()
        with self.Session() as s:
            row = s.get(m.Alert, alert_id)
            if row is None:
                return None
            row.acknowledged = True
            row.acknowledged_at = now
            s.commit()
            return {"id": row.id, "category": row.category, "severity": row.severity, "title": row.title, "message": row.message, "robot_id": row.robot_id, "task_id": row.task_id, "sim_time": row.sim_time, "created_at": row.created_at.isoformat(), "acknowledged": row.acknowledged, "acknowledged_at": row.acknowledged_at.isoformat() if row.acknowledged_at else None}

    async def acknowledge_all_alerts(self) -> int:
        now = _utcnow()
        with self.Session() as s:
            rows = s.execute(select(m.Alert).where(m.Alert.acknowledged.is_(False))).scalars().all()
            for row in rows:
                row.acknowledged = True
                row.acknowledged_at = now
            s.commit()
            count = len(rows)
        self._system_event("ALERTS_ACKNOWLEDGED", f"{count} alert(s) acknowledged")
        await self.notify_now()
        return count

    # =============================================================== misc helpers
    def recent_events(self, limit: int = 50) -> list[dict]:
        return list(self._recent_events)[-limit:][::-1]

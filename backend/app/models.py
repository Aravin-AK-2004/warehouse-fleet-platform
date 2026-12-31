"""SQLAlchemy ORM models for the fleet management platform."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from .database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


class RobotType(Base):
    __tablename__ = "robot_types"

    id = Column(String(32), primary_key=True)
    name = Column(String(80), nullable=False)
    capabilities = Column(JSON, nullable=False, default=list)
    default_speed = Column(Float, nullable=False)
    battery_per_cell = Column(Float, nullable=False)
    battery_per_second = Column(Float, nullable=False)
    color = Column(String(16), nullable=False)
    description = Column(String(255), nullable=False, default="")


class WarehouseLocation(Base):
    __tablename__ = "warehouse_locations"

    id = Column(String(40), primary_key=True)
    name = Column(String(80), nullable=False)
    kind = Column(String(32), nullable=False, index=True)
    x = Column(Integer, nullable=False)
    y = Column(Integer, nullable=False)
    description = Column(String(255), nullable=False, default="")


class Robot(Base):
    __tablename__ = "robots"

    id = Column(String(24), primary_key=True)
    name = Column(String(80), nullable=False)
    type_id = Column(String(32), ForeignKey("robot_types.id"), nullable=False, index=True)
    status = Column(String(16), nullable=False, default="IDLE")
    battery = Column(Float, nullable=False, default=100.0)
    x = Column(Float, nullable=False, default=0.0)
    y = Column(Float, nullable=False, default=0.0)
    cell_x = Column(Integer, nullable=False, default=0)
    cell_y = Column(Integer, nullable=False, default=0)
    speed = Column(Float, nullable=False, default=1.0)
    workload = Column(Float, nullable=False, default=0.0)
    current_task_id = Column(String(24), nullable=True)
    tasks_completed = Column(Integer, nullable=False, default=0)
    tasks_failed = Column(Integer, nullable=False, default=0)
    tasks_assigned_total = Column(Integer, nullable=False, default=0)
    distance_travelled = Column(Float, nullable=False, default=0.0)
    busy_time = Column(Float, nullable=False, default=0.0)
    idle_time = Column(Float, nullable=False, default=0.0)
    charging_time = Column(Float, nullable=False, default=0.0)
    collisions_avoided = Column(Integer, nullable=False, default=0)
    battery_consumed = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    robot_type = relationship("RobotType", lazy="joined")


class Task(Base):
    __tablename__ = "tasks"

    id = Column(String(24), primary_key=True)
    type = Column(String(16), nullable=False, index=True)
    pickup_location_id = Column(String(40), ForeignKey("warehouse_locations.id"), nullable=False)
    destination_location_id = Column(String(40), ForeignKey("warehouse_locations.id"), nullable=False)
    priority = Column(Integer, nullable=False, default=3)
    required_capabilities = Column(JSON, nullable=False, default=list)
    estimated_duration = Column(Float, nullable=False)
    assigned_robot_id = Column(String(24), nullable=True, index=True)
    status = Column(String(16), nullable=False, default="PENDING", index=True)
    progress = Column(Float, nullable=False, default=0.0)
    work_done = Column(Float, nullable=False, default=0.0)
    reassign_count = Column(Integer, nullable=False, default=0)
    auto_assign = Column(Boolean, nullable=False, default=True)
    failure_reason = Column(String(64), nullable=True)
    created_sim_at = Column(Float, nullable=False, default=0.0)
    assigned_sim_at = Column(Float, nullable=True)
    started_sim_at = Column(Float, nullable=True)
    completed_sim_at = Column(Float, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    assigned_at = Column(DateTime, nullable=True)
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)

    pickup_location = relationship("WarehouseLocation", foreign_keys=[pickup_location_id])
    destination_location = relationship("WarehouseLocation", foreign_keys=[destination_location_id])
    assignments = relationship("TaskAssignment", back_populates="task", cascade="all, delete-orphan")


class TaskAssignment(Base):
    __tablename__ = "task_assignments"

    id = Column(Integer, primary_key=True, autoincrement=True)
    task_id = Column(String(24), ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False, index=True)
    robot_id = Column(String(24), nullable=False, index=True)
    assigned_at = Column(DateTime, nullable=False, default=utcnow)
    ended_at = Column(DateTime, nullable=True)
    outcome = Column(String(16), nullable=False, default="ACTIVE")
    reason = Column(String(64), nullable=True)
    sim_time = Column(Float, nullable=False, default=0.0)

    task = relationship("Task", back_populates="assignments")


class RobotPosition(Base):
    __tablename__ = "robot_positions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    robot_id = Column(String(24), nullable=False, index=True)
    robot_type = Column(String(32), nullable=True)
    session_id = Column(Integer, nullable=True, index=True)
    sim_time = Column(Float, nullable=False)
    x = Column(Float, nullable=False)
    y = Column(Float, nullable=False)
    status = Column(String(16), nullable=False)
    recorded_at = Column(DateTime, nullable=False, default=utcnow)


class BatteryHistory(Base):
    __tablename__ = "battery_history"

    id = Column(Integer, primary_key=True, autoincrement=True)
    robot_id = Column(String(24), nullable=False, index=True)
    session_id = Column(Integer, nullable=True, index=True)
    sim_time = Column(Float, nullable=False)
    battery = Column(Float, nullable=False)
    event = Column(String(32), nullable=True)
    recorded_at = Column(DateTime, nullable=False, default=utcnow)


class ActivityLog(Base):
    __tablename__ = "activity_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    sim_time = Column(Float, nullable=False, index=True)
    category = Column(String(40), nullable=False, index=True)
    level = Column(String(12), nullable=False, default="info")
    robot_id = Column(String(24), nullable=True, index=True)
    task_id = Column(String(24), nullable=True, index=True)
    message = Column(Text, nullable=False)
    created_at = Column(DateTime, nullable=False, default=utcnow, index=True)
    session_id = Column(Integer, nullable=True, index=True)


class Alert(Base):
    __tablename__ = "alerts"

    id = Column(Integer, primary_key=True, autoincrement=True)
    category = Column(String(32), nullable=False, index=True)
    severity = Column(String(12), nullable=False, default="INFO", index=True)
    title = Column(String(80), nullable=False)
    message = Column(Text, nullable=False)
    robot_id = Column(String(24), nullable=True, index=True)
    task_id = Column(String(24), nullable=True)
    sim_time = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime, nullable=False, default=utcnow, index=True)
    acknowledged = Column(Boolean, nullable=False, default=False, index=True)
    acknowledged_at = Column(DateTime, nullable=True)


class SimulationSession(Base):
    __tablename__ = "simulation_sessions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    seed = Column(Integer, nullable=False)
    status = Column(String(16), nullable=False, default="RUNNING")
    speed = Column(Float, nullable=False, default=1.0)
    started_at = Column(DateTime, nullable=False, default=utcnow)
    ended_at = Column(DateTime, nullable=True)
    sim_time = Column(Float, nullable=False, default=0.0)
    tasks_completed = Column(Integer, nullable=False, default=0)
    tasks_failed = Column(Integer, nullable=False, default=0)
    reassignments = Column(Integer, nullable=False, default=0)
    collisions_avoided = Column(Integer, nullable=False, default=0)
    note = Column(String(255), nullable=True)


class SimulationSetting(Base):
    __tablename__ = "simulation_settings"

    key = Column(String(48), primary_key=True)
    value = Column(Text, nullable=False)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)


class DynamicObstacle(Base):
    __tablename__ = "dynamic_obstacles"
    __table_args__ = (UniqueConstraint("x", "y", name="uq_dynamic_obstacle_cell"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    x = Column(Integer, nullable=False)
    y = Column(Integer, nullable=False)
    created_at = Column(DateTime, nullable=False, default=utcnow)

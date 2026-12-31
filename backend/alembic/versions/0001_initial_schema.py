"""Initial schema for the fleet management platform.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-30
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0001_initial_schema"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "robot_types",
        sa.Column("id", sa.String(length=32), primary_key=True),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("capabilities", sa.JSON(), nullable=False),
        sa.Column("default_speed", sa.Float(), nullable=False),
        sa.Column("battery_per_cell", sa.Float(), nullable=False),
        sa.Column("battery_per_second", sa.Float(), nullable=False),
        sa.Column("color", sa.String(length=16), nullable=False),
        sa.Column("description", sa.String(length=255), nullable=False, server_default=""),
    )

    op.create_table(
        "warehouse_locations",
        sa.Column("id", sa.String(length=40), primary_key=True),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("x", sa.Integer(), nullable=False),
        sa.Column("y", sa.Integer(), nullable=False),
        sa.Column("description", sa.String(length=255), nullable=False, server_default=""),
    )
    op.create_index("ix_warehouse_locations_kind", "warehouse_locations", ["kind"])

    op.create_table(
        "robots",
        sa.Column("id", sa.String(length=24), primary_key=True),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("type_id", sa.String(length=32), sa.ForeignKey("robot_types.id"), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="IDLE"),
        sa.Column("battery", sa.Float(), nullable=False, server_default="100"),
        sa.Column("x", sa.Float(), nullable=False, server_default="0"),
        sa.Column("y", sa.Float(), nullable=False, server_default="0"),
        sa.Column("cell_x", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cell_y", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("speed", sa.Float(), nullable=False, server_default="1"),
        sa.Column("workload", sa.Float(), nullable=False, server_default="0"),
        sa.Column("current_task_id", sa.String(length=24), nullable=True),
        sa.Column("tasks_completed", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("tasks_failed", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("tasks_assigned_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("distance_travelled", sa.Float(), nullable=False, server_default="0"),
        sa.Column("busy_time", sa.Float(), nullable=False, server_default="0"),
        sa.Column("idle_time", sa.Float(), nullable=False, server_default="0"),
        sa.Column("charging_time", sa.Float(), nullable=False, server_default="0"),
        sa.Column("collisions_avoided", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("battery_consumed", sa.Float(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_robots_type_id", "robots", ["type_id"])

    op.create_table(
        "tasks",
        sa.Column("id", sa.String(length=24), primary_key=True),
        sa.Column("type", sa.String(length=16), nullable=False),
        sa.Column("pickup_location_id", sa.String(length=40), sa.ForeignKey("warehouse_locations.id"), nullable=False),
        sa.Column("destination_location_id", sa.String(length=40), sa.ForeignKey("warehouse_locations.id"), nullable=False),
        sa.Column("priority", sa.Integer(), nullable=False, server_default="3"),
        sa.Column("required_capabilities", sa.JSON(), nullable=False),
        sa.Column("estimated_duration", sa.Float(), nullable=False),
        sa.Column("assigned_robot_id", sa.String(length=24), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="PENDING"),
        sa.Column("progress", sa.Float(), nullable=False, server_default="0"),
        sa.Column("work_done", sa.Float(), nullable=False, server_default="0"),
        sa.Column("reassign_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("auto_assign", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("failure_reason", sa.String(length=64), nullable=True),
        sa.Column("created_sim_at", sa.Float(), nullable=False, server_default="0"),
        sa.Column("assigned_sim_at", sa.Float(), nullable=True),
        sa.Column("started_sim_at", sa.Float(), nullable=True),
        sa.Column("completed_sim_at", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("assigned_at", sa.DateTime(), nullable=True),
        sa.Column("started_at", sa.DateTime(), nullable=True),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_tasks_type", "tasks", ["type"])
    op.create_index("ix_tasks_status", "tasks", ["status"])
    op.create_index("ix_tasks_assigned_robot_id", "tasks", ["assigned_robot_id"])

    op.create_table(
        "task_assignments",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("task_id", sa.String(length=24), sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("robot_id", sa.String(length=24), nullable=False),
        sa.Column("assigned_at", sa.DateTime(), nullable=False),
        sa.Column("ended_at", sa.DateTime(), nullable=True),
        sa.Column("outcome", sa.String(length=16), nullable=False, server_default="ACTIVE"),
        sa.Column("reason", sa.String(length=64), nullable=True),
        sa.Column("sim_time", sa.Float(), nullable=False, server_default="0"),
    )
    op.create_index("ix_task_assignments_task_id", "task_assignments", ["task_id"])
    op.create_index("ix_task_assignments_robot_id", "task_assignments", ["robot_id"])

    op.create_table(
        "robot_positions",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("robot_id", sa.String(length=24), nullable=False),
        sa.Column("sim_time", sa.Float(), nullable=False),
        sa.Column("x", sa.Float(), nullable=False),
        sa.Column("y", sa.Float(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("recorded_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_robot_positions_robot_id", "robot_positions", ["robot_id"])

    op.create_table(
        "battery_history",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("robot_id", sa.String(length=24), nullable=False),
        sa.Column("sim_time", sa.Float(), nullable=False),
        sa.Column("battery", sa.Float(), nullable=False),
        sa.Column("event", sa.String(length=32), nullable=True),
        sa.Column("recorded_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_battery_history_robot_id", "battery_history", ["robot_id"])

    op.create_table(
        "activity_logs",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("sim_time", sa.Float(), nullable=False),
        sa.Column("category", sa.String(length=40), nullable=False),
        sa.Column("level", sa.String(length=12), nullable=False, server_default="info"),
        sa.Column("robot_id", sa.String(length=24), nullable=True),
        sa.Column("task_id", sa.String(length=24), nullable=True),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_activity_logs_sim_time", "activity_logs", ["sim_time"])
    op.create_index("ix_activity_logs_category", "activity_logs", ["category"])
    op.create_index("ix_activity_logs_robot_id", "activity_logs", ["robot_id"])
    op.create_index("ix_activity_logs_task_id", "activity_logs", ["task_id"])
    op.create_index("ix_activity_logs_created_at", "activity_logs", ["created_at"])

    op.create_table(
        "alerts",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("category", sa.String(length=32), nullable=False),
        sa.Column("severity", sa.String(length=12), nullable=False, server_default="INFO"),
        sa.Column("title", sa.String(length=80), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("robot_id", sa.String(length=24), nullable=True),
        sa.Column("task_id", sa.String(length=24), nullable=True),
        sa.Column("sim_time", sa.Float(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("acknowledged", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("acknowledged_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_alerts_category", "alerts", ["category"])
    op.create_index("ix_alerts_severity", "alerts", ["severity"])
    op.create_index("ix_alerts_robot_id", "alerts", ["robot_id"])
    op.create_index("ix_alerts_created_at", "alerts", ["created_at"])
    op.create_index("ix_alerts_acknowledged", "alerts", ["acknowledged"])

    op.create_table(
        "simulation_sessions",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("seed", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="RUNNING"),
        sa.Column("speed", sa.Float(), nullable=False, server_default="1"),
        sa.Column("started_at", sa.DateTime(), nullable=False),
        sa.Column("ended_at", sa.DateTime(), nullable=True),
        sa.Column("sim_time", sa.Float(), nullable=False, server_default="0"),
        sa.Column("tasks_completed", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("tasks_failed", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("reassignments", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("collisions_avoided", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("note", sa.String(length=255), nullable=True),
    )

    op.create_table(
        "simulation_settings",
        sa.Column("key", sa.String(length=48), primary_key=True),
        sa.Column("value", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )

    op.create_table(
        "dynamic_obstacles",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("x", sa.Integer(), nullable=False),
        sa.Column("y", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("x", "y", name="uq_dynamic_obstacle_cell"),
    )


def downgrade() -> None:
    op.drop_table("dynamic_obstacles")
    op.drop_table("simulation_settings")
    op.drop_table("simulation_sessions")
    op.drop_table("alerts")
    op.drop_table("activity_logs")
    op.drop_table("battery_history")
    op.drop_table("robot_positions")
    op.drop_table("task_assignments")
    op.drop_table("tasks")
    op.drop_table("robots")
    op.drop_table("warehouse_locations")
    op.drop_table("robot_types")

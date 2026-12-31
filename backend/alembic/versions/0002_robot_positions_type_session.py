"""Session attribution and robot type for replay samples.

Adds robot_type + session_id to robot_positions and session_id to activity_logs so
simulation sessions can be replayed reliably even though simulated time restarts at 0.

Revision ID: 0002_robot_positions_type_session
Revises: 0001_initial_schema
Create Date: 2026-12-30
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0002_robot_positions_type_session"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("robot_positions") as batch:
        batch.add_column(sa.Column("robot_type", sa.String(length=32), nullable=True))
        batch.add_column(sa.Column("session_id", sa.Integer(), nullable=True))
        batch.create_index("ix_robot_positions_session_id", ["session_id"])
    with op.batch_alter_table("activity_logs") as batch:
        batch.add_column(sa.Column("session_id", sa.Integer(), nullable=True))
        batch.create_index("ix_activity_logs_session_id", ["session_id"])
    with op.batch_alter_table("battery_history") as batch:
        batch.add_column(sa.Column("session_id", sa.Integer(), nullable=True))
        batch.create_index("ix_battery_history_session_id", ["session_id"])


def downgrade() -> None:
    with op.batch_alter_table("battery_history") as batch:
        batch.drop_index("ix_battery_history_session_id")
        batch.drop_column("session_id")
    with op.batch_alter_table("activity_logs") as batch:
        batch.drop_index("ix_activity_logs_session_id")
        batch.drop_column("session_id")
    with op.batch_alter_table("robot_positions") as batch:
        batch.drop_index("ix_robot_positions_session_id")
        batch.drop_column("session_id")
        batch.drop_column("robot_type")

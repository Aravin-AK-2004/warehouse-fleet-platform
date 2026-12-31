"""Alembic environment: uses WFP_DATABASE_URL when set, else alembic.ini URL."""
from __future__ import annotations

import os
import sys
from logging.config import fileConfig
from pathlib import Path

from alembic import context
from sqlalchemy import engine_from_config, pool

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import models  # noqa: F401,E402  (ensures all models are registered on Base.metadata)
from app.config import normalize_database_url  # noqa: E402
from app.database import Base  # noqa: E402

config = context.config
if config.config_file_name is not None and config.get_section("loggers"):
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def get_url() -> str:
    """Resolve the migration database URL (same precedence as the application).

    WFP_DATABASE_URL > DATABASE_URL (Render/Heroku convention) > alembic.ini URL.
    PostgreSQL URLs are used as-is (``postgres://`` normalised to ``postgresql://``);
    relative SQLite URLs from alembic.ini are resolved against the backend directory.
    """
    env_url = os.environ.get("WFP_DATABASE_URL") or os.environ.get("DATABASE_URL")
    if env_url and env_url.strip():
        return normalize_database_url(env_url)
    url = config.get_main_option("sqlalchemy.url") or ""
    if url.startswith("sqlite:///") and not url.startswith("sqlite:////") and ":memory:" not in url:
        relative = url[len("sqlite:///"):]
        return f"sqlite:///{(BACKEND_DIR / relative).resolve()}"
    return url


def run_migrations_offline() -> None:
    url = get_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        render_as_batch=url.startswith("sqlite"),
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    url = get_url()
    section = config.get_section(config.config_ini_section) or {}
    section["sqlalchemy.url"] = url
    connectable = engine_from_config(section, prefix="sqlalchemy.", poolclass=pool.NullPool)
    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            render_as_batch=url.startswith("sqlite"),
            compare_type=True,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()

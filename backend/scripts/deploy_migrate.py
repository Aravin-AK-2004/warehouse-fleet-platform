"""Safe deploy/startup migration runner.

Usage (from the backend directory or anywhere):

    python scripts/deploy_migrate.py

Behaviour:
- Resolves the database URL exactly like the application (WFP_DATABASE_URL > DATABASE_URL >
  local SQLite file).
- For PostgreSQL (Render, etc.) it waits briefly for the database to accept connections and
  takes a session-level advisory lock before running ``alembic upgrade head``, so overlapping
  deploys or restarts cannot apply the same migration concurrently. The lock is released
  afterwards (and automatically if the process exits).
- For SQLite (local development) it simply runs ``alembic upgrade head``.
- Exits non-zero on failure so the web service does not start against an outdated schema.
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app.config import get_database_url  # noqa: E402

# Arbitrary signed 32-bit key identifying this application's migration advisory lock.
ADVISORY_LOCK_KEY = 20261231
POSTGRES_CONNECT_ATTEMPTS = 15
POSTGRES_CONNECT_DELAY_SECONDS = 2.0


def _alembic_config() -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    return cfg


def _wait_for_postgres(url: str):
    engine = create_engine(url, pool_pre_ping=True)
    last_error: Exception | None = None
    for attempt in range(1, POSTGRES_CONNECT_ATTEMPTS + 1):
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return engine
        except Exception as exc:  # pragma: no cover - exercised only when DB is unreachable
            last_error = exc
            if attempt == POSTGRES_CONNECT_ATTEMPTS:
                break
            print(
                f"[migrate] PostgreSQL not ready yet (attempt {attempt}/{POSTGRES_CONNECT_ATTEMPTS}): {exc}",
                flush=True,
            )
            time.sleep(POSTGRES_CONNECT_DELAY_SECONDS)
    engine.dispose()
    raise RuntimeError(f"Could not connect to PostgreSQL after {POSTGRES_CONNECT_ATTEMPTS} attempts: {last_error}")


def run_migrations() -> None:
    url = get_database_url()
    cfg = _alembic_config()
    backend = url.split(":", 1)[0].split("+", 1)[0]
    if backend == "postgresql":
        engine = _wait_for_postgres(url)
        try:
            with engine.connect() as raw_conn:
                conn = raw_conn.execution_options(isolation_level="AUTOCOMMIT")
                conn.execute(text("SELECT pg_advisory_lock(:key)"), {"key": ADVISORY_LOCK_KEY})
                try:
                    print("[migrate] PostgreSQL advisory lock acquired; running alembic upgrade head", flush=True)
                    command.upgrade(cfg, "head")
                finally:
                    conn.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": ADVISORY_LOCK_KEY})
        finally:
            engine.dispose()
    else:
        print(f"[migrate] Database backend '{backend}'; running alembic upgrade head", flush=True)
        command.upgrade(cfg, "head")
    print("[migrate] Database schema is up to date (alembic head).", flush=True)


if __name__ == "__main__":
    try:
        run_migrations()
    except Exception as exc:  # noqa: BLE001 - surface a clear startup failure
        print(f"[migrate] Migration failed: {exc}", file=sys.stderr, flush=True)
        sys.exit(1)

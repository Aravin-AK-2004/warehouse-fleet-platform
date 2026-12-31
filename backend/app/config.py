"""Application configuration (environment-driven, local-first defaults)."""
from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
DATA_DIR = BACKEND_DIR / "data"


def normalize_database_url(url: str) -> str:
    """Normalise database URLs from managed platforms (Render/Heroku emit ``postgres://``)."""
    value = url.strip()
    if value.startswith("postgres://"):
        value = "postgresql://" + value[len("postgres://") :]
    return value


def get_database_url() -> str:
    """Environment-based database URL.

    Precedence: ``WFP_DATABASE_URL`` > ``DATABASE_URL`` (Render/Heroku convention) >
    local SQLite file ``backend/data/fleet.db``. PostgreSQL URLs are SQLAlchemy-compatible
    (``postgresql://`` with psycopg2); legacy ``postgres://`` URLs are normalised.
    """
    raw = os.environ.get("WFP_DATABASE_URL") or os.environ.get("DATABASE_URL")
    if raw and raw.strip():
        return normalize_database_url(raw)
    return f"sqlite:///{DATA_DIR / 'fleet.db'}"


TICK_INTERVAL_SECONDS = float(os.environ.get("WFP_TICK_INTERVAL", "0.05"))
STATE_BROADCAST_INTERVAL_SECONDS = float(os.environ.get("WFP_BROADCAST_INTERVAL", "0.08"))
DB_FLUSH_INTERVAL_SECONDS = float(os.environ.get("WFP_FLUSH_INTERVAL", "0.5"))
SIM_SAMPLE_INTERVAL_SECONDS = 2.0
MAX_SIM_SUBSTEP = 0.25
MQTT_BROKER_URL = os.environ.get("WFP_MQTT_URL", "")
MQTT_TOPIC = os.environ.get("WFP_MQTT_TOPIC", "warehouse/fleet")

# Security: browser origins allowed to call the API / open a WebSocket (comma-separated).
# Same-host origins are always allowed (covers production single-server deployments).
DEFAULT_ALLOWED_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000"


def get_allowed_origins() -> list[str]:
    """Browser origins allowed for CORS and WebSocket upgrades.

    Includes configured origins (``WFP_ALLOWED_ORIGINS``), the Render external URL when
    running on Render (``RENDER_EXTERNAL_URL``) and — via :func:`is_origin_allowed` — any
    same-host origin (covers the single-service production deployment and custom domains).
    """
    raw = os.environ.get("WFP_ALLOWED_ORIGINS")
    if raw is None:
        # Local development keeps the localhost defaults; on Render (or when explicitly in
        # production) only same-host origins, RENDER_EXTERNAL_URL and explicitly configured
        # origins are allowed instead of localhost dev origins.
        on_render = bool(os.environ.get("RENDER_EXTERNAL_URL")) or os.environ.get("WFP_ENV", "").lower() == "production"
        raw = "" if on_render else DEFAULT_ALLOWED_ORIGINS
    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    render_url = os.environ.get("RENDER_EXTERNAL_URL", "").strip().rstrip("/")
    if render_url and render_url not in origins:
        origins.append(render_url)
    return origins


def is_origin_allowed(origin: str | None, request_host: str | None = None) -> bool:
    """Allow non-browser clients (no Origin), configured origins and same-host origins."""
    if not origin:
        return True
    origin = origin.strip().rstrip("/")
    if origin in get_allowed_origins():
        return True
    if request_host:
        try:
            from urllib.parse import urlparse

            parsed = urlparse(origin)
            if parsed.scheme in ("http", "https") and parsed.netloc.lower() == request_host.lower():
                return True
        except Exception:
            pass
    return False

#!/usr/bin/env bash
# Production start command used by Render (and the Docker image).
# - runs database migrations safely before accepting traffic
# - binds to 0.0.0.0 and the platform-provided $PORT
# - always runs a SINGLE worker process (simulation state is held in memory)
set -euo pipefail

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$BACKEND_DIR"

export PYTHONUNBUFFERED=1
# Never let a platform default enable multiple Uvicorn workers/processes.
unset WEB_CONCURRENCY || true

PORT="${PORT:-8000}"

# Resolve Python: Render/Docker expose `python`; fall back to the local venv or `python3`.
if command -v python >/dev/null 2>&1; then
  PYTHON_BIN="python"
elif [ -x "${BACKEND_DIR}/.venv/bin/python" ]; then
  PYTHON_BIN="${BACKEND_DIR}/.venv/bin/python"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON_BIN="python3"
else
  echo "[start] No Python interpreter found (expected python or backend/.venv/bin/python)" >&2
  exit 1
fi

echo "[start] Backend directory: ${BACKEND_DIR}"
echo "[start] Applying database migrations..."
"${PYTHON_BIN}" scripts/deploy_migrate.py

echo "[start] Starting FleetOps on 0.0.0.0:${PORT} (single process, 1 worker)"
exec "${PYTHON_BIN}" -m uvicorn app.main:app \
  --host 0.0.0.0 \
  --port "${PORT}" \
  --workers 1 \
  --proxy-headers \
  --forwarded-allow-ips="*"

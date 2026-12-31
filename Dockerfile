# syntax=docker/dockerfile:1
# Multi-stage image for the Intelligent Multi-Robot Fleet Management Platform.
# FastAPI serves both the REST/WebSocket API and the built React frontend on a single origin.

# ---------- Stage 1: build the frontend (React + Vite) ----------
FROM node:20-bookworm-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Optional build-time overrides for split hosting. Leave empty for the standard
# single-service deployment where the frontend uses same-origin API/WebSocket URLs.
ARG VITE_API_BASE_URL=""
ARG VITE_WS_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_WS_URL=${VITE_WS_URL}
RUN npm run build

# ---------- Stage 2: Python runtime (FastAPI + simulation engine) ----------
FROM python:3.11-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# Install Python dependencies first for better layer caching (includes psycopg2-binary for PostgreSQL).
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --upgrade pip && pip install -r backend/requirements.txt

# Run as an unprivileged user; keep a writable data directory for optional SQLite usage.
RUN useradd --create-home --uid 10001 appuser \
    && mkdir -p /app/backend/data /app/frontend \
    && chown -R appuser:appuser /app

COPY --chown=appuser:appuser backend/ backend/
COPY --from=frontend-build --chown=appuser:appuser /app/frontend/dist frontend/dist

WORKDIR /app/backend
USER appuser

# Render provides PORT at runtime (defaults to 8000 for local Docker runs).
ENV PORT=8000
EXPOSE 8000

# Runs safe migrations then a single Uvicorn worker on 0.0.0.0:$PORT.
CMD ["bash", "scripts/render_start.sh"]

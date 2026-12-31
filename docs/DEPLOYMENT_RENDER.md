# Production Deployment Guide — Render Free (Docker + SQLite demo)

This document prepares the **Intelligent Multi-Robot Fleet Management Platform** for a public **Render Free** web service using Docker and a temporary SQLite database. Nothing has been deployed: applying the Blueprint or clicking **Deploy** requires your approval.

## 1. Target Topology (Free plan, no paid services)

- **One Render Free Web Service** (Docker runtime) running FastAPI. It serves the REST API, the `/ws` WebSocket and the compiled React frontend from the **same origin**.
- **No Render PostgreSQL/database service is created** (`render.yaml` has no `databases:` block). The app uses its default SQLite database file inside the container (`/app/backend/data/fleet.db`), initialized automatically on every fresh container start. This is a *temporary free-demo database*: Render Free has an ephemeral filesystem and no persistent disks, so data resets on restart/redeploy/spin-down (see §11 limitations).
- **One backend process / one Uvicorn worker** (`--workers 1` enforced by `backend/scripts/render_start.sh`; `WEB_CONCURRENCY` is unset; keep Render instances = 1). Simulation state lives in memory.
- **WebSocket support** works on Render Free over `wss://<service-host>/ws`; the frontend reconnects automatically and resynchronizes state over REST.
- **Deployment-only shared-password protection** (`WFP_ACCESS_PASSWORD`) protects write APIs and WebSocket connections, while keeping GET health checks and read-only endpoints public.

### How FastAPI serves the compiled React frontend

- `backend/app/config.py`: `PROJECT_ROOT = BACKEND_DIR.parent`; `FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"`.
- In the Docker image: `BACKEND_DIR = /app/backend`, so FastAPI expects the built frontend at exactly **`/app/frontend/dist`**.
- `Dockerfile` stage 1 builds the React app (`npm ci && npm run build` → `/app/frontend/dist` in the build stage); stage 2 copies that directory to **`/app/frontend/dist`** (`COPY --from=frontend-build ... /app/frontend/dist`).
- `backend/app/main.py` mounts `StaticFiles(directory=FRONTEND_DIST, html=True)` at `/` when the directory exists, after mounting `/api/*` and `/ws`. The SPA uses hash routing (`#/overview`, `#/demo`, …), so no server-side fallback route is needed.
- Locally (non-Docker), the same path resolves to `<project>/frontend/dist` after `npm run build`.

**Verified:** running `backend/scripts/render_start.sh` locally against the freshly built `frontend/dist` served `/` with HTTP 200 and the new hashed bundle, while `/api/health` returned 200.

## 2. Docker Build Configuration (exact)

`Dockerfile` (project root) is a two-stage build:

```dockerfile
# Stage 1 — build React/Vite frontend with Node 20
FROM node:20-bookworm-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ARG VITE_API_BASE_URL=""
ARG VITE_WS_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} VITE_WS_URL=${VITE_WS_URL}
RUN npm run build

# Stage 2 — Python 3.11 runtime (FastAPI + simulation engine)
FROM python:3.11-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install --upgrade pip && pip install -r backend/requirements.txt
RUN useradd --create-home --uid 10001 appuser \
    && mkdir -p /app/backend/data /app/frontend \
    && chown -R appuser:appuser /app
COPY --chown=appuser:appuser backend/ backend/
COPY --from=frontend-build --chown=appuser:appuser /app/frontend/dist frontend/dist
WORKDIR /app/backend
USER appuser
ENV PORT=8000
EXPOSE 8000
CMD ["bash", "scripts/render_start.sh"]
```

- `.dockerignore` excludes `frontend/node_modules`, `frontend/dist`, `backend/.venv`, caches, `backend/data/*.db` (local SQLite data is **never** baked into the image), `backend/tests`, `docs` and all `.env*` files (secrets never enter the build context).
- `backend/scripts/render_start.sh` resolves Python (`python` on Render/Docker; falls back to `.venv/bin/python` locally), runs `scripts/deploy_migrate.py` (Alembic `upgrade head`), then:
  `exec python -m uvicorn app.main:app --host 0.0.0.0 --port "$PORT" --workers 1 --proxy-headers --forwarded-allow-ips="*"`.
- `PORT` defaults to `8000` only for local Docker runs; Render injects `PORT` automatically.

## 3. Database Configuration, Initialization and Migrations

- **Default/free database:** SQLite at `backend/data/fleet.db` (in Docker: `/app/backend/data/fleet.db`) when `WFP_DATABASE_URL` / `DATABASE_URL` are unset. `backend/data/.gitkeep` is kept in Git so the directory exists; `.dockerignore` excludes `*.db`.
- **Fresh deployment initialization:** on container start `render_start.sh` runs `python scripts/deploy_migrate.py`, which executes `alembic upgrade head` (`0001_initial_schema` → `0002_robot_positions_type_session`) creating all 12 tables in the writable `/app/backend/data` directory. Then Uvicorn starts the app; `SimulationService.startup()` seeds robot types (4), warehouse locations (14), settings, and the default 8-robot fleet and starts the simulation loop. If migration fails, the script exits non-zero and the service does not start (Render marks the deploy failed and health checks fail).
- **Required migration command (local development, from `backend/`):**
  ```bash
  .venv/bin/alembic upgrade head
  ```
  In the container/Render this is automated via `python scripts/deploy_migrate.py` (equivalent to `alembic upgrade head`). You do not run a separate migration command on Render; the start command performs it safely before serving traffic. Manual one-off commands on Render (Shell tab, free instances may not offer Shell — use local or logs): `python scripts/deploy_migrate.py`.
- **PostgreSQL support remains in code** (`WFP_DATABASE_URL`/`DATABASE_URL`, `psycopg2-binary`, advisory lock in `deploy_migrate.py`) for future paid deployments, but it is **not required or provisioned** for this free setup; no paid database is created.
- **Local data untouched:** local `backend/data/fleet.db` was not modified by deployment work and is excluded from Git/Docker contexts.

## 4. Deployment-Only Access Protection (shared password)

Controlled solely by the environment variable **`WFP_ACCESS_PASSWORD`** (no password is hardcoded anywhere):

| | Behaviour when `WFP_ACCESS_PASSWORD` is set (production) | Behaviour when unset/blank (local dev/tests) |
|---|---|---|
| `GET /api/health`, `GET /api/access/status` | Public (Render health checks work) | Public (`protected: false`) |
| Other `GET` APIs and static frontend | Public (read-only dashboard/replay data) | Public |
| Mutating APIs (`POST`/`PUT`/`PATCH`/`DELETE` under `/api/`, including `/api/demo/*`, `/api/simulation/*`, `/api/robots*`, `/api/tasks*`, `/api/settings`, `/api/alerts/*`, `/api/access/verify`) | **401** unless header `X-Access-Password` matches the configured password (constant-time comparison) | Allowed |
| WebSocket `/ws` | Origin check first; then the **first WebSocket message** must be `{"type":"auth","password":"<password>"}` (10 s timeout). Wrong/missing auth closes with code **4401** and no simulation state is sent. Password never appears in the URL. | Initial state sent immediately as before |
| Frontend | Calls `/api/access/status`; if protected and no password is stored for the tab, shows an **Access protected** unlock gate. On submit it verifies via `POST /api/access/verify` (`X-Access-Password`), stores the password only in `sessionStorage` for the tab, then connects the WebSocket (sends auth frame on every connect/reconnect) and attaches `X-Access-Password` to all write requests. A WebSocket close `4401` (e.g. password rotated) clears the stored password and reloads to the gate. | No gate; same-origin behavior unchanged |

- CORS `allow_headers` includes `X-Access-Password` so a split-frontend preflight succeeds; the 401 response from the access gate includes security headers and CORS origin only when the origin is allowed.
- Health endpoint `/api/health` includes `"access_protected": true|false` (no secret) for diagnostics. `/api/access/status` is the SPA's public probe.
- **Render setup:** set `WFP_ACCESS_PASSWORD` as a secret environment variable (in `render.yaml` it is `sync: false`, so Render asks for the value when applying the Blueprint; you may also add/edit it under Dashboard → Environment and mark it secret). Use a long random value; do not commit it.

## 5. CORS, WebSocket Origin Validation and Security Headers

- **CORS (`CORSMiddleware`):** origins from `WFP_ALLOWED_ORIGINS` + `RENDER_EXTERNAL_URL`; `allow_credentials=False`; methods GET/POST/PUT/DELETE/OPTIONS; headers `Content-Type, Authorization, X-Access-Password`. Locally the default list includes localhost:5173/8000; on Render (`RENDER_EXTERNAL_URL` present) the localhost dev origins are dropped unless explicitly set in `WFP_ALLOWED_ORIGINS`. Same-host origins always work (no CORS config needed for the single-service setup, including custom domains).
- **WebSocket `/ws` origin validation:** non-browser clients without `Origin` allowed; configured origins and `RENDER_EXTERNAL_URL` allowed; any origin whose `host:port` matches the request `Host` allowed; other browser origins closed with code `1008` before authentication.
- **WebSocket reconnection (frontend `store.ts`):** `connectSocket()` opens `wss://<same-host>/ws` in production (`ws://` locally; optional `VITE_WS_URL` / `VITE_API_BASE_URL` build args for split hosting). On open it sends the auth frame when a password is stored, then resyncs via REST (`/api/simulation/state`, unacknowledged alert count, `/api/demo/state`). On unexpected close it retries every 1.5 s; `disconnectSocket()` on app teardown stops retries; close code `4401` clears the stored password and reloads to the unlock gate. Unit-tested in `frontend/src/test/store.test.ts` and backend `tests/test_websocket.py` / `tests/test_security.py`.
- **Security headers (`app/main.py`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, strict `Content-Security-Policy` (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'`), and HSTS (`Strict-Transport-Security: max-age=31536000; includeSubDomains`) when the request is HTTPS (Render TLS proxy sets `X-Forwarded-Proto: https`; Uvicorn trusts proxy headers via start flags). 401 responses also carry these headers.
- **Other hardening:** Docker runs as non-root `appuser`; CSV exports neutralise formula injection; Pydantic validation rejects unknown/malformed fields; slow WebSocket clients are evicted; no secrets in code or frontend bundle; `.env*` excluded from Docker context and git-ignored.

## 6. Files Added / Updated

| File | Purpose |
|---|---|
| `render.yaml` | Render Free Blueprint: Docker web service only (no database), health check `/api/health`, `autoDeploy: false`, `WFP_ACCESS_PASSWORD` (`sync: false`), `PYTHONUNBUFFERED=1` |
| `Dockerfile`, `.dockerignore` | Multi-stage production image; frontend copied to exact `/app/frontend/dist`; secrets/local DB excluded |
| `backend/scripts/render_start.sh` | Migrations + single-worker Uvicorn on `0.0.0.0:$PORT` |
| `backend/scripts/deploy_migrate.py` | Safe Alembic `upgrade head` runner (SQLite local; PostgreSQL advisory lock if ever used) |
| `backend/.env.production.example` | Production environment template (access password, optional overrides, no real secrets) |
| `backend/app/access.py`, `backend/app/api/access.py` | Shared-password helpers + `/api/access/status` (public) and `/api/access/verify` (protected) |
| `backend/app/main.py`, `api/ws.py`, `communication/websocket.py`, `api/warehouse.py` | Access gate middleware, WebSocket auth-first handshake, CORS header addition, health `access_protected` flag |
| `frontend/src/access.ts`, `components/AccessGate.tsx`, `App.tsx`, `api.ts`, `store.ts` | Unlock gate, auth header on writes, WS auth frame, 4401 handling; existing same-origin defaults preserved |
| `backend/tests/test_security.py`, `test_api_completeness.py`; frontend tests | Tests for the access gate, WS auth, API header, unlock gate, route completeness |
| `README.md` | Updated Render deployment section |
| `.gitignore` | Ignores `.env*` except `*.example` templates; already ignored local DBs/build/venv |

## 7. Exact Render Dashboard Steps (Free plan)

**Prerequisite:** Render deploys from Git. This project is not yet a Git repository — push it to GitHub/GitLab/Bitbucket first (confirm no secrets/local DBs are staged thanks to `.gitignore`):
```bash
cd /Users/aravindak/warehouse-fleet-platform
git init && git add . && git status
git commit -m "Prepare Render free deployment"
git branch -M main
git remote add origin git@github.com:<you>/<repo>.git
git push -u origin main
```

### Option A — Blueprint (`render.yaml`, recommended)
1. Render Dashboard → **Blueprints** → **New Blueprint Instance**.
2. Connect Git provider → choose the repository and branch.
3. Render reads `render.yaml` and shows one resource: **warehouse-fleet-platform** — Web Service, Runtime **Docker**, **Plan: Free**, Region: **Oregon**, Health Check Path `/api/health`, Auto-Deploy off.
4. When prompted for the environment variable **`WFP_ACCESS_PASSWORD`** (`sync: false`), enter a strong shared password (stored as a secret). If you leave it blank, the app is unprotected — strongly discouraged for a public URL.
5. Confirm **no database/paid resource** is listed. Optionally change Region (e.g. `singapore`, `frankfurt`, `ohio`, `virginia`) in `render.yaml`/the review screen.
6. Click **Apply / Create Resources** only when you approve deployment.
7. Render builds the Docker image and starts `bash scripts/render_start.sh`; watch logs for `[migrate]`, `Uvicorn running on http://0.0.0.0:<PORT>` and a single server process. Open `https://<service-name>.onrender.com`; enter the shared password at the unlock gate. Future pushes do not auto-deploy (`autoDeploy: false`) — use **Manual Deploy → Deploy latest commit**.

### Option B — Manual Dashboard setup
1. Dashboard → **New + → Web Service** → connect repository/branch.
2. Name: `warehouse-fleet-platform`.
3. **Runtime/Language:** Docker. Dockerfile path `./Dockerfile`, Docker context `.`.
4. **Instance Type / Plan:** **Free**. Keep **instances = 1** (no autoscaling). Do not add a disk/database (none is free/persistent here).
5. **Region:** your choice (Oregon default).
6. **Start/Build commands:** leave blank for Docker (the image `CMD` runs the start script).
7. **Health Check Path:** `/api/health`.
8. **Auto-Deploy:** Off (recommended for manual approval).
9. **Environment Variables:**
   - `WFP_ACCESS_PASSWORD` = your strong shared password (mark as secret)
   - `PYTHONUNBUFFERED` = `1`
   - Do **not** set `PORT` (Render injects it), `WEB_CONCURRENCY`, or `WFP_DATABASE_URL` (SQLite default is used).
10. Click **Create Web Service** only when you approve.

## 8. Environment Variables

Template: `backend/.env.production.example`.

| Name | Required | Where set | Notes |
|---|---|---|---|
| `WFP_ACCESS_PASSWORD` | **Yes (strongly recommended; required for protection)** | Render Dashboard/Blueprint (`sync: false`) | Shared password for write APIs (`X-Access-Password`) and WebSocket auth frame. Unset = protection disabled (local dev/tests). Never hardcode/commit. |
| `PYTHONUNBUFFERED` | Optional | `render.yaml` / Dashboard | Set to `1` for live logs |
| `PORT` | No (Render injects) | Render automatically | Container binds `0.0.0.0:$PORT` (local Docker default 8000). Do not set manually. |
| `WFP_DATABASE_URL` / `DATABASE_URL` | No | Leave unset for free demo | Defaults to SQLite `backend/data/fleet.db` (`/app/backend/data/fleet.db` in Docker). Optional PG DSN available only for future paid deployments. |
| `WFP_ALLOWED_ORIGINS` | No | Dashboard | Extra CORS/WS origins for split frontend; same-host + `RENDER_EXTERNAL_URL` allowed automatically; localhost defaults dropped on Render |
| `RENDER_EXTERNAL_URL` | Auto | Render injects | Used for allowed origins automatically |
| `WFP_TICK_INTERVAL` / `WFP_BROADCAST_INTERVAL` / `WFP_FLUSH_INTERVAL` | No | Dashboard | Defaults 0.05 / 0.08 / 0.5 |
| `WFP_MQTT_URL` / `WFP_MQTT_TOPIC` | No | Dashboard | Disabled unless configured + `paho-mqtt` installed |
| `VITE_API_BASE_URL` / `VITE_WS_URL` | No | Docker build args | Only for split hosting; leave unset for single-service same-origin build |
| `WEB_CONCURRENCY` | **Do not set** | — | Start script unsets it and forces `--workers 1` |

## 9. Local Verification Performed (and Local Docker Instructions)

**Verified locally (not on Render; deployment not performed):**
- Backend `pytest`: **139 passed** (including new access-protection tests: public health/reads, 401 for missing/wrong password on POST/PUT/DELETE, correct password unlocks writes, verify endpoint, preflight allowed, WebSocket rejects missing/wrong auth with code 4401, correct auth receives state + ping/pong, origin check still first).
- Frontend `npm test`: **64 passed** (new tests: access header attached only to writes, verify endpoint, WebSocket auth frame only when password stored and never in URL, unlock gate wrong/right password + sessionStorage); `npm run typecheck` clean; production build successful.
- `render_start.sh` with `WFP_ACCESS_PASSWORD` + temp SQLite DB + `PORT=8011`: migrations applied on a fresh DB, served built frontend at `/`, bound `0.0.0.0:8011`, single process, health 200, WS auth flow verified.
- Fresh SQLite database initialization (tables + default 8 robots on first startup), HSTS behind `X-Forwarded-Proto: https`, CORS origin policy on Render, `deploy_migrate.py` idempotent.
- **Docker build itself was not executed locally** because Docker is not installed on the development machine; the Dockerfile stages were verified individually via the equivalent `npm ci`/`npm run build`/`pip install -r backend/requirements.txt`/`render_start.sh` steps. `render.yaml` was YAML-parsed; Render validates Blueprint fields on apply.

**Local verification commands (if Docker is installed):**
```bash
cd /Users/aravindak/warehouse-fleet-platform
docker build -t warehouse-fleet-platform .
docker run --rm -p 8000:8000 \
  -e PORT=8000 \
  -e WFP_ACCESS_PASSWORD='choose-a-strong-local-password' \
  warehouse-fleet-platform
# open http://127.0.0.1:8000/  -> unlock gate -> enter password -> dashboard
curl -s http://127.0.0.1:8000/api/health
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://127.0.0.1:8000/api/simulation/pause          # 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'X-Access-Password: choose-a-strong-local-password' http://127.0.0.1:8000/api/simulation/pause  # 200
```
No-Docker local smoke (tests the same start script with SQLite):
```bash
cd /Users/aravindak/warehouse-fleet-platform/frontend && npm run build
cd ../backend
PORT=8011 WFP_ACCESS_PASSWORD='local-test' WFP_DATABASE_URL=sqlite:////tmp/wfp_demo.db bash scripts/render_start.sh
```
(Use a temporary DB path for smoke tests so local `backend/data/fleet.db` is never touched.)

## 10. Post-Deploy Verification (after you approve deployment)

1. Open `https://<service>.onrender.com/` → **Access protected** gate appears.
2. `curl -fsS https://<service>.onrender.com/api/health` → `{"status":"ok",...,"access_protected":true}`; `GET /api/access/status` → `{"protected":true}` (both public).
3. Wrong password in gate → error, no access; correct password → dashboard loads, top bar shows **Real-time** (green), `/ws` is `wss://` 101.
4. `curl -X POST https://<service>.onrender.com/api/simulation/pause` → **401**; with header `X-Access-Password: <password>` → **200**. Static files and read APIs remain open.
5. Render logs show `[migrate] Database backend 'sqlite'…`, `Uvicorn running on http://0.0.0.0:<PORT>` and one server process. `GET /api/health` returns 8 robots.
6. Generate tasks / run a demo scenario → works; trigger a manual redeploy/restart → WebSocket reconnects (if the stored password is still valid, auth succeeds; favor `Unlock` again if sessionStorage was cleared) and SQLite is re-initialized fresh (expected on Free).
7. Confirm no secrets appear in build logs/repo; `WFP_ACCESS_PASSWORD` is stored only in Render env/secrets.

## 11. Known Limitations of the Free Hosting Configuration

- **Ephemeral SQLite database:** Render Free web services have an ephemeral filesystem and no persistent disks. The SQLite DB is recreated empty on every deploy, restart, or spin-down/scale-up; task/alert/session history and replay data do **not** persist across those events. Live state resets to the seeded 8-robot fleet each time. This is intentional for a free demo; a persistent paid Render disk or PostgreSQL is required for durable production data (not part of this free setup).
- **Free web service spin-down / cold start:** Render Free services spin down after a period of inactivity; the next request (or WebSocket reconnect) wakes the service and can take tens of seconds. The frontend retries WebSocket connections (1.5 s interval) and resyncs via REST; open the URL shortly before an evaluation/demo. A paid instance avoids sleep.
- **Single instance required:** no horizontal scaling, no multiple workers; scaling would split the in-memory simulation and WebSockets.
- **No built-in user accounts:** the shared-password gate is a lightweight deployment-only mechanism (one password, stored in browser sessionStorage per tab; write APIs/WS protected but read-only APIs/static assets remain public; no per-user audit/roles, no rate limiting). Do not treat it as full authentication; share the password only with intended users and use a long random value. Rotating `WFP_ACCESS_PASSWORD` in Render requires restarting/redeploying and users re-entering it (existing sessions get 401/4401; WebSocket 4401 reloads to gate).
- **Shared password visibility:** password travels via HTTPS headers/first WS frame (not URL); any client with the password can control the simulation; browser devtools/logs/proxies could observe it if TLS is terminated. No CSRF tokens beyond custom header/CORS; read data is public.
- **Resource limits:** Render Free has limited CPU/RAM (0.1 CPU / 512 MB class), build minutes and bandwidth; the 50-robot/60 fps measurements were on a local machine, not guaranteed on Free instance CPU. The 3D scene may be less smooth under CPU throttling.
- **Build/runtime caveats:** Docker image is built remotely on Render (not tested locally here); first build takes several minutes; free instances may have limited Shell access for manual commands.
- **Temporary local SQLite path** `/app/backend/data` lives inside the container; no files outside `/tmp`/container survive restarts; no backups on Free.
- **No auto-deploy:** `autoDeploy: false` is set; you must trigger manual deploys. Nothing in this preparation deployed or published anything.

## 12. What You Must Configure Manually

- [ ] Approve deployment (nothing deployed).
- [ ] Push this project to a Git repository (Render requirement); confirm no `.env*` secrets, `.venv`, `node_modules`, `*.db` are committed.
- [ ] Choose Render region (Oregon default) and confirm plan **Free** for the single Docker Web Service; do **not** add a database or paid resource.
- [ ] Set **`WFP_ACCESS_PASSWORD`** to a strong shared password in Render Dashboard/Blueprint prompt (secret). Optionally set `WFP_ALLOWED_ORIGINS` only for split frontend.
- [ ] Leave `PORT`, `WEB_CONCURRENCY`, `WFP_DATABASE_URL` unset; keep instances = 1; health check `/api/health`; Auto-Deploy off.
- [ ] After deploy: run the §10 verification checklist; share the access password privately with evaluators.
- [ ] For data that must survive restarts, plan a paid persistent disk or PostgreSQL in future (outside this free configuration).

"""FastAPI application factory for the Intelligent Multi-Robot Fleet Management Platform."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .access import ACCESS_HEADER, WRITE_METHODS, access_protection_enabled, password_matches
from .api import api_router
from .communication.mqtt import MqttAdapter
from .communication.websocket import ConnectionManager
from .config import (
    FRONTEND_DIST,
    MQTT_BROKER_URL,
    MQTT_TOPIC,
    get_allowed_origins,
    get_database_url,
    is_origin_allowed,
)
from .database import create_db_engine, create_session_factory
from .services.simulation_service import SimulationService

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("fleet")


def create_app(database_url: str | None = None, tick_interval: float | None = None) -> FastAPI:
    url = database_url or get_database_url()
    engine = create_db_engine(url)
    session_factory = create_session_factory(engine)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        ws_manager = ConnectionManager()
        mqtt = MqttAdapter(MQTT_BROKER_URL, MQTT_TOPIC)
        service = SimulationService(session_factory, ws_manager, mqtt, tick_interval=tick_interval)
        app.state.service = service
        app.state.ws_manager = ws_manager
        app.state.db_engine = engine
        app.state.session_factory = session_factory
        await service.startup()
        from .services.demo_service import DemoService

        demo_service = DemoService(service)
        app.state.demo = demo_service
        logger.info("Fleet platform ready — session %s", service.session_id)
        try:
            yield
        finally:
            await service.shutdown()
            engine.dispose()

    app = FastAPI(
        title="Intelligent Multi-Robot Fleet Management Platform",
        version="1.0.0",
        description=(
            "Software-based 3D warehouse simulation with an intelligent multi-robot coordination "
            "engine: weighted task allocation, A* navigation, reservation-based collision avoidance, "
            "battery-aware charging and dynamic task reassignment."
        ),
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=get_allowed_origins(),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", ACCESS_HEADER],
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        # Deployment-only shared-password protection for mutating API calls. Read endpoints,
        # static assets, /docs and /api/health stay accessible (health checks must pass).
        if (
            access_protection_enabled()
            and request.method in WRITE_METHODS
            and request.url.path.startswith("/api/")
            and not password_matches(request.headers.get(ACCESS_HEADER))
        ):
            response = JSONResponse(status_code=401, content={"detail": "Access password required"})
            response.headers["WWW-Authenticate"] = 'Password realm="FleetOps"'
            origin = request.headers.get("origin")
            if origin and is_origin_allowed(origin, request.headers.get("host")):
                response.headers["Access-Control-Allow-Origin"] = origin
        else:
            response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        path = request.url.path
        if not (path.startswith("/docs") or path.startswith("/redoc") or path.startswith("/openapi")):
            response.headers.setdefault(
                "Content-Security-Policy",
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; "
                "object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
            )
        # HSTS only when the request arrived over HTTPS (directly or via Render's TLS proxy).
        forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
        if request.url.scheme == "https" or forwarded_proto == "https":
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response

    @app.exception_handler(ValueError)
    async def _handle_value_error(request: Request, exc: ValueError):
        return JSONResponse(status_code=400, content={"detail": str(exc)})

    @app.exception_handler(KeyError)
    async def _handle_key_error(request: Request, exc: KeyError):
        detail = exc.args[0] if exc.args else "Not found"
        return JSONResponse(status_code=404, content={"detail": str(detail)})

    app.include_router(api_router)

    if FRONTEND_DIST.is_dir():
        # Serve the built single-page frontend (hash-based routing → no server fallback needed).
        app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")

    return app


app = create_app()

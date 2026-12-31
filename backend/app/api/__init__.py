"""REST + WebSocket API router aggregation."""
from fastapi import APIRouter

from . import access, alerts, analytics, demo, replay, robots, settings, simulation, tasks, warehouse, ws

api_router = APIRouter()
for _router in (
    warehouse.router,
    access.router,
    robots.router,
    tasks.router,
    simulation.router,
    replay.router,
    alerts.router,
    analytics.router,
    settings.router,
    demo.router,
    ws.router,
):
    api_router.include_router(_router)

__all__ = ["api_router"]

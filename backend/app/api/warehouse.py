"""Warehouse map, robot type catalog, health and communication status."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from ..access import access_protection_enabled
from ..simulation.models import ROBOT_TYPE_SPECS
from ..simulation.warehouse import KIND_LABELS
from .deps import get_service

router = APIRouter(prefix="/api", tags=["warehouse"])


@router.get("/health")
async def health(service=Depends(get_service)):
    return {
        "status": "ok",
        "name": "Intelligent Multi-Robot Fleet Management Platform",
        "sim_time": round(service.engine.sim_time, 2) if service.engine else 0.0,
        "session_id": service.session_id,
        "paused": service.paused,
        "speed": service.speed,
        "robots": len(service.engine.robots) if service.engine else 0,
        "access_protected": access_protection_enabled(),
    }


@router.get("/warehouse")
async def get_warehouse(service=Depends(get_service)):
    payload = service.map_for_preview()
    payload["kind_labels"] = KIND_LABELS
    return payload


@router.get("/robot-types")
async def get_robot_types():
    return [
        {
            "id": type_id,
            "name": spec["name"],
            "capabilities": spec["capabilities"],
            "default_speed": spec["speed"],
            "battery_per_cell": spec["battery_per_cell"],
            "battery_per_second": spec["battery_per_second"],
            "color": spec["color"],
            "description": spec["description"],
        }
        for type_id, spec in ROBOT_TYPE_SPECS.items()
    ]


@router.get("/system/communication")
async def communication_status(service=Depends(get_service)):
    return {
        "rest": {"active": True, "base_path": "/api"},
        "websocket": {
            "path": "/ws",
            **service.ws.status(),
            "state_interval_ms": 80,
        },
        "mqtt": service.mqtt.status(),
    }

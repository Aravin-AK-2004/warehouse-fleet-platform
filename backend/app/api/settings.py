"""Simulation settings endpoints."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from ..schemas import SettingsUpdate
from .deps import get_service

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("")
async def get_settings(service=Depends(get_service)):
    return {"settings": service.settings.to_dict(), "speed": service.speed}


@router.put("")
async def update_settings(payload: SettingsUpdate, service=Depends(get_service)):
    updates = {k: v for k, v in payload.model_dump().items() if v is not None}
    try:
        settings = await service.update_settings(updates)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    return {"settings": settings, "speed": service.speed}

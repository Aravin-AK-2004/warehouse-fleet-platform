"""Simulation control, logs, sessions, obstacles and route planning endpoints."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import models as m
from ..schemas import ObstacleRequest, ResetRequest, RoutePreviewRequest, SpeedRequest
from .deps import get_service

router = APIRouter(prefix="/api", tags=["simulation"])


# ------------------------------------------------------------------ state/control
@router.get("/simulation/state")
async def simulation_state(service=Depends(get_service)):
    return service.state_payload()


@router.post("/simulation/start")
async def start_simulation(service=Depends(get_service)):
    return await service.start()


@router.post("/simulation/pause")
async def pause_simulation(service=Depends(get_service)):
    return await service.pause()


@router.post("/simulation/resume")
async def resume_simulation(service=Depends(get_service)):
    return await service.resume()


@router.post("/simulation/reset")
async def reset_simulation(payload: ResetRequest | None = None, service=Depends(get_service)):
    seed = payload.seed if payload is not None else None
    return await service.reset_action(seed=seed)


@router.post("/simulation/speed")
async def set_simulation_speed(payload: SpeedRequest, service=Depends(get_service)):
    return await service.set_speed(payload.speed)


# ------------------------------------------------------------------ obstacles
@router.post("/simulation/obstacles")
async def add_obstacle(payload: ObstacleRequest, service=Depends(get_service)):
    try:
        await service.add_obstacle(payload.x, payload.y)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return {"ok": True, "message": f"Obstacle placed at ({payload.x}, {payload.y})"}


@router.delete("/simulation/obstacles/{x}/{y}")
async def remove_obstacle(x: int, y: int, service=Depends(get_service)):
    try:
        await service.remove_obstacle(x, y)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"No dynamic obstacle at ({x}, {y})")
    return {"ok": True, "message": f"Obstacle removed at ({x}, {y})"}


# ------------------------------------------------------------------ logs / events / sessions
@router.get("/simulation/logs")
async def simulation_logs(
    limit: int = Query(default=120, ge=1, le=1000),
    category: Optional[str] = Query(default=None),
    level: Optional[str] = Query(default=None),
    robot_id: Optional[str] = Query(default=None),
    task_id: Optional[str] = Query(default=None),
    service=Depends(get_service),
):
    with service.Session() as s:
        q = s.query(m.ActivityLog)
        if category:
            q = q.filter(m.ActivityLog.category == category)
        if level:
            q = q.filter(m.ActivityLog.level == level)
        if robot_id:
            q = q.filter(m.ActivityLog.robot_id == robot_id)
        if task_id:
            q = q.filter(m.ActivityLog.task_id == task_id)
        rows = q.order_by(m.ActivityLog.id.desc()).limit(limit).all()
    return {
        "logs": [
            {
                "id": r.id,
                "sim_time": r.sim_time,
                "category": r.category,
                "level": r.level,
                "robot_id": r.robot_id,
                "task_id": r.task_id,
                "message": r.message,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ],
        "live_events": service.recent_events(50),
    }


@router.get("/simulation/sessions")
async def simulation_sessions(limit: int = Query(default=20, ge=1, le=200), service=Depends(get_service)):
    with service.Session() as s:
        rows = (
            s.query(m.SimulationSession)
            .order_by(m.SimulationSession.id.desc())
            .limit(limit)
            .all()
        )
    return [
        {
            "id": r.id,
            "seed": r.seed,
            "status": r.status,
            "speed": r.speed,
            "started_at": r.started_at.isoformat() if r.started_at else None,
            "ended_at": r.ended_at.isoformat() if r.ended_at else None,
            "sim_time": r.sim_time,
            "tasks_completed": r.tasks_completed,
            "tasks_failed": r.tasks_failed,
            "reassignments": r.reassignments,
            "collisions_avoided": r.collisions_avoided,
            "current": r.id == service.session_id,
        }
        for r in rows
    ]


# ------------------------------------------------------------------ routes
@router.get("/routes")
async def planned_routes(service=Depends(get_service)):
    return service.engine.route_overview()


@router.post("/routes/preview")
async def preview_route(payload: RoutePreviewRequest, service=Depends(get_service)):
    try:
        return service.route_preview(
            payload.start, payload.goal, payload.blocked, payload.ignore_dynamic_obstacles
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

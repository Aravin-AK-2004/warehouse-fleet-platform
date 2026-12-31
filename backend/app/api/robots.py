"""Robot fleet endpoints."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import models as m
from ..schemas import CommFailureRequest, RobotCreate
from .deps import get_service

router = APIRouter(prefix="/api/robots", tags=["robots"])


@router.get("")
async def list_robots(service=Depends(get_service)):
    return [r.to_dict() for r in sorted(service.engine.robots.values(), key=lambda r: r.id)]


@router.post("", status_code=201)
async def add_robot(payload: RobotCreate, service=Depends(get_service)):
    robot = await service.add_robot(
        payload.type,
        name=payload.name,
        robot_id=payload.robot_id,
        x=payload.x,
        y=payload.y,
        battery=payload.battery,
    )
    return robot


@router.get("/{robot_id}")
async def get_robot(robot_id: str, service=Depends(get_service)):
    robot = service.engine.robots.get(robot_id)
    if robot is None:
        raise HTTPException(status_code=404, detail=f"Robot {robot_id} not found")
    return robot.to_dict()


@router.delete("/{robot_id}")
async def remove_robot(robot_id: str, service=Depends(get_service)):
    if robot_id not in service.engine.robots:
        raise HTTPException(status_code=404, detail=f"Robot {robot_id} not found")
    await service.remove_robot(robot_id)
    return {"ok": True, "message": f"Robot {robot_id} removed"}


@router.post("/{robot_id}/failure")
async def trigger_failure(robot_id: str, service=Depends(get_service)):
    if robot_id not in service.engine.robots:
        raise HTTPException(status_code=404, detail=f"Robot {robot_id} not found")
    await service.trigger_failure(robot_id)
    return {"ok": True, "message": f"Failure triggered for {robot_id}"}


@router.post("/{robot_id}/comm-failure")
async def trigger_comm_failure(robot_id: str, payload: CommFailureRequest | None = None, service=Depends(get_service)):
    if robot_id not in service.engine.robots:
        raise HTTPException(status_code=404, detail=f"Robot {robot_id} not found")
    duration = payload.duration if payload is not None else 15.0
    await service.trigger_comm_failure(robot_id, duration=duration)
    return {"ok": True, "message": f"Communication failure triggered for {robot_id}"}


@router.post("/{robot_id}/recover")
async def recover_robot(robot_id: str, service=Depends(get_service)):
    if robot_id not in service.engine.robots:
        raise HTTPException(status_code=404, detail=f"Robot {robot_id} not found")
    await service.recover_robot(robot_id)
    return {"ok": True, "message": f"Robot {robot_id} recovered"}


@router.get("/{robot_id}/history")
async def robot_history(robot_id: str, limit: int = Query(default=120, ge=1, le=1000), service=Depends(get_service)):
    if robot_id not in service.engine.robots:
        raise HTTPException(status_code=404, detail=f"Robot {robot_id} not found")
    with service.Session() as s:
        battery_rows = (
            s.query(m.BatteryHistory)
            .filter(m.BatteryHistory.robot_id == robot_id)
            .order_by(m.BatteryHistory.id.desc())
            .limit(limit)
            .all()
        )
        battery_rows.reverse()
        pos_rows = (
            s.query(m.RobotPosition)
            .filter(m.RobotPosition.robot_id == robot_id)
            .order_by(m.RobotPosition.id.desc())
            .limit(limit)
            .all()
        )
        pos_rows.reverse()
        assignment_rows = (
            s.query(m.TaskAssignment)
            .filter(m.TaskAssignment.robot_id == robot_id)
            .order_by(m.TaskAssignment.id.desc())
            .limit(50)
            .all()
        )
        activity_rows = (
            s.query(m.ActivityLog)
            .filter(m.ActivityLog.robot_id == robot_id)
            .order_by(m.ActivityLog.id.desc())
            .limit(50)
            .all()
        )
    return {
        "robot_id": robot_id,
        "battery": [
            {"sim_time": r.sim_time, "battery": r.battery, "event": r.event} for r in battery_rows
        ],
        "positions": [
            {"sim_time": r.sim_time, "x": r.x, "y": r.y, "status": r.status} for r in pos_rows
        ],
        "assignments": [
            {
                "id": r.id,
                "task_id": r.task_id,
                "robot_id": r.robot_id,
                "outcome": r.outcome,
                "reason": r.reason,
                "sim_time": r.sim_time,
                "assigned_at": r.assigned_at.isoformat() if r.assigned_at else None,
                "ended_at": r.ended_at.isoformat() if r.ended_at else None,
            }
            for r in assignment_rows
        ],
        "activity": [
            {
                "id": r.id,
                "sim_time": r.sim_time,
                "category": r.category,
                "level": r.level,
                "message": r.message,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in activity_rows
        ],
    }

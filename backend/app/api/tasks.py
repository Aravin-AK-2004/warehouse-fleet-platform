"""Task management endpoints."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import ValidationError

from .. import models as m
from ..schemas import GenerateTasksRequest, TaskAssignRequest, TaskCreate
from .deps import get_service

router = APIRouter(prefix="/api/tasks", tags=["tasks"])


@router.get("")
async def list_tasks(
    status: Optional[str] = Query(default=None),
    type: Optional[str] = Query(default=None),
    service=Depends(get_service),
):
    tasks = [t.to_dict() for t in sorted(service.engine.tasks.values(), key=lambda t: t.id)]
    if status:
        wanted = {s.strip().upper() for s in status.split(",")}
        tasks = [t for t in tasks if t["status"] in wanted]
    if type:
        wanted_types = {s.strip().upper() for s in type.split(",")}
        tasks = [t for t in tasks if t["type"] in wanted_types]
    return tasks


@router.post("", status_code=201)
async def create_task(payload: TaskCreate, service=Depends(get_service)):
    try:
        task = await service.create_task(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return task


@router.post("/generate")
async def generate_tasks(payload: GenerateTasksRequest, service=Depends(get_service)):
    tasks = await service.generate_tasks(count=payload.count, auto_assign=payload.auto_assign)
    return {"ok": True, "message": f"{len(tasks)} sample task(s) generated", "tasks": tasks}


@router.get("/{task_id}")
async def get_task(task_id: str, service=Depends(get_service)):
    task = service.engine.tasks.get(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    return task.to_dict()


@router.get("/{task_id}/allocation")
async def task_allocation_preview(task_id: str, service=Depends(get_service)):
    try:
        return service.engine.allocation_preview(task_id)
    except KeyError:
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")


@router.post("/{task_id}/assign")
async def assign_task(task_id: str, payload: TaskAssignRequest | None = None, service=Depends(get_service)):
    if task_id not in service.engine.tasks:
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    robot_id = payload.robot_id if payload is not None else None
    ok, message = await service.assign_task(task_id, robot_id)
    if not ok:
        raise HTTPException(status_code=409, detail=message)
    return {"ok": True, "message": message}


@router.post("/{task_id}/cancel")
async def cancel_task(task_id: str, service=Depends(get_service)):
    if task_id not in service.engine.tasks:
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    ok, message = await service.cancel_task(task_id)
    if not ok:
        raise HTTPException(status_code=409, detail=message)
    return {"ok": True, "message": message}


@router.get("/{task_id}/assignments")
async def task_assignments(task_id: str, service=Depends(get_service)):
    if task_id not in service.engine.tasks:
        raise HTTPException(status_code=404, detail=f"Task {task_id} not found")
    with service.Session() as s:
        rows = (
            s.query(m.TaskAssignment)
            .filter(m.TaskAssignment.task_id == task_id)
            .order_by(m.TaskAssignment.id.asc())
            .all()
        )
    return [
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
        for r in rows
    ]

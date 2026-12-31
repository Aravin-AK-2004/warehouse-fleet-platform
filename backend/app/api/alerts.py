"""Alert center endpoints."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from .. import models as m
from .deps import get_service

router = APIRouter(prefix="/api/alerts", tags=["alerts"])


def _serialize(r: m.Alert) -> dict:
    return {
        "id": r.id,
        "category": r.category,
        "severity": r.severity,
        "title": r.title,
        "message": r.message,
        "robot_id": r.robot_id,
        "task_id": r.task_id,
        "sim_time": r.sim_time,
        "created_at": r.created_at.isoformat() if r.created_at else None,
        "acknowledged": r.acknowledged,
        "acknowledged_at": r.acknowledged_at.isoformat() if r.acknowledged_at else None,
    }


@router.get("")
async def list_alerts(
    acknowledged: Optional[bool] = Query(default=None),
    severity: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    limit: int = Query(default=200, ge=1, le=1000),
    service=Depends(get_service),
):
    with service.Session() as s:
        q = s.query(m.Alert)
        if acknowledged is not None:
            q = q.filter(m.Alert.acknowledged.is_(acknowledged))
        if severity:
            q = q.filter(m.Alert.severity == severity.upper())
        if category:
            q = q.filter(m.Alert.category == category.upper())
        rows = q.order_by(m.Alert.id.desc()).limit(limit).all()
        unack = s.query(m.Alert).filter(m.Alert.acknowledged.is_(False)).count()
        by_severity: dict[str, int] = {}
        for (sev,) in s.query(m.Alert.severity).filter(m.Alert.acknowledged.is_(False)).all():
            by_severity[sev] = by_severity.get(sev, 0) + 1
    return {
        "alerts": [_serialize(r) for r in rows],
        "unacknowledged": unack,
        "unacknowledged_by_severity": by_severity,
    }


@router.post("/acknowledge-all")
async def acknowledge_all(service=Depends(get_service)):
    count = await service.acknowledge_all_alerts()
    return {"ok": True, "acknowledged": count, "message": f"{count} alert(s) acknowledged"}


@router.post("/{alert_id}/acknowledge")
async def acknowledge_alert(alert_id: int, service=Depends(get_service)):
    result = await service.acknowledge_alert(alert_id)
    if result is None:
        raise HTTPException(status_code=404, detail=f"Alert {alert_id} not found")
    return {"ok": True, "alert": result}

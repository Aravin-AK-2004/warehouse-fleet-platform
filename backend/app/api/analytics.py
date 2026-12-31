"""Analytics and downloadable CSV reports computed from real simulation data."""
from __future__ import annotations

import csv
import io
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Response

from .. import models as m
from .deps import get_service

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


def _robot_performance(engine) -> list[dict]:
    rows = []
    for r in sorted(engine.robots.values(), key=lambda x: x.id):
        accounted = r.busy_time + r.idle_time + r.charging_time
        utilization = (r.busy_time / accounted * 100.0) if accounted > 0 else 0.0
        rows.append(
            {
                "id": r.id,
                "name": r.name,
                "type": r.type,
                "status": r.status,
                "battery": round(r.battery, 1),
                "tasks_completed": r.tasks_completed,
                "tasks_failed": r.tasks_failed,
                "tasks_assigned_total": r.tasks_assigned_total,
                "distance_travelled": round(r.distance_travelled, 2),
                "busy_time": round(r.busy_time, 2),
                "idle_time": round(r.idle_time, 2),
                "charging_time": round(r.charging_time, 2),
                "utilization": round(utilization, 1),
                "battery_consumed": round(r.battery_consumed, 2),
                "collisions_avoided": r.collisions_avoided,
            }
        )
    return rows


def _task_breakdown(engine) -> dict:
    breakdown: dict[str, dict] = {}
    for task in engine.tasks.values():
        entry = breakdown.setdefault(
            task.type,
            {"type": task.type, "total": 0, "completed": 0, "failed": 0, "pending": 0, "in_progress": 0, "completion_times": []},
        )
        entry["total"] += 1
        if task.status == "COMPLETED":
            entry["completed"] += 1
            if task.completed_sim_time is not None:
                entry["completion_times"].append(task.completed_sim_time - task.created_sim_time)
        elif task.status == "FAILED":
            entry["failed"] += 1
        elif task.status == "PENDING":
            entry["pending"] += 1
        elif task.status in ("ASSIGNED", "IN_PROGRESS"):
            entry["in_progress"] += 1
    out = {}
    for key, entry in breakdown.items():
        times = entry.pop("completion_times")
        entry["avg_completion_time"] = round(sum(times) / len(times), 2) if times else 0.0
        out[key] = entry
    return out


@router.get("/summary")
async def analytics_summary(service=Depends(get_service)):
    engine = service.engine
    stats = engine.build_stats()
    with service.Session() as s:
        alerts_total = s.query(m.Alert).count()
        alerts_unack = s.query(m.Alert).filter(m.Alert.acknowledged.is_(False)).count()
        assignments_total = s.query(m.TaskAssignment).count()
        reassignments_db = s.query(m.TaskAssignment).filter(m.TaskAssignment.outcome == "REASSIGNED").count()
        sessions_total = s.query(m.SimulationSession).count()
        completed_db = s.query(m.TaskAssignment).filter(m.TaskAssignment.outcome == "COMPLETED").count()
    return {
        "stats": stats,
        "robots": _robot_performance(engine),
        "task_breakdown": _task_breakdown(engine),
        "history": engine.history[-300:],
        "database": {
            "alerts_total": alerts_total,
            "alerts_unacknowledged": alerts_unack,
            "assignments_total": assignments_total,
            "reassignments": reassignments_db,
            "completed_assignments": completed_db,
            "sessions_total": sessions_total,
        },
        "session": {"id": service.session_id, "seed": engine.seed, "speed": service.speed, "paused": service.paused},
    }


@router.get("/robots")
async def analytics_robots(service=Depends(get_service)):
    return _robot_performance(service.engine)


@router.get("/timeseries")
async def analytics_timeseries(service=Depends(get_service)):
    return {"samples": service.engine.history, "interval_seconds": service.engine.settings.sample_interval}


@router.get("/tasks")
async def analytics_tasks(service=Depends(get_service)):
    engine = service.engine
    completed = [
        t.to_dict() for t in engine.tasks.values() if t.status == "COMPLETED"
    ]
    completed.sort(key=lambda t: t.get("completed_sim_time") or 0)
    return {"breakdown": _task_breakdown(engine), "completed": completed[-100:]}


@router.get("/export.csv")
async def export_csv(service=Depends(get_service)):
    engine = service.engine
    stats = engine.build_stats()
    buf = io.StringIO()
    writer = csv.writer(buf)

    def row(values) -> None:
        """Neutralise spreadsheet formula injection (=, +, -, @, tab, CR) in text cells."""
        safe = []
        for value in values:
            if isinstance(value, str) and value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
                safe.append("'" + value)
            else:
                safe.append(value)
        writer.writerow(safe)

    row(["# Intelligent Multi-Robot Fleet Management Platform — Fleet Report"])
    row(["# Generated at (UTC)", datetime.now(timezone.utc).isoformat(timespec="seconds")])
    row(["# Session", service.session_id, "Seed", engine.seed, "Sim time (s)", round(engine.sim_time, 2)])
    row([])
    row(["SUMMARY"])
    row(["metric", "value"])
    for key in (
        "total_robots", "active_robots", "idle_robots", "charging_robots", "failed_robots", "offline_robots",
        "tasks_total", "completed_tasks", "failed_tasks", "cancelled_tasks", "pending_tasks", "active_tasks",
        "avg_battery", "fleet_utilization", "task_completion_rate", "avg_completion_time", "avg_service_time",
        "reassignments", "collisions_avoided", "routes_recalculated", "charging_sessions", "total_distance",
        "battery_consumed",
    ):
        row([key, stats.get(key)])
    row([])
    row(["ROBOT PERFORMANCE"])
    robot_rows = _robot_performance(engine)
    if robot_rows:
        row(list(robot_rows[0].keys()))
        for robot_row in robot_rows:
            row(list(robot_row.values()))
    else:
        row(["no robots"])
    row([])
    row(["TASKS"])
    row([
        "task_id", "type", "status", "priority", "pickup", "destination", "assigned_robot",
        "progress", "reassign_count", "estimated_duration", "created_sim", "completed_sim", "completion_time", "failure_reason",
    ])
    for task in sorted(engine.tasks.values(), key=lambda t: t.id):
        row([
            task.id, task.type, task.status, task.priority, task.pickup_id, task.destination_id,
            task.assigned_robot_id or "", round(task.progress, 3), task.reassign_count, task.estimated_duration,
            round(task.created_sim_time, 2), task.completed_sim_time if task.completed_sim_time is not None else "",
            task.completion_time if task.completion_time is not None else "", task.failure_reason or "",
        ])
    filename = f"fleet-report-session-{service.session_id}.csv"
    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )

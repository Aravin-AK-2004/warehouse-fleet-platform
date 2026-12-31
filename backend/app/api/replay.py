"""Session replay API: reconstructs historical state frames from persisted samples.

Frames are built from `robot_positions` (sampled every 2 simulated seconds),
`battery_history` samples and obstacle add/remove events recorded in `activity_logs`.
Everything is scoped to a single simulation session via `session_id`.
"""
from __future__ import annotations

import bisect
import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func

from .. import models as m
from ..simulation.models import ROBOT_TYPE_SPECS
from .deps import get_service

router = APIRouter(prefix="/api/replay", tags=["replay"])

_COORD_RE = re.compile(r"\((\d+),\s*(\d+)\)")
MAX_REPLAY_FRAMES = 900


def _coord_from_message(message: str) -> Optional[list[int]]:
    match = _COORD_RE.search(message or "")
    if not match:
        return None
    return [int(match.group(1)), int(match.group(2))]


def _session_summary(s, sess: m.SimulationSession, current_id: Optional[int]) -> dict:
    frames = (
        s.query(func.count(func.distinct(m.RobotPosition.sim_time)))
        .filter(m.RobotPosition.session_id == sess.id)
        .scalar()
        or 0
    )
    robots = (
        s.query(func.count(func.distinct(m.RobotPosition.robot_id)))
        .filter(m.RobotPosition.session_id == sess.id)
        .scalar()
        or 0
    )
    events = s.query(func.count(m.ActivityLog.id)).filter(m.ActivityLog.session_id == sess.id).scalar() or 0
    return {
        "id": sess.id,
        "seed": sess.seed,
        "status": sess.status,
        "speed": sess.speed,
        "started_at": sess.started_at.isoformat() if sess.started_at else None,
        "ended_at": sess.ended_at.isoformat() if sess.ended_at else None,
        "sim_time": sess.sim_time,
        "tasks_completed": sess.tasks_completed,
        "tasks_failed": sess.tasks_failed,
        "reassignments": sess.reassignments,
        "collisions_avoided": sess.collisions_avoided,
        "frames_count": frames,
        "robots_count": robots,
        "events_count": events,
        "replayable": frames > 0,
        "current": sess.id == current_id,
    }


@router.get("/sessions")
async def list_replay_sessions(service=Depends(get_service)):
    with service.Session() as s:
        sessions = (
            s.query(m.SimulationSession)
            .order_by(m.SimulationSession.id.desc())
            .limit(50)
            .all()
        )
        return [_session_summary(s, sess, service.session_id) for sess in sessions]


@router.get("/sessions/{session_id}")
async def get_replay_session(
    session_id: int,
    max_frames: int = Query(default=MAX_REPLAY_FRAMES, ge=1, le=MAX_REPLAY_FRAMES),
    service=Depends(get_service),
):
    with service.Session() as s:
        sess = s.get(m.SimulationSession, session_id)
        if sess is None:
            raise HTTPException(status_code=404, detail=f"Session {session_id} not found")
        summary = _session_summary(s, sess, service.session_id)

        pos_rows = (
            s.query(m.RobotPosition)
            .filter(m.RobotPosition.session_id == session_id)
            .order_by(m.RobotPosition.sim_time.asc(), m.RobotPosition.id.asc())
            .all()
        )
        batt_rows = (
            s.query(m.BatteryHistory)
            .filter(m.BatteryHistory.session_id == session_id)
            .order_by(m.BatteryHistory.sim_time.asc(), m.BatteryHistory.id.asc())
            .all()
        )
        log_rows = (
            s.query(m.ActivityLog)
            .filter(m.ActivityLog.session_id == session_id)
            .order_by(m.ActivityLog.sim_time.asc(), m.ActivityLog.id.asc())
            .limit(5000)
            .all()
        )
        robot_names = {r.id: r.name for r in s.query(m.Robot).all()}

    # ---- per-robot battery lookup
    battery_times: dict[str, list[float]] = {}
    battery_values: dict[str, list[float]] = {}
    for row in batt_rows:
        battery_times.setdefault(row.robot_id, []).append(row.sim_time)
        battery_values.setdefault(row.robot_id, []).append(row.battery)

    def battery_at(robot_id: str, t: float) -> Optional[float]:
        times = battery_times.get(robot_id)
        if not times:
            return None
        idx = bisect.bisect_right(times, t + 1e-6) - 1
        if idx < 0:
            return battery_values[robot_id][0]
        return battery_values[robot_id][idx]

    # ---- group position samples into frames
    frame_rows: dict[float, list[m.RobotPosition]] = {}
    robot_types: dict[str, str] = {}
    for row in pos_rows:
        frame_rows.setdefault(round(float(row.sim_time), 2), []).append(row)
        if row.robot_type:
            robot_types[row.robot_id] = row.robot_type
        elif row.robot_id not in robot_types:
            robot_types[row.robot_id] = "picking"

    frame_times = sorted(frame_rows.keys())
    truncated = False
    if len(frame_times) > max_frames:
        frame_times = frame_times[-max_frames:]
        truncated = True

    # ---- obstacle events for reconstruction
    obstacle_events: list[tuple[float, str, list[int]]] = []
    events_payload: list[dict] = []
    for row in log_rows:
        events_payload.append(
            {
                "id": row.id,
                "sim_time": round(float(row.sim_time), 2),
                "category": row.category,
                "level": row.level,
                "robot_id": row.robot_id,
                "task_id": row.task_id,
                "message": row.message,
            }
        )
        if row.category in ("OBSTACLE_ADDED", "OBSTACLE_REMOVED"):
            coord = _coord_from_message(row.message)
            if coord is not None:
                obstacle_events.append((float(row.sim_time), row.category, coord))

    obstacles: set[tuple[int, int]] = set()
    obstacle_cursor = 0
    obstacle_events.sort(key=lambda e: e[0])

    frames: list[dict] = []
    for t in frame_times:
        while obstacle_cursor < len(obstacle_events) and obstacle_events[obstacle_cursor][0] <= t + 1e-6:
            _, kind, coord = obstacle_events[obstacle_cursor]
            if kind == "OBSTACLE_ADDED":
                obstacles.add((coord[0], coord[1]))
            else:
                obstacles.discard((coord[0], coord[1]))
            obstacle_cursor += 1
        robots_payload = []
        for row in frame_rows[t]:
            robots_payload.append(
                {
                    "id": row.robot_id,
                    "x": round(float(row.x), 3),
                    "y": round(float(row.y), 3),
                    "status": row.status,
                    "battery": battery_at(row.robot_id, t),
                }
            )
        frames.append(
            {
                "t": round(float(t), 2),
                "robots": robots_payload,
                "obstacles": [list(c) for c in sorted(obstacles)],
            }
        )

    robots_meta = []
    for rid in sorted(robot_types):
        rtype = robot_types[rid]
        spec = ROBOT_TYPE_SPECS.get(rtype, {})
        robots_meta.append(
            {
                "id": rid,
                "name": robot_names.get(rid, rid),
                "type": rtype,
                "type_name": spec.get("name", rtype.title()),
                "color": spec.get("color", "#94a3b8"),
                "speed": float(spec.get("speed", 1.3)),
            }
        )

    return {
        "session": summary,
        "robots": robots_meta,
        "frames": frames,
        "events": events_payload,
        "truncated": truncated,
        "frame_count": len(frames),
        "sampling_hint": "Positions are sampled every ~2 simulated seconds",
    }

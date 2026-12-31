"""Engine event catalogue: human-readable activity messages and alert mapping."""
from __future__ import annotations

from typing import Optional

# event type -> (alert category, severity, title)
ALERT_RULES: dict[str, tuple[str, str, str]] = {
    "ROBOT_LOW_BATTERY": ("LOW_BATTERY", "WARNING", "Low battery"),
    "ROBOT_CRITICAL_BATTERY": ("CRITICAL_BATTERY", "CRITICAL", "Critical battery"),
    "ROBOT_FAILED": ("ROBOT_FAILURE", "CRITICAL", "Robot failure"),
    "ROBOT_COMM_FAILURE": ("COMMUNICATION_FAILURE", "WARNING", "Communication interruption"),
    "PATH_BLOCKED": ("PATH_BLOCKED", "WARNING", "Path blocked"),
    "DEADLOCK_DETECTED": ("ROBOT_UNAVAILABLE", "WARNING", "Traffic deadlock detected"),
    "COLLISION_CONFLICT": ("COLLISION_CONFLICT", "WARNING", "Collision conflict avoided"),
    "TASK_REASSIGNED": ("TASK_REASSIGNMENT", "WARNING", "Task reassignment"),
    "TASK_COMPLETED": ("TASK_COMPLETION", "INFO", "Task completed"),
    "TASK_FAILED": ("TASK_FAILURE", "ERROR", "Task failed"),
}

ALERT_CATEGORIES = [
    "LOW_BATTERY",
    "CRITICAL_BATTERY",
    "ROBOT_FAILURE",
    "ROBOT_UNAVAILABLE",
    "PATH_BLOCKED",
    "COLLISION_CONFLICT",
    "TASK_REASSIGNMENT",
    "TASK_COMPLETION",
    "TASK_FAILURE",
    "COMMUNICATION_FAILURE",
]

SEVERITIES = ["INFO", "WARNING", "ERROR", "CRITICAL"]

# category -> default severity for activity log rows
_EVENT_LEVEL = {
    "ROBOT_FAILED": "error",
    "ROBOT_COMM_FAILURE": "warning",
    "ROBOT_CRITICAL_BATTERY": "error",
    "ROBOT_LOW_BATTERY": "warning",
    "TASK_FAILED": "error",
    "PATH_BLOCKED": "warning",
    "COLLISION_CONFLICT": "warning",
    "TASK_REASSIGNED": "warning",
    "TASK_CANCELLED": "warning",
    "ROBOT_CHARGING_STARTED": "info",
}


def event_level(event_type: str) -> str:
    return _EVENT_LEVEL.get(event_type, "info")


def format_event(event_type: str, p: dict) -> str:
    """Turn an engine event payload into a concise human message."""
    e = event_type
    rn = p.get("robot_name") or p.get("robot_id") or "Robot"
    tid = p.get("task_id") or "task"
    if e == "ROBOT_ADDED":
        return f"{rn} ({p.get('robot_type', 'robot')}) joined the fleet"
    if e == "ROBOT_REMOVED":
        return f"{rn} was removed from the fleet"
    if e == "ROBOT_FAILED":
        return f"{rn} failed: {p.get('reason', 'unknown reason')}"
    if e == "ROBOT_RECOVERED":
        return f"{rn} recovered and is available again"
    if e == "ROBOT_COMM_FAILURE":
        dur = p.get("duration")
        suffix = f" (auto-recover in {dur:.0f}s)" if dur else " (manual recovery required)"
        return f"Communication lost with {rn}{suffix}"
    if e == "ROBOT_COMM_RESTORED":
        return f"Communication restored with {rn}"
    if e == "ROBOT_LOW_BATTERY":
        return f"{rn} battery low at {p.get('battery', 0):.1f}%"
    if e == "ROBOT_CRITICAL_BATTERY":
        return f"{rn} battery CRITICAL at {p.get('battery', 0):.1f}%"
    if e == "ROBOT_CHARGING_DISPATCHED":
        return f"{rn} routed to charging station {p.get('station_id', '')}"
    if e == "ROBOT_CHARGING_STARTED":
        return f"{rn} charging at {p.get('station_id', 'station')} ({p.get('battery', 0):.0f}%)"
    if e == "ROBOT_CHARGING_COMPLETED":
        return f"{rn} finished charging ({p.get('battery', 0):.0f}%)"
    if e == "ROBOT_IDLE":
        return f"{rn} is idle"
    if e == "ROBOT_MAKING_WAY":
        return f"{rn} moved aside to clear the way at {tuple(p.get('cell', []))}"
    if e == "ROBOT_PULLED_OVER":
        return f"{rn} pulled over at {tuple(p.get('cell', []))} → {tuple(p.get('to', []))} to break a traffic deadlock"
    if e == "DEADLOCK_DETECTED":
        return (
            f"{rn} is deadlocked at {tuple(p.get('cell', []))} with {p.get('other_robot_id')} "
            "and no free cell is reachable to pull over"
        )
    if e == "TASK_CREATED":
        return f"Task {tid} ({p.get('task_type', '')}) created · priority {p.get('priority')}"
    if e == "TASK_GENERATED":
        return f"{p.get('count', 0)} sample task(s) generated"
    if e == "TASK_ASSIGNED":
        who = f"{rn}"
        reason = p.get("reason")
        extra = " (manual)" if reason == "MANUAL" else ""
        return f"Task {tid} assigned to {who}{extra}"
    if e == "TASK_STARTED":
        return f"{rn} started working on task {tid}"
    if e == "TASK_COMPLETED":
        ct = p.get("completion_time")
        suffix = f" in {ct:.1f}s" if isinstance(ct, (int, float)) else ""
        return f"Task {tid} completed by {rn}{suffix}"
    if e == "TASK_REASSIGNED":
        reason = p.get("reason", "reassignment").replace("_", " ").lower()
        to_robot = p.get("to_robot_id")
        target = f"to {to_robot}" if to_robot else "back to pending queue"
        return f"Task {tid} released by {rn} ({reason}) → {target}"
    if e == "TASK_FAILED":
        return f"Task {tid} failed: {p.get('reason', 'unknown').replace('_', ' ').lower()}"
    if e == "TASK_CANCELLED":
        return f"Task {tid} cancelled"
    if e == "COLLISION_CONFLICT":
        return (
            f"{rn} yielding at cell {p.get('cell')} — conflict with {p.get('other_robot_id')} avoided"
        )
    if e == "ROUTE_RECALCULATED":
        reason = p.get("reason", "REPLAN").replace("_", " ").lower()
        return f"{rn} route recalculated ({reason}, {p.get('steps', 0)} steps)"
    if e == "PATH_BLOCKED":
        msg = p.get("message")
        return f"{rn} path blocked" + (f": {msg}" if msg else "")
    if e == "OBSTACLE_ADDED":
        return f"Dynamic obstacle placed at ({p.get('x')}, {p.get('y')})"
    if e == "OBSTACLE_REMOVED":
        return f"Dynamic obstacle removed at ({p.get('x')}, {p.get('y')})"
    return f"{e}: {p}"


def alert_for_event(event_type: str, payload: dict) -> Optional[dict]:
    """Return alert fields if this event should raise an administrator alert."""
    rule = ALERT_RULES.get(event_type)
    if rule is None:
        return None
    category, severity, title = rule
    message = format_event(event_type, payload)
    robot_id = payload.get("robot_id")
    if event_type == "TASK_REASSIGNED":
        reason = str(payload.get("reason", "")).replace("_", " ").lower()
        title = "Task reassigned"
        robot_id = payload.get("from_robot_id")
        message = f"Task {payload.get('task_id')} reassigned from {payload.get('from_robot_id')} ({reason})"
    if event_type == "COLLISION_CONFLICT":
        title = "Collision conflict"
        message = (
            f"{payload.get('robot_name') or payload.get('robot_id')} avoided collision with "
            f"{payload.get('other_robot_id')} at cell {tuple(payload.get('cell', []))}"
        )
    return {
        "category": category,
        "severity": severity,
        "title": title,
        "message": message,
        "robot_id": robot_id,
        "task_id": payload.get("task_id"),
    }

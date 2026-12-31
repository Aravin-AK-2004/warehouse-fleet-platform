"""WebSocket endpoint for real-time state snapshots and event push."""
from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from ..access import (
    WS_AUTH_MESSAGE_TYPE,
    WS_CLOSE_UNAUTHORIZED,
    access_protection_enabled,
    password_matches,
)
from ..config import is_origin_allowed

router = APIRouter(tags=["websocket"])

AUTH_TIMEOUT_SECONDS = 10.0


async def _authenticate_websocket(websocket: WebSocket) -> bool:
    """Wait for the first message to be a valid access-password auth frame.

    The password is sent in the first WebSocket message (never in the URL/query string),
    so it does not appear in proxy access logs. Invalid/missing/timeout -> False.
    """
    try:
        raw = await asyncio.wait_for(websocket.receive_text(), timeout=AUTH_TIMEOUT_SECONDS)
    except Exception:
        return False
    try:
        msg = json.loads(raw)
    except Exception:
        return False
    if not isinstance(msg, dict) or msg.get("type") != WS_AUTH_MESSAGE_TYPE:
        return False
    candidate = msg.get("password")
    if not isinstance(candidate, str):
        return False
    return password_matches(candidate)


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    service = websocket.app.state.service
    manager = service.ws
    # Reject cross-site browser connections (non-browser clients send no Origin and are allowed).
    if not is_origin_allowed(websocket.headers.get("origin"), websocket.headers.get("host")):
        await websocket.close(code=1008)
        return
    if access_protection_enabled():
        # Deployment-only shared-password protection: authenticate before registering the
        # client or sending any simulation state. Read-only APIs stay public.
        await websocket.accept()
        if not await _authenticate_websocket(websocket):
            try:
                await websocket.close(code=WS_CLOSE_UNAUTHORIZED)
            except Exception:
                pass
            return
        await manager.connect(websocket, accept=False)
    else:
        await manager.connect(websocket)
    try:
        await manager.send_personal(websocket, {"type": "state", "data": service.state_payload()})
        if service.demo is not None and service.demo.rt is not None:
            # Synchronise a newly connected client with the active guided demonstration.
            await manager.send_personal(websocket, {"type": "demo", "data": service.demo.state()})
        while True:
            raw = await websocket.receive_text()
            if not raw:
                continue
            try:
                msg = json.loads(raw)
            except Exception:
                msg = {"type": raw}
            if msg.get("type") == "ping":
                await manager.send_personal(websocket, {"type": "pong", "data": {"sim_time": round(service.engine.sim_time, 2)}})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        manager.disconnect(websocket)

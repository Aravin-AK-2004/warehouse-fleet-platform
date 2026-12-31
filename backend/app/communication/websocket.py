"""In-process WebSocket connection manager (fan-out broker for live updates)."""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from fastapi import WebSocket

from .base import TOPIC_STATE, MessageBus

logger = logging.getLogger(__name__)


class ConnectionManager(MessageBus):
    def __init__(self, send_timeout: float = 1.0) -> None:
        self._connections: set[WebSocket] = set()
        self._lock = asyncio.Lock()
        self.send_timeout = float(send_timeout)
        self.total_connections = 0
        self.dropped_connections = 0
        self.timeouts = 0

    @property
    def active_connections(self) -> int:
        return len(self._connections)

    async def start(self) -> None:  # nothing to start for in-process broker
        return None

    async def stop(self) -> None:
        for ws in list(self._connections):
            try:
                await ws.close()
            except Exception:  # pragma: no cover - best effort close
                pass
        self._connections.clear()

    async def connect(self, websocket: WebSocket, accept: bool = True) -> None:
        if accept:
            await websocket.accept()
        async with self._lock:
            self._connections.add(websocket)
            self.total_connections += 1

    def disconnect(self, websocket: WebSocket) -> None:
        self._connections.discard(websocket)

    async def send_personal(self, websocket: WebSocket, message: dict[str, Any]) -> None:
        await asyncio.wait_for(websocket.send_json(message), timeout=self.send_timeout)

    async def publish(self, topic: str, message: dict) -> None:
        await self.broadcast(message)

    async def broadcast(self, message: dict) -> None:
        if not self._connections:
            return
        dead: list[WebSocket] = []
        for ws in list(self._connections):
            try:
                # A slow or stalled client must never block the simulation loop or other clients.
                await asyncio.wait_for(ws.send_json(message), timeout=self.send_timeout)
            except asyncio.TimeoutError:
                self.timeouts += 1
                dead.append(ws)
            except Exception:
                dead.append(ws)
        for ws in dead:
            if ws in self._connections:
                self._connections.discard(ws)
                self.dropped_connections += 1

    def status(self) -> dict:
        return {
            "active_connections": self.active_connections,
            "total_connections": self.total_connections,
            "dropped_connections": self.dropped_connections,
            "send_timeouts": self.timeouts,
            "send_timeout_seconds": self.send_timeout,
        }


__all__ = ["ConnectionManager", "TOPIC_STATE"]

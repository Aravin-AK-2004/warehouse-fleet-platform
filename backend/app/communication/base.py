"""Communication abstraction: transports publish structured messages to topics."""
from __future__ import annotations

from abc import ABC, abstractmethod

TOPIC_STATE = "state"
TOPIC_EVENT = "event"
TOPIC_ALERT = "alert"

# Wire format for structured robot/sim messages (documented contract):
#   {"type": "state", "data": {...}}   full simulation snapshot (~10 Hz)
#   {"type": "event", "data": {...}}   discrete engine event (with optional alert)
#   {"type": "pong"}
MESSAGE_TYPES = ("state", "event", "alert", "pong", "hello")


class MessageBus(ABC):
    """Transport-agnostic publish interface (WebSocket today, MQTT/other in future)."""

    @abstractmethod
    async def publish(self, topic: str, message: dict) -> None:
        raise NotImplementedError

    @abstractmethod
    async def start(self) -> None:
        raise NotImplementedError

    @abstractmethod
    async def stop(self) -> None:
        raise NotImplementedError

"""Optional MQTT adapter.

The platform works fully without MQTT. If `paho-mqtt` is installed and
`WFP_MQTT_URL` is configured (e.g. `mqtt://localhost:1883`), simulation events are
mirrored to an MQTT broker on `WFP_MQTT_TOPIC/<event-type>`. Otherwise this adapter
is a silent no-op and reports `available = False` on the communication status API.
"""
from __future__ import annotations

import json
import logging
from urllib.parse import urlparse

from .base import TOPIC_EVENT, TOPIC_STATE, MessageBus

logger = logging.getLogger(__name__)


class MqttAdapter(MessageBus):
    def __init__(self, url: str = "", topic_prefix: str = "warehouse/fleet") -> None:
        self.url = url
        self.topic_prefix = topic_prefix
        self._client = None
        self.connected = False
        self.published = 0
        self.last_error: str | None = None
        self.available = False

    async def start(self) -> None:
        if not self.url:
            return
        try:
            import paho.mqtt.client as mqtt  # type: ignore
        except Exception as exc:  # optional dependency
            self.last_error = f"paho-mqtt not installed: {exc}"
            logger.info("MQTT adapter disabled (%s)", self.last_error)
            return
        try:
            parsed = urlparse(self.url)
            client = mqtt.Client()
            client.connect(parsed.hostname or "localhost", parsed.port or 1883, keepalive=30)
            client.loop_start()
            self._client = client
            self.connected = True
            self.available = True
        except Exception as exc:  # connection failure must never crash the app
            self.last_error = str(exc)
            logger.info("MQTT adapter disabled (%s)", self.last_error)

    async def stop(self) -> None:
        if self._client is not None:
            try:
                self._client.loop_stop()
                self._client.disconnect()
            except Exception:  # pragma: no cover
                pass
        self.connected = False
        self._client = None

    async def publish(self, topic: str, message: dict) -> None:
        if not self.available or self._client is None:
            return
        try:
            self._client.publish(
                f"{self.topic_prefix}/{topic}",
                json.dumps(message, default=str),
            )
            self.published += 1
        except Exception as exc:  # pragma: no cover - broker hiccups
            self.last_error = str(exc)
            self.connected = False

    def status(self) -> dict:
        return {
            "configured": bool(self.url),
            "available": self.available,
            "connected": self.connected,
            "topic_prefix": self.topic_prefix,
            "published": self.published,
            "last_error": self.last_error,
            "supported_topics": [TOPIC_STATE, TOPIC_EVENT],
        }

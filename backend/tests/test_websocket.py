"""WebSocket real-time update tests."""
from __future__ import annotations

import asyncio
import time

from conftest import tick_engine


def test_websocket_sends_initial_state_snapshot(client):
    with client.websocket_connect("/ws") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "state"
        data = msg["data"]
        assert len(data["robots"]) == 8
        assert "tasks" in data and "stats" in data and "obstacles" in data
        assert data["paused"] is True and data["speed"] == 1.0
        assert data["stats"]["total_robots"] == 8


def test_websocket_ping_pong(client):
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        ws.send_text("ping")
        for _ in range(10):
            msg = ws.receive_json()
            if msg["type"] == "pong":
                return
        raise AssertionError("no pong received")


def test_websocket_pushes_task_events(client):
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()  # initial state
        r = client.post(
            "/api/tasks",
            json={"type": "INSPECTION", "pickup_location_id": "inspection-1", "priority": 4},
        )
        assert r.status_code == 201
        events = []
        saw_state = False
        for _ in range(30):
            msg = ws.receive_json()
            if msg["type"] == "event":
                events.append(msg["data"])
            elif msg["type"] == "state":
                saw_state = True
            types = [e["type"] for e in events]
            if "TASK_ASSIGNED" in types and saw_state:
                break
        types = [e["type"] for e in events]
        assert "TASK_CREATED" in types
        assert "TASK_ASSIGNED" in types
        created = next(e for e in events if e["type"] == "TASK_CREATED")
        assert created["task_id"] == "T-0001" and created["message"]
        assigned = next(e for e in events if e["type"] == "TASK_ASSIGNED")
        assert assigned["robot_id"] in {"R-07", "R-08"}
        assert assigned["task_id"] == "T-0001" and "assigned" in assigned["message"].lower()


def test_websocket_pushes_alert_with_event(client):
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        assert client.post("/api/robots/R-01/failure").status_code == 200
        alert_event = None
        for _ in range(30):
            msg = ws.receive_json()
            if msg["type"] == "event" and msg["data"]["type"] == "ROBOT_FAILED":
                alert_event = msg["data"]
                break
        assert alert_event is not None
        alert = alert_event["alert"]
        assert alert["category"] == "ROBOT_FAILURE" and alert["severity"] == "CRITICAL"
        assert alert["robot_id"] == "R-01" and alert["id"] > 0


def test_websocket_streams_live_state_and_events_while_running(client):
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        assert client.post("/api/tasks", json={"type": "CLEANING", "pickup_location_id": "cleaning-1", "estimated_duration": 2.0}).status_code == 201
        assert client.post("/api/simulation/resume").status_code == 200
        saw_live_state = False
        saw_running_event = False
        deadline = time.time() + 8
        while time.time() < deadline:
            msg = ws.receive_json()
            if msg["type"] == "state":
                data = msg["data"]
                if data["paused"] is False and data["sim_time"] > 0:
                    saw_live_state = True
                    assert data["robots"][0]["status"] in {
                        "IDLE", "MOVING", "EXECUTING", "CHARGING", "WAITING", "OFFLINE", "FAILED"
                    }
                if saw_live_state and saw_running_event:
                    break
            elif msg["type"] == "event":
                if msg["data"]["type"] in ("SIM_RESUMED", "TASK_STARTED"):
                    saw_running_event = True
            if saw_live_state and saw_running_event:
                break
        assert saw_live_state is True
        assert saw_running_event is True


def test_websocket_connection_count_tracks_clients(client):
    assert client.get("/api/system/communication").json()["websocket"]["active_connections"] == 0
    with client.websocket_connect("/ws") as ws:
        ws.receive_json()
        assert client.get("/api/system/communication").json()["websocket"]["active_connections"] == 1
    # give the server a moment to process the disconnect
    time.sleep(0.05)
    info = client.get("/api/system/communication").json()["websocket"]
    assert info["active_connections"] == 0
    assert info["total_connections"] >= 1


class _FakeSocket:
    def __init__(self, delay: float = 0.0):
        self.delay = delay
        self.messages: list[dict] = []
        self.accepted = False

    async def accept(self):
        self.accepted = True

    async def send_json(self, message: dict):
        if self.delay:
            await asyncio.sleep(self.delay)
        self.messages.append(message)

    async def close(self):
        return None


def test_connection_manager_drops_slow_client_without_stalling_broadcast():
    import asyncio

    from app.communication.websocket import ConnectionManager

    async def scenario():
        mgr = ConnectionManager(send_timeout=0.15)
        fast = _FakeSocket(0.0)
        slow = _FakeSocket(2.0)
        await mgr.connect(fast)
        await mgr.connect(slow)
        assert mgr.active_connections == 2
        t0 = time.perf_counter()
        await asyncio.wait_for(mgr.broadcast({"type": "state", "data": {"n": 1}}), timeout=1.5)
        elapsed = time.perf_counter() - t0
        assert elapsed < 1.0, f"slow client stalled broadcast for {elapsed:.2f}s"
        assert [m["data"]["n"] for m in fast.messages] == [1]
        assert slow.messages == []
        assert mgr.active_connections == 1
        assert mgr.timeouts == 1 and mgr.dropped_connections == 1
        await mgr.broadcast({"type": "state", "data": {"n": 2}})
        assert [m["data"]["n"] for m in fast.messages] == [1, 2]
        status = mgr.status()
        assert status["active_connections"] == 1 and status["send_timeouts"] == 1

    asyncio.run(scenario())


def test_connection_manager_removes_broken_connections():
    import asyncio

    from app.communication.websocket import ConnectionManager

    class Broken(_FakeSocket):
        async def send_json(self, message: dict):
            raise RuntimeError("socket closed")

    async def scenario():
        mgr = ConnectionManager(send_timeout=0.2)
        fast = _FakeSocket(0.0)
        broken = Broken()
        await mgr.connect(fast)
        await mgr.connect(broken)
        await mgr.broadcast({"type": "state", "data": {}})
        assert mgr.active_connections == 1
        assert mgr.dropped_connections == 1
        assert len(fast.messages) == 1

    asyncio.run(scenario())


def test_multiple_websocket_clients_both_receive_events(client):
    with client.websocket_connect("/ws") as ws1, client.websocket_connect("/ws") as ws2:
        assert ws1.receive_json()["type"] == "state"
        assert ws2.receive_json()["type"] == "state"
        assert client.post("/api/tasks", json={"type": "CLEANING", "pickup_location_id": "cleaning-1"}).status_code == 201
        for ws in (ws1, ws2):
            found = False
            for _ in range(25):
                msg = ws.receive_json()
                if msg["type"] == "event" and msg["data"]["type"] == "TASK_ASSIGNED":
                    found = True
                    break
            assert found, "client did not receive TASK_ASSIGNED"


def test_websocket_reconnect_receives_fresh_full_state_and_events(client):
    with client.websocket_connect("/ws") as ws:
        assert ws.receive_json()["type"] == "state"
        assert client.post("/api/tasks", json={"type": "INSPECTION", "pickup_location_id": "inspection-1"}).status_code == 201
        ws.receive_json()
    with client.websocket_connect("/ws") as ws2:
        fresh = ws2.receive_json()
        assert fresh["type"] == "state"
        assert len(fresh["data"]["tasks"]) == 1  # missed events are recovered via full snapshot
        assert client.post("/api/robots/R-01/failure").status_code == 200
        got = False
        for _ in range(25):
            msg = ws2.receive_json()
            if msg["type"] == "event" and msg["data"]["type"] == "ROBOT_FAILED":
                got = True
                break
        assert got


def test_communication_status_exposes_ws_delivery_metrics(client):
    comm = client.get("/api/system/communication").json()
    ws = comm["websocket"]
    assert {"active_connections", "total_connections", "dropped_connections", "send_timeouts", "send_timeout_seconds"} <= set(ws)

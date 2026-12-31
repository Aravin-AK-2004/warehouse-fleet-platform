"""Simulation session replay API tests."""
from __future__ import annotations

from conftest import run_client_until, tick_engine


def _prepare_archived_session(client):
    task = client.post(
        "/api/tasks",
        json={"type": "PICKING", "pickup_location_id": "pickup-1", "destination_location_id": "destination-1", "estimated_duration": 1.0},
    ).json()
    assert run_client_until(client, lambda eng: eng.tasks[task["id"]].status == "COMPLETED", max_seconds=60)
    tick_engine(client, 2.0)
    assert client.post("/api/simulation/obstacles", json={"x": 4, "y": 7}).status_code == 200
    tick_engine(client, 2.5)
    assert client.delete("/api/simulation/obstacles/4/7").status_code == 200
    tick_engine(client, 2.5)
    client.app.state.service.flush_db()
    # archive session 1 by resetting
    reset = client.post("/api/simulation/reset", json={"seed": 5})
    assert reset.status_code == 200
    return task


def test_replay_sessions_listing_and_frame_reconstruction(client):
    task = _prepare_archived_session(client)
    sessions = client.get("/api/replay/sessions").json()
    assert len(sessions) == 2
    current = next(s for s in sessions if s["current"])
    archived = next(s for s in sessions if s["id"] == 1)
    assert current["id"] == 2 and current["frames_count"] >= 1 and current["replayable"] is True
    assert archived["replayable"] is True
    assert archived["frames_count"] >= 4
    assert archived["robots_count"] == 8
    assert archived["events_count"] >= 1
    assert archived["tasks_completed"] == 1
    assert archived["seed"] == 42

    data = client.get("/api/replay/sessions/1").json()
    assert data["session"]["id"] == 1 and data["session"]["current"] is False
    frames = data["frames"]
    assert len(frames) == data["frame_count"] >= 4
    times = [f["t"] for f in frames]
    assert times == sorted(times) and times[0] == 0.0
    # every frame contains all robots with valid state/battery
    for frame in frames:
        assert len(frame["robots"]) == 8
        for rb in frame["robots"]:
            assert 0 <= rb["battery"] <= 100
            assert rb["status"] in {"IDLE", "MOVING", "EXECUTING", "CHARGING", "WAITING", "OFFLINE", "FAILED"}
            assert 0 <= rb["x"] < 24 and 0 <= rb["y"] < 14
    # robot metadata preserved with type info from the samples
    metas = {r["id"]: r for r in data["robots"]}
    assert len(metas) == 8
    assert metas["R-01"]["type"] == "cleaning" and metas["R-01"]["color"] == "#22d3ee"
    assert any(r["type"] == "picking" for r in data["robots"])
    # dynamic obstacle appears while placed and disappears after removal
    assert any([4, 7] in frame["obstacles"] for frame in frames)
    assert [4, 7] not in frames[-1]["obstacles"]
    # events timeline includes the lifecycle of the task
    categories = {e["category"] for e in data["events"]}
    assert {"TASK_CREATED", "TASK_ASSIGNED", "TASK_COMPLETED", "OBSTACLE_ADDED", "OBSTACLE_REMOVED"} <= categories
    assert any(e["task_id"] == task["id"] and e["category"] == "TASK_COMPLETED" for e in data["events"])
    ev_times = [e["sim_time"] for e in data["events"]]
    assert ev_times == sorted(ev_times)
    # robots actually moved between the first and last frame
    first_positions = {r["id"]: (r["x"], r["y"]) for r in frames[0]["robots"]}
    last_positions = {r["id"]: (r["x"], r["y"]) for r in frames[-1]["robots"]}
    assert first_positions != last_positions
    assert data["truncated"] is False


def test_replay_current_session_has_initial_frame(client):
    tick_engine(client, 2.5)
    client.app.state.service.flush_db()
    data = client.get("/api/replay/sessions/1").json()
    assert data["session"]["current"] is True
    frames = data["frames"]
    assert len(frames) >= 2
    assert [f["t"] for f in frames] == sorted(f["t"] for f in frames)


def test_replay_isolates_sessions_with_reset_sim_time(client):
    tick_engine(client, 3.0)
    client.app.state.service.flush_db()
    client.post("/api/simulation/reset", json={"seed": 9})
    tick_engine(client, 3.0)
    client.app.state.service.flush_db()
    s1 = client.get("/api/replay/sessions/1").json()
    s2 = client.get("/api/replay/sessions/2").json()
    # session 1 has no frames after its own duration (no bleed from session 2 samples at t=0..3)
    assert s1["session"]["sim_time"] >= 3.0
    assert s2["session"]["current"] is True and s2["session"]["seed"] == 9
    assert all(e["category"] != "TASK_COMPLETED" for e in s2["events"])
    # no session-2 log entries may leak into session 1's replay timeline
    assert all(e["sim_time"] <= s1["session"]["sim_time"] + 0.01 for e in s1["events"])
    assert s2["frames"][0]["t"] == 0.0


def test_replay_unknown_session_returns_404(client):
    assert client.get("/api/replay/sessions/99999").status_code == 404

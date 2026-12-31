"""Security hardening regression tests."""
from __future__ import annotations

import pytest
from starlette.websockets import WebSocketDisconnect

from app.config import is_origin_allowed


def test_security_headers_present_on_api_and_spa(client):
    for path in ("/api/health", "/api/warehouse"):
        resp = client.get(path)
        assert resp.status_code == 200
        assert resp.headers["X-Content-Type-Options"] == "nosniff"
        assert resp.headers["X-Frame-Options"] == "DENY"
        assert resp.headers["Referrer-Policy"] == "no-referrer"
        csp = resp.headers["Content-Security-Policy"]
        assert "default-src 'self'" in csp and "object-src 'none'" in csp and "frame-ancestors 'none'" in csp


def test_cors_allows_only_configured_origins(client):
    allowed = client.get("/api/health", headers={"Origin": "http://localhost:5173"})
    assert allowed.headers.get("access-control-allow-origin") == "http://localhost:5173"
    evil = client.get("/api/health", headers={"Origin": "http://evil.example"})
    assert "access-control-allow-origin" not in evil.headers
    preflight = client.options(
        "/api/tasks",
        headers={
            "Origin": "http://evil.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert preflight.status_code == 400
    assert "access-control-allow-origin" not in preflight.headers


def test_origin_helper_allows_same_host_and_configured_only():
    assert is_origin_allowed(None) is True  # non-browser client
    assert is_origin_allowed("http://localhost:5173") is True
    assert is_origin_allowed("http://127.0.0.1:8123", "127.0.0.1:8123") is True
    assert is_origin_allowed("http://evil.example", "localhost:8000") is False
    assert is_origin_allowed("null") is False


def test_websocket_rejects_untrusted_origin_and_accepts_local(client):
    # untrusted browser origin is refused before the socket is accepted
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", headers={"origin": "http://evil.example"}) as ws:
            ws.receive_json()
    # a same-host origin is accepted and receives the initial state snapshot
    with client.websocket_connect("/ws", headers={"origin": "http://localhost:8000"}) as ws:
        msg = ws.receive_json()
        assert msg["type"] == "state"


def test_csv_export_neutralises_formula_injection(client):
    payloads = ["=cmd|' /C calc'!A0", "+SUM(A1:A2)", "-2+3", "@SUM(1,1)"]
    for i, name in enumerate(payloads):
        r = client.post("/api/robots", json={"type": "cleaning", "name": name, "battery": 90})
        assert r.status_code == 201, r.text
    csv_resp = client.get("/api/analytics/export.csv")
    assert csv_resp.status_code == 200
    text = csv_resp.text
    for name in payloads:
        assert f"'{name}" in text, f"unsanitised formula cell for {name!r}"
        # the raw formula must never start a spreadsheet cell
        assert f",{name}," not in text and f"\n{name}," not in text


def test_robot_name_validation_rejects_blank_and_control_chars(client):
    for bad in ["   ", "bad\nname", "tab\tname", "null\x00byte"]:
        r = client.post("/api/robots", json={"type": "cleaning", "name": bad})
        assert r.status_code == 422, f"name {bad!r} should be rejected"
    # normal unicode names are accepted and trimmed
    ok = client.post("/api/robots", json={"type": "cleaning", "name": "  Ägent-Ω  "})
    assert ok.status_code == 201 and ok.json()["name"] == "Ägent-Ω"


def test_shared_password_protects_write_apis_but_not_reads_or_health(client, monkeypatch):
    # Disabled by default (local development) and when the variable is blank.
    assert client.get("/api/access/status").json() == {"protected": False}
    monkeypatch.setenv("WFP_ACCESS_PASSWORD", "   ")
    assert client.get("/api/access/status").json() == {"protected": False}

    monkeypatch.setenv("WFP_ACCESS_PASSWORD", "test-shared-password")
    assert client.get("/api/access/status").json() == {"protected": True}

    # Health checks and read-only APIs stay public.
    health = client.get("/api/health")
    assert health.status_code == 200 and health.json()["status"] == "ok"
    assert health.json()["access_protected"] is True
    assert client.get("/api/simulation/state").status_code == 200
    assert client.get("/api/warehouse").status_code == 200

    # Write APIs reject missing and incorrect passwords without mutating state.
    denied = client.post("/api/simulation/pause")
    assert denied.status_code == 401
    assert denied.json()["detail"] == "Access password required"
    assert denied.headers.get("www-authenticate")
    assert denied.headers.get("x-content-type-options") == "nosniff"
    assert client.post("/api/simulation/pause", headers={"X-Access-Password": "wrong"}).status_code == 401
    assert client.post(
        "/api/tasks", json={"type": "CLEANING", "pickup_location_id": "cleaning-1"}
    ).status_code == 401
    assert client.put("/api/settings", json={"low_battery": 20}).status_code == 401
    assert client.delete("/api/simulation/obstacles/1/1").status_code == 401
    assert client.get("/api/simulation/state").json()["paused"] is True  # unchanged from fixture pause

    # Correct password unlocks writes and the verify endpoint.
    headers = {"X-Access-Password": "test-shared-password"}
    assert client.post("/api/access/verify", headers=headers).json() == {"ok": True, "protected": True}
    assert client.post("/api/access/verify", headers={"X-Access-Password": "nope"}).status_code == 401
    resumed = client.post("/api/simulation/resume", headers=headers)
    assert resumed.status_code == 200 and resumed.json()["paused"] is False
    assert client.post("/api/simulation/pause", headers=headers).json()["paused"] is True

    # CORS preflight (OPTIONS) is not blocked by the password gate.
    preflight = client.options(
        "/api/tasks",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,x-access-password",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_shared_password_protects_websocket_connections(client, monkeypatch):
    monkeypatch.setenv("WFP_ACCESS_PASSWORD", "ws-shared-password")

    # Origin validation still runs first.
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", headers={"origin": "http://evil.example"}) as ws:
            ws.receive_json()

    # No auth frame -> closed with the application auth-failure code, no state delivered.
    with client.websocket_connect("/ws", headers={"origin": "http://localhost:8000"}) as ws:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            ws.receive_json()
        assert exc_info.value.code == 4401

    # Wrong password -> same rejection.
    with client.websocket_connect("/ws", headers={"origin": "http://localhost:8000"}) as ws:
        ws.send_json({"type": "auth", "password": "wrong"})
        with pytest.raises(WebSocketDisconnect) as exc_info:
            ws.receive_json()
        assert exc_info.value.code == 4401

    # Correct password -> initial state and normal ping/pong.
    with client.websocket_connect("/ws", headers={"origin": "http://localhost:8000"}) as ws:
        ws.send_json({"type": "auth", "password": "ws-shared-password"})
        msg = ws.receive_json()
        assert msg["type"] == "state" and len(msg["data"]["robots"]) == 8
        ws.send_text("ping")
        pong = None
        for _ in range(10):
            m = ws.receive_json()
            if m["type"] == "pong":
                pong = m
                break
        assert pong is not None


def test_malformed_json_and_method_errors_are_clean(client):
    bad = client.post("/api/tasks", content="{not json", headers={"Content-Type": "application/json"})
    assert bad.status_code == 422
    assert client.post("/api/health").status_code == 405
    assert client.get("/api/analytics/export").status_code == 404

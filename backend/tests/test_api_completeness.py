"""API contract completeness: every documented route is registered and reachable."""
from __future__ import annotations

EXPECTED_API_ROUTES: dict[str, set[str]] = {
    "/api/health": {"GET"},
    "/api/warehouse": {"GET"},
    "/api/robot-types": {"GET"},
    "/api/system/communication": {"GET"},
    "/api/robots": {"GET", "POST"},
    "/api/robots/{robot_id}": {"GET", "DELETE"},
    "/api/robots/{robot_id}/failure": {"POST"},
    "/api/robots/{robot_id}/comm-failure": {"POST"},
    "/api/robots/{robot_id}/recover": {"POST"},
    "/api/robots/{robot_id}/history": {"GET"},
    "/api/tasks": {"GET", "POST"},
    "/api/tasks/generate": {"POST"},
    "/api/tasks/{task_id}": {"GET"},
    "/api/tasks/{task_id}/allocation": {"GET"},
    "/api/tasks/{task_id}/assign": {"POST"},
    "/api/tasks/{task_id}/cancel": {"POST"},
    "/api/tasks/{task_id}/assignments": {"GET"},
    "/api/simulation/state": {"GET"},
    "/api/simulation/start": {"POST"},
    "/api/simulation/pause": {"POST"},
    "/api/simulation/resume": {"POST"},
    "/api/simulation/reset": {"POST"},
    "/api/simulation/speed": {"POST"},
    "/api/simulation/obstacles": {"POST"},
    "/api/simulation/obstacles/{x}/{y}": {"DELETE"},
    "/api/simulation/logs": {"GET"},
    "/api/simulation/sessions": {"GET"},
    "/api/routes": {"GET"},
    "/api/routes/preview": {"POST"},
    "/api/alerts": {"GET"},
    "/api/alerts/acknowledge-all": {"POST"},
    "/api/alerts/{alert_id}/acknowledge": {"POST"},
    "/api/analytics/summary": {"GET"},
    "/api/analytics/robots": {"GET"},
    "/api/analytics/timeseries": {"GET"},
    "/api/analytics/tasks": {"GET"},
    "/api/analytics/export.csv": {"GET"},
    "/api/settings": {"GET", "PUT"},
    "/api/replay/sessions": {"GET"},
    "/api/replay/sessions/{session_id}": {"GET"},
    "/api/demo/scenarios": {"GET"},
    "/api/demo/state": {"GET"},
    "/api/demo/start": {"POST"},
    "/api/demo/pause": {"POST"},
    "/api/demo/resume": {"POST"},
    "/api/demo/restart": {"POST"},
    "/api/demo/next": {"POST"},
    "/api/demo/previous": {"POST"},
    "/api/demo/advance": {"POST"},
    "/api/demo/reset": {"POST"},
    "/api/demo/cancel": {"POST"},
    "/api/access/status": {"GET"},
    "/api/access/verify": {"POST"},
}


def test_all_expected_api_routes_are_registered(client):
    schema = client.get("/openapi.json").json()
    registered: dict[str, set[str]] = {
        path: {method.upper() for method in operations.keys()}
        for path, operations in schema["paths"].items()
        if path.startswith("/api/")
    }
    missing = {p: m for p, m in EXPECTED_API_ROUTES.items() if p not in registered}
    assert not missing
    for path, methods in EXPECTED_API_ROUTES.items():
        assert methods <= registered[path], f"{path}: expected {methods}, got {registered[path]}"
    unexpected = set(registered) - set(EXPECTED_API_ROUTES)
    assert not unexpected, f"undocumented API routes: {unexpected}"
    # the WebSocket endpoint is mounted and performs the HTTP upgrade handshake
    with client.websocket_connect("/ws") as ws:
        assert ws.receive_json()["type"] == "state"


def test_openapi_schema_lists_every_documented_path(client):
    schema = client.get("/openapi.json").json()
    paths = set(schema["paths"].keys())
    for path in EXPECTED_API_ROUTES:
        assert path in paths, f"{path} missing from OpenAPI schema"


def test_get_endpoints_smoke_all_respond_2xx(client):
    endpoints = [
        "/api/health",
        "/api/warehouse",
        "/api/robot-types",
        "/api/system/communication",
        "/api/robots",
        "/api/robots/R-01",
        "/api/robots/R-01/history",
        "/api/tasks",
        "/api/tasks/T-9999",  # 404 expected below
        "/api/simulation/state",
        "/api/simulation/logs",
        "/api/simulation/sessions",
        "/api/routes",
        "/api/alerts",
        "/api/analytics/summary",
        "/api/analytics/robots",
        "/api/analytics/timeseries",
        "/api/analytics/tasks",
        "/api/analytics/export.csv",
        "/api/settings",
        "/api/replay/sessions",
        "/api/replay/sessions/1",
        "/api/demo/scenarios",
        "/api/demo/state",
        "/api/access/status",
    ]
    for path in endpoints:
        resp = client.get(path)
        if path == "/api/tasks/T-9999":
            assert resp.status_code == 404, (path, resp.status_code)
            assert resp.json()["detail"]
        elif path == "/api/analytics/export.csv":
            assert resp.status_code == 200
            assert resp.text.startswith("# Intelligent Multi-Robot")
        else:
            assert resp.status_code == 200, (path, resp.status_code, resp.text[:120])
            assert resp.json() is not None
    # validation errors are structured with a detail message
    bad = client.post("/api/routes/preview", json={"start": [1], "goal": [2, 3]})
    assert bad.status_code == 422 and isinstance(bad.json()["detail"], list)

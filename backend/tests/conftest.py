"""Shared pytest fixtures and helpers for backend tests."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.simulation.engine import SimulationEngine  # noqa: E402
from app.simulation.models import EngineSettings  # noqa: E402
from app.simulation.warehouse import WarehouseMap  # noqa: E402

# Narrow two-room warehouse connected by a single-width corridor (col 3, rows 2-3).
CORRIDOR_LAYOUT = [
    "###.###",
    "P.....D",
    "###.###",
    "###.###",
    "D.....P",
]


@pytest.fixture
def warehouse():
    return WarehouseMap()


@pytest.fixture
def corridor_warehouse():
    return WarehouseMap(layout=CORRIDOR_LAYOUT, extra_locations=[])


@pytest.fixture
def engine_factory(warehouse):
    """Build a deterministic engine with auto task generation disabled."""

    def _make(seed: int = 42, on_event=None, warehouse_map=None, **settings_kwargs) -> SimulationEngine:
        settings_kwargs.setdefault("auto_generate", False)
        settings = EngineSettings(**settings_kwargs)
        return SimulationEngine(
            warehouse_map or warehouse, settings=settings, seed=seed, on_event=on_event
        )

    return _make


def run_until(engine: SimulationEngine, predicate, max_seconds: float = 300.0, dt: float = 0.1) -> bool:
    elapsed = 0.0
    while elapsed < max_seconds:
        if predicate():
            return True
        engine.tick(dt)
        elapsed += dt
    return predicate()


def assert_no_cell_conflicts(engine: SimulationEngine) -> None:
    """Invariant: no grid cell is ever held by two robots (positions or reservations)."""
    seen: dict[tuple[int, int], str] = {}
    for robot in engine.robots.values():
        for cell in (robot.cell, robot.target_cell):
            if cell is None:
                continue
            assert seen.get(cell, robot.id) == robot.id, (
                f"cell {cell} simultaneously claimed by {seen[cell]} and {robot.id}"
            )
            seen[cell] = robot.id
            assert engine.coordinator.owner(cell) == robot.id, (
                f"coordinator lost reservation of {cell} for {robot.id}"
            )
    owners: dict[tuple[int, int], str] = {}
    for robot in engine.robots.values():
        for cell in engine.coordinator.cells_of(robot.id):
            assert owners.get(cell, robot.id) == robot.id, (
                f"coordinator assigned cell {cell} to two robots"
            )
            owners[cell] = robot.id


@pytest.fixture
def client(tmp_path):
    """Real FastAPI app backed by a freshly migrated SQLite DB, paused for deterministic tests."""
    from alembic import command
    from alembic.config import Config
    from fastapi.testclient import TestClient

    from app.main import create_app

    db_url = f"sqlite:///{tmp_path / 'test_fleet.db'}"
    previous = os.environ.get("WFP_DATABASE_URL")
    os.environ["WFP_DATABASE_URL"] = db_url
    try:
        cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        command.upgrade(cfg, "head")
    finally:
        if previous is None:
            os.environ.pop("WFP_DATABASE_URL", None)
        else:
            os.environ["WFP_DATABASE_URL"] = previous

    app = create_app(db_url, tick_interval=0.02)
    with TestClient(app) as client:
        assert client.post("/api/simulation/pause").status_code == 200
        assert client.put("/api/settings", json={"auto_generate": False}).status_code == 200
        yield client


def tick_engine(client, seconds: float, dt: float = 0.1) -> None:
    """Deterministically advance the (paused) simulation engine belonging to the test app."""
    service = client.app.state.service
    steps = max(1, int(round(seconds / dt)))
    for _ in range(steps):
        service.engine.tick(dt)


def run_client_until(client, predicate, max_seconds: float = 120.0, dt: float = 0.1) -> bool:
    """Advance the paused test app's engine deterministically until predicate(engine) is true."""
    engine = client.app.state.service.engine
    elapsed = 0.0
    while elapsed < max_seconds:
        if predicate(engine):
            return True
        engine.tick(dt)
        elapsed += dt
    return predicate(engine)

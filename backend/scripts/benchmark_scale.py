"""Reproducible scale benchmark: coordination + performance at 10, 20 and 50 robots.

Run from the backend directory:
    .venv/bin/python scripts/benchmark_scale.py [--out ../docs/benchmark-results.json]
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.simulation.engine import SimulationEngine  # noqa: E402
from app.simulation.models import EngineSettings, RobotStatus, TaskStatus  # noqa: E402
from app.simulation.warehouse import WarehouseMap  # noqa: E402

TYPES = ["cleaning", "picking", "transport", "inspection"]


def run_case(n_robots: int, n_tasks: int, seed: int = 11, station_capacity: int = 1) -> dict:
    eng = SimulationEngine(WarehouseMap(), EngineSettings(auto_generate=False, station_capacity=station_capacity), seed=seed)
    for i in range(n_robots):
        eng.add_robot(TYPES[i % 4], battery=90)
    eng.generate_sample_tasks(n_tasks)
    worst_wait = 0.0
    stuck_since: dict[str, float] = {}
    t0 = time.perf_counter()
    max_tick = 0.0
    done_at = None
    max_ticks = 16000
    for i in range(max_ticks):
        ts = time.perf_counter()
        eng.tick(0.1)
        max_tick = max(max_tick, time.perf_counter() - ts)
        for r in eng.robots.values():
            if r.status == RobotStatus.WAITING and r.blocked_time > 0.5:
                stuck_since.setdefault(r.id, eng.sim_time)
                worst_wait = max(worst_wait, eng.sim_time - stuck_since[r.id])
            else:
                stuck_since.pop(r.id, None)
        if all(t.status in TaskStatus.TERMINAL for t in eng.tasks.values()):
            done_at = round(eng.sim_time, 1)
            break
    wall = time.perf_counter() - t0
    stats = eng.build_stats()
    return {
        "robots": n_robots,
        "tasks": n_tasks,
        "seed": seed,
        "station_capacity": station_capacity,
        "ticks": eng.tick_count,
        "sim_seconds": round(eng.sim_time, 1),
        "completed_at_sim_s": done_at,
        "completed_tasks": stats["completed_tasks"],
        "all_tasks_completed": stats["completed_tasks"] == n_tasks,
        "wall_seconds": round(wall, 3),
        "avg_tick_ms": round(wall / max(1, eng.tick_count) * 1000, 3),
        "max_tick_ms": round(max_tick * 1000, 3),
        "snapshot_kb": round(len(json.dumps(eng.snapshot())) / 1024, 1),
        "collisions_avoided": stats["collisions_avoided"],
        "pullovers": stats["pullovers"],
        "deadlocks_detected": stats["deadlocks_detected"],
        "worst_wait_s": round(worst_wait, 2),
        "avg_completion_s": stats["avg_completion_time"],
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default=str(BACKEND_DIR.parent / "docs" / "benchmark-results.json"))
    args = parser.parse_args()
    cases = []
    for n in (10, 20, 50):
        cases.append(run_case(n, 20))
    cases.append(run_case(50, 16, seed=42, station_capacity=2))
    for c in cases:
        print(json.dumps(c))
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"generated_for": "final engineering audit", "cases": cases}, indent=2))
    print(f"\nSaved benchmark results to {out}")


if __name__ == "__main__":
    main()

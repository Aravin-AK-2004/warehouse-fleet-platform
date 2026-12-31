"""A* pathfinding tests: optimality, obstacle avoidance, validation, dynamic blocks."""
from __future__ import annotations

from collections import deque

from app.simulation.pathfinding import astar, manhattan
from app.simulation.warehouse import WarehouseMap

import pytest


def _bfs_distance(warehouse: WarehouseMap, start, goal, blocked=frozenset()) -> int | None:
    if not warehouse.is_walkable(start) or not warehouse.is_walkable(goal) or goal in blocked:
        return None
    q = deque([(start, 0)])
    seen = {start}
    while q:
        (x, y), d = q.popleft()
        if (x, y) == goal:
            return d
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (x + dx, y + dy)
            if n in seen or not warehouse.is_walkable(n) or n in blocked:
                continue
            seen.add(n)
            q.append((n, d + 1))
    return None


def test_shortest_path_on_open_aisle(warehouse):
    res = astar(warehouse, (0, 1), (23, 1))
    assert res.found is True
    assert res.cost == 23
    assert len(res.path) == 24
    assert res.path[0] == (0, 1) and res.path[-1] == (23, 1)
    # every step is a single 4-neighbour move
    for a, b in zip(res.path, res.path[1:]):
        assert manhattan(a, b) == 1
    assert res.explored > 0


def test_path_never_crosses_shelves_or_static_obstacles(warehouse):
    res = astar(warehouse, (0, 0), (23, 13))
    assert res.found
    for cell in res.path:
        assert warehouse.is_walkable(cell)
        assert cell not in warehouse.static_blocked


def test_start_equals_goal_returns_trivial_path(warehouse):
    res = astar(warehouse, (5, 1), (5, 1))
    assert res.found
    assert res.path == [(5, 1)]
    assert res.cost == 0
    assert res.explored == 1


def test_blocked_or_unwalkable_goal_is_rejected(warehouse):
    assert not astar(warehouse, (0, 1), (1, 2)).found  # shelf cell
    assert not astar(warehouse, (0, 1), (6, 13)).found  # static obstacle
    assert not astar(warehouse, (0, 1), (200, 200)).found  # out of bounds
    assert not astar(warehouse, (0, 1), (0, 1), blocked={(0, 1)}).found  # goal blocked


def test_out_of_bounds_start_is_rejected(warehouse):
    res = astar(warehouse, (-1, 0), (0, 0))
    assert res.found is False
    assert res.path == []


def test_dynamic_obstacle_forces_detour(warehouse):
    direct = astar(warehouse, (7, 0), (9, 0))
    assert direct.found and direct.cost == 2
    detour = astar(warehouse, (7, 0), (9, 0), blocked={(8, 0)})
    assert detour.found
    assert detour.cost > 2  # must go around the obstructed pickup station
    assert (8, 0) not in detour.path


def test_unreachable_when_goal_fully_walled_off(warehouse):
    goal = (0, 0)
    neighbours = {(1, 0), (0, 1)}
    res = astar(warehouse, (5, 1), goal, blocked=neighbours)
    assert res.found is False


@pytest.mark.parametrize(
    "start,goal",
    [((0, 1), (23, 12)), ((2, 0), (14, 11)), ((7, 11), (8, 0)), ((23, 13), (0, 11))],
)
def test_astar_matches_bfs_shortest_distance(warehouse, start, goal):
    res = astar(warehouse, start, goal)
    expected = _bfs_distance(warehouse, start, goal)
    if expected is None:
        assert not res.found
    else:
        assert res.found and res.cost == expected


def test_astar_matches_bfs_with_dynamic_blocks(warehouse):
    blocked = {(11, 1), (12, 1), (13, 1), (16, 0)}
    res = astar(warehouse, (8, 1), (16, 1), blocked)
    expected = _bfs_distance(warehouse, (8, 1), (16, 1), blocked)
    assert expected is not None
    assert res.found and res.cost == expected
    assert not (set(res.path) & blocked)


def test_astar_is_deterministic(warehouse):
    a = astar(warehouse, (1, 12), (19, 11)).to_dict()
    b = astar(warehouse, (1, 12), (19, 11)).to_dict()
    assert a == b


def test_corridor_layout_paths_through_single_lane(corridor_warehouse):
    res = astar(corridor_warehouse, (1, 1), (0, 4))
    assert res.found
    assert (3, 1) in res.path and (3, 2) in res.path and (3, 3) in res.path and (3, 4) in res.path
    assert res.cost == 8

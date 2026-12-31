"""A* pathfinding on the warehouse grid (4-neighbour, Manhattan heuristic)."""
from __future__ import annotations

import heapq
from dataclasses import dataclass, field

from .warehouse import WarehouseMap

Cell = tuple[int, int]
DIRECTIONS: tuple[Cell, ...] = ((1, 0), (-1, 0), (0, 1), (0, -1))


@dataclass
class PathResult:
    found: bool
    path: list[Cell] = field(default_factory=list)
    cost: float = 0.0
    explored: int = 0

    def to_dict(self) -> dict:
        return {
            "found": self.found,
            "path": [list(c) for c in self.path],
            "cost": self.cost,
            "explored": self.explored,
            "steps": max(0, len(self.path) - 1),
        }


def manhattan(a: Cell, b: Cell) -> int:
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def astar(
    warehouse: WarehouseMap,
    start: Cell,
    goal: Cell,
    blocked: set[Cell] | frozenset[Cell] = frozenset(),
    penalties: dict[Cell, float] | None = None,
) -> PathResult:
    """Find the shortest feasible 4-neighbour path from start to goal.

    `blocked` adds dynamic obstacles on top of the static shelves/obstacles.
    `penalties` adds a soft traversal cost per cell (e.g. cells occupied by parked robots)
    so routes prefer going around them while remaining able to pass if unavoidable.
    The start cell is always allowed to be occupied by the moving robot itself.
    Returns PathResult(found=False) if the goal is invalid / blocked / unreachable.
    """
    start = (int(start[0]), int(start[1]))
    goal = (int(goal[0]), int(goal[1]))

    if not warehouse.in_bounds(start) or not warehouse.in_bounds(goal):
        return PathResult(found=False)
    if not warehouse.is_walkable(start) or not warehouse.is_walkable(goal):
        return PathResult(found=False)
    if goal in blocked:
        return PathResult(found=False)
    if start == goal:
        return PathResult(found=True, path=[start], cost=0.0, explored=1)

    g_score: dict[Cell, float] = {start: 0.0}
    came_from: dict[Cell, Cell] = {}
    closed: set[Cell] = set()
    # heap entries: (f, g, x, y, cell) -> deterministic tie-breaking
    open_heap: list[tuple[float, float, int, int, Cell]] = [
        (float(manhattan(start, goal)), 0.0, start[0], start[1], start)
    ]
    explored = 0

    while open_heap:
        _, g, _, _, current = heapq.heappop(open_heap)
        if current in closed:
            continue
        closed.add(current)
        explored += 1
        if current == goal:
            path = [current]
            while current in came_from:
                current = came_from[current]
                path.append(current)
            path.reverse()
            return PathResult(found=True, path=path, cost=g, explored=explored)

        cx, cy = current
        for dx, dy in DIRECTIONS:
            nxt = (cx + dx, cy + dy)
            if nxt in closed:
                continue
            if not warehouse.is_walkable(nxt) or nxt in blocked:
                continue
            tentative = g + 1.0 + (penalties.get(nxt, 0.0) if penalties else 0.0)
            if tentative < g_score.get(nxt, float("inf")):
                g_score[nxt] = tentative
                came_from[nxt] = current
                f = tentative + manhattan(nxt, goal)
                heapq.heappush(open_heap, (f, tentative, nxt[0], nxt[1], nxt))

    return PathResult(found=False, explored=explored)

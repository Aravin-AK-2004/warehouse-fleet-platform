"""Grid-based warehouse map: layout parsing, locations, walkability."""
from __future__ import annotations

from dataclasses import dataclass

GRID_WIDTH = 24
GRID_HEIGHT = 14

# ASCII warehouse layout (24 cols x 14 rows).
#   .  floor            #  shelf (blocked)       O  static obstacle (blocked)
#   C  charging station P  pickup station        D  delivery station
#   L  loading zone     U  unloading zone        I  inspection area
#   Z  cleaning zone
LAYOUT: list[str] = [
    "..C.....P.......D....C..",
    "........................",
    ".####..####..####..####.",
    ".####..####..####..####.",
    "........................",
    ".####..####..####..####.",
    ".####..####..####..####.",
    "........................",
    ".####..####..####..####.",
    ".####..####..####..####.",
    "........................",
    "L......U......I....Z...P",
    "........................",
    "......O.....O..........C",
]

CHAR_KIND = {
    "C": "charging",
    "P": "pickup",
    "D": "destination",
    "L": "loading",
    "U": "unloading",
    "I": "inspection",
    "Z": "cleaning",
}

KIND_LABELS = {
    "charging": "Charging Station",
    "pickup": "Pickup Station",
    "destination": "Delivery Station",
    "loading": "Loading Zone",
    "unloading": "Unloading Zone",
    "inspection": "Inspection Area",
    "cleaning": "Cleaning Zone",
    "obstacle": "Obstacle",
}

# Extra zone cells placed on free floor (rendered as stations / zone tiles).
EXTRA_LOCATIONS: list[dict] = [
    {"id": "inspection-2", "kind": "inspection", "x": 15, "y": 12, "description": "Inspection Area B"},
    {"id": "cleaning-2", "kind": "cleaning", "x": 22, "y": 12, "description": "Cleaning Zone B"},
]

# Free floor cells used as robot bays (deterministic order).
SPAWN_CELLS: list[tuple[int, int]] = [
    (1, 12), (2, 12), (3, 12), (4, 12), (5, 12), (6, 12),
    (9, 13), (10, 13), (11, 13), (13, 13), (14, 13), (15, 13),
    (16, 13), (18, 13), (19, 13), (20, 12), (21, 12), (23, 12),
    (6, 1), (9, 1), (13, 1), (18, 1), (20, 1), (23, 1),
]


@dataclass(frozen=True)
class Location:
    id: str
    name: str
    kind: str
    x: int
    y: int
    description: str = ""

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "kind": self.kind,
            "kind_label": KIND_LABELS.get(self.kind, self.kind),
            "x": self.x,
            "y": self.y,
            "description": self.description,
        }


class WarehouseMap:
    """Immutable warehouse layout with lookup helpers."""

    def __init__(self, layout: list[str] | None = None, extra_locations: list[dict] | None = None):
        self.layout: list[str] = list(layout or LAYOUT)
        self.height = len(self.layout)
        self.width = len(self.layout[0])
        self.cells: list[list[str]] = []  # base kind: floor | shelf | obstacle | station kinds
        self.locations: dict[str, Location] = {}
        self.location_at: dict[tuple[int, int], Location] = {}
        self.static_blocked: set[tuple[int, int]] = set()
        self._parse()
        for spec in (EXTRA_LOCATIONS if extra_locations is None else extra_locations):
            cell = (int(spec["x"]), int(spec["y"]))
            if self.in_bounds(cell) and cell not in self.location_at and cell not in self.static_blocked:
                loc = Location(
                    id=spec["id"],
                    name=spec.get("name") or self._location_name(spec["kind"], 2),
                    kind=spec["kind"],
                    x=cell[0],
                    y=cell[1],
                    description=spec.get("description", ""),
                )
                self.locations[loc.id] = loc
                self.location_at[cell] = loc

    # ------------------------------------------------------------------ parsing
    def _parse(self) -> None:
        counters: dict[str, int] = {}
        for y, row in enumerate(self.layout):
            if len(row) != self.width:
                raise ValueError(f"Layout row {y} has width {len(row)}, expected {self.width}")
            cell_row: list[str] = []
            for x, ch in enumerate(row):
                cell = (x, y)
                if ch == "#":
                    self.static_blocked.add(cell)
                    cell_row.append("shelf")
                elif ch == "O":
                    self.static_blocked.add(cell)
                    cell_row.append("obstacle")
                    idx = counters.get("obstacle", 0) + 1
                    counters["obstacle"] = idx
                    loc = Location(
                        id=f"obstacle-{idx}",
                        name=f"Obstacle {idx}",
                        kind="obstacle",
                        x=x,
                        y=y,
                        description="Fixed warehouse obstacle",
                    )
                    self.locations[loc.id] = loc
                    self.location_at[cell] = loc
                elif ch in CHAR_KIND:
                    kind = CHAR_KIND[ch]
                    idx = counters.get(kind, 0) + 1
                    counters[kind] = idx
                    loc = Location(
                        id=f"{kind}-{idx}",
                        name=self._location_name(kind, idx),
                        kind=kind,
                        x=x,
                        y=y,
                    )
                    self.locations[loc.id] = loc
                    self.location_at[cell] = loc
                    cell_row.append("station")
                else:
                    cell_row.append("floor")
            self.cells.append(cell_row)

    @staticmethod
    def _location_name(kind: str, idx: int) -> str:
        label = KIND_LABELS.get(kind, kind.title())
        return label if idx == 1 else f"{label} {idx}"

    # ------------------------------------------------------------------ queries
    def in_bounds(self, cell: tuple[int, int]) -> bool:
        x, y = cell
        return 0 <= x < self.width and 0 <= y < self.height

    def is_walkable(self, cell: tuple[int, int]) -> bool:
        return self.in_bounds(cell) and cell not in self.static_blocked

    def kind_at(self, cell: tuple[int, int]) -> str:
        if not self.in_bounds(cell):
            return "out_of_bounds"
        return self.cells[cell[1]][cell[0]]

    def location(self, location_id: str) -> Location | None:
        return self.locations.get(location_id)

    def nearest_walkable(self, cell: tuple[int, int], blocked: set[tuple[int, int]] | None = None,
                         exclude: set[tuple[int, int]] | None = None) -> tuple[int, int]:
        """BFS to the nearest walkable, non-blocked, non-excluded cell."""
        blocked = blocked or set()
        exclude = exclude or set()
        from collections import deque

        if self.is_walkable(cell) and cell not in blocked and cell not in exclude:
            return cell
        seen = {cell}
        q = deque([cell])
        while q:
            cx, cy = q.popleft()
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                nxt = (cx + dx, cy + dy)
                if nxt in seen or not self.in_bounds(nxt):
                    continue
                seen.add(nxt)
                if self.is_walkable(nxt) and nxt not in blocked and nxt not in exclude:
                    return nxt
                q.append(nxt)
        raise ValueError("No walkable cell available")

    def stations(self, kind: str | None = None) -> list[Location]:
        locs = [loc for loc in self.locations.values() if loc.kind != "obstacle"]
        if kind is not None:
            locs = [loc for loc in locs if loc.kind == kind]
        return sorted(locs, key=lambda l: l.id)

    def to_dict(self) -> dict:
        return {
            "width": self.width,
            "height": self.height,
            "cells": self.cells,
            "locations": [loc.to_dict() for loc in self.locations.values()],
            "static_blocked": [list(c) for c in sorted(self.static_blocked)],
            "spawn_cells": [list(c) for c in SPAWN_CELLS],
        }

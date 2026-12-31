"""Reservation-based multi-robot cell coordination.

Every robot reserves the cell it occupies. Before entering the next cell it must
acquire the reservation for that cell atomically; while traversing an edge the robot
holds both the source and destination cells, so two robots can never occupy the same
cell at the same time.
"""
from __future__ import annotations

from typing import Optional

Cell = tuple[int, int]


class ReservationConflict(Exception):
    """Raised when a robot attempts to reserve a cell owned by another robot."""


class ReservationCoordinator:
    def __init__(self) -> None:
        self._owners: dict[Cell, str] = {}

    def owner(self, cell: Cell) -> Optional[str]:
        return self._owners.get(cell)

    def is_free_for(self, cell: Cell, robot_id: str) -> bool:
        owner = self._owners.get(cell)
        return owner is None or owner == robot_id

    def try_reserve(self, robot_id: str, cell: Cell) -> bool:
        owner = self._owners.get(cell)
        if owner is not None and owner != robot_id:
            return False
        self._owners[cell] = robot_id
        return True

    def reserve(self, robot_id: str, cell: Cell) -> None:
        if not self.try_reserve(robot_id, cell):
            raise ReservationConflict(
                f"Cell {cell} already reserved by {self._owners.get(cell)}"
            )

    def release(self, robot_id: str, cell: Cell) -> None:
        if self._owners.get(cell) == robot_id:
            del self._owners[cell]

    def release_all(self, robot_id: str) -> None:
        for cell in [c for c, owner in self._owners.items() if owner == robot_id]:
            del self._owners[cell]

    def cells_of(self, robot_id: str) -> list[Cell]:
        return [c for c, owner in self._owners.items() if owner == robot_id]

    def any_owner(self, cells: set[Cell] | frozenset[Cell]) -> Optional[str]:
        for cell in cells:
            owner = self._owners.get(cell)
            if owner is not None:
                return owner
        return None

    def cells_owned_by_others(self, robot_id: str) -> set[Cell]:
        return {c for c, owner in self._owners.items() if owner != robot_id}

    def snapshot(self) -> dict[str, str]:
        return {f"{c[0]},{c[1]}": owner for c, owner in self._owners.items()}

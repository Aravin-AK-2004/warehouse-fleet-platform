"""Shared API dependencies."""
from __future__ import annotations

from fastapi import Request

from ..services.simulation_service import SimulationService


def get_service(request: Request) -> SimulationService:
    return request.app.state.service

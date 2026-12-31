"""Pydantic request/response schemas (API validation contracts)."""
from __future__ import annotations

from typing import Annotated, Any, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .simulation.models import TaskType

ROBOT_TYPES = ("cleaning", "picking", "transport", "inspection")


class RobotCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: str
    name: Optional[str] = Field(default=None, min_length=1, max_length=60)
    robot_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9_-]{2,24}$")
    x: Optional[int] = Field(default=None, ge=0)
    y: Optional[int] = Field(default=None, ge=0)
    battery: Optional[float] = Field(default=None, ge=0, le=100)

    @field_validator("type")
    @classmethod
    def _check_type(cls, v: str) -> str:
        v = v.lower()
        if v not in ROBOT_TYPES:
            raise ValueError(f"type must be one of {ROBOT_TYPES}")
        return v

    @field_validator("name")
    @classmethod
    def _clean_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("name must not be blank")
        if any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
            raise ValueError("name must not contain control characters")
        return cleaned

    @model_validator(mode="after")
    def _check_cell_pair(self) -> "RobotCreate":
        if (self.x is None) != (self.y is None):
            raise ValueError("x and y must be provided together")
        return self


class CommFailureRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    duration: Optional[float] = Field(default=15.0, ge=0, le=600, description="Sim seconds until auto-recovery; 0/None = manual")


class TaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: str
    pickup_location_id: str = Field(min_length=1, max_length=40)
    destination_location_id: Optional[str] = Field(default=None, max_length=40)
    priority: int = Field(default=3, ge=1, le=5)
    auto_assign: bool = True
    estimated_duration: Optional[float] = Field(default=None, ge=0.5, le=600)

    @field_validator("type")
    @classmethod
    def _check_type(cls, v: str) -> str:
        v = v.upper()
        if v not in TaskType.ALL:
            raise ValueError(f"type must be one of {TaskType.ALL}")
        return v


class TaskAssignRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    robot_id: Optional[str] = Field(default=None, max_length=24)


class GenerateTasksRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    count: int = Field(default=3, ge=1, le=20)
    auto_assign: bool = True


class DemoStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scenario_id: str = Field(min_length=2, max_length=64)
    autoplay: bool = True


class DemoActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    autoplay: Optional[bool] = None


class SpeedRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    speed: float = Field(ge=0.25, le=8.0)


class ResetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    seed: Optional[int] = Field(default=None, ge=0, le=2_147_483_647)


class ObstacleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: int = Field(ge=0, lt=64)
    y: int = Field(ge=0, lt=64)


class RoutePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start: list[int] = Field(min_length=2, max_length=2)
    goal: list[int] = Field(min_length=2, max_length=2)
    blocked: list[list[int]] = Field(default_factory=list, max_length=200)
    ignore_dynamic_obstacles: bool = False

    @field_validator("blocked")
    @classmethod
    def _check_blocked(cls, v: list[list[int]]) -> list[list[int]]:
        for cell in v:
            if len(cell) != 2 or not all(isinstance(c, int) and c >= 0 for c in cell):
                raise ValueError("blocked cells must be [x, y] integer pairs")
        return v


class SettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    low_battery: Optional[float] = Field(default=None, ge=5, le=60)
    critical_battery: Optional[float] = Field(default=None, ge=1, le=40)
    charge_target: Optional[float] = Field(default=None, ge=50, le=100)
    charge_rate: Optional[float] = Field(default=None, ge=0.5, le=20)
    min_battery_to_accept: Optional[float] = Field(default=None, ge=5, le=90)
    reserve_margin: Optional[float] = Field(default=None, ge=0, le=40)
    station_capacity: Optional[int] = Field(default=None, ge=1, le=4)
    pickup_dwell: Optional[float] = Field(default=None, ge=0.2, le=30)
    reroute_delay: Optional[float] = Field(default=None, ge=0.1, le=10)
    deadlock_timeout: Optional[float] = Field(default=None, ge=1, le=60)
    auto_generate: Optional[bool] = None
    auto_generate_interval: Optional[float] = Field(default=None, ge=2, le=300)
    sample_interval: Optional[float] = Field(default=None, ge=0.5, le=30)
    weight_eta: Optional[float] = Field(default=None, ge=0, le=1)
    weight_battery: Optional[float] = Field(default=None, ge=0, le=1)
    weight_workload: Optional[float] = Field(default=None, ge=0, le=1)
    weight_capability: Optional[float] = Field(default=None, ge=0, le=1)
    default_speed: Optional[float] = Field(default=None, ge=1.0, le=8.0)
    seed: Optional[int] = Field(default=None, ge=0, le=2_147_483_647)

    @model_validator(mode="after")
    def _check_thresholds(self) -> "SettingsUpdate":
        if self.low_battery is not None and self.critical_battery is not None:
            if self.critical_battery >= self.low_battery:
                raise ValueError("critical_battery must be lower than low_battery")
        if self.charge_target is not None and self.low_battery is not None:
            if self.charge_target <= self.low_battery:
                raise ValueError("charge_target must be higher than low_battery")
        weights = [self.weight_eta, self.weight_battery, self.weight_workload, self.weight_capability]
        provided = [w for w in weights if w is not None]
        if provided and sum(provided) <= 0:
            raise ValueError("at least one allocation weight must be positive")
        return self


# ---------------------------------------------------------------- response models
class RobotOut(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    name: str
    type: str
    status: str
    battery: float
    x: float
    y: float
    task_id: Optional[str] = None
    workload: float = 0.0


class TaskOut(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str
    type: str
    status: str
    priority: int
    assigned_robot_id: Optional[str] = None
    progress: float = 0.0


class AlertOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    category: str
    severity: str
    title: str
    message: str
    robot_id: Optional[str] = None
    task_id: Optional[str] = None
    sim_time: float
    created_at: Any
    acknowledged: bool
    acknowledged_at: Optional[Any] = None


class MessageOut(BaseModel):
    ok: bool = True
    message: str = ""
    data: Optional[Any] = None

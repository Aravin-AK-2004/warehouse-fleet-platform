"""Guided live demonstration endpoints (orchestration over the real simulation engine)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from ..schemas import DemoActionRequest, DemoStartRequest
from .deps import get_service

router = APIRouter(prefix="/api/demo", tags=["demo"])


def _get_demo(service):
    demo = getattr(service, "demo", None)
    if demo is None:
        raise HTTPException(status_code=503, detail="Guided demo service is not available")
    return demo


def _require_active(state: dict | None):
    if state is None:
        raise HTTPException(status_code=409, detail="No active demo scenario")
    return state


@router.get("/scenarios")
async def demo_scenarios(service=Depends(get_service)):
    return _get_demo(service).scenarios()


@router.get("/state")
async def demo_state(service=Depends(get_service)):
    return _get_demo(service).state()


@router.post("/start")
async def demo_start(payload: DemoStartRequest, service=Depends(get_service)):
    demo = _get_demo(service)
    try:
        return await demo.start_scenario(payload.scenario_id, autoplay=payload.autoplay)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc.args[0] if exc.args else exc))


@router.post("/pause")
async def demo_pause(service=Depends(get_service)):
    demo = _get_demo(service)
    return _require_active(await demo.pause())


@router.post("/resume")
async def demo_resume(service=Depends(get_service)):
    demo = _get_demo(service)
    return _require_active(await demo.resume())


@router.post("/restart")
async def demo_restart(payload: DemoActionRequest | None = None, service=Depends(get_service)):
    demo = _get_demo(service)
    autoplay = True if payload is None or payload.autoplay is None else payload.autoplay
    return _require_active(await demo.restart(autoplay=autoplay))


@router.post("/next")
async def demo_next(payload: DemoActionRequest | None = None, service=Depends(get_service)):
    demo = _get_demo(service)
    autoplay = True if payload is None or payload.autoplay is None else payload.autoplay
    return await demo.switch(1, autoplay=autoplay)


@router.post("/previous")
async def demo_previous(payload: DemoActionRequest | None = None, service=Depends(get_service)):
    demo = _get_demo(service)
    autoplay = True if payload is None or payload.autoplay is None else payload.autoplay
    return await demo.switch(-1, autoplay=autoplay)


@router.post("/advance")
async def demo_advance(service=Depends(get_service)):
    demo = _get_demo(service)
    return _require_active(await demo.advance())


@router.post("/reset")
async def demo_reset(payload: DemoActionRequest | None = None, service=Depends(get_service)):
    """Reset the simulation to the start of the active scenario (clean engine reset + re-setup)."""
    demo = _get_demo(service)
    autoplay = True if payload is None or payload.autoplay is None else payload.autoplay
    return _require_active(await demo.restart(autoplay=autoplay))


@router.post("/cancel")
async def demo_cancel(service=Depends(get_service)):
    """Exit/cancel the active demo and restore the normal fleet session cleanly."""
    demo = _get_demo(service)
    return await demo.cancel()

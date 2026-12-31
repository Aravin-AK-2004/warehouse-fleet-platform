"""Deployment access-protection status and verification endpoints.

These endpoints never expose the configured password.
- GET  /api/access/status : public; tells the SPA whether to show the unlock screen.
- POST /api/access/verify : protected like every other write API (requires X-Access-Password);
  returns {"ok": true} when the supplied password is valid.
"""
from __future__ import annotations

from fastapi import APIRouter

from ..access import access_protection_enabled

router = APIRouter(prefix="/api/access", tags=["access"])


@router.get("/status")
async def access_status():
    return {"protected": access_protection_enabled()}


@router.post("/verify")
async def verify_access():
    # Reaching this handler means the middleware already verified the password header.
    return {"ok": True, "protected": access_protection_enabled()}

"""Optional deployment-only shared-password protection.

When ``WFP_ACCESS_PASSWORD`` is set (non-empty), all mutating API requests (POST/PUT/PATCH/DELETE
under ``/api/``) and WebSocket connections require that password. Read-only endpoints, static
assets and ``/api/health`` remain accessible so Render health checks work. When the variable is
unset (default local development and tests) the application behaves exactly as before.

No credentials are stored in code or config files; the password is supplied only via the
environment (e.g. Render Dashboard -> Environment) and is compared in constant time.
"""
from __future__ import annotations

import hmac
import os
from typing import Optional

ACCESS_PASSWORD_ENV = "WFP_ACCESS_PASSWORD"
ACCESS_HEADER = "X-Access-Password"  # HTTP clients send this on mutating requests
WS_AUTH_MESSAGE_TYPE = "auth"  # first WebSocket message: {"type":"auth","password":"..."}
WS_CLOSE_UNAUTHORIZED = 4401  # application-defined WebSocket close code for auth failure
WRITE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


def get_access_password() -> Optional[str]:
    """Return the configured shared password, or None when protection is disabled."""
    raw = os.environ.get(ACCESS_PASSWORD_ENV)
    if raw is None or not raw.strip():
        return None
    return raw


def access_protection_enabled() -> bool:
    return get_access_password() is not None


def password_matches(candidate: Optional[str]) -> bool:
    """Constant-time comparison when protection is enabled; always True when disabled."""
    expected = get_access_password()
    if expected is None:
        return True
    if not candidate:
        return False
    return hmac.compare_digest(candidate.encode("utf-8"), expected.encode("utf-8"))

"""Daily Fyers login: browser login -> auth code -> access token (valid until 06:30 IST next day)."""
from __future__ import annotations

import hashlib
import json
import logging
import secrets
from datetime import datetime, time, timedelta
from urllib.parse import urlencode

import httpx

from ..clock import IST, now_ist
from ..config import RUNTIME_DIR, Settings

log = logging.getLogger("fyers.auth")

API = "https://api-t1.fyers.in/api/v3"
TOKEN_FILE = RUNTIME_DIR / "fyers_token.json"
EXPIRY_TIME = time(6, 30)


def _last_expiry(now: datetime) -> datetime:
    cut = datetime.combine(now.date(), EXPIRY_TIME, IST)
    return cut if now >= cut else cut - timedelta(days=1)


class FyersAuth:
    def __init__(self, settings: Settings):
        self.s = settings
        self._token: str | None = None
        self._created: datetime | None = None
        self._state: str | None = None
        self._load()

    def _load(self) -> None:
        try:
            data = json.loads(TOKEN_FILE.read_text(encoding="utf-8"))
            if data.get("app_id") == self.s.app_id:
                self._token = data["access_token"]
                self._created = datetime.fromisoformat(data["created"])
        except (FileNotFoundError, KeyError, ValueError):
            pass

    def login_url(self) -> str:
        self._state = secrets.token_urlsafe(16)
        query = urlencode({
            "client_id": self.s.app_id,
            "redirect_uri": self.s.redirect_url,
            "response_type": "code",
            "state": self._state,
        })
        return f"{API}/generate-authcode?{query}"

    @property
    def local_redirect(self) -> bool:
        """True when Fyers sends the browser straight back to this app (one-click login)."""
        return self.s.redirect_url.startswith(("http://127.0.0.1", "http://localhost"))

    async def exchange(self, auth_code: str, state: str | None, pasted: bool = False) -> None:
        # A pasted code without a state is accepted: the user copied it from their own browser.
        if not (pasted and state is None) and (not self._state or state != self._state):
            raise ValueError("Login link expired or was not started here. Click Login again.")
        self._state = None
        app_hash = hashlib.sha256(f"{self.s.app_id}:{self.s.secret}".encode()).hexdigest()
        async with httpx.AsyncClient(timeout=20) as http:
            r = await http.post(f"{API}/validate-authcode", json={
                "grant_type": "authorization_code", "appIdHash": app_hash, "code": auth_code,
            })
        data = r.json()
        token = data.get("access_token")
        if not token:
            raise ValueError(f"Fyers did not return a token: {data.get('message') or data}")
        self._token, self._created = token, now_ist()
        TOKEN_FILE.write_text(json.dumps({
            "app_id": self.s.app_id, "access_token": token, "created": self._created.isoformat(),
        }), encoding="utf-8")
        log.info("Fyers login OK; token valid until 06:30 IST")

    def valid(self) -> bool:
        return bool(self._token and self._created and self._created >= _last_expiry(now_ist()))

    def header(self) -> str | None:
        return f"{self.s.app_id}:{self._token}" if self.valid() else None

    def invalidate(self) -> None:
        self._token = None
        TOKEN_FILE.unlink(missing_ok=True)

    def status(self) -> dict:
        return {
            "credentials": self.s.has_credentials,
            "loggedIn": self.valid(),
            "since": self._created.isoformat() if self.valid() and self._created else None,
        }

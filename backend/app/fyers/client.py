"""Fyers v3 data REST calls (quotes, depth, history) behind one shared rate limiter.

Fyers blocks an account for the rest of the day if the per-minute limit is broken more than
3 times, so every call waits for a slot below our own (lower) ceiling, and we stop calling
for the day after the 3rd -429 response.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import deque
from datetime import date

import httpx

from ..clock import now_ist
from ..config import Settings
from ..store import Store
from .auth import FyersAuth

log = logging.getLogger("fyers.client")

DATA_API = "https://api-t1.fyers.in/data"
TOKEN_ERRORS = {-8, -15, -16, -17}


class FyersError(Exception):
    pass


class NotLoggedIn(FyersError):
    pass


class RateLimited(FyersError):
    pass


class BudgetExceeded(FyersError):
    pass


class RateLimiter:
    """A call holds its slot from the moment it is sent until 1 s (and 60 s) after its reply arrives.

    Fyers counts requests by when they reach its servers. Counting ours by send time let network
    delays bunch two batches into one Fyers second (seen live: 4/s by send time became 6/s at Fyers).
    Counting from the reply is safe however the network behaves: a request reaches Fyers before
    its reply comes back. Every caller must pair acquire() with release().
    """

    def __init__(self, settings: Settings, store: Store):
        self.per_sec = settings.rate_per_sec
        self.per_min = settings.rate_per_min
        self.budget = settings.daily_budget
        self.store = store
        self.sec: deque[float] = deque()       # reply times of finished calls
        self.min: deque[float] = deque()
        self.inflight = 0                      # sent, reply not back yet
        self.lock = asyncio.Lock()
        self.day = now_ist().date()
        self.used = int(store.kv_get(f"calls:{self.day}") or 0)
        self.errors_429 = int(store.kv_get(f"429:{self.day}") or 0)
        self.pause_until = 0.0
        self._load_recent()

    def _load_recent(self) -> None:
        """Calls made by a previous run in the last minute still count at Fyers: reload them."""
        try:
            walls = json.loads(self.store.kv_get("recent_calls") or "[]")
        except ValueError:
            walls = []
        now_wall, now_mono = time.time(), time.monotonic()
        for w in sorted(float(v) for v in walls):
            if now_wall - w < 60.0:
                self.min.append(now_mono - (now_wall - w))
                if now_wall - w < 1.0:
                    self.sec.append(now_mono - (now_wall - w))

    def _save_recent(self) -> None:
        now_wall, now_mono = time.time(), time.monotonic()
        self.store.kv_set("recent_calls", json.dumps(
            [round(now_wall - (now_mono - m), 3) for m in self.min if now_mono - m < 60.0]))

    def _roll_day(self) -> None:
        today = now_ist().date()
        if today != self.day:
            self.day, self.used, self.errors_429 = today, 0, 0

    async def acquire(self, low: bool) -> None:
        # Low-priority work (history, OI) leaves room in every minute for the quote polls.
        reserve = max(6, self.per_min // 6) if low else 0
        budget_cap = self.budget - (500 if low else 0)
        while True:
            async with self.lock:
                self._roll_day()
                if self.errors_429 >= 3:
                    raise RateLimited("Stopped for today after 3 rate-limit errors (Fyers would block the account)")
                if self.used >= budget_cap:
                    raise BudgetExceeded(f"Daily API budget reached ({self.used} calls)")
                now = time.monotonic()
                while self.sec and now - self.sec[0] >= 1.0:
                    self.sec.popleft()
                while self.min and now - self.min[0] >= 60.0:
                    self.min.popleft()
                in_sec = self.inflight + len(self.sec)
                in_min = self.inflight + len(self.min)
                if now >= self.pause_until and in_sec < self.per_sec and in_min < self.per_min - reserve:
                    self.inflight += 1
                    self.used += 1
                    self.store.kv_set(f"calls:{self.day}", str(self.used))
                    return
                waits = [0.05]
                if self.pause_until > now:
                    waits.append(self.pause_until - now)
                if in_sec >= self.per_sec and self.sec:
                    waits.append(1.0 - (now - self.sec[0]))
                if in_min >= self.per_min - reserve and self.min:
                    waits.append(60.0 - (now - self.min[0]))
            await asyncio.sleep(max(waits))

    def release(self) -> None:
        """The reply (or a failure) is back: the slot now ages out 1 s / 60 s from this moment."""
        now = time.monotonic()
        self.inflight = max(0, self.inflight - 1)
        self.sec.append(now)
        self.min.append(now)
        self._save_recent()

    def on_429(self) -> None:
        self.errors_429 += 1
        self.store.kv_set(f"429:{self.day}", str(self.errors_429))
        self.pause_until = time.monotonic() + 65.0
        log.error("Fyers rate limit hit (%d today); pausing all calls for 65 s", self.errors_429)

    def status(self) -> dict:
        self._roll_day()
        now = time.monotonic()
        last_min = sum(1 for t in self.min if now - t < 60)
        return {"usedToday": self.used, "dailyBudget": self.budget, "lastMinute": last_min,
                "perMinute": self.per_min, "errors429": self.errors_429}


class FyersClient:
    def __init__(self, auth: FyersAuth, limiter: RateLimiter):
        self.auth = auth
        self.limiter = limiter
        self.http = httpx.AsyncClient(timeout=20)

    async def _get(self, path: str, params: dict, low: bool) -> dict:
        header = self.auth.header()
        if not header:
            raise NotLoggedIn("Fyers login needed")
        await self.limiter.acquire(low)
        try:
            r = await self.http.get(DATA_API + path, params=params,
                                    headers={"Authorization": header, "version": "3"})
        except httpx.HTTPError as exc:
            raise FyersError(f"Network error: {exc}") from exc
        finally:
            self.limiter.release()
        try:
            data = r.json()
        except ValueError:
            raise FyersError(f"HTTP {r.status_code}: {r.text[:200]}")
        code = data.get("code")
        if r.status_code == 429 or code == -429:
            self.limiter.on_429()
            raise RateLimited(data.get("message") or "Rate limited")
        if code in TOKEN_ERRORS or r.status_code == 401:
            self.auth.invalidate()
            raise NotLoggedIn(data.get("message") or "Fyers token expired")
        if data.get("s") not in ("ok", "no_data"):
            raise FyersError(f"{code}: {data.get('message') or data}")
        return data

    async def quotes(self, symbols: list[str]) -> dict[str, dict]:
        """Up to 50 symbols per call (Standard plan)."""
        out: dict[str, dict] = {}
        for k in range(0, len(symbols), 50):
            data = await self._get("/quotes", {"symbols": ",".join(symbols[k:k + 50])}, low=False)
            for item in data.get("d") or []:
                if item.get("s") == "ok" and isinstance(item.get("v"), dict):
                    out[item.get("n") or item["v"].get("symbol")] = item["v"]
        return out

    async def depth(self, symbol: str) -> dict:
        """One symbol per call. Includes oi, pdoi (previous day OI), oipercent, chp."""
        data = await self._get("/depth", {"symbol": symbol, "ohlcv_flag": 1}, low=True)
        d = data.get("d") or {}
        return d.get(symbol) or (next(iter(d.values())) if d else {})

    async def history(self, symbol: str, resolution: str, frm: date, to: date, low: bool = True) -> list[list]:
        """low=False only for a chart the user just opened: it may use the slots kept for quote polls."""
        data = await self._get("/history", {
            "symbol": symbol, "resolution": resolution, "date_format": 1,
            "range_from": frm.isoformat(), "range_to": to.isoformat(), "cont_flag": 1,
        }, low=low)
        return data.get("candles") or []

    async def option_chain(self, underlying: str, strikes: int, expiry: int | None = None, low: bool = False) -> dict:
        """Whole option chain in one call: strikes ITM + ATM + OTM each side, with OI, OI change and Greeks.
        low=True for background sweeps (the volatility surface): it never takes the quote polls' slots."""
        data = await self._get("/options-chain-v3", {
            "symbol": underlying, "strikecount": strikes, "timestamp": expiry or "", "greeks": 1,
        }, low=low)
        return data.get("data") or {}

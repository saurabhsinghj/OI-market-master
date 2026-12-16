"""Price alerts on any stock, option contract or index the app tracks live.

Checked every 10 seconds against the prices the app already polls (stocks and the two option
chains once a minute), so an alert fires within about a minute of the level trading, with no extra
Fyers calls. A fired alert is pushed to the page (toast, sound, browser notification) and kept.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from .clock import now_ist
from .context import Ctx

log = logging.getLogger("alerts")
CHECK_EVERY = 10


class AlertService:
    def __init__(self, ctx: Ctx, charts: Any):
        self.ctx = ctx
        self.charts = charts

    def add(self, sym: str, label: str, price: float, note: str = "") -> dict:
        now_px = self.charts.live_price(sym)
        cond = "above" if now_px is None or price >= now_px else "below"
        a = {"sym": sym, "label": label[:60], "cond": cond, "price": round(price, 2), "note": note[:200],
             "created": now_ist().isoformat(timespec="seconds"), "active": 1, "last": now_px}
        a["id"] = self.ctx.store.alert_add(a)
        a["tracked"] = now_px is not None
        log.info("alert set: %s %s %s (now %s)", label, cond, price, now_px)
        return a

    def list(self) -> list[dict]:
        out = self.ctx.store.alerts()
        for a in out:
            if a["active"]:
                a["last"] = self.charts.live_price(a["sym"]) or a["last"]
        return out

    def delete(self, aid: int) -> None:
        self.ctx.store.alert_delete(aid)

    async def check(self) -> list[dict]:
        fired = []
        for a in self.ctx.store.alerts("WHERE active=1"):
            px = self.charts.live_price(a["sym"])
            if px is None:
                continue
            if (a["cond"] == "above" and px >= a["price"]) or (a["cond"] == "below" and px <= a["price"]):
                when = now_ist().isoformat(timespec="seconds")
                self.ctx.store.alert_update(a["id"], active=0, fired=when, fired_px=px, last=px)
                a.update(active=0, fired=when, fired_px=px, last=px)
                fired.append(a)
                log.info("alert fired: %s %s %s at %s", a["label"], a["cond"], a["price"], px)
                await self.ctx.hub.broadcast({"type": "alert", "alert": a})
            elif px != a["last"]:
                self.ctx.store.alert_update(a["id"], last=px)
        return fired

    async def run(self) -> None:
        while True:
            await asyncio.sleep(CHECK_EVERY)
            try:
                await self.check()
            except Exception:              # never let one bad row stop the checks
                log.exception("alert check failed")

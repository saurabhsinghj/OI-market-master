"""Candle charts for one stock, option contract or index, opened by hovering or clicking it on screen.

Hover previews never call Fyers. They use what the app already holds: stored 1-minute candles, the
X-Ray engines' minute prices, the index paths and each option contract's per-minute price from the
chain polls. A click asks Fyers' history API once and keeps the answer (about a minute while the
market is open, hours once it is shut), so an open chart costs at most one call a minute.
The live screen uses most of the Standard plan's 40 calls a minute, so the page shows the local
candles straight away and swaps in the full history when Fyers answers.
"""
from __future__ import annotations

import asyncio
import logging
import re
import time
from collections import OrderedDict
from datetime import date, datetime, timedelta
from typing import Any, Callable

from .analysis import analyze, daily_from_intraday, ref_levels
from .clock import IST, SESSION_MINUTES, last_session_day, minute_index, now_ist, phase, session_start
from .context import Ctx
from .fyers.client import BudgetExceeded, FyersError, NotLoggedIn, RateLimited
from .views import OPTION_VIEWS

log = logging.getLogger("charts")

# resolution -> (minutes per candle, calendar days of history asked for)
RES = {"1": (1, 0), "5": (5, 6), "15": (15, 20), "60": (60, 90), "D": (1440, 360)}   # Fyers: <= 366 days a call
TTL_OPEN = {"1": 45, "5": 60, "15": 120, "60": 300, "D": 600}   # seconds a fetch stays fresh, market open
TTL_SHUT = 4 * 3600
RETRY_AFTER = 30          # seconds before asking Fyers again after a failure
WAIT = 25                 # seconds a click waits for a free call slot
CACHE_MAX = 120
SYM_RE = re.compile(r"^(NSE|BSE):[A-Z0-9&_.\-]{1,40}$")
HAVE = "Showing the prices the app already has."


def _day_of(t: int) -> date:
    return datetime.fromtimestamp(t, IST).date()


class ChartService:
    def __init__(self, ctx: Ctx, stock_engine: Callable[[], Any], options: Callable[[], Any]):
        self.ctx = ctx
        self.stock_engine = stock_engine
        self.options = options
        self.cache: OrderedDict[tuple[str, str], dict] = OrderedDict()
        self.failed: dict[tuple[str, str], tuple[float, str]] = {}
        self.locks: dict[tuple[str, str], asyncio.Lock] = {}

    # ---- what is the symbol, and what does the app hold for it ----------------------------------
    def resolve(self, sym: str | None, view: str | None, s: str | None) -> str | None:
        """A Fyers symbol, given directly or as an X-Ray row (view + row name)."""
        if sym:
            sym = sym.strip().upper()
            return sym if SYM_RE.match(sym) else None
        if not s:
            return None
        if view in OPTION_VIEWS:
            o = self.options()
            xr = o.xray.get(OPTION_VIEWS[view]) if o else None
            eng = xr.engine if xr else None
        else:
            eng = self.stock_engine()          # index views share the stock view's items
        x = eng.by_sym.get(s) if eng else None
        return x.st.eq if x else None

    def _items(self, sym: str) -> list[tuple[Any, Any]]:
        out = []
        eng = self.stock_engine()
        if eng is not None and sym in eng.by_eq:
            out.append((eng, eng.by_eq[sym]))
        o = self.options()
        for xr in (o.xray.values() if o else ()):
            if xr.engine is not None and sym in xr.engine.by_eq:
                out.append((xr.engine, xr.engine.by_eq[sym]))
        return out

    def _index_state(self, sym: str) -> Any:
        o = self.options()
        return next((s for s in o.st.values() if s.cfg["und"] == sym), None) if o else None

    def _local(self, sym: str, items: list, ist: Any, stored: list[tuple], day: date, live: bool
               ) -> tuple[dict[int, list], float | None]:
        """1-minute bars {i: [o, h, l, c, v]} of `day` from stored candles plus our own minute prices
        (point p = price at 09:15 + p minutes), and the latest price."""
        o = self.options()
        points: dict[int, float] = {}
        last = None
        for _, x in items:
            for p, v in enumerate(x.ltpp):
                if v is not None:
                    points.setdefault(p, v)
            last = x.ltp or last
        if ist is not None and o is not None and o.day == day:
            for p, v in enumerate(ist.path):
                if v is not None:
                    points.setdefault(p, v)
            last = ist.spot or last
        ticks = o.ticks.get(sym) if o is not None and o.day == day else None
        if ticks:
            for p, v in ticks.items():
                points.setdefault(p, v)
            last = last or ticks[max(ticks)]
        bars = {r[0]: [r[1], r[2], r[3], r[4], r[5] or 0.0] for r in stored}
        prev = points.get(0)
        for i in range(SESSION_MINUTES):
            if i in bars:
                prev = bars[i][3]
                continue
            v = points.get(i + 1)
            if v is None:
                continue
            a = prev if prev is not None else v
            bars[i] = [a, max(a, v), min(a, v), v, 0.0]
            prev = v
        if live and last:
            i = min(minute_index(now_ist()), SESSION_MINUTES - 1)
            if not bars or i > max(bars):
                a = bars[max(bars)][3] if bars else last
                bars[i] = [a, max(a, last), min(a, last), last, 0.0]
            elif i == max(bars):
                b = bars[i]
                b[1], b[2], b[3] = max(b[1], last), min(b[2], last), last
        return bars, last

    def _info(self, sym: str, items: list, ist: Any, last: float | None) -> dict:
        o = self.options()
        c = o.find_contract(sym) if o else None
        if c:
            name = f"{c['indexName']} {c['strike']:.0f} {c['type']}"
            pc = c["ltp"] - c["chg"] if c.get("ltp") is not None and c.get("chg") is not None else None
            return {"kind": "option", "label": name, "name": name, "pc": pc, **{k: c.get(k) for k in (
                "index", "strike", "type", "expiry", "spot", "lot", "ltp", "chgp", "oi", "oich", "poi", "iv",
                "delta", "theta", "bid", "ask", "vol", "tag")}}
        if ist is not None:
            return {"kind": "index", "label": ist.cfg["name"], "name": ist.cfg["name"], "ltp": ist.spot,
                    "pc": ist.pc, "chgp": ist.pct, "open": ist.open, "high": ist.high, "low": ist.low, "atr": ist.atr}
        if items:
            _, x = items[0]
            kind = "option" if x.st.industry == "Option" else "stock"
            return {"kind": kind, "label": x.st.symbol, "name": x.st.name, "sector": x.st.sector,
                    "industry": x.st.industry, "ltp": x.ltp, "pc": x.pc, "chgp": x.pct, "open": x.open,
                    "high": x.high, "low": x.low, "atr": x.atr, "lot": x.st.lot or None,
                    "tag": (x.oi or {}).get("tag")}
        name = sym.split(":", 1)[-1]
        return {"kind": "other", "label": name, "name": name, "ltp": last}

    def live_price(self, sym: str) -> float | None:
        """Latest price the app holds for a stock, option contract or index (no call)."""
        ist = self._index_state(sym)
        if ist is not None and ist.spot:
            return ist.spot
        o = self.options()
        c = o.find_contract(sym) if o else None
        if c and c.get("ltp"):
            return c["ltp"]
        for _, x in self._items(sym):
            if x.ltp:
                return x.ltp
        return None

    def _opt_levels(self, ist: Any) -> dict | None:
        """For an index chart: today's option walls, max pain and the expected move to expiry."""
        if ist is None or not ist.m:
            return None
        m, spot = ist.m, ist.spot
        em = m.get("straddle")
        return {"callWall": m.get("resistance"), "putWall": m.get("support"), "maxPain": m.get("maxPain"),
                "pcr": m.get("pcr"), "emHi": round(spot + em, 2) if spot and em else None,
                "emLo": round(spot - em, 2) if spot and em else None,
                "expiry": ist.near_exp.isoformat() if ist.near_exp else None}

    def _daily_for_levels(self, sym: str, day: date, rows: list[tuple], candles: list[list], res: str) -> list[tuple]:
        if rows:
            return [(date.fromisoformat(r[0]), r[1], r[2], r[3], r[4]) for r in rows]
        cached = self.cache.get((sym, "D"))
        if cached and cached["candles"]:
            return daily_from_intraday(cached["candles"])
        return daily_from_intraday(candles)      # options: earlier sessions in the loaded candles

    # ---- Fyers history, cached ------------------------------------------------------------------
    async def _fetch(self, sym: str, res: str) -> list[list]:
        to = last_session_day(now_ist())
        raw = await self.ctx.client.history(sym, res, to - timedelta(days=RES[res][1]), to, low=False)
        out = []
        for c in raw:
            if len(c) >= 5 and all(v is not None for v in c[1:5]):
                out.append([int(c[0]), float(c[1]), float(c[2]), float(c[3]), float(c[4]),
                            float(c[5] or 0) if len(c) > 5 else 0.0])
        out.sort(key=lambda r: r[0])
        return out

    async def _ensure(self, sym: str, res: str, live: bool) -> tuple[dict | None, str]:
        key = (sym, res)
        ttl = TTL_OPEN[res] if live else TTL_SHUT
        entry = self.cache.get(key)
        if entry and time.monotonic() - entry["t"] < ttl:
            return entry, ""
        fail = self.failed.get(key)
        if fail and time.monotonic() - fail[0] < RETRY_AFTER:
            return entry, fail[1]
        async with self.locks.setdefault(key, asyncio.Lock()):
            entry = self.cache.get(key)
            if entry and time.monotonic() - entry["t"] < ttl:
                return entry, ""
            try:
                candles = await asyncio.wait_for(self._fetch(sym, res), WAIT)
            except asyncio.TimeoutError:
                msg = f"Fyers is busy (the live screen uses most of the 40 calls a minute). {HAVE} Trying again shortly."
            except NotLoggedIn:
                msg = f"Log in to Fyers for the full chart. {HAVE}"
            except (RateLimited, BudgetExceeded) as exc:
                msg = f"{exc}. {HAVE}"
            except FyersError as exc:
                msg = f"Fyers: {exc}"
            else:
                entry = {"t": time.monotonic(), "wall": time.time(), "candles": candles}
                self.cache[key] = entry
                self.cache.move_to_end(key)
                while len(self.cache) > CACHE_MAX:
                    self.cache.popitem(last=False)
                self.failed.pop(key, None)
                return entry, "" if candles else "Fyers has no candles for this symbol in that range."
            self.failed[key] = (time.monotonic(), msg)
            log.info("chart %s %s: %s", sym, res, msg)
            return entry, msg

    # ---- assembling ---------------------------------------------------------------------------------
    @staticmethod
    def _bucket(bars: dict[int, list], day: date, mins: int, after: float) -> list[list]:
        """1-minute bars -> candles of `mins` minutes aligned to 09:15, skipping minutes a fetch covered."""
        start = int(session_start(day).timestamp())
        out: dict[int, list] = {}
        for i in sorted(bars):
            if start + 60 * (i + 1) <= after:
                continue
            b = start + (i // mins) * mins * 60
            o_, h, low, c, v = bars[i]
            if b in out:
                cell = out[b]
                cell[2], cell[3], cell[4], cell[5] = max(cell[2], h), min(cell[3], low), c, cell[5] + v
            else:
                out[b] = [b, o_, h, low, c, v]
        return [out[b] for b in sorted(out)]

    @staticmethod
    def _merge(candles: list[list], extra: list[list]) -> list[list]:
        """Fetched candles + newer local ones; a local candle in the last fetched slot extends it."""
        out = [list(c) for c in candles]
        for c in extra:
            if out and c[0] < out[-1][0]:
                continue
            if out and c[0] == out[-1][0]:
                last = out[-1]
                last[2], last[3], last[4], last[5] = max(last[2], c[2]), min(last[3], c[3]), c[4], last[5] + c[5]
            else:
                out.append(list(c))
        return out

    @staticmethod
    def _day_bar(day: date, bars: dict[int, list], items: list, ist: Any) -> list | None:
        o_ = h = low = c = None
        v = 0.0
        if bars:
            ks = sorted(bars)
            o_, c = bars[ks[0]][0], bars[ks[-1]][3]
            h, low = max(b[1] for b in bars.values()), min(b[2] for b in bars.values())
            v = sum(b[4] for b in bars.values())
        src = items[0][1] if items else None
        vals = (src.open, src.high, src.low, src.ltp, src.vol) if src is not None else \
            (ist.open, ist.high, ist.low, ist.spot, None) if ist is not None else (None,) * 5
        if vals[3] is not None:
            o_ = vals[0] or o_
            h = max(x for x in (h, vals[1], vals[3]) if x is not None)
            low = min(x for x in (low, vals[2], vals[3]) if x is not None)
            c = vals[3]
            v = vals[4] or v
        if c is None:
            return None
        return [int(datetime.combine(day, datetime.min.time(), IST).timestamp()), o_ or c, h or c, low or c, c, v]

    async def payload(self, sym: str | None, view: str | None, s: str | None, res: str, local_only: bool
                      ) -> dict | None:
        res = "D" if res.upper() == "D" else res
        fy = self.resolve(sym, view, s)
        if fy is None or res not in RES:
            return None
        now = now_ist()
        items = self._items(fy)
        ist = self._index_state(fy)
        o = self.options()
        day = items[0][0].day if items else (o.day if o is not None and o.day else last_session_day(now))
        live = phase(now) == "open" and day == now.date()
        stored = await asyncio.to_thread(self.ctx.store.candles_of, fy, day)
        bars, last = self._local(fy, items, ist, stored, day, live)
        info = self._info(fy, items, ist, last)

        note = ""
        entry = self.cache.get((fy, res))
        rows: list[tuple] = []
        if res == "D" or not local_only:   # stocks and indices: the daily bars the app keeps, no call needed
            rows = await asyncio.to_thread(self.ctx.store.daily_before, fy, day + timedelta(days=1), 260)
        if not local_only and (res != "D" or len(rows) < 120):
            entry, note = await self._ensure(fy, res, live)
        candles: list[list] = entry["candles"] if entry else []
        source = "fyers" if entry else "local"
        if res == "D":
            if not entry or len(rows) >= 120:
                if rows:
                    candles = [[int(datetime.combine(date.fromisoformat(r[0]), datetime.min.time(), IST).timestamp()),
                                *r[1:5], r[5] or 0.0] for r in rows]
                    source, entry = "stored", None
            bar = self._day_bar(day, bars, items, ist)
            if bar is not None:
                if candles and _day_of(candles[-1][0]) == day:
                    t0, o0, h0, l0, _, v0 = candles[-1]
                    candles = [*candles[:-1], [t0, o0, max(h0, bar[2]), min(l0, bar[3]), bar[4], max(v0, bar[5])]]
                elif not candles or _day_of(candles[-1][0]) < day:
                    candles = candles + [bar]
        else:
            candles = self._merge(candles, self._bucket(bars, day, RES[res][0], entry["wall"] if entry else 0))
        if not candles:
            source = "none"
        extra: dict = {}
        if not local_only:          # the full chart: price-action reading and reference levels
            candles = candles[-1500:]
            extra["analysis"] = await asyncio.to_thread(analyze, candles, res) if len(candles) >= 20 else {}
            extra["ref"] = ref_levels(self._daily_for_levels(fy, day, rows, candles, res), day,
                                      bars if res != "D" else None)
            if info.get("kind") == "index":
                extra["opt"] = self._opt_levels(ist)
            elif info.get("kind") == "stock" and items:
                extra["ref"]["atrD"] = round(items[0][1].atr, 2) if items[0][1].atr else None
            if info.get("kind") == "index" and ist is not None and ist.atr:
                extra["ref"]["atrD"] = round(ist.atr, 2)
        return {
            **extra,
            "sym": fy, "res": res, "day": day.isoformat(), "live": live, "source": source, "note": note,
            "fetchedAt": datetime.fromtimestamp(entry["wall"], IST).strftime("%H:%M:%S") if entry else None,
            "info": info,
            "candles": [[c[0], round(c[1], 2), round(c[2], 2), round(c[3], 2), round(c[4], 2), int(c[5] or 0)]
                        for c in candles[-1500:]],
        }

"""Data runners. Exactly one runs at a time and owns the Engine the browser sees.

LiveRunner   - Fyers quotes polled at every minute close (free plan design), OI for board stocks,
               backfill after a late start, last session shown when the market is closed.
ReplayRunner - any past day from 1-minute candles (downloaded once, then cached).
DemoRunner   - simulated prices, so the screen works before Fyers keys are added.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import random
import time
from statistics import fmean
from datetime import date, timedelta

from .clock import (SESSION_MINUTES, label, last_session_day, minute_index, now_ist, phase,
                    prev_trading_day)
from .context import Ctx
from .engine import Engine
from .fyers.client import BudgetExceeded, FyersError, NotLoggedIn, RateLimited
from .history import DAILY_LOOKBACK, atr_map, ensure_candles, prev_close_map, sync_daily, wilder_atr
from .universe import BENCHMARK, Stock, benchmark_stock, build_universe, offline_universe

log = logging.getLogger("runner")


def candles_by_minute(candles: dict[str, list[tuple]], eng: Engine) -> dict[int, dict[str, tuple]]:
    out: dict[int, dict[str, tuple]] = {}
    for eq, rows in candles.items():
        x = eng.by_eq.get(eq)
        if x is None:
            continue
        for row in rows:
            out.setdefault(row[0], {})[x.st.symbol] = row
    return out


def feed_minute(eng: Engine, p: int, by_min: dict[int, dict[str, tuple]], acc: dict[str, dict]) -> None:
    """Feed minute point p from 1-minute candles (the candle that started at p-1)."""
    rows = by_min.get(p - 1, {})
    quotes: dict[str, dict] = {}
    cmap: dict[str, tuple] = {}
    for x in eng.items:
        sym = x.st.symbol
        a = acc.get(sym)
        if a is None:
            a = acc[sym] = {"open": None, "high": None, "low": None, "vol": 0.0, "last": None}
        row = rows.get(sym)
        if row is not None:
            _, o, h, low, c, v = row
            if a["open"] is None:
                a["open"] = o
            a["high"] = h if a["high"] is None else max(a["high"], h)
            a["low"] = low if a["low"] is None else min(a["low"], low)
            a["vol"] += v or 0
            a["last"] = c
            cmap[sym] = (o, h, low, c, v or 0)
        if a["last"] is None:
            continue
        quotes[sym] = {"ltp": a["last"], "open": a["open"], "high": a["high"], "low": a["low"], "vol": a["vol"]}
    eng.apply(p, quotes, cmap)


class Runner:
    kind = "base"

    def __init__(self, ctx: Ctx):
        self.ctx = ctx
        self.engine: Engine | None = None
        self._last_meta = 0.0

    async def run(self) -> None:
        raise NotImplementedError

    async def run_safe(self) -> None:
        try:
            await self.run()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.exception("%s runner failed", self.kind)
            if self.engine is None:
                self.engine = Engine([], now_ist().date(), self.kind)
            self.engine.note = f"Error: {exc}"
            self.engine.progress = None
            await self.push_meta()

    async def push_tick(self) -> None:
        if self.engine:
            await self.ctx.hub.broadcast(self.engine.tick())
            if self.ctx.views is not None:
                await self.ctx.views.after_tick()

    async def push_reload(self) -> None:
        await self.ctx.hub.broadcast({"type": "reload"})

    async def push_meta(self) -> None:
        if self.engine:
            await self.ctx.hub.broadcast(self.engine.meta())

    def progress_cb(self):
        def cb(what: str, done: int, total: int) -> None:
            if self.engine is not None:
                self.engine.progress = {"label": what, "done": done, "total": total}
            now = time.monotonic()
            if done == total or now - self._last_meta > 1.5:
                self._last_meta = now
                asyncio.get_running_loop().create_task(self.push_meta())
        return cb

    def _universe(self, day: date) -> list[Stock]:
        return build_universe(day)


# --------------------------------------------------------------------------- live
class LiveRunner(Runner):
    kind = "live"

    def __init__(self, ctx: Ctx):
        super().__init__(ctx)
        self.prepared: date | None = None
        self.eod_done: date | None = None
        self.closed_loaded = False
        self.final_done: date | None = None
        self.was_logged_in = ctx.auth.valid()
        self._bg: set[asyncio.Task] = set()

    def _spawn(self, coro) -> None:
        task = asyncio.create_task(coro)
        self._bg.add(task)
        task.add_done_callback(self._bg.discard)

    async def run(self) -> None:
        oi_task = asyncio.create_task(self._oi_loop())
        try:
            while True:
                now = now_ist()
                ph = phase(now)
                logged_in = self.ctx.auth.valid()
                if logged_in and not self.was_logged_in:
                    self.closed_loaded = False          # fetch the last session now that we can
                self.was_logged_in = logged_in
                if not logged_in:
                    await self._closed_view("Fyers login needed — click LOGIN (top right). "
                                            "The token expires every day at 06:30.", allow_fetch=False)
                    await asyncio.sleep(3)
                    continue

                eng = self.engine
                session_done = (eng is not None and eng.live and eng.day == now.date()
                                and eng.minute >= SESSION_MINUTES)
                if ph != "open" or session_done:
                    if ph == "pre" and self.prepared != now.date():
                        await self._prepare(now.date())
                    if eng is not None and eng.live and eng.day == now.date() and self.eod_done != eng.day:
                        if ph == "post" or session_done:
                            self._end_of_day()
                    notes = {
                        "pre": "Pre-open — the live board starts at 09:15",
                        "post": "Market closed",
                        "weekend": "Weekend — showing the last session",
                        "holiday": "Market holiday — showing the last session",
                        "open": "Session complete",
                    }
                    await self._closed_view(notes[ph], allow_fetch=True)
                    await self._finalize()
                    await asyncio.sleep(15)
                    continue

                if eng is None or not eng.live or eng.day != now.date():
                    await self._start_day(now.date())
                    await self._poll(minute_index(now_ist()))

                now = now_ist()
                nxt = now.replace(second=0, microsecond=0) + timedelta(minutes=1, seconds=1.2)
                await asyncio.sleep(max(0.0, (nxt - now).total_seconds()))
                if self.ctx.auth.valid():
                    await self._poll(minute_index(now_ist()))
        finally:
            oi_task.cancel()
            for task in list(self._bg):
                task.cancel()

    async def _finalize(self) -> None:
        """After the close, official closing prices (fixed by the closing session after 15:30) replace the
        last traded prices, so % changes and index contributions match what brokers show. 5 quote calls,
        once per session; kept in the kv store across restarts."""
        eng, store = self.engine, self.ctx.store
        if eng is None or eng.phase != "closed" or self.final_done == eng.day:
            return
        now = now_ist()
        if eng.day == now.date() and (now.hour, now.minute) < (15, 50):
            return
        key = f"final:{eng.day.isoformat()}"
        raw = store.kv_get(key)
        if raw:
            data = json.loads(raw)
        elif eng.day == last_session_day(now) and self.ctx.auth.valid():
            try:
                q = await self.ctx.client.quotes([x.st.eq for x in eng.items] + [BENCHMARK])
            except FyersError as exc:
                log.warning("Closing quotes: %s", exc)
                return
            data = {eq: [v.get("lp"), v.get("prev_close_price"), v.get("open_price"), v.get("high_price"),
                         v.get("low_price")] for eq, v in q.items()}
            store.kv_set(key, json.dumps(data))
        else:
            return
        for eq, (lp, pcv, o, h, low) in data.items():
            if eq == BENCHMARK:
                eng.index = {"name": "NIFTY 50", "ltp": lp, "pct": round((lp / pcv - 1) * 100, 2) if lp and pcv else None,
                             "o": o, "h": h, "l": low, "pc": pcv, "atr": eng.index_atr}
                continue
            x = eng.by_eq.get(eq)
            if x is not None and lp:
                x.ltp = lp
                if pcv:
                    x.pc = pcv
        eng.recompute()
        if eng.day == now.date():                 # today's daily bar gets the official close
            for x in eng.items:
                if x.ltp and x.open:
                    store.put_daily(x.st.eq, [(eng.day, x.open, x.high, x.low, x.ltp, x.vol or 0)])
        if self.ctx.views is not None:
            await self.ctx.views.bse_closes(eng.day, fetch=eng.day == last_session_day(now) and self.ctx.auth.valid())
        self.final_done = eng.day
        log.info("Official closing prices applied for %s", eng.day)
        await self.push_reload()

    # ---- closed market / no login: show the last session -------------------
    async def _closed_view(self, note: str, allow_fetch: bool) -> None:
        eng = self.engine
        if not (eng is not None and eng.live) and not self.closed_loaded:
            await self._load_last_session(allow_fetch)
            eng = self.engine
        if eng is not None and (eng.note != note or eng.phase != "closed"):
            if not eng.note.startswith("Could not"):
                eng.note = note
            eng.phase = "closed"
            await self.push_meta()

    def _restore_points(self, eng: Engine, d: date) -> int | None:
        by_i: dict[int, dict[str, dict]] = {}
        for i, sym, ltp, o, h, low, pc, vol in self.ctx.store.points(d):
            by_i.setdefault(i, {})[sym] = {"ltp": ltp, "open": o, "high": h, "low": low, "pc": pc, "vol": vol}
        for i in sorted(by_i):
            eng.apply(i, by_i[i])
        return min(by_i) if by_i else None

    def _fill_stored_candles(self, eng: Engine, d: date) -> int:
        """Fill the engine from stored 1-minute candles; returns how many stocks had some."""
        cand = self.ctx.store.candles(d)
        for eq, rows in cand.items():
            x = eng.by_eq.get(eq)
            if x is not None:
                eng.fill_candles(x.st.symbol, rows)
        eng.recompute()
        return len(cand)

    @staticmethod
    def _stocks_with_gaps(eng: Engine, upto: int) -> list[Stock]:
        """Stocks missing more than 5 of today's minutes 1..upto (app was off, or started late)."""
        return [x.st for x in eng.items if sum(1 for i in range(1, upto + 1) if x.ltpp[i] is None) > 5]

    async def _load_last_session(self, allow_fetch: bool) -> None:
        ctx, s = self.ctx, self.ctx.settings
        stocks = await asyncio.to_thread(self._universe, now_ist().date())
        polled = ctx.store.last_points_date()
        d = polled or last_session_day(now_ist())
        if d == now_ist().date() and phase(now_ist()) == "open" and not polled:
            d = prev_trading_day(d)
        eng = Engine(stocks, d, "live", s.board_size)
        eng.phase = "closed"
        self.engine = eng
        if polled:
            eng.set_inputs(atr_map(ctx.store, stocks, d, s.atr_days), prev_close_map(ctx.store, stocks, d))
            self._restore_points(eng, d)
            self._fill_stored_candles(eng, d)
            self.closed_loaded = True
        elif ctx.store.candles(d) or (allow_fetch and ctx.auth.valid()):
            eng.note = f"Loading the last session ({d:%d %b})…"
            await self.push_reload()
            try:
                await sync_daily(ctx.client, ctx.store, stocks, prev_trading_day(d), progress=self.progress_cb())
                await ensure_candles(ctx.client, ctx.store, stocks, d, progress=self.progress_cb())
                eng.note = ""
            except FyersError as exc:
                eng.note = f"Could not load the last session: {exc}"
            eng.set_inputs(atr_map(ctx.store, stocks, d, s.atr_days), prev_close_map(ctx.store, stocks, d))
            by_min = candles_by_minute(ctx.store.candles(d), eng)
            acc: dict[str, dict] = {}
            for p in range(1, SESSION_MINUTES + 1):
                feed_minute(eng, p, by_min, acc)
            eng.progress = None
        self.closed_loaded = True      # retried automatically after the next successful login
        await self.push_reload()

    # ---- trading day -------------------------------------------------------
    async def _prepare(self, today: date) -> None:
        stocks = await asyncio.to_thread(self._universe, today)
        try:
            await sync_daily(self.ctx.client, self.ctx.store, stocks + [benchmark_stock()],
                             prev_trading_day(today), progress=self.progress_cb())
        except FyersError as exc:
            log.warning("Daily sync failed: %s", exc)
        if self.engine:
            self.engine.progress = None
        self.prepared = today

    async def _start_day(self, today: date) -> None:
        ctx, s = self.ctx, self.ctx.settings
        stocks = await asyncio.to_thread(self._universe, today)
        eng = Engine(stocks, today, "live", s.board_size, atrs=atr_map(ctx.store, stocks, today, s.atr_days))
        eng.live = True
        eng.phase = "open"
        self._restore_points(eng, today)
        self._fill_stored_candles(eng, today)
        eng.index_atr = wilder_atr(ctx.store.daily_before(BENCHMARK, today, s.atr_days * 4), s.atr_days)
        self.engine = eng
        self.closed_loaded = False
        prev_d = prev_trading_day(today)
        prev, oldest = prev_d.isoformat(), (prev_d - timedelta(days=DAILY_LOOKBACK - 10)).isoformat()
        eqs = [x.st.eq for x in eng.items] + [BENCHMARK]
        if any((ctx.store.kv_get(f"dto:{eq}") or "") < prev or (ctx.store.kv_get(f"dfrom:{eq}") or "9") > oldest
               for eq in eqs):
            self._spawn(self._sync_daily_bg(stocks, today))     # daily bars behind -> ATR would be stale
        now_i = min(minute_index(now_ist()), SESSION_MINUTES)
        gaps = self._stocks_with_gaps(eng, now_i - 1) if now_i > 3 else []
        if gaps:
            self._spawn(self._backfill(today, gaps))    # only the stocks with holes, whole day each
        await self.push_reload()

    async def _sync_daily_bg(self, stocks: list[Stock], today: date) -> None:
        ctx, eng = self.ctx, self.engine
        last_push = [time.monotonic()]

        def got(st: Stock) -> None:
            # Put each stock on the screen as soon as its ATR is known, instead of after all 218.
            if eng is None or eng is not self.engine:
                return
            bars = ctx.store.daily_before(st.eq, today, ctx.settings.atr_days * 4)
            if st.eq == BENCHMARK:
                eng.index_atr = wilder_atr(bars, ctx.settings.atr_days)
                return
            x = eng.by_sym.get(st.symbol)
            if x is None:
                return
            x.atr = wilder_atr(bars, ctx.settings.atr_days) or x.atr
            if not x.pc and bars:
                x.pc = bars[-1][4]
            if time.monotonic() - last_push[0] > 15:
                last_push[0] = time.monotonic()
                eng.recompute()
                asyncio.get_running_loop().create_task(self.push_reload())

        try:
            await sync_daily(ctx.client, ctx.store, stocks + [benchmark_stock()], prev_trading_day(today),
                             progress=self.progress_cb(), on_stock=got)
        except FyersError as exc:
            log.warning("Daily sync failed: %s", exc)
        if eng is self.engine and eng is not None:
            eng.set_inputs(atr_map(ctx.store, stocks, today, ctx.settings.atr_days), {})
            eng.progress = None
            await self.push_reload()

    async def _backfill(self, today: date, stocks: list[Stock]) -> None:
        ctx, eng = self.ctx, self.engine
        if eng is None:
            return
        last_push = [time.monotonic()]

        def got(st: Stock, rows: list[tuple]) -> None:
            # Draw each stock's morning as soon as its candles arrive.
            if eng is not self.engine:
                return
            eng.fill_candles(st.symbol, rows)
            if time.monotonic() - last_push[0] > 15:
                last_push[0] = time.monotonic()
                eng.recompute()
                asyncio.get_running_loop().create_task(self.push_reload())

        try:
            await ensure_candles(ctx.client, ctx.store, stocks, today,
                                 progress=self.progress_cb(), refresh=True, on_stock=got)
        except FyersError as exc:
            eng.note = f"Backfill stopped: {exc}"
        if eng is self.engine:
            self._fill_stored_candles(eng, today)
            eng.progress = None
            await self.push_reload()

    async def _poll(self, i: int) -> None:
        eng, ctx = self.engine, self.ctx
        if eng is None:
            return
        try:
            raw = await ctx.client.quotes([x.st.eq for x in eng.items] + [BENCHMARK])
        except NotLoggedIn:
            eng.note = "Fyers session expired — click LOGIN"
            await self.push_meta()
            return
        except FyersError as exc:
            eng.note = f"Quote error: {exc}"
            await self.push_meta()
            return
        quotes: dict[str, dict] = {}
        rows = []
        for eq, v in raw.items():
            if eq == BENCHMARK:
                eng.index = {"name": "NIFTY 50", "ltp": v.get("lp"), "pct": v.get("chp"),
                             "o": v.get("open_price"), "h": v.get("high_price"), "l": v.get("low_price"),
                             "pc": v.get("prev_close_price"), "atr": eng.index_atr}
                continue
            x = eng.by_eq.get(eq)
            if x is None:
                continue
            q = {"ltp": v.get("lp"), "open": v.get("open_price"), "high": v.get("high_price"),
                 "low": v.get("low_price"), "pc": v.get("prev_close_price"), "vol": v.get("volume")}
            quotes[x.st.symbol] = q
            rows.append((x.st.symbol, q["ltp"], q["open"], q["high"], q["low"], q["pc"], q["vol"]))
        eng.apply(i, quotes)
        if eng.note.startswith(("Quote error", "Fyers session")):
            eng.note = ""
        ctx.store.put_points(eng.day, i, rows)
        await self.push_tick()

    def _end_of_day(self) -> None:
        eng, store = self.engine, self.ctx.store
        d = eng.day
        for x in eng.items:
            if x.ltp and x.open:
                store.put_daily(x.st.eq, [(d, x.open, x.high, x.low, x.ltp, x.vol or 0)])
                dto = store.kv_get(f"dto:{x.st.eq}")
                if dto and dto >= prev_trading_day(d).isoformat():
                    store.kv_set(f"dto:{x.st.eq}", d.isoformat())
        self.eod_done = d
        log.info("End of day saved for %s", d)

    async def _oi_loop(self) -> None:
        while True:
            try:
                eng = self.engine
                if eng is not None and eng.live and phase(now_ist()) == "open" and self.ctx.auth.valid() \
                        and (eng.boards["bull"] or eng.boards["bear"]):
                    done = 0
                    for sym in list(eng.boards["bull"]) + list(eng.boards["bear"]):
                        x = eng.by_sym.get(sym)
                        if x is None or not x.st.fut:
                            continue
                        try:
                            depth = await self.ctx.client.depth(x.st.fut)
                        except (BudgetExceeded, RateLimited, NotLoggedIn) as exc:
                            log.warning("OI round stopped: %s", exc)
                            break
                        except FyersError as exc:
                            log.warning("OI %s: %s", x.st.fut, exc)
                            continue
                        if self.engine is eng:
                            eng.set_oi(sym, depth, eng.minute)
                            done += 1
                    if done and self.engine is eng:
                        await self.push_tick()
                    await asyncio.sleep(self.ctx.settings.oi_every_min * 60)
                    continue
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("OI loop error")
            await asyncio.sleep(30)


# --------------------------------------------------------------------------- replay
class ReplayRunner(Runner):
    kind = "replay"

    def __init__(self, ctx: Ctx, day: date, until: int = SESSION_MINUTES, speed: float = 0.0):
        super().__init__(ctx)
        self.day, self.until, self.speed = day, until, speed

    async def run(self) -> None:
        ctx, s = self.ctx, self.ctx.settings
        stocks = await asyncio.to_thread(self._universe, now_ist().date())
        eng = Engine(stocks, self.day, "replay", s.board_size)
        eng.phase = "replay"
        eng.note = f"Loading {self.day:%d %b %Y}…"
        self.engine = eng
        await self.push_reload()
        msg = ""
        try:
            await sync_daily(ctx.client, ctx.store, stocks, prev_trading_day(self.day),
                             need_from=self.day - timedelta(days=120), progress=self.progress_cb())
            await ensure_candles(ctx.client, ctx.store, stocks, self.day, progress=self.progress_cb())
        except NotLoggedIn:
            msg = "Replay needs a Fyers login the first time (the data is cached after that)."
        except FyersError as exc:
            msg = f"Replay data incomplete: {exc}"
        eng.set_inputs(atr_map(ctx.store, stocks, self.day, s.atr_days), prev_close_map(ctx.store, stocks, self.day))
        by_min = candles_by_minute(ctx.store.candles(self.day), eng)
        eng.progress = None
        if not by_min:
            eng.note = msg or f"No data for {self.day:%d %b %Y}"
            await self.push_reload()
            return
        eng.note = msg
        acc: dict[str, dict] = {}
        animate = self.speed > 0
        if animate:
            await self.push_reload()
        for p in range(1, self.until + 1):
            feed_minute(eng, p, by_min, acc)
            if animate:
                await self.push_tick()
                await asyncio.sleep(60.0 / self.speed)
        eng.note = msg or f"Replay · {self.day:%d %b %Y} · up to {label(self.until)}"
        await self.push_reload()


# --------------------------------------------------------------------------- demo
def _tick(price: float) -> float:
    return max(0.05, round(round(price / 0.05) * 0.05, 2))


def simulate(stocks: list[Stock], rng: random.Random):
    """Correlated random walks in ATR units: market + sector + own drift + noise."""
    n = SESSION_MINUTES
    sectors = sorted({s.sector for s in stocks})

    def walk(drift: float, vol: float) -> list[float]:
        x, out = 0.0, [0.0]
        for _ in range(n):
            x += drift + rng.gauss(0, vol)
            out.append(x)
        return out

    # Typical F&O day: most stocks end within about +/-1.5 ATR of their open.
    market = walk(rng.gauss(0.0006, 0.0012), 0.012)
    sector_paths = {k: walk(rng.gauss(0, 0.0011), 0.009) for k in sectors}
    atrs, pcs, candles = {}, {}, {}
    for s in stocks:
        pc = round(math.exp(rng.gauss(6.7, 0.9)), 1)
        atr = pc * rng.uniform(0.014, 0.03)
        op = _tick(pc + rng.gauss(0, 0.18) * atr)
        beta, drift = rng.uniform(0.6, 1.3), rng.gauss(0, 0.0016)
        noise, base_vol = rng.uniform(0.016, 0.028), rng.uniform(2e3, 6e4)
        sp = sector_paths[s.sector]
        x, prev, rows = 0.0, op, []
        for i in range(n):
            x += beta * (market[i + 1] - market[i]) + (sp[i + 1] - sp[i]) + drift + rng.gauss(0, noise)
            c = _tick(op + x * atr)
            hi = _tick(max(prev, c) + abs(rng.gauss(0, 0.02)) * atr)
            lo = _tick(min(prev, c) - abs(rng.gauss(0, 0.02)) * atr)
            shape = 2.2 if i < 20 else 1.5 if i > 350 else 1.0
            rows.append((i, prev, hi, lo, c, round(base_vol * shape * rng.lognormvariate(0, 0.5))))
            prev = c
        atrs[s.symbol], pcs[s.symbol], candles[s.symbol] = atr, pc, rows
    return atrs, pcs, candles


class DemoRunner(Runner):
    kind = "demo"

    def __init__(self, ctx: Ctx, step_seconds: float = 2.0, start_minute: int = 152):
        super().__init__(ctx)
        self.step, self.start = step_seconds, start_minute

    async def run(self) -> None:
        try:
            stocks = await asyncio.to_thread(self._universe, now_ist().date())
        except Exception as exc:
            log.warning("Symbol masters unavailable (%s); demo uses sectors.csv", exc)
            stocks = offline_universe()
        seed = int(now_ist().strftime("%Y%m%d"))
        while True:
            rng = random.Random(seed)
            atrs, pcs, cand = simulate(stocks, rng)
            eng = Engine(stocks, now_ist().date(), "demo", self.ctx.settings.board_size, atrs=atrs, prev_closes=pcs)
            eng.phase = "demo"
            eng.note = "DEMO — simulated prices. Add your Fyers keys to .env and restart for live data."
            idx = {"name": "NIFTY 50", "ltp": None, "pct": None, "o": None, "h": None, "l": None,
                   "pc": 26000.0, "atr": 230.0}
            eng.index = idx
            self.engine = eng
            by_min: dict[int, dict[str, tuple]] = {}
            for sym, rows in cand.items():
                for row in rows:
                    by_min.setdefault(row[0], {})[sym] = row
            acc: dict[str, dict] = {}
            for p in range(1, SESSION_MINUTES + 1):
                feed_minute(eng, p, by_min, acc)
                self._fake_index(eng, idx)
                if p % 10 == 0 or p == self.start:
                    self._fake_oi(eng, rng, p)
                if p == self.start:
                    await self.push_reload()
                elif p > self.start:
                    await self.push_tick()
                    await asyncio.sleep(self.step)
            await asyncio.sleep(10)
            seed += 1

    @staticmethod
    def _fake_index(eng: Engine, idx: dict) -> None:
        """Demo NIFTY: the average stock move applied to a fixed previous close."""
        pcts = [x.pct for x in eng.items if x.pct is not None]
        if not pcts:
            return
        ltp = idx["pc"] * (1 + fmean(pcts) / 100)
        idx["o"] = idx["o"] or ltp
        idx["h"] = max(idx["h"] or ltp, ltp)
        idx["l"] = min(idx["l"] or ltp, ltp)
        idx["ltp"], idx["pct"] = round(ltp, 2), round((ltp / idx["pc"] - 1) * 100, 2)

    @staticmethod
    def _fake_oi(eng: Engine, rng: random.Random, p: int) -> None:
        for sym in eng.boards["bull"] + eng.boards["bear"]:
            x = eng.by_sym[sym]
            bias = 3.0 if eng.rk.get(x.st.symbol, ("",))[0] == "bull" else 2.0
            eng.set_oi(sym, {"oipercent": rng.gauss(bias, 6.0), "chp": (x.pct or 0.0) + rng.gauss(0, 0.3)}, p)

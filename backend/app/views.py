"""Extra X-Ray views beside the F&O-stock view, all drawn by the same screen:

* nifty50 / sensex30 — the index's own stocks. They share the stock view's live prices (no extra API
  calls) and carry each stock's index weight and its contribution to the index in points.
  Membership comes from data/index_members.json; weights are estimated from prices: within one day
  index % change = sum(weight_i x stock_i % change) with the weights fixed at yesterday's close, so a
  non-negative least-squares fit over the day's minutes recovers them. Daily estimates are averaged.
* niftyopt / sensexopt — the index's option contracts (ATM at the open +- 15 strikes, calls and puts
  of the nearest expiry). Fed by the options service's one-call-per-minute chain poll; the day's
  minutes before the app started come from 1-minute candles (cached in SQLite).
  Strength = premium change since the open / max(open premium, 2% of the index ATR).
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import date
from statistics import median
from typing import Any, Callable

import numpy as np
from scipy.optimize import nnls

from .clock import SESSION_MINUTES, candle_index
from .config import DATA_DIR
from .context import Ctx
from .engine import Engine, Item
from .fyers.client import BudgetExceeded, FyersError, NotLoggedIn
from .universe import Stock

log = logging.getLogger("views")

INDEX_VIEWS = {"nifty50": "NIFTY", "sensex30": "SENSEX"}
OPTION_VIEWS = {"niftyopt": "NIFTY", "sensexopt": "SENSEX"}
TITLES = {"stocks": "F&O STOCKS", "nifty50": "NIFTY 50 STOCKS", "sensex30": "SENSEX 30 STOCKS",
          "niftyopt": "NIFTY OPTIONS", "sensexopt": "SENSEX OPTIONS"}
MEMBERS_FILE = DATA_DIR / "index_members.json"
WEIGHT_DAYS = 5          # average the weight estimates of the last 5 sessions
WEIGHT_EVERY = 900       # re-estimate today's weights every 15 minutes
MIN_MINUTES = 30
OPT_STRIKES = 15


NIFTY50_CSV = "https://www.niftyindices.com/IndexConstituent/ind_nifty50list.csv"


def members(key: str, day: date | None = None, official: list[str] | None = None) -> list[str]:
    """Members on `day`: the official list if we have one, else data/index_members.json with its dated changes."""
    try:
        data = json.loads(MEMBERS_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        data = {}
    except (ValueError, OSError) as exc:
        log.warning("index_members.json: %s", exc)
        data = {}
    if official:
        return list(official)
    out = [str(s) for s in data.get(key) or []]
    for ch in sorted(data.get("changes") or [], key=lambda c: c.get("from", "")):
        if ch.get("index") == key and day is not None and ch.get("from", "9999") <= day.isoformat():
            out = [s for s in out if s not in (ch.get("remove") or [])]
            out += [s for s in ch.get("add") or [] if s not in out]
    return out


def fetch_nifty50() -> list[str]:
    import csv
    import io

    import httpx
    r = httpx.get(NIFTY50_CSV, timeout=30, follow_redirects=True,
                  headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                                         "(KHTML, like Gecko) Chrome/131.0 Safari/537.36"})
    r.raise_for_status()
    syms = [row["Symbol"].strip() for row in csv.DictReader(io.StringIO(r.text)) if row.get("Symbol")]
    if not 45 <= len(syms) <= 55:
        raise ValueError(f"unexpected NIFTY 50 file ({len(syms)} rows)")
    return syms


def estimate_weights(items: list[Item], idx_path: list, idx_pc: float | None, upto: int) -> tuple[dict, float] | None:
    """Index weights (%) of `items` from one day's minutes; returns (weights, R^2) or None if too few minutes."""
    if not items or not idx_pc:
        return None
    last: list[float | None] = [None] * len(items)
    A, b = [], []
    for i in range(1, min(upto, len(idx_path) - 1) + 1):
        for k, x in enumerate(items):
            p = x.pct_at(i)
            if p is not None:
                last[k] = p
        v = idx_path[i]
        if v is None or any(p is None for p in last):
            continue
        A.append(list(last))
        b.append((v / idx_pc - 1.0) * 100.0)
    if len(b) < MIN_MINUTES:
        return None
    a, y = np.array(A, dtype=float), np.array(b, dtype=float)
    lam = max(0.05, float(np.abs(y).mean()) * 5.0)            # soft "weights add up to 100%"
    w, _ = nnls(np.vstack([a, lam * np.ones(len(items))]), np.append(y, lam), maxiter=5000)
    if w.sum() <= 0:
        return None
    fit = a @ w
    ss = float(((y - y.mean()) ** 2).sum())
    r2 = 1.0 - float(((y - fit) ** 2).sum()) / ss if ss > 0 else 0.0
    return {x.st.symbol: 100.0 * float(w[k]) / float(w.sum()) for k, x in enumerate(items)}, r2


# ---------------------------------------------------------------------------- option contracts
class OptionXray:
    """The option contracts of one index as an X-Ray view."""

    def __init__(self, ctx: Ctx, key: str, view: str):
        self.ctx, self.key, self.view = ctx, key, view
        self.engine: Engine | None = None
        self.meta: dict[str, tuple[float, str]] = {}      # contract name -> (strike, CE/PE)
        self.step = 50.0
        self.spot: float | None = None
        self.min_ref = 1.0
        self.task: asyncio.Task | None = None

    def group(self, x: Item) -> str:
        k, typ = self.meta[x.st.symbol]
        side = "CALLS" if typ == "CE" else "PUTS"
        if not self.spot:
            return f"{side} ATM"
        d = (k - self.spot) / self.step * (1 if typ == "CE" else -1)       # > 0: out of the money
        if d < -1.5:
            return f"{side} ITM"
        if d <= 1.5:
            return f"{side} ATM"
        if d <= 6.5:
            return f"{side} OTM"
        return f"{side} FAR OTM"

    def build(self, day: date, mode: str, s: Any, rows: dict, lot: int | None) -> None:
        strikes = sorted(rows)
        diffs = [b - a for a, b in zip(strikes, strikes[1:]) if b > a]
        self.step = median(diffs) if diffs else 50.0
        ref = s.open or s.spot
        atm = min(strikes, key=lambda k: abs(k - ref))
        stocks, pcs = [], {}
        self.meta = {}
        for k in strikes:
            if abs(k - atm) > OPT_STRIKES * self.step + 1e-6:
                continue
            for typ in ("CE", "PE"):
                r = rows[k].get(typ)
                if not r or not r.get("sym"):
                    continue
                name = f"{k:.0f} {typ}"
                self.meta[name] = (k, typ)
                stocks.append(Stock(name, r["sym"], None, None, f"{s.cfg['name']} {name}", typ, "Option", lot or 0))
                if r.get("ltp") is not None and r.get("chg") is not None:
                    pcs[name] = r["ltp"] - r["chg"]
        self.min_ref = max(1.0, 0.02 * (s.atr or 0.0))
        self.engine = Engine(stocks, day, mode, board_size=20, prev_closes=pcs, view=self.view,
                             title=TITLES[self.view], group_fn=self.group)
        self.spot = s.spot

    def _ref(self, x: Item) -> None:
        if x.open:
            x.atr = max(x.open, self.min_ref)
            x.binw = None

    def update(self, i: int, s: Any, rows: dict, live: bool, phase_: str, index: dict) -> None:
        e = self.engine
        if e is None:
            return
        self.spot = s.spot
        e.index, e.phase, e.live = index, phase_, live
        if live:
            quotes = {}
            for name, (k, typ) in self.meta.items():
                r = (rows.get(k) or {}).get(typ)
                if r and r.get("ltp"):
                    pc = r["ltp"] - r["chg"] if r.get("chg") is not None else None
                    quotes[name] = {"ltp": r["ltp"], "pc": pc, "vol": r.get("vol")}
            e.apply(i, quotes)
            for x in e.items:
                if x.atr is None:
                    self._ref(x)
        for name, (k, typ) in self.meta.items():          # build-up tags from today's OI change
            r = (rows.get(k) or {}).get(typ)
            if r and r.get("oi") and r.get("poi"):
                e.set_oi(name, {"oi": r["oi"], "pdoi": r["poi"], "chp": r.get("chgp")}, min(i, SESSION_MINUTES))
        e.recompute()

    def fill(self, x: Item, rows: list[tuple]) -> None:
        e = self.engine
        if rows[0][0] == 0:
            x.open = None            # the first candle's open is the real open, not our first poll
        e.fill_candles(x.st.symbol, rows)
        self._ref(x)

    async def backfill(self, day: date, upto: int, on_done: Callable[[], Any]) -> None:
        """Minute candles for every contract (one call each, cached); live polls fill the rest."""
        e, store, client = self.engine, self.ctx.store, self.ctx.client
        if e is None:
            return
        have = await asyncio.to_thread(store.candles, day)
        todo = []
        for x in e.items:
            rows = have.get(x.st.eq)
            if rows and rows[-1][0] >= min(upto, SESSION_MINUTES) - 3:
                self.fill(x, rows)
            else:
                todo.append(x)
        e.recompute()
        e.progress = {"label": "Option minute candles", "done": 0, "total": len(todo)} if todo else None
        await on_done()
        for n, x in enumerate(todo, 1):
            try:
                raw = await client.history(x.st.eq, "1", day, day)
            except NotLoggedIn:
                return
            except BudgetExceeded as exc:
                # The day's allowance for history is used up (e.g. a restart late in the day): show the
                # minutes saved earlier for every contract left, rather than nothing.
                log.warning("Option minute candles: %s; using the minutes saved earlier", exc)
                for y in todo[n - 1:]:
                    if have.get(y.st.eq):
                        self.fill(y, have[y.st.eq])
                break
            except FyersError as exc:
                log.warning("%s candles: %s", x.st.eq, exc)
                if have.get(x.st.eq):
                    self.fill(x, have[x.st.eq])
                continue
            if e is not self.engine:
                return                  # rebuilt for a new day meanwhile
            rows = []
            for c in raw:
                cd, i = candle_index(int(c[0]))
                if cd == day and 0 <= i < SESSION_MINUTES:
                    rows.append((i, c[1], c[2], c[3], c[4], c[5]))
            if rows:
                store.put_candles(x.st.eq, day, rows)
                self.fill(x, rows)
            e.progress = {"label": "Option minute candles", "done": n, "total": len(todo)}
            if n % 10 == 0 or n == len(todo):
                e.recompute()
                await on_done()
        e.progress = None
        e.recompute()
        await on_done()


# ---------------------------------------------------------------------------- registry
class Views:
    def __init__(self, ctx: Ctx, main: Callable[[], Engine | None], options: Callable[[], Any]):
        self.ctx, self.main, self.options = ctx, main, options
        self.idx: dict[str, Engine] = {}
        self.parent: dict[str, Engine] = {}
        self.wt_at: dict[str, float] = {}
        self.fit: dict[str, float | None] = {}
        self.bse: dict[date, dict[str, float]] = {}     # BSE closing % changes of SENSEX members, by day

    def _members(self, key: str, day: date) -> list[str]:
        official = None
        if key == "NIFTY":
            try:
                got = json.loads(self.ctx.store.kv_get("members:NIFTY") or "{}")
                official = got.get("list")
            except ValueError:
                pass
        return members(key, day, official)

    async def refresh_members(self) -> None:
        """Official NIFTY 50 list once a day (niftyindices.com); the JSON file is the fallback."""
        while True:
            today = date.today().isoformat()
            try:
                got = json.loads(self.ctx.store.kv_get("members:NIFTY") or "{}")
            except ValueError:
                got = {}
            if got.get("d") != today:
                try:
                    syms = await asyncio.to_thread(fetch_nifty50)
                    if syms != got.get("list"):
                        log.info("NIFTY 50 members updated from niftyindices.com (%d)", len(syms))
                        self.idx.pop("nifty50", None)
                    self.ctx.store.kv_set("members:NIFTY", json.dumps({"d": today, "list": syms}))
                except Exception as exc:          # offline, site change: keep the last list / the file
                    log.warning("NIFTY 50 list: %s", exc)
            await asyncio.sleep(6 * 3600)

    def engine(self, view: str) -> Engine | None:
        if view in INDEX_VIEWS:
            return self._index(view)
        if view in OPTION_VIEWS:
            o = self.options()
            xr = o.xray.get(OPTION_VIEWS[view]) if o else None
            return xr.engine if xr else None
        return self.main()

    def _index_quote(self, key: str) -> dict | None:
        main = self.main()
        if key == "NIFTY" and main is not None and main.index and main.index.get("ltp"):
            return main.index
        o = self.options()
        return o.index_quote(key) if o else None

    def _index(self, view: str) -> Engine | None:
        main = self.main()
        if main is None:
            return None
        key = INDEX_VIEWS[view]
        e = self.idx.get(view)
        if e is None or self.parent.get(view) is not main or e.day != main.day:
            items = [main.by_sym[s] for s in self._members(key, main.day) if s in main.by_sym]
            e = Engine([], main.day, main.mode, board_size=15, items=items, view=view, title=TITLES[view],
                       weights=self._stored_weights(key, main.day))
            self.idx[view], self.parent[view] = e, main
            self.wt_at[view] = 0.0
        e.mode, e.live, e.phase, e.progress = main.mode, main.live, main.phase, main.progress
        e.minute = main.minute
        e.index = self._index_quote(key)
        e.ctr_pct = self.bse.get(e.day, {}) if key == "SENSEX" and e.phase == "closed" else {}
        self._maybe_weights(view, key, e)
        n = len(self._members(key, e.day))
        e.note = main.note or (f"{n - len(e.items)} index members are not in the stock list" if len(e.items) < n else "")
        e.mark_minute(e.minute)
        e.recompute()
        return e

    async def bse_closes(self, day: date, fetch: bool) -> None:
        """SENSEX is calculated from BSE's closing prices, which differ from NSE's after the closing session.
        One quote call after the close gets them, so SENSEX points add up to the index's change."""
        key = f"final_bse:{day.isoformat()}"
        raw = self.ctx.store.kv_get(key)
        if raw:
            self.bse[day] = json.loads(raw)
            return
        if not fetch:
            return
        syms = self._members("SENSEX", day)
        try:
            q = await self.ctx.client.quotes([f"BSE:{s}-A" for s in syms])
        except FyersError as exc:
            log.warning("BSE closing quotes: %s", exc)
            return
        data = {}
        for s in syms:
            v = q.get(f"BSE:{s}-A") or {}
            if v.get("lp") and v.get("prev_close_price"):
                data[s] = round((v["lp"] / v["prev_close_price"] - 1) * 100, 4)
        if data:
            self.ctx.store.kv_set(key, json.dumps(data))
            self.bse[day] = data
            self.idx.pop("sensex30", None)

    # ---- weights ---------------------------------------------------------------------------
    def _stored(self, key: str) -> dict[str, dict[str, float]]:
        try:
            return json.loads(self.ctx.store.kv_get(f"weights:{key}") or "{}")
        except ValueError:
            return {}

    def _stored_weights(self, key: str, upto: date) -> dict[str, float]:
        days = {d: w for d, w in self._stored(key).items() if d <= upto.isoformat()}
        recent = sorted(days)[-WEIGHT_DAYS:]
        if not recent:
            return {}
        out: dict[str, float] = {}
        for d in recent:
            for s, w in days[d].items():
                out[s] = out.get(s, 0.0) + w / len(recent)
        return out

    def _maybe_weights(self, view: str, key: str, e: Engine) -> None:
        if time.monotonic() - self.wt_at.get(view, 0.0) < WEIGHT_EVERY:
            return
        o = self.options()
        st = o.st.get(key) if o else None
        if st is None or o.day != e.day or e.minute < MIN_MINUTES:
            return
        self.wt_at[view] = time.monotonic()
        res = estimate_weights(e.items, st.path, st.pc, e.minute)
        if res is None:
            self.wt_at[view] = time.monotonic() - WEIGHT_EVERY + 60      # index minutes not in yet: retry soon
            return
        w, r2 = res
        self.fit[view] = round(r2, 5)
        if r2 < 0.98:
            log.warning("%s weights: poor fit R2=%.4f — check data/index_members.json", key, r2)
            return
        stored = self._stored(key)
        stored[e.day.isoformat()] = {s: round(v, 3) for s, v in w.items()}
        for d in sorted(stored)[:-WEIGHT_DAYS * 2]:
            del stored[d]
        self.ctx.store.kv_set(f"weights:{key}", json.dumps(stored))
        e.weights = self._stored_weights(key, e.day)
        log.info("%s weights re-estimated (R2 %.5f): %s", key, r2,
                 ", ".join(f"{s} {v:.1f}" for s, v in sorted(e.weights.items(), key=lambda z: -z[1])[:6]))

    async def after_tick(self) -> None:
        for view in INDEX_VIEWS:
            e = self._index(view)
            if e is not None and e.items:
                await self.ctx.hub.broadcast(e.tick())

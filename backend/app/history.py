"""Daily bars (for ATR / previous close) and 1-minute candles (for backfill and replay)."""
from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Callable, Optional

from .clock import SESSION_MINUTES, candle_index, epoch_date
from .fyers.client import FyersClient
from .store import Store
from .universe import Stock

log = logging.getLogger("history")
DAILY_LOOKBACK = 420   # calendar days: ATR needs ~2 months, the 26-week rotation trail needs ~14 months
Progress = Optional[Callable[[str, int, int], None]]


def wilder_atr(bars: list[tuple], n: int) -> float | None:
    """bars ascending (d, o, h, l, c, v). Wilder ATR, seeded with a simple average."""
    if len(bars) < 2:
        return None
    trs = []
    for k in range(1, len(bars)):
        h, low, prev_close = bars[k][2], bars[k][3], bars[k - 1][4]
        trs.append(max(h - low, abs(h - prev_close), abs(low - prev_close)))
    if len(trs) < n:
        return sum(trs) / len(trs)
    atr = sum(trs[:n]) / n
    for tr in trs[n:]:
        atr = (atr * (n - 1) + tr) / n
    return atr


def atr_map(store: Store, stocks: list[Stock], day: date, n: int) -> dict[str, float]:
    out = {}
    for s in stocks:
        value = wilder_atr(store.daily_before(s.eq, day, n * 4), n)
        if value:
            out[s.symbol] = value
    return out


def prev_close_map(store: Store, stocks: list[Stock], day: date) -> dict[str, float]:
    out = {}
    for s in stocks:
        bars = store.daily_before(s.eq, day, 1)
        if bars:
            out[s.symbol] = bars[-1][4]
    return out


async def sync_daily(client: FyersClient, store: Store, stocks: list[Stock], until: date,
                     need_from: date | None = None, progress: Progress = None,
                     on_stock: Callable[[Stock], None] | None = None) -> None:
    """Make sure each stock has daily bars covering [need_from, until]. One call per stock that is behind.
    on_stock(s) runs as soon as one stock is complete, so the screen can use it right away."""
    need_from = need_from or until - timedelta(days=DAILY_LOOKBACK)
    todo = []
    for s in stocks:
        have_from = store.kv_get(f"dfrom:{s.eq}")
        have_to = store.kv_get(f"dto:{s.eq}")
        ranges = []
        if not have_from or not have_to:
            ranges.append((need_from, until))
        else:
            if have_to < until.isoformat():
                ranges.append((date.fromisoformat(have_to) + timedelta(days=1), until))
            if need_from.isoformat() < have_from:
                ranges.append((need_from, date.fromisoformat(have_from) - timedelta(days=1)))
        if ranges:
            todo.append((s, ranges))
    for k, (s, ranges) in enumerate(todo, 1):
        for frm, to in ranges:
            while frm <= to:                      # Fyers allows at most 366 days per daily request
                end = min(to, frm + timedelta(days=360))
                candles = await client.history(s.eq, "D", frm, end)
                store.put_daily(s.eq, [(epoch_date(int(c[0])), c[1], c[2], c[3], c[4], c[5]) for c in candles])
                frm = end + timedelta(days=1)
        lo = min([r[0] for r in ranges] + [date.fromisoformat(store.kv_get(f"dfrom:{s.eq}") or "9999-12-31")])
        hi = max([r[1] for r in ranges] + [date.fromisoformat(store.kv_get(f"dto:{s.eq}") or "1900-01-01")])
        store.kv_set(f"dfrom:{s.eq}", lo.isoformat())
        store.kv_set(f"dto:{s.eq}", hi.isoformat())
        if on_stock:
            on_stock(s)
        if progress:
            progress("Daily bars", k, len(todo))


async def ensure_candles(client: FyersClient, store: Store, stocks: list[Stock], day: date,
                         progress: Progress = None, refresh: bool = False,
                         on_stock: Callable[[Stock, list[tuple]], None] | None = None) -> None:
    """1-minute candles of `day` for every stock (one call per stock, cached in SQLite).
    refresh=True re-fetches the given stocks even if some candles are stored.
    on_stock(s, rows) runs as each stock arrives, so the screen can fill in progressively."""
    have = store.candles(day)
    todo = [s for s in stocks if refresh or (s.eq not in have and not store.kv_get(f"nocandles:{s.eq}:{day}"))]
    for k, s in enumerate(todo, 1):
        rows = []
        for c in await client.history(s.eq, "1", day, day):
            d, i = candle_index(int(c[0]))
            if d == day and 0 <= i < SESSION_MINUTES:
                rows.append((i, c[1], c[2], c[3], c[4], c[5]))
        if rows:
            store.put_candles(s.eq, day, rows)
            if on_stock:
                on_stock(s, rows)
        else:
            store.kv_set(f"nocandles:{s.eq}:{day}", "1")
        if progress:
            progress("Minute candles", k, len(todo))

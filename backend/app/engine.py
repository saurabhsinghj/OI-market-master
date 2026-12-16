"""Market X-Ray engine.

strength = (ltp - today's open) / ATR(14 daily)   -> ranks the boards and draws the lines
pct      = ltp / previous close - 1              -> shown on tiles, drives advances/declines
"""
from __future__ import annotations

import math
from datetime import date
from statistics import fmean
from typing import Callable

from .clock import SESSION_MINUTES, label
from .universe import Stock

N_POINTS = SESSION_MINUTES + 1
NEUTRAL_BAND = 0.1   # |strength| below this counts as "flat" next to the rack


def _r(v: float | None, nd: int) -> float | None:
    return None if v is None else round(v, nd)


class Item:
    __slots__ = ("st", "atr", "pc", "open", "ltp", "high", "low", "vol", "prev_ltp", "ltpp",
                 "bins", "binw", "side", "oi")

    def __init__(self, st: Stock, atr: float | None, pc: float | None):
        self.st = st
        self.atr = atr
        self.pc = pc
        self.open = self.ltp = self.high = self.low = self.prev_ltp = None
        self.vol: float | None = None
        self.ltpp: list[float | None] = [None] * N_POINTS   # price at each minute point
        self.bins: dict[int, list[float]] = {}             # price bin -> [buy volume, sell volume]
        self.binw: float | None = None
        self.side = 1
        self.oi: dict | None = None

    @property
    def strength(self) -> float | None:
        if self.ltp is None or not self.open or not self.atr:
            return None
        return (self.ltp - self.open) / self.atr

    @property
    def pct(self) -> float | None:
        if self.ltp is None or not self.pc:
            return None
        return (self.ltp / self.pc - 1.0) * 100.0

    def str_at(self, i: int) -> float | None:
        v = self.ltpp[i]
        if v is None or not self.open or not self.atr:
            return None
        return (v - self.open) / self.atr

    def pct_at(self, i: int) -> float | None:
        v = self.ltpp[i]
        if v is None or not self.pc:
            return None
        return (v / self.pc - 1.0) * 100.0


class Engine:
    """One X-Ray view. The stock view owns its items; an index-heavyweights view shares the stock
    view's Item objects (prices) but keeps its own boards; an options view owns option contracts."""

    def __init__(self, stocks: list[Stock], day: date, mode: str, board_size: int = 20,
                 atrs: dict | None = None, prev_closes: dict | None = None, *, items: list[Item] | None = None,
                 view: str = "stocks", title: str = "F&O STOCKS", weights: dict[str, float] | None = None,
                 group_fn: Callable[[Item], str] | None = None):
        self.day = day
        self.mode = mode                  # live | replay | demo
        self.live = False                 # True while fed by today's live polling
        self.board_size = board_size
        self.view, self.title = view, title
        self.weights = weights            # symbol -> index weight in % (heavyweights views)
        self.ctr_pct: dict[str, float] = {}   # % change to use for points, when the index's own exchange closed differently
        self.group_fn = group_fn          # ladder group of an item (default: its sector)
        self.rk: dict[str, tuple[str, int, int | None, bool]] = {}   # symbol -> (board, rank, delta, new)
        self.items = items if items is not None else [
            Item(s, (atrs or {}).get(s.symbol), (prev_closes or {}).get(s.symbol)) for s in stocks]
        self.by_sym = {x.st.symbol: x for x in self.items}
        self.by_eq = {x.st.eq: x for x in self.items}
        self.minute = 0
        self.boards: dict[str, list[str]] = {"bull": [], "bear": []}
        self.sectors: list[dict] = []
        self.breadth: dict = {"adv": 0, "dec": 0, "flat": 0, "neutral": 0, "total": len(self.items)}
        self.index: dict | None = None
        self.index_atr: float | None = None
        self.note = ""
        self.phase = ""
        self.progress: dict | None = None
        self._rank_minute = -1
        self._prev_ranks: dict[str, tuple[str | None, int | None]] = {}

    # ---- inputs -------------------------------------------------------------
    def set_inputs(self, atrs: dict, prev_closes: dict) -> None:
        for x in self.items:
            if atrs.get(x.st.symbol):
                x.atr = atrs[x.st.symbol]
            if not x.pc and prev_closes.get(x.st.symbol):
                x.pc = prev_closes[x.st.symbol]
        self.recompute()

    def _bin_width(self, x: Item) -> float:
        if x.binw is None:
            ref = x.atr or (x.ltp or x.pc or x.open or 100.0) * 0.02
            x.binw = max(0.05, ref / 30.0)
        return x.binw

    def _add_volume(self, x: Item, lo: float, hi: float, vol: float, side: int) -> None:
        if not vol or vol <= 0 or x.open is None or lo is None or hi is None:
            return
        w = self._bin_width(x)
        a, b = math.floor((lo - x.open) / w), math.floor((hi - x.open) / w)
        if b < a:
            a, b = b, a
        if b - a > 400:
            return
        share = vol / (b - a + 1)
        slot = 0 if side > 0 else 1
        for k in range(a, b + 1):
            cell = x.bins.get(k)
            if cell is None:
                cell = x.bins[k] = [0.0, 0.0]
            cell[slot] += share

    def apply(self, i: int, quotes: dict[str, dict], candles: dict[str, tuple] | None = None) -> None:
        """Record minute point i. quotes: symbol -> {ltp, open, high, low, pc, vol};
        candles (optional): symbol -> (o, h, l, c, v) of the minute that ends at point i."""
        self.mark_minute(i)
        for sym, q in quotes.items():
            x = self.by_sym.get(sym)
            ltp = q.get("ltp") if x else None
            if not ltp:
                continue
            if q.get("pc"):
                x.pc = q["pc"]
            if q.get("open"):
                x.open = q["open"]
            elif x.open is None:
                x.open = ltp
            x.high = q.get("high") or max(x.high or ltp, ltp)
            x.low = q.get("low") or min(x.low or ltp, ltp)
            vol = q.get("vol")
            c = candles.get(sym) if candles else None
            if c is not None:
                o, h, low, cl, v = c
                self._add_volume(x, low, h, v, 1 if cl >= o else -1)
            elif vol is not None and x.vol is not None and x.prev_ltp is not None and vol > x.vol:
                if ltp > x.prev_ltp:
                    x.side = 1
                elif ltp < x.prev_ltp:
                    x.side = -1
                self._add_volume(x, min(ltp, x.prev_ltp), max(ltp, x.prev_ltp), vol - x.vol, x.side)
            if vol is not None:
                x.vol = vol
            x.prev_ltp = x.ltp = ltp
            x.ltpp[0] = x.open
            if 0 < i < N_POINTS:
                x.ltpp[i] = ltp
        self.minute = max(self.minute, min(i, SESSION_MINUTES))
        self.recompute()

    def mark_minute(self, i: int) -> None:
        """Remember the boards as they stood before minute i, for the rank-change arrows."""
        if i > self._rank_minute:
            self._prev_ranks = {s: (v[0], v[1]) for s, v in self.rk.items()}
            self._rank_minute = i

    def fill_candles(self, sym: str, rows: list[tuple]) -> None:
        """Backfill one stock from 1-minute candles [(i, o, h, l, c, v)]; rebuilds its profile."""
        x = self.by_sym.get(sym)
        if x is None or not rows:
            return
        first = next((r for r in rows if r[0] == 0), rows[0])
        if x.open is None:
            x.open = first[1]
        x.ltpp[0] = x.open
        x.bins = {}
        for i, o, h, low, c, v in rows:
            p = i + 1
            if p < N_POINTS and x.ltpp[p] is None:
                x.ltpp[p] = c
            self._add_volume(x, low, h, v, 1 if c >= o else -1)
        x.high = max([r[2] for r in rows] + ([x.high] if x.high else []))
        x.low = min([r[3] for r in rows] + ([x.low] if x.low else []))
        if x.ltp is None:
            x.ltp = x.prev_ltp = rows[-1][4]
        self.minute = max(self.minute, min(SESSION_MINUTES, rows[-1][0] + 1))

    def set_oi(self, sym: str, depth: dict, i: int) -> None:
        x = self.by_sym.get(sym)
        if x is None or not depth:
            return
        oi, pdoi = depth.get("oi"), depth.get("pdoi")
        oip, chp = depth.get("oipercent"), depth.get("chp")
        if oi and pdoi:
            oip = (oi - pdoi) / pdoi * 100.0
        tag = None
        if oip is not None and chp is not None and abs(oip) >= 1.0:
            up = chp >= 0
            if oip > 0:
                tag = "LONG BUILD-UP" if up else "SHORT BUILD-UP"
            else:
                tag = "SHORT COVERING" if up else "LONG UNWINDING"
        x.oi = {"tag": tag, "oiPct": _r(oip, 2), "futPct": _r(chp, 2), "at": label(i)}

    # ---- derived state -------------------------------------------------------
    def recompute(self) -> None:
        size = self.board_size
        valid = [(x, s) for x in self.items if (s := x.strength) is not None]
        bull = sorted((v for v in valid if v[1] > 0), key=lambda v: -v[1])[:size]
        bear = sorted((v for v in valid if v[1] < 0), key=lambda v: v[1])[:size]
        rk: dict[str, tuple[str, int, int | None, bool]] = {}
        for name, ranked in (("bull", bull), ("bear", bear)):
            for rank, (x, _) in enumerate(ranked, 1):
                prev_board, prev_rank = self._prev_ranks.get(x.st.symbol, (None, None))
                if prev_board == name and prev_rank:
                    rk[x.st.symbol] = (name, rank, prev_rank - rank, False)
                else:
                    rk[x.st.symbol] = (name, rank, None, bool(self._prev_ranks))
        self.rk = rk
        self.boards = {"bull": [x.st.symbol for x, _ in bull], "bear": [x.st.symbol for x, _ in bear]}

        groups: dict[str, list[Item]] = {}
        for x in self.items:
            groups.setdefault(self.group_fn(x) if self.group_fn else x.st.sector, []).append(x)
        sectors = []
        for name, xs in groups.items():
            ss = [s for x in xs if (s := x.strength) is not None]
            ps = [p for x in xs if (p := x.pct) is not None]
            if not ss and not ps:
                continue
            sectors.append({
                "name": name, "score": _r(fmean(ss), 4) if ss else None, "pct": _r(fmean(ps), 3) if ps else None,
                "n": len(xs), "adv": sum(1 for p in ps if p > 0), "dec": sum(1 for p in ps if p < 0),
            })
        sectors.sort(key=lambda s: -(s["score"] if s["score"] is not None else (s["pct"] or 0.0)))
        self.sectors = sectors

        pcts = [p for x in self.items if (p := x.pct) is not None]
        self.breadth = {
            "adv": sum(1 for p in pcts if p > 0), "dec": sum(1 for p in pcts if p < 0),
            "flat": sum(1 for p in pcts if p == 0), "neutral": sum(1 for _, s in valid if abs(s) < NEUTRAL_BAND),
            "total": len(self.items),
        }

    def _profile(self, x: Item) -> dict | None:
        if not x.bins or x.open is None:
            return None
        return {"w": x.binw, "o": x.open,
                "bins": [[k, round(x.bins[k][0]), round(x.bins[k][1])] for k in sorted(x.bins)]}

    def _row(self, x: Item) -> dict:
        r = {"s": x.st.symbol, "n": x.st.name, "sec": self.group_fn(x) if self.group_fn else x.st.sector,
             "ind": x.st.industry, "ltp": _r(x.ltp, 2), "pct": _r(x.pct, 2), "str": _r(x.strength, 3),
             "o": _r(x.open, 2), "h": _r(x.high, 2), "l": _r(x.low, 2), "pc": _r(x.pc, 2), "atr": _r(x.atr, 2)}
        if self.weights is not None:
            w = self.weights.get(x.st.symbol)
            r["w"] = _r(w, 2)
            ipc = (self.index or {}).get("pc")
            p = self.ctr_pct.get(x.st.symbol, x.pct)
            r["ctr"] = _r(w / 100 * p / 100 * ipc, 2) if w and p is not None and ipc else None
        return r

    def state(self) -> dict:
        on_board = set(self.boards["bull"]) | set(self.boards["bear"])
        return {
            "view": self.view, "title": self.title,
            "mode": self.mode, "phase": self.phase, "live": self.live,
            "date": self.day.isoformat(), "minute": self.minute, "asof": label(self.minute),
            "sessionMinutes": SESSION_MINUTES,
            "stocks": [self._row(x) for x in self.items],
            "boards": {name: [{"s": s, "rank": self.rk[s][1], "delta": self.rk[s][2], "new": self.rk[s][3]}
                              for s in syms]
                       for name, syms in self.boards.items()},
            "oi": {x.st.symbol: x.oi for x in self.items if x.oi and x.st.symbol in on_board},
            "profiles": {x.st.symbol: p for x in self.items if x.st.symbol in on_board and (p := self._profile(x))},
            "sectors": self.sectors, "breadth": self.breadth, "index": self.index,
            "note": self.note, "progress": self.progress,
        }

    def snapshot(self) -> dict:
        d = self.state()
        d["type"] = "snapshot"
        m = self.minute
        d["paths"] = {
            "str": [[_r(x.str_at(i), 3) for i in range(m + 1)] for x in self.items],
            "pct": [[_r(x.pct_at(i), 3) for i in range(m + 1)] for x in self.items],
        }
        return d

    def tick(self) -> dict:
        d = self.state()
        d["type"] = "tick"
        i = self.minute
        d["pstr"] = [_r(x.str_at(i), 3) for x in self.items]
        d["ppct"] = [_r(x.pct_at(i), 3) for x in self.items]
        return d

    def meta(self) -> dict:
        return {"type": "meta", "view": self.view, "note": self.note, "progress": self.progress,
                "phase": self.phase, "mode": self.mode, "date": self.day.isoformat()}

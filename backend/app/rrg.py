"""Sector rotation (Relative Rotation Graph), JdK-style, on weekly data.

For each group (sector or industry) an equal-weight index is built from its F&O stocks' daily closes.
  RS          = group index / NIFTY 50, smoothed (EMA over 10 trading days)
  RS-Ratio    = 100 + z-score of smoothed RS over the last 50 trading days  (x: trend of relative strength)
  RS-Momentum = 100 + z-score of RS-Ratio's 5-day change, same window        (y: is that trend speeding up)
Computed daily for smooth trails, then sampled at the last trading day of each week.
Quadrants: Leading (x>100, y>100), Weakening (x>100, y<100), Lagging (x<100, y<100), Improving (x<100, y>100).
The current week uses today's live prices while the market is open.
"""
from __future__ import annotations

from datetime import date, timedelta
from statistics import fmean, pstdev

from .store import Store
from .universe import BENCHMARK, Stock

EMA_SPAN = 10     # trading days of smoothing on RS
WIN = 50          # trading days in each z-score window (about 10 weeks)
MOM_LAG = 5       # momentum = change of RS-Ratio over one week
LOOKBACK = 600    # calendar days of daily closes to read


def _ema(vals: list[float | None], span: int) -> list[float | None]:
    a, out, e = 2 / (span + 1), [], None
    for v in vals:
        e = None if v is None else (v if e is None else e + a * (v - e))
        out.append(e)
    return out


def _rolling_z(vals: list[float | None], n: int) -> list[float | None]:
    """z-score of each value within the n values ending at it (None until n valid values in a row)."""
    out: list[float | None] = []
    run: list[float] = []
    for v in vals:
        if v is None:
            run = []
            out.append(None)
            continue
        run.append(v)
        if len(run) > n:
            run.pop(0)
        if len(run) < n:
            out.append(None)
            continue
        m = fmean(run)
        sd = pstdev(run, m)
        out.append(0.0 if sd == 0 else (v - m) / sd)
    return out


def compute(store: Store, stocks: list[Stock], level: str, today: date,
            live: dict[str, float] | None = None, bench_live: float | None = None) -> dict:
    closes = store.closes_since(today - timedelta(days=LOOKBACK))
    bench = dict(closes.get(BENCHMARK, {}))
    t = today.isoformat()
    if live and bench_live and t not in bench:
        bench[t] = bench_live
        for eq, px in live.items():
            if px:
                closes.setdefault(eq, {})[t] = px
    days = sorted(bench)
    if len(days) < 2:
        return {"level": level, "dates": [], "groups": [], "weeks": 0, "live": False}

    # last trading day of each ISO week
    weekly: list[str] = []
    for d in days:
        if weekly and date.fromisoformat(weekly[-1]).isocalendar()[:2] == date.fromisoformat(d).isocalendar()[:2]:
            weekly[-1] = d
        else:
            weekly.append(d)

    groups: dict[str, list[str]] = {}
    for s in stocks:
        groups.setdefault(s.industry if level == "industry" else s.sector, []).append(s.eq)

    out = []
    for name, members in sorted(groups.items()):
        series = [closes.get(m, {}) for m in members]
        idx, level_by_day, prev = 100.0, {}, None
        for d in days:
            if prev is not None:
                rets = [c[d] / c[prev] - 1 for c in series if d in c and prev in c and c[prev]]
                if rets:
                    idx *= 1 + fmean(rets)
            level_by_day[d] = idx
            prev = d
        rs = _ema([level_by_day[d] / bench[d] if bench.get(d) else None for d in days], EMA_SPAN)
        ratio = [None if z is None else 100 + z for z in _rolling_z(rs, WIN)]
        change = [None if k < MOM_LAG or ratio[k] is None or ratio[k - MOM_LAG] is None
                  else ratio[k] - ratio[k - MOM_LAG] for k in range(len(ratio))]
        mom = [None if z is None else 100 + z for z in _rolling_z(change, WIN)]
        at = {d: k for k, d in enumerate(days)}
        pts = []
        for d in weekly:
            r, m = ratio[at[d]], mom[at[d]]
            pts.append([round(r, 3), round(m, 3)] if r is not None and m is not None else None)
        out.append({"name": name, "n": len(members), "pts": pts})

    return {"level": level, "dates": weekly, "groups": out,
            "weeks": sum(1 for p in (out[0]["pts"] if out else []) if p), "live": bool(live and bench_live)}

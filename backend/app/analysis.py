"""Price-action reading of a candle series, as fixed rules a chart can draw.

Swings and market structure (HH/HL/LH/LL, break of structure, change of character), order blocks,
fair-value gaps, liquidity (resting highs/lows, equal highs/lows, sweeps), support/resistance zones,
volume profile, and the classic reference levels (previous day/week, 52 weeks, floor pivots, CPR,
opening range). These are the well-known discretionary tools written down precisely; they show
where price reacted before, not where it will go.

Candles are [t, o, h, l, c, v] in time order.
"""
from __future__ import annotations

from datetime import date, datetime
from statistics import median
from typing import Sequence

from .clock import IST

Candle = Sequence[float]


def _r(v: float | None) -> float | None:
    return None if v is None else round(v, 2)


def atr_series(c: Sequence[Candle], n: int = 14) -> list[float]:
    """Wilder ATR at every bar (simple average while fewer than n bars)."""
    out: list[float] = []
    a = 0.0
    for k, x in enumerate(c):
        tr = x[2] - x[3] if k == 0 else max(x[2] - x[3], abs(x[2] - c[k - 1][4]), abs(x[3] - c[k - 1][4]))
        a = (a * k + tr) / (k + 1) if k < n else (a * (n - 1) + tr) / n
        out.append(max(a, 1e-9))
    return out


def swings(c: Sequence[Candle], k: int = 2) -> list[tuple[int, str, float]]:
    """Pivot highs / lows: a high above the k bars before it and not below the k bars after it."""
    out = []
    for i in range(k, len(c) - k):
        h, low = c[i][2], c[i][3]
        if h > max(x[2] for x in c[i - k:i]) and h >= max(x[2] for x in c[i + 1:i + k + 1]):
            out.append((i, "H", h))
        if low < min(x[3] for x in c[i - k:i]) and low <= min(x[3] for x in c[i + 1:i + k + 1]):
            out.append((i, "L", low))
    return out


def structure(c: Sequence[Candle], sw: list, k: int = 2) -> tuple[str | None, list[dict], list[dict]]:
    """Walk forward; a swing counts once confirmed (k bars later). A close beyond the last swing high
    / low is a break: BOS when it continues the trend, CHoCH when it reverses it."""
    confirm: dict[int, list] = {}
    for s in sw:
        confirm.setdefault(s[0] + k, []).append(s)
    trend: str | None = None
    sh: list | None = None
    sl: list | None = None
    prev_h = prev_l = None
    events: list[dict] = []
    labels: list[dict] = []
    for i in range(len(c)):
        for j, kind, p in confirm.get(i, []):
            if kind == "H":
                labels.append({"i": j, "kind": "H", "price": p, "tag": None if prev_h is None else "HH" if p > prev_h else "LH"})
                prev_h, sh = p, [j, p, False]
            else:
                labels.append({"i": j, "kind": "L", "price": p, "tag": None if prev_l is None else "HL" if p > prev_l else "LL"})
                prev_l, sl = p, [j, p, False]
        close = c[i][4]
        if sh and not sh[2] and close > sh[1]:
            events.append({"i": i, "kind": "CHoCH" if trend == "down" else "BOS", "dir": "up", "price": sh[1], "from": sh[0]})
            trend, sh[2] = "up", True
        if sl and not sl[2] and close < sl[1]:
            events.append({"i": i, "kind": "CHoCH" if trend == "up" else "BOS", "dir": "down", "price": sl[1], "from": sl[0]})
            trend, sl[2] = "down", True
    return trend, events, labels


def order_blocks(c: Sequence[Candle], events: list[dict], atr: list[float],
                 min_impulse: float = 1.0, max_back: int = 12) -> list[dict]:
    """The last opposite candle before the move that broke structure. Bullish: the last down-close
    candle at (or just before) the low the breakout started from. Tested once price comes back into
    it; broken (no longer valid) once a close goes through its far side."""
    out: list[dict] = []
    for e in events:
        i, j = e["i"], e["from"]
        if e["dir"] == "up":
            start = min(range(j, i + 1), key=lambda q: c[q][3])
            if c[i][4] - c[start][3] < min_impulse * atr[i]:
                continue
            ob = next((q for q in range(start, max(start - max_back, -1), -1) if c[q][4] < c[q][1]), start)
            out.append({"side": "bull", "i": ob, "top": c[ob][2], "bottom": c[ob][3], "made": i, "kind": e["kind"]})
        else:
            start = max(range(j, i + 1), key=lambda q: c[q][2])
            if c[start][2] - c[i][4] < min_impulse * atr[i]:
                continue
            ob = next((q for q in range(start, max(start - max_back, -1), -1) if c[q][4] > c[q][1]), start)
            out.append({"side": "bear", "i": ob, "top": c[ob][2], "bottom": c[ob][3], "made": i, "kind": e["kind"]})
    for z in out:
        z["state"], z["end"] = "fresh", None
        for q in range(z["made"] + 1, len(c)):
            if z["side"] == "bull":
                if c[q][4] < z["bottom"]:
                    z["state"], z["end"] = "broken", q
                    break
                if c[q][3] <= z["top"]:
                    z["state"] = "tested"
            else:
                if c[q][4] > z["top"]:
                    z["state"], z["end"] = "broken", q
                    break
                if c[q][2] >= z["bottom"]:
                    z["state"] = "tested"
    # one zone per area: a newer zone overlapping an older one of the same side replaces it
    keep: list[dict] = []
    for z in sorted(out, key=lambda z: -z["made"]):
        if not any(k["side"] == z["side"] and min(k["top"], z["top"]) - max(k["bottom"], z["bottom"]) > 0.5 * (z["top"] - z["bottom"])
                   for k in keep):
            keep.append(z)
    return sorted(keep, key=lambda z: z["made"])


def fair_value_gaps(c: Sequence[Candle], atr: list[float], min_size: float = 0.2) -> list[dict]:
    """Three-candle imbalance: candle 3's low above candle 1's high (bullish) or its high below
    candle 1's low (bearish). Shrinks as price trades into it; gone once fully filled."""
    out: list[dict] = []
    for i in range(2, len(c)):
        a, b = c[i - 2], c[i]
        if b[3] > a[2] and b[3] - a[2] >= min_size * atr[i]:
            out.append({"side": "bull", "i": i - 1, "top": b[3], "bottom": a[2]})
        elif b[2] < a[3] and a[3] - b[2] >= min_size * atr[i]:
            out.append({"side": "bear", "i": i - 1, "top": a[3], "bottom": b[2]})
    for g in out:
        g["state"] = "open"
        for q in range(g["i"] + 2, len(c)):
            if g["side"] == "bull":
                if c[q][3] <= g["bottom"]:
                    g["state"] = "filled"
                    break
                if c[q][3] < g["top"]:
                    g["top"], g["state"] = c[q][3], "partial"
            else:
                if c[q][2] >= g["top"]:
                    g["state"] = "filled"
                    break
                if c[q][2] > g["bottom"]:
                    g["bottom"], g["state"] = c[q][2], "partial"
    return [g for g in out if g["state"] != "filled"]


def liquidity(c: Sequence[Candle], sw: list, atr: list[float]) -> tuple[list[dict], list[dict]]:
    """Resting liquidity: swing highs (buy stops above) and lows (sell stops below) price has not
    traded through; two or more within a small distance are equal highs / lows. A sweep is a bar that
    trades through such a level but closes back on the other side."""
    tol = 0.12 * atr[-1] if atr else 0.0
    pools: dict[str, list] = {"H": [], "L": []}
    sweeps: list[dict] = []
    for i, kind, p in sw:
        taken = None
        for q in range(i + 1, len(c)):
            if (kind == "H" and c[q][2] > p) or (kind == "L" and c[q][3] < p):
                taken = q
                break
        if taken is None:
            pools[kind].append((i, p))
        else:
            back = c[taken][4] < p if kind == "H" else c[taken][4] > p
            if back:
                sweeps.append({"i": taken, "side": "buy-side" if kind == "H" else "sell-side", "price": p, "from": i})
    levels: list[dict] = []
    for kind, pts in pools.items():
        groups: list[list] = []
        for i, p in sorted(pts, key=lambda x: x[1]):
            if groups and p - groups[-1][-1][1] <= tol:
                groups[-1].append((i, p))
            else:
                groups.append([(i, p)])
        for g in groups:
            price = max(p for _, p in g) if kind == "H" else min(p for _, p in g)
            levels.append({"side": "buy-side" if kind == "H" else "sell-side", "price": price, "count": len(g),
                           "i": min(i for i, _ in g), "last": max(i for i, _ in g)})
    return levels, sweeps


def sr_zones(c: Sequence[Candle], sw: list, atr: list[float], limit: int = 8) -> list[dict]:
    """Prices where swings bunched: each zone needs at least two touches."""
    if not sw or not atr:
        return []
    tol = 0.3 * median(atr[-min(len(atr), 100):])
    pts = sorted((p, i) for i, _, p in sw)
    groups: list[list] = []
    for p, i in pts:
        if groups and p - groups[-1][-1][0] <= tol:
            groups[-1].append((p, i))
        else:
            groups.append([(p, i)])
    zones = []
    for g in groups:
        if len(g) < 2:
            continue
        lo, hi = min(p for p, _ in g), max(p for p, _ in g)
        mid = (lo + hi) / 2
        half = max((hi - lo) / 2, tol / 3)
        zones.append({"top": mid + half, "bottom": mid - half, "touches": len(g), "last": max(i for _, i in g),
                      "first": min(i for _, i in g)})
    zones.sort(key=lambda z: (-z["touches"], -z["last"]))
    return zones[:limit]


def volume_profile(c: Sequence[Candle], bins: int = 48) -> dict | None:
    """Volume spread evenly over each candle's range; point of control and the 70% value area."""
    if not c:
        return None
    lo, hi = min(x[3] for x in c), max(x[2] for x in c)
    total = sum(x[5] for x in c)
    if hi <= lo or total <= 0:
        return None
    w = (hi - lo) / bins
    vol = [0.0] * bins
    for x in c:
        if x[5] <= 0:
            continue
        a, b = min(bins - 1, int((x[3] - lo) / w)), min(bins - 1, int((x[2] - lo) / w))
        span = x[2] - x[3]
        if span <= 0 or a == b:
            vol[a] += x[5]
            continue
        for q in range(a, b + 1):       # volume shared in proportion to the price range each bin covers
            part = min(x[2], lo + (q + 1) * w) - max(x[3], lo + q * w)
            if part > 0:
                vol[q] += x[5] * part / span
    poc = max(range(bins), key=lambda q: vol[q])
    la = lb = poc
    acc = vol[poc]
    while acc < 0.7 * total and (la > 0 or lb < bins - 1):
        up = vol[lb + 1] if lb < bins - 1 else -1
        dn = vol[la - 1] if la > 0 else -1
        if up >= dn:
            lb += 1
            acc += up
        else:
            la -= 1
            acc += dn
    return {"lo": _r(lo), "w": w, "bins": [round(v) for v in vol], "poc": _r(lo + (poc + 0.5) * w),
            "vah": _r(lo + (lb + 1) * w), "val": _r(lo + la * w)}


def pivots(h: float, low: float, c: float) -> dict:
    p = (h + low + c) / 3
    bc = (h + low) / 2
    tc = 2 * p - bc
    tc, bc = max(tc, bc), min(tc, bc)
    return {"p": _r(p), "r1": _r(2 * p - low), "s1": _r(2 * p - h), "r2": _r(p + (h - low)), "s2": _r(p - (h - low)),
            "r3": _r(h + 2 * (p - low)), "s3": _r(low - 2 * (h - p)), "tc": _r(tc), "bc": _r(bc),
            "cprWidth": round(100 * (tc - bc) / p, 3) if p else None}


def ref_levels(daily: list[tuple], day: date, today: dict[int, list] | None = None) -> dict:
    """daily: [(date, o, h, l, c), ...]; today: 1-minute bars {i: [o, h, l, c, v]} of `day`."""
    prev = [d for d in daily if d[0] < day]
    out: dict = {}
    if prev:
        pd_ = prev[-1]
        out.update({"pdh": _r(pd_[2]), "pdl": _r(pd_[3]), "pdc": _r(pd_[4]), "pdDate": pd_[0].isoformat(),
                    "pivots": pivots(pd_[2], pd_[3], pd_[4])})
        week = day.isocalendar()[:2]
        older = [d for d in prev if d[0].isocalendar()[:2] < week]
        if older:
            wk = older[-1][0].isocalendar()[:2]
            last_week = [d for d in older if d[0].isocalendar()[:2] == wk]
            out["pwh"], out["pwl"] = _r(max(d[2] for d in last_week)), _r(min(d[3] for d in last_week))
        year = prev[-250:]
        if len(year) >= 120:
            out["w52h"], out["w52l"] = _r(max(d[2] for d in year)), _r(min(d[3] for d in year))
        if len(prev) >= 7:
            ranges = [d[2] - d[3] for d in prev[-7:]]
            out["nr7"] = ranges[-1] <= min(ranges)
        if len(prev) >= 2:
            out["insideDay"] = prev[-1][2] <= prev[-2][2] and prev[-1][3] >= prev[-2][3]
    if today:
        ks = sorted(today)
        out["open"] = _r(today[ks[0]][0])
        first = [today[i] for i in ks if i < 15]
        if first and ks[-1] >= 14:
            out["orh"], out["orl"] = _r(max(b[1] for b in first)), _r(min(b[2] for b in first))
    return out


def daily_from_intraday(candles: Sequence[Candle]) -> list[tuple]:
    """Intraday candles grouped into (date, o, h, l, c) by IST day."""
    days: dict[date, list] = {}
    for t, o, h, low, c, _ in candles:
        d = datetime.fromtimestamp(t, IST).date()
        if d not in days:
            days[d] = [d, o, h, low, c]
        else:
            row = days[d]
            row[2], row[3], row[4] = max(row[2], h), min(row[3], low), c
    return [tuple(v) for _, v in sorted(days.items())]


def analyze(c: Sequence[Candle], res: str) -> dict:
    """Everything the chart draws, with candle times (not indexes) so the page can zoom freely."""
    n = len(c)
    if n < 20:
        return {}
    atr = atr_series(c)
    k = 3 if res == "1" else 2
    sw = swings(c, k)
    trend, events, labels = structure(c, sw, k)
    obs = order_blocks(c, events, atr)
    gaps = fair_value_gaps(c, atr)
    pools, sweeps = liquidity(c, sw, atr)
    zones = sr_zones(c, sw, atr)
    last = c[-1][4]
    start = n - 1
    if res != "D":
        day = int((c[-1][0] + 19800) // 86400)
        while start > 0 and int((c[start - 1][0] + 19800) // 86400) == day:
            start -= 1
    else:
        start = max(0, n - 120)
    T = lambda i: int(c[i][0])          # noqa: E731

    def near(items: list[dict], key=lambda z: (z["top"] + z["bottom"]) / 2, per_side: int = 4) -> list[dict]:
        above = sorted([z for z in items if key(z) >= last], key=lambda z: key(z) - last)[:per_side]
        below = sorted([z for z in items if key(z) < last], key=lambda z: last - key(z))[:per_side]
        return above + below

    live_obs = [z for z in obs if z["state"] != "broken"]
    return {
        "trend": trend,
        "atr": _r(atr[-1]),
        "events": [{"t": T(e["i"]), "tFrom": T(e["from"]), "kind": e["kind"], "dir": e["dir"], "price": _r(e["price"])}
                   for e in events[-10:]],
        "swings": [{"t": T(s["i"]), "kind": s["kind"], "price": _r(s["price"]), "tag": s["tag"]} for s in labels[-40:]],
        "obs": [{"t": T(z["i"]), "tMade": T(z["made"]), "side": z["side"], "top": _r(z["top"]), "bottom": _r(z["bottom"]),
                 "state": z["state"], "kind": z["kind"]} for z in near(live_obs, per_side=3)],
        "fvgs": [{"t": T(g["i"]), "side": g["side"], "top": _r(g["top"]), "bottom": _r(g["bottom"]), "state": g["state"]}
                 for g in near(gaps)],
        "liq": [{"t": T(p["i"]), "tLast": T(p["last"]), "side": p["side"], "price": _r(p["price"]), "count": p["count"]}
                for p in near(pools, key=lambda p: p["price"], per_side=3)],
        "sweeps": [{"t": T(s["i"]), "tFrom": T(s["from"]), "side": s["side"], "price": _r(s["price"])} for s in sweeps[-6:]],
        "zones": [{"tFirst": T(z["first"]), "top": _r(z["top"]), "bottom": _r(z["bottom"]), "touches": z["touches"]}
                  for z in near(zones, per_side=4)],
        "profile": volume_profile(c[start:]),
    }

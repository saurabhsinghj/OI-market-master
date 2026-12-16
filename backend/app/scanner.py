"""Scanner: every F&O stock checked against the levels and setups traders watch.

Daily facts (previous day's range, floor pivots and CPR, 52-week range, NR7 / inside day, daily
order blocks, 20-day average volume, daily trend) are worked out once a day from the saved daily
bars; live facts come from the minute polls. No Fyers calls. Flags are descriptions of where price
is, not trade signals.
"""
from __future__ import annotations

from collections import Counter
from datetime import date
from typing import Any, Callable

from .analysis import atr_series, order_blocks, ref_levels, structure, swings
from .clock import SESSION_MINUTES, label
from .context import Ctx

FLAGS = {
    "pdh": "Above prev-day high", "pdl": "Below prev-day low",
    "orbUp": "Opening-range breakout", "orbDn": "Opening-range breakdown",
    "gapUp": "Gap up 1%+", "gapDn": "Gap down 1%+",
    "hi52": "Near 52-week high", "lo52": "Near 52-week low",
    "obSup": "At daily bullish OB", "obRes": "At daily bearish OB",
    "volx": "Volume surge 1.5x+", "r1": "Above R1", "s1": "Below S1",
    "nr7": "NR7 yesterday", "inside": "Inside day yesterday", "cpr": "Narrow CPR",
}


def _ema(xs: list[float], n: int) -> float | None:
    if len(xs) < n:
        return None
    k = 2 / (n + 1)
    e = sum(xs[:n]) / n
    for v in xs[n:]:
        e = v * k + e * (1 - k)
    return e


class Scanner:
    def __init__(self, ctx: Ctx, stock_engine: Callable[[], Any]):
        self.ctx = ctx
        self.stock_engine = stock_engine
        self.daily: dict[str, dict] = {}
        self.daily_day: date | None = None

    def _daily(self, eng: Any) -> dict[str, dict]:
        if self.daily_day == eng.day and self.daily:
            return self.daily
        out: dict[str, dict] = {}
        for x in eng.items:
            rows = self.ctx.store.daily_before(x.st.eq, eng.day, 260)
            if len(rows) < 30:
                continue
            ref = ref_levels([(date.fromisoformat(r[0]), r[1], r[2], r[3], r[4]) for r in rows], eng.day)
            closes = [r[4] for r in rows]
            e20, e50 = _ema(closes, 20), _ema(closes, 50)
            c = closes[-1]
            trend = "mixed"
            if e20 and e50:
                trend = "up" if c > e20 > e50 else "down" if c < e20 < e50 else "mixed"
            vols = [r[5] for r in rows[-20:] if r[5]]
            cand = [[k, r[1], r[2], r[3], r[4], r[5] or 0] for k, r in enumerate(rows)]
            atr = atr_series(cand)
            sw = swings(cand, 2)
            _, events, _ = structure(cand, sw, 2)
            obs = [z for z in order_blocks(cand, events, atr) if z["state"] != "broken"]
            out[x.st.symbol] = {**ref, "trend": trend, "avgv": sum(vols) / len(vols) if vols else None,
                                "atr": atr[-1], "obs": [(z["side"], z["bottom"], z["top"]) for z in obs[-6:]]}
        self.daily, self.daily_day = out, eng.day
        return out

    def scan(self) -> dict:
        eng = self.stock_engine()
        if eng is None:
            return {"day": None, "minute": 0, "asof": "—", "phase": "starting", "rows": [], "counts": {}, "flags": FLAGS,
                    "note": "Starting…"}
        daily = self._daily(eng)
        m = min(eng.minute, SESSION_MINUTES)
        frac = (max(m, 1) / SESSION_MINUTES) ** 0.8          # share of a day's volume usually done by now
        rows, counts = [], Counter()
        for x in eng.items:
            dd = daily.get(x.st.symbol)
            ltp = x.ltp
            if not dd or ltp is None:
                continue
            flags: list[str] = []
            pdh, pdl, pdc = dd.get("pdh"), dd.get("pdl"), dd.get("pdc")
            pv = dd.get("pivots") or {}
            if pdh and ltp > pdh:
                flags.append("pdh")
            if pdl and ltp < pdl:
                flags.append("pdl")
            pts = [v for v in x.ltpp[:16] if v is not None]
            orh = orl = None
            if m >= 15 and len(pts) >= 10:
                orh, orl = max(pts), min(pts)
                if ltp > orh:
                    flags.append("orbUp")
                elif ltp < orl:
                    flags.append("orbDn")
            if x.open and pdc:
                gap = (x.open / pdc - 1) * 100
                if gap >= 1:
                    flags.append("gapUp")
                elif gap <= -1:
                    flags.append("gapDn")
            hi, lo = max(x.high or ltp, ltp), min(x.low or ltp, ltp)
            if dd.get("w52h") and ltp >= dd["w52h"] * 0.99:      # trading within 1% of (or above) the 52-week high
                flags.append("hi52")
            elif dd.get("w52l") and ltp <= dd["w52l"] * 1.01:
                flags.append("lo52")
            atr = dd["atr"]
            for side, bottom, top in dd["obs"]:
                if bottom - 0.15 * atr <= ltp <= top + 0.15 * atr:
                    flags.append("obSup" if side == "bull" else "obRes")
                    break
            volx = x.vol / (dd["avgv"] * frac) if x.vol and dd.get("avgv") else None
            if volx is not None and volx >= 1.5 and m >= 10:
                flags.append("volx")
            if pv.get("r1") and ltp > pv["r1"]:
                flags.append("r1")
            if pv.get("s1") and ltp < pv["s1"]:
                flags.append("s1")
            if dd.get("nr7"):
                flags.append("nr7")
            if dd.get("insideDay"):
                flags.append("inside")
            if pv.get("cprWidth") is not None and pv["cprWidth"] < 0.2:
                flags.append("cpr")
            counts.update(flags)
            lv = {"PDH": pdh, "PDL": pdl, "PDC": pdc, "R1": pv.get("r1"), "S1": pv.get("s1"), "R2": pv.get("r2"),
                  "S2": pv.get("s2"), "P": pv.get("p"), "52W H": dd.get("w52h"), "52W L": dd.get("w52l"),
                  "OR H": orh, "OR L": orl}
            above = min(((k, v) for k, v in lv.items() if v and v > ltp), key=lambda kv: kv[1], default=None)
            below = max(((k, v) for k, v in lv.items() if v and v < ltp), key=lambda kv: kv[1], default=None)
            rows.append({
                "s": x.st.symbol, "n": x.st.name, "sec": x.st.sector, "ltp": ltp,
                "pct": round(x.pct, 2) if x.pct is not None else None,
                "str": round(x.strength, 2) if x.strength is not None else None,
                "tag": (x.oi or {}).get("tag"), "volx": round(volx, 2) if volx is not None else None,
                "rangeAtr": round((hi - lo) / atr, 2) if atr else None, "trend": dd["trend"], "flags": flags,
                "above": {"name": above[0], "price": round(above[1], 2), "pct": round((above[1] / ltp - 1) * 100, 2)} if above else None,
                "below": {"name": below[0], "price": round(below[1], 2), "pct": round((below[1] / ltp - 1) * 100, 2)} if below else None,
            })
        return {"day": eng.day.isoformat(), "minute": m, "asof": label(m), "phase": eng.phase, "rows": rows,
                "counts": dict(counts), "flags": FLAGS,
                "note": "" if daily else "Daily bars are still loading"}

"""Deep analytics on the option chain the app already polls (no extra Fyers calls except the volatility-surface
sweep, about 100 low-priority calls a day):

- expiry-day mode: straddle decay vs the normal curve and theory, settle probability per strike, gamma blasts
- unusual options activity: 5-minute volume / OI bursts against the contract's own pace and its neighbours
- parity & arbitrage: synthetic forwards (bid/ask executable), options-implied carry vs futures, box-spread rates
- expected value of every suggestion and open paper trade (Monte Carlo of the journal's exit rules, quant.py)
- story of the day, wall migration (from the stored per-minute series and 5-minute OI snapshots)
- volatility surface across expiries

Everything here informs; nothing places orders.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import time
from collections import deque
from datetime import date, datetime, timedelta
from statistics import median
from typing import Any, Callable

import numpy as np

from . import quant
from .clock import IST, SESSION_MINUTES, label, now_ist, phase

log = logging.getLogger("insights")

NEAR_STEPS = 15            # strikes each side of ATM watched for unusual activity
SNAP_EVERY = 5             # minutes between OI ladder snapshots
UOA_COOLDOWN = 10          # minutes before the same contract can be flagged again
SURFACE_EVERY = 1800       # seconds between volatility-surface sweeps of the extra expiries
SURFACE_EXTRA = 4          # extra expiries per index in the sweep
EV_EVERY = 3               # minutes between expected-value refreshes (or when an idea changes)

LEAN = {("CE", "Buying"): 1, ("PE", "Buying"): -1, ("CE", "Writing"): -1, ("PE", "Writing"): 1,
        ("CE", "Short covering"): 1, ("PE", "Short covering"): -1, ("CE", "Long unwinding"): -1,
        ("PE", "Long unwinding"): 1}


def _mid(row: dict | None) -> float | None:
    if not row:
        return None
    b, a = row.get("bid"), row.get("ask")
    if b and a and a >= b:
        return (a + b) / 2
    return row.get("ltp") or None


def _step(rows: dict) -> float:
    ks = sorted(rows)
    d = [b - a for a, b in zip(ks, ks[1:]) if b > a]
    return median(d) if d else 50.0


def monthly_expiry(key: str, today: date) -> date | None:
    """Expiry of the near-month futures: NIFTY's last Tuesday, SENSEX's last Thursday (moved before holidays)."""
    from .market import _expiry_days
    wd = 1 if key == "NIFTY" else 3
    for d, monthly in _expiry_days(today, today + timedelta(days=45), wd):
        if monthly and d >= today:
            return d
    return None


def weekly_expiries(key: str, start: date, end: date) -> set[date]:
    from .market import _expiry_days
    return {d for d, _ in _expiry_days(start, end, 1 if key == "NIFTY" else 3)}


# ---- parity -------------------------------------------------------------------------------------------
def parity(rows: dict, spot: float | None, T: float, fut: float | None = None, T_fut: float | None = None,
           r: float = quant.RISK_FREE) -> dict:
    if not rows or not spot or T <= 0:
        return {}
    step = _step(rows)
    g = math.exp(r * T)
    out_rows = []
    for k in sorted(rows):
        c, p = rows[k].get("CE"), rows[k].get("PE")
        cm, pm = _mid(c), _mid(p)
        if cm is None or pm is None or abs(k - spot) > 12 * step:
            continue
        row = {"k": k, "mid": round(k + (cm - pm) * g, 2)}
        if c.get("ask") and p.get("bid"):
            row["buy"] = round(k + (c["ask"] - p["bid"]) * g, 2)       # cost of a long synthetic future
        if c.get("bid") and p.get("ask"):
            row["sell"] = round(k + (c["bid"] - p["ask"]) * g, 2)      # proceeds of a short synthetic future
        out_rows.append(row)
    near = [x["mid"] for x in out_rows if abs(x["k"] - spot) <= 5 * step]
    if len(near) < 3:
        return {}
    F = float(median(near))
    for x in out_rows:
        x["dev"] = round(x["mid"] - F, 2)
    carry = math.log(F / spot) / T * 100
    res: dict[str, Any] = {"fwd": round(F, 2), "basis": round(F - spot, 2), "carry": round(carry, 2),
                           "r": round(r * 100, 2), "T": T, "rows": out_rows}
    # executable conversion / reversal across strikes (before costs)
    buys = [x for x in out_rows if "buy" in x]
    sells = [x for x in out_rows if "sell" in x]
    if buys and sells:
        lo = min(buys, key=lambda x: x["buy"])
        hi = max(sells, key=lambda x: x["sell"])
        res["arb"] = {"buyK": lo["k"], "buyAt": lo["buy"], "sellK": hi["k"], "sellAt": hi["sell"],
                      "edge": round(hi["sell"] - lo["buy"], 2)}
    # box spreads on near strikes
    ks = [k for k in sorted(rows) if abs(k - spot) <= 8 * step]
    best_lend = best_borrow = None
    for a_i, k1 in enumerate(ks):
        for k2 in ks[a_i + 1:]:
            c1, c2, p1, p2 = (rows[k1].get("CE"), rows[k2].get("CE"), rows[k1].get("PE"), rows[k2].get("PE"))
            if not all((c1, c2, p1, p2)):
                continue
            w = k2 - k1
            if all(x.get("ask") and x.get("bid") for x in (c1, c2, p1, p2)):
                cost = (c1["ask"] - c2["bid"]) + (p2["ask"] - p1["bid"])
                recv = (c1["bid"] - c2["ask"]) + (p2["bid"] - p1["ask"])
                if cost > 0:
                    lend = math.log(w / cost) / T * 100
                    if best_lend is None or lend > best_lend["rate"]:
                        best_lend = {"k1": k1, "k2": k2, "cost": round(cost, 2), "rate": round(lend, 2)}
                if recv > 0:
                    bor = math.log(w / recv) / T * 100
                    if best_borrow is None or bor < best_borrow["rate"]:
                        best_borrow = {"k1": k1, "k2": k2, "recv": round(recv, 2), "rate": round(bor, 2)}
    res["boxLend"], res["boxBorrow"] = best_lend, best_borrow
    if fut and T_fut and T_fut > 0:
        fair = spot * math.exp(carry / 100 * T_fut)
        res["fut"] = round(fut, 2)
        res["futFair"] = round(fair, 2)
        res["futRich"] = round(fut - fair, 2)
        res["futCarry"] = round(math.log(fut / spot) / T_fut * 100, 2)
    return res


# ---- per-index live state ----------------------------------------------------------------------------
class _Live:
    def __init__(self) -> None:
        self.day: date | None = None
        self.hist: dict[str, deque] = {}          # contract -> deque[(minute, vol, oi, ltp)]
        self.flagged: dict[str, int] = {}         # contract -> minute last flagged
        self.blasted: dict[str, int] = {}
        self.snap_at = -99
        self.parity: dict = {}
        self.pos_parity: dict = {}


class InsightService:
    def __init__(self, ctx, options: Callable[[], Any]):
        self.ctx = ctx
        self.options = options
        self.live: dict[str, _Live] = {}
        self.surf: dict[str, dict] = {}
        for k in ("NIFTY", "SENSEX"):
            try:
                self.surf[k] = json.loads(ctx.store.kv_get(f"surface:{k}") or "{}")
            except ValueError:
                self.surf[k] = {}
        self.surf_at: dict[str, float] = {}
        self.ev: dict[str, dict] = {}
        self._ev_key: dict[str, tuple] = {}
        self._ev_task: dict[str, asyncio.Task] = {}

    def _l(self, key: str, day: date) -> _Live:
        st = self.live.get(key)
        if st is None or st.day != day:
            st = self.live[key] = _Live()
            st.day = day
        return st

    # ---- hook: called by the options service after every chain poll -------------------------------
    def on_poll(self, s, i: int, live: bool, day: date, ticks: dict, lots: dict) -> dict:
        st = self._l(s.key, day)
        now = now_ist()
        extras: dict[str, Any] = {"vix": s.vix, "fut": s.fut}
        try:
            if s.near_exp and s.spot:
                T = quant.years_to(s.near_exp, now)
                fexp = monthly_expiry(s.key, day)
                Tf = quant.years_to(fexp, now) if fexp else None
                st.parity = parity(s.rows, s.spot, T, s.fut, Tf)
                if s.pos_exp and s.pos_exp != s.near_exp and s.pos_rows:
                    st.pos_parity = parity(s.pos_rows, s.spot, quant.years_to(s.pos_exp, now))
                else:
                    st.pos_parity = {}
                for k in ("fwd", "carry", "futRich"):
                    if st.parity.get(k) is not None:
                        extras[k] = st.parity[k]
            if live and 0 < i <= SESSION_MINUTES and s.rows and s.spot:
                self._uoa(s, st, i, day, lots.get(s.key))
                self._blasts(s, st, i, day, ticks)
                if i - st.snap_at >= SNAP_EVERY:
                    self._snapshot(s, st, i, day)
        except Exception:
            log.exception("%s insights", s.key)
        self._maybe_ev(s, i, day, lots.get(s.key))
        return extras

    # ---- 2. unusual options activity --------------------------------------------------------------
    def _uoa(self, s, st: _Live, i: int, day: date, lot: int | None) -> None:
        rows, spot = s.rows, s.spot
        step = _step(rows)
        atm = min(rows, key=lambda k: abs(k - spot))
        cur: list[dict] = []
        for k in rows:
            if abs(k - atm) > NEAR_STEPS * step + 1e-6:
                continue
            for typ in ("CE", "PE"):
                r = rows[k].get(typ)
                if not r or not r.get("sym") or r.get("ltp") is None:
                    continue
                h = st.hist.setdefault(r["sym"], deque(maxlen=120))
                if h and h[-1][0] == i:
                    h.pop()
                h.append((i, float(r.get("vol") or 0), float(r.get("oi") or 0), float(r["ltp"])))
                past = [x for x in h if i - 7 <= x[0] <= i - 5]
                if not past:
                    continue
                p5 = past[-1]
                dv5 = h[-1][1] - p5[1]
                old = [x for x in h if x[0] <= i - 35]
                base = (p5[1] - old[-1][1]) / max(1, (p5[0] - old[-1][0]) / 5) if old else None
                cur.append({"k": k, "typ": typ, "sym": r["sym"], "dv5": dv5, "base": base, "doi": h[-1][2] - p5[2],
                            "oi0": p5[2], "dp": h[-1][3] - p5[3], "ltp": h[-1][3], "away": round((k - atm) / step)})
        if not cur:
            return
        atm_turn = [c["dv5"] * c["ltp"] for c in cur if abs(c["away"]) <= 2]
        floor = max(25e5, 0.25 * median(atm_turn)) if atm_turn else 25e5
        for c in cur:
            if c["base"] is None or c["dv5"] <= 0:
                continue
            peers = [x["dv5"] for x in cur if x["typ"] == c["typ"] and x is not c and abs(x["away"] - c["away"]) <= 3]
            peer = median(peers) if peers else 0.0
            r_self = c["dv5"] / max(c["base"], 1.0)
            r_peer = c["dv5"] / max(peer, 1.0)
            turnover = c["dv5"] * c["ltp"]
            oi_pct = c["doi"] / c["oi0"] * 100 if c["oi0"] else 0.0
            burst = r_self >= 4 and r_peer >= 2.5 and turnover >= floor
            oi_burst = abs(oi_pct) >= 8 and abs(c["doi"]) * c["ltp"] >= floor
            if not (burst or oi_burst) or i - st.flagged.get(c["sym"], -99) < UOA_COOLDOWN:
                continue
            st.flagged[c["sym"]] = i
            if abs(oi_pct) < 1:
                kind = "Churn"
            elif c["doi"] > 0:
                kind = "Buying" if c["dp"] >= 0 else "Writing"
            else:
                kind = "Short covering" if c["dp"] >= 0 else "Long unwinding"
            score = round(math.log2(max(r_self, 1)) + math.log2(max(r_peer, 1)) + min(abs(oi_pct) / 8, 2), 2)
            ev = {"kind": kind, "strike": c["k"], "type": c["typ"], "sym": c["sym"], "away": c["away"],
                  "score": score, "xSelf": round(r_self, 1), "xPeer": round(r_peer, 1), "turnover": round(turnover),
                  "dvol": int(c["dv5"]), "doi": int(c["doi"]), "oiPct": round(oi_pct, 1), "ltp": round(c["ltp"], 2),
                  "dp": round(c["dp"], 2), "lean": LEAN.get((c["typ"], kind), 0), "t": label(i),
                  "lots": round(c["dv5"] / lot) if lot else None}
            self.ctx.store.uoa_add(day, s.key, i, ev)
            asyncio.create_task(self.ctx.hub.broadcast({"type": "uoa", "idx": s.key, "ev": ev}))

    # ---- 1. gamma blasts: an out-of-the-money premium multiplying as the index runs at it ------------
    def _blasts(self, s, st: _Live, i: int, day: date, ticks: dict) -> None:
        if not s.near_exp or (s.near_exp - day).days > 1:
            return
        rows, spot = s.rows, s.spot
        step = _step(rows)
        for k in rows:
            for typ in ("CE", "PE"):
                otm = (k - spot) if typ == "CE" else (spot - k)
                if not (0 < otm <= 4 * step):
                    continue
                r = rows[k].get(typ)
                if not r or not r.get("sym") or not r.get("ltp"):
                    continue
                t = ticks.get(r["sym"]) or {}
                old = [t[m] for m in range(i - 12, i - 8) if m in t]
                if not old or old[-1] <= 0:
                    continue
                x = r["ltp"] / old[-1]
                if x >= 1.8 and r["ltp"] >= 3 and i - st.blasted.get(r["sym"], -99) >= 15:
                    st.blasted[r["sym"]] = i
                    self.ctx.store.uoa_add(day, s.key, i, {
                        "kind": "Gamma blast", "strike": k, "type": typ, "sym": r["sym"], "x": round(x, 2),
                        "from": round(old[-1], 2), "to": round(r["ltp"], 2), "away": round(otm / step, 1),
                        "score": round(3 + math.log2(x), 2), "lean": 1 if typ == "CE" else -1, "t": label(i)})

    # ---- 9. OI ladder snapshot every 5 minutes -----------------------------------------------------
    def _snapshot(self, s, st: _Live, i: int, day: date) -> None:
        rows, spot = s.rows, s.spot
        step = _step(rows)
        lad = [[k, int((rows[k].get("CE") or {}).get("oi") or 0), int((rows[k].get("PE") or {}).get("oi") or 0)]
               for k in sorted(rows) if abs(k - spot) <= 12 * step]
        self.ctx.store.oi_put(day, s.key, i, {"spot": spot, "rows": lad})
        st.snap_at = i

    # ---- 5. expected value --------------------------------------------------------------------------
    def _maybe_ev(self, s, i: int, day: date, lot: int | None) -> None:
        sg = s.sugg or {}
        ideas = []
        for h in ("intraday", "positional"):
            for side in ("buy", "sell"):
                x = (sg.get(h) or {}).get(side) or {}
                if x.get("action"):
                    ideas.append((h, side, tuple((leg["sym"], leg["price"]) for leg in x["legs"]), x.get("entry")))
        open_ids = tuple(t["id"] for t in self.ctx.store.journal("WHERE status='open' AND idx=?", (s.key,)))
        key = (tuple(ideas), open_ids, i // EV_EVERY)
        task = self._ev_task.get(s.key)
        if self._ev_key.get(s.key) == key or (task and not task.done()) or not s.spot:
            return
        self._ev_key[s.key] = key
        snap = self._ev_inputs(s, i, day)
        if snap is None:
            return

        async def go() -> None:
            try:
                res = await asyncio.to_thread(_ev_compute, snap, self.ctx.store.journal(
                    "WHERE status='open' AND idx=?", (s.key,)))
                self.ev[s.key] = res
            except Exception:
                log.exception("%s expected value", s.key)

        self._ev_task[s.key] = asyncio.create_task(go())

    def _ev_inputs(self, s, i: int, day: date) -> dict | None:
        iv = (s.m or {}).get("atmIv")
        if not iv:
            return None
        legs_iv: dict[str, tuple] = {}
        for rows, exp in ((s.rows, s.near_exp), (s.pos_rows, s.pos_exp)):
            for k, r in (rows or {}).items():
                for typ, row in r.items():
                    if row.get("sym"):
                        legs_iv.setdefault(row["sym"], (k, typ, row.get("iv"), row.get("ltp"), exp))
        return {"key": s.key, "spot": s.spot, "minute": max(0, min(i, SESSION_MINUTES)), "day": day,
                "iv": iv, "piv": (s.pm or {}).get("atmIv") or iv, "rv": quant.realised_vol(s.closes or []),
                "sugg": json.loads(json.dumps(s.sugg or {}, default=str)), "legs": legs_iv,
                "near": s.near_exp, "pos": s.pos_exp, "at": label(i)}

    # ---- 10. volatility surface sweep --------------------------------------------------------------
    async def run(self) -> None:
        await asyncio.sleep(90)
        while True:
            try:
                await self._sweep()
            except Exception:
                log.exception("surface sweep")
            await asyncio.sleep(60)

    async def _sweep(self) -> None:
        from .fyers.client import FyersError, NotLoggedIn
        from .options import INDICES, _parse
        o = self.options()
        if o is None or o.day is None:
            return
        lim = self.ctx.limiter
        if lim.used > lim.budget - 700:
            return
        open_ = phase(now_ist()) == "open"
        for key, s in o.st.items():
            have = self.surf.get(key) or {}
            fresh = have.get("day") == o.day.isoformat()
            if time.time() - self.surf_at.get(key, 0) < SURFACE_EVERY or (fresh and not open_):
                continue
            skip = {s.near_exp, s.pos_exp}
            extra = [e for e in s.exps if e[0] not in skip][:SURFACE_EXTRA]
            if not extra:
                continue
            got = {}
            for exp, ts in extra:
                try:
                    _, rows, _, _ = _parse(await self.ctx.client.option_chain(INDICES[key]["und"], 15, ts, low=True))
                except NotLoggedIn:
                    return
                except FyersError as exc:
                    log.info("%s surface %s: %s", key, exp, exc)
                    continue
                got[exp.isoformat()] = [[k, (r.get("CE") or {}).get("iv"), (r.get("PE") or {}).get("iv"),
                                         _mid(r.get("CE")), _mid(r.get("PE"))] for k, r in sorted(rows.items())]
            self.surf_at[key] = time.time()
            if got:
                self.surf[key] = {"day": o.day.isoformat(), "at": now_ist().strftime("%H:%M"), "exp": got}
                self.ctx.store.kv_set(f"surface:{key}", json.dumps(self.surf[key]))

    # ================================== payloads ======================================================
    def payload(self, key: str, part: str, day: date | None = None) -> dict:
        o = self.options()
        s = o.st[key] if o else None
        today = o.day if o and o.day else now_ist().date()
        fn = {"expiry": self.expiry, "activity": self.activity, "parity": self.parity_view, "surface": self.surface,
              "walls": self.walls, "story": self.story, "ev": self.ev_view}.get(part)
        if fn is None:
            raise KeyError(part)
        return fn(key, s, day or today, today)

    # ---- 5 ------------------------------------------------------------------------------------------
    def ev_view(self, key: str, s, day: date, today: date) -> dict:
        return self.ev.get(key) or {"pending": True}

    # ---- 2 ------------------------------------------------------------------------------------------
    def activity(self, key: str, s, day: date, today: date) -> dict:
        evs = [e for e in self.ctx.store.uoa_get(day, key) if e.get("kind") != "Gamma blast"]
        lean = sum(e.get("lean", 0) * e.get("score", 0) for e in evs[-40:])
        by: dict[str, int] = {}
        for e in evs:
            by[e["kind"]] = by.get(e["kind"], 0) + 1
        return {"day": day.isoformat(), "events": evs[::-1][:200], "counts": by, "lean": round(lean, 1),
                "days": [d.isoformat() for d in self.ctx.store.series_days(key, limit=10)]}

    # ---- 4 ------------------------------------------------------------------------------------------
    def parity_view(self, key: str, s, day: date, today: date) -> dict:
        st = self.live.get(key)
        hist = []
        for i, v in sorted(self.ctx.store.series_get(day, key).items()):
            if v.get("fwd") is not None and v.get("spot"):
                hist.append([i, round(v["fwd"] - v["spot"], 2), v.get("futRich"), v.get("carry")])
        return {"near": st.parity if st else {}, "pos": st.pos_parity if st else {},
                "nearExp": s.near_exp.isoformat() if s and s.near_exp else None,
                "posExp": s.pos_exp.isoformat() if s and s.pos_exp else None,
                "futExp": (monthly_expiry(key, today) or today).isoformat(), "spot": s.spot if s else None,
                "hist": hist}

    # ---- 1 ------------------------------------------------------------------------------------------
    def expiry(self, key: str, s, day: date, today: date) -> dict:
        if s is None or not s.rows or not s.spot or not s.near_exp:
            return {"pending": True}
        now = now_ist()
        rows, spot = s.rows, s.spot
        step = _step(rows)
        atm = min(rows, key=lambda k: abs(k - spot))
        T = quant.years_to(s.near_exp, now)
        tdl = quant.trading_days_between(today, s.near_exp)
        iv = (s.m or {}).get("atmIv") or 12.0
        # settle probability per strike (each strike's out-of-the-money IV)
        ks = [k for k in sorted(rows) if abs(k - atm) <= 10 * step]
        ivs = []
        for k in ks:
            r = rows[k].get("CE" if k >= spot else "PE") or {}
            ivs.append(r.get("iv") or iv)
        probs = quant.settle_probs(spot, ks, ivs, T, step)
        oi_tot = sum(((rows[k].get("CE") or {}).get("oi") or 0) + ((rows[k].get("PE") or {}).get("oi") or 0) for k in ks) or 1
        pins = [{"k": k, "p": round(float(p), 4), "iv": ivs[j], "tail": j in (0, len(ks) - 1),
                 "ce": (rows[k].get("CE") or {}).get("oi") or 0, "pe": (rows[k].get("PE") or {}).get("oi") or 0}
                for j, (k, p) in enumerate(zip(ks, probs))]
        for p in pins:
            p["oiShare"] = round((p["ce"] + p["pe"]) / oi_tot, 4)
        sd = spot * iv / 100 * math.sqrt(T)
        # straddle now and its decay over the next hour (theory, constant IV)
        ce, pe = (rows[atm].get("CE") or {}), (rows[atm].get("PE") or {})
        strad = (ce.get("ltp") or 0) + (pe.get("ltp") or 0)
        th_now = float(quant.bs_price(spot, atm, T, iv, True) + quant.bs_price(spot, atm, T, iv, False))
        T1 = quant.years_to(s.near_exp, now + timedelta(hours=1))
        th_1h = float(quant.bs_price(spot, atm, T1, iv, True) + quant.bs_price(spot, atm, T1, iv, False))
        # today's normalised straddle curve, the same days-to-expiry in the past, and theory
        ser = self.ctx.store.series_get(today, key)
        today_curve = _norm_curve(ser)
        past = []
        exp_days = weekly_expiries(key, today - timedelta(days=120), today + timedelta(days=10))
        for d in self.ctx.store.series_days(key, before=today, limit=60):
            nxt = min((e for e in exp_days if e >= d), default=None)
            if nxt is None or quant.trading_days_between(d, nxt) != tdl:
                continue
            c = _norm_curve(self.ctx.store.series_get(d, key))
            if c:
                past.append({"d": d.isoformat(), "c": c})
            if len(past) >= 8:
                break
        normal = _avg_curves([p["c"] for p in past])
        theory = _theory_curve(tdl)
        buckets = _decay_buckets(theory, normal, today_curve)
        blasts = [e for e in self.ctx.store.uoa_get(today, key) if e.get("kind") == "Gamma blast"][::-1]
        inner = [p for p in pins if not p["tail"]]
        top = max(inner, key=lambda p: p["p"]) if inner else None
        return {
            "expiry": s.near_exp.isoformat(), "daysLeft": (s.near_exp - today).days, "tradingDaysLeft": tdl,
            "isExpiry": s.near_exp == today, "minutesLeft": max(0, round(T * 365 * 1440)),
            "spot": spot, "atm": atm, "step": step, "iv": iv, "sd": round(sd, 1),
            "range": [round(spot - sd), round(spot + sd)], "maxPain": (s.m or {}).get("maxPain"),
            "straddle": round(strad, 2), "theoryStraddle": round(th_now, 2), "decay1h": round(th_now - th_1h, 2),
            "pins": pins, "topPin": top, "curve": today_curve, "normal": normal, "theory": theory,
            "pastDays": [p["d"] for p in past], "buckets": buckets, "blasts": blasts[:30],
        }

    # ---- 9 ------------------------------------------------------------------------------------------
    def walls(self, key: str, s, day: date, today: date) -> dict:
        ser = self.ctx.store.series_get(day, key)
        pts = [[i, v.get("spot"), v.get("sup"), v.get("res"), v.get("mp")] for i, v in sorted(ser.items())
               if v.get("spot") and (i % 5 == 0 or i == max(ser))]
        days = []
        for d in self.ctx.store.series_days(key, before=day + timedelta(days=1), limit=6)[::-1]:
            sd = self.ctx.store.series_get(d, key)
            if not sd:
                continue
            last = sd[max(sd)]
            first = sd[min(sd)]
            days.append({"d": d.isoformat(), "spot": last.get("spot"), "sup": last.get("sup"), "res": last.get("res"),
                         "mp": last.get("mp"), "pcr": last.get("pcr"), "sup0": first.get("sup"), "res0": first.get("res")})
        snaps = self.ctx.store.oi_get(day, key)
        return {"day": day.isoformat(), "pts": pts, "days": days,
                "snaps": [{"i": i, "t": label(i), **v} for i, v in sorted(snaps.items())],
                "dayList": [d.isoformat() for d in self.ctx.store.series_days(key, limit=10)]}

    # ---- 8 ------------------------------------------------------------------------------------------
    def story(self, key: str, s, day: date, today: date) -> dict:
        return build_story(self.ctx.store, key, day, s if day == today else None)

    # ---- 10 -----------------------------------------------------------------------------------------
    def surface(self, key: str, s, day: date, today: date) -> dict:
        if s is None or not s.spot:
            return {"pending": True}
        now = now_ist()
        series = []

        def add(exp: date | None, pts: list[list]) -> None:
            if exp is None or not pts:
                return
            T = quant.years_to(exp, now)
            fwd = s.spot * math.exp(quant.RISK_FREE * T)
            xs, ys = [], []
            for k, civ, piv, *_ in pts:
                v = civ if k >= fwd else piv
                if v and 0.5 < v < 150:
                    xs.append(k / fwd - 1)
                    ys.append(float(v))
            if len(xs) < 4:
                return
            order = np.argsort(xs)
            xs_a, ys_a = np.asarray(xs)[order], np.asarray(ys)[order]
            grid = np.round(np.arange(-0.08, 0.0801, 0.005), 4)
            iv = np.interp(grid, xs_a, ys_a, left=np.nan, right=np.nan)
            series.append({"exp": exp.isoformat(), "days": (exp - today).days, "T": T,
                           "atm": round(float(np.interp(0.0, xs_a, ys_a)), 2),
                           "skew": round(float(np.interp(-0.03, xs_a, ys_a) - np.interp(0.03, xs_a, ys_a)), 2)
                           if xs_a[0] <= -0.03 and xs_a[-1] >= 0.03 else None,
                           "iv": [None if math.isnan(x) else round(float(x), 2) for x in iv]})

        def compact(rows: dict) -> list[list]:
            return [[k, (r.get("CE") or {}).get("iv"), (r.get("PE") or {}).get("iv")] for k, r in sorted(rows.items())]

        add(s.near_exp, compact(s.rows))
        if s.pos_exp != s.near_exp:
            add(s.pos_exp, compact(s.pos_rows))
        extra = self.surf.get(key) or {}
        for e, pts in (extra.get("exp") or {}).items():
            d = date.fromisoformat(e)
            if d >= today and d not in (s.near_exp, s.pos_exp):
                add(d, pts)
        series.sort(key=lambda x: x["exp"])
        return {"grid": [round(x, 4) for x in np.arange(-0.08, 0.0801, 0.005)], "expiries": series,
                "sweptAt": extra.get("at"), "sweptDay": extra.get("day"), "spot": s.spot}


# ---- helpers ----------------------------------------------------------------------------------------
def _norm_curve(ser: dict[int, dict]) -> list[list]:
    """Straddle through the day as a share of its value in the first minutes, every 5 minutes."""
    pts = [(i, v.get("straddle")) for i, v in sorted(ser.items()) if v.get("straddle")]
    if not pts:
        return []
    ref = next((x for i, x in pts if i >= 1), pts[0][1])
    return [[i, round(x / ref, 4)] for i, x in pts if i % 5 == 0 or i == pts[-1][0]]


def _avg_curves(curves: list[list[list]]) -> list[list]:
    if not curves:
        return []
    out = []
    for i in range(0, SESSION_MINUTES + 1, 5):
        vals = []
        for c in curves:
            m = dict((a, b) for a, b in c)
            if i in m:
                vals.append(m[i])
        if len(vals) >= max(1, len(curves) // 2):
            out.append([i, round(float(np.mean(vals)), 4), round(float(np.min(vals)), 4), round(float(np.max(vals)), 4)])
    return out


def _theory_curve(trading_days_left: int) -> list[list]:
    """Constant-IV straddle (∝ √remaining variance) through today, relative to the open."""
    W = quant._W
    on = quant.OVERNIGHT_SHARE

    def remaining(i: int) -> float:
        today_left = (1 - on) * W[i:].sum()
        return today_left + trading_days_left * 1.0 if trading_days_left > 0 else today_left

    r0 = remaining(0)
    return [[i, round(math.sqrt(max(remaining(i), 1e-9) / r0), 4)] for i in range(0, SESSION_MINUTES + 1, 5)]


def _decay_buckets(theory: list, normal: list, today: list) -> list[dict]:
    """Share of today's straddle decay in each 30-minute window: theory, past days, today so far."""
    def at(c: list, i: int) -> float | None:
        m = dict((x[0], x[1]) for x in c)
        return m.get(i)

    out = []
    tot = {"theory": (at(theory, 0) or 1) - (at(theory, 375) or at(theory, 370) or 0)}
    for a in range(0, 375, 30):
        b = min(a + 30, 375 if a + 30 > 360 else a + 30)
        row = {"from": label(a), "to": label(b)}
        for name, c in (("theory", theory), ("normal", normal), ("today", today)):
            x, y = at(c, a), at(c, b - b % 5)
            row[name] = round(x - y, 4) if x is not None and y is not None else None
        out.append(row)
    for name in ("theory", "normal"):
        s = sum(r[name] for r in out if r[name] is not None)
        for r in out:
            if r[name] is not None and s > 0:
                r[name + "Share"] = round(r[name] / s, 3)
    return out


def _ev_compute(snap: dict, open_trades: list[dict]) -> dict:
    day: date = snap["day"]
    res: dict[str, Any] = {"at": snap["at"], "iv": snap["iv"], "rv": round(snap["rv"], 2) if snap["rv"] else None,
                           "sugg": {}, "trades": {}}

    def legs_for(legs: list[dict]) -> list[dict] | None:
        out = []
        for leg in legs:
            info = snap["legs"].get(leg["sym"])
            if info is None:
                return None
            k, typ, iv, ltp, exp = info
            if not iv:
                iv = snap["iv"]
            out.append({"strike": k, "type": typ, "iv": float(iv), "expiry": exp})
        return out

    def run(legs: list[dict], side: str, entry: float, sl: float, tgt: float, sl_idx, horizon: str, lot) -> dict:
        exp = legs[0]["expiry"]
        tdl = quant.trading_days_between(day, exp) if exp else 0
        common = dict(spot=snap["spot"], minute=snap["minute"], today=day, legs=legs, side=side, entry=entry,
                      sl=sl, target=tgt, sl_idx=sl_idx, horizon=horizon, expiry=exp, lot=lot,
                      trading_days_to_expiry=tdl)
        base_iv = snap["iv"] if horizon == "intraday" else snap["piv"]
        out = {"implied": quant.simulate_trade(vol=base_iv, calendar=True, **common)}
        if snap["rv"]:
            out["realised"] = quant.simulate_trade(vol=snap["rv"], calendar=False, **common)
        return out

    for h in ("intraday", "positional"):
        for side in ("buy", "sell"):
            x = ((snap["sugg"].get(h) or {}).get(side)) or {}
            if not x.get("action"):
                continue
            legs = legs_for(x["legs"])
            if legs is None:
                continue
            res["sugg"].setdefault(h, {})[side] = run(legs, x["action"], x["entry"], x["sl"], x["target"],
                                                     x.get("slIdx"), h, x.get("lot"))
    for t in open_trades:
        legs = legs_for(t["legs"])
        if legs is None:
            continue
        try:
            res["trades"][str(t["id"])] = run(legs, t["side"], t["entry"], t["sl"], t["target"], t.get("sl_idx"),
                                             t["horizon"], t.get("lot"))
        except Exception:
            log.exception("EV for trade %s", t["id"])
    return res


# ---- 8. story of the day ------------------------------------------------------------------------------
def build_story(store, key: str, day: date, s=None) -> dict:
    ser = store.series_get(day, key)
    ev: list[dict] = []
    if not ser:
        return {"day": day.isoformat(), "path": [], "events": [], "days": [d.isoformat() for d in store.series_days(key, limit=10)]}
    items = sorted(ser.items())
    spots = [(i, v["spot"]) for i, v in items if v.get("spot")]
    path = [[i, round(x, 2)] for i, x in spots]
    prev_days = store.series_days(key, before=day, limit=1)
    pc = None
    if s is not None and s.pc:
        pc = s.pc
    elif prev_days:
        ps = store.series_get(prev_days[0], key)
        pc = ps[max(ps)].get("spot") if ps else None
    first = spots[0][1] if spots else None
    atr = (s.atr if s is not None and s.atr else None) or (first * 0.009 if first else 100)
    opened = s.open if s is not None and s.open else (first if spots and spots[0][0] <= 3 else None)

    def add(i: int, kind: str, title: str, text: str, tone: int = 0, go: str = "oi", sev: int = 1) -> None:
        ev.append({"i": i, "t": label(i), "kind": kind, "title": title, "text": text, "tone": tone, "go": go, "sev": sev})

    # gap
    if pc and opened:
        g = (opened / pc - 1) * 100
        if abs(g) >= 0.25:
            add(0, "gap", f"Gap {'up' if g > 0 else 'down'} {g:+.2f}%",
                f"Opened {opened - pc:+.0f} pts from the previous close {pc:,.0f}.", 1 if g > 0 else -1, "oi", 2)
    if spots and spots[0][0] > 15:
        add(spots[0][0], "info", "Recording starts", "The app was not recording before this minute, so earlier "
            "events (opening range, walls, PCR) are missing for this part of the day.", 0, "oi")
    # opening range and its break
    orng = [x for i, x in spots if i <= 15]
    if len(orng) >= 3:
        hi, lo = max(orng), min(orng)
        up = dn = False
        for i, x in spots:
            if i <= 15:
                continue
            if not up and x > hi + 0.05 * atr:
                up = True
                add(i, "orb", "Opening-range breakout", f"Above the first 15 minutes' high {hi:,.0f}.", 1, "oi", 2)
            if not dn and x < lo - 0.05 * atr:
                dn = True
                add(i, "orb", "Opening-range breakdown", f"Below the first 15 minutes' low {lo:,.0f}.", -1, "oi", 2)
    # new day highs / lows after the first hour (with a cool-down)
    hi = lo = None
    last_h = last_l = -99
    for i, x in spots:
        if hi is None:
            hi = lo = x
            continue
        if i > 60 and x > hi + 0.15 * atr and i - last_h >= 30:
            add(i, "high", "New day high", f"{x:,.0f}, {x - hi:+.0f} pts above the earlier high.", 1, "oi")
            last_h = i
        if i > 60 and x < lo - 0.15 * atr and i - last_l >= 30:
            add(i, "low", "New day low", f"{x:,.0f}, {x - lo:+.0f} pts below the earlier low.", -1, "oi")
            last_l = i
        hi, lo = max(hi, x), min(lo, x)
    # VIX spikes
    vix = [(i, v["vix"]) for i, v in items if v.get("vix")]
    last_v = -99
    for j, (i, x) in enumerate(vix):
        back = [y for k, y in vix[max(0, j - 20):j] if i - 15 <= k < i]
        if back and x / back[0] - 1 >= 0.04 and i - last_v >= 30:
            add(i, "vix", f"VIX spike {100 * (x / back[0] - 1):+.1f}%", f"India VIX {back[0]:.2f} → {x:.2f} in 15 minutes: "
                "fear is being priced in.", -1, "oi", 2)
            last_v = i
    # wall shifts (must hold 3 minutes)
    for field, name, tone in (("res", "Call wall", 1), ("sup", "Put wall", 1)):
        cur, cand, since = None, None, 0
        for i, v in items:
            x = v.get(field)
            if x is None:
                continue
            if cur is None:
                cur = x
                continue
            if x != cur:
                if x == cand:
                    since += 1
                else:
                    cand, since = x, 1
                if since >= 3:
                    t = tone if x > cur else -tone
                    add(i, "wall", f"{name} moved {cur:,.0f} → {x:,.0f}",
                        f"The biggest {'call' if field == 'res' else 'put'} open interest shifted "
                        f"{'up' if x > cur else 'down'}: {'resistance' if field == 'res' else 'support'} "
                        f"{'is rising' if x > cur else 'is falling'}.", t, "walls")
                    cur, cand, since = x, None, 0
            else:
                cand, since = None, 0
    # PCR crossing 1 (with a band)
    state = None
    for i, v in items:
        p = v.get("pcr")
        if p is None:
            continue
        new = "hi" if p >= 1.05 else "lo" if p <= 0.95 else state
        if state is not None and new != state:
            add(i, "pcr", f"PCR {'above' if new == 'hi' else 'below'} 1 ({p:.2f})",
                "Put writers now outweigh call writers." if new == "hi" else "Call writers now outweigh put writers.",
                1 if new == "hi" else -1, "oi")
        state = new
    # intraday view changes
    prev = None
    for i, v in items:
        sc = v.get("score")
        if sc is None:
            continue
        b = "Bullish" if sc >= 4 else "Bearish" if sc <= -4 else "Sideways"
        if prev is not None and b != prev:
            add(i, "view", f"Intraday view → {b}", f"Rule score {sc:+d} of ±10.", 1 if b == "Bullish" else -1 if b == "Bearish" else 0, "oi")
        prev = b
    # unusual activity and gamma blasts
    for u in store.uoa_get(day, key):
        if u.get("kind") == "Gamma blast":
            add(u["i"], "blast", f"Gamma blast {u['strike']:,.0f} {u['type']} ×{u.get('x')}",
                f"Premium {u.get('from')} → {u.get('to')} in about 10 minutes.", u.get("lean", 0), "expiry", 2)
        elif u.get("score", 0) >= 6:
            add(u["i"], "uoa", f"{u['kind']} {u['strike']:,.0f} {u['type']}",
                f"Volume ×{u.get('xSelf')} its own pace, ×{u.get('xPeer')} its neighbours; OI {u.get('oiPct'):+.1f}%.",
                u.get("lean", 0), "activity")
    # big market news
    t0 = int(datetime.combine(day, datetime.min.time(), IST).replace(hour=9, minute=15).timestamp())
    picked: dict[int, tuple] = {}            # one market headline per 30 minutes: the strongest-toned one
    for n in store.news(since=t0, limit=300):
        if n["ts"] > t0 + SESSION_MINUTES * 60:
            continue
        ai = n.get("ai") or {}
        scope = ai.get("scope") or n.get("scope")
        sent = ai.get("sent") if ai.get("sent") is not None else n.get("sent")
        if scope in ("market", "global") and sent is not None and abs(sent) >= 2:
            i = (n["ts"] - t0) // 60
            b = i // 30
            if b not in picked or abs(sent) > abs(picked[b][1]["sent"]):
                picked[b] = (i, {**n, "sent": sent})
    for i, n in picked.values():
        add(i, "news", n["title"][:90], f"{n.get('src')}: tone {n['sent']:+d}.", 1 if n["sent"] > 0 else -1, "market")
    # paper trades
    for t in store.journal("WHERE d=? AND idx=?", (day.isoformat(), key)):
        try:
            hh, mm = map(int, t["t"].split(":"))
            i = (hh * 60 + mm) - (9 * 60 + 15)
        except (ValueError, AttributeError):
            continue
        legs = " + ".join(f"{x['strike']:.0f} {x['type']}" for x in t["legs"])
        add(i, "trade", f"Paper {t['side'].lower()} {t['horizon']}: {legs}", f"Entry {t['entry']}, {t['status']}"
            + (f", P&L {t['pnl']:+.0f}" if t.get("pnl") is not None else ""), 0, "journal")
    # expiry pin
    last_i, last = items[-1]
    if day in weekly_expiries(key, day, day) and last.get("spot") and last.get("mp") and last_i >= 300:
        strad = [v.get("straddle") for _, v in items if v.get("straddle")]
        if strad and abs(last["spot"] - last["mp"]) <= 0.6 * (last.get("spot") * 0.002 + 25) and strad[-1] < 0.35 * strad[0]:
            add(last_i, "pin", f"Pinned near max pain {last['mp']:,.0f}",
                f"Spot {last['spot']:,.0f}; the straddle lost {100 * (1 - strad[-1] / strad[0]):.0f}% today.", 0, "expiry", 2)
    ev.sort(key=lambda e: (e["i"], -e["sev"]))
    return {"day": day.isoformat(), "pc": pc, "path": path, "events": ev,
            "days": [d.isoformat() for d in store.series_days(key, limit=10)]}

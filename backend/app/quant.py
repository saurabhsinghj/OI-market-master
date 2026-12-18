"""Option maths shared by the deep-analytics features: vectorised Black-Scholes, implied volatility,
risk-neutral probabilities, put-call parity, box spreads and a Monte Carlo of the paper-trade exit rules.

Index options in India are European and cash-settled, so Black-Scholes with a continuous carry is the
right base model. Volatilities are in percent a year (as the chain gives them), times in years.
"""
from __future__ import annotations

import math
import os
from datetime import date, datetime, time as dtime

import numpy as np
from scipy.special import ndtr

from . import config  # noqa: F401  (loads .env, so RISK_FREE can be set there)
from .clock import IST, SESSION_MINUTES

RISK_FREE = float(os.getenv("RISK_FREE", "6.5")) / 100      # a year, continuous; roughly the 91-day T-bill
EXPIRY_TIME = dtime(15, 30)
TRADING_DAYS = 252
OVERNIGHT_SHARE = 0.25      # share of a day's variance that arrives between the close and the next open


def years_to(expiry: date, now: datetime) -> float:
    """Calendar time to expiry (15:30 IST) in years; never below one minute."""
    end = datetime.combine(expiry, EXPIRY_TIME, IST)
    return max((end - now).total_seconds(), 60.0) / (365.0 * 86400.0)


def _arr(*xs):
    return [np.asarray(x, dtype=float) for x in xs]


def bs_price(S, K, T, iv, call, r: float = RISK_FREE, q: float = 0.0):
    """Black-Scholes price. iv in % a year; call is a bool or bool array."""
    S, K, T, v = _arr(S, K, T, np.asarray(iv, dtype=float) / 100)
    v = np.maximum(v, 1e-4)
    T = np.maximum(T, 1e-9)
    sq = v * np.sqrt(T)
    d1 = (np.log(S / K) + (r - q + 0.5 * v * v) * T) / sq
    d2 = d1 - sq
    c = S * np.exp(-q * T) * ndtr(d1) - K * np.exp(-r * T) * ndtr(d2)
    p = K * np.exp(-r * T) * ndtr(-d2) - S * np.exp(-q * T) * ndtr(-d1)
    return np.where(np.asarray(call, dtype=bool), c, p)


def bs_greeks(S, K, T, iv, call, r: float = RISK_FREE, q: float = 0.0) -> dict:
    S, K, T, v = _arr(S, K, T, np.asarray(iv, dtype=float) / 100)
    v = np.maximum(v, 1e-4)
    T = np.maximum(T, 1e-9)
    sq = v * np.sqrt(T)
    d1 = (np.log(S / K) + (r - q + 0.5 * v * v) * T) / sq
    pdf = np.exp(-0.5 * d1 * d1) / math.sqrt(2 * math.pi)
    call = np.asarray(call, dtype=bool)
    delta = np.where(call, np.exp(-q * T) * ndtr(d1), np.exp(-q * T) * (ndtr(d1) - 1))
    gamma = np.exp(-q * T) * pdf / (S * sq)
    vega = S * np.exp(-q * T) * pdf * np.sqrt(T) / 100          # per 1 vol point
    return {"delta": delta, "gamma": gamma, "vega": vega}


def implied_vol(price, S, K, T, call, r: float = RISK_FREE, q: float = 0.0, lo: float = 0.5, hi: float = 300.0):
    """Implied volatility (% a year) by vectorised bisection; NaN where the price is outside the no-arbitrage range."""
    price, S, K, T = _arr(price, S, K, T)
    call = np.asarray(call, dtype=bool) & np.ones_like(price, dtype=bool)
    a = np.full(price.shape, lo)
    b = np.full(price.shape, hi)
    for _ in range(60):
        m = 0.5 * (a + b)
        too_high = bs_price(S, K, T, m, call, r, q) > price
        b = np.where(too_high, m, b)
        a = np.where(too_high, a, m)
    iv = 0.5 * (a + b)
    floor = bs_price(S, K, T, lo, call, r, q)
    ceil = bs_price(S, K, T, hi, call, r, q)
    return np.where((price > floor) & (price < ceil), iv, np.nan)


def prob_above(S, K, T, iv, r: float = RISK_FREE, q: float = 0.0):
    """Risk-neutral probability that the index settles above K (N(d2))."""
    S, K, T, v = _arr(S, K, T, np.asarray(iv, dtype=float) / 100)
    v = np.maximum(v, 1e-4)
    T = np.maximum(T, 1e-9)
    sq = v * np.sqrt(T)
    d2 = (np.log(S / K) + (r - q - 0.5 * v * v) * T) / sq
    return ndtr(d2)


def settle_probs(spot: float, strikes: list[float], ivs: list[float], T: float, step: float,
                 r: float = RISK_FREE) -> list[float]:
    """Probability that the settlement lands nearest each strike (bucket of +-step/2), using each strike's own IV
    for its two edges. The buckets of the end strikes run to infinity, so the list sums to 1."""
    ks = np.asarray(strikes, dtype=float)
    iv = np.asarray(ivs, dtype=float)
    edges = np.concatenate([[ks[0] - step / 2], (ks[:-1] + ks[1:]) / 2, [ks[-1] + step / 2]])
    eiv = np.interp(edges, ks, iv)
    above = prob_above(spot, edges, T, eiv, r)
    p = above[:-1] - above[1:]
    p[0] += 1 - above[0]
    p[-1] += above[-1]
    p = np.clip(p, 0, None)
    return list(p / p.sum()) if p.sum() > 0 else list(p)


# ---- intraday variance profile --------------------------------------------------------------------
def minute_weights() -> np.ndarray:
    """Share of a session's variance in each minute 1..375: high after the open, lower at lunch, up into the close."""
    i = np.arange(1, SESSION_MINUTES + 1, dtype=float)
    w = 1.0 + 1.6 * np.exp(-i / 22.0) + 0.5 * np.exp(-(SESSION_MINUTES - i) / 28.0)
    return w / w.sum()


_W = minute_weights()


# ---- Monte Carlo of a paper trade -------------------------------------------------------------------
def simulate_trade(*, spot: float, minute: int, today: date, legs: list[dict], side: str, entry: float,
                   sl: float, target: float, sl_idx: float | None, horizon: str, expiry: date | None,
                   vol: float, lot: int | None, n: int = 3000, seed: int = 7, trading_days_to_expiry: int = 0,
                   exit_minute: int = 360, step: int = 3, calendar: bool = False) -> dict:
    """Simulate the index from now to the trade's time exit and apply the journal's exit rules each `step` minutes.

    legs: [{"strike", "type" CE/PE, "iv" % a year}]; vol: % a year used for the index paths (the market's IV for the
    fair baseline, recent realised volatility for the realistic case). Legs are repriced with their own IV
    (sticky strike) at every check, exactly like the journal compares the summed leg premium with stop and target.
    calendar=True: spread the variance of `vol` over calendar time, the way option prices count it (weekends
    included), so a trade at fair prices simulates to zero expected P&L. calendar=False: `vol` is a per-trading-day
    volatility (realised), as markets actually move.
    """
    rng = np.random.default_rng(seed)
    days = 0 if horizon == "intraday" or expiry is None else max(0, trading_days_to_expiry)
    sig_d = vol / 100 / math.sqrt(TRADING_DAYS)
    # time grid: (day offset, minute) checkpoints
    grid: list[tuple[int, int]] = []
    for d in range(days + 1):
        start = minute if d == 0 else 0
        stops = list(range(start + step, exit_minute + 1, step))
        if not stops or stops[-1] != exit_minute:
            stops.append(exit_minute)
        grid += [(d, m) for m in stops if m > start]
    if not grid:
        return {"ok": False, "why": "No time left before the exit"}
    # variance of each step in trading-day units
    units, prev_d, prev_m = [], 0, minute
    for d, m in grid:
        if d != prev_d:            # rest of the previous session, the overnight gap, then this morning
            u = OVERNIGHT_SHARE + (1 - OVERNIGHT_SHARE) * (_W[prev_m:].sum() + _W[:m].sum())
        else:
            u = (1 - OVERNIGHT_SHARE) * _W[prev_m:m].sum()
        units.append(u)
        prev_d, prev_m = d, m
    units = np.asarray(units)

    def when(d: int, m: int) -> datetime:
        return datetime.combine(_add_trading_days(today, d), dtime(0, 0), IST) + _mins(9 * 60 + 15 + m)

    now_dt = datetime.combine(today, dtime(0, 0), IST) + _mins(9 * 60 + 15 + minute)
    stamps = [when(d, m) for d, m in grid]
    if calendar:
        span = (stamps[-1] - now_dt).total_seconds() / (365.0 * 86400.0)
        var_steps = (vol / 100) ** 2 * span * units / units.sum()
    else:
        var_steps = sig_d ** 2 * units
    half = (n + 1) // 2
    z = rng.standard_normal((len(grid), half))
    z = np.concatenate([z, -z], axis=1)                          # antithetic pairs
    r_step = RISK_FREE * np.diff(np.concatenate([[0.0], [(t - now_dt).total_seconds() / (365.0 * 86400.0) for t in stamps]]))
    incr = (r_step - 0.5 * var_steps)[:, None] + np.sqrt(var_steps)[:, None] * z
    P = spot * np.exp(np.cumsum(incr, axis=0))                   # (steps, n): risk-neutral drift r
    steps = len(grid)
    prem = np.zeros_like(P)
    for leg in legs:
        exp = leg.get("expiry") or expiry or today
        T = np.array([years_to(exp, t) for t in stamps])[:, None]
        prem += bs_price(P, leg["strike"], T, leg["iv"], leg["type"] == "CE")
    buy = side == "BUY"
    bull = legs[0]["type"] == "CE"
    if buy:
        stop = prem <= sl
        if sl_idx is not None:
            stop |= (P <= sl_idx) if bull else (P >= sl_idx)
        tgt = prem >= target
    else:
        stop = prem >= sl
        tgt = prem <= target
    big = steps + 1
    first_stop = np.where(stop.any(0), stop.argmax(0), big)
    first_tgt = np.where(tgt.any(0), tgt.argmax(0), big)
    hit_stop = first_stop <= first_tgt
    hit_stop &= first_stop < big
    hit_tgt = (first_tgt < first_stop) & (first_tgt < big)
    exit_idx = np.where(hit_stop, first_stop, np.where(hit_tgt, first_tgt, steps - 1))
    exit_prem = prem[exit_idx, np.arange(P.shape[1])]
    pnl_unit = (exit_prem - entry) if buy else (entry - exit_prem)
    mult = lot or 1
    pnl = pnl_unit * mult
    worthless = []
    for leg in legs:
        exp = leg.get("expiry") or expiry or today
        T = years_to(exp, when(0, minute))
        pa = float(prob_above(spot, leg["strike"], T, leg["iv"]))
        worthless.append({"strike": leg["strike"], "type": leg["type"], "p": round(1 - pa if leg["type"] == "CE" else pa, 3)})
    return {
        "ok": True, "n": int(P.shape[1]), "vol": round(vol, 2),
        "pTarget": round(float(hit_tgt.mean()), 3), "pStop": round(float(hit_stop.mean()), 3),
        "pTime": round(float(1 - hit_tgt.mean() - hit_stop.mean()), 3),
        "ev": round(float(pnl.mean()), 0), "evUnit": round(float(pnl_unit.mean()), 2),
        "p10": round(float(np.percentile(pnl, 10)), 0), "p50": round(float(np.percentile(pnl, 50)), 0),
        "p90": round(float(np.percentile(pnl, 90)), 0), "pWin": round(float((pnl > 0).mean()), 3),
        "worthless": worthless, "perLot": bool(lot),
    }


def _mins(m: int):
    from datetime import timedelta
    return timedelta(minutes=m)


def _add_trading_days(d: date, k: int) -> date:
    from datetime import timedelta
    from .clock import is_trading_day
    while k > 0:
        d += timedelta(days=1)
        if is_trading_day(d):
            k -= 1
    return d


def trading_days_between(a: date, b: date) -> int:
    """Trading sessions after a, up to and including b."""
    from datetime import timedelta
    from .clock import is_trading_day
    n, d = 0, a
    while d < b:
        d += timedelta(days=1)
        if is_trading_day(d):
            n += 1
    return n


def realised_vol(closes: list[float], n: int = 20) -> float | None:
    """Close-to-close realised volatility over the last n sessions, % a year."""
    c = [x for x in closes if x][-(n + 1):]
    if len(c) < 6:
        return None
    r = np.diff(np.log(np.asarray(c, dtype=float)))
    return float(r.std(ddof=1) * math.sqrt(TRADING_DAYS) * 100)

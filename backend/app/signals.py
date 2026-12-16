"""Rule-based market view and option trade suggestions for NIFTY / SENSEX.

Nothing here predicts the market. Each rule scores one observable fact (trend, breadth, OI flow, ...)
from -2 to +2 and says why; the total decides Bullish / Bearish / Sideways. Suggestions turn that view
into a strike with an entry, stop-loss and target, sized from ATR and the OI support/resistance levels.
The paper-trade journal (options.py) records every suggestion and its outcome so the rules can be judged.
"""
from __future__ import annotations

from statistics import fmean, median


# ---- option-chain metrics ------------------------------------------------------------------
def oi_tag(row: dict) -> str | None:
    """Build-up tag of one option from its premium change and OI change vs yesterday."""
    poi, oich, chg = row.get("poi") or 0, row.get("oich") or 0, row.get("chg") or 0
    if not poi or abs(oich) / poi < 0.02 or chg == 0:
        return None
    if oich > 0:
        return "LONG BUILD-UP" if chg > 0 else "SHORT BUILD-UP"
    return "SHORT COVERING" if chg > 0 else "LONG UNWINDING"


def chain_metrics(rows: dict[float, dict], spot: float, near: int = 8) -> dict:
    """rows: {strike: {"CE": {...}, "PE": {...}}}. PCR, OI flow, walls, max pain, ATM IV, straddle."""
    strikes = sorted(rows)
    if not strikes or not spot:
        return {}
    diffs = [b - a for a, b in zip(strikes, strikes[1:]) if b > a]
    step = median(diffs) if diffs else 50.0
    atm = min(strikes, key=lambda k: abs(k - spot))
    near_ks = [k for k in strikes if abs(k - atm) <= near * step + 1e-6]

    def leg(k: float, t: str, f: str) -> float:
        return (rows[k].get(t) or {}).get(f) or 0.0

    ce_oi = sum(leg(k, "CE", "oi") for k in strikes)
    pe_oi = sum(leg(k, "PE", "oi") for k in strikes)
    ce_ch = sum(leg(k, "CE", "oich") for k in near_ks)
    pe_ch = sum(leg(k, "PE", "oich") for k in near_ks)
    denom = abs(ce_ch) + abs(pe_ch)
    below = [k for k in strikes if k <= spot and leg(k, "PE", "oi") > 0]
    above = [k for k in strikes if k >= spot and leg(k, "CE", "oi") > 0]
    support = max(below, key=lambda k: leg(k, "PE", "oi")) if below else None
    resistance = max(above, key=lambda k: leg(k, "CE", "oi")) if above else None

    def pain(x: float) -> float:
        return sum(leg(k, "CE", "oi") * max(0.0, x - k) + leg(k, "PE", "oi") * max(0.0, k - x) for k in strikes)

    max_pain = min(strikes, key=pain)
    ivs = [v for v in (leg(atm, "CE", "iv"), leg(atm, "PE", "iv")) if v]
    straddle = leg(atm, "CE", "ltp") + leg(atm, "PE", "ltp")
    return {
        "step": step, "atm": atm, "callOi": ce_oi, "putOi": pe_oi,
        "pcr": round(pe_oi / ce_oi, 3) if ce_oi else None,
        "ceChg": ce_ch, "peChg": pe_ch,
        "flow": round((pe_ch - ce_ch) / denom, 3) if denom else 0.0,
        "support": support, "resistance": resistance, "maxPain": max_pain,
        "atmIv": round(fmean(ivs), 2) if ivs else None,
        "straddle": round(straddle, 2) if straddle else None,
    }


# ---- views ---------------------------------------------------------------------------------
def _f(name: str, score: int, text: str) -> dict:
    return {"name": name, "score": score, "text": text}


def _band(v: float, strong: float, weak: float) -> int:
    if v >= strong:
        return 2
    if v >= weak:
        return 1
    if v <= -strong:
        return -2
    if v <= -weak:
        return -1
    return 0


def _bias(total: int, limit: int) -> str:
    return "Bullish" if total >= limit else "Bearish" if total <= -limit else "Sideways"


def intraday_view(spot: float | None, open_: float | None, atr: float | None, spot_15m_ago: float | None,
                  breadth: dict | None, m: dict, vix_pct: float | None) -> dict:
    f: list[dict] = []
    if spot and open_ and atr:
        s = (spot - open_) / atr
        f.append(_f("Trend from open", _band(s, 0.5, 0.2), f"{spot - open_:+.0f} pts = {s:+.2f} ATR since 09:15"))
    if spot and spot_15m_ago and atr:
        s = (spot - spot_15m_ago) / atr
        sc = 1 if s >= 0.15 else -1 if s <= -0.15 else 0
        f.append(_f("Last 15 minutes", sc, f"{spot - spot_15m_ago:+.0f} pts"))
    if breadth and breadth.get("total"):
        b = (breadth["adv"] - breadth["dec"]) / breadth["total"]
        f.append(_f("F&O breadth", _band(b, 0.3, 0.1), f"{breadth['adv']} up / {breadth['dec']} down"))
    if m:
        fl = m.get("flow") or 0.0
        who = "put writing (support)" if fl > 0 else "call writing (resistance)" if fl < 0 else "balanced"
        f.append(_f("OI flow today", _band(fl, 0.3, 0.1), f"{who}, {fl:+.2f}"))
        pcr = m.get("pcr")
        if pcr is not None:
            f.append(_f("PCR", 1 if pcr >= 1.2 else -1 if pcr <= 0.8 else 0, f"{pcr:.2f}"))
        if spot and m.get("resistance") and spot > m["resistance"]:
            f.append(_f("OI walls", 1, f"above the call wall {m['resistance']:.0f}"))
        elif spot and m.get("support") and spot < m["support"]:
            f.append(_f("OI walls", -1, f"below the put wall {m['support']:.0f}"))
        elif m.get("support") and m.get("resistance"):
            f.append(_f("OI walls", 0, f"between {m['support']:.0f} and {m['resistance']:.0f}"))
    if vix_pct is not None:
        f.append(_f("India VIX", -1 if vix_pct >= 4 else 1 if vix_pct <= -4 else 0, f"{vix_pct:+.1f}% today"))
    total = sum(x["score"] for x in f)
    return {"score": total, "max": 10, "limit": 4, "bias": _bias(total, 4), "factors": f}


def _ema(vals: list[float], span: int) -> float | None:
    if len(vals) < span:
        return None
    a, e = 2 / (span + 1), fmean(vals[:span])
    for v in vals[span:]:
        e += a * (v - e)
    return e


def positional_view(closes: list[float], atr: float | None, above20: float | None, m: dict,
                    vix: float | None) -> dict:
    """closes: daily closes, oldest first, the last one = today (live)."""
    f: list[dict] = []
    if len(closes) >= 50:
        e20, e50, c = _ema(closes, 20), _ema(closes, 50), closes[-1]
        if e20 and e50:
            sc = 2 if c > e20 > e50 else -2 if c < e20 < e50 else 1 if c > e20 else -1 if c < e20 else 0
            f.append(_f("Daily trend", sc, f"close {'above' if c > e20 else 'below'} 20-day avg {e20:.0f}; 20 vs 50: "
                                            f"{'up' if e20 > e50 else 'down'}"))
    if len(closes) >= 6 and atr:
        s = (closes[-1] - closes[-6]) / atr
        f.append(_f("5-day momentum", 1 if s >= 1 else -1 if s <= -1 else 0, f"{closes[-1] - closes[-6]:+.0f} pts"))
    if above20 is not None:
        f.append(_f("Stocks above 20-day avg", _band((above20 - 50) / 50, 0.4, 0.2), f"{above20:.0f}% of F&O stocks"))
    if m:
        pcr, fl = m.get("pcr"), m.get("flow") or 0.0
        if pcr is not None:
            f.append(_f("PCR (this expiry)", 1 if pcr >= 1.2 else -1 if pcr <= 0.8 else 0, f"{pcr:.2f}"))
        f.append(_f("OI flow (this expiry)", 1 if fl >= 0.2 else -1 if fl <= -0.2 else 0, f"{fl:+.2f}"))
    if vix is not None:
        f.append(_f("India VIX level", -1 if vix >= 20 else 1 if vix <= 13 else 0, f"{vix:.1f}"))
    total = sum(x["score"] for x in f)
    return {"score": total, "max": 8, "limit": 3, "bias": _bias(total, 3), "factors": f}


def add_factor(view: dict, fac: dict) -> None:
    """Adds an outside input (the ML model) to a view as one more +/-1 factor."""
    view["factors"].append(fac)
    view["score"] += fac["score"]
    view["max"] += 1
    view["bias"] = _bias(view["score"], view.get("limit", 3))


# ---- suggestions ---------------------------------------------------------------------------
def _leg(rows: dict, k: float, t: str) -> dict | None:
    r = (rows.get(k) or {}).get(t)
    return r if r and r.get("ltp") else None


def buy_suggestion(view: dict, rows: dict, spot: float, atr: float | None, m: dict, lot: int | None,
                   horizon: str) -> dict:
    if not rows or not spot or not atr or not m:
        return {"action": None, "why": "Waiting for data"}
    if view["bias"] == "Sideways":
        return {"action": None, "why": "Signals are mixed: option buyers lose to time decay in a range. No trade."}
    bull = view["bias"] == "Bullish"
    typ = "CE" if bull else "PE"
    step, atm = m["step"], m["atm"]
    strong = abs(view["score"]) >= 0.6 * view["max"]
    strike = atm + (step if bull else -step) if strong else atm
    row = _leg(rows, strike, typ) or _leg(rows, atm, typ)
    if row is None:
        return {"action": None, "why": "No price for the strike yet"}
    strike = next(k for k in rows if (rows[k].get(typ) or {}).get("sym") == row["sym"])
    k_sl, k_tgt = (0.3, 0.6) if horizon == "intraday" else (1.0, 2.0)
    sign = 1 if bull else -1
    wall_sl = m.get("support") if bull else m.get("resistance")
    wall_tgt = m.get("resistance") if bull else m.get("support")
    stop_idx = spot - sign * k_sl * atr
    if wall_sl and sign * (spot - wall_sl) >= 0.15 * atr and sign * (wall_sl - stop_idx) > 0:
        stop_idx = wall_sl                       # the OI wall is a closer, natural stop
    tgt_idx = spot + sign * k_tgt * atr
    if wall_tgt and sign * (wall_tgt - spot) >= 0.3 * atr and sign * (tgt_idx - wall_tgt) > 0:
        tgt_idx = wall_tgt                       # take profit before the opposite OI wall
    entry = row.get("ask") or row["ltp"]
    delta = abs(row.get("delta") or 0.5)
    sl = max(round(entry - delta * abs(spot - stop_idx), 2), round(entry * 0.6, 2), 0.05)
    tgt = round(entry + delta * abs(tgt_idx - spot), 2)
    return {
        "action": "BUY", "legs": [{"sym": row["sym"], "strike": strike, "type": typ, "side": "BUY", "price": entry}],
        "entry": entry, "sl": sl, "target": tgt, "slIdx": round(stop_idx, 1), "tgtIdx": round(tgt_idx, 1),
        "lot": lot, "risk": round((entry - sl) * lot, 0) if lot else None,
        "reward": round((tgt - entry) * lot, 0) if lot else None,
        "why": f"{view['bias']} view ({view['score']:+d}/{view['max']}). Exit if the index "
               f"{'falls below' if bull else 'rises above'} {stop_idx:.0f}; target near {tgt_idx:.0f}.",
    }


def _short_strike(rows: dict, spot: float, typ: str, gap: float, wall: float | None, min_price: float) -> float | None:
    """OTM strike at least `gap` points away from spot; prefer the OI wall if it is further out."""
    ks = sorted(rows)
    if typ == "PE":
        cands = [k for k in ks if k <= spot - gap and _leg(rows, k, "PE")]
        cands.sort(reverse=True)
    else:
        cands = [k for k in ks if k >= spot + gap and _leg(rows, k, "CE")]
    if not cands:
        return None
    pick = cands[0]
    if wall and wall in cands and ((typ == "PE" and wall < pick) or (typ == "CE" and wall > pick)) \
            and abs(wall - spot) <= 2 * gap:          # a wall far beyond the move pays too little
        if (_leg(rows, wall, typ) or {}).get("ltp", 0) >= min_price:
            pick = wall
    # avoid strikes so far out that the premium is not worth the margin
    while (_leg(rows, pick, typ) or {}).get("ltp", 0) < min_price:
        closer = [k for k in cands if (k > pick if typ == "PE" else k < pick)]
        if not closer:
            break
        pick = min(closer, key=lambda k: abs(k - pick))
    if (_leg(rows, pick, typ) or {}).get("ltp", 0) < min_price:
        return None               # e.g. expiry afternoon: far strikes are worth paise, not worth the risk
    return pick


def sell_suggestion(view: dict, rows: dict, spot: float, atr: float | None, m: dict, lot: int | None,
                    horizon: str) -> dict:
    if not rows or not spot or not atr or not m:
        return {"action": None, "why": "Waiting for data"}
    bias = view["bias"]
    move = max(m.get("straddle") or 0.0, 0.4 * atr)
    gap = (0.6 if horizon == "intraday" else 1.0) * move
    min_price = 3.0 if horizon == "intraday" else 8.0
    legs = []
    if bias in ("Bullish", "Sideways"):
        k = _short_strike(rows, spot, "PE", gap, m.get("support"), min_price)
        if k is not None:
            r = _leg(rows, k, "PE")
            legs.append({"sym": r["sym"], "strike": k, "type": "PE", "side": "SELL", "price": r.get("bid") or r["ltp"]})
    if bias in ("Bearish", "Sideways"):
        k = _short_strike(rows, spot, "CE", gap, m.get("resistance"), min_price)
        if k is not None:
            r = _leg(rows, k, "CE")
            legs.append({"sym": r["sym"], "strike": k, "type": "CE", "side": "SELL", "price": r.get("bid") or r["ltp"]})
    if not legs:
        return {"action": None, "why": f"No strike outside the expected move pays at least {min_price:.0f} per leg. No trade."}
    entry = round(sum(x["price"] for x in legs), 2)
    sl = round(entry * (1.6 if horizon == "intraday" else 2.0), 2)
    tgt = round(entry * (0.5 if horizon == "intraday" else 0.35), 2)
    names = " + ".join(f"{x['strike']:.0f} {x['type']}" for x in legs)
    kind = "short strangle" if len(legs) == 2 else f"sell {legs[0]['type']}"
    return {
        "action": "SELL", "legs": legs, "entry": entry, "sl": sl, "target": tgt,
        "slIdx": None, "tgtIdx": None, "lot": lot,
        "risk": round((sl - entry) * lot, 0) if lot else None,
        "reward": round((entry - tgt) * lot, 0) if lot else None,
        "why": f"{bias} view: {kind} {names}, outside the expected move (±{move:.0f}). "
               f"Exit if the premium reaches {sl:.1f}; book at {tgt:.1f}. Needs margin.",
    }

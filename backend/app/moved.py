"""What moved the index today: an exact points attribution by stock and sector (weights x each stock's
% change x the index's previous close), split into the opening gap and the move since the open, plus an
estimate of how much of the day the overnight global cues alone would have predicted (a regression of
the index's daily return on the S&P 500's last session, USD/INR and Brent, fitted on 5 years of closes).
"""
from __future__ import annotations

import math
from typing import Any

import numpy as np

from .clock import label

VIEW = {"NIFTY": "nifty50", "SENSEX": "sensex30"}
DRIVERS = (("SPX", "^GSPC", "S&P 500 (last US session)", True), ("USDINR", "INR=X", "USD/INR", False),
           ("BRENT", "BZ=F", "Brent crude", True))


def _ret_series(series: dict[str, float]) -> dict[str, float]:
    ks = sorted(series)
    return {b: math.log(series[b] / series[a]) for a, b in zip(ks, ks[1:]) if series[a] > 0 and series[b] > 0}


def fit_drivers(data: dict[str, dict[str, float]], key: str, n: int = 750) -> dict | None:
    """OLS of the index's daily log return on the drivers' latest completed moves before the Indian close."""
    idx = data.get(key) or {}
    if len(idx) < 200:
        return None
    r_idx = _ret_series(idx)
    rets = {name: _ret_series(data.get(name) or {}) for name, *_ in DRIVERS}
    keys = {name: sorted(r) for name, r in rets.items()}
    rows, ys = [], []
    import bisect
    for d in sorted(r_idx)[-n:]:
        x = []
        for name, _, _, prev_session in DRIVERS:
            ks = keys[name]
            # US/Brent: the session that closed before the Indian day (strictly earlier); INR: same date if any
            j = bisect.bisect_left(ks, d) - 1 if prev_session else bisect.bisect_right(ks, d) - 1
            if j < 0:
                x = None
                break
            x.append(rets[name][ks[j]])
        if x is None:
            continue
        rows.append(x)
        ys.append(r_idx[d])
    if len(rows) < 150:
        return None
    X = np.column_stack([np.ones(len(rows)), np.asarray(rows)])
    y = np.asarray(ys)
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    resid = y - X @ beta
    r2 = 1 - resid.var() / y.var() if y.var() > 0 else 0.0
    se = np.sqrt(np.diag(resid.var() * np.linalg.pinv(X.T @ X)))
    return {"beta": [float(b) for b in beta], "se": [float(s) for s in se], "r2": float(r2), "n": len(rows)}


def what_moved(views, market, model, key: str) -> dict:
    e = views.engine(VIEW[key]) if views else None
    if e is None or not e.index:
        return {"pending": True, "why": "Waiting for the index and its member prices"}
    q = e.index
    ipc, ltp, o = q.get("pc"), q.get("ltp"), q.get("o")
    if not ipc or not ltp:
        return {"pending": True, "why": "Waiting for the index quote"}
    total = ltp - ipc
    weights = e.weights or {}
    if not weights:
        return {"pending": True, "why": "Index weights are not estimated yet: they are fitted from the members' minute "
                                        "prices about 15 minutes into the session and kept for later days."}
    stocks, sectors = [], {}
    for x in e.items:
        w = weights.get(x.st.symbol)
        p = e.ctr_pct.get(x.st.symbol, x.pct)
        if not w or p is None or not x.pc:
            continue
        pts = w / 100 * p / 100 * ipc
        gap = w / 100 * (x.open / x.pc - 1) * ipc if x.open else None
        intra = pts - gap if gap is not None else None
        stocks.append({"s": x.st.symbol, "sec": x.st.sector, "w": round(w, 2), "pct": round(p, 2),
                       "pts": round(pts, 2), "gap": None if gap is None else round(gap, 2),
                       "intra": None if intra is None else round(intra, 2)})
        g = sectors.setdefault(x.st.sector, {"sec": x.st.sector, "pts": 0.0, "gap": 0.0, "intra": 0.0, "w": 0.0, "n": 0})
        g["pts"] += pts
        g["gap"] += gap or 0.0
        g["intra"] += intra or 0.0
        g["w"] += w
        g["n"] += 1
    if not stocks:
        return {"pending": True, "why": "Waiting for member prices and weights (the NIFTY 50 / SENSEX view must be live)."}
    explained = sum(s["pts"] for s in stocks)
    secs = sorted(sectors.values(), key=lambda g: -abs(g["pts"]))
    for g in secs:
        for k in ("pts", "gap", "intra", "w"):
            g[k] = round(g[k], 2)
    # waterfall: previous close -> the 7 biggest sectors -> the other sectors -> unexplained -> now
    steps = [{"label": "Prev close", "kind": "base", "v": round(ipc, 2)}]
    for g in secs[:7]:
        steps.append({"label": g["sec"], "kind": "sector", "v": g["pts"]})
    rest = sum(g["pts"] for g in secs[7:])
    if secs[7:]:
        steps.append({"label": f"{len(secs) - 7} other sectors", "kind": "sector", "v": round(rest, 2)})
    steps.append({"label": "Unexplained", "kind": "resid", "v": round(total - explained, 2)})
    steps.append({"label": "Now", "kind": "base", "v": round(ltp, 2)})
    stocks.sort(key=lambda s: -s["pts"])
    out: dict[str, Any] = {
        "idx": key, "asof": label(e.minute), "pc": ipc, "ltp": ltp, "open": o,
        "total": round(total, 2), "gapPts": round(o - ipc, 2) if o else None,
        "intraPts": round(ltp - o, 2) if o else None, "explained": round(explained, 2),
        "coverage": round(sum(weights.get(x.st.symbol, 0) for x in e.items), 1), "steps": steps, "sectors": secs,
        "top": stocks[:8], "bottom": stocks[::-1][:8], "n": len(stocks),
    }
    # estimated drivers from global cues
    fit = fit_drivers(getattr(model, "data", None) or {}, key) if model else None
    if fit and market is not None:
        b = fit["beta"]
        parts, est = [], b[0] * ipc
        for j, (_name, sym, lab, _) in enumerate(DRIVERS):
            g = market.globals.get(sym) or {}
            pct = g.get("pct")
            if pct is None:
                continue
            pts = b[j + 1] * math.log(1 + pct / 100) * ipc
            est += pts
            parts.append({"name": lab, "pct": round(pct, 2), "beta": round(b[j + 1], 3),
                          "t": round(b[j + 1] / fit["se"][j + 1], 1) if fit["se"][j + 1] else None,
                          "pts": round(pts, 1)})
        out["drivers"] = {"parts": parts, "est": round(est, 1), "r2": round(fit["r2"], 3), "n": fit["n"],
                          "rest": round(total - est, 1)}
    return out

"""Automatic event studies and news-impact measurement.

Event studies: for every past RBI decision, Fed decision, budget, election result (data/event_history.json)
and every high-impact calendar event logged since 18 Dec 2026 (US CPI, jobs, ...), the index's move on the
reaction day against its own normal size (median |move| of the 60 sessions before), India VIX's change and
the 5-session drift after. Each upcoming event is shown with its type's history.

News impact: for each stored headline published during market hours, how far the stock (less the index) or,
for market-wide news, the index moved 5, 15 and 60 minutes later, and whether the move agreed with the
headline's tone. Aggregated by source, category and tone it says which headlines have actually mattered.
Measurement only: past reactions do not promise future ones.
"""
from __future__ import annotations

import bisect
import json
import math
import re
from collections import defaultdict
from datetime import date, datetime, timedelta
from statistics import median
from typing import Any

from .clock import IST, SESSION_MINUTES, is_trading_day
from .config import DATA_DIR

HISTORY_FILE = DATA_DIR / "event_history.json"
LOGGED_TYPES = [   # calendar titles (FairEconomy, "USD: CPI m/m") -> event type
    (re.compile(r"^USD: (Core )?CPI", re.I), "US_CPI", "US inflation (CPI)", "US"),
    (re.compile(r"^USD: Non-Farm", re.I), "US_NFP", "US jobs report", "US"),
    (re.compile(r"^USD: (Federal Funds Rate|FOMC Statement)", re.I), "FOMC", "US Fed (FOMC) decision", "US"),
    (re.compile(r"^USD: (Advance |Prelim )?GDP", re.I), "US_GDP", "US GDP", "US"),
    (re.compile(r"^USD: (Core )?PCE", re.I), "US_PCE", "US PCE inflation", "US"),
    (re.compile(r"^CNY: ", re.I), "CN_DATA", "China data", "CN"),
    (re.compile(r"^EUR: Main Refinancing Rate|^EUR: Monetary Policy", re.I), "ECB", "ECB decision", "EU"),
    (re.compile(r"^JPY: (BOJ Policy Rate|Monetary Policy)", re.I), "BOJ", "Bank of Japan decision", "JP"),
    (re.compile(r"RBI|Repo Rate", re.I), "RBI", "RBI policy decision", "IN"),
]
HORIZONS = (5, 15, 60)
PRE = 15            # the move in the 15 minutes BEFORE a headline: does the news lead the price or report it?


def _next_trading(d: date) -> date:
    d += timedelta(days=1)
    while not is_trading_day(d):
        d += timedelta(days=1)
    return d


def reaction_day(d: date, t: str | None) -> date:
    """The first Indian session that could react: the same day if the event came before 15:30 IST on a
    trading day, otherwise the next session."""
    if (t or "09:00") < "15:30" and is_trading_day(d):
        return d
    return _next_trading(d)


def load_events(store) -> tuple[dict, list[dict]]:
    try:
        raw = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {"types": {}, "events": []}
    types = {k: dict(v) for k, v in (raw.get("types") or {}).items()}
    evs = []
    for e in raw.get("events") or []:
        tp = types.get(e.get("type"))
        if not tp:
            continue
        evs.append({"type": e["type"], "date": e["date"], "time": e.get("time") or tp.get("time"),
                    "title": tp["name"], "check": bool(e.get("check")), "note": e.get("note")})
    seen = {(e["type"], e["date"]) for e in evs}
    try:
        logged = store.events_logged()
    except Exception:
        logged = []
    for e in logged:
        for rx, code, name, ctry in LOGGED_TYPES:
            if rx.search(e["title"]):
                types.setdefault(code, {"name": name, "country": ctry, "time": e.get("time")})
                if (code, e["date"]) not in seen:
                    seen.add((code, e["date"]))
                    evs.append({"type": code, "date": e["date"], "time": e.get("time"), "title": e["title"],
                                "check": False, "logged": True})
                break
    evs.sort(key=lambda e: e["date"])
    return types, evs


def classify(title: str) -> str | None:
    t = title or ""
    if re.search(r"RBI|Repo Rate|Monetary Policy Committee", t, re.I) and not t.startswith(("USD", "EUR", "JPY")):
        return "RBI"
    if re.search(r"Budget", t, re.I) and not t.startswith(("USD", "EUR", "JPY", "CNY")):
        return "BUDGET"
    for rx, code, *_ in LOGGED_TYPES:
        if rx.search(t):
            return code
    return None


def _closes(model, store, key: str) -> dict[str, float]:
    data = (getattr(model, "data", None) or {}).get(key) or {}
    if data:
        return data
    und = {"NIFTY": "NSE:NIFTY50-INDEX", "SENSEX": "BSE:SENSEX-INDEX"}[key]
    return {d: c for d, _o, _h, _l, c, _v in store.daily_before(und, date.today() + timedelta(days=1), 1500)}


def event_studies(store, model, market, key: str = "NIFTY") -> dict:
    types, evs = load_events(store)
    closes = _closes(model, store, key)
    vix = (getattr(model, "data", None) or {}).get("VIX") or {}
    ks = sorted(closes)
    if len(ks) < 80:
        return {"pending": True, "why": "Waiting for the index's daily history (model download)"}
    rets = {b: (closes[b] / closes[a] - 1) * 100 for a, b in zip(ks, ks[1:])}
    vks = sorted(vix)
    rows = []
    for e in evs:
        d = reaction_day(date.fromisoformat(e["date"]), e.get("time")).isoformat()
        j = bisect.bisect_left(ks, d)
        if j >= len(ks) or ks[j] != d or j < 61:
            continue
        r = rets[d]
        norm = median(abs(rets[x]) for x in ks[j - 60:j])
        row = {**e, "react": d, "ret": round(r, 2), "pts": round(closes[d] - closes[ks[j - 1]], 1),
               "ratio": round(abs(r) / norm, 2) if norm else None, "norm": round(norm, 2)}
        vj = bisect.bisect_left(vks, d)
        if vks and vj < len(vks) and vks[vj] == d and vj > 0:
            row["vix"] = round((vix[d] / vix[vks[vj - 1]] - 1) * 100, 1)
        if j + 5 < len(ks):
            row["drift5"] = round((closes[ks[j + 5]] / closes[d] - 1) * 100, 2)
        ser = store.series_get(date.fromisoformat(d), key)
        if ser:
            row["path"] = [[i, round(v["spot"], 1)] for i, v in sorted(ser.items()) if v.get("spot") and i % 5 == 0]
        rows.append(row)
    agg = {}
    by = defaultdict(list)
    for r in rows:
        by[r["type"]].append(r)
    all_ratio = [abs(rets[x]) for x in ks[-750:] if x in rets]
    base = median(all_ratio) if all_ratio else None
    for t, rs in by.items():
        ratios = [r["ratio"] for r in rs if r.get("ratio") is not None]
        agg[t] = {
            "type": t, "name": types.get(t, {}).get("name", t), "country": types.get(t, {}).get("country"),
            "n": len(rs), "meanRet": round(sum(r["ret"] for r in rs) / len(rs), 2),
            "medAbs": round(median(abs(r["ret"]) for r in rs), 2),
            "ratio": round(median(ratios), 2) if ratios else None,
            "big": round(sum(1 for x in ratios if x >= 1.5) / len(ratios), 2) if ratios else None,
            "up": round(sum(1 for r in rs if r["ret"] > 0) / len(rs), 2),
            "vix": _avg([r.get("vix") for r in rs]), "drift5": _avg([r.get("drift5") for r in rs]),
            "last": rs[-1]["react"], "unchecked": sum(1 for r in rs if r.get("check")),
        }
    upcoming = []
    if market is not None:
        for e in market.events(30):
            code = classify(e.get("title", ""))
            if code is None and e.get("impact") != "high":
                continue
            upcoming.append({**{k: e.get(k) for k in ("date", "time", "title", "country", "impact")},
                             "type": code, "react": reaction_day(date.fromisoformat(e["date"]), e.get("time")).isoformat(),
                             "stats": agg.get(code) if code else None})
    return {"idx": key, "base": round(base, 2) if base else None, "types": sorted(agg.values(), key=lambda a: -a["n"]),
            "events": rows[::-1], "upcoming": upcoming[:25], "from": ks[0], "to": ks[-1]}


def _avg(xs: list) -> float | None:
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 2) if xs else None


# ---- news impact ---------------------------------------------------------------------------------
def _minute(ts: int) -> tuple[date, int]:
    t = datetime.fromtimestamp(ts, IST)
    return t.date(), (t.hour * 60 + t.minute) - (9 * 60 + 15)


def news_impact(store, days: int = 10) -> dict:
    since = int((datetime.now(IST) - timedelta(days=days)).timestamp())
    news = store.news(since=since, limit=3000)
    by_day: dict[date, list] = defaultdict(list)
    for n in news:
        d, i = _minute(n["ts"])
        if 0 <= i <= SESSION_MINUTES - 5 and is_trading_day(d):
            by_day[d].append((i, n))
    items = []
    for d, ns in by_day.items():
        nifty = {i: v["spot"] for i, v in store.series_get(d, "NIFTY").items() if v.get("spot")}
        px: dict[str, dict[int, float]] = defaultdict(dict)
        for i, sym, ltp, *_ in store.points(d):
            if ltp:
                px[sym][i] = ltp
        for i, n in ns:
            ai = n.get("ai") or {}
            sent = ai.get("sent") if ai.get("sent") is not None else n.get("sent")
            syms = ai.get("symbols") or n.get("syms") or []
            sym = syms[0] if syms else None
            series = px.get(sym) if sym else None
            row = {"id": n["id"], "ts": n["ts"], "src": n["src"], "cat": n.get("cat"), "title": n["title"][:140],
                   "sent": sent, "sym": sym if series else None, "scope": ai.get("scope") or n.get("scope")}
            base_i = _at(series, i) if series else None
            idx0 = _at(nifty, i)
            for h in HORIZONS:
                if i + h > SESSION_MINUTES:
                    continue
                m_idx = _chg(nifty, i, h)
                if series and base_i:
                    m = _chg(series, i, h)
                    if m is not None:
                        row[f"m{h}"] = round(m - (m_idx or 0.0), 3)          # stock less the index (%)
                elif idx0 and m_idx is not None:
                    row[f"m{h}"] = round(m_idx, 3)
            if i >= PRE:
                p_idx = _chg(nifty, i - PRE, PRE)
                if series and base_i:
                    p = _chg(series, i - PRE, PRE)
                    if p is not None:
                        row["pre"] = round(p - (p_idx or 0.0), 3)
                elif p_idx is not None:
                    row["pre"] = round(p_idx, 3)
            if any(f"m{h}" in row for h in HORIZONS):
                row["d"] = d.isoformat()
                items.append(row)
    items.sort(key=lambda r: -r["ts"])

    def summary(rs: list[dict]) -> dict:
        out = {"n": len(rs)}
        for h in HORIZONS:
            ms = [r[f"m{h}"] for r in rs if f"m{h}" in r]
            if ms:
                out[f"abs{h}"] = round(median(abs(x) for x in ms), 3)
            al = [r[f"m{h}"] * (1 if r["sent"] > 0 else -1) for r in rs if f"m{h}" in r and r.get("sent")]
            if al:
                out[f"align{h}"] = round(sum(al) / len(al), 3)
                out[f"hit{h}"] = round(sum(1 for x in al if x > 0) / len(al), 2)
                out[f"nTone{h}"] = len(al)
        pre = [r["pre"] * (1 if r["sent"] > 0 else -1) for r in rs if "pre" in r and r.get("sent")]
        if pre:
            out["alignPre"] = round(sum(pre) / len(pre), 3)
            out["hitPre"] = round(sum(1 for x in pre if x > 0) / len(pre), 2)
        return out

    groups: dict[str, dict] = {}
    for field in ("src", "cat"):
        g = defaultdict(list)
        for r in items:
            g[r.get(field) or "other"].append(r)
        groups[field] = sorted(({"k": k, **summary(v)} for k, v in g.items() if len(v) >= 3), key=lambda x: -x["n"])
    tone = defaultdict(list)
    for r in items:
        s = r.get("sent")
        tone["strong +" if s is not None and s >= 2 else "mild +" if s and s > 0 else
             "strong −" if s is not None and s <= -2 else "mild −" if s and s < 0 else "neutral"].append(r)
    groups["tone"] = [{"k": k, **summary(tone[k])} for k in ("strong +", "mild +", "neutral", "mild −", "strong −") if tone[k]]
    # quiet baseline: a typical |15-minute move| at random times, to compare the news moves against
    base = []
    for d in list(by_day)[:5]:
        nifty = {i: v["spot"] for i, v in store.series_get(d, "NIFTY").items() if v.get("spot")}
        for i in range(15, SESSION_MINUTES - 15, 15):
            m = _chg(nifty, i, 15)
            if m is not None:
                base.append(abs(m))
    return {"days": days, "all": summary(items), "groups": groups, "items": items[:300],
            "baseIdx15": round(median(base), 3) if base else None}


def _at(series: dict[int, float] | None, i: int) -> float | None:
    if not series:
        return None
    for k in (i, i - 1, i - 2):
        if k in series:
            return series[k]
    return None


def _chg(series: dict[int, float], i: int, h: int) -> float | None:
    a = _at(series, i)
    b = None
    for k in (i + h, i + h - 1, i + h + 1, i + h - 2):
        if k in series:
            b = series[k]
            break
    if not a or not b:
        return None
    return (b / a - 1) * 100

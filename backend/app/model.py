"""Local machine-learning model: the chance that NIFTY / SENSEX close higher next session and 5 sessions out.

Trained on this computer from 5 years of daily data: the index's own trend, momentum, RSI and volatility,
India VIX, and what happened overnight in the US, crude, the rupee, the dollar and US yields.

The score that matters is the out-of-sample one: the model is re-trained month by month on the past only
and tested on the next month it has not seen (walk-forward). Daily market direction is close to a coin
flip, so expect an accuracy of about 50-56%. The page shows the honest numbers next to every probability.
"""
from __future__ import annotations

import asyncio
import bisect
import json
import logging
import math
import time
from datetime import datetime, timezone

import httpx

from .clock import now_ist
from .context import Ctx
from .news import UA

log = logging.getLogger("model")

CHART = "https://query1.finance.yahoo.com/v8/finance/chart/{}"
SERIES = {"NIFTY": "^NSEI", "SENSEX": "^BSESN", "VIX": "^INDIAVIX", "SPX": "^GSPC", "BRENT": "BZ=F",
          "USDINR": "INR=X", "US10Y": "^TNX", "DXY": "DX-Y.NYB"}
FEATURES = ["ret1", "ret5", "ret20", "ema20", "ema50", "rsi14", "vol20", "range20", "vix", "vix5",
            "spx1", "spx5", "brent1", "brent5", "inr5", "us10y5", "dxy5"]
LABELS = {"ret1": "index change today", "ret5": "5-day change", "ret20": "20-day change",
          "ema20": "distance from 20-day avg", "ema50": "distance from 50-day avg", "rsi14": "RSI(14)",
          "vol20": "20-day volatility", "range20": "position in 20-day range", "vix": "India VIX level",
          "vix5": "VIX 5-day change", "spx1": "S&P 500 last session", "spx5": "S&P 500 5-day change",
          "brent1": "Brent last session", "brent5": "Brent 5-day change", "inr5": "USD/INR 5-day change",
          "us10y5": "US 10Y yield 5-day change", "dxy5": "Dollar index 5-day change"}
HORIZONS = (1, 5)
MIN_TRAIN = 500          # about 2 years before the first out-of-sample test
STEP = 21                # re-train every month (21 sessions)


# ---- data ----------------------------------------------------------------------------------------
async def fetch_daily(http: httpx.AsyncClient, sym: str) -> dict[str, float]:
    """Yahoo daily closes, keyed by the exchange's local date."""
    r = await http.get(CHART.format(sym), params={"range": "5y", "interval": "1d"},
                       headers={"Accept": "application/json"})
    r.raise_for_status()
    res = (r.json().get("chart") or {}).get("result") or []
    if not res:
        raise RuntimeError(f"{sym}: no data")
    res = res[0]
    off = int((res.get("meta") or {}).get("gmtoffset") or 0)
    closes = ((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
    out = {}
    for t, c in zip(res.get("timestamp") or [], closes):
        if c is not None and c > 0:
            out[datetime.fromtimestamp(t + off, timezone.utc).date().isoformat()] = float(c)
    return out


def _asof(series: dict[str, float], dates: list[str]) -> list[float | None]:
    """For each date, the series' latest value on or before it."""
    keys = sorted(series)
    out, j, last = [], 0, None
    for d in dates:
        while j < len(keys) and keys[j] <= d:
            last = series[keys[j]]
            j += 1
        out.append(last)
    return out


def _ema_list(vals: list[float], span: int) -> list[float]:
    a, e, out = 2 / (span + 1), vals[0], []
    for v in vals:
        e += a * (v - e)
        out.append(e)
    return out


def build_rows(idx: dict[str, float], g: dict[str, dict[str, float]]) -> tuple[list[str], list[list[float | None]], list[float]]:
    dates = sorted(idx)
    c = [idx[d] for d in dates]
    n = len(c)
    e20, e50 = _ema_list(c, 20), _ema_list(c, 50)
    rets = [0.0] + [math.log(c[i] / c[i - 1]) for i in range(1, n)]
    al = {k: _asof(v, dates) for k, v in g.items()}

    def chg(vals: list, i: int, k: int, log_: bool = True) -> float | None:
        if i - k < 0 or vals[i] is None or vals[i - k] is None:
            return None
        return math.log(vals[i] / vals[i - k]) if log_ else vals[i] - vals[i - k]

    gkeys = {k: sorted(v) for k, v in g.items()}

    def last_move(key: str, i: int, k: int) -> float | None:
        ks = gkeys[key]
        j = bisect.bisect_right(ks, dates[i]) - 1
        if j - k < 0:
            return None
        return math.log(g[key][ks[j]] / g[key][ks[j - k]])

    rows = []
    for i in range(n):
        if i < 50:
            rows.append([None] * len(FEATURES))
            continue
        up = sum(max(r, 0) for r in rets[i - 13:i + 1])
        dn = sum(max(-r, 0) for r in rets[i - 13:i + 1])
        rsi = 100 - 100 / (1 + up / dn) if dn else 100.0
        win = rets[i - 19:i + 1]
        mu = sum(win) / 20
        vol = math.sqrt(sum((r - mu) ** 2 for r in win) / 19)
        hi, lo = max(c[i - 19:i + 1]), min(c[i - 19:i + 1])
        vix = al["VIX"][i]
        tnx_now, tnx_ago = al["US10Y"][i], al["US10Y"][i - 5]
        rows.append([
            rets[i], chg(c, i, 5), chg(c, i, 20), c[i] / e20[i] - 1, c[i] / e50[i] - 1, rsi / 100 - 0.5, vol,
            (c[i] - lo) / (hi - lo) if hi > lo else 0.5,
            math.log(vix) if vix else None, chg(al["VIX"], i, 5),
            last_move("SPX", i, 1), last_move("SPX", i, 5), last_move("BRENT", i, 1), last_move("BRENT", i, 5),
            last_move("USDINR", i, 5),
            (tnx_now - tnx_ago) if tnx_now is not None and tnx_ago is not None else None,
            last_move("DXY", i, 5),
        ])
    return dates, rows, c


# ---- training ------------------------------------------------------------------------------------
def _fit(X, y):
    from sklearn.linear_model import LogisticRegression
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    try:
        lr = LogisticRegression(alpha=1 / 0.3, max_iter=2000)      # scikit-learn 1.10+
    except TypeError:
        lr = LogisticRegression(C=0.3, max_iter=2000)
    m = make_pipeline(StandardScaler(), lr)
    m.fit(X, y)
    return m


def train(dates: list[str], rows: list, closes: list[float], h: int) -> dict:
    import numpy as np
    from sklearn.metrics import brier_score_loss, roc_auc_score
    n = len(dates)
    ok = [i for i in range(n) if all(v is not None for v in rows[i])]
    lab = [i for i in ok if i + h < n]
    if len(lab) < MIN_TRAIN + 60:
        return {"error": f"not enough history ({len(lab)} rows)"}
    X = np.array([rows[i] for i in lab], dtype=float)
    y = np.array([1 if closes[i + h] > closes[i] else 0 for i in lab])
    # Walk-forward: train on the past (minus the last h rows, whose outcome wasn't known yet), test on the next month.
    probs, truth = [], []
    for start in range(MIN_TRAIN, len(lab), STEP):
        tr_end = start - h
        model = _fit(X[:tr_end], y[:tr_end])
        p = model.predict_proba(X[start:start + STEP])[:, 1]
        probs += list(p)
        truth += list(y[start:start + STEP])
    probs, truth = np.array(probs), np.array(truth)
    pred = (probs >= 0.5).astype(int)
    conf = (probs >= 0.58) | (probs <= 0.42)
    base = float(truth.mean())
    oos = {
        "n": int(len(truth)), "from": dates[lab[MIN_TRAIN]], "to": dates[lab[-1]],
        "accuracy": round(float((pred == truth).mean()), 4),
        "baseUp": round(base, 4), "baseline": round(max(base, 1 - base), 4),
        "auc": round(float(roc_auc_score(truth, probs)), 4) if len(set(truth)) > 1 else None,
        "brier": round(float(brier_score_loss(truth, probs)), 4),
        "brierBase": round(base * (1 - base), 4),
        "confident": int(conf.sum()),
        "confidentAcc": round(float((pred[conf] == truth[conf]).mean()), 4) if conf.sum() else None,
    }
    oos["edge"] = bool(oos["auc"] and oos["auc"] >= 0.55 and oos["accuracy"] >= oos["baseline"] + 0.01)
    final = _fit(X, y)
    live_i = ok[-1]
    x_live = np.array([rows[live_i]], dtype=float)
    p_live = float(final.predict_proba(x_live)[0, 1])
    scaler, lr = final.named_steps["standardscaler"], final.named_steps["logisticregression"]
    z = (x_live[0] - scaler.mean_) / scaler.scale_
    contrib = sorted(((FEATURES[k], float(lr.coef_[0][k] * z[k])) for k in range(len(FEATURES))), key=lambda t: -abs(t[1]))
    return {"h": h, "p": round(p_live, 4), "asof": dates[live_i], "oos": oos,
            "drivers": [{"f": f, "label": LABELS[f], "push": round(v, 3)} for f, v in contrib[:5]]}


# ---- service -------------------------------------------------------------------------------------
class ModelService:
    def __init__(self, ctx: Ctx):
        self.ctx = ctx
        self.result: dict = json.loads(ctx.store.kv_get("model:result") or "{}")
        self.error: str | None = None
        self.fetched = 0.0
        self.busy = False
        self.data: dict[str, dict[str, float]] = {}     # the last download: series -> date -> close

    def _due(self) -> bool:
        if not self.result or not self.fetched:
            return True
        age = time.time() - self.fetched
        now = now_ist()
        morning = now.replace(hour=8, minute=15, second=0, microsecond=0)
        if now >= morning and self.fetched < morning.timestamp() and now.hour < 10:
            return True                    # pick up last night's US close before the Indian open
        return age > 6 * 3600

    async def run(self) -> None:
        await asyncio.sleep(20)
        while True:
            if self._due() and not self.busy:
                await self.refresh()
            await asyncio.sleep(300)

    async def refresh(self) -> dict:
        self.busy = True
        try:
            async with httpx.AsyncClient(timeout=20, headers={"User-Agent": UA}) as http:
                data = {}
                for key, sym in SERIES.items():
                    data[key] = await fetch_daily(http, sym)
                    await asyncio.sleep(0.6)
            self.fetched = time.time()
            self.data = data
            res = await asyncio.to_thread(self._train_all, data)
            self.result, self.error = res, None
            self.ctx.store.kv_set("model:result", json.dumps(res))
            for k, v in res["indices"].items():
                h1 = v.get("h1") or {}
                log.info("Model %s: P(up next session) %.0f%%, out-of-sample accuracy %.1f%% vs %.1f%% baseline, AUC %s",
                         k, 100 * (h1.get("p") or 0), 100 * (h1.get("oos", {}).get("accuracy") or 0),
                         100 * (h1.get("oos", {}).get("baseline") or 0), h1.get("oos", {}).get("auc"))
            await self.ctx.hub.broadcast({"type": "model"})
        except Exception as exc:
            self.error = f"{type(exc).__name__}: {exc}"[:200]
            self.fetched = time.time() - 5 * 3600          # try again in about an hour
            log.warning("Model refresh failed: %s", self.error)
        finally:
            self.busy = False
        return self.result

    @staticmethod
    def _train_all(data: dict[str, dict[str, float]]) -> dict:
        today = now_ist()
        cutoff = today.date().isoformat() if (today.hour, today.minute) < (15, 40) else None
        g = {k: data[k] for k in ("VIX", "SPX", "BRENT", "USDINR", "US10Y", "DXY")}
        out = {}
        for key in ("NIFTY", "SENSEX"):
            idx = {d: v for d, v in data[key].items() if d != cutoff}      # drop today's unfinished bar
            dates, rows, closes = build_rows(idx, g)
            last = dates[-1]
            us_last = max(d for d in data["SPX"] if d <= last) if data["SPX"] else None
            out[key] = {"lastClose": closes[-1], "lastDate": last, "usClosed": us_last == last,
                        **{f"h{h}": train(dates, rows, closes, h) for h in HORIZONS}}
        return {"at": today.isoformat(timespec="minutes"), "indices": out}

    def factor(self, key: str, h: int) -> dict | None:
        """For the rule-based views: +1/-1 only when the model has shown an out-of-sample edge."""
        r = ((self.result.get("indices") or {}).get(key) or {}).get(f"h{h}") or {}
        if "p" not in r:
            return None
        p, oos = r["p"], r.get("oos") or {}
        edge = oos.get("edge")
        score = (1 if p >= 0.58 else -1 if p <= 0.42 else 0) if edge else 0
        when = "next session" if h == 1 else "5 sessions"
        text = f"P(up {when}) {100 * p:.0f}%; tested accuracy {100 * (oos.get('accuracy') or 0):.0f}%"
        if not edge:
            text += " (no proven edge: counted as 0)"
        return {"name": "ML model", "score": score, "text": text}

    def payload(self) -> dict:
        return {"type": "model", **self.result, "error": self.error, "busy": self.busy,
                "features": [{"f": f, "label": LABELS[f]} for f in FEATURES]}

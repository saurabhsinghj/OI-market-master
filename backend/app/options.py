"""NIFTY & SENSEX options: option chain every minute, OI levels, a rule-based view (signals.py),
four suggestions (intraday / positional x buy / sell), and a paper-trade journal that records how
each suggestion ended, so the rules can be judged on real outcomes before anyone trusts them.

API cost: 1 call per index per minute (+1 per index every 5 minutes for the positional expiry).
"""
from __future__ import annotations

import asyncio
import csv
import io
import logging
import time
from datetime import date, datetime, timedelta
from typing import Any, Callable

from . import signals
from .clock import SESSION_MINUTES, candle_index, label, last_session_day, minute_index, now_ist, phase, prev_trading_day
from .context import Ctx
from .fyers.client import FyersError, NotLoggedIn
from .history import sync_daily, wilder_atr
from .universe import Stock, _fetch_masters
from .views import OPTION_VIEWS, OptionXray

log = logging.getLogger("options")

INDICES = {
    "NIFTY": {"und": "NSE:NIFTY50-INDEX", "name": "NIFTY 50", "master": "NSE_FO", "root": "NIFTY"},
    "SENSEX": {"und": "BSE:SENSEX-INDEX", "name": "SENSEX", "master": "BSE_FO", "root": "SENSEX"},
}
STRIKECOUNT = 25        # 25 strikes each side of ATM: SENSEX positional strikes sit ~1,500+ points out
POLL_AT = 20            # seconds past each minute (stock quotes go at +1 s)
INTRA_FROM, INTRA_TO, INTRA_EXIT = 15, 330, 360   # minute index: 09:30 first entry, 14:45 last, 15:15 square-off
POS_FROM, POS_TO = 330, 370                         # positional decisions 14:45 - 15:25
MAX_INTRA = 3           # new intraday paper trades per index and side per day
MAX_AI = 2              # combined-score ("AI") paper trades per index per day
AI_ENTRY = 0.45         # |combined score| needed for an AI paper trade (scale -1..+1)
CONFIRM = 3             # the intraday view must hold for 3 polls in a row before a trade is logged


def _parse(data: dict) -> tuple[dict, dict, dict, list]:
    oc = data.get("optionsChain") or []
    und = next((r for r in oc if (r.get("strike_price") if r.get("strike_price") is not None else -1) < 0), {})
    rows: dict[float, dict] = {}
    for r in oc:
        k, t = r.get("strike_price"), r.get("option_type")
        if k is None or k < 0 or t not in ("CE", "PE"):
            continue
        g = r.get("greeks") or {}
        row = {"sym": r.get("symbol"), "ltp": r.get("ltp"), "chg": r.get("ltpch"), "chgp": r.get("ltpchp"),
               "oi": r.get("oi") or 0, "oich": r.get("oich") or 0, "poi": r.get("prev_oi") or 0,
               "vol": r.get("volume") or 0, "bid": r.get("bid") or None, "ask": r.get("ask") or None,
               "iv": g.get("iv"), "delta": g.get("delta"), "theta": g.get("theta")}
        row["tag"] = signals.oi_tag(row)
        rows.setdefault(float(k), {})[t] = row
    exps = []
    for e in data.get("expiryData") or []:
        try:
            exps.append((datetime.strptime(e["date"], "%d-%m-%Y").date(), int(e["expiry"])))
        except (KeyError, ValueError, TypeError):
            pass
    return und, rows, data.get("indiavixData") or {}, exps


class IndexState:
    def __init__(self, key: str):
        self.key = key
        self.cfg = INDICES[key]
        self.reset()

    def reset(self) -> None:
        self.spot = self.pc = self.pct = self.fut = self.vix = self.vix_pct = None
        self.open = self.high = self.low = None
        self.atr: float | None = None
        self.closes: list[float] = []
        self.path: list[float | None] = [None] * (SESSION_MINUTES + 1)
        self.rows: dict = {}
        self.pos_rows: dict = {}
        self.near_exp: date | None = None
        self.pos_exp: date | None = None
        self.exps: list = []
        self.m: dict = {}
        self.pm: dict = {}
        self.view_i: dict | None = None
        self.view_p: dict | None = None
        self.sugg: dict = {}
        self.combo: dict | None = None
        self.eval_at = 0.0
        self.bias_hist: list[str] = []
        self.series: dict[int, dict] = {}
        self.minute = 0
        self.updated: str | None = None
        self.note = ""
        self.pos_at = -99
        self.minutes_ok = False        # today's index minute history loaded
        self.ohl_quoted = False        # open/high/low taken from a quote because the history was refused
        self.minutes_try = 0.0


class OptionsService:
    def __init__(self, ctx: Ctx, stock_engine: Callable[[], Any]):
        self.ctx = ctx
        self.stock_engine = stock_engine
        self.st = {k: IndexState(k) for k in INDICES}
        self.day: date | None = None
        self.lots: dict[str, int] = {}
        self.above20: float | None = None
        self._above20_at = 0.0
        self.closed_day: date | None = None
        self.note = ""
        self.xray = {key: OptionXray(ctx, key, view) for view, key in OPTION_VIEWS.items()}
        self.ticks: dict[str, dict[int, float]] = {}      # contract -> minute -> last price, for the charts

    def index_quote(self, key: str) -> dict | None:
        s = self.st[key]
        if s.spot is None:
            return None
        return {"name": s.cfg["name"], "ltp": s.spot, "pct": s.pct, "o": s.open, "h": s.high, "l": s.low,
                "pc": s.pc, "atr": s.atr}

    def _start_backfill(self, xr: OptionXray, upto: int) -> None:
        if xr.task and not xr.task.done():
            xr.task.cancel()

        async def changed() -> None:
            await self.ctx.hub.broadcast({"type": "viewreload", "view": xr.view})

        xr.task = asyncio.create_task(xr.backfill(self.day, upto, changed))

    # ---- loop ---------------------------------------------------------------------------
    async def run(self) -> None:
        while True:
            try:
                if not self.ctx.auth.valid():
                    self.note = "Fyers login needed for option data"
                    await asyncio.sleep(5)
                    continue
                self.note = ""
                now = now_ist()
                if phase(now) == "open":
                    self.closed_day = None
                    await self._ensure_day(now.date())
                    await self._poll(min(minute_index(now), SESSION_MINUTES), live=True)
                    nxt = now.replace(second=POLL_AT, microsecond=0) + timedelta(minutes=1)
                    await asyncio.sleep(max(1.0, (nxt - now_ist()).total_seconds()))
                else:
                    d = last_session_day(now)
                    if self.closed_day != d:
                        await self._ensure_day(d)
                        await self._poll(SESSION_MINUTES, live=False)
                        self.closed_day = d
                    else:
                        # The day's minute history was refused (daily allowance used up): retry only that,
                        # every 10 minutes, and redo the closing poll once it arrives. Never re-poll the
                        # chains in a loop after the close: that spent ~6 calls a minute for nothing.
                        for s in self.st.values():
                            if not s.minutes_ok and time.monotonic() - s.minutes_try > 600:
                                await self._load_minutes(s, d)
                                if s.minutes_ok:
                                    self.closed_day = None
                    await asyncio.sleep(30)
            except NotLoggedIn:
                self.note = "Fyers session expired — log in again"
                await asyncio.sleep(5)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("options loop error")
                await asyncio.sleep(15)

    # ---- day setup ----------------------------------------------------------------------
    def _load_lots(self, d: date) -> dict[str, int]:
        lots: dict[str, int] = {}
        try:
            texts = _fetch_masters(d, ("NSE_FO", "BSE_FO"))
        except Exception as exc:
            log.warning("Lot sizes unavailable: %s", exc)
            return lots
        for key, cfg in INDICES.items():
            for row in csv.reader(io.StringIO(texts.get(cfg["master"], ""))):
                if len(row) > 13 and row[2] == "14" and row[13] == cfg["root"]:
                    try:
                        lots[key] = int(float(row[3]))
                        break
                    except ValueError:
                        continue
        return lots

    async def _ensure_day(self, d: date) -> None:
        if self.day == d:
            return
        self.day = d
        self.ticks = {}
        for s in self.st.values():
            s.reset()
        self.lots = await asyncio.to_thread(self._load_lots, d)
        pseudo = [Stock(c["name"], c["und"], None, None, c["name"], "Index", "Index", 0) for c in INDICES.values()]
        try:
            await sync_daily(self.ctx.client, self.ctx.store, pseudo, prev_trading_day(d))
        except FyersError as exc:
            log.warning("Index daily bars: %s", exc)
        for s in self.st.values():
            bars = self.ctx.store.daily_before(s.cfg["und"], d, 120)
            s.atr = wilder_atr(bars[-60:], 14)
            s.closes = [b[4] for b in bars]
            s.series = self.ctx.store.series_get(d, s.key)
            await self._load_minutes(s, d)
        self._expire_stale(d)

    async def _load_minutes(self, s: IndexState, d: date) -> None:
        """The index's 1-minute history of day d (path, open, high, low). Retried each minute on failure."""
        s.minutes_try = time.monotonic()
        try:
            rows = await self.ctx.client.history(s.cfg["und"], "1", d, d)
        except FyersError as exc:
            log.warning("%s minutes: %s", s.key, exc)
            await self._minutes_fallback(s, d)
            return
        for c in rows:
            cd, i = candle_index(int(c[0]))
            if cd == d and 0 <= i < SESSION_MINUTES:
                s.open = c[1] if i == 0 else (s.open or c[1])
                s.path[0] = s.open
                s.path[i + 1] = c[4]
                s.high = max(s.high or c[2], c[2])
                s.low = min(s.low or c[3], c[3])
        s.minutes_ok = True

    async def _minutes_fallback(self, s: IndexState, d: date) -> None:
        """No minute history from Fyers: draw the line from the spot this app saved each minute (s.series),
        and take the day's real open/high/low from one quote (high priority, once a day)."""
        for i, v in s.series.items():
            if 0 < i <= SESSION_MINUTES and v.get("spot") and s.path[i] is None:
                s.path[i] = v["spot"]
        if s.ohl_quoted or d != now_ist().date():      # a quote's open/high/low are today's only
            return
        s.ohl_quoted = True
        try:
            v = (await self.ctx.client.quotes([s.cfg["und"]])).get(s.cfg["und"]) or {}
        except FyersError as exc:
            log.warning("%s open/high/low quote: %s", s.key, exc)
            return
        if v.get("open_price") and v.get("high_price") and v.get("low_price"):
            s.open = s.path[0] = v["open_price"]
            s.high, s.low = v["high_price"], v["low_price"]

    def _expire_stale(self, d: date) -> None:
        """Positional paper trades whose expiry passed while the app was off cannot be scored."""
        for tr in self.ctx.store.journal("WHERE status='open'"):
            if tr["expiry"] and tr["expiry"] < d.isoformat():
                self.ctx.store.journal_update(tr["id"], status="not tracked", exit_t=d.isoformat())

    # ---- one poll -----------------------------------------------------------------------
    async def _poll(self, i: int, live: bool) -> None:
        client = self.ctx.client
        for s in self.st.values():
            if not s.minutes_ok and time.monotonic() - s.minutes_try > 55:
                await self._load_minutes(s, self.day)
            try:
                data = await client.option_chain(s.cfg["und"], STRIKECOUNT)
            except NotLoggedIn:
                raise
            except FyersError as exc:
                s.note = f"Option chain: {exc}"
                continue
            und, rows, vix, exps = _parse(data)
            if not rows:
                s.note = "Empty option chain"
                continue
            s.note = ""
            s.exps = exps
            s.near_exp = exps[0][0] if exps else None
            s.rows = rows
            if live:
                self._tick(rows, i)
            spot = und.get("ltp")
            if spot:
                s.spot = spot
                s.pct = und.get("ltpchp")
                s.pc = spot - (und.get("ltpch") or 0)
                s.fut = und.get("fp")
                if live and 0 < i <= SESSION_MINUTES:
                    s.path[i] = spot
                if s.open is None:
                    s.open = s.path[0] = spot
                s.high = max(s.high or spot, spot)
                s.low = min(s.low or spot, spot)
            s.vix, s.vix_pct = vix.get("ltp"), vix.get("ltpchp")
            xr = self.xray[s.key]
            if s.spot and (xr.engine is None or xr.engine.day != self.day):
                xr.build(self.day, "live", s, rows, self.lots.get(s.key))
                self._start_backfill(xr, i if live else SESSION_MINUTES)
            xr.update(i, s, rows, live, phase(now_ist()), self.index_quote(s.key))
            if xr.engine is not None:
                await self.ctx.hub.broadcast(xr.engine.tick())
            s.m = signals.chain_metrics(rows, s.spot)
            # positional expiry: the first one at least 3 calendar days away
            pos = next((e for e in exps if (e[0] - self.day).days >= 3), None) if self.day else None
            if pos is None or pos[0] == s.near_exp:
                s.pos_rows, s.pos_exp = rows, s.near_exp
            elif not s.pos_rows or s.pos_exp != pos[0] or i - s.pos_at >= 5 or not live:
                try:
                    _, prow, _, _ = _parse(await client.option_chain(s.cfg["und"], STRIKECOUNT, pos[1]))
                    if prow:
                        s.pos_rows, s.pos_exp, s.pos_at = prow, pos[0], i
                        if live:
                            self._tick(prow, i)
                except FyersError as exc:
                    log.warning("%s positional chain: %s", s.key, exc)
            s.pm = signals.chain_metrics(s.pos_rows, s.spot) if s.pos_rows else {}
            s.minute = i
            s.updated = now_ist().strftime("%H:%M:%S")
            self._evaluate(s, i)
            extras: dict = {}
            if self.ctx.insights is not None:
                extras = self.ctx.insights.on_poll(s, i, live, self.day, self.ticks, self.lots)
            if live:
                await self._journal(s, i)
                s.series[i] = {"spot": s.spot, "pcr": s.m.get("pcr"), "flow": s.m.get("flow"),
                               "score": s.view_i["score"] if s.view_i else None,
                               "pscore": s.view_p["score"] if s.view_p else None,
                               "mp": s.m.get("maxPain"), "sup": s.m.get("support"), "res": s.m.get("resistance"),
                               "straddle": s.m.get("straddle"), "iv": s.m.get("atmIv"), **extras}
                self.ctx.store.series_put(self.day, s.key, i, s.series[i])
        await self.ctx.hub.broadcast({"type": "options", "minute": i})

    def _tick(self, rows: dict, i: int) -> None:
        """Each contract's price at this minute: hover charts of strikes far from the money use it."""
        if not 0 < i <= SESSION_MINUTES:
            return
        for r in rows.values():
            for row in r.values():
                if row.get("sym") and row.get("ltp"):
                    self.ticks.setdefault(row["sym"], {})[i] = row["ltp"]

    def find_contract(self, sym: str) -> dict | None:
        """Chain details of one option contract (either expiry shown), for the chart header."""
        for s in self.st.values():
            for rows, exp in ((s.rows, s.near_exp), (s.pos_rows, s.pos_exp)):
                for k, r in rows.items():
                    for typ, row in r.items():
                        if row.get("sym") == sym:
                            return {"index": s.key, "indexName": s.cfg["name"], "strike": k, "type": typ,
                                    "expiry": exp.isoformat() if exp else None, "spot": s.spot,
                                    "lot": self.lots.get(s.key), **row}
        return None

    def _breadth20(self) -> float | None:
        """% of F&O stocks above their 20-day average (live price as today's close). Refreshed every 5 min."""
        if time.monotonic() - self._above20_at < 300 and self.above20 is not None:
            return self.above20
        eng = self.stock_engine()
        if eng is None or not getattr(eng, "items", None) or self.day is None:
            return None
        closes = self.ctx.store.closes_since(self.day - timedelta(days=45))
        today = self.day.isoformat()
        live = eng.live and eng.day == self.day
        above = total = 0
        for x in eng.items:
            c = closes.get(x.st.eq) or {}
            vals = [c[d] for d in sorted(c) if d < today]
            if live and x.ltp:
                vals.append(x.ltp)
            vals = vals[-20:]
            if len(vals) < 20:
                continue
            total += 1
            above += vals[-1] > sum(vals) / 20
        self.above20 = 100 * above / total if total else None
        self._above20_at = time.monotonic()
        return self.above20

    def _evaluate(self, s: IndexState, i: int) -> None:
        eng = self.stock_engine()
        breadth = eng.breadth if eng is not None and getattr(eng, "live", False) and eng.day == self.day else None
        ago = next((s.path[j] for j in range(max(0, i - 15), max(0, i - 25), -1) if s.path[j] is not None), None)
        s.view_i = signals.intraday_view(s.spot, s.open, s.atr, ago, breadth, s.m, s.vix_pct)
        closes = s.closes + ([s.spot] if s.spot else [])
        s.view_p = signals.positional_view(closes, s.atr, self._breadth20(), s.pm, s.vix)
        md = self.ctx.model
        for view, h in ((s.view_i, 1), (s.view_p, 5)):
            fac = md.factor(s.key, h) if md is not None else None
            if fac is not None:
                signals.add_factor(view, fac)
        lot = self.lots.get(s.key)
        s.sugg = {
            "intraday": {
                "buy": signals.buy_suggestion(s.view_i, s.rows, s.spot, s.atr, s.m, lot, "intraday"),
                "sell": signals.sell_suggestion(s.view_i, s.rows, s.spot, s.atr, s.m, lot, "intraday"),
                "expiry": s.near_exp.isoformat() if s.near_exp else None,
            },
            "positional": {
                "buy": signals.buy_suggestion(s.view_p, s.pos_rows, s.spot, s.atr, s.pm, lot, "positional"),
                "sell": signals.sell_suggestion(s.view_p, s.pos_rows, s.spot, s.atr, s.pm, lot, "positional"),
                "expiry": s.pos_exp.isoformat() if s.pos_exp else None,
            },
        }
        s.bias_hist = (s.bias_hist + [s.view_i["bias"]])[-CONFIRM:]
        s.combo = self._combo(s)
        s.eval_at = time.monotonic()

    def _combo(self, s: IndexState) -> dict | None:
        """One score from -1 to +1: rule view 45%, ML model 20% (only with a tested edge), market drivers 20%,
        news mood 15%. Missing inputs count as 0, so a trade needs several of them to agree."""
        if not s.view_i:
            return None
        parts = [("Rules", 0.45, max(-1.0, min(1.0, s.view_i["score"] / 6)), f"rules {s.view_i['score']:+d}/{s.view_i['max']}")]
        md = self.ctx.model
        r = (((md.result.get("indices") or {}).get(s.key) or {}).get("h1") or {}) if md is not None else {}
        if r.get("p") is not None and (r.get("oos") or {}).get("edge"):
            parts.append(("ML model", 0.20, max(-1.0, min(1.0, (r["p"] - 0.5) / 0.1)), f"model {100 * r['p']:.0f}% up"))
        mk = self.ctx.market
        if mk is not None:
            b = mk.bias(mk.drivers())
            if b.get("score") is not None:
                parts.append(("Market drivers", 0.20, max(-1.0, min(1.0, b["score"] / 50)), f"drivers {b['score']:+d}"))
            mood = mk.news_mood(3)
            if mood["avg"] is not None and mood["n"] >= 3:
                parts.append(("News", 0.15, max(-1.0, min(1.0, mood["avg"])), f"news {mood['avg']:+.2f}"))
        score = sum(w * v for _, w, v, _ in parts)
        bias = "Bullish" if score >= AI_ENTRY else "Bearish" if score <= -AI_ENTRY else "Sideways"
        return {"score": round(score, 3), "bias": bias, "trade": bias != "Sideways", "entry": AI_ENTRY,
                "parts": [{"name": n, "w": w, "v": round(v, 2), "text": t} for n, w, v, t in parts],
                "text": ", ".join(t for *_, t in parts)}

    # ---- paper-trade journal ----------------------------------------------------------------
    async def _prices(self, s: IndexState, syms: set[str]) -> dict[str, float]:
        out = {}
        for rows in (s.rows, s.pos_rows):
            for legs in rows.values():
                for r in legs.values():
                    if r.get("sym") in syms and r.get("ltp") is not None:
                        out.setdefault(r["sym"], r["ltp"])      # the fresher near-expiry chain wins
        missing = [x for x in syms if x not in out]
        if missing:
            try:
                for sym, v in (await self.ctx.client.quotes(missing)).items():
                    if v.get("lp") is not None:
                        out[sym] = v["lp"]
            except FyersError as exc:
                log.warning("Leg prices: %s", exc)
        return out

    def _close(self, tr: dict, price: float, status: str) -> None:
        sign = 1 if tr["side"] == "BUY" else -1
        pnl = round(sign * (price - tr["entry"]) * (tr["lot"] or 1), 2)
        self.ctx.store.journal_update(tr["id"], status=status, exit=round(price, 2),
                                      exit_t=f"{self.day.isoformat()} {now_ist().strftime('%H:%M')}", pnl=pnl)
        tr["status"] = status

    async def _journal(self, s: IndexState, i: int) -> None:
        store = self.ctx.store
        open_tr = [t for t in store.journal("WHERE status='open' AND idx=?", (s.key,))]
        syms = {leg["sym"] for t in open_tr for leg in t["legs"]}
        prices = await self._prices(s, syms) if syms else {}
        today = self.day.isoformat()

        # 1. score the open trades
        for tr in open_tr:
            if any(leg["sym"] not in prices for leg in tr["legs"]):
                continue
            cur = sum(prices[leg["sym"]] for leg in tr["legs"])
            if tr["side"] == "BUY":
                bull = tr["legs"][0]["type"] == "CE"
                idx_stop = tr["sl_idx"] is not None and s.spot is not None and (
                    s.spot <= tr["sl_idx"] if bull else s.spot >= tr["sl_idx"])
                if cur <= tr["sl"] or idx_stop:
                    self._close(tr, cur, "stop-loss")
                elif cur >= tr["target"]:
                    self._close(tr, cur, "target")
            else:
                if cur >= tr["sl"]:
                    self._close(tr, cur, "stop-loss")
                elif cur <= tr["target"]:
                    self._close(tr, cur, "target")
            if tr["status"] == "open" and i >= INTRA_EXIT:
                if tr["horizon"] == "intraday":
                    self._close(tr, cur, "15:15 exit")
                elif tr["expiry"] and tr["expiry"] <= today:
                    self._close(tr, cur, "expiry")

        # 2. new trades
        still_open = [t for t in open_tr if t["status"] == "open"]
        todays = store.journal("WHERE d=? AND idx=?", (today, s.key))

        async def open_trade(horizon: str, side: str, view: dict, sug: dict, expiry: str | None,
                             src: str | None = None) -> None:
            for t in [t for t in still_open if t["horizon"] == horizon and t["side"] == side.upper()
                      and t.get("src") == src]:
                syms_t = {leg["sym"] for leg in t["legs"]}
                px = prices if syms_t <= prices.keys() else await self._prices(s, syms_t)
                if syms_t <= px.keys():
                    self._close(t, sum(px[x] for x in syms_t), "view changed")
            tid = store.journal_add({
                "d": today, "t": label(i), "idx": s.key, "horizon": horizon, "side": side.upper(),
                "bias": view["bias"], "score": view["score"], "expiry": expiry, "legs": sug["legs"],
                "spot": s.spot, "entry": sug["entry"], "sl": sug["sl"], "target": sug["target"],
                "sl_idx": sug.get("slIdx"), "tgt_idx": sug.get("tgtIdx"), "lot": sug.get("lot"),
                "status": "open", "why": sug["why"], "src": src,
            })
            log.info("Paper %s%s %s %s %s @ %s", f"[{src}] " if src else "", s.key, horizon, side,
                     [x["sym"] for x in sug["legs"]], sug["entry"])
            if self.ctx.ai is not None:
                self.ctx.ai.queue_explain(tid)

        rule_open = [t for t in still_open if not t.get("src")]
        if INTRA_FROM <= i <= INTRA_TO and len(s.bias_hist) == CONFIRM and len(set(s.bias_hist)) == 1:
            for side in ("buy", "sell"):
                sug = s.sugg["intraday"][side]
                if not sug.get("action"):
                    continue
                cur = [t for t in rule_open if t["horizon"] == "intraday" and t["side"] == side.upper()]
                if cur and cur[0]["bias"] == s.view_i["bias"]:
                    continue
                if sum(1 for t in todays if t["horizon"] == "intraday" and t["side"] == side.upper()
                       and not t.get("src")) >= MAX_INTRA:
                    continue
                await open_trade("intraday", side, s.view_i, sug, s.sugg["intraday"]["expiry"])

        if POS_FROM <= i <= POS_TO and s.view_p:
            for side in ("buy", "sell"):
                sug = s.sugg["positional"][side]
                if not sug.get("action"):
                    continue
                if any(t["horizon"] == "positional" and t["side"] == side.upper() and not t.get("src") for t in todays):
                    continue              # one positional decision per side per day
                cur = [t for t in rule_open if t["horizon"] == "positional" and t["side"] == side.upper()]
                if cur and cur[0]["bias"] == s.view_p["bias"]:
                    continue              # same view: keep holding
                await open_trade("positional", side, s.view_p, sug, s.sugg["positional"]["expiry"])

        # 3. the combined "AI" paper trader: rule view + ML model + market drivers + news, option buys only
        if INTRA_FROM <= i <= INTRA_TO and s.combo and s.combo.get("trade"):
            c = s.combo
            ai_open = [t for t in still_open if t.get("src") == "AI" and t["horizon"] == "intraday"]
            n_today = sum(1 for t in todays if t.get("src") == "AI")
            if not (ai_open and ai_open[0]["bias"] == c["bias"]) and n_today < MAX_AI:
                view = {"bias": c["bias"], "score": round(c["score"] * 10), "max": 10}
                sug = signals.buy_suggestion(view, s.rows, s.spot, s.atr, s.m, self.lots.get(s.key), "intraday")
                if sug.get("action"):
                    sug["why"] = f"Combined score {c['score']:+.2f} ({c['text']}). " + sug["why"].split(". ", 1)[-1]
                    await open_trade("intraday", "buy", view, sug, s.sugg["intraday"]["expiry"], src="AI")

    # ---- API ----------------------------------------------------------------------------------
    def payload(self, key: str) -> dict:
        s = self.st[key]
        if phase(now_ist()) != "open" and s.spot and s.rows and time.monotonic() - s.eval_at > 60:
            self._evaluate(s, s.minute)          # market shut: refresh the views as the model and news update
        chain = []
        for k in sorted(s.rows):
            chain.append({"k": k, "ce": s.rows[k].get("CE"), "pe": s.rows[k].get("PE")})
        lot = self.lots.get(key)
        return {
            "type": "options", "idx": key, "name": s.cfg["name"], "day": self.day.isoformat() if self.day else None,
            "phase": phase(now_ist()), "updated": s.updated, "minute": s.minute, "asof": label(s.minute),
            "note": self.note or s.note,
            "spot": s.spot, "pc": s.pc, "pct": s.pct, "open": s.open, "high": s.high, "low": s.low,
            "fut": s.fut, "basis": round(s.fut - s.spot, 2) if s.fut and s.spot else None,
            "vix": s.vix, "vixPct": s.vix_pct, "atr": round(s.atr, 1) if s.atr else None, "lot": lot,
            "expiry": s.near_exp.isoformat() if s.near_exp else None,
            "daysLeft": (s.near_exp - self.day).days if s.near_exp and self.day else None,
            "posExpiry": s.pos_exp.isoformat() if s.pos_exp else None,
            "metrics": s.m, "posMetrics": s.pm, "chain": chain,
            "path": s.path[: max(s.minute, 1) + 1],
            "series": [{"i": i, **v} for i, v in sorted(s.series.items())],
            "views": {"intraday": s.view_i, "positional": s.view_p}, "combo": s.combo,
            "suggestions": s.sugg,
            "trades": self.ctx.store.journal("WHERE status='open' AND idx=?", (key,)),
        }


def journal_summary(store) -> dict:
    trades = store.journal(limit=1000)
    closed = [t for t in trades if t["pnl"] is not None]
    groups: dict[str, list] = {}
    for t in closed:
        groups.setdefault(f"{'AI ' if t.get('src') == 'AI' else ''}{t['horizon']} {t['side'].lower()}", []).append(t)

    def stats(xs: list) -> dict:
        wins = sum(1 for t in xs if t["pnl"] > 0)
        return {"trades": len(xs), "wins": wins, "winRate": round(100 * wins / len(xs), 1) if xs else None,
                "pnl": round(sum(t["pnl"] for t in xs), 0), "avg": round(sum(t["pnl"] for t in xs) / len(xs), 0) if xs else None}

    return {"trades": trades[:300], "all": stats(closed), "by": {k: stats(v) for k, v in sorted(groups.items())},
            "open": sum(1 for t in trades if t["status"] == "open")}

"""Offline check of the live / replay code paths with a fake Fyers client (no network, temp database).

Run:  backend\\.venv\\Scripts\\python.exe -m tests.offline_check   (from the backend folder)
"""
from __future__ import annotations

import asyncio
import os
import json
import math
import tempfile
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path

from app.clock import IST, SESSION_MINUTES, minute_index, now_ist, prev_trading_day
from app.config import settings
from app.context import Ctx
from app.fyers.client import RateLimiter
from app.runners import LiveRunner, ReplayRunner
from app.store import Store
from app.universe import BENCHMARK, build_universe


def _price(sym: str) -> float:
    return 100 + (sum(map(ord, sym)) % 900)


class FakeAuth:
    def valid(self) -> bool:
        return True

    def status(self) -> dict:
        return {"credentials": True, "loggedIn": True, "since": None}


class FakeHub:
    def __init__(self) -> None:
        self.msgs: list[dict] = []

    async def broadcast(self, msg: dict) -> None:
        json.dumps(msg, allow_nan=False)          # must be browser-safe JSON
        self.msgs.append(msg)


class FakeClient:
    """Returns data shaped exactly like Fyers v3 responses (after the s/code envelope)."""

    def __init__(self, today: date) -> None:
        self.calls: Counter = Counter()
        self.t = 0
        self.today = today

    async def quotes(self, symbols: list[str]) -> dict:
        self.calls["quotes"] += math.ceil(len(symbols) / 50)
        self.t += 1
        out = {}
        for k, eq in enumerate(symbols):
            base = _price(eq)
            drift = (1 if k % 2 else -1) * 0.002 * self.t * base
            out[eq] = {"lp": round(base + drift, 2), "open_price": base, "high_price": base * 1.02,
                       "low_price": base * 0.98, "prev_close_price": round(base * 0.995, 2),
                       "volume": 10_000 * self.t, "chp": 0.4}
        return out

    async def depth(self, symbol: str) -> dict:
        self.calls["depth"] += 1
        return {"oi": 1_150_000, "pdoi": 1_000_000, "oipercent": 15.0, "chp": 0.9, "ltp": 100.0}

    async def history(self, symbol: str, resolution: str, frm: date, to: date, low: bool = True) -> list[list]:
        self.calls[f"history_{resolution}"] += 1
        base = _price(symbol)
        rows = []
        if resolution == "D":
            d = frm
            while d <= to:
                if d.weekday() < 5:
                    ts = int(datetime.combine(d, datetime.min.time(), IST).timestamp())
                    rows.append([ts, base, base * 1.02, base * 0.98, base * 1.001, 1e6])
                d += timedelta(days=1)
        else:
            start = datetime.combine(frm, datetime.min.time(), IST).replace(hour=9, minute=15)
            price = base
            # like the real API: "today" only has candles up to now (pretend it is 09:17)
            count = 2 if frm == self.today else SESSION_MINUTES
            for i in range(count):
                nxt = price * (1 + (0.0004 if sum(map(ord, symbol)) % 2 else -0.0004))
                rows.append([int((start + timedelta(minutes=i)).timestamp()), price, max(price, nxt) * 1.0005,
                             min(price, nxt) * 0.9995, nxt, 1000])
                price = nxt
        return rows

    # ---- options chain (options-chain-v3 shape) ------------------------------------------
    opt_spot = 26000.0
    opt_ce_boost = 1.0

    async def option_chain(self, und: str, strikes: int, expiry: int | None = None) -> dict:
        self.calls["chain"] += 1
        spot, step = self.opt_spot, (50 if und.startswith("NSE") else 100)
        atm = round(spot / step) * step
        rows = [{"strike_price": -1, "symbol": und, "ltp": spot, "ltpch": spot - 25900,
                 "ltpchp": round((spot / 25900 - 1) * 100, 2), "fp": spot + 40}]
        for j in range(-strikes, strikes + 1):
            k = atm + j * step
            for typ in ("CE", "PE"):
                intrinsic = max(0.0, spot - k) if typ == "CE" else max(0.0, k - spot)
                prem = round((intrinsic + 80 * math.exp(-abs(k - spot) / 250)) * (self.opt_ce_boost if typ == "CE" else 1), 2)
                wall = (typ == "PE" and k == atm - 4 * step) or (typ == "CE" and k == atm + 4 * step)
                oi = 1_000_000 + (300_000 if wall else 0)
                oi = oi * 1.3 if typ == "PE" else oi
                oich = 50_000 if typ == "PE" else -20_000
                rows.append({"strike_price": k, "option_type": typ, "symbol": f"{und}:{expiry or 2}:{k:.0f}{typ}", "ltp": prem,
                             "ltpch": 5 if typ == "CE" else -5, "oi": oi, "oich": oich, "prev_oi": oi - oich,
                             "volume": 1000, "bid": max(0.05, prem - 0.5), "ask": prem + 0.5,
                             "greeks": {"delta": 0.5 if typ == "CE" else -0.5, "iv": 15.0}})
        exps = [{"date": (self.today + timedelta(days=n)).strftime("%d-%m-%Y"), "expiry": str(n)} for n in (2, 9)]
        return {"optionsChain": rows, "expiryData": exps, "indiavixData": {"ltp": 14.0, "ltpchp": -5.0}}


def check(cond: bool, what: str) -> None:
    print(("PASS " if cond else "FAIL ") + what)
    if not cond:
        raise SystemExit(1)


async def main() -> None:
    tmp = Path(tempfile.mkdtemp())
    store = Store(tmp / "t.db")
    today = date(2026, 12, 15)
    client = FakeClient(today)
    hub = FakeHub()
    ctx = Ctx(settings, store, FakeAuth(), RateLimiter(settings, store), client, hub)  # type: ignore[arg-type]
    stocks = build_universe(today)
    check(len(stocks) >= 200, f"universe has {len(stocks)} F&O stocks")
    check(all(s.fut and s.fut.endswith("FUT") for s in stocks), "every stock has a current-month future")

    # ---- replay of the reel day -------------------------------------------
    rep = ReplayRunner(ctx, date(2026, 10, 29), until=152, speed=0)
    await rep.run()
    eng = rep.engine
    check(eng is not None and eng.minute == 152, "replay reaches 11:47 (minute 152)")
    check(len(eng.boards["bull"]) == 20 and len(eng.boards["bear"]) == 20, "replay fills both boards")
    check(client.calls["history_D"] == len(stocks) and client.calls["history_1"] == len(stocks),
          f"replay used one daily + one minute call per stock ({dict(client.calls)})")
    snap = eng.snapshot()
    json.dumps(snap, allow_nan=False)
    check(len(snap["paths"]["str"][0]) == 153, "snapshot paths cover 09:15..11:47")
    before = dict(client.calls)
    rep2 = ReplayRunner(ctx, date(2026, 10, 29), until=375, speed=0)
    await rep2.run()
    check(dict(client.calls) == before, "second replay of the same day uses the cache (no API calls)")

    # ---- live day: start, poll, restart, OI, end of day --------------------
    live = LiveRunner(ctx)
    await live._start_day(today)
    for i in (1, 2, 3):
        await live._poll(i)
    await asyncio.gather(*live._bg)            # let the late-start backfill finish
    eng = live.engine
    check(eng.by_sym[stocks[0].symbol].ltpp[1] is not None, "late start: backfill filled early minutes from candles")
    check(eng.minute == 3 and eng.live, "live polling advanced to minute 3")
    check(client.calls["quotes"] == 3 * math.ceil((len(stocks) + 1) / 50), "5 quote calls per minute for 218 + NIFTY")
    check(eng.index is not None and eng.index["ltp"] is not None, "NIFTY 50 benchmark quote parsed")
    ticks = [m for m in hub.msgs if m.get("type") == "tick"]
    check(bool(ticks) and len(ticks[-1]["pstr"]) == len(stocks), "tick message carries one point per stock")
    check(len(store.points(today)) == 3 * len(stocks), "minute points saved for restart")

    for sym in eng.boards["bull"][:3]:
        x = eng.by_sym[sym]
        eng.set_oi(sym, await client.depth(x.st.fut), eng.minute)
    check(eng.by_sym[eng.boards["bull"][0]].oi["tag"] == "LONG BUILD-UP", "OI +15% with price up = LONG BUILD-UP")

    live2 = LiveRunner(ctx)
    await live2._start_day(today)
    check(live2.engine.minute == 3, "restart restores today's minutes from the database")
    if minute_index(now_ist()) > 3:            # depends on the real clock: only meaningful after 09:18
        h1 = client.calls["history_1"]
        await asyncio.gather(*live2._bg)
        check(client.calls["history_1"] - h1 == len(stocks),
              "restart with only some minutes stored re-fetches every stock's minutes")
    live2.engine.minute = SESSION_MINUTES
    live2._end_of_day()
    bars = store.daily_before(stocks[0].eq, today + timedelta(days=1), 1)
    check(bool(bars) and bars[-1][0] == today.isoformat(), "end of day writes today's daily bar")
    check(store.kv_get(f"dto:{stocks[0].eq}") == today.isoformat(), "daily range marked complete through today")
    check(prev_trading_day(date(2026, 12, 28)) == date(2026, 12, 24), "holiday calendar skips 25 Dec + weekend")

    # ---- rate limiter --------------------------------------------------------
    # Many concurrent calls with random network delays; Fyers counts when each request arrives
    # (somewhere between send and reply). No 1-second window may hold more than per_sec arrivals.
    import random
    lim = RateLimiter(settings, store)
    loop = asyncio.get_running_loop()
    arrivals: list[float] = []

    async def call() -> None:
        await lim.acquire(low=False)
        try:
            up, down = random.uniform(0.0, 0.35), random.uniform(0.0, 0.35)
            await asyncio.sleep(up)
            arrivals.append(loop.time())
            await asyncio.sleep(down)
        finally:
            lim.release()

    random.seed(7)
    await asyncio.gather(*(call() for _ in range(15)))
    arrivals.sort()
    worst = max(sum(1 for b in arrivals if a <= b < a + 1.0) for a in arrivals)
    check(worst <= settings.rate_per_sec,
          f"rate limiter: at most {settings.rate_per_sec} requests reach Fyers in any second (worst {worst})")
    check(lim.inflight == 0, "rate limiter: every slot released")
    lim2 = RateLimiter(settings, store)          # an app restart within the same minute
    check(len(lim2.min) == 15, f"rate limiter: a restart still counts the last minute's calls ({len(lim2.min)})")

    # ---- options: levels, view, suggestions, paper journal ---------------------------------
    from app.options import OptionsService, journal_summary
    svc = OptionsService(ctx, lambda: live2.engine)
    await svc._ensure_day(today)
    s = svc.st["NIFTY"]
    s.open, s.atr = 25950.0, 300.0                 # realistic index numbers for the fake
    for i in (100, 101, 102):
        client.opt_spot += 40
        await svc._poll(i, live=True)
    m = s.m
    check(m["support"] < s.spot < m["resistance"] and m["pcr"] >= 1.2 and m["flow"] > 0.3,
          f"options: put wall below, call wall above, PCR and OI flow read ({m['support']}, {m['resistance']}, {m['pcr']})")
    check(s.view_i["bias"] == "Bullish", f"options: rising index + put writing = Bullish ({s.view_i['score']})")
    buy = s.sugg["intraday"]["buy"]
    check(buy["action"] == "BUY" and buy["legs"][0]["type"] == "CE" and buy["sl"] < buy["entry"] < buy["target"],
          f"options: buy suggestion is a CE with stop below and target above entry ({buy.get('entry')})")
    sell = s.sugg["intraday"]["sell"]
    check(sell["action"] == "SELL" and sell["legs"][0]["type"] == "PE" and sell["legs"][0]["strike"] < s.spot,
          "options: sell suggestion writes an out-of-the-money PE")
    trades = store.journal("WHERE idx='NIFTY'")
    check(any(t["side"] == "BUY" for t in trades) and any(t["side"] == "SELL" for t in trades),
          f"options: 3 confirming minutes log a paper buy and a paper sell ({len(trades)})")
    client.opt_ce_boost = 3.0
    await svc._poll(103, live=True)
    won = [t for t in store.journal("WHERE idx='NIFTY' AND status='target'")]
    check(bool(won) and won[0]["pnl"] > 0, "options: CE premium jump closes the paper buy at target with profit")
    client.opt_ce_boost = 1.0
    await svc._poll(360, live=True)
    check(not store.journal("WHERE idx='NIFTY' AND status='open' AND horizon='intraday'"),
          "options: intraday paper trades are squared off at 15:15")
    summary = journal_summary(store)
    check(summary["all"]["trades"] >= 2 and summary["all"]["winRate"] is not None, "options: journal win-rate summary")
    json.dumps(svc.payload("NIFTY"), allow_nan=False)
    json.dumps(svc.payload("SENSEX"), allow_nan=False)
    check(True, "options: API payload is browser-safe JSON")

    # ---- extra X-Ray views: option strikes and index heavyweights ----------------------------
    import random
    from app.engine import Item
    from app.universe import Stock
    from app.views import Views, estimate_weights
    ox = svc.xray["NIFTY"]
    if ox.task:
        await ox.task
    e = ox.engine
    check(e is not None and len(e.items) == 62 and e.view == "niftyopt",
          f"options x-ray: ATM +-15 strikes, calls and puts ({len(e.items) if e else 0})")
    st = e.state()
    groups = sorted(r["name"] for r in st["sectors"])
    check(any(g.startswith("CALLS") for g in groups) and any(g.startswith("PUTS") for g in groups),
          f"options x-ray: ladder groups by moneyness ({groups})")
    check(bool(st["boards"]["bull"] or st["boards"]["bear"]) and st["index"]["name"] == "NIFTY 50",
          "options x-ray: boards ranked and the index bar is the underlying")
    check(all(x.open and x.atr for x in e.items) and e.items[0].ltpp[0] is not None,
          "options x-ray: open premium from the first candle, strength scale set")
    json.dumps(e.snapshot(), allow_nan=False)
    check(any(m.get("view") == "niftyopt" and m.get("type") == "tick" for m in hub.msgs),
          "options x-ray: minute ticks are tagged with their view")

    # ---- hover / click charts ------------------------------------------------------------------
    from app.charts import ChartService
    charts = ChartService(ctx, lambda: live2.engine, lambda: svc)
    for xr in svc.xray.values():          # let the other index's strike backfill finish first
        if xr.task:
            await xr.task
    xo = e.items[0]
    calls0 = sum(client.calls.values()); snap0 = dict(client.calls)
    got = await charts.payload(None, "niftyopt", xo.st.symbol, "5", True)
    ok = got is not None and got["sym"] == xo.st.eq and got["candles"] and got["info"]["kind"] == "option"
    start = int(datetime.combine(date.fromisoformat(got["day"]), datetime.min.time(), IST).replace(hour=9, minute=15).timestamp()) if got else 0
    check(ok and all(c[2] >= max(c[1], c[4]) and c[3] <= min(c[1], c[4]) and (c[0] - start) % 300 == 0 for c in got["candles"]),
          f"charts: a strike's hover chart comes from local candles, 5-minute slots from 09:15 ({len(got['candles']) if got else 0})")
    check(sum(client.calls.values()) == calls0, f"charts: hover previews make no Fyers call ({ {k: v - snap0.get(k, 0) for k, v in client.calls.items() if v != snap0.get(k, 0)} })")
    stock = live2.engine.items[0]
    got = await charts.payload(None, "stocks", stock.st.symbol, "D", True)
    check(got is not None and got["source"] == "stored" and len(got["candles"]) > 30 and got["info"]["kind"] == "stock",
          f"charts: a stock's daily chart comes from stored daily bars ({got['source'] if got else None})")
    got = await charts.payload(None, "niftyopt", xo.st.symbol, "1", False)
    calls1 = sum(client.calls.values())
    again = await charts.payload(None, "niftyopt", xo.st.symbol, "1", False)
    check(got["source"] == "fyers" and calls1 == calls0 + 1 and sum(client.calls.values()) == calls1 and again["candles"],
          "charts: a click asks Fyers once, then the cached answer is reused")
    check(await charts.payload("NSE:BAD SYMBOL;", None, None, "5", True) is None, "charts: odd symbols are refused")
    bars = {0: [10, 11, 9, 10.5, 100], 1: [10.5, 12, 10, 11, 50], 7: [11, 11.5, 10.8, 11.2, 20]}
    d0 = date(2026, 12, 16)
    s0 = int(datetime.combine(d0, datetime.min.time(), IST).replace(hour=9, minute=15).timestamp())
    b5 = ChartService._bucket(bars, d0, 5, 0)
    check(b5 == [[s0, 10, 12, 9, 11, 150], [s0 + 300, 11, 11.5, 10.8, 11.2, 20]],
          "charts: minutes grouped into 5-minute candles")
    merged = ChartService._merge([[s0, 10, 11, 9.5, 10.2, 70]], ChartService._bucket(bars, d0, 5, s0 + 60))
    check(merged == [[s0, 10, 12, 9.5, 11, 120], [s0 + 300, 11, 11.5, 10.8, 11.2, 20]],
          "charts: newer local minutes extend the last fetched candle")

    # ---- price-action analysis (order blocks, FVG, liquidity, structure, levels) -------------------
    from app import analysis as an
    mk = lambda seq: [[1000 + 60 * k, o, h, l, c, 100] for k, (o, h, l, c) in enumerate(seq)]   # noqa: E731
    seq = [(100, 101, 99, 100.5), (100.5, 102, 100, 101.5), (101.5, 103, 101, 102.5), (102.5, 105, 102, 104),
           (104, 104.5, 102, 102.5), (102.5, 103, 100.5, 101), (101, 101.5, 99, 99.5), (99.5, 102, 99.2, 101.8),
           (101.8, 104, 101.5, 103.8), (103.8, 107, 103.5, 106.5), (106.5, 108, 105.5, 107.5), (107.5, 108.5, 106, 106.5),
           (106.5, 107, 104, 104.5), (104.5, 105, 102.5, 103), (103, 103.5, 101, 101.2), (101.2, 104, 101, 103.8)]
    cs = mk(seq)
    atr = an.atr_series(cs)
    sw = an.swings(cs, 2)
    trend, events, labels = an.structure(cs, sw, 2)
    check((3, "H", 105) in sw and (6, "L", 99) in sw, f"analysis: swing high 105 and swing low 99 found ({sw[:4]})")
    check(any(e["i"] == 9 and e["dir"] == "up" and e["price"] == 105 for e in events) and trend is not None,
          f"analysis: close above the swing high is a break of structure ({events})")
    obs = an.order_blocks(cs, events, atr)
    bull = [z for z in obs if z["side"] == "bull"]
    check(bool(bull) and bull[0]["i"] == 6 and bull[0]["bottom"] == 99 and bull[0]["top"] == 101.5 and bull[0]["state"] == "tested",
          f"analysis: bullish order block = last down candle before the breakout, tested on the pullback ({bull})")
    cs2 = cs + mk([(103.8, 104, 98, 98.5)])[0:1]
    cs2[-1][0] = cs[-1][0] + 60
    obs2 = an.order_blocks(cs2, an.structure(cs2, an.swings(cs2, 2), 2)[1], an.atr_series(cs2))
    check(any(z["side"] == "bull" and z["i"] == 6 and z["state"] == "broken" for z in obs2),
          "analysis: a close below the order block marks it broken")
    g = an.fair_value_gaps(mk([(100, 101, 99, 100.5), (100.5, 104, 100.4, 103.8), (103.8, 105, 102, 104.5), (104.5, 105, 103, 103.2)]),
                           an.atr_series(mk([(100, 101, 99, 100.5), (100.5, 104, 100.4, 103.8), (103.8, 105, 102, 104.5), (104.5, 105, 103, 103.2)])))
    check(len(g) == 1 and g[0]["side"] == "bull" and g[0]["bottom"] == 101 and g[0]["top"] == 102 and g[0]["state"] == "open",
          f"analysis: three-candle fair-value gap found and still open ({g})")
    lq = [(107, 108, 106.5, 107.5), (107.5, 109, 107, 108.5), (108.5, 110, 108, 109), (109, 109.5, 107.5, 108),
          (108, 108.5, 106.8, 107), (107, 109, 106.9, 108.8), (108.8, 109.98, 108.5, 109.2), (109.2, 109.5, 107.8, 108),
          (108, 108.6, 107, 107.4)]
    c9 = mk(lq)
    pools, sweeps = an.liquidity(c9, an.swings(c9, 2), an.atr_series(c9))
    check(any(p["side"] == "buy-side" and p["count"] == 2 and p["price"] == 110 for p in pools) and not sweeps,
          f"analysis: two nearly equal highs = buy-side liquidity ({pools})")
    c12 = mk(lq + [(107.4, 110.6, 107.2, 109.4), (108, 109, 107.5, 108.2), (108.2, 108.8, 107.6, 108)])
    pools, sweeps = an.liquidity(c12, an.swings(c12, 2), an.atr_series(c12))
    check(any(s["side"] == "buy-side" and s["price"] == 110 for s in sweeps) and not any(p["price"] == 110 for p in pools),
          "analysis: a wick through the equal highs that closes back below is a liquidity sweep")
    vp = an.volume_profile([[0, 100, 101, 100, 101, 10], [60, 104.5, 105.5, 104.5, 105, 1000], [120, 109, 110, 109, 110, 10]])
    check(vp is not None and 104.5 <= vp["poc"] <= 105.5 and vp["val"] <= vp["poc"] <= vp["vah"],
          f"analysis: volume profile point of control where the volume traded ({vp and vp['poc']})")
    pv = an.pivots(110, 100, 105)
    check(pv["p"] == 105 and pv["r1"] == 110 and pv["s1"] == 100 and pv["r2"] == 115 and pv["tc"] == pv["bc"] == 105,
          "analysis: floor pivots and CPR")
    dly = [(date(2026, 12, 7) + timedelta(days=k), 100, 100 + k, 99 - k * 0.1, 100 + k / 2) for k in range(5)] + \
          [(date(2026, 12, 14), 101, 106, 100, 104), (date(2026, 12, 15), 104, 108, 103, 107)]
    rl = an.ref_levels(dly, date(2026, 12, 16), {i: [107 + i * 0.1, 107.5 + i * 0.1, 106.8, 107.2, 10] for i in range(20)})
    check(rl["pdh"] == 108 and rl["pdl"] == 103 and rl["pdc"] == 107 and rl["pwh"] == 104 and rl["pwl"] == 98.6
          and rl["open"] == 107 and rl["orh"] == 108.9 and rl["orl"] == 106.8,
          f"analysis: previous day / week levels and the 15-minute opening range ({rl})")
    full = await charts.payload(None, "stocks", stock.st.symbol, "5", False)
    check(isinstance(full.get("analysis"), dict) and "obs" in full["analysis"] and full["ref"].get("pdh") is not None
          and "pivots" in full["ref"], "charts: the full chart carries the price-action reading and reference levels")
    json.dumps(full, allow_nan=False)

    # ---- alerts --------------------------------------------------------------------------------
    from app.alerts import AlertService
    al = AlertService(ctx, charts)
    st0 = live2.engine.items[0]
    px0 = st0.ltp
    a1 = al.add(st0.st.eq, st0.st.symbol, px0 * 1.01)
    check(a1["cond"] == "above" and a1["tracked"] and not await al.check(), "alerts: set above the price, not fired yet")
    st0.ltp = px0 * 1.02
    fired = await al.check()
    st0.ltp = px0
    check(len(fired) == 1 and fired[0]["id"] == a1["id"] and any(m.get("type") == "alert" for m in hub.msgs),
          "alerts: fires once the price trades through it and is pushed to the page")
    a2 = al.add(st0.st.eq, st0.st.symbol, px0 * 0.99)
    al.delete(a2["id"])
    check(a2["cond"] == "below" and all(a["id"] != a2["id"] for a in al.list()) and not await al.check(),
          "alerts: below-price alerts, deleting, and a fired alert does not fire again")

    # ---- scanner -------------------------------------------------------------------------------
    from app.scanner import Scanner
    sc = Scanner(ctx, lambda: live2.engine)
    out = sc.scan()
    x1 = live2.engine.items[1]
    old = x1.ltp
    x1.ltp = sc.daily[x1.st.symbol]["pdh"] * 1.01
    row = next(r for r in sc.scan()["rows"] if r["s"] == x1.st.symbol)
    x1.ltp = old
    check(len(out["rows"]) >= len(live2.engine.items) - 5 and "pdh" in row["flags"] and row["below"] is not None,
          f"scanner: every stock read; a price above yesterday's high is flagged ({row['flags']})")
    json.dumps(out, allow_nan=False)

    rng = random.Random(7)
    items = [Item(Stock(f"S{k}", f"NSE:S{k}-EQ", None, None, f"S{k}", "X", "X", 1), 1.0, 100.0) for k in range(12)]
    true = [rng.random() + 0.2 for _ in items]
    true = [100 * w / sum(true) for w in true]
    path: list = [None] * (SESSION_MINUTES + 1)
    lv = [100.0] * len(items)
    for i in range(1, 200):
        for k, x in enumerate(items):
            lv[k] *= 1 + rng.gauss(0, 0.002)
            x.ltpp[i] = lv[k]
        path[i] = 20000 * (1 + sum(w / 100 * (lv[k] / 100 - 1) for k, w in enumerate(true)))
    est, r2 = estimate_weights(items, path, 20000.0, 199)
    err = max(abs(est[x.st.symbol] - w) for x, w in zip(items, true))
    check(err < 0.3 and r2 > 0.999, f"index weights recovered from minute prices (max error {err:.3f} pts of %, R2 {r2:.5f})")
    views = Views(ctx, lambda: live2.engine, lambda: svc)
    nv = views.engine("nifty50")
    check(nv is not None and nv.view == "nifty50" and 0 < len(nv.items) <= 50 and nv.items[0] is live2.engine.by_sym[nv.items[0].st.symbol],
          f"NIFTY 50 view shares the live stock prices ({len(nv.items) if nv else 0} members)")
    before = len(hub.msgs)
    await views.after_tick()
    check(any(m.get("view") == "sensex30" for m in hub.msgs[before:]), "index views send their own ticks")
    json.dumps(nv.snapshot(), allow_nan=False)
    main_rk = dict(live2.engine.rk)
    views.engine("sensex30")
    check(live2.engine.rk == main_rk and all(main_rk[s][0] == "bull" for s in live2.engine.boards["bull"]),
          "stock view keeps its own board ranks when index views recompute")

    # ---- market page, news tags, ML model plumbing, AI without a key --------------------------
    from app.news import Tagger, parse_feed, sentiment
    from app.market import MarketService, _expiry_days
    from app import signals as sig
    from app.ai import AIService, AIUnavailable
    tg = Tagger(stocks)
    check(tg.symbols("HDFC Bank, Infosys drag Sensex; L&T gains on order win")[:3] == ["HDFCBANK", "INFY", "LT"],
          "news: company names and short forms map to NSE symbols")
    check(sentiment("Crude oil prices jump 3% on supply fears") < 0 and sentiment("RBI cuts repo rate by 25 bps") > 0
          and sentiment("Sensex falls 600 points as FIIs sell") < 0, "news: sentiment flips for crude, reads rate cuts and FII selling")
    rss = ('<rss><channel><item><title>Reliance Industries shares surge 4% on Jio listing plan</title>'
           '<link>https://x.example/a</link><pubDate>Tue, 15 Dec 2026 10:05:00 +0530</pubDate></item>'
           '<item><title>RBI keeps repo rate unchanged</title><link>https://x.example/b</link>'
           '<pubDate>Tue, 15 Dec 2026 10:00:00</pubDate></item></channel></rss>')
    rows = parse_feed("ET Markets", rss, tg, now_ist())
    check(len(rows) == 2 and rows[0]["syms"] == ["RELIANCE"] and rows[0]["scope"] == "stock" and rows[0]["sent"] > 0
          and rows[1]["cat"] == "RBI & rates" and rows[1]["scope"] == "market", "news: RSS items parsed and tagged")
    check(store.news_add(rows) == 2 and store.news_add(rows) == 0, "news: the same headline is stored once")
    csv_text = ('"Participant wise Open Interest",,,\nClient Type,Future Index Long,Future Index Short,Future Stock Long,'
                'Future Stock Short       ,Option Index Call Long,Option Index Put Long,Option Index Call Short,'
                'Option Index Put Short\nFII,30000,70000,1,1,100,200,150,50\n')
    po = MarketService._parse_partoi(csv_text)
    check(po["FII"]["fl"] == 30000 and po["FII"]["fs"] == 70000 and po["FII"]["ps"] == 50,
          "market: participant-wise OI csv parsed (header spaces stripped)")
    ex = _expiry_days(date(2026, 12, 21), date(2026, 12, 31), 3)
    check(ex == [(date(2026, 12, 24), False), (date(2026, 12, 31), True)],
          "market: SENSEX Thursday expiries, last one of the month flagged monthly")
    v = sig.intraday_view(100.0, 99.0, 2.0, 99.5, None, {}, None)
    sc = v["score"]
    sig.add_factor(v, {"name": "ML model", "score": 1, "text": "x"})
    check(v["score"] == sc + 1 and v["max"] == 11 and v["factors"][-1]["name"] == "ML model", "signals: ML model added as one factor")
    os.environ.pop("ANTHROPIC_API_KEY", None)
    ai = AIService(ctx, lambda: None, lambda: None, lambda: None, lambda: None, lambda: None)
    import app.ai as ai_mod
    ai_mod._has_credentials = lambda: False
    try:
        await ai.write_brief("now")
        got = None
    except AIUnavailable as exc:
        got = str(exc)
    check(got is not None and "ANTHROPIC_API_KEY" in got and ai.status()["state"] == "no-key",
          "ai: without a key the AI says how to turn it on and makes no call")
    await check_insights(tmp)
    check_access(tmp)
    print("\nAll offline checks passed.")


async def check_insights(tmp: Path) -> None:
    """Deep option analytics on a synthetic Black-Scholes chain: fair values, parity, unusual activity, EV,
    settle probabilities, surface, story, event studies and news impact."""
    from app import insights, quant, studies
    from app.moved import fit_drivers
    st = Store(tmp / "ins.db")
    today, near, pos = date(2026, 12, 18), date(2026, 12, 22), date(2026, 12, 29)
    now = datetime(2026, 12, 18, 11, 45, tzinfo=IST)
    T = quant.years_to(near, now)
    c, p = quant.bs_price(25600, 25500, T, 13, True), quant.bs_price(25600, 25500, T, 13, False)
    fwd = 25600 * math.exp(quant.RISK_FREE * T)
    check(abs(c - p - (fwd - 25500) * math.exp(-quant.RISK_FREE * T)) < 1e-6, "quant: Black-Scholes call - put = discounted forward - strike")
    check(abs(float(quant.implied_vol(c, 25600, 25500, T, True)) - 13) < 0.01, "quant: implied volatility round-trips (13%)")
    pr = quant.settle_probs(25600, [24600 + 50 * k for k in range(41)], [13] * 41, T, 50)
    check(abs(sum(pr) - 1) < 1e-9 and max(pr[1:-1]) == pr[20], "quant: settle probabilities sum to 1 and peak at the money")

    def chain(exp: date, tag: str, spot: float = 25600.0) -> dict:
        Tx = quant.years_to(exp, now)
        rows = {}
        for k in range(24400, 26850, 50):
            r = {}
            for typ in ("CE", "PE"):
                v = 12 + 0.03 * abs(k - spot) / 50
                px = float(quant.bs_price(spot, k, Tx, v, typ == "CE"))
                r[typ] = {"sym": f"NSE:NIFTY{tag}{k}{typ}", "ltp": round(px, 2), "bid": round(max(px - 0.5, 0.05), 2),
                          "ask": round(px + 0.5, 2), "oi": 1e6, "vol": 1e5, "iv": v}
            rows[float(k)] = r
        return rows
    rows, prow = chain(near, "N"), chain(pos, "P")
    par = insights.parity(rows, 25600, T, None, None)
    check(abs(par["carry"] - quant.RISK_FREE * 100) < 0.05 and par["arb"]["edge"] < 0,
          f"parity: options-implied carry {par['carry']}% matches the rate; no free conversion/reversal")

    class _S:
        pass
    s = _S()
    s.key, s.spot, s.pc, s.vix, s.fut, s.open, s.atr = "NIFTY", 25600.0, 25550.0, 11.0, None, 25580.0, 200.0
    s.near_exp, s.pos_exp, s.rows, s.pos_rows, s.exps = near, pos, rows, prow, [(near, 1), (pos, 2)]
    s.m, s.pm, s.closes = {"atmIv": 12.0, "maxPain": 25600}, {"atmIv": 12.0}, [25000 * (1 + 0.006 * math.sin(i)) for i in range(60)]
    leg = rows[25650.0]["CE"]
    s.sugg = {"intraday": {"buy": {"action": "BUY", "legs": [{"sym": leg["sym"], "strike": 25650.0, "type": "CE", "side": "BUY",
                                                             "price": leg["ltp"]}], "entry": leg["ltp"], "sl": leg["ltp"] - 30,
                                   "target": leg["ltp"] + 60, "slIdx": 25540.0, "lot": 75},
                           "sell": {"action": None}},
              "positional": {"buy": {"action": None}, "sell": {"action": None}}}

    class _Hub:
        async def broadcast(self, m):
            pass

    class _Ctx:
        store, hub = st, _Hub()

    class _O:
        pass
    o = _O()
    o.st, o.day = {"NIFTY": s}, today
    svc = insights.InsightService(_Ctx, lambda: o)
    for i in range(100, 151):
        for r in rows.values():
            for row in r.values():
                row["vol"] += 2000
        if i == 150:
            hot = rows[25800.0]["CE"]
            hot["vol"] += 400000
            hot["oi"] *= 1.12
            hot["ltp"] += 5
        extras = svc.on_poll(s, i, True, today, {}, {"NIFTY": 75})
    u = st.uoa_get(today, "NIFTY")
    check(len(u) == 1 and u[0]["strike"] == 25800 and u[0]["kind"] == "Buying" and u[0]["lean"] == 1,
          "unusual activity: one volume + OI burst flagged as call buying (and nothing else)")
    check(abs(extras.get("carry", 0) - quant.RISK_FREE * 100) < 0.05 and st.oi_get(today, "NIFTY"), "insights: carry joins the minute series; OI ladder snapshots saved")
    for _ in range(100):
        if svc.ev.get("NIFTY"):
            break
        await asyncio.sleep(0.05)
    ev = (svc.ev.get("NIFTY") or {}).get("sugg", {}).get("intraday", {}).get("buy", {})
    imp = ev.get("implied") or {}
    check(bool(imp) and abs(imp["evUnit"]) < 3 and abs(imp["pTarget"] + imp["pStop"] + imp["pTime"] - 1) < 1e-6,
          f"EV: a fairly priced buy simulates to about zero ({imp.get('evUnit')} a unit) under its own IV")
    e = svc.expiry("NIFTY", s, today, today)
    check(e["topPin"]["k"] == 25600 and abs(sum(x["p"] for x in e["pins"]) - 1) < 1e-3, "expiry: most likely settle strike is the ATM; probabilities sum to 1")
    sf = svc.surface("NIFTY", s, today, today)
    check(len(sf["expiries"]) == 2 and all(abs(x["atm"] - 12) < 0.3 for x in sf["expiries"]), "surface: two expiries with ATM IV 12%")
    for i in range(0, 200):
        spot = 25600 + (i - 100) * 2 if i > 100 else 25600 - i * 0.2
        st.series_put(today, "NIFTY", i, {"spot": spot, "pcr": 0.9 if i < 120 else 1.1, "res": 25700 if i < 150 else 25800,
                                         "sup": 25500, "score": 0, "straddle": 300 - i * 0.5})
    story = insights.build_story(st, "NIFTY", today)
    kinds = {x["kind"] for x in story["events"]}
    check({"orb", "pcr", "wall", "uoa"} <= kinds, f"story: breakout, PCR, wall shift and unusual activity on the timeline ({sorted(kinds)})")
    check(studies.reaction_day(date(2026, 12, 9), "23:30") == date(2026, 12, 10) and
          studies.reaction_day(date(2026, 12, 4), "10:00") == date(2026, 12, 4), "event studies: US night events react next session, RBI the same day")
    import random
    rnd = random.Random(3)
    nifty, spx, inr, brent = {}, {}, {}, {}
    n = sp = ir = br = 100.0
    last_a = 0.0
    d = date(2023, 1, 2)
    while len(nifty) < 400:
        d += timedelta(days=1)
        if d.weekday() > 4:
            continue
        a, b, c2 = rnd.gauss(0, 1), rnd.gauss(0, 0.3), rnd.gauss(0, 1.5)
        sp *= math.exp(a / 100)
        ir *= math.exp(b / 100)
        br *= math.exp(c2 / 100)
        n *= math.exp(0.5 * last_a / 100 - 0.4 * b / 100 + rnd.gauss(0, 0.5) / 100)    # yesterday's US move, today's rupee
        last_a = a
        ds = d.isoformat()
        nifty[ds], spx[ds], inr[ds], brent[ds] = n, sp, ir, br
    fit = fit_drivers({"NIFTY": nifty, "SPX": spx, "USDINR": inr, "BRENT": brent}, "NIFTY")
    check(fit is not None and abs(fit["beta"][1] - 0.5) < 0.1 and fit["beta"][2] < -0.2,
          f"what moved: regression recovers a planted S&P 500 beta 0.5 and a negative rupee beta ({fit and [round(x, 2) for x in fit['beta']]})")
    t0 = int(datetime(2026, 12, 18, 10, 0, tzinfo=IST).timestamp())
    st.news_add([{"id": f"n{k}", "ts": t0 + k * 600, "src": "Feed", "title": f"Nifty falls sharply {k}", "link": "x",
                  "cat": "market", "syms": [], "scope": "market", "sent": -2} for k in range(5)])
    ni = studies.news_impact(st, 10)
    check(ni["all"]["n"] == 5 and ni["all"].get("hitPre") is not None and ni["all"].get("hit15") is not None,
          "news impact: index moves before and 5/15/60 minutes after each market headline measured")


def check_access(tmp: Path) -> None:
    """Who may come in: this PC, Tailscale logins, and public-link visitors with the shared password."""
    import time
    from app import access
    access.RUNTIME_DIR = tmp                      # signing key in the temp folder, not runtime/
    pw = ["test-pass"]
    access.password = lambda: pw[0]
    ts = "pc.tailnet.ts.net"
    pub = {"host": ts, "tailscale-funnel-request": "?1", "x-forwarded-for": "203.0.113.7", "x-forwarded-host": ts}
    w = access.identify({"host": "127.0.0.1:8000"}, "127.0.0.1", {})
    check(w.kind == "owner" and w.ok and not w.guest, "access: a browser on this PC is the owner, no password")
    w = access.identify({"host": "evil.example"}, "127.0.0.1", {})
    check(w.kind == "public" and not w.ok, "access: a foreign Host name on this PC is not the owner (DNS rebinding)")
    w = access.identify({"host": ts, "tailscale-user-login": "friend@example.com", "x-forwarded-for": "100.64.0.3"},
                        "127.0.0.1", {})
    check(w.kind == "tailnet" and w.ok and w.guest, "access: another Tailscale login may view only")
    w = access.identify(pub, "127.0.0.1", {})
    check(w.kind == "public" and not w.ok and w.ip == "203.0.113.7", "access: a public-link visitor needs the password")
    good = access.make_cookie()
    w = access.identify(pub, "127.0.0.1", {access.COOKIE: good})
    check(w.ok and w.guest, "access: with the signed cookie a public visitor may view only")
    ver, exp, sig = good.split(".")
    bad = [f"{ver}.{int(exp) + 999}.{sig}", f"{ver}.{exp}.{sig[:-1]}{'0' if sig[-1] != '0' else '1'}",
           f"{ver}.{int(time.time()) - 5}.{sig}", "junk", ""]
    check(not any(access.cookie_valid(c) for c in bad), "access: edited, expired or junk cookies are refused")
    pw[0] = "new-pass"
    check(not access.cookie_valid(good), "access: changing the password signs everyone out")
    check(access.check_password("new-pass") and access.check_password(" new-pass ")
          and not access.check_password("test-pass"), "access: password check (spaces around it ignored)")
    pw[0] = ""
    check(not access.check_password("") and not access.cookie_valid(access.make_cookie()),
          "access: an empty GUEST_PASSWORD keeps the public link closed")
    for _ in range(access.FAIL_PER_IP):
        access.failed("198.51.100.1")
    check(access.locked("198.51.100.1") > 0 and access.locked("198.51.100.2") == 0,
          "access: 5 wrong passwords lock that address only")
    check(access.same_origin({"host": ts, "origin": f"https://{ts}"})
          and not access.same_origin({"host": ts, "origin": "https://evil.example"})
          and not access.same_origin({"host": ts, "origin": "null"})
          and access.same_origin({"host": "127.0.0.1:8000", "origin": "http://localhost:5173"}),
          "access: requests sent by other sites are told apart")


if __name__ == "__main__":
    asyncio.run(main())

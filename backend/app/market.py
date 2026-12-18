"""Market page: what moves NIFTY and SENSEX, gathered in one place.

- Global markets: US, US futures, Asia, Europe, crude, gold, dollar, rupee, US 10-year yield (Yahoo, every 3 min)
- GIFT Nifty futures (NSE IX, every 2 min): the best early read of NIFTY's opening
- FII / DII cash flows (NSE, evenings) and participant-wise index futures/options positions (NSE archives)
- News headlines (news.py) and an event calendar (data/events.json, expiries, holidays, FairEconomy)
- Drivers: each input turned into a -1..+1 push on Indian stocks, and one weighted "market bias" from them.

The bias is rule-based context, not a forecast. Sources are public pages read at a low rate for personal use;
Yahoo's terms don't allow automated access, so it is used lightly and can be switched off (MARKET_YAHOO=0).
"""
from __future__ import annotations

import asyncio
import csv
import json
import logging
import os
import time
from datetime import date, datetime, timedelta
from typing import Any, Callable

import httpx

from .clock import HOLIDAYS, IST, is_trading_day, now_ist, phase, prev_trading_day
from .config import DATA_DIR
from .context import Ctx
from .news import FEEDS, UA, Tagger, parse_feed

log = logging.getLogger("market")

# (Yahoo symbol, label, group, unit)  unit: "%" = show % change, "bp" = yield change in basis points
GLOBAL = [
    ("ES=F", "S&P 500 fut", "US futures", "%"), ("NQ=F", "Nasdaq fut", "US futures", "%"),
    ("^GSPC", "S&P 500", "US close", "%"), ("^NDX", "Nasdaq 100", "US close", "%"), ("^DJI", "Dow Jones", "US close", "%"),
    ("^N225", "Nikkei 225", "Asia", "%"), ("^HSI", "Hang Seng", "Asia", "%"), ("^KS11", "Kospi", "Asia", "%"),
    ("000001.SS", "Shanghai", "Asia", "%"),
    ("^GDAXI", "DAX", "Europe", "%"), ("^FTSE", "FTSE 100", "Europe", "%"),
    ("BZ=F", "Brent crude", "Commodities", "%"), ("CL=F", "WTI crude", "Commodities", "%"), ("GC=F", "Gold", "Commodities", "%"),
    ("INR=X", "USD/INR", "Currency & yields", "%"), ("DX-Y.NYB", "Dollar index", "Currency & yields", "%"),
    ("^TNX", "US 10Y yield", "Currency & yields", "bp"),
]
YAHOO_SPARK = ["https://query1.finance.yahoo.com/v7/finance/spark", "https://query2.finance.yahoo.com/v7/finance/spark"]
GIFT_URL = "https://www.nseix.com/api/market-rate?type=derivatives"
NSE_WARMUP = "https://www.nseindia.in/reports/fii-dii"
FIIDII_URL = "https://www.nseindia.in/api/fiidiiTradeReact"
PART_OI_URL = "https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_{:%d%m%Y}.csv"
FF_URL = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
EVENTS_FILE = DATA_DIR / "events.json"

EVERY = {"global": 180, "gift": 120, "news": 60, "fiidii": 1200, "partoi": 1800, "calendar": 6 * 3600}
FEED_EVERY = {"NSE filings": 600, "RBI": 900, "SEBI": 900}      # others every 3 minutes
NEWS_KEEP_DAYS = 10
USE_YAHOO = os.getenv("MARKET_YAHOO", "1").strip() != "0"


def _f(v: Any) -> float | None:
    try:
        return float(str(v).replace(",", ""))
    except (TypeError, ValueError):
        return None


def _clip(v: float, lim: float = 1.0) -> float:
    return max(-lim, min(lim, v))


def _thin(vals: list[float], n: int = 40) -> list[float]:
    if len(vals) <= n:
        return [round(v, 4) for v in vals]
    step = (len(vals) - 1) / (n - 1)
    return [round(vals[round(k * step)], 4) for k in range(n)]


def report_day(now: datetime, ready: tuple[int, int]) -> date:
    """The latest trading day whose evening report (published around `ready` IST) should be out."""
    d = now.date()
    if is_trading_day(d) and (now.hour, now.minute) >= ready:
        return d
    return prev_trading_day(d)


def _expiry_days(start: date, end: date, weekday: int) -> list[tuple[date, bool]]:
    """Weekly expiries on `weekday` (moved to the trading day before a holiday), flagged when monthly."""
    out = []
    d = start - timedelta(days=7)
    d += timedelta(days=(weekday - d.weekday()) % 7)
    while d <= end + timedelta(days=7):
        nxt = d + timedelta(days=7)
        monthly = nxt.month != d.month
        x = d
        while not is_trading_day(x):
            x -= timedelta(days=1)
        if start <= x <= end:
            out.append((x, monthly))
        d = nxt
    return out


class MarketService:
    def __init__(self, ctx: Ctx, stock_engine: Callable[[], Any], options: Callable[[], Any]):
        self.ctx, self.stock_engine, self.options = ctx, stock_engine, options
        self.http = httpx.AsyncClient(timeout=15, follow_redirects=True,
                                      headers={"User-Agent": UA, "Accept-Language": "en-IN,en;q=0.9"})
        self.nse: httpx.AsyncClient | None = None
        self.nse_at = 0.0
        self.globals: dict[str, dict] = {}
        self.gift: dict | None = None
        self.ff: list[dict] = []
        self.src: dict[str, dict] = {}
        self.due: dict[str, float] = {}
        self.feed_due: dict[str, float] = {}
        self.tagger: Tagger | None = None
        self.tagger_n = -1
        self.news_hooks: list[Callable[[], Any]] = []
        self.updated = 0.0
        self.started = time.monotonic()

    # ---- loop -----------------------------------------------------------------------------------
    async def run(self) -> None:
        await asyncio.sleep(4)
        jobs = {"global": self._global, "gift": self._gift, "news": self._news, "fiidii": self._fiidii,
                "partoi": self._partoi, "calendar": self._calendar}
        while True:
            changed = False
            for name, job in jobs.items():
                if name == "global" and not USE_YAHOO:
                    continue
                if time.monotonic() < self.due.get(name, 0):
                    continue
                try:
                    changed |= bool(await job())
                    self.due[name] = time.monotonic() + EVERY[name]
                    if name != "news":
                        self._mark(name, True)
                except Exception as exc:                  # network trouble: try again in a few minutes
                    self._mark(name, False, exc)
                    self.due[name] = time.monotonic() + min(EVERY[name], 300)
            if changed:
                self.updated = time.time()
                await self.ctx.hub.broadcast({"type": "market"})
            await asyncio.sleep(10)

    def _mark(self, name: str, ok: bool, exc: Exception | None = None) -> None:
        prev = self.src.get(name, {})
        if not ok and prev.get("ok", True):
            log.warning("%s: %s", name, exc or "failed")
        self.src[name] = {"ok": ok, "at": now_ist().strftime("%d %b %H:%M"),
                          "error": None if ok else (str(exc) or type(exc).__name__)[:160],
                          "lastOk": prev.get("lastOk") if not ok else now_ist().strftime("%d %b %H:%M")}

    async def _json(self, url: str, client: httpx.AsyncClient | None = None, **kw) -> Any:
        r = await (client or self.http).get(url, **kw)
        r.raise_for_status()
        return r.json()

    def _kv(self, key: str) -> dict:
        try:
            return json.loads(self.ctx.store.kv_get(key) or "{}")
        except ValueError:
            return {}

    # ---- global markets -------------------------------------------------------------------------
    async def _global(self) -> bool:
        params = {"symbols": ",".join(g[0] for g in GLOBAL), "range": "1d", "interval": "15m"}
        data, err = None, None
        for url in YAHOO_SPARK:
            try:
                data = await self._json(url, params=params, headers={"Accept": "application/json"})
                break
            except (httpx.HTTPError, ValueError) as exc:
                err = exc
        if data is None:
            raise err or RuntimeError("no data")
        got = 0
        for item in (data.get("spark") or {}).get("result") or []:
            resp = (item.get("response") or [{}])[0]
            meta = resp.get("meta") or {}
            price = _f(meta.get("regularMarketPrice"))
            prev = _f(meta.get("chartPreviousClose") or meta.get("previousClose"))
            if price is None:
                continue
            quote = ((resp.get("indicators") or {}).get("quote") or [{}])[0]
            closes = [c for c in (quote.get("close") or []) if c is not None]
            self.globals[item.get("symbol")] = {
                "price": price, "prev": prev,
                "chg": price - prev if prev else None,
                "pct": (price / prev - 1) * 100 if prev else None,
                "t": meta.get("regularMarketTime"), "spark": _thin(closes),
            }
            got += 1
        if not got:
            raise RuntimeError("empty response")
        return True

    # ---- GIFT Nifty -----------------------------------------------------------------------------
    async def _gift(self) -> bool:
        data = await self._json(GIFT_URL, headers={"Accept": "application/json", "Referer": "https://www.nseix.com/"})
        rows = [x for x in (data.get("data") or []) if x.get("SYMBOL") == "NIFTY"
                and str(x.get("INSTRUMENTTYPE", "")).startswith("FUTIDX")]
        if not rows:
            raise RuntimeError("no NIFTY futures in the response")

        def exp(x: dict) -> date:
            try:
                return datetime.strptime(x.get("EXPIRYDATE", ""), "%d-%b-%Y").date()
            except ValueError:
                return date.max
        live = [x for x in rows if (x.get("CONTRACTSTRADED") or 0) > 0] or rows
        near = min(live, key=exp)
        price = _f(near.get("LASTPRICE"))
        if not price:
            raise RuntimeError("no price")
        self.gift = {"price": price, "chg": _f(near.get("DAYCHANGE")), "pct": _f(near.get("PERCHANGE")),
                     "expiry": near.get("EXPIRYDATE"), "t": near.get("TIMESTMP"),
                     "contracts": near.get("CONTRACTSTRADED")}
        return True

    # ---- FII / DII cash flows -------------------------------------------------------------------
    async def _nse_client(self) -> httpx.AsyncClient:
        """nseindia.in wants the cookies its pages set before it answers the data API."""
        if self.nse is None or time.monotonic() - self.nse_at > 1800:
            if self.nse is not None:
                await self.nse.aclose()
            self.nse = httpx.AsyncClient(timeout=15, follow_redirects=True,
                                         headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9"})
            await self.nse.get(NSE_WARMUP, headers={"Accept": "text/html,application/xhtml+xml"})
            self.nse_at = time.monotonic()
        return self.nse

    async def _fiidii(self) -> bool:
        hist = self._kv("fiidii")
        want = report_day(now_ist(), (17, 45)).isoformat()
        if hist and max(hist) >= want:
            return False
        client = await self._nse_client()
        rows = await self._json(FIIDII_URL, client, headers={"Accept": "application/json", "Referer": NSE_WARMUP})
        day, rec = None, {}
        for r in rows if isinstance(rows, list) else []:
            try:
                day = datetime.strptime(r.get("date", ""), "%d-%b-%Y").date().isoformat()
            except ValueError:
                continue
            who = "fii" if "FII" in str(r.get("category", "")).upper() else "dii"
            rec[who] = _f(r.get("netValue"))
            rec[f"{who}Buy"], rec[f"{who}Sell"] = _f(r.get("buyValue")), _f(r.get("sellValue"))
        if not day or day in hist:
            return False
        hist[day] = rec
        hist = dict(sorted(hist.items())[-90:])
        self.ctx.store.kv_set("fiidii", json.dumps(hist))
        log.info("FII/DII %s: FII %+.0f cr, DII %+.0f cr", day, rec.get("fii") or 0, rec.get("dii") or 0)
        return True

    # ---- participant-wise open interest ---------------------------------------------------------
    @staticmethod
    def _parse_partoi(text: str) -> dict:
        lines = text.splitlines()
        rd = csv.reader(lines[1:])
        header = [h.strip() for h in next(rd)]
        out = {}
        for row in rd:
            if not row or not row[0].strip():
                continue
            rec = dict(zip(header, (c.strip() for c in row)))

            def n(k: str) -> int:
                return int(_f(rec.get(k)) or 0)
            out[rec.get("Client Type", "?")] = {
                "fl": n("Future Index Long"), "fs": n("Future Index Short"),
                "cl": n("Option Index Call Long"), "cs": n("Option Index Call Short"),
                "pl": n("Option Index Put Long"), "ps": n("Option Index Put Short"),
                "sfl": n("Future Stock Long"), "sfs": n("Future Stock Short"),
            }
        return out

    async def _partoi(self) -> bool:
        hist, miss = self._kv("partoi"), self._kv("partoi_miss")
        last = report_day(now_ist(), (19, 0))
        days, d = [], last
        while len(days) < 10:
            days.append(d)
            d = prev_trading_day(d)
        todo = [x for x in days if x.isoformat() not in hist and x.isoformat() not in miss][:4]
        changed = False
        for x in todo:
            r = await self.http.get(PART_OI_URL.format(x))
            if r.status_code == 200 and "Client Type" in r.text[:600]:
                hist[x.isoformat()] = self._parse_partoi(r.text)
                changed = True
            elif x < last - timedelta(days=3):
                miss[x.isoformat()] = r.status_code              # an old day that isn't there: don't ask again
            await asyncio.sleep(1.5)
        if changed:
            hist = dict(sorted(hist.items())[-30:])
            self.ctx.store.kv_set("partoi", json.dumps(hist))
        self.ctx.store.kv_set("partoi_miss", json.dumps(dict(sorted(miss.items())[-60:])))
        return changed

    # ---- news -----------------------------------------------------------------------------------
    def _ensure_tagger(self) -> Tagger:
        eng = self.stock_engine()
        stocks = [x.st for x in eng.items] if eng is not None else []
        if self.tagger is None or (stocks and len(stocks) != self.tagger_n):
            self.tagger, self.tagger_n = Tagger(stocks), len(stocks)
        return self.tagger

    async def _feed(self, src: str, url: str, now: datetime) -> list[dict]:
        try:
            r = await self.http.get(url, headers={"Accept": "application/rss+xml, application/xml, text/xml, */*"})
            r.raise_for_status()
            rows = await asyncio.to_thread(parse_feed, src, r.text, self.tagger, now)
            self._mark(f"news:{src}", True)
            return rows
        except Exception as exc:
            self._mark(f"news:{src}", False, exc)
            return []

    async def _news(self) -> bool:
        if self.stock_engine() is None and time.monotonic() - self.started < 90:
            return False                                   # wait briefly for the stock list (for symbol tags)
        self._ensure_tagger()
        now, mono = now_ist(), time.monotonic()
        due = [(s, u) for s, u in FEEDS if mono >= self.feed_due.get(s, 0)]
        if not due:
            return False
        for s, _ in due:
            self.feed_due[s] = mono + FEED_EVERY.get(s, 180)
        results = await asyncio.gather(*(self._feed(s, u, now) for s, u in due))
        lo, hi = now.timestamp() - 3 * 86400, now.timestamp() + 3600
        rows = [r for res in results for r in res if lo <= r["ts"] <= hi]
        added = await asyncio.to_thread(self.ctx.store.news_add, rows)
        self.ctx.store.news_prune(int(now.timestamp() - NEWS_KEEP_DAYS * 86400))
        ok = sum(1 for s, _ in FEEDS if self.src.get(f"news:{s}", {}).get("ok"))
        self.src["news"] = {"ok": ok > 0, "at": now.strftime("%d %b %H:%M"), "error": None if ok else "all feeds failed",
                            "feeds": f"{ok}/{len(FEEDS)}"}
        if added:
            for hook in self.news_hooks:
                hook()
        return added > 0

    # ---- calendar -------------------------------------------------------------------------------
    async def _calendar(self) -> bool:
        data = await self._json(FF_URL, headers={"Accept": "application/json"})
        out = []
        for e in data if isinstance(data, list) else []:
            imp, cur = str(e.get("impact", "")), str(e.get("country", ""))
            if cur not in ("USD", "CNY", "EUR", "JPY", "INR") or not (imp == "High" or (cur == "INR" and imp == "Medium")):
                continue
            try:
                t = datetime.fromisoformat(str(e.get("date"))).astimezone(IST)
            except ValueError:
                continue
            out.append({"date": t.date().isoformat(), "time": t.strftime("%H:%M"), "title": f"{cur}: {e.get('title')}",
                        "country": cur[:2], "impact": imp.lower(), "forecast": e.get("forecast") or None,
                        "previous": e.get("previous") or None, "src": "FairEconomy"})
        self.ff = out
        try:                     # keep every high-impact event: the event studies learn from them later
            self.ctx.store.event_log([(e["date"], e["time"], e["title"], e["country"], e["impact"])
                                      for e in out if e["impact"] == "high"])
        except Exception as exc:
            log.warning("events log: %s", exc)
        return True

    def events(self, days: int = 21) -> list[dict]:
        today = now_ist().date()
        end = today + timedelta(days=days)
        out: list[dict] = []
        try:
            for e in json.loads(EVENTS_FILE.read_text(encoding="utf-8")).get("events", []):
                d = date.fromisoformat(e["date"])
                if today <= d <= end:
                    out.append({**e, "src": "calendar"})
        except (OSError, ValueError, KeyError) as exc:
            log.warning("events.json: %s", exc)
        for d, name in HOLIDAYS.items():
            if today <= d <= end and d.weekday() < 5:
                out.append({"date": d.isoformat(), "title": f"Market holiday: {name}", "country": "IN", "impact": "holiday"})
        for idx, wd in (("NIFTY", 1), ("SENSEX", 3)):
            for d, monthly in _expiry_days(today, end, wd):
                out.append({"date": d.isoformat(), "time": "15:30", "country": "IN", "impact": "expiry",
                            "title": f"{idx} {'monthly' if monthly else 'weekly'} expiry"})
        seen = {(e["date"], e["title"]) for e in out}
        out += [e for e in self.ff if today.isoformat() <= e["date"] <= end.isoformat()
                and (e["date"], e["title"]) not in seen]
        out.sort(key=lambda e: (e["date"], e.get("time") or "99:99"))
        return out

    # ---- drivers & bias -------------------------------------------------------------------------
    def news_mood(self, hours: float = 6) -> dict:
        since = int(time.time() - hours * 3600)
        rows = self.ctx.store.news(since=since, limit=400)
        vals = []
        for n in rows:
            ai = n.get("ai") or {}
            scope = ai.get("scope") or n.get("scope")
            if scope not in ("market", "global", "sector"):
                continue
            v = ai.get("impact") if ai.get("impact") is not None else n.get("sent")
            if v is not None:
                vals.append(v * (1.0 if scope != "sector" else 0.5))
        avg = sum(vals) / len(vals) if vals else None
        return {"n": len(vals), "avg": round(avg, 2) if avg is not None else None, "hours": hours,
                "ai": sum(1 for n in rows if n.get("ai"))}

    def drivers(self) -> list[dict]:
        out: list[dict] = []

        def add(key: str, label: str, weight: float, signal: float | None, value: str, note: str) -> None:
            if signal is None:
                return
            out.append({"key": key, "label": label, "w": weight, "s": round(_clip(signal), 2), "value": value, "note": note})

        g = self.globals.get
        if self.gift and self.gift.get("pct") is not None:
            p = self.gift["pct"]
            add("gift", "GIFT Nifty", 3, p / 0.6, f"{p:+.2f}%", "Points to where NIFTY trades next")
        if g("ES=F") and g("ES=F")["pct"] is not None:
            p = g("ES=F")["pct"]
            add("usfut", "US futures (S&P)", 2, p / 1.0, f"{p:+.2f}%", "Overnight risk mood")
        if g("^GSPC") and g("^GSPC")["pct"] is not None:
            p = g("^GSPC")["pct"]
            add("usclose", "Wall Street (last close)", 1.5, p / 1.2, f"{p:+.2f}%", "Sets the tone for Asia and India")
        asia = [g(s)["pct"] for s in ("^N225", "^HSI", "^KS11", "000001.SS") if g(s) and g(s)["pct"] is not None]
        if asia:
            p = sum(asia) / len(asia)
            add("asia", "Asian markets", 1.5, p / 1.0, f"{p:+.2f}% avg", "Trade alongside India's morning")
        if g("BZ=F") and g("BZ=F")["pct"] is not None:
            p = g("BZ=F")["pct"]
            add("crude", "Brent crude", 1, -p / 4, f"{p:+.2f}%", "India imports most of its oil: higher is bad")
        if g("INR=X") and g("INR=X")["pct"] is not None:
            p = g("INR=X")["pct"]
            add("inr", "USD/INR", 1, -p / 0.6, f"{p:+.2f}%", "A weaker rupee pushes FIIs to sell")
        if g("^TNX") and g("^TNX")["chg"] is not None:
            bp = g("^TNX")["chg"] * 100
            add("us10y", "US 10Y yield", 1, -bp / 16, f"{bp:+.1f} bp", "Rising US yields pull money from India")
        if g("DX-Y.NYB") and g("DX-Y.NYB")["pct"] is not None:
            p = g("DX-Y.NYB")["pct"]
            add("dxy", "Dollar index", 0.5, -p / 1.0, f"{p:+.2f}%", "A strong dollar hurts emerging markets")

        o = self.options()
        nifty = o.st.get("NIFTY") if o is not None else None
        if nifty is not None and nifty.vix:
            vp = nifty.vix_pct or 0.0
            s = -vp / 10 - (0.5 if nifty.vix > 20 else 0) + (0.25 if nifty.vix < 12 else 0)
            add("vix", "India VIX", 1.5, s, f"{nifty.vix:.2f} ({vp:+.1f}%)", "Fear gauge: rising VIX means hedging demand")
        if nifty is not None and (nifty.m or {}).get("pcr") is not None:
            pcr = nifty.m["pcr"]
            add("pcr", "NIFTY put-call ratio", 1, (pcr - 1.0) / 0.6, f"{pcr:.2f}",
                "More puts written than calls = support below")

        fd = self._kv("fiidii")
        if fd:
            days = sorted(fd)[-5:]
            last = fd[days[-1]]
            if last.get("fii") is not None:
                add("fii", f"FII cash ({datetime.fromisoformat(days[-1]):%d %b})", 1.5, last["fii"] / 5000,
                    f"₹{last['fii']:+,.0f} cr", "Foreign investors' net buying in the cash market")
            if len(days) >= 3:
                tot = sum(fd[d].get("fii") or 0 for d in days)
                add("fii5", f"FII cash, last {len(days)} days", 1, tot / 10000, f"₹{tot:+,.0f} cr", "The trend of foreign flows")
            if last.get("dii") is not None:
                add("dii", "DII cash", 0.5, last["dii"] / 5000, f"₹{last['dii']:+,.0f} cr", "Domestic funds: often buy FII dips")
        po = self._kv("partoi")
        if po:
            d = sorted(po)[-1]
            fii = po[d].get("FII") or {}
            tot = (fii.get("fl") or 0) + (fii.get("fs") or 0)
            if tot:
                lp = 100 * fii["fl"] / tot
                add("fiifut", "FII index futures long %", 1.5, (lp - 45) / 15, f"{lp:.0f}% long",
                    "Below 30% = FIIs heavily short; above 60% = heavily long")

        mood = self.news_mood()
        if mood["avg"] is not None and mood["n"] >= 3:
            add("news", "News mood (6 h)", 1.5, mood["avg"] / 1.0, f"{mood['avg']:+.2f} ({mood['n']} items)",
                "Average impact of market-wide headlines")

        eng = self.stock_engine()
        if eng is not None and getattr(eng, "live", False) and phase(now_ist()) == "open":
            b = eng.breadth
            tot = (b.get("adv") or 0) + (b.get("dec") or 0)
            if tot:
                r = ((b.get("adv") or 0) - (b.get("dec") or 0)) / tot
                add("breadth", "F&O breadth", 1, r * 1.5, f"{b.get('adv')}↑ {b.get('dec')}↓", "How many stocks are rising")
        return out

    def bias(self, drivers: list[dict]) -> dict:
        wsum = sum(d["w"] for d in drivers)
        if not wsum:
            return {"score": None, "label": "No data yet", "coverage": 0}
        score = round(100 * sum(d["w"] * d["s"] for d in drivers) / wsum)
        label = ("Strongly bullish" if score >= 40 else "Bullish" if score >= 15 else "Neutral" if score > -15
                 else "Bearish" if score > -40 else "Strongly bearish")
        today = now_ist().date().isoformat()
        risk = [e["title"] for e in self.events(2) if e.get("impact") == "high" and e.get("country") in ("IN", "US")
                and e["date"] <= (
            now_ist().date() + timedelta(days=1)).isoformat()]
        return {"score": score, "label": label, "coverage": len(drivers), "eventRisk": risk, "date": today}

    # ---- API ------------------------------------------------------------------------------------
    def payload(self) -> dict:
        groups: dict[str, list] = {}
        for sym, label, group, unit in GLOBAL:
            q = self.globals.get(sym)
            groups.setdefault(group, []).append({"sym": sym, "label": label, "unit": unit, **(q or {})})
        o = self.options()
        idx = {}
        if o is not None:
            for k, s in o.st.items():
                idx[k] = {"spot": s.spot, "pc": s.pc, "pct": s.pct, "vix": s.vix, "vixPct": s.vix_pct,
                          "pcr": (s.m or {}).get("pcr"), "maxPain": (s.m or {}).get("maxPain"),
                          "expiry": s.near_exp.isoformat() if s.near_exp else None}
        gift = dict(self.gift) if self.gift else None
        if gift and idx.get("NIFTY", {}).get("spot") and gift.get("pct") is not None:
            base = idx["NIFTY"]["spot"]
            gift["impliedPts"] = round(base * gift["pct"] / 100, 1)
        fd = self._kv("fiidii")
        po = self._kv("partoi")
        part = []
        for d in sorted(po)[-10:]:
            row = {"date": d}
            for who in ("FII", "DII", "Pro", "Client"):
                x = po[d].get(who) or {}
                t = (x.get("fl") or 0) + (x.get("fs") or 0)
                row[who] = {"futNet": (x.get("fl") or 0) - (x.get("fs") or 0),
                            "longPct": round(100 * x["fl"] / t, 1) if t else None,
                            "callNet": (x.get("cl") or 0) - (x.get("cs") or 0),
                            "putNet": (x.get("pl") or 0) - (x.get("ps") or 0)}
            part.append(row)
        drv = self.drivers()
        return {
            "type": "market", "now": now_ist().isoformat(timespec="seconds"), "phase": phase(now_ist()),
            "global": [{"group": k, "items": v} for k, v in groups.items()], "gift": gift, "indices": idx,
            "fiidii": [{"date": d, **v} for d, v in sorted(fd.items())[-15:]], "participants": part,
            "drivers": drv, "bias": self.bias(drv), "events": self.events(),
            "newsMood": self.news_mood(), "sources": self.src, "yahoo": USE_YAHOO,
        }

    def news_payload(self, hours: float = 48, cat: str | None = None, sym: str | None = None,
                     scope: str | None = None, limit: int = 250) -> dict:
        rows = self.ctx.store.news(since=int(time.time() - hours * 3600), limit=1000)
        out = []
        for n in rows:
            ai = n.get("ai") or {}
            if cat and (ai.get("category") or n["cat"]) != cat:
                continue
            if sym and sym not in (ai.get("symbols") or n["syms"]):
                continue
            if scope and (ai.get("scope") or n["scope"]) != scope:
                continue
            out.append(n)
            if len(out) >= limit:
                break
        cats: dict[str, int] = {}
        for n in rows:
            c = (n.get("ai") or {}).get("category") or n["cat"]
            cats[c] = cats.get(c, 0) + 1
        return {"type": "news", "items": out, "categories": cats, "total": len(rows)}

    async def close(self) -> None:
        await self.http.aclose()
        if self.nse is not None:
            await self.nse.aclose()

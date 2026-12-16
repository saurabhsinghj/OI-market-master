"""F&O stock universe from the public Fyers symbol masters + our sector map."""
from __future__ import annotations

import csv
import io
import logging
from dataclasses import dataclass
from datetime import date

import httpx

from .clock import epoch_date
from .config import CACHE_DIR, DATA_DIR, settings

log = logging.getLogger("universe")

MASTER_URLS = {
    "NSE_FO": "https://public.fyers.in/sym_details/NSE_FO.csv",
    "NSE_CM": "https://public.fyers.in/sym_details/NSE_CM.csv",
    "BSE_FO": "https://public.fyers.in/sym_details/BSE_FO.csv",
}
BENCHMARK = "NSE:NIFTY50-INDEX"
STOCK_FUTURE = "13"   # Fyers instrument type for stock futures (11 = index futures)


@dataclass(frozen=True)
class Stock:
    symbol: str             # BAJAJ-AUTO
    eq: str                 # NSE:BAJAJ-AUTO-EQ
    fut: str | None         # NSE:BAJAJ-AUTO26DECFUT (contract used for OI)
    fut_expiry: date | None
    name: str
    sector: str
    industry: str
    lot: int


def benchmark_stock() -> Stock:
    """NIFTY 50 as a pseudo-stock, so the daily-bar sync also keeps the benchmark's history."""
    return Stock("NIFTY 50", BENCHMARK, None, None, "NIFTY 50", "Index", "Index", 0)


def load_sector_map() -> dict[str, tuple[str, str]]:
    out: dict[str, tuple[str, str]] = {}
    path = DATA_DIR / "sectors.csv"
    lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip() and not ln.startswith("#")]
    for row in csv.DictReader(lines):
        sym = (row.get("symbol") or "").strip()
        if sym:
            sector = (row.get("sector") or "Others").strip()
            out[sym] = (sector, (row.get("industry") or sector).strip())
    return out


def _fetch_masters(today: date, names: tuple[str, ...] = ("NSE_FO", "NSE_CM")) -> dict[str, str]:
    texts: dict[str, str] = {}
    for name in names:
        url = MASTER_URLS[name]
        path = CACHE_DIR / f"{name}_{today.isoformat()}.csv"
        if path.exists():
            texts[name] = path.read_text(encoding="utf-8")
            continue
        try:
            r = httpx.get(url, timeout=60)
            r.raise_for_status()
            path.write_text(r.text, encoding="utf-8")
            texts[name] = r.text
            for old in CACHE_DIR.glob(f"{name}_*.csv"):
                if old != path:
                    old.unlink(missing_ok=True)
        except Exception as exc:  # network down: fall back to the newest cached copy
            olds = sorted(CACHE_DIR.glob(f"{name}_*.csv"))
            if not olds:
                raise RuntimeError(f"Cannot download {url}: {exc}") from exc
            log.warning("Using cached %s (%s)", olds[-1].name, exc)
            texts[name] = olds[-1].read_text(encoding="utf-8")
    return texts


def build_universe(today: date) -> list[Stock]:
    texts = _fetch_masters(today)
    names: dict[str, str] = {}
    for row in csv.reader(io.StringIO(texts["NSE_CM"])):
        if len(row) > 9:
            names[row[9]] = row[1]

    futures: dict[str, list[tuple[date, str, int]]] = {}
    for row in csv.reader(io.StringIO(texts["NSE_FO"])):
        if len(row) < 14 or row[2] != STOCK_FUTURE:
            continue
        try:
            expiry = epoch_date(int(row[8]))
            lot = int(float(row[3] or 0))
        except ValueError:
            continue
        if expiry < today:
            continue
        futures.setdefault(row[13], []).append((expiry, row[9], lot))

    sectors = load_sector_map()
    stocks: list[Stock] = []
    for underlying, contracts in sorted(futures.items()):
        contracts.sort()
        expiry, fut, lot = contracts[0]
        if (expiry - today).days < settings.rollover_days and len(contracts) > 1:
            expiry, fut, lot = contracts[1]          # roll to next month near expiry
        eq = f"NSE:{underlying}-EQ"
        if eq not in names:
            log.warning("No cash-market symbol for %s; skipped", underlying)
            continue
        sector, industry = sectors.get(underlying, ("Others", "Others"))
        stocks.append(Stock(underlying, eq, fut, expiry, names[eq], sector, industry, lot))

    missing = [s.symbol for s in stocks if s.symbol not in sectors]
    if missing:
        log.warning("No sector for %s; shown under Others. Add them to backend/data/sectors.csv", ", ".join(missing))
    log.info("Universe: %d F&O stocks", len(stocks))
    return stocks


def offline_universe() -> list[Stock]:
    """Used by demo mode when the symbol masters cannot be downloaded."""
    return [
        Stock(sym, f"NSE:{sym}-EQ", None, None, sym, sec, ind, 1)
        for sym, (sec, ind) in sorted(load_sector_map().items())
    ]

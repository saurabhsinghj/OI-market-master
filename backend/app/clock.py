"""NSE session clock (IST). Point index 0 = 09:15 open, point i = state at 09:15 + i minutes."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone

from .config import DATA_DIR

IST = timezone(timedelta(hours=5, minutes=30))
MARKET_OPEN = time(9, 15)
MARKET_CLOSE = time(15, 30)
SESSION_MINUTES = 375  # 09:15 -> 15:30


def now_ist() -> datetime:
    return datetime.now(IST)


def _load_holidays() -> dict[date, str]:
    out: dict[date, str] = {}
    path = DATA_DIR / "holidays.csv"
    if not path.exists():
        return out
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(",", 1)
        try:
            out[date.fromisoformat(parts[0].strip())] = parts[1].strip() if len(parts) > 1 else "Holiday"
        except ValueError:
            continue
    return out


HOLIDAYS = _load_holidays()


def is_trading_day(d: date) -> bool:
    return d.weekday() < 5 and d not in HOLIDAYS


def prev_trading_day(d: date) -> date:
    x = d - timedelta(days=1)
    while not is_trading_day(x):
        x -= timedelta(days=1)
    return x


def last_session_day(now: datetime) -> date:
    """Most recent day whose session has started (today once it is past 09:15)."""
    d = now.date()
    if is_trading_day(d) and now.time() >= MARKET_OPEN:
        return d
    return prev_trading_day(d)


def session_start(d: date) -> datetime:
    return datetime.combine(d, MARKET_OPEN, IST)


def minute_index(now: datetime) -> int:
    delta = now - session_start(now.date())
    return max(0, min(SESSION_MINUTES, int(delta.total_seconds() // 60)))


def label(i: int) -> str:
    t = datetime.combine(date(2000, 1, 1), MARKET_OPEN) + timedelta(minutes=i)
    return t.strftime("%H:%M")


def parse_label(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return max(0, min(SESSION_MINUTES, (int(h) * 60 + int(m)) - (9 * 60 + 15)))


def phase(now: datetime) -> str:
    """pre | open | post | weekend | holiday"""
    d = now.date()
    if d.weekday() >= 5:
        return "weekend"
    if d in HOLIDAYS:
        return "holiday"
    t = now.time()
    if t < MARKET_OPEN:
        return "pre"
    if t < time(15, 31):
        return "open"
    return "post"


def candle_index(epoch: int) -> tuple[date, int]:
    """Fyers 1-minute candle start time -> (date, minute offset from 09:15)."""
    dt = datetime.fromtimestamp(epoch, IST)
    return dt.date(), (dt.hour * 60 + dt.minute) - (9 * 60 + 15)


def epoch_date(epoch: int) -> date:
    return datetime.fromtimestamp(epoch, IST).date()

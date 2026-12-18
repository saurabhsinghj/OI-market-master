"""Settings, read from the project's .env file (never committed or shared)."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]          # orderblockrep/
BACKEND = ROOT / "backend"
DATA_DIR = BACKEND / "data"                          # sectors.csv, holidays.csv (edit these)
CACHE_DIR = DATA_DIR / "cache"                       # downloaded symbol masters
RUNTIME_DIR = BACKEND / "runtime"                    # token, database, logs (private)
FRONTEND_DIST = ROOT / "frontend" / "dist"


def _load_env(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_env(ROOT / ".env")


@dataclass(frozen=True)
class Settings:
    app_id: str
    secret: str
    redirect_url: str
    plan: str                 # "standard" (free) or "prime"
    host: str
    port: int
    start_mode: str           # auto | live | demo
    rate_per_sec: int         # our own ceiling, kept below Fyers' limit
    rate_per_min: int
    daily_budget: int
    atr_days: int
    board_size: int
    oi_every_min: int
    rollover_days: int
    owner_logins: tuple[str, ...]   # Tailscale logins with full control; every other visitor is view-only
    guest_password: str             # shared password for the public (Funnel) link; empty = link closed

    @property
    def has_credentials(self) -> bool:
        return bool(self.app_id and self.secret)


def load_settings() -> Settings:
    plan = os.getenv("FYERS_PLAN", "standard").strip().lower()
    prime = plan == "prime"
    return Settings(
        app_id=os.getenv("FYERS_APP_ID", "").strip(),
        secret=os.getenv("FYERS_SECRET", "").strip(),
        redirect_url=os.getenv("FYERS_REDIRECT_URL", "http://127.0.0.1:8000/callback").strip(),
        plan=plan,
        host=os.getenv("HOST", "127.0.0.1"),
        port=int(os.getenv("PORT", "8000")),
        start_mode=os.getenv("START_MODE", "auto").strip().lower(),
        # Fyers Standard: 5/sec, 50/min, 5,000/day. Prime: 10/sec, 500/min, 5,00,000/day.
        rate_per_sec=8 if prime else 3,       # Fyers: 10/s Prime, 5/s Standard
        rate_per_min=400 if prime else 40,
        daily_budget=450_000 if prime else 4_600,
        atr_days=int(os.getenv("ATR_DAYS", "14")),
        board_size=20,
        oi_every_min=int(os.getenv("OI_EVERY_MIN", "10")),
        rollover_days=int(os.getenv("ROLLOVER_DAYS", "2")),
        owner_logins=tuple(x.strip().lower() for x in os.getenv("TAILSCALE_OWNER", "").split(",") if x.strip()),
        guest_password=os.getenv("GUEST_PASSWORD", "").strip(),
    )


settings = load_settings()

for _d in (CACHE_DIR, RUNTIME_DIR):
    _d.mkdir(parents=True, exist_ok=True)

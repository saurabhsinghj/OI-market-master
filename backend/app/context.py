from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .config import Settings
from .fyers.auth import FyersAuth
from .fyers.client import FyersClient, RateLimiter
from .hub import Hub
from .store import Store


@dataclass
class Ctx:
    settings: Settings
    store: Store
    auth: FyersAuth
    limiter: RateLimiter
    client: FyersClient
    hub: Hub
    views: Any = None          # views.Views, set by main
    market: Any = None         # market.MarketService
    model: Any = None          # model.ModelService
    ai: Any = None             # ai.AIService
    insights: Any = None       # insights.InsightService

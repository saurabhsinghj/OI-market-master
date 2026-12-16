"""Broadcasts JSON messages to every open browser tab."""
from __future__ import annotations

import json
import logging

from fastapi import WebSocket

log = logging.getLogger("hub")


class Hub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()

    def add(self, ws: WebSocket) -> None:
        self.clients.add(ws)

    def remove(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(self, msg: dict) -> None:
        if not self.clients:
            return
        try:
            data = json.dumps(msg, separators=(",", ":"), allow_nan=False)
        except ValueError:
            log.exception("Message not JSON-safe: %s", msg.get("type"))
            return
        for ws in list(self.clients):
            try:
                await ws.send_text(data)
            except Exception:
                self.clients.discard(ws)

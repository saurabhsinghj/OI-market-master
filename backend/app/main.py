"""FastAPI app: REST + WebSocket for the X-Ray screen, the daily Fyers login, and the built frontend."""
from __future__ import annotations

import asyncio
import logging
import time
from contextlib import asynccontextmanager, suppress
from datetime import date
from html import escape
from urllib.parse import parse_qs

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel

from .clock import SESSION_MINUTES, now_ist, parse_label, phase
from .config import FRONTEND_DIST, RUNTIME_DIR, settings
from .context import Ctx
from .fyers.auth import FyersAuth
from .fyers.client import FyersClient, RateLimiter
from .hub import Hub
from .options import INDICES, OptionsService, journal_summary
from .views import Views
from .ai import AIService, AIUnavailable
from .charts import RES as CHART_RES, ChartService
from .alerts import AlertService
from .scanner import Scanner
from .market import MarketService
from .model import ModelService
from .rrg import compute as rrg_compute
from .runners import DemoRunner, LiveRunner, ReplayRunner, Runner
from .universe import build_universe
from .store import Store

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    handlers=[logging.StreamHandler(), logging.FileHandler(RUNTIME_DIR / "app.log", encoding="utf-8")],
)
log = logging.getLogger("app")


class _State:
    ctx: Ctx | None = None
    runner: Runner | None = None
    task: asyncio.Task | None = None
    options: OptionsService | None = None
    options_task: asyncio.Task | None = None
    views: Views | None = None
    market: MarketService | None = None
    model: ModelService | None = None
    ai: AIService | None = None
    charts: ChartService | None = None
    alerts: AlertService | None = None
    scanner: Scanner | None = None
    tasks: list = []


S = _State()


async def switch_runner(runner: Runner) -> None:
    if S.task:
        S.task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await S.task
    S.runner = runner
    S.task = asyncio.create_task(runner.run_safe())


def _quiet_resets(loop: asyncio.AbstractEventLoop, context: dict) -> None:
    """A browser tab closing mid-connection is normal on Windows; don't log it as an error."""
    if isinstance(context.get("exception"), (ConnectionResetError, ConnectionAbortedError)):
        return
    loop.default_exception_handler(context)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    asyncio.get_running_loop().set_exception_handler(_quiet_resets)
    store = Store()
    auth = FyersAuth(settings)
    limiter = RateLimiter(settings, store)
    S.ctx = Ctx(settings, store, auth, limiter, FyersClient(auth, limiter), Hub())
    use_demo = settings.start_mode == "demo" or (settings.start_mode == "auto" and not settings.has_credentials)
    await switch_runner(DemoRunner(S.ctx) if use_demo else LiveRunner(S.ctx))
    S.options = OptionsService(S.ctx, lambda: S.runner.engine if S.runner else None)
    S.views = Views(S.ctx, lambda: S.runner.engine if S.runner else None, lambda: S.options)
    S.ctx.views = S.views
    engine = lambda: S.runner.engine if S.runner else None          # noqa: E731
    S.market = MarketService(S.ctx, engine, lambda: S.options)
    S.charts = ChartService(S.ctx, engine, lambda: S.options)
    S.alerts = AlertService(S.ctx, S.charts)
    S.scanner = Scanner(S.ctx, engine)
    S.model = ModelService(S.ctx)
    S.ai = AIService(S.ctx, lambda: S.market, lambda: S.model, lambda: S.options, lambda: S.views, engine)
    S.ctx.market, S.ctx.model, S.ctx.ai = S.market, S.model, S.ai
    S.market.news_hooks.append(S.ai.wake_news)
    S.tasks = [asyncio.create_task(S.views.refresh_members()), asyncio.create_task(S.market.run()),
               asyncio.create_task(S.model.run()), asyncio.create_task(S.ai.run()),
               asyncio.create_task(S.alerts.run())]
    S.options_task = asyncio.create_task(S.options.run())
    log.info("Ready: http://%s:%d  (mode: %s)", settings.host, settings.port, S.runner.kind)
    yield
    for t in S.tasks:
        t.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await t
    await S.market.close()
    if S.options_task:
        S.options_task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await S.options_task
    if S.task:
        S.task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await S.task
    await S.ctx.client.http.aclose()


app = FastAPI(lifespan=lifespan, title="F&O X-Ray")


def status_payload() -> dict:
    eng = S.runner.engine if S.runner else None
    return {
        "type": "status",
        "mode": S.runner.kind if S.runner else None,
        "auth": S.ctx.auth.status(),
        "api": S.ctx.limiter.status(),
        "plan": settings.plan,
        "marketPhase": phase(now_ist()),
        "now": now_ist().isoformat(timespec="seconds"),
        "note": eng.note if eng else "",
    }


@app.get("/api/snapshot")
async def snapshot(view: str = "stocks"):
    eng = S.views.engine(view) if S.views else None
    if eng is None:
        return {"type": "snapshot", "empty": True, "view": view, "mode": S.runner.kind if S.runner else "",
                "note": "Starting…"}
    return JSONResponse(eng.snapshot())


@app.get("/api/status")
async def status():
    return status_payload()


@app.get("/api/options")
async def options(idx: str = "NIFTY"):
    idx = idx.upper()
    if idx not in INDICES:
        raise HTTPException(400, f"idx must be one of {', '.join(INDICES)}")
    return S.options.payload(idx)


@app.get("/api/chart")
async def chart(sym: str | None = None, view: str | None = None, s: str | None = None, res: str = "5",
                local: int = 0):
    """Candles of one stock / option contract / index. local=1 (hover) never calls Fyers."""
    if res.upper() != "D" and res not in CHART_RES:
        raise HTTPException(400, f"res must be one of {', '.join(CHART_RES)}")
    out = await S.charts.payload(sym, view, s, res, bool(local))
    if out is None:
        raise HTTPException(404, "Unknown symbol")
    return out


class AlertIn(BaseModel):
    sym: str | None = None
    view: str | None = None
    s: str | None = None
    label: str = ""
    price: float
    note: str = ""


@app.get("/api/alerts")
async def alerts_list():
    return {"alerts": await asyncio.to_thread(S.alerts.list)}


@app.post("/api/alerts")
async def alerts_add(body: AlertIn):
    sym = S.charts.resolve(body.sym, body.view, body.s)
    if sym is None or not body.price or body.price <= 0:
        raise HTTPException(400, "Need a known symbol and a price above zero")
    return S.alerts.add(sym, body.label or sym.split(":", 1)[-1], body.price, body.note)


@app.delete("/api/alerts/{aid}")
async def alerts_delete(aid: int):
    S.alerts.delete(aid)
    return {"ok": True}


@app.get("/api/scanner")
async def scanner():
    return await asyncio.to_thread(S.scanner.scan)


@app.get("/api/market")
async def market():
    return await asyncio.to_thread(S.market.payload)


@app.get("/api/news")
async def news(hours: float = 48, cat: str | None = None, sym: str | None = None, scope: str | None = None):
    return await asyncio.to_thread(S.market.news_payload, min(hours, 240), cat, sym, scope)


@app.get("/api/model")
async def model():
    return S.model.payload()


@app.post("/api/model/refresh")
async def model_refresh():
    if not S.model.busy:
        asyncio.create_task(S.model.refresh())
    return {"ok": True}


@app.get("/api/ai")
async def ai():
    return S.ai.payload()


_BRIEF_AT = [0.0]


@app.post("/api/ai/brief")
async def ai_brief():
    if time.monotonic() - _BRIEF_AT[0] < 120:
        raise HTTPException(429, "A brief was just written: wait two minutes")
    _BRIEF_AT[0] = time.monotonic()
    try:
        return await S.ai.write_brief("now")
    except AIUnavailable as exc:
        raise HTTPException(503, str(exc))


@app.get("/api/journal")
async def journal():
    return await asyncio.to_thread(journal_summary, S.ctx.store)


_RRG_CACHE: dict[str, tuple] = {}   # level -> (key, time, result); recomputed each minute when live


@app.get("/api/rrg")
async def rrg(level: str = "industry"):
    if level not in ("industry", "sector"):
        raise HTTPException(400, "level must be industry or sector")
    eng = S.runner.engine if S.runner else None
    today = now_ist().date()
    if eng is not None:
        stocks = [x.st for x in eng.items]
    else:
        stocks = await asyncio.to_thread(build_universe, today)
    live = bench = None
    if eng is not None and eng.live and eng.day == today:
        live = {x.st.eq: x.ltp for x in eng.items if x.ltp}
        bench = (eng.index or {}).get("ltp")
    key = (level, today, eng.minute if live else None, len(stocks))
    hit = _RRG_CACHE.get(level)
    if hit and hit[0] == key and time.monotonic() - hit[1] < 300:
        return hit[2]
    result = await asyncio.to_thread(rrg_compute, S.ctx.store, stocks, level, today, live, bench)
    _RRG_CACHE[level] = (key, time.monotonic(), result)
    return result


class ModeIn(BaseModel):
    mode: str
    date: str | None = None
    until: str | None = None
    speed: float = 0.0


@app.post("/api/mode")
async def set_mode(body: ModeIn):
    ctx = S.ctx
    if body.mode == "live":
        if not settings.has_credentials:
            raise HTTPException(400, "Add FYERS_APP_ID and FYERS_SECRET to the .env file, then restart.")
        await switch_runner(LiveRunner(ctx))
    elif body.mode == "demo":
        await switch_runner(DemoRunner(ctx))
    elif body.mode == "replay":
        try:
            day = date.fromisoformat(body.date or "")
        except ValueError:
            raise HTTPException(400, "Pick a date to replay")
        if day > now_ist().date():
            raise HTTPException(400, "That date is in the future")
        until = parse_label(body.until) if body.until else SESSION_MINUTES
        await switch_runner(ReplayRunner(ctx, day, max(1, until), max(0.0, body.speed)))
    else:
        raise HTTPException(400, f"Unknown mode {body.mode!r}")
    await ctx.hub.broadcast({"type": "reload"})
    return status_payload()


SETUP_HTML = """<!doctype html><meta charset=utf-8><title>Setup</title>
<body style="background:#05080f;color:#e6edf3;font:15px system-ui;padding:40px;max-width:720px">
<h2>Fyers keys missing</h2>
<ol>
<li>Open the Fyers API dashboard and create a <b>Non-trading app</b>.</li>
<li>Set its redirect URL to <code>http://127.0.0.1:8000/callback</code>.</li>
<li>Copy <code>.env.example</code> to <code>.env</code> in the project folder and fill in
<code>FYERS_APP_ID</code> and <code>FYERS_SECRET</code>.</li>
<li>Restart the app (close the window and run <code>scripts\\start.ps1</code> again).</li>
</ol><a style="color:#19e6a0" href="/">Back to the board</a></body>"""


FAIL_HTML = ("<!doctype html><meta charset=utf-8><title>Login failed</title>"
             "<body style='background:#05080f;color:#e6edf3;font:15px system-ui;padding:40px'>"
             "<h3>Fyers login failed</h3><p>{}</p><a style='color:#19e6a0' href='/login'>Try again</a></body>")

PASTE_HTML = """<!doctype html><meta charset=utf-8><title>Login to Fyers</title>
<body style="background:#05080f;color:#e6edf3;font:15px system-ui;padding:40px;max-width:760px;line-height:1.5">
<h2 style="margin-top:0">Daily Fyers login</h2>
<p><b>1.</b> <a href="/login/start" target="_blank" rel="noopener"
 style="display:inline-block;background:#2f7bff;color:#fff;padding:8px 16px;border-radius:6px;text-decoration:none">
 Open Fyers login</a> &nbsp;(opens a new tab)</p>
<p><b>2.</b> Log in there. Fyers then shows a page saying the login worked. Copy the <b>whole address</b>
from that tab's address bar (it contains <code>auth_code=</code>).</p>
<form method="post" action="/login/paste">
<p><b>3.</b> Paste it here and click Connect:</p>
<textarea name="url" rows="4" required autofocus
 style="width:100%;background:#0b1220;color:#e6edf3;border:1px solid #2a3550;border-radius:6px;padding:8px;font:13px monospace"></textarea>
<p><button style="background:#19e6a0;color:#04120c;border:0;padding:8px 18px;border-radius:6px;font-weight:600;cursor:pointer">
Connect</button> &nbsp;<a style="color:#8b97ad" href="/">Back to the board</a></p></form>
<p style="color:#8b97ad;font-size:13px">Tip: set the app's Redirect URL in the Fyers dashboard to
<code>http://127.0.0.1:8000/callback</code> (and the same in <code>.env</code>) to skip the copy-paste.</p></body>"""


async def _logged_in() -> None:
    if not isinstance(S.runner, LiveRunner):
        await switch_runner(LiveRunner(S.ctx))      # a running LiveRunner picks up the new token by itself
    await S.ctx.hub.broadcast({"type": "reload"})


def parse_pasted(text: str) -> tuple[str | None, str | None, str | None]:
    """Fyers redirect address (or a bare auth code) -> (auth_code, state, error message)."""
    text = text.strip()
    query = text.split("?", 1)[1] if "?" in text else text
    q = {k: v[0] for k, v in parse_qs(query).items()}
    if "auth_code" in q:
        return q["auth_code"], q.get("state"), None
    if q.get("s") == "error" or "message" in q:
        return None, None, q.get("message") or "Fyers reported an error"
    if text and "=" not in text and " " not in text and "/" not in text:
        return text, None, None                 # just the code itself
    return None, None, "That address has no auth_code in it. Copy the whole address after logging in."


@app.get("/login")
async def login():
    if not settings.has_credentials:
        return HTMLResponse(SETUP_HTML, status_code=400)
    if S.ctx.auth.local_redirect:
        return RedirectResponse(S.ctx.auth.login_url())
    return HTMLResponse(PASTE_HTML)


@app.get("/login/start")
async def login_start():
    if not settings.has_credentials:
        return HTMLResponse(SETUP_HTML, status_code=400)
    return RedirectResponse(S.ctx.auth.login_url())


@app.post("/login/paste")
async def login_paste(request: Request):
    form = parse_qs((await request.body()).decode("utf-8", "replace"))
    code, state, err = parse_pasted((form.get("url") or [""])[0])
    if err:
        return HTMLResponse(FAIL_HTML.format(escape(err)), status_code=400)
    try:
        await S.ctx.auth.exchange(code, state, pasted=True)
    except Exception as exc:
        return HTMLResponse(FAIL_HTML.format(escape(str(exc))), status_code=400)
    await _logged_in()
    return RedirectResponse("/", status_code=303)


@app.get("/callback")
async def callback(request: Request):
    q = request.query_params
    code = q.get("auth_code")
    if not code:
        return HTMLResponse(FAIL_HTML.format(escape(q.get("message") or "No auth code returned")), status_code=400)
    try:
        await S.ctx.auth.exchange(code, q.get("state"))
    except Exception as exc:
        return HTMLResponse(FAIL_HTML.format(escape(str(exc))), status_code=400)
    await _logged_in()
    return RedirectResponse("/")


@app.websocket("/ws")
async def websocket(ws: WebSocket):
    await ws.accept()
    S.ctx.hub.add(ws)
    try:
        await ws.send_json(status_payload())
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        S.ctx.hub.remove(ws)


@app.get("/{path:path}")
async def frontend(path: str):
    index = FRONTEND_DIST / "index.html"
    if not index.exists():
        return HTMLResponse("<p>Frontend not built yet. Run <code>scripts\\start.ps1</code>.</p>")
    if path:
        f = (FRONTEND_DIST / path).resolve()
        if f.is_file() and FRONTEND_DIST.resolve() in f.parents:
            return FileResponse(f)
    return FileResponse(index, headers={"Cache-Control": "no-store"})

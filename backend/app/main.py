"""FastAPI app: REST + WebSocket for the X-Ray screen, the daily Fyers login, and the built frontend."""
from __future__ import annotations

import asyncio
import logging
import os
import signal
import threading
import time
from contextlib import asynccontextmanager, suppress
from datetime import date
from html import escape
from urllib.parse import parse_qs

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from pydantic import BaseModel

from .clock import SESSION_MINUTES, now_ist, parse_label, phase
from .config import FRONTEND_DIST, RUNTIME_DIR, settings
from .context import Ctx
from .fyers.auth import FyersAuth
from .fyers.client import FyersClient, RateLimiter
from .hub import Hub
from .options import INDICES, OptionsService, journal_summary
from .views import Views
from . import access
from .ai import AIService, AIUnavailable
from .charts import RES as CHART_RES, ChartService
from .alerts import AlertService
from .scanner import Scanner
from .market import MarketService
from .model import ModelService
from .insights import InsightService
from .moved import what_moved
from . import studies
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
    insights: InsightService | None = None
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


RESTART_FLAG = RUNTIME_DIR / "restart.request"
SERVER = None      # the uvicorn.Server, set by run.py


async def _restart_watch() -> None:
    """scripts\\restart-server.ps1 drops RESTART_FLAG: shut down cleanly so the keeper
    (scripts\\serve-forever.ps1) starts the new code. Needs no admin rights."""
    RESTART_FLAG.unlink(missing_ok=True)
    while True:
        await asyncio.sleep(3)
        if RESTART_FLAG.exists():
            RESTART_FLAG.unlink(missing_ok=True)
            log.warning("Restart requested: shutting down so the keeper starts the new code")
            threading.Timer(25, lambda: os._exit(0)).start()    # in case the clean shutdown hangs
            if SERVER is not None:
                SERVER.should_exit = True
            else:
                signal.raise_signal(signal.SIGINT)
            return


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
    S.insights = InsightService(S.ctx, lambda: S.options)
    S.ctx.insights = S.insights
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
               asyncio.create_task(S.alerts.run()), asyncio.create_task(_restart_watch()),
               asyncio.create_task(S.insights.run())]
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
# Compress replies: the X-Ray snapshot is ~1.1 MB of JSON (~0.3 MB gzipped), which matters on a phone
# over the public link. Added before the access gate, so it runs inside it: whatever the gate lets through
# is compressed.
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)


def who(request: Request) -> access.Who:
    w = getattr(request.state, "who", None)
    if w is None:
        w = access.identify(request.headers, request.client.host if request.client else "", request.cookies)
    return w


def viewer(request: Request) -> tuple[bool, str]:
    """(guest, name): see access.py for how visitors are told apart."""
    w = who(request)
    return w.guest, w.name


@app.middleware("http")
async def gate(request: Request, call_next):
    w = request.state.who = who(request)
    path = request.url.path
    if w.kind == "public":
        if path == "/robots.txt":
            return PlainTextResponse("User-agent: *\nDisallow: /\n")
        if path != "/access":
            if not w.ok:
                if path.startswith("/api/"):
                    return JSONResponse({"detail": "Password needed"}, status_code=401)
                return RedirectResponse("/access", status_code=303)
            if access.too_busy(w.ip):
                return JSONResponse({"detail": "Too many requests: slow down"}, status_code=429)
    if request.method not in ("GET", "HEAD") and not access.same_origin(request.headers):
        return JSONResponse({"detail": "Request from another site refused"}, status_code=403)
    if w.guest and path != "/access":
        if request.method not in ("GET", "HEAD") or path.startswith(("/login", "/callback")):
            return JSONResponse({"detail": "View only: only the owner can change this."}, status_code=403)
    resp = await call_next(request)
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    if w.kind == "public":
        resp.headers["X-Robots-Tag"] = "noindex, nofollow"
        resp.headers["Referrer-Policy"] = "same-origin"   # no-referrer would make form posts send Origin: null
    return resp


@app.get("/access")
async def access_page(request: Request):
    if who(request).kind != "public":
        return RedirectResponse("/", status_code=303)
    if who(request).ok:
        return RedirectResponse("/", status_code=303)
    if not access.password():
        return HTMLResponse(access.page("This link is turned off.", closed=True), status_code=403)
    return HTMLResponse(access.page(), headers={"Cache-Control": "no-store"})


@app.post("/access")
async def access_login(request: Request):
    w = who(request)
    if w.kind != "public":
        return RedirectResponse("/", status_code=303)
    if not access.password():
        return HTMLResponse(access.page("This link is turned off.", closed=True), status_code=403)
    wait = access.locked(w.ip)
    if wait:
        return HTMLResponse(access.page(f"Too many wrong tries. Try again in {wait // 60 + 1} min."), status_code=429)
    body = await request.body()
    given = (parse_qs(body[:4096].decode("utf-8", "replace")).get("password") or [""])[0]
    if not access.check_password(given):
        access.failed(w.ip)
        log.warning("Public link: wrong password from %s", w.ip)
        await asyncio.sleep(1)
        return HTMLResponse(access.page("Wrong password."), status_code=401)
    log.info("Public link: %s signed in", w.ip)
    resp = RedirectResponse("/", status_code=303)
    resp.set_cookie(access.COOKIE, access.make_cookie(), max_age=access.COOKIE_DAYS * 86400,
                    httponly=True, secure=True, samesite="lax", path="/")
    return resp


@app.get("/api/whoami")
async def whoami(request: Request):
    guest, name = viewer(request)
    return {"guest": guest, "name": name}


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


INSIGHT_PARTS = ("expiry", "activity", "parity", "surface", "walls", "story", "ev")


@app.get("/api/insights")
async def insights(idx: str = "NIFTY", part: str = "expiry", d: str | None = None):
    """Deep option analytics: expiry, activity (unusual options), parity, surface, walls, story, ev."""
    idx, part = idx.upper(), part.lower()
    if idx not in INDICES or part not in INSIGHT_PARTS:
        raise HTTPException(400, f"idx one of {', '.join(INDICES)}; part one of {', '.join(INSIGHT_PARTS)}")
    try:
        day = date.fromisoformat(d) if d else None
    except ValueError:
        raise HTTPException(400, "d must be YYYY-MM-DD")
    return await asyncio.to_thread(S.insights.payload, idx, part, day)


@app.get("/api/moved")
async def moved(idx: str = "NIFTY"):
    idx = idx.upper()
    if idx not in INDICES:
        raise HTTPException(400, f"idx must be one of {', '.join(INDICES)}")
    return await asyncio.to_thread(what_moved, S.views, S.market, S.model, idx)


@app.get("/api/studies/events")
async def studies_events(idx: str = "NIFTY"):
    idx = idx.upper()
    if idx not in INDICES:
        raise HTTPException(400, f"idx must be one of {', '.join(INDICES)}")
    return await asyncio.to_thread(studies.event_studies, S.ctx.store, S.model, S.market, idx)


@app.get("/api/studies/news")
async def studies_news(days: int = 10):
    return await asyncio.to_thread(studies.news_impact, S.ctx.store, max(1, min(days, 10)))


@app.get("/api/chart")
async def chart(request: Request, sym: str | None = None, view: str | None = None, s: str | None = None,
                res: str = "5", local: int = 0):
    """Candles of one stock / option contract / index. local=1 (hover) never calls Fyers."""
    guest = viewer(request)[0]
    if guest:
        local = 1          # guests see stored candles only: their clicks never spend the owner's Fyers calls
    if res.upper() != "D" and res not in CHART_RES:
        raise HTTPException(400, f"res must be one of {', '.join(CHART_RES)}")
    out = await S.charts.payload(sym, view, s, res, bool(local))
    if out is None:
        raise HTTPException(404, "Unknown symbol")
    if guest and not out.get("candles"):
        out["note"] = "View only: this chart hasn't been loaded on the owner's screen yet. Try another timeframe."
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
    w = access.identify(ws.headers, ws.client.host if ws.client else "", ws.cookies)
    if not w.ok or (w.kind == "public" and not access.same_origin(ws.headers)):
        await ws.close(code=1008)          # refused before the handshake completes: the browser sees 403
        return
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
            if path.startswith("assets/"):     # file names carry a content hash: safe to keep for a year
                return FileResponse(f, headers={"Cache-Control": "public, max-age=31536000, immutable"})
            return FileResponse(f)
    return FileResponse(index, headers={"Cache-Control": "no-store"})

"""Who is asking, and may they come in.

The app listens on 127.0.0.1 only, so every visitor from another device arrives through Tailscale:
  * Serve (your tailnet): Tailscale adds the visitor's identity (Tailscale-User-Login) and removes any
    identity header a client tries to send. TAILSCALE_OWNER logins get full control; others view only.
  * Funnel (the public link): no identity, but Tailscale marks it (Tailscale-Funnel-Request) and sets
    X-Forwarded-For to the visitor's real address. These visitors must type the shared GUEST_PASSWORD
    once; they then get a signed cookie for 30 days and can only view.
A request counts as the owner without a password only when it comes straight from this PC: loopback
address, no proxy headers, and a local Host name (that last check also stops DNS-rebinding tricks).
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from collections import deque
from dataclasses import dataclass
from urllib.parse import urlsplit

from .config import RUNTIME_DIR, settings

COOKIE = "xray_pass"
COOKIE_DAYS = 30
LOCAL_NAMES = {"127.0.0.1", "localhost", "::1"}
PROXY_HEADERS = ("tailscale-funnel-request", "x-forwarded-for", "x-forwarded-host", "forwarded", "x-real-ip")

# Wrong passwords: 5 per address and 30 in all per 15 minutes, then that address (or every new
# login) waits. Visitors who already have the cookie are not affected by the lock.
FAIL_WINDOW = 15 * 60
FAIL_PER_IP = 5
FAIL_TOTAL = 30
# Public visitors who are in: at most this many requests a minute each (the page makes far fewer).
REQ_PER_MIN = 600


@dataclass(frozen=True)
class Who:
    kind: str        # owner | tailnet | public
    guest: bool      # view only
    name: str
    ok: bool         # may use the app (public visitors need the password cookie)
    ip: str


def _hostname(value: str) -> str:
    try:
        return (urlsplit("//" + value).hostname or "").lower()
    except ValueError:
        return ""


def identify(headers, client_host: str, cookies) -> Who:
    login = headers.get("tailscale-user-login", "").strip().lower()
    if login:
        name = headers.get("tailscale-user-name", "") or login
        return Who("tailnet", login not in settings.owner_logins, name, True, login)
    proxied = any(h in headers for h in PROXY_HEADERS)
    if not proxied and client_host in ("127.0.0.1", "::1") and _hostname(headers.get("host", "")) in LOCAL_NAMES:
        return Who("owner", False, "", True, client_host)
    ip = (headers.get("x-forwarded-for", "").split(",")[0].strip() or client_host or "?")
    return Who("public", True, "Guest", cookie_valid(cookies.get(COOKIE, "")), ip)


def same_origin(headers) -> bool:
    """True when the page that sent this request is this app's own page (or no Origin was sent)."""
    origin = headers.get("origin")
    if not origin:
        return True
    a = _hostname(urlsplit(origin).netloc)
    b = _hostname(headers.get("host", ""))
    return a == b or (a in LOCAL_NAMES and b in LOCAL_NAMES)


# ---- the shared password and the cookie -------------------------------------------------------

def password() -> str:
    return settings.guest_password


def _key() -> bytes:
    """Signing key: a random secret kept in runtime/, mixed with the password, so changing the
    password in .env signs everyone out."""
    path = RUNTIME_DIR / "access.key"
    if not path.exists():
        path.write_text(secrets.token_hex(32), encoding="ascii")
    return hmac.new(bytes.fromhex(path.read_text(encoding="ascii").strip()),
                    password().encode(), hashlib.sha256).digest()


def make_cookie() -> str:
    exp = int(time.time()) + COOKIE_DAYS * 86400
    sig = hmac.new(_key(), f"v1.{exp}".encode(), hashlib.sha256).hexdigest()
    return f"v1.{exp}.{sig}"


def cookie_valid(value: str) -> bool:
    if not value or not password():
        return False
    try:
        ver, exp, sig = value.split(".")
        if ver != "v1" or int(exp) < time.time():
            return False
    except ValueError:
        return False
    good = hmac.new(_key(), f"v1.{exp}".encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(good, sig)


def check_password(given: str) -> bool:
    pw = password()
    return bool(pw) and hmac.compare_digest(given.strip().encode(), pw.encode())


# ---- limits -------------------------------------------------------------------------------------

_fails: dict[str, deque] = {}
_fails_all: deque = deque()
_reqs: dict[str, deque] = {}


def _trim(q: deque, window: float, now: float) -> None:
    while q and now - q[0] > window:
        q.popleft()


def locked(ip: str) -> int:
    """Seconds this address must wait before trying the password again (0 = may try)."""
    now = time.monotonic()
    _trim(_fails_all, FAIL_WINDOW, now)
    q = _fails.get(ip, deque())
    _trim(q, FAIL_WINDOW, now)
    waits = []
    if len(q) >= FAIL_PER_IP:
        waits.append(FAIL_WINDOW - (now - q[0]))
    if len(_fails_all) >= FAIL_TOTAL:
        waits.append(FAIL_WINDOW - (now - _fails_all[0]))
    return int(max(waits)) + 1 if waits else 0


def failed(ip: str) -> None:
    now = time.monotonic()
    _fails.setdefault(ip, deque()).append(now)
    _fails_all.append(now)
    if len(_fails) > 5000:                       # forget idle addresses
        for k in [k for k, q in _fails.items() if not q or now - q[-1] > FAIL_WINDOW]:
            del _fails[k]


def too_busy(ip: str) -> bool:
    now = time.monotonic()
    q = _reqs.setdefault(ip, deque())
    _trim(q, 60, now)
    q.append(now)
    if len(_reqs) > 5000:
        for k in [k for k, v in _reqs.items() if not v or now - v[-1] > 60]:
            del _reqs[k]
    return len(q) > REQ_PER_MIN


# ---- the password page ------------------------------------------------------------------------

PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>F&amp;O X-Ray</title><style>
*{{box-sizing:border-box}}html,body{{height:100%;margin:0}}
body{{display:grid;place-items:center;padding:20px;color:#e6edf3;font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;
background:radial-gradient(1200px 700px at 30% 40%,#0a1424 0%,#05080f 62%)}}
.card{{width:100%;max-width:360px;background:#0a1018;border:1px solid #1b2533;border-radius:12px;padding:26px 24px}}
h1{{margin:0 0 4px;font-size:17px;letter-spacing:.06em}}p{{margin:0 0 16px;color:#7d8590;font-size:13px}}
input{{width:100%;padding:11px 12px;border-radius:8px;border:1px solid #263244;background:#05080f;color:#e6edf3;font-size:15px}}
input:focus{{outline:2px solid #2f7bff;border-color:transparent}}
button{{margin-top:12px;width:100%;padding:11px;border:0;border-radius:8px;background:#2f7bff;color:#fff;font-weight:600;font-size:14px;cursor:pointer}}
button:disabled{{background:#263244;color:#7d8590;cursor:default}}
.err{{margin:0 0 12px;padding:8px 10px;border-radius:6px;background:#3a1418;color:#ff8f98;font-size:13px}}
small{{display:block;margin-top:16px;color:#5b6472;font-size:11.5px;line-height:1.45}}
</style></head><body><form class="card" method="post" action="/access">
<h1>F&amp;O X-RAY</h1><p>Private dashboard. Enter the password you were given.</p>{msg}
<input name="password" type="password" autocomplete="current-password" placeholder="Password" required autofocus{off}>
<button{off}>Open</button>
<small>View only. For personal viewing; not investment advice. Most F&amp;O traders lose money (SEBI study: about 9 in 10).</small>
</form></body></html>"""


def page(error: str = "", closed: bool = False) -> str:
    from html import escape
    msg = f'<div class="err">{escape(error)}</div>' if error else ""
    return PAGE.format(msg=msg, off=" disabled" if closed else "")

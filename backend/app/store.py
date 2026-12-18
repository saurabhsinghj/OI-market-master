"""SQLite storage: daily bars, 1-minute candles, live minute points, small key/values."""
from __future__ import annotations

import json
import sqlite3
import threading
from datetime import date
from typing import Iterable

from .config import RUNTIME_DIR


class Store:
    def __init__(self, path=RUNTIME_DIR / "market.db"):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        with self.lock:
            self.db.executescript(
                """
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS daily(sym TEXT, d TEXT, o REAL, h REAL, l REAL, c REAL, v REAL,
                    PRIMARY KEY(sym, d));
                CREATE TABLE IF NOT EXISTS candles(sym TEXT, d TEXT, i INTEGER, o REAL, h REAL, l REAL, c REAL, v REAL,
                    PRIMARY KEY(sym, d, i));
                CREATE TABLE IF NOT EXISTS points(d TEXT, i INTEGER, sym TEXT, ltp REAL, o REAL, h REAL, l REAL,
                    pc REAL, vol REAL, PRIMARY KEY(d, i, sym));
                CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT);
                CREATE TABLE IF NOT EXISTS opt_series(d TEXT, idx TEXT, i INTEGER, v TEXT, PRIMARY KEY(d, idx, i));
                CREATE TABLE IF NOT EXISTS journal(id INTEGER PRIMARY KEY AUTOINCREMENT, d TEXT, t TEXT, idx TEXT,
                    horizon TEXT, side TEXT, bias TEXT, score INTEGER, expiry TEXT, legs TEXT, spot REAL,
                    entry REAL, sl REAL, target REAL, sl_idx REAL, tgt_idx REAL, lot INTEGER, status TEXT,
                    exit REAL, exit_t TEXT, pnl REAL, why TEXT);
                CREATE TABLE IF NOT EXISTS news(id TEXT PRIMARY KEY, ts INTEGER, src TEXT, title TEXT, link TEXT,
                    cat TEXT, syms TEXT, sector TEXT, scope TEXT, sent INTEGER, ai TEXT);
                CREATE INDEX IF NOT EXISTS news_ts ON news(ts);
                CREATE TABLE IF NOT EXISTS opt_oi(d TEXT, idx TEXT, i INTEGER, v TEXT, PRIMARY KEY(d, idx, i));
                CREATE TABLE IF NOT EXISTS uoa(id INTEGER PRIMARY KEY AUTOINCREMENT, d TEXT, idx TEXT, i INTEGER, v TEXT);
                CREATE INDEX IF NOT EXISTS uoa_d ON uoa(d, idx);
                CREATE TABLE IF NOT EXISTS events_log(d TEXT, t TEXT, title TEXT, country TEXT, impact TEXT,
                    PRIMARY KEY(d, title, country));
                CREATE TABLE IF NOT EXISTS alerts(id INTEGER PRIMARY KEY AUTOINCREMENT, sym TEXT, label TEXT, cond TEXT,
                    price REAL, note TEXT, created TEXT, active INTEGER, fired TEXT, fired_px REAL, last REAL);
                """
            )
            cols = {r[1] for r in self.db.execute("PRAGMA table_info(journal)")}
            for col in ("src", "note"):              # added later: who opened the trade, and the AI's explanation
                if col not in cols:
                    self.db.execute(f"ALTER TABLE journal ADD COLUMN {col} TEXT")
            self.db.commit()

    # ---- key/value -------------------------------------------------------
    def kv_get(self, key: str) -> str | None:
        with self.lock:
            row = self.db.execute("SELECT v FROM kv WHERE k=?", (key,)).fetchone()
        return row[0] if row else None

    def kv_set(self, key: str, value: str) -> None:
        with self.lock, self.db:
            self.db.execute("INSERT OR REPLACE INTO kv(k, v) VALUES(?, ?)", (key, value))

    # ---- daily bars --------------------------------------------------------
    def put_daily(self, sym: str, rows: Iterable[tuple]) -> None:
        with self.lock, self.db:
            self.db.executemany(
                "INSERT OR REPLACE INTO daily(sym, d, o, h, l, c, v) VALUES(?, ?, ?, ?, ?, ?, ?)",
                [(sym, d.isoformat() if isinstance(d, date) else d, o, h, l, c, v) for d, o, h, l, c, v in rows],
            )

    def daily_before(self, sym: str, before: date, limit: int) -> list[tuple]:
        with self.lock:
            rows = self.db.execute(
                "SELECT d, o, h, l, c, v FROM daily WHERE sym=? AND d<? ORDER BY d DESC LIMIT ?",
                (sym, before.isoformat(), limit),
            ).fetchall()
        return rows[::-1]

    def closes_since(self, since: date) -> dict[str, dict[str, float]]:
        """Daily closes of every symbol from `since`: {sym: {iso date: close}}."""
        out: dict[str, dict[str, float]] = {}
        with self.lock:
            for sym, d, c in self.db.execute("SELECT sym, d, c FROM daily WHERE d>=? ORDER BY d", (since.isoformat(),)):
                out.setdefault(sym, {})[d] = c
        return out

    # ---- 1-minute candles (history API) -----------------------------------
    def put_candles(self, sym: str, d: date, rows: Iterable[tuple]) -> None:
        with self.lock, self.db:
            self.db.executemany(
                "INSERT OR REPLACE INTO candles(sym, d, i, o, h, l, c, v) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
                [(sym, d.isoformat(), i, o, h, l, c, v) for i, o, h, l, c, v in rows],
            )

    def candles(self, d: date) -> dict[str, list[tuple]]:
        out: dict[str, list[tuple]] = {}
        with self.lock:
            for sym, i, o, h, l, c, v in self.db.execute(
                "SELECT sym, i, o, h, l, c, v FROM candles WHERE d=? ORDER BY sym, i", (d.isoformat(),)
            ):
                out.setdefault(sym, []).append((i, o, h, l, c, v))
        return out

    def candles_of(self, sym: str, d: date) -> list[tuple]:
        """1-minute candles of one symbol on day d: [(i, o, h, l, c, v)]."""
        with self.lock:
            return self.db.execute(
                "SELECT i, o, h, l, c, v FROM candles WHERE sym=? AND d=? ORDER BY i", (sym, d.isoformat())
            ).fetchall()

    # ---- live points (our own minute polls) -------------------------------
    def put_points(self, d: date, i: int, rows: Iterable[tuple]) -> None:
        with self.lock, self.db:
            self.db.executemany(
                "INSERT OR REPLACE INTO points(d, i, sym, ltp, o, h, l, pc, vol) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [(d.isoformat(), i, *r) for r in rows],
            )

    def points(self, d: date) -> list[tuple]:
        with self.lock:
            return self.db.execute(
                "SELECT i, sym, ltp, o, h, l, pc, vol FROM points WHERE d=? ORDER BY i", (d.isoformat(),)
            ).fetchall()

    def last_points_date(self) -> date | None:
        with self.lock:
            row = self.db.execute("SELECT MAX(d) FROM points").fetchone()
        return date.fromisoformat(row[0]) if row and row[0] else None

    # ---- options: per-minute series and the paper-trade journal ------------
    def series_put(self, d: date, idx: str, i: int, v: dict) -> None:
        with self.lock, self.db:
            self.db.execute("INSERT OR REPLACE INTO opt_series(d, idx, i, v) VALUES(?, ?, ?, ?)",
                            (d.isoformat(), idx, i, json.dumps(v)))

    def series_get(self, d: date, idx: str) -> dict[int, dict]:
        with self.lock:
            rows = self.db.execute("SELECT i, v FROM opt_series WHERE d=? AND idx=? ORDER BY i",
                                   (d.isoformat(), idx)).fetchall()
        return {i: json.loads(v) for i, v in rows}

    def series_days(self, idx: str, before: date | None = None, limit: int = 30) -> list[date]:
        """Days with a stored options series, newest first."""
        with self.lock:
            rows = self.db.execute("SELECT DISTINCT d FROM opt_series WHERE idx=? AND d<? ORDER BY d DESC LIMIT ?",
                                   (idx, (before or date(9999, 1, 1)).isoformat(), limit)).fetchall()
        return [date.fromisoformat(r[0]) for r in rows]

    # ---- deep analytics: OI ladder snapshots, unusual activity, logged calendar events ----
    def oi_put(self, d: date, idx: str, i: int, v: dict) -> None:
        with self.lock, self.db:
            self.db.execute("INSERT OR REPLACE INTO opt_oi(d, idx, i, v) VALUES(?, ?, ?, ?)",
                            (d.isoformat(), idx, i, json.dumps(v, separators=(",", ":"))))

    def oi_get(self, d: date, idx: str) -> dict[int, dict]:
        with self.lock:
            rows = self.db.execute("SELECT i, v FROM opt_oi WHERE d=? AND idx=? ORDER BY i", (d.isoformat(), idx)).fetchall()
        return {i: json.loads(v) for i, v in rows}

    def uoa_add(self, d: date, idx: str, i: int, v: dict) -> None:
        with self.lock, self.db:
            self.db.execute("INSERT INTO uoa(d, idx, i, v) VALUES(?, ?, ?, ?)", (d.isoformat(), idx, i, json.dumps(v)))

    def uoa_get(self, d: date, idx: str) -> list[dict]:
        with self.lock:
            rows = self.db.execute("SELECT i, v FROM uoa WHERE d=? AND idx=? ORDER BY id", (d.isoformat(), idx)).fetchall()
        return [{"i": i, **json.loads(v)} for i, v in rows]

    def event_log(self, rows: list[tuple]) -> None:
        """rows: (date, time, title, country, impact); the same event is kept once."""
        with self.lock, self.db:
            self.db.executemany("INSERT OR IGNORE INTO events_log(d, t, title, country, impact) VALUES(?, ?, ?, ?, ?)", rows)

    def events_logged(self) -> list[dict]:
        with self.lock:
            rows = self.db.execute("SELECT d, t, title, country, impact FROM events_log ORDER BY d").fetchall()
        return [{"date": d, "time": t, "title": ti, "country": c, "impact": im} for d, t, ti, c, im in rows]

    JOURNAL_COLS = ("id", "d", "t", "idx", "horizon", "side", "bias", "score", "expiry", "legs", "spot", "entry",
                    "sl", "target", "sl_idx", "tgt_idx", "lot", "status", "exit", "exit_t", "pnl", "why", "src", "note")

    def journal_add(self, tr: dict) -> int:
        cols = [c for c in self.JOURNAL_COLS if c != "id" and c in tr]
        vals = [json.dumps(tr[c]) if c == "legs" else tr[c] for c in cols]
        with self.lock, self.db:
            cur = self.db.execute(f"INSERT INTO journal({', '.join(cols)}) VALUES({', '.join('?' * len(cols))})", vals)
        return int(cur.lastrowid)

    def journal_update(self, tid: int, **fields) -> None:
        with self.lock, self.db:
            self.db.execute(f"UPDATE journal SET {', '.join(f'{k}=?' for k in fields)} WHERE id=?",
                            [*fields.values(), tid])

    def journal(self, where: str = "", args: tuple = (), limit: int = 500) -> list[dict]:
        with self.lock:
            rows = self.db.execute(f"SELECT {', '.join(self.JOURNAL_COLS)} FROM journal {where} "
                                   f"ORDER BY id DESC LIMIT ?", (*args, limit)).fetchall()
        out = []
        for r in rows:
            tr = dict(zip(self.JOURNAL_COLS, r))
            tr["legs"] = json.loads(tr["legs"] or "[]")
            out.append(tr)
        return out

    # ---- news headlines --------------------------------------------------
    NEWS_COLS = ("id", "ts", "src", "title", "link", "cat", "syms", "sector", "scope", "sent", "ai")

    def news_add(self, rows: list[dict]) -> int:
        """Inserts headlines not seen before (the first source to carry a story keeps it). Returns how many."""
        vals = [(r["id"], r["ts"], r["src"], r["title"], r["link"], r.get("cat"), json.dumps(r.get("syms") or []),
                 r.get("sector"), r.get("scope"), r.get("sent")) for r in rows]
        with self.lock, self.db:
            before = self.db.total_changes
            self.db.executemany("INSERT OR IGNORE INTO news(id, ts, src, title, link, cat, syms, sector, scope, sent) "
                                "VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", vals)
            return self.db.total_changes - before

    def news(self, since: int = 0, limit: int = 300, where: str = "", args: tuple = ()) -> list[dict]:
        with self.lock:
            rows = self.db.execute(f"SELECT {', '.join(self.NEWS_COLS)} FROM news WHERE ts >= ? {where} "
                                   f"ORDER BY ts DESC LIMIT ?", (since, *args, limit)).fetchall()
        out = []
        for r in rows:
            n = dict(zip(self.NEWS_COLS, r))
            n["syms"] = json.loads(n["syms"] or "[]")
            n["ai"] = json.loads(n["ai"]) if n["ai"] else None
            out.append(n)
        return out

    def news_set_ai(self, items: dict[str, dict]) -> None:
        with self.lock, self.db:
            self.db.executemany("UPDATE news SET ai=? WHERE id=?", [(json.dumps(v), k) for k, v in items.items()])

    # ---- price alerts ----------------------------------------------------------
    ALERT_COLS = ("id", "sym", "label", "cond", "price", "note", "created", "active", "fired", "fired_px", "last")

    def alert_add(self, a: dict) -> int:
        cols = [k for k in self.ALERT_COLS if k != "id" and k in a]
        with self.lock, self.db:
            cur = self.db.execute(f"INSERT INTO alerts({', '.join(cols)}) VALUES({', '.join('?' * len(cols))})",
                                  [a[k] for k in cols])
            return int(cur.lastrowid)

    def alerts(self, where: str = "", args: tuple = (), limit: int = 200) -> list[dict]:
        with self.lock:
            rows = self.db.execute(f"SELECT {', '.join(self.ALERT_COLS)} FROM alerts {where} "
                                   f"ORDER BY active DESC, id DESC LIMIT ?", (*args, limit)).fetchall()
        return [dict(zip(self.ALERT_COLS, r)) for r in rows]

    def alert_update(self, aid: int, **fields) -> None:
        cols = [k for k in fields if k in self.ALERT_COLS and k != "id"]
        if cols:
            with self.lock, self.db:
                self.db.execute(f"UPDATE alerts SET {', '.join(f'{k}=?' for k in cols)} WHERE id=?",
                                [fields[k] for k in cols] + [aid])

    def alert_delete(self, aid: int) -> None:
        with self.lock, self.db:
            self.db.execute("DELETE FROM alerts WHERE id=?", (aid,))

    def news_prune(self, before: int) -> None:
        with self.lock, self.db:
            self.db.execute("DELETE FROM news WHERE ts < ?", (before,))

# Plan: personal F&O "market X-ray" terminal (OrderBlock-style)

Goal: build our own copy of the screen in the reel. It runs on this PC, uses live data from your own **Fyers API v3** account, and is for personal use only.

Reference frames from the reel are in [reference/](reference/).

## Build status (16 Dec 2026)

| Phase | State |
|---|---|
| 0. Setup | Done, apart from your Fyers keys. `scripts/start.ps1`, `.env.example`, login page `/login`, callback `/callback`. |
| 1. Data base | Done. 218-stock universe from the Fyers masters, `sectors.csv`, daily bars and ATR cached in SQLite, replay engine. |
| 2. Live engine | Done (minute polling). Rate limiter, OI from depth every 10 min, restart restore, late-start backfill, end-of-day bars. The WebSocket stream (`fyers/stream.py`) is not built; the free plan doesn't need it. |
| 3. X-Ray screen | Live on real Fyers data since 15 Dec. Matched to the reel: log-style y-axis, ranked rack with brackets, evenly spaced sector ladder with up/down bars, NIFTY range bar, strength histogram strip, dense volume profiles. **Calibration replay of 29 Oct still to run** (after market hours). |
| 4. Sector rotation | Done: `/#/sectors`. Weekly RRG of 69 industries or 22 sectors vs NIFTY 50 (smoothed daily z-scores), trails 2–26W, date slider, quadrant chips, show/hide list. Live during market hours. |
| Options (added) | Done: `/#/options`. NIFTY and SENSEX option chains (`/options-chain-v3`, 25 strikes each side) polled once a minute; next-week chain every 5 min. OI map with call/put walls, max pain and expected move; chain with build-up tags; rule-based intraday (score of ±10) and positional (±8) views; buy and sell ideas with stop and target; every idea paper-traded in a journal (`/api/journal`). Code: `app/signals.py` (pure rules), `app/options.py` (service and journal). |
| X-Ray views (added) | Done: header switch F&O STOCKS · NIFTY 50 · SENSEX 30 · NIFTY OPTIONS · SENSEX OPTIONS, same chart and boards for each. Index views show each stock's weight and index points (weights fitted daily from minute prices within the official member lists in `data/index_members.json`; the NIFTY 50 list refreshes from niftyindices.com). Option views track ATM ±15 strikes, calls and puts, grouped by moneyness. After the close, official closing prices replace last trades (NSE for NIFTY, BSE for SENSEX). Code: `app/views.py`. |
| Market page (added) | Done: `/#/market`. Market bias from weighted drivers (GIFT Nifty, US futures and close, Asia, crude, USD/INR, US 10Y, dollar, India VIX, PCR, FII cash and futures positioning, news mood, breadth); global markets with sparklines (Yahoo, every 3 min); FII/DII flows and participant-wise OI (NSE); event calendar (`data/events.json` + expiries + holidays + FairEconomy); news from 10 RSS feeds tagged by keyword rules. Code: `app/market.py`, `app/news.py`. |
| ML model (added) | Done: logistic regression on 5 years of daily data (index trend, RSI, volatility, VIX, S&P 500, Brent, USD/INR, US 10Y, dollar), walk-forward tested month by month. First run: NIFTY next session 55.0% vs 51.5% baseline (AUC 0.56); 5-session horizon shows no edge. It counts as ±1 in the option views only when it has a tested edge. Code: `app/model.py`. |
| AI (added) | Built and tested against a mock (needs `ANTHROPIC_API_KEY` in `.env` to run for real). Claude tags headlines (impact −2..+2, scope, symbols, reason), writes pre-market / mid-day / post-market briefs from the whole data snapshot, and explains every paper trade. Daily spending cap. A combined score (rules 45%, model 20%, drivers 20%, news 15%) opens "AI" paper trades; real trading is off. Code: `app/ai.py`, combined score in `app/options.py`. |
| 5. Popup chart | Done (16 Dec). Hover a stock tile, chart line, option strike, index price, Market index chip or news symbol for a small candle chart; click for the full chart: 1m / 5m / 15m / 1h / 1D (keys 1–5), volume, crosshair readout, scroll-zoom, drag-pan. Hover makes no Fyers call; a click makes at most one, cached. **Smart-money layer** (`app/analysis.py`): swings with HH/HL/LH/LL, BOS and CHoCH, order blocks (fresh / tested / broken), fair-value gaps, buy/sell-side liquidity pools and sweeps, S/R zones, volume profile (POC, value area). **Levels:** previous day / week high-low-close, 52-week high/low, pivots and CPR, opening range, NR7 / inside day; for NIFTY/SENSEX the call wall, put wall, max pain and expected move. **Indicators** (`indicators.ts`): VWAP ±1/2σ, EMA 9/21/50/200, Bollinger, SuperTrend, RSI / MACD pane. Every layer is a toolbar chip, remembered between visits. **Side panel** (`ChartSide.tsx`): confluence read-out and rule checklist, nearest levels above/below with distances (click to set stop/target, bell to alert), position-size calculator (capital, risk %, lots, R:R), your own lines. Shift+drag measures; LINE / ALERT / POSITION tools place by click. Code: `app/charts.py`, `chartDraw.ts`, `StockChart.tsx`. |
| Alerts (added) | Done (16 Dec). Price alerts from the chart (ALERT tool or a level's bell) on any stock, index or strike. Checked every 10 s against the app's own prices, so no extra Fyers calls; a hit shows a toast, plays a beep and sends a browser notification when the tab is hidden. Bell in the left rail lists active and fired alerts. Code: `app/alerts.py`, `alertBus.ts`, `AlertsLayer.tsx`. |
| Scanner (added) | Done (16 Dec): `/#/scanner`. 218 F&O stocks flagged by rules: above PDH / below PDL, opening-range break, gap up/down, near 52-week high/low, at a bullish/bearish order block, volume surge, past R1/S1, NR7, inside day, inside CPR. ANY/ALL filter, search, sortable table, hover/click charts. Uses stored data only. Code: `app/scanner.py`, `Scanner.tsx`. |
| Options lab (added) | Done (16 Dec): tabs on `/#/options`. STRATEGY: presets (spreads, straddle, strangle, iron condor/fly) or load an idea, edit legs, payoff at expiry and at T+days with IV shift, breakevens, max profit/loss, probability of profit, net Greeks (Black-Scholes, `bs.ts`). IV SMILE by strike with skew. INTRADAY: spot vs call wall / put wall / max pain, PCR, ATM straddle and IV through the day. Journal STATS: equity curve, win rate, profit factor, expectancy, drawdown, splits by source / horizon / side / index. Code: `OptLab.tsx`. |
| 6. Polish | Partly done (16 Dec). **Explanations on hover:** every number, button, column, chip and chart object (OBs, gaps, levels, VWAP/EMA lines, OI walls, rotation quadrants, X-Ray canvas regions) shows what it is, why it is on this screen and what it means for a trade, plus a live line with the current value. Long-press on touch screens. `?` in the rail turns them off. Texts in `src/tips/*.ts` (452), shared tooltip `TipLayer.tsx`. **Adjustable layout:** drag handles between panels on every page (double-click resets), sizes saved per device and capped so no panel gets crushed on a smaller screen; ⤢ maximises a panel; board tiles as 20 (reel) / 10 big / grid / list; Settings → Screen → Reset layout. Code: `Layout.tsx`. **Any device:** layouts for laptop (≤1500 px), tablet (≤1200, pages scroll, two columns), phone (≤900 one column, ≤560 bottom nav bar); fullscreen chart on phones with one-finger pan and two-finger pinch; hover previews off on touch. Still open from the original list: start-on-login option and a whole unattended trading day. |

Change from the plan: the official `fyers-apiv3` SDK pins old packages that don't install on Python 3.14, so the backend calls the same Fyers REST endpoints directly with `httpx`.

Checks: `cd backend; .venv\Scripts\python.exe -m tests.offline_check` runs the replay, live, restart and end-of-day paths, the options rules and paper journal, the index/option views, news tagging, the market parsers, the no-key AI path, the chart analysis (structure, order blocks, gaps, liquidity, volume profile, pivots, opening range), alerts and the scanner, against a fake Fyers client (70 checks).

Browser check for the polish work (headless Edge, 16 Dec): every element on X-Ray, chart, options, lab, market, sectors and scanner resolves to an explanation (none missing), canvas regions report the right keys, drag handles save and survive a reload, and the laptop / tablet / phone layouts have no sideways overflow. No page errors.

---

## 1. What the reel actually shows

**Reel:** @algopriceactiontrader, posted 29 Oct 2026. The caption is only hashtags, so everything below comes from reading the video frames.

**Product on the screen:** the browser tab says "Order Block – OrderBlock" at `order-block.com/app/orderblock`. OrderBlock is a paid web app by Options Oracle (Gujarat), priced at ₹7,999 a year. Its site calls this screen the "Market X-Ray" and says the board is "refreshed every minute" from 9:15 to 15:30.

**When it was filmed:** the tablet clock reads "11:47 AM Thu 29 Oct", and the chart's time axis ends at 11:47. This matters because we can replay that exact session to test our version (see Phase 3).

### Screen map (main monitor)

```
┌──┬────────────────────────────────────────────────────────────────────────────────────┐
│  │ 🔍 Search 212 stocks                                                                │
│N │ [CAP GOODS −0.35%] ···|·|||·· market-picture strip ··||·|··· [LOGISTICS +2.24%] ▲134 ▼78│
│A ├───────────┬──────────────────────────────┬────┬──────┬─────────────────────────────┤
│V │ SECTOR    │ every stock's intraday path  │RACK│ flow │ BULLISH BOARD (top 20)      │
│  │ LADDER    │ (green lines, glowing)       │▀▀▀▀│curves│ 8 small │ 5 │ 4 │ 3 large   │
│R │ LOGISTICS │ ═══ blue guide lines ═══     │    │ ───> │                             │
│A │ POWER     │                              │    │      │                             │
│I │ FMCG ...  │─────────── 0 line ───────────│212 │ ──── │ ─────────────────────────── │
│L │ CONSUMER  │ (red lines below zero)       │    │ ───> │ BEARISH BOARD (top 20)      │
│  │ AUTO      │                              │▄▄▄▄│      │ 8 small │ 5 │ 4 │ 3 large   │
│  │ CAP GOODS │ 09:15    10:00    11:00  11:47│    │      │                             │
└──┴───────────┴──────────────────────────────┴────┴──────┴─────────────────────────────┘
```

| # | Element | What it shows (from the frames) |
|---|---|---|
| 1 | **Market-picture strip** (top) | Every F&O stock as a dot or stem at its current move: green above the line, red below. The lagging sector is on the left (CAP GOODS −0.35%) and the leading sector on the right (LOGISTICS +2.24%). Counters show advances **134** (green) and declines **78** (red). 134 + 78 = 212 stocks. |
| 2 | **Sector ladder** (left) | About 21 sectors with value and a small bar, ranked top to bottom: Logistics +2.24, Power, FMCG, Telecom, PSU Bank, Cap Mkts, Chemicals, Metal, Realty, NBFC, IT, Bank, Pharma, Others, Cement, Oil & Gas, …, Consumer, Insurance, Auto, Cap Goods. Selected sectors draw a **blue horizontal guide line** across the chart. |
| 3 | **Spaghetti chart** (center) | One smooth, glowing line per stock. X axis is time from 09:15 to now. Y axis is the stock's move. A line is green if the stock is currently above zero and red if below. There is a white zero line. Overlapping lines glow brighter (additive blending). |
| 4 | **Rack** (right edge of chart) | At "now", one thin horizontal bar per stock, sorted from strongest to weakest. A bracket box marks the **top 20 bullish** and another marks the **top 20 bearish**. "212" is labelled at the zero line. |
| 5 | **Flow curves** | Bezier curves fan out from each bracketed stock in the rack to its tile on the board. |
| 6 | **Bullish and bearish boards** (right) | Top 20 each, "strongest ranked first". Tiles get bigger with rank: columns of 8 small, 5, 4 and 3 large tiles with a company logo. Each tile shows the symbol, % change, a small number badge, an OI tag (**LONG BUILD-UP** / **SHORT BUILD-UP**), an LTP pill, and a background **horizontal-bar profile** in green and red (buy and sell volume at each price level). |
| 7 | **Nav rail** (far left) | Home, Board, Learn, Videos, Community, Journal, Settings. We only need Board, Sectors and Settings, plus Journal later. |

**The key finding:** tiles are **not** ranked by % change. HYUNDAI (+3.45%) and POLYCAB (+1.81%) are on the *bearish* board, and TVSMOTOR (−0.38%) is a top bearish tile. OrderBlock's About page gives the rule: the strength score is *"how far a stock has travelled from today's open in one direction, divided by its normal daily move."* So:

- the tile % is the change from the **previous close** (it also drives the 134/78 count);
- the ranking is the **move from today's open ÷ the normal daily range** (an ATR-type measure).

### Second screen (laptop): sector rotation

This is a Relative Rotation Graph (RRG). It covers about 40 finer sectors (IT, IT Midcap, Pharma, Hotels, PSU Banks, Telecom, Oil & Gas, Auto, Auto Ancillary, Cement, Gas Distribution, Healthcare Services, …).

- Each sector is a dot with a trail.
- The four quadrants are **Leading / Weakening / Lagging / Improving**.
- Above the chart are tail-length buttons and a date slider (set to 29 Oct 2026).
- On the right is a "Filter sectors…" box, quadrant chips with counts (blurry, roughly Leading 10 / Improving 8 / Weakening 7 / Lagging 15), a sector list with checkboxes, and Show all / Hide all.

### Also in the product (from the website, not visible in the reel)

- **Popup stock chart** with an order-block zone and levels. Their sample for SBIN: *Resistance 848.60, Order Block 836.20–838.40, Support 832.90, Liquidity 829.70*.
- Rank-change markers on the boards.
- A "Market holiday" label, with the last session shown when the market is closed.
- A trading journal with a P&L calendar heatmap.

### What we can't see, and how we'll handle it

| Unknown | Our approach |
|---|---|
| Exact "normal daily move" formula | Start with ATR(14) on daily bars, then calibrate against the 29 Oct replay. ADR(14) is the alternative. |
| Whether the Y axis is % or strength | Build both behind a toggle. The default is strength. |
| Meaning of the small 2-digit badge on each tile | Start with the strength score ×10. Change it if calibration suggests something else. |
| The "48" label beside the rack | Probably a count of near-flat stocks. Show the count with \|strength\| < 0.1, or leave it out. |

**Ground rules:**

- **Personal use only, on localhost.** Exchange rules don't allow redistributing broker API data, so don't host the app publicly or share it.
- **Our own name and branding.** Copy the layout and style, not their logo, name or code.

---

## 2. Data source: Fyers API v3 (chosen)

### The app and the daily login

- **App type:** create a **Non-trading app** on the Fyers API dashboard. A non-trading app only fetches data, so it needs **no static IP**, and it cannot place orders.
- **Daily login:** Fyers access tokens expire every day at **6:30 AM**. Each morning, after 6:30 and before 9:15:
  1. Click "Login with Fyers" in our app.
  2. Log in on the Fyers page.
  3. Fyers sends you back to our app, and the backend swaps the auth code for the day's token. The token is kept in a local file.
- **Refresh token:** Fyers returns one, but its docs page is missing, so we won't rely on it.

### What Fyers gives us

| Need | Fyers source | Notes |
|---|---|---|
| Universe | Public symbol master `NSE_FO.csv` + `NSE_CM.csv` | Instrument type `13` = stock futures. **Today it lists 218 stocks**; the reel day had 212, and 7 more join on 30 Dec. |
| Symbol formats | — | Equity `NSE:<symbol>-EQ` (e.g. `NSE:BAJAJ-AUTO-EQ`, `NSE:M&M-EQ`). Future `NSE:SBIN26DECFUT`. Benchmark `NSE:NIFTY50-INDEX`. |
| Live prices | Quotes (`quotes_v2`), or the data WebSocket (`SymbolUpdate`) | Gives LTP, open, high, low, previous close, volume. |
| Live OI | Market Depth (`depth`) | Returns `oi`, `pdoi` (previous day's OI) and `oipercent`. **One symbol per call.** The WebSocket and Quotes have no OI field. |
| Daily bars (for ATR) | `history`, resolution `D` | Up to 366 days per call. |
| Minute bars (backfill, replay) | `history`, resolution `1` | Up to 100 days per call. The free plan keeps 1 year, so **29 Oct 2026 is available**. |

### Plan limits decide the design

| | Standard (free) | Prime (₹499 + GST a month, or ₹4,990 + GST a year) |
|---|---|---|
| Data WebSocket | **100 symbols** per user | 5,000 symbols |
| Quotes per call | 50 symbols | 1,000 symbols |
| Data API calls | 5/sec, **50/min**, **5,000/day** | 10/sec, 500/min, 5,00,000/day |
| Intraday history | Last 1 year | 5+ years |

> **Fyers rule:** if you go over the per-minute limit more than 3 times in a day, Fyers blocks you for the rest of the day. So every call goes through one shared rate limiter set safely below the limit (Standard: 4/sec, 40/min).

### Mode 1: Standard, free (build this first)

OrderBlock itself only refreshes once a minute, so polling once a minute gives the same result:

| Job | Calls per day |
|---|---|
| At each minute close, 5 Quote calls cover all 218 stocks + NIFTY 50 | ~1,875 |
| OI: depth calls for the futures of the 40 stocks on the boards, every 10 minutes. Tags only show on tiles. | ~1,500 |
| Daily history for ATR, once each morning (cached in SQLite) | ~218 |
| Restart during the day: minute history to rebuild the lines (~6 min at 40/min) | ~218 if needed |
| **Total** | **~3,800 of 5,000** |

**Limits of free mode:**

- Tile volume profiles are approximate. They're built from the volume change between polls.
- Tile LTPs update once a minute.
- **Optional extra:** point the 100-symbol WebSocket at the 40 stocks currently on the boards (re-subscribing each minute) so tile prices tick live.

### Mode 2: Prime (optional later upgrade)

- The WebSocket covers about 440 symbols (stocks, futures and index), which gives real tick data, accurate buy/sell profiles, and live prices everywhere.
- OI for all futures updates every 2–3 minutes.
- It's the same code; only one setting changes.
- Fyers says Prime is rolling out through a waitlist.

---

## 3. Architecture

```
Fyers Quotes poller (each minute close)  ┐
Fyers depth poller (OI, board futures)   ├──► Ingest (Python asyncio, one rate limiter)
Fyers WebSocket (optional: board stocks) ┘
                        │  prices / ticks
                        ▼
                  Bar builder: 1-min OHLCV per stock, volume-at-price bins
                  (buy/sell side), futures OI
                        │  every minute close + ~1.5 s
                        ▼
                  Metrics engine: strength, ranks, boards, OI tags,
                  sectors, A/D, rank changes
                        │  snapshot (JSON)
                        ▼
                  FastAPI: REST + WebSocket ───────► Browser (React + Canvas)
                        │
                  SQLite: instruments, sector map, daily bars,
                          minute bars, snapshots (for restart and replay)
```

**Stack**

Backend:

- Python 3.14 (already installed) with FastAPI, uvicorn, pandas, numpy, the Fyers SDK `fyers-apiv3` (3.3.0, Nov 2026), and SQLite.
- If a library doesn't work on 3.14 yet, install 3.12 alongside it with `py install 3.12`.

Frontend:

- Vite + React + TypeScript (Node 24 is installed).
- **Canvas 2D** with `globalCompositeOperation = 'lighter'` for the glowing spaghetti lines, the strip and the rack. 212 lines × 375 points is about 80k points, which canvas handles at 60 fps. We switch to PixiJS/WebGL only if it doesn't.
- `d3-scale` and `d3-shape` (`curveMonotoneX` for smooth lines, `linkHorizontal` for the flow curves).
- CSS grid for the tiles, with one small canvas per tile for its profile.
- **TradingView Lightweight Charts** (Apache-2.0) for the popup stock chart.
- A condensed bold font for tickers (e.g. Rajdhani or Barlow Condensed) and a mono font for numbers (JetBrains Mono).

**Folder layout**

```
orderblockrep/
  PLAN.md
  reference/                 reel frames, for visual matching
  .env.example               FYERS_APP_ID, FYERS_SECRET, FYERS_PLAN=standard|prime (the real .env is never shared)
  scripts/start.ps1          starts backend + frontend, opens the browser
  backend/
    requirements.txt
    data/sectors.csv         symbol → sector (~21, ladder) → industry (~40, RRG)
    data/holidays.csv        NSE trading holidays
    app/
      main.py                FastAPI routes + /ws
      config.py
      fyers/auth.py          daily login: auth code → access token, saved for the day
      fyers/client.py        quotes, depth, history wrappers + shared rate limiter
      fyers/stream.py        data WebSocket (board stocks on Standard, everything on Prime)
      universe.py            F&O list from NSE_FO.csv, equity↔future symbol map, sectors
      history.py             daily/minute history, ATR
      live.py                tick ingest, minute bars, volume-at-price, reconnect + gap backfill
      metrics.py             strength, boards, OI build-up, sectors, A/D
      replay.py              play back any past day at N× speed
      rrg.py                 sector rotation
      orderblocks.py         OB / support / resistance / liquidity detection
      store.py               SQLite
  frontend/
    src/
      api.ts, store.ts
      pages/XRay.tsx         main screen
      pages/Sectors.tsx      RRG screen
      components/MarketStrip, SectorLadder, SpaghettiCanvas, Rack,
                 FlowLinks, Board, Tile, StockChartModal, SearchPalette (Ctrl+K)
      theme.css
```

**API**

| Endpoint | Purpose |
|---|---|
| `GET /api/snapshot` | Full current state: universe, paths, boards, sectors, A/D |
| `WS /ws` | One minute snapshot per minute, plus LTP ticks throttled to 1 per second |
| `GET /api/chart/{symbol}?tf=5m` | Candles plus OB, support, resistance and liquidity levels |
| `GET /api/rrg?tf=W&tail=8&date=…` | Sector rotation series |
| `POST /api/replay {date, until, speed}` | Replay a past session |
| `GET /login`, `GET /callback` | Daily Fyers login (the Fyers app's redirect URL points to `/callback`) |
| `GET /api/status` | Token valid?, API calls used today / per minute, last update time |

---

## 4. Calculations

For stock *i* at each minute close:

| Metric | Definition |
|---|---|
| `pct_chg` | `(ltp / prev_close − 1) × 100`. Shown on tiles; used for advances and declines. |
| `ATR14` | Wilder ATR over the last 14 **daily** bars, fetched before the open. |
| **`strength`** | `(ltp − day_open) / ATR14`, signed. 1.0 means the stock has moved one normal day's range from the open. This is the Y value of the spaghetti line. |
| Bullish board | Top 20 by strength where strength > 0. Rank 1–3 are the large tiles, 4–7 medium, 8–12 small, 13–20 smallest. |
| Bearish board | Bottom 20 by strength where strength < 0, ranked the same way. |
| Rank change | Rank now vs rank at the previous minute (▲/▼ marker). |
| OI tag (current-month future) | From Fyers `depth`: ΔOI% = `oipercent` (OI vs previous day's `pdoi`); Δprice = the future's `chp`. Price ↑ & OI ↑ = **Long build-up**; ↓ & ↑ = **Short build-up**; ↑ & ↓ = **Short covering**; ↓ & ↓ = **Long unwinding**. No tag if \|ΔOI%\| < 1. In the last days before expiry, switch to the next month's future (rollover). |
| Sector score | Mean strength of the sector's member stocks; the sector % is the mean `pct_chg`. Leading sector = max score, lagging sector = min score. |
| Tile profile | Price bins (about 24) from the day's low to high. **Prime / WebSocket stocks:** each tick's volume (change in `vol_traded_today`) goes into its price bin. The tick rule sets the side: price above the last trade is a buy (green), below is a sell (red), unchanged keeps the previous side. **Free polling:** each minute's volume change goes into the bins between the last two prices, with the side set by the price direction. After a restart, the profile is rebuilt from minute bars (typical price, candle colour). |

**Market clock:**

- Compute at each minute + 1.5 s from 09:15 to 15:30 IST. Ignore the pre-open.
- After 15:30, freeze the board.
- On weekends and holidays, show the last session with a "Market holiday" label.

**Universe:**

- The F&O list is built daily from Fyers `NSE_FO.csv`: distinct underlyings of instrument type 13 (stock futures). Indices are type 11 and are excluded automatically.
- The list changes over time. On 30 Dec 2026, 7 stocks are added (e.g. Groww, Lenskart) and Polycab and Inox Wind are removed. A replay of 29 Oct must use the list as it was on that day.

**Sector rotation (RRG), daily or weekly:**

- Sector index = equal-weighted index of member stocks. Benchmark = NIFTY 50.
- `rs = sector / benchmark`
- `rs_ratio = 100 + zscore(rs, n)`
- `rs_mom = 100 + zscore(Δrs_ratio, n)`, with n = 14 (tunable).
- This is an open approximation. The real JdK RS-Ratio is proprietary.
- Quadrants: ratio ≥ 100 & mom ≥ 100 → Leading; ratio ≥ 100 & mom < 100 → Weakening; < 100 & < 100 → Lagging; < 100 & ≥ 100 → Improving.
- The tail length (number of periods) and the date slider replay history.

**Order blocks (popup chart, 5-minute candles over the last few sessions):**

- **Swing highs and lows:** 2-left/2-right pivots.
- **Bullish OB:** the last red candle before an up move that closes above the latest swing high (a break of structure). The zone is that candle's low to high. Bearish OB is the mirror image. A zone is removed once price closes through it.
- **Resistance / Support:** the nearest unbroken swing high above and swing low below.
- **Liquidity:** a cluster of equal lows or highs (within 0.1%), or the previous day's low or high.

---

## 5. Visual spec

The reel is a phone photo of a monitor, so the colours below are starting values to tune by eye against [reference/reel-frame-main.jpg](reference/reel-frame-main.jpg).

| Token | Value | Use |
|---|---|---|
| `--bg` | `#05080F` | page background |
| `--panel` | `#0A1018` | tiles, panels |
| `--grid` | `#1A2230` | axes, separators |
| `--bull` | `#19E6A0` | green lines, tiles, counters |
| `--bull-dim` | `#0E5F4A` | tile fill, profile bars |
| `--bear` | `#FF3D6E` | red lines, tiles, counters |
| `--bear-dim` | `#6A1A30` | tile fill, profile bars |
| `--accent` | `#2F7BFF` | blue sector guide lines |
| `--text` / `--muted` | `#E6EDF3` / `#7D8590` | labels |

**Lines and tiles:**

- **Lines:** 1 px, alpha about 0.35, additive blend, so dense clusters glow. A bright dot marks the end of each line. The current hour is labelled on the time axis.
- **Tiles:** dark fill, 1 px border in the bull or bear colour, small corner-bracket accents. The symbol is in bold condensed capitals with % change below it. The number badge sits top right, the LTP pill bottom right, and the build-up tag is in small capitals. The profile bars fill the background.
- **Brackets:** thin glowing rectangles with corner ticks around the top and bottom 20 in the rack.

**Motion:**

- On each minute update, lines extend smoothly.
- Tiles reorder with a 400 ms FLIP animation.
- Rank-change arrows flash for one minute.

**Layout at 1920×1080** (scales with the window):

| Part | Size |
|---|---|
| Nav rail | 48 px |
| Header | 90 px |
| Sector ladder | 180 px |
| Spaghetti chart | ~38% |
| Rack | 60 px |
| Flow curves | 80 px |
| Boards | ~45% |

**Interactions:**

- Hover over a line to highlight its tile, and the other way round.
- Click a sector to highlight its stocks and draw its blue guide line.
- Ctrl+K searches for a stock.
- Click a tile to open the popup order-block chart.

---

## 6. Build phases

| Phase | Work | Done when |
|---|---|---|
| **0. Setup** (½ day) | **You:** on the Fyers API dashboard, create a *Non-trading app* with redirect URL `http://127.0.0.1:8000/callback`, and put the App ID (`XXXX-100`) and secret into `.env`. **Me:** Python venv, `pip install fastapi uvicorn httpx` (direct REST, no SDK), Vite project, `start.ps1`, login page | `start.ps1` opens the app, "Login with Fyers" works, and `/api/status` shows a valid token |
| **1. Data base** (1–2 days) | `NSE_FO.csv` / `NSE_CM.csv` → F&O universe and symbol map; `sectors.csv` (seeded from the NSE industry classification, renamed to the reel's sector names); daily history + ATR; minute-history fetch; replay engine | Universe count matches NSE's list. ATR spot-checks against a chart. A full day of minute bars loads for all stocks. |
| **2. Live engine** (1–2 days) | Rate limiter (with a daily call counter), minute Quotes poller, depth poller for board futures, volume-at-price, metrics, `/api/snapshot` + `/ws`, gap backfill after a restart; optional WebSocket for board stocks | Values match the Fyers terminal. The snapshot arrives within ~3 s of each minute close. Calls stay under 40/min and about 3,800/day. Restarting the backend mid-day refills the lines. |
| **3. X-Ray screen** (3–4 days) | Strip, ladder, spaghetti, rack, brackets, flow curves, boards, tiles, search, hover links | **Calibration test:** replay **29 Oct 2026 to 11:47** and compare with the reel. A/D should be 134/78; leading sector Logistics +2.24%, lagging Cap Goods −0.35%. The bullish board should hold POWERGRID, KOTAKBANK, HINDUNILVR, CDSL, DABUR, MARICO, INDIANB, ITC, NHPC, BRITANNIA, …; the bearish board TVSMOTOR, HEROMOTOCO, PNBHOUSING, KPITTECH, HYUNDAI, POLYCAB, BAJAJ-AUTO, TRENT, CHOLAFIN, …. Adjust the strength denominator (ATR vs ADR, 14 vs 20 days) until the boards match. A side-by-side screenshot should look the same, and the screen should hold 60 fps. OI tags are not part of this test, because the free plan allows only 10 expired-F&O intraday requests a day. The replay fetch is about 212 minute-history calls, so run it outside market hours. |
| **4. Sector rotation** (2 days) | `rrg.py` + Sectors page: trails, quadrants, tail buttons, date slider, filter chips with counts, show/hide list | The 29 Oct 2026 view looks like the laptop in the reel |
| **5. Popup chart** (2 days) | `orderblocks.py` + Lightweight Charts modal with OB zone and S/R/liquidity lines | Levels look sensible on 10 hand-checked stocks |
| **6. Polish** (1–2 days) | Holiday handling, last-session view, start-on-login option, settings (Y-axis mode, board size, colours); optional phone layout and trading journal | Runs a whole trading day unattended after the morning login |

**Total:** about 11–15 working days.

---

## 7. Risks

| Risk | Mitigation |
|---|---|
| Their exact formula is not public | The 29 Oct replay calibration in Phase 3 |
| Daily Fyers login (token expires at 6:30 AM) | A one-click login page. Store the token for the day only. The board shows a "Login needed" banner. |
| Fyers blocks the account for the day if the per-minute limit is broken more than 3 times | One shared rate limiter at 80% of the limit, a daily budget counter, and a stop on the third `-429` error |
| Free plan: 100-symbol WebSocket, 50 symbols per Quote, 5,000 calls a day | Minute polling design (section 2). Prime is an optional upgrade through a single setting. |
| The volume profile is only exact if the app runs from 09:15 | Rebuild approximately from minute bars after a restart |
| F&O list and sector changes | Rebuild the universe daily. `sectors.csv` flags any new symbol as "Others" until you map it. |
| Data licence | Localhost and personal use only. No public hosting, no sharing. |

---

## 8. Needed from you before building

1. ~~Broker for the data API~~: **Fyers API v3**, decided.
2. **Fyers plan:** start on the free Standard plan (Mode 1), or do you already have Prime?
3. **Screen:** the size and resolution of the monitor you'll run it on. The default is 1920×1080.
4. **Scope of version 1:** the default is the X-Ray screen first (Phases 0–3), then sectors and the popup chart.
5. **Fyers app:** create the non-trading app (Phase 0) and keep its App ID and secret ready. Paste them into `.env` yourself; don't paste the secret into chat.

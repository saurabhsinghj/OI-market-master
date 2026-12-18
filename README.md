# OI Market Master

A personal trading terminal for Indian F&O markets, built on the free Fyers API v3. It shows how all 218 F&O stocks, the sectors and the NIFTY / SENSEX options are moving in one screen. It adds option-chain analysis, a market dashboard, a scanner and smart-money charts, and paper-trades every idea it makes.

> **Personal use only.** Real trading is switched off: the app never places orders. Ideas are rule-based, not predictions, and are paper-traded so you can see how they would have done. A SEBI study found that about 9 in 10 individual F&O traders lose money.

## What's inside

| Page | What it shows |
|---|---|
| **X-Ray** (`/`) | Every stock's move since the open as a line, a sector ladder, a ranked rack, and the 20 strongest and 20 weakest stocks as tiles with volume profiles and OI build-up tags. The header switches the same view between F&O stocks, NIFTY 50, SENSEX 30, NIFTY options and SENSEX options. |
| **Sectors** (`/#/sectors`) | Weekly relative rotation graph of 22 sectors or 69 industries against NIFTY 50, with trails, a date slider and quadrant filters. |
| **Options** (`/#/options`) | NIFTY and SENSEX option chains, an OI map (call wall, put wall, max pain, expected move), intraday and positional views with a score, buy and sell ideas with stop and target, and a paper-trade journal with stats. Tabs for a strategy lab (payoff, breakevens, Greeks), the IV smile and intraday flow, plus deep analytics: **expiry-day mode** (straddle decay vs normal days and theory, settlement odds per strike, gamma blasts), **unusual options activity**, **parity & carry** (options-implied forward, futures rich/cheap, box-spread rates), a rotatable **3D volatility surface**, **wall migration** (replay the OI ladder through the day) and the **story of the day**. Every idea and open paper trade shows its **expected value**: P(target), P(stop) and EV per lot from a Monte Carlo of the journal's own exit rules. |
| **Market** (`/#/market`) | Market bias from weighted drivers (GIFT Nifty, US futures, Asia, crude, USD/INR, VIX, PCR, FII/DII, news, breadth), global markets, FII/DII flows, participant-wise OI, the event calendar, news with impact tags, and an ML model with its tested accuracy. Optional AI briefs. Tabs for **what moved the index** (points by sector and stock, gap vs after the open, what global cues alone would predict), **event studies** (how the index reacted to past RBI, Fed, budget and election days, and what is coming up) and **news impact** (measured moves 5, 15 and 60 minutes after each headline, by tone, source and topic). |
| **Scanner** (`/#/scanner`) | All F&O stocks flagged by rules: previous-day high/low breaks, opening-range breaks, gaps, 52-week zones, order blocks, volume surges, NR7, inside days, narrow CPR. |
| **Charts** | Click any stock, strike or index for a full chart (1m to 1D). It shows smart-money levels (structure, BOS/CHoCH, order blocks, fair-value gaps, liquidity), key levels, pivots, VWAP bands, EMAs and SuperTrend. A side panel has a rule checklist, the nearest levels, a position-size calculator and price alerts. |

On every page:

- **Explanations on hover.** Point at any number, button or chart object to see what it is, why it's there and what it means for a trade, with its current value. On touch screens, press and hold. The **?** button in the left bar turns them off.
- **Adjustable layout.** Drag the handles between panels (double-click resets), maximise a panel with **⤢**, and pick tile layouts (20 / 10 / grid / list). Settings → Screen → Reset layout restores the defaults.
- **Any screen size.** Desktop, laptop, tablet and phone layouts, with touch pan and pinch on charts.

## Requirements

- Windows (the start script is PowerShell; see [Running by hand](#running-by-hand) for other systems)
- Python 3.14 and Node.js 24 (the versions it was built and tested with)
- A Fyers trading account and a free Fyers API app
- Optional: an Anthropic account for the AI features

## Setup

1. **Create a Fyers API app** at [myapi.fyers.in/dashboard](https://myapi.fyers.in/dashboard) → Create App:
   - App type: **Non-trading** (data only)
   - Redirect URL: `http://127.0.0.1:8000/callback`

2. **Get the code**

   ```powershell
   git clone https://github.com/saurabhsinghj/OI-market-master.git
   cd OI-market-master
   ```

3. **Python environment** (once)

   ```powershell
   cd backend
   py -m venv .venv
   .venv\Scripts\python.exe -m pip install -r requirements.txt
   cd ..
   ```

4. **Your keys.** Copy `.env.example` to `.env` and fill in `FYERS_APP_ID` and `FYERS_SECRET`. `.env` is ignored by git: never commit it or paste the secret anywhere.

5. **Start**

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\start.ps1
   ```

   The script builds the page on the first run (`npm install` + `npm run build`), starts the backend and opens http://127.0.0.1:8000.
   - `-Rebuild` rebuilds the page after you change the frontend.
   - `-Demo` runs on generated data, with no Fyers keys needed.

6. **Log in with Fyers** once each trading day from the app. The token lasts until 06:30 IST the next morning.

### AI (optional)

Claude can tag headlines, write pre-market / mid-day / post-market briefs and explain paper trades. To turn it on, set `ANTHROPIC_API_KEY` in `.env` or sign in once with `ant auth login`. Calls are paid per use on your Anthropic account. `AI_DAILY_BUDGET_USD` caps the daily spend, and `AI_ENABLED=0` turns AI off. Everything else works without it.

## Use it from your phone or anywhere

The app listens only on this computer (`HOST=127.0.0.1`). Keep it that way: don't open the port to the internet yourself. Market data from Fyers and the exchanges is licensed for your own use, so think before showing it to other people.

To reach it privately from your phone, use [Tailscale](https://tailscale.com) (free for personal use):

1. Install Tailscale on the PC and on your phone, and sign in to the same account on both.
2. On the PC, run `tailscale serve --bg 8000`.
3. On the phone, open `https://<pc-name>.<your-tailnet>.ts.net`. Only devices signed in to your Tailscale account can open it.

The PC has to be on and awake during market hours. With Fyers' default redirect URL in `.env`, the copy-paste login works from the phone too.

**Sharing with a few people:** in the Tailscale admin console, open this machine → **Share** and send the invite link. Visitors arrive with their Tailscale login. Logins listed in `TAILSCALE_OWNER` (in `.env`) get full control. Everyone else is view-only: they can't change settings, alerts, the AI or the Fyers login, and their chart clicks use stored candles, so they never spend your Fyers calls.

**A link with a password (nothing to install):** for a few people who won't install Tailscale.

1. Put one shared password in `.env` as `GUEST_PASSWORD=...` and restart the app.
2. Run `scripts\public-link.ps1`. It first checks that the running app asks public visitors for the password, then runs `tailscale funnel --bg 8000` (instead of `serve`). The same `https://<pc-name>.<your-tailnet>.ts.net` address now opens from any browser.

- **Visitors:** they see a password page. After the password they can only view, like Tailscale guests, for 30 days on that browser.
- **You:** a browser on the PC, or your own Tailscale login, still gets full control with no password.
- **Protection:**
  - 5 wrong tries lock that address for 15 minutes, and 30 wrong tries in all pause new sign-ins.
  - Search engines are told not to index the page.
  - Changing the password signs everyone out.
- **To close the link:** run `scripts\public-link.ps1 -Off`. It runs `tailscale funnel reset` and then `tailscale serve --bg 8000`, so the address works only on your own devices again.

Don't post the link publicly, and don't present the AI or rule signals as advice to others. In India, giving buy/sell calls to the public needs SEBI registration.

## Run it 24×7 on this PC

```powershell
# as administrator, once
powershell -ExecutionPolicy Bypass -File scripts\install-server.ps1
```

- **Power:** plugged in, Windows no longer sleeps or hibernates. On battery nothing changes.
- **Boot task:** a task called "X-Ray server" starts the app at boot, before anyone logs in, and re-checks every morning at 08:30.
- **Keeper:** `scripts\serve-forever.ps1` restarts the app 10 s after a crash.
- **Tailscale:** turn on unattended mode once with `tailscale set --unattended=true`.
- **After changing the code:** run `scripts\restart-server.ps1`. No admin rights are needed.
- **Undo:** run `scripts\install-server.ps1 -Uninstall`.

Only one copy runs at a time: `run.py` refuses to start when one is already serving. `scripts\start.ps1` then just opens the page.

## Running by hand

For macOS, Linux or a cloud VM (not tested there yet):

```bash
cd frontend && npm ci && npm run build && cd ..
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python run.py          # serves http://127.0.0.1:8000
```

## Checks

```powershell
cd backend
.venv\Scripts\python.exe -m tests.offline_check
```

This runs 94 checks against a fake Fyers client and needs no keys or network. It covers the replay, live, restart and end-of-day paths, the options rules and journal, the views, news tagging, the market parsers, the chart analysis, alerts, the scanner, the option analytics (Black-Scholes, parity, unusual activity, expected value, settlement odds, story, event studies, news impact) and who may open the app (this PC, Tailscale logins, the password link).

## Project layout

```
backend/app/          FastAPI app: Fyers client (fyers/), live engine, views, options rules
                      (signals.py, options.py), market, news, ML model, AI, charts and analysis,
                      sector rotation, scanner, alerts; option maths (quant.py), deep option
                      analytics (insights.py), index attribution (moved.py), event and news studies
                      (studies.py)
backend/data/         sector map, index members, holidays, events, past event dates (event_history.json)
backend/tests/        offline_check.py
frontend/src/         React + TypeScript UI: components/, hover texts in tips/,
                      chart drawing (chartDraw.ts), indicators, option maths (bs.ts)
scripts/start.ps1     build, run and open the browser (Windows)
```

At run time the backend creates `backend/runtime/` (Fyers token, SQLite database, log) and `backend/data/cache/`. Both stay on your computer and are ignored by git.

## Data and limits

- **Fyers free plan:** 5 requests a second, 50 a minute, 5,000 a day. The app polls once a minute and stays well inside these limits.
- **Yahoo Finance** (global markets, model history) is used at a low rate for personal use. Its terms don't allow automated access, so `MARKET_YAHOO=0` turns it off.
- **News** comes from public RSS feeds: headlines and links only.
- **Not investment advice.** Signals are rule-based, the ML model's tested accuracy is shown next to every probability, and no real orders are placed.

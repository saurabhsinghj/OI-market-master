import { add, lbl } from '../tipcore'

// ---- navigation and status ------------------------------------------------------------------------
add('nav.xray', 'Market X-Ray',
  'All F&O stocks on one screen: each line is a stock\'s move since the open, and the strongest and weakest are ranked onto two boards.',
  'It shows at a glance whether the whole market is moving or only a few names.',
  'Trade with the side that dominates. When both boards are thin and lines hug zero, the day is choppy: trade smaller or not at all.')
add('nav.sectors', 'Sector rotation',
  'A Relative Rotation Graph: every sector\'s strength against NIFTY (x) and how fast that strength is changing (y), week by week.',
  'Money rotates between sectors over weeks. This shows where it is flowing in and out.',
  'Look for longs in Leading and Improving sectors and shorts in Lagging and Weakening ones. A sector tailwind improves the odds of a stock setup.')
add('nav.options', 'NIFTY / SENSEX options',
  'Open-interest map, option chain, rule-based views, buy/sell ideas, a strategy builder, IV smile and the paper-trade journal.',
  'Option writers are usually the bigger players. Their positions show where they expect the index to stay.',
  'Respect the call wall as a ceiling and the put wall as a floor until they break. Check the journal before trusting any idea.')
add('nav.market', 'Market drivers, news and AI',
  'What pushes Indian stocks from outside: GIFT Nifty, US and Asian markets, crude, rupee, US yields, VIX, FII flows, news, plus an AI brief and an ML model.',
  'Context before the open and during the day. Strong outside pushes can override chart setups.',
  'If the drivers lean hard one way, avoid fighting them. Event days (RBI, Fed, CPI, expiry) need smaller size.')
add('nav.scanner', 'Scanner',
  'Every F&O stock checked against the levels traders watch: previous-day high/low, opening range, gaps, 52-week zones, order blocks, volume, NR7, CPR.',
  'Finds setups without opening 218 charts. It uses only data the app already has: no extra API calls.',
  'A shortlist, not a signal. Open the chart, confirm the level holds or breaks, and size the risk before acting.')
add('nav.alerts', 'Price alerts',
  'Your active and fired price alerts. They are checked about every 10 seconds against the app\'s own prices.',
  'Lets you wait for a level instead of staring at the screen.',
  'Set alerts at levels where you would act (a breakout, your stop, a target). A fired alert is a prompt to look, not an order.')
add('nav.tips', 'Explanations on hover',
  'Turns these hover explanations on or off. On a touch screen, press and hold an item to see its explanation.',
  'Every number and line in the app has one.',
  'Turn them off once you know the screen; turn them on again any time.')
add('nav.fx', 'Live effects',
  'Numbers flash green when they tick up and red when they tick down; small packets travel along the X-Ray flows, the "now" edge pulses and a light sweeps the top of the screen when new data arrives.',
  'They show at a glance what just changed and that the feed is alive.',
  'A frozen screen with no flashes during market hours means the feed has stopped: check the LIVE pill. Turn effects off on a slow phone to save battery.')
add('nav.settings', 'Settings',
  'Fyers login and API use, data source (live, demo, replay), the X-Ray Y-axis, explanations and layout reset.',
  'The daily Fyers login and the replay of past days live here.',
  'If data stops updating, check the login and the API-calls counter here first.')
add('pill.live', 'Live data',
  'Prices update every minute from Fyers. The time is the last minute the app processed.',
  'Shows how fresh the screen is.',
  'If the time stops moving during market hours, the data is stale: do not act on it.')
add('pill.guest', 'View only', 'You are looking at someone else\'s terminal, shared with you over Tailscale.', 'Settings, alerts, the AI and the Fyers login belong to the owner, so those buttons are hidden.', 'Charts show the candles already stored. Ideas are rule-based paper trades, not advice.')
add('pill.closed', 'Market closed', 'Showing the last session\'s final picture.', 'Outside 09:15–15:30 nothing updates.', 'Use it to plan levels for the next session.')
add('pill.replay', 'Replay', 'A past day is being replayed minute by minute. Nothing here is live.', 'For practice and for checking how the screen behaved on a past day.', 'Never trade off a replay.')
add('pill.demo', 'Demo data', 'Synthetic prices for trying the screen without a Fyers login.', 'Shown until live data is connected.', 'Not real prices: do not trade off them.')
add('pill.login', 'Fyers login needed', 'Fyers tokens expire every day. Log in once each morning.', 'Without it no live prices arrive.', 'Click to log in.')

// ---- X-Ray header ----------------------------------------------------------------------------------
add('xr.search', 'Search (Ctrl K)', 'Find any stock in the current view by symbol, name or sector and open its full chart.', 'Faster than hunting for a line.', 'Type, use the arrow keys, press Enter.')
add('xr.view.stocks', 'F&O STOCKS view',
  'All F&O stocks, ranked by strength: the move from today\'s open measured in ATRs.',
  'The broad market\'s inside picture, beyond what the index shows.',
  'Broad participation (many tall lines one way) suggests a trend day. A narrow move carried by a few stocks is more likely to fade.')
add('xr.view.nifty50', 'NIFTY 50 view',
  'Only the 50 index members. Tiles show each stock\'s index weight and how many index points it adds or removes today.',
  'Shows which heavyweights are moving NIFTY.',
  'If a few heavyweights hold the index up while most members fall, the index move is fragile.')
add('xr.view.sensex30', 'SENSEX 30 view',
  'Only the 30 SENSEX members, with weights and points contributed.',
  'Shows which heavyweights are moving SENSEX.',
  'Watch the top three contributors: they usually decide the index direction.')
add('xr.view.niftyopt', 'NIFTY OPTIONS view',
  'At-the-money ±15 NIFTY strikes, calls and puts, ranked by how much each premium has changed since the open.',
  'Shows where option money is flowing right now.',
  'Calls rising across strikes means buyers expect upside; puts rising means fear. Rising premiums with falling index = hedging demand.')
add('xr.view.sensexopt', 'SENSEX OPTIONS view',
  'At-the-money ±15 SENSEX strikes, calls and puts, ranked by premium change since the open.',
  'Shows where option money is flowing in SENSEX.',
  'Compare with the NIFTY options view: agreement between both indices makes a move more reliable.')
add('xr.index', 'Index level',
  'The index\'s last value and change versus yesterday\'s close.',
  'The reference for every stock on the screen.',
  'Stocks rising while the index falls show relative strength: candidates for longs when the index turns.')
add('xr.strip', 'Market picture',
  'A histogram of every stock\'s strength: weakest left, strongest right. Green stems are stocks up on the day, red stems are down. The labels name the lagging (left) and leading (right) sector.',
  'Shows the shape of the market in one line.',
  'A picture leaning right means broad buying: long setups work better. A picture split in two means stock-picking, not index direction.')
add('xr.adv', 'Advancing', 'Number of F&O stocks trading above yesterday\'s close.', 'Breadth confirms or contradicts the index.', 'An index rising with more decliners than advancers is a weak rally: be careful chasing longs.')
add('xr.dec', 'Declining', 'Number of F&O stocks trading below yesterday\'s close.', 'Breadth confirms or contradicts the index.', 'An index falling while most stocks hold up often finds support soon.')

// ---- X-Ray chart (canvas regions) ------------------------------------------------------------------
add('xr.lines', 'Strength lines',
  'Each line is one stock\'s move since 09:15, in ATRs (its average daily range). Above the white zero line = above its open. Bright lines are the stocks on the boards.',
  'ATR units make a ₹100 stock and a ₹5,000 stock comparable.',
  'Lines that climb steadily all day are trend stocks. Lines that spike and fade show failed moves. Hover a line for its quick chart, click for the full chart.')
add('xr.lines.pct', 'Change lines',
  'Each line is one stock\'s % change from yesterday\'s close through the day.',
  'Simple % view. Switch to Strength in Settings to compare stocks fairly by their usual range.',
  'Hover a line for its quick chart, click for the full chart.')
add('xr.lines.opt', 'Premium lines',
  'Each line is one option strike\'s premium change since the open, as a % of its opening price. Calls and puts near the money are shown.',
  'Options move in % far more than the index, so % of the open puts every strike on one scale.',
  'Rising call lines with falling put lines = buyers pushing the index up (and the reverse). Hover a line for its quick chart, click for the full chart.')
add('xr.yaxis.opt', 'Premium axis', 'Premium change from the open, % (+100% = doubled, −50% = halved). The scale is compressed away from zero.', 'Option premiums swing widely; the compressed scale keeps every strike visible.', 'A strike that doubled has already priced in a big move: late buyers face fast time decay.')
add('xr.zero', 'Zero line (today\'s open)',
  'The open price of every stock. Above it, a stock has gained since the open; below it, it has lost.',
  'The open is where the day\'s buyers and sellers start.',
  'A stock crossing back through zero has given up its day\'s gains: trend traders exit or flip there.')
add('xr.yaxis', 'Strength axis',
  'Move from the open in ATRs. The scale compresses away from zero so small moves stay readable and big ones still fit. 1.0 = one full average daily range.',
  'Shows how stretched each stock is.',
  'Past about 1 ATR a stock has done a normal day\'s move: late entries carry more risk and fades often start there.')
add('xr.yaxis.pct', '% change axis', 'Change from yesterday\'s close, %. The scale is compressed away from zero.', 'A familiar measure.', 'Compare with Strength mode: a stock can be up on the day but below its open.')
add('xr.indexbar', 'Index range bar',
  'Green: how far the index rose above its open. Red: how far it fell below. White tick: where it is now. Same units as the chart.',
  'Shows whether the index is near its high or its low of the day.',
  'An index near its high with broad green lines is a strong day. Near the low with red lines: weak.')
add('xr.ladder', 'Sector ladder',
  'Sectors sorted by average strength. The % is the sector\'s average change; the thin bar under it is the share of its stocks up (green) and down (red). Click to draw a blue guide line at its level.',
  'Shows which groups lead and lag right now.',
  'Pick longs from the top sectors and shorts from the bottom ones: a sector tailwind improves the odds.')
add('xr.rack', 'Rack: today\'s ranking',
  'Every stock as one bar, strongest at the top, weakest at the bottom. Brackets mark the stocks on the boards; curves link each one to its tile.',
  'Shows how the whole field is spread right now.',
  'A tall green bracket means many strong names. Watch which stocks enter and leave the brackets.')
add('xr.count', 'Counts',
  'Left badge (on the rack\'s left edge): every stock or option contract tracked in this view, one line each. Right badge: how many of them are on the Bullish + Bearish boards right now (at most 20 + 20). A badge glows when its number changes.',
  'Shows how many qualify for the boards out of the whole field.',
  'Fewer board names than usual = a quiet, range-bound session; a full 20 on one side and few on the other = a one-way day.')
add('xr.time', 'Time axis', '09:15 to the latest minute. The last label is the time of the newest data.', 'Shows how far into the session we are.', 'Moves in the first and last hour are usually the largest.')

// ---- boards and tiles ------------------------------------------------------------------------------
add('xr.board.bull', 'Bullish board',
  'The strongest stocks by move from the open in ATRs. The biggest tiles are ranks 1–3.',
  'These are the day\'s leaders.',
  'Leaders pulling back to VWAP or an order block are classic long setups. Avoid shorting them.')
add('xr.board.bear', 'Bearish board',
  'The weakest stocks by move from the open in ATRs. The biggest tiles are ranks 1–3.',
  'These are the day\'s laggards.',
  'Laggards bouncing into resistance are short setups. Avoid buying them.')
add('xr.layout', 'Tile layout',
  '20: tiles sized by rank, like the reel. 10: fewer, bigger tiles. Grid: 20 equal tiles. List: compact rows (best on phones).',
  'Fit the boards to your screen and how much detail you want.',
  'Your choice is saved on this device.')
add('tile', 'Stock tile',
  'One stock on the board. Size = rank (bigger = stronger). Behind the text: today\'s volume at each price, green = bought, red = sold; the white tick marks the current price.',
  'Shows the leader and where today\'s volume traded.',
  'Hover for a quick chart, click for the full chart. Price near a thick volume row tends to stick there.')
add('tile.badge', 'Strength score',
  'Move from the open ÷ ATR × 10. 10 = one full average daily range.',
  'Ranks the board.',
  'Above about 10 the stock has done a normal day\'s move: chase less, wait for pullbacks.')
add('tile.badge.opt', 'Premium score',
  'Premium change from the open ÷ 10%: 10 = the premium doubled since the open.',
  'Ranks the strikes on the board.',
  'A strike that has already doubled has priced in a big move: buying it late means paying for a move that already happened.')
add('tile.pct', '% change', 'Change from yesterday\'s close.', 'The familiar number.', 'A stock can be up on the day yet below its open (weak). The board uses the move from the open.')
add('tile.ltp', 'Last price', 'The latest traded price.', 'Reference for levels on its chart.', 'Click the tile to see it against the day\'s levels.')
add('tile.ctr', 'Index points',
  'Points this stock adds to (or takes from) the index today: its weight times its move.',
  'Index views only.',
  'The top contributors decide the index direction. A heavyweight turning can move the index more than ten small stocks.')
add('tile.delta', 'Rank change',
  '▲ climbed / ▼ fell this many places since the last minute. NEW = just entered the board.',
  'Shows momentum inside the ranking.',
  'Fresh entrants climbing fast show momentum building. Leaders slipping down may be tiring.')
add('oi.LONG BUILD-UP', 'Long build-up',
  'Price up and futures open interest up (by 1% or more): new buyers are entering.',
  'Shows whether a move is backed by fresh positions.',
  'Supports the move: new longs tend to defend dips.')
add('oi.SHORT BUILD-UP', 'Short build-up',
  'Price down and futures open interest up: new sellers are entering.',
  'Shows whether a fall is backed by fresh positions.',
  'Confirms weakness: bounces often get sold.')
add('oi.SHORT COVERING', 'Short covering',
  'Price up while open interest falls: sellers are buying back to close.',
  'Separates real buying from short covering.',
  'Rallies can be sharp but often fade once the covering is done.')
add('oi.LONG UNWINDING', 'Long unwinding',
  'Price down while open interest falls: buyers are exiting.',
  'Separates real selling from longs giving up.',
  'Weakness without new shorts: the selling can dry up quickly.')

// ---- sector rotation -------------------------------------------------------------------------------
add('rot.level', 'Sectors or industries', 'Sectors: 22 broad groups. Industries: 69 finer groups.', 'Industries show rotation inside a sector (for example private vs PSU banks).', 'Use sectors for the big picture, industries to pick the exact group.')
add('rot.trail', 'Trail length', 'How many weeks of path are drawn behind each dot.', 'Short trails show the latest turn; long trails show the cycle.', 'A dot curling clockwise from Improving into Leading is the classic rotation into strength.')
add('rot.labels', 'Names on chart', 'Shows or hides the group names next to the dots.', 'Hide them when many groups overlap.', '')
add('rot.slider', 'Date slider', 'Moves the graph back week by week.', 'Replay how money rotated in the past.', 'Rotations repeat: see how long groups usually stay in each quadrant.')
add('rot.q.Leading', 'Leading quadrant',
  'Stronger than NIFTY and still gaining strength (RS-ratio > 100, RS-momentum > 100).',
  'Where the market\'s money is now.',
  'Best area for longs. Watch for the dot hooking down toward Weakening: the lead is fading.')
add('rot.q.Weakening', 'Weakening quadrant',
  'Still stronger than NIFTY, but the strength is fading (RS-ratio > 100, momentum < 100).',
  'Former leaders cooling off.',
  'Take profits on longs; groups here either re-accelerate into Leading or slide into Lagging.')
add('rot.q.Lagging', 'Lagging quadrant',
  'Weaker than NIFTY and still losing strength.',
  'Where money is leaving.',
  'Best area for shorts or avoidance. A dot turning up toward Improving is the first sign of a bottom.')
add('rot.q.Improving', 'Improving quadrant',
  'Weaker than NIFTY, but strength is picking up (RS-ratio < 100, momentum > 100).',
  'Early recovery.',
  'Early longs with tight risk; confirmation comes when it crosses into Leading.')
add('rot.head', 'Group dot', 'The group\'s current position. The tail shows its path over the chosen weeks.', 'Direction of travel matters more than position.', 'Click to pin it; hover a name in the list to find it.')
add('rot.axisx', 'RS-ratio (x)', 'Relative strength vs NIFTY, smoothed and centred on 100. Right of 100 = outperforming.', 'Measures the trend of relative performance.', '')
add('rot.axisy', 'RS-momentum (y)', 'The rate of change of the RS-ratio, centred on 100. Above 100 = relative strength is rising.', 'Leads the RS-ratio: turns show up here first.', '')
add('rot.list', 'Group list', 'Every group with its quadrant colour. Click to hide or show it on the chart.', 'Declutter the graph.', '')
add('rot.filter', 'Filter', 'Type to show only matching groups.', '', '')
add('rot.chips', 'Quadrant filter', 'Show only the groups now in the chosen quadrants. The number is how many groups are there.', 'Focus on leaders or laggards.', '')

// ---- scanner ---------------------------------------------------------------------------------------
const flag = (k: string, t: string, what: string, impact: string) => add(`flag.${k}`, t, what, 'A level many traders watch, so price often reacts there.', impact)
flag('pdh', 'Above previous-day high', 'The price is above yesterday\'s high.', 'Holding above it is strength; slipping back below it traps breakout buyers.')
flag('pdl', 'Below previous-day low', 'The price is below yesterday\'s low.', 'Holding below it is weakness; reclaiming it traps sellers and can spark a squeeze.')
flag('orbUp', 'Opening-range breakout', 'The price broke above the first 15 minutes\' high.', 'Opening-range breaks often set the day\'s direction; a quick return inside is a failed breakout.')
flag('orbDn', 'Opening-range breakdown', 'The price broke below the first 15 minutes\' low.', 'Often sets a down day; a quick return inside is a failed breakdown.')
flag('gapUp', 'Gap up 1%+', 'Opened at least 1% above yesterday\'s close.', 'Gaps that hold the first 15 minutes tend to extend; gaps that fill quickly reverse.')
flag('gapDn', 'Gap down 1%+', 'Opened at least 1% below yesterday\'s close.', 'Gap-downs that keep falling signal real selling; quick fills signal trapped shorts.')
flag('hi52', 'Near 52-week high', 'Within 1% of the 52-week high.', 'Breakouts to new highs have no overhead sellers; failures there can be sharp.')
flag('lo52', 'Near 52-week low', 'Within 1% of the 52-week low.', 'New lows mean every holder is losing; avoid catching the knife without a reversal sign.')
flag('obSup', 'At a daily bullish order block', 'The price is inside or just above a daily bullish order block.', 'A zone where big buyers stepped in before: a long area with a stop just below it.')
flag('obRes', 'At a daily bearish order block', 'The price is inside or just below a daily bearish order block.', 'A zone where big sellers stepped in before: a short area with a stop just above it.')
flag('volx', 'Volume surge 1.5×+', 'Today\'s volume so far is at least 1.5× the usual for this time of day.', 'Unusual volume shows institutions are active: moves on volume are more trustworthy.')
flag('r1', 'Above R1', 'The price is above the first floor-pivot resistance.', 'Holding above R1 is a strong-day sign; R2 is the next magnet.')
flag('s1', 'Below S1', 'The price is below the first floor-pivot support.', 'Holding below S1 is a weak-day sign; S2 is the next magnet.')
flag('nr7', 'NR7 yesterday', 'Yesterday had the narrowest range of the last 7 days.', 'Compression often comes before expansion: watch for a range break today.')
flag('inside', 'Inside day yesterday', 'Yesterday\'s range sat inside the day before\'s.', 'Another compression pattern: a break of yesterday\'s high or low often runs.')
flag('cpr', 'Narrow CPR', 'Today\'s central pivot range is unusually narrow.', 'Narrow-CPR days tend to trend; trade the breakout direction.')
add('scan.any', 'ANY mode', 'Show stocks that have any of the chosen flags.', 'A wider net.', '')
add('scan.all', 'ALL mode', 'Show only stocks that have every chosen flag.', 'Stack conditions for stronger setups, for example ORB↑ + volume surge + above PDH.', 'More conditions = fewer but cleaner candidates.')
add('scan.search', 'Search', 'Filter the table by symbol, name or sector.', '', '')
lbl('scan', 'STOCK', 'Stock', 'Symbol and sector.', '', 'Click a row for the full chart.')
lbl('scan', 'LTP', 'Last price', 'Latest traded price.', '', '')
lbl('scan', '% CHG', '% change', 'Change from yesterday\'s close.', '', '')
lbl('scan', 'STRENGTH', 'Strength', 'Move from today\'s open in ATRs (the X-Ray measure).', 'Compares stocks fairly by their usual range.', 'Above about 1 ATR the day\'s normal move is done: chase less.')
lbl('scan', 'VOL ×', 'Relative volume', 'Today\'s volume vs the 20-day average for this time of day.', 'Volume confirms moves.', 'Breakouts on 1.5× or more volume are more reliable.')
lbl('scan', 'RANGE', 'Range used', 'Today\'s high-low range in daily ATRs.', 'How much of a normal day\'s move has happened.', 'Above 1.0 the stock is stretched; new entries carry more risk.')
lbl('scan', 'TREND', 'Daily trend', 'From the 20- and 50-day averages: up, down or mixed.', 'Trade in the direction of the higher timeframe.', 'Intraday longs work better in daily uptrends.')
lbl('scan', 'OI', 'OI tag', 'Today\'s futures price and open-interest change: long build-up, short build-up, short covering or long unwinding.', 'Shows who is behind the move.', 'Build-ups (new positions) back a move more than covering or unwinding.')
lbl('scan', 'NEXT ABOVE', 'Next level above', 'The nearest key level above the price and how far it is.', 'A likely target for longs and a hurdle.', 'Little room to the next level = poor reward for a long.')
lbl('scan', 'NEXT BELOW', 'Next level below', 'The nearest key level below the price and how far it is.', 'A likely support and stop area.', 'Far from support = a wide stop: size down.')
lbl('scan', 'FLAGS', 'Flags', 'Every condition the stock meets right now.', 'More flags in one direction = more confluence.', 'Hover a flag for its meaning.')

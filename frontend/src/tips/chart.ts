import { add, alias, lbl } from '../tipcore'

// ---- full chart: header and facts -------------------------------------------------------------------
add('cm.kind', 'Instrument', 'STOCK, INDEX, or the option type: CE (call, gains when the index rises) or PE (put, gains when it falls).', '', '')
add('cm.price', 'Last price', 'Latest price and change versus the previous close.', '', '')
add('cm.res', 'Timeframe',
  'Candle size: 1, 5, 15 minutes, 1 hour, or 1 day (keys 1–5).',
  'Higher timeframes show the levels that matter; lower timeframes time the entry.',
  'Mark levels on 15m / 1h / 1D, then enter on 1m / 5m when price reacts at them.')
add('cm.panel', 'Trade panel', 'Shows or hides the panel with the checklist, nearest levels, position sizing and your lines.', '', '')
add('cm.max', 'Full screen', 'Make the chart fill the window.', '', '')
lbl('chartmeta', 'OPEN', 'Open', 'Today\'s first traded price.', 'The X-Ray measures strength from here.', 'Above the open = buyers in control today.')
lbl('chartmeta', 'HIGH', 'Day high', 'Highest price today.', '', 'A break above it with volume extends the move.')
lbl('chartmeta', 'LOW', 'Day low', 'Lowest price today.', '', 'A break below it extends the fall.')
lbl('chartmeta', 'PREV CLOSE', 'Previous close', 'Yesterday\'s closing price.', 'The line between an up day and a down day.', '')
lbl('chartmeta', 'ATR', 'ATR (14 days)',
  'Average true range: the typical daily high-to-low move over 14 days.',
  'The yardstick for stops and for how stretched a move is.',
  'A stop tighter than about 0.3 ATR gets hit by noise; a day that has moved 1 ATR has done its normal work.')
lbl('chartmeta', 'LOT', 'Lot size', 'Units in one F&O contract. Quantity must be a multiple of it.', '', 'One lot\'s risk = lot × (entry − stop). Check it fits your risk budget.')
lbl('chartmeta', 'EXPIRY', 'Expiry', 'The date this option contract settles.', 'Time decay speeds up in the last days.', 'Buying near expiry needs a fast move; selling near expiry carries sharp gamma risk.')
lbl('chartmeta', 'SPOT', 'Spot', 'The index level this option is priced from.', '', '')
lbl('chartmeta', 'OI', 'Open interest', 'Contracts open in this strike; in brackets, today\'s change.', 'Rising OI = new positions; falling OI = positions closing.', 'Big call OI above the index acts as resistance, big put OI below as support.')
lbl('chartmeta', 'IV', 'Implied volatility',
  'The yearly move the option price is pricing in, %.',
  'Shows whether options are cheap or expensive.',
  'High IV favours sellers (premium shrinks if IV falls); low IV favours buyers.')
lbl('chartmeta', 'DELTA', 'Delta',
  'How much the premium moves for a 1-point index move (0 to 1 for calls, 0 to −1 for puts). Also roughly the chance of expiring in the money.',
  '', 'A 0.5 delta option moves ₹0.5 per index point; deep OTM options barely move.')
lbl('chartmeta', 'THETA', 'Theta', 'Premium lost per day from time decay, all else equal.', 'The cost of holding a bought option.', 'Buyers need the move to beat theta; sellers earn it.')
lbl('chartmeta', 'BID ASK', 'Bid · ask', 'Best buy and sell quotes now.', 'A wide gap means costly entries and exits.', 'Use limit orders when the spread is wide.')
lbl('chartmeta', 'VOLUME', 'Volume', 'Contracts traded today.', 'Liquidity.', 'Avoid strikes with thin volume: fills are poor.')

// ---- toolbar ----------------------------------------------------------------------------------------
add('tb.ob', 'Order blocks (OB)',
  'The last opposite candle before a strong move that broke market structure. Big players often left unfilled orders there.',
  'Price often returns to these zones and reacts.',
  'Bullish OB = long zone, stop just below. Bearish OB = short zone, stop just above. Fresh blocks are stronger than tested ones.')
add('tb.fvg', 'Fair-value gaps (FVG)',
  'Three-candle gaps where price moved so fast that candles 1 and 3 do not overlap.',
  'Price tends to come back and fill the gap.',
  'Unfilled gaps act as support (bullish) or resistance (bearish) on the way back.')
add('tb.liq', 'Liquidity (LIQ)',
  'Equal highs or lows where stop-losses cluster ($$), and the sweeps that ran them.',
  'Large players push price into these pools to fill big orders.',
  'Expect price to be drawn toward them. A sweep that snaps back often marks a reversal.')
add('tb.bos', 'Market structure (BOS / CHoCH)',
  'Break of structure (trend continues), change of character (first break against the trend), and swing labels HH HL LH LL.',
  'Defines the trend objectively.',
  'Trade in the direction of the last BOS. A CHoCH is an early warning; wait for a BOS the other way to confirm.')
add('tb.sr', 'Support / resistance zones', 'Price areas that reversed price several times (×N).', 'Classic reaction zones.', 'More touches = more watched. Each test also uses up orders, so a fourth test often breaks.')
add('tb.lvl', 'Key levels',
  'Previous day high / low / close, previous week high / low, opening range and 52-week high / low.',
  'The levels most traders and algos watch.',
  'Breaks that hold are momentum signals; quick failures trap traders and reverse.')
add('tb.piv', 'Pivots and CPR',
  'Floor pivots (P, R1–R3, S1–S3) and the central pivot range from yesterday\'s high, low and close.',
  'A day-trading map used across Indian markets.',
  'Price above the CPR = bullish bias for the day. A narrow CPR often comes before a trending day.')
add('tb.oi', 'Option levels (OI)',
  'For NIFTY and SENSEX: call wall, put wall, max pain and the expected move priced by the ATM straddle.',
  'Option writers defend these levels.',
  'The walls often cap intraday moves until they break; a break forces writers to cover and can accelerate the move.')
add('tb.vp', 'Volume profile (VP)',
  'Volume traded at each price: POC (most traded price) and the value area (70% of volume).',
  'Shows where the market accepted price.',
  'Price tends to rotate inside the value area; leaving it on volume starts trends. The POC acts as a magnet.')
add('tb.vwap', 'VWAP and bands',
  'Volume-weighted average price since 09:15 with ±1σ and ±2σ bands.',
  'The day\'s fair price; institutions measure their fills against it.',
  'Above VWAP buyers are in control. Pullbacks to VWAP are trend entries; ±2σ is stretched.')
add('tb.ema', 'Moving averages (EMA)', 'Exponential averages: 9 (yellow), 21 (orange), 50 (cyan), 200 (violet).', 'Show trend direction and dynamic support.', 'Stacked 9 > 21 > 50 = clean uptrend. Price under the 200 = longer-term weakness.')
add('tb.bb', 'Bollinger bands', '20-bar average ±2 standard deviations.', 'Show volatility squeezes and stretches.', 'A tight squeeze often precedes a big move. In trends, price can ride the band: a touch is not a reversal signal by itself.')
add('tb.st', 'SuperTrend', 'A trailing stop 3 ATRs (10 bars) from price that flips with the trend.', 'A simple trend filter and trailing stop.', 'Stay long while it is green under price; a flip to red is an exit or reverse signal.')
add('tb.vol', 'Volume bars', 'Volume per candle; bright bars are at least 2× the 20-bar average.', 'Volume confirms breakouts.', 'A breakout on a bright bar is more reliable than one on thin volume.')
add('tb.pane.none', 'No lower pane', 'Hide the indicator pane.', '', '')
add('tb.pane.rsi', 'RSI pane', 'RSI 14: momentum on a 0–100 scale with 30 / 70 bands.', 'Shows overbought / oversold and divergence.', 'Above 70 or below 30 is stretched, but strong trends stay there. Price making a new high while RSI does not = fading momentum.')
add('tb.pane.macd', 'MACD pane', 'MACD 12 26 9: the gap between two EMAs, its signal line and histogram.', 'Shows momentum turns.', 'MACD crossing above its signal = momentum turning up; shrinking bars = the move is tiring.')
add('tb.line', 'Draw a line', 'Click on the chart to place a horizontal line. Saved for this symbol on this device.', 'Mark your own levels.', 'Turn a line into an alert from the panel.')
add('tb.alert', 'Set an alert', 'Click a price on the chart to set an alert there.', 'Wait for the level instead of watching.', 'Alerts fire within about 10 seconds of a cross.')
add('tb.pos', 'Plan a position', 'Click on the chart to set your entry, then the stop and target in the panel.', 'Shows risk, reward and size before you trade.', 'Paper planning only: the app places no orders.')

// ---- chart objects (hover on the canvas) ------------------------------------------------------------
add('cv.ob.bull', 'Bullish order block',
  'The last down candle before a strong up move that broke structure: buyers absorbed selling here.',
  'Price often returns to it and bounces.',
  'A long zone: enter on a reaction inside it, stop just below. A close through it cancels it. Fresh = untouched; tested = already hit once (weaker).')
add('cv.ob.bear', 'Bearish order block',
  'The last up candle before a strong down move that broke structure: sellers absorbed buying here.',
  'Price often returns to it and turns down.',
  'A short zone: enter on a rejection inside it, stop just above. A close through it cancels it.')
add('cv.fvg.bull', 'Bullish fair-value gap',
  'Price rose so fast that candle 1\'s high and candle 3\'s low did not overlap, leaving a gap. ½ = partly filled.',
  'Gaps tend to be revisited.',
  'Acts as support on a pullback. A full fill and close below weakens the up-move.')
add('cv.fvg.bear', 'Bearish fair-value gap',
  'Price fell so fast that candle 1\'s low and candle 3\'s high did not overlap. ½ = partly filled.',
  'Gaps tend to be revisited.',
  'Acts as resistance on a bounce.')
add('cv.liq.buy', 'Buy-side liquidity (BSL $$)',
  'Equal or clustered highs where shorts keep their stops and breakout traders keep buy orders. ×N = touches.',
  'Large players drive price into these pools to fill size.',
  'Expect price to be drawn up to it. A spike above that closes back below (a sweep) often reverses down.')
add('cv.liq.sell', 'Sell-side liquidity (SSL $$)',
  'Equal or clustered lows where longs keep their stops. ×N = touches.',
  'Large players drive price into these pools to fill size.',
  'Expect price to be drawn down to it. A spike below that closes back above often reverses up.')
add('cv.sweep.buy', 'Sweep of highs',
  'Price poked above buy-side liquidity, then closed back below.',
  'Breakout buyers got trapped and shorts\' stops were run.',
  'Leans bearish: watch for a bearish CHoCH or order block to short.')
add('cv.sweep.sell', 'Sweep of lows',
  'Price poked below sell-side liquidity, then closed back above.',
  'Sellers got trapped and longs\' stops were run.',
  'Leans bullish: watch for a bullish CHoCH or order block to buy.')
add('cv.bos.up', 'Break of structure (up)', 'Price closed above the last swing high: the uptrend continues.', 'Confirms who is in control.', 'Look for longs on pullbacks into the order block or gap that caused the break.')
add('cv.bos.down', 'Break of structure (down)', 'Price closed below the last swing low: the downtrend continues.', 'Confirms who is in control.', 'Look for shorts on bounces into the order block or gap that caused the break.')
add('cv.choch.up', 'Change of character (up)', 'The first break above a swing high after a downtrend.', 'An early sign the trend may be turning up.', 'Do not short into it. A following bullish BOS confirms the turn.')
add('cv.choch.down', 'Change of character (down)', 'The first break below a swing low after an uptrend.', 'An early sign the trend may be turning down.', 'Tighten long stops. A following bearish BOS confirms the turn.')
add('cv.swing', 'Swing labels', 'HH higher high, HL higher low (uptrend); LH lower high, LL lower low (downtrend).', 'The skeleton of the trend.', 'Long stops go below the last HL; short stops above the last LH.')
add('cv.sr', 'Support / resistance zone', 'An area where price turned several times (×N touches).', 'Many traders watch it.', 'Expect a reaction; a clean break with volume often runs to the next zone.')
add('cv.pdh', 'Previous day high (PDH)', 'Yesterday\'s high.', 'The most watched intraday level.', 'Breaking and holding above it shows strength; a rejection shows sellers.')
add('cv.pdl', 'Previous day low (PDL)', 'Yesterday\'s low.', 'The most watched intraday support.', 'Breaking and holding below shows weakness; reclaiming it traps sellers.')
add('cv.pdc', 'Previous day close (PDC)', 'Yesterday\'s close.', 'Separates an up day from a down day.', 'Gaps often fill back to it.')
add('cv.pwh', 'Previous week high (PWH)', 'Last week\'s high.', 'A swing-trading level.', 'A weekly breakout above it is a strong higher-timeframe signal.')
add('cv.pwl', 'Previous week low (PWL)', 'Last week\'s low.', 'A swing-trading level.', 'Losing it shifts the weekly picture to bearish.')
add('cv.w52h', '52-week high', 'Highest price in a year.', 'Every holder is in profit above it: no overhead supply.', 'Breakouts to new highs can trend for weeks; failures there are sharp.')
add('cv.w52l', '52-week low', 'Lowest price in a year.', 'Every holder is losing below it.', 'Avoid catching falling knives; wait for a reversal sign.')
add('cv.orh', 'Opening range high (ORH)', 'Highest price of the first 15 minutes.', 'The opening range sets the day\'s early battle line.', 'A break above often starts the day\'s trend; a fast return inside is a failed breakout.')
add('cv.orl', 'Opening range low (ORL)', 'Lowest price of the first 15 minutes.', 'The opening range sets the day\'s early battle line.', 'A break below often starts a down day.')
add('cv.piv', 'Pivot (P)', 'Yesterday\'s (high + low + close) ÷ 3.', 'The day\'s balance point.', 'Above P = bullish bias, below = bearish.')
add('cv.r', 'Resistance pivot (R1–R3)', 'Floor-pivot resistance levels from yesterday\'s range.', 'Common intraday targets and turning points.', 'R1 is the usual first target for longs; holding above R1 signals a strong day.')
add('cv.s', 'Support pivot (S1–S3)', 'Floor-pivot support levels from yesterday\'s range.', 'Common intraday targets and turning points.', 'S1 is the usual first target for shorts; holding below S1 signals a weak day.')
add('cv.cpr', 'Central pivot range (CPR)',
  'The band between the top and bottom central pivots, from yesterday\'s high, low and close.',
  'Shows the day\'s likely character.',
  'Narrow CPR → a trending day is likely; wide CPR → a range day. Price above the CPR = bullish bias.')
add('cv.callwall', 'Call wall', 'The strike above the index with the most call open interest.', 'Call writers defend it: they lose if the index goes above.', 'Acts as a ceiling. A break above can force covering and speed the rally.')
add('cv.putwall', 'Put wall', 'The strike below the index with the most put open interest.', 'Put writers defend it: they lose if the index goes below.', 'Acts as a floor. A break below can force covering and speed the fall.')
add('cv.maxpain', 'Max pain', 'The expiry price at which option buyers in total lose the most.', 'Prices often drift toward it into expiry.', 'A tendency, not a magnet: strong trends ignore it.')
add('cv.em', 'Expected move', 'The ATM straddle price added to and taken from the index: the range the options market prices to expiry.', 'The market\'s own forecast of movement.', 'Moves beyond it are unusual. Option sellers usually place strikes outside it.')
add('cv.poc', 'Point of control (POC)', 'The price where the most volume traded.', 'The fairest price of the period.', 'Acts as a magnet and as support or resistance.')
add('cv.vah', 'Value area high (VAH)', 'Top of the range holding 70% of the volume.', '', 'Acceptance above it starts an up-move; rejection sends price back into value.')
add('cv.val', 'Value area low (VAL)', 'Bottom of the range holding 70% of the volume.', '', 'Acceptance below it starts a down-move; rejection sends price back into value.')
add('cv.vwap', 'VWAP', 'Volume-weighted average price since 09:15: the average price everyone paid today.', 'Institutions benchmark against it.', 'Above VWAP buyers lead; below, sellers. First pullbacks to VWAP in a trend are popular entries.')
add('cv.vwapband', 'VWAP band (±2σ)', 'Two standard deviations from VWAP.', 'Shows how stretched price is.', 'Price at ±2σ is extended: a poor place to chase, a common place to take profit.')
add('cv.ema9', 'EMA 9', 'Fast exponential average.', 'Tracks short-term momentum.', 'Strong trends pull back only to the 9.')
add('cv.ema21', 'EMA 21', 'Exponential average of 21 bars.', 'The usual pullback line in a healthy trend.', 'Holding above it keeps the trend intact.')
add('cv.ema50', 'EMA 50', 'Exponential average of 50 bars.', 'Medium-term trend.', 'A break of the 50 often ends the swing.')
add('cv.ema200', 'EMA 200', 'Exponential average of 200 bars.', 'The long-term trend filter.', 'Above it favour longs, below it shorts.')
add('cv.bb', 'Bollinger band', 'A 20-bar average ±2 standard deviations.', 'Measures volatility.', 'Narrowing bands warn of a coming expansion.')
add('cv.st', 'SuperTrend', 'An ATR trailing stop: green under price in an uptrend, red above in a downtrend.', 'A ready-made trailing stop.', 'A flip of colour is a trend change.')
add('cv.candle', 'Candle',
  'One period of price: the body runs from open to close (green = closed higher, red = lower); the thin wicks reach the high and low.',
  'Candles show who won each period and how hard the other side pushed back.',
  'Long wicks at a level = rejection there. Big bodies through a level = acceptance and often continuation.')
add('cv.prevclose', 'Previous close', 'Yesterday\'s closing price.', '', '')
add('cv.vol', 'Volume', 'Volume per candle. Bright bars are at least 2× the 20-bar average.', 'Confirms breakouts and climaxes.', 'High volume at a level with a long wick often marks a turn.')
add('cv.rsi', 'RSI 14', 'Momentum from 0 to 100. Above 70 overbought, below 30 oversold.', 'Shows momentum and divergence.', 'In trends RSI stays extreme; divergence against price warns of exhaustion.')
add('cv.macd', 'MACD 12 26 9', 'Blue: fast minus slow EMA. Orange: its 9-bar signal. Bars: the gap between them.', 'Momentum direction and turns.', 'A cross above the signal = momentum turning up; below = turning down.')
add('cv.last', 'Last price', 'The latest price; green if above the previous close, red if below.', '', '')
add('cv.myline', 'Your line', 'A line you drew. Saved for this symbol on this device.', '', 'Turn it into an alert from the panel.')
add('cv.alert', 'Your alert', 'Fires when the price crosses this level.', '', 'Checked about every 10 seconds.')
add('cv.entry', 'Entry', 'Your planned entry price.', '', 'Size the trade so the stop risks only your chosen % of capital.')
add('cv.stop', 'Stop', 'Where the trade is wrong and you exit. The label shows the risk in points and %.', '', 'Place it beyond a level (swing, order block), not at a round number.')
add('cv.target', 'Target', 'Your planned exit for profit. R = reward ÷ risk.', '', 'Aim for at least 1.5–2R so a minority of winners still pays.')
add('cv.readout', 'Candle readout', 'Open, high, low, close, change, volume vs average, and indicator values at the candle under the mouse.', '', '')
add('cv.axis', 'Price axis', 'Scroll to zoom, drag to pan, double-click to reset, Shift+drag to measure a move.', '', '')
alias('cv.r1', 'cv.r')
alias('cv.s1', 'cv.s')

// ---- trade panel ------------------------------------------------------------------------------------
add('cs.read', 'READ: rule checklist',
  'Each row checks one fact (structure, VWAP, EMAs, SuperTrend, MACD, RSI, volume, ranges, option data).',
  'Turns the chart into plain statements.',
  'A rule checklist, not a forecast. Most rows agreeing = a cleaner trend; a split = range or transition.')
add('cs.conf', 'Agreement bar', 'How many trend checks are bullish vs bearish.', '', 'Trade with the majority; size down when it is close.')
add('cs.Structure', 'Structure', 'Trend from swing points: higher highs and lows = up, lower = down.', 'The backbone of price action.', 'Trade with the structure; counter-trend trades need a CHoCH first.')
add('cs.BOS', 'Last break of structure', 'The latest break of a swing point in the trend direction, with time and price.', '', 'The order block behind it is the next pullback zone.')
add('cs.CHoCH', 'Last change of character', 'The latest break against the previous trend.', '', 'An early reversal warning: wait for confirmation.')
add('cs.VWAP', 'VWAP', 'Price vs VWAP and the distance in %.', '', 'Far above VWAP = stretched for new longs; just above = healthy.')
add('cs.EMA 21', 'EMA 21 and the stack', 'Price vs the 21 EMA, and whether 9 > 21 > 50 (bullish stack) or the reverse.', '', 'A full stack in one direction is a clean trend.')
add('cs.EMA 21 / 50', 'EMA 21 vs 50', 'Whether the 21 is above the 50.', '', 'A cross is a medium-term trend change.')
add('cs.EMA 200', 'EMA 200', 'Price vs the 200 EMA.', '', 'Long-term filter: above favours longs.')
add('cs.SuperTrend', 'SuperTrend', 'Direction and the trailing level.', '', 'Use the trail as a stop for open trades.')
add('cs.MACD', 'MACD', 'MACD vs its signal, and whether it just crossed.', '', 'A fresh cross in the trend direction supports entries.')
add('cs.RSI 14', 'RSI 14', 'Momentum reading; 70 / 30 marked as overbought / oversold.', '', 'Do not short just because RSI is high in an uptrend.')
add('cs.Volume', 'Volume', 'The last candle\'s volume vs the 20-bar average.', '', 'Moves on 1.5× or more volume carry more weight.')
add('cs.ATR', 'ATR (this timeframe)', 'Average range of one candle on this timeframe.', 'Sizes stops for this timeframe.', 'Stops inside one ATR are noise-prone.')
add('cs.Day range', 'Day range used', 'Today\'s high-low as a % of the daily ATR.', 'How much of a normal day\'s move is done.', 'Above 100% the day is extended: chasing is riskier.')
add('cs.CPR width', 'CPR width', 'Width of today\'s central pivot range as % of price.', '', 'Narrow (< 0.25%) often trends; wide (> 0.75%) often ranges.')
add('cs.Yesterday', 'Yesterday\'s pattern', 'NR7 (narrowest range in 7 days) or inside day.', '', 'Compression often precedes a range expansion today.')
add('cs.IV', 'Implied volatility', 'This option\'s IV.', '', 'High IV = rich premium; buyers need a bigger move.')
add('cs.Delta', 'Delta', 'Premium change per 1-point index move.', '', '')
add('cs.Theta / day', 'Theta per day', 'Premium lost per day to time decay, and per lot.', '', 'The daily cost of holding a bought option.')
add('cs.PCR', 'PCR (OI)', 'Put OI ÷ call OI for the nearest expiry.', '', 'Above 1.2 = put writing (support); below 0.8 = call writing (cap).')
add('cs.Max pain', 'Max pain', 'The expiry price where option buyers lose most, and its distance from now.', '', 'Prices often drift toward it into expiry.')
add('cs.Expected move', 'Expected move', 'The range the ATM straddle prices to expiry.', '', 'Beyond it is unusual.')
add('cs.levels', 'NEAREST LEVELS',
  'Every level on the chart merged into one list, nearest above and below, with the distance. ×N = several levels at one price (confluence).',
  'Shows the room to move and where stops belong.',
  'Click a level to use it as the stop or target; ⏰ sets an alert. Confluence levels react more often.')
add('cs.ltp', 'Last price', 'Where the price is now, between the levels above and below.', '', '')
add('cs.pos', 'POSITION SIZE',
  'Risk-based sizing: the quantity that loses only your Risk % of capital if the stop is hit.',
  'Size, not entry, decides whether one bad trade hurts.',
  'Keep risk per trade small (0.5–1%) so a losing streak cannot sink the account.')
add('pos.side', 'Long or short', 'Long profits if price rises, short if it falls.', '', '')
add('pos.capital', 'Capital', 'The trading capital the risk % is taken from. Saved on this device.', '', '')
add('pos.risk', 'Risk %', 'The share of capital you accept to lose if the stop is hit.', '', 'Professionals usually risk 0.5–1% per trade.')
add('pos.entry', 'Entry', 'Your planned entry. LTP fills the last price; ⌖ picks it on the chart.', '', '')
add('pos.stop', 'Stop', 'Where the idea is wrong. ATR: one ATR away. SWING: just beyond the nearest swing. ⌖ picks on the chart.', '', 'Put stops beyond structure, not at round numbers.')
add('pos.target', 'Target', 'Planned profit exit. 2R: twice the risk. LEVEL: the next level in the trade\'s direction.', '', 'If the next level is closer than 1.5R, the trade is often not worth it.')
add('pos.show', 'Show on chart', 'Draws the entry, stop and target boxes on the chart.', '', '')
lbl('pos', 'Risk budget', 'Risk budget', 'Capital × risk %: the most this trade may lose.', '', '')
lbl('pos', 'Risk / unit', 'Risk per unit', 'Entry − stop, per share or unit, and as % of price.', '', 'Wider stops mean smaller size for the same risk.')
lbl('pos', 'Quantity', 'Quantity', 'Units (and lots) so that a stop-out loses about the risk budget.', '', 'Rounded down to whole lots.')
lbl('pos', 'Max loss', 'Max loss', 'What you lose if the stop is hit (before slippage and charges).', '', 'Gaps can jump past a stop: real losses can be larger.')
lbl('pos', 'Reward', 'Reward', 'Profit at the target, and the reward-to-risk ratio (R).', '', 'At 2R you can be wrong two times in three and still break even.')
lbl('pos', 'Value', 'Position value', 'Quantity × entry, and its share of capital.', '', 'F&O needs only margin, so the value can exceed the capital: leverage cuts both ways.')
add('cs.mine', 'MY LINES & ALERTS', 'Your own lines and alerts for this symbol.', '', 'Lines are saved on this device; alerts are kept by the app.')

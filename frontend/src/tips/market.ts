import { add, lbl } from '../tipcore'

// ---- top chips --------------------------------------------------------------------------------------
add('mkt.idx', 'Index', 'Last value and change. Hover for a quick chart, click for the full chart.', '', '')
lbl('mkttop', 'GIFT NIFTY', 'GIFT Nifty',
  'NIFTY futures traded at GIFT City almost round the clock; the points show the gap it implies for NIFTY.',
  'The best early hint of where NIFTY will open.',
  'A big gap implied before 09:15 often sets the morning; gaps against the overnight trend tend to fill.')
lbl('mkttop', 'FII DII', 'FII · DII cash flows',
  'Net buying (+) or selling (−) in the cash market by foreign (FII) and domestic (DII) institutions, ₹ crore, latest day.',
  'The two biggest pools of money in Indian stocks.',
  'Sustained FII selling weighs on the index; DIIs often buy the dips. One day is noise, a run of days is a trend.')
add('ai.chip', 'AI status', 'Whether the Claude AI features are ready, need a key, or hit the daily budget.', 'The AI tags news, writes briefs and explains paper trades.', 'Without a key the app still works; the AI parts stay empty.')

// ---- panels -----------------------------------------------------------------------------------------
add('mkt.bias', 'MARKET BIAS',
  'A weighted sum of outside drivers that push Indian stocks, from −1 (bearish) to +1 (bullish).',
  'Context the charts cannot show.',
  'Strong readings (beyond about ±0.4) warn against fighting the tide. Event risk listed here means smaller size.')
add('mkt.risk', 'Event risk', 'Big scheduled events today or tomorrow (central banks, inflation, expiries).', 'Volatility spikes around them.', 'Reduce size or wait until the event passes.')
const drv = (k: string, t: string, what: string, impact: string) => add(`drv.${k}`, t, what, 'One input to the market bias; the bar shows how hard it pushes and in which direction.', impact)
drv('gift', 'GIFT Nifty', 'Change of NIFTY futures at GIFT City versus NIFTY\'s last close.', 'The strongest pre-open hint for the opening gap.')
drv('usfut', 'US futures (S&P 500)', 'Overnight change of S&P 500 futures.', 'Shows global risk mood while India trades.')
drv('usclose', 'Wall Street close', 'The last US session\'s change.', 'Sets the tone for Asia and India the next morning.')
drv('asia', 'Asian markets', 'Average change of Nikkei, Hang Seng, Kospi and Shanghai.', 'They trade alongside India\'s morning and often move together.')
drv('crude', 'Brent crude', 'Change in Brent oil. India imports most of its oil, so higher oil is bad for India.', 'A crude spike hurts oil marketers, paints and airlines; helps upstream oil producers.')
drv('inr', 'USD/INR', 'Change in the dollar-rupee rate. A higher number = weaker rupee.', 'A weak rupee pushes FIIs to sell; helps IT and pharma exporters.')
drv('us10y', 'US 10-year yield', 'Change in the US 10-year bond yield, basis points.', 'Rising US yields pull foreign money out of emerging markets like India.')
drv('dxy', 'Dollar index', 'The dollar against major currencies.', 'A strong dollar is usually bad for emerging markets.')
drv('vix', 'India VIX', 'The fear gauge and its change today.', 'Rising VIX usually comes with falling prices and pricier options.')
drv('pcr', 'NIFTY put-call ratio', 'Put OI ÷ call OI for NIFTY.', 'High PCR = put writers support the market; very high can mean crowding.')
drv('fii', 'FII cash (last day)', 'Foreign institutions\' net cash-market buying or selling on the last reported day.', 'Large FII selling days pressure index heavyweights.')
drv('fii5', 'FII cash (last days)', 'Total FII flow over the last few sessions.', 'The trend of foreign money matters more than any single day.')
drv('dii', 'DII cash', 'Domestic institutions\' net cash buying.', 'DIIs (mutual funds, insurers) often absorb FII selling, cushioning falls.')
drv('fiifut', 'FII index futures long %', 'Share of FII index-futures positions that are long.', 'Very low (below about 25%) means FIIs are heavily short: rallies can turn into short covering.')
drv('news', 'News mood (6 hours)', 'Average impact score of the last 6 hours of headlines.', 'Clusters of bad news move markets more than single headlines.')
drv('breadth', 'F&O breadth', 'Rising vs falling F&O stocks right now.', 'Confirms whether outside pushes are showing up in prices.')
add('mkt.model', 'ML MODEL',
  'A logistic-regression model trained on 5 years of daily data (trend, RSI, volatility, VIX, S&P 500, crude, rupee, yields, dollar) and tested month by month on data it had not seen.',
  'A second opinion that is honest about its accuracy.',
  'It only counts in the option views when its tested accuracy beats the simple baseline. Greyed rows have no edge: ignore them.')
add('mm.row', 'Probability of an up close',
  'The model\'s chance that the index closes higher after this horizon. Below it: accuracy on unseen data vs the baseline of always guessing the most common outcome.',
  '', 'Probabilities near 50% are coin flips. Hover to see which inputs pushed the number.')
add('mkt.aitrader', 'AI PAPER TRADER',
  'Paper trades opened when the combined score (rules, model, drivers, news) passes its threshold. No real orders.',
  'Tests whether blending all inputs beats the rules alone.',
  'Compare its record with the rule ideas in the journal before trusting either.')
lbl('aitr', 'DATE', 'Date', 'When the paper trade opened.', '', '')
lbl('aitr', 'INDEX', 'Index', 'NIFTY or SENSEX.', '', '')
lbl('aitr', 'OPTION', 'Option', 'The contract bought or sold.', '', '')
lbl('aitr', 'ENTRY', 'Entry', 'Premium at entry.', '', '')
lbl('aitr', 'STATUS', 'Status', 'open, target, stop-loss, time exit, expiry or view changed.', '', '')
lbl('aitr', 'P&L', 'P&L', 'Per 1 lot, before charges.', '', '')
add('mkt.global', 'GLOBAL MARKETS', 'Prices and changes of the world markets that move India, with a small intraday chart.', 'India rarely moves alone.', 'Red rows with "up is bad" (crude, dollar, yields) are rising pressures on Indian stocks.')
add('glb.US futures', 'US futures', 'S&P 500 and Nasdaq futures, trading overnight.', 'Live global risk mood during Indian hours.', '')
add('glb.US close', 'US close', 'Last session of the main US indices.', 'Sets the next morning\'s tone in Asia.', '')
add('glb.Asia', 'Asia', 'Japan, Hong Kong, Korea and China.', 'Trade alongside India\'s morning.', '')
add('glb.Europe', 'Europe', 'Germany and the UK; open from India\'s afternoon.', 'Can shift India\'s last two hours.', '')
add('glb.Commodities', 'Commodities', 'Brent and WTI crude, gold.', 'Crude is India\'s biggest import; gold signals fear.', 'Rising crude hurts India; rising gold often means risk-off.')
add('glb.Currency & yields', 'Currency & yields', 'USD/INR, the dollar index and the US 10-year yield.', 'Drive foreign flows into India.', 'All three rising together is the worst mix for Indian stocks.')
add('mkt.flows', 'FII / DII FLOWS', 'Daily net cash-market flows of foreign and domestic institutions, ₹ crore (NSE provisional).', 'Who is buying and selling Indian stocks.', 'Watch the run of days, not one print.')
lbl('flows', 'DATE', 'Date', 'Trading day.', '', '')
lbl('flows', 'FII', 'FII', 'Foreign institutions\' net buy (+) or sell (−), ₹ crore.', '', '')
lbl('flows', 'DII', 'DII', 'Domestic institutions\' net buy (+) or sell (−), ₹ crore.', '', '')
add('mkt.who', 'WHO HOLDS WHAT', 'NSE participant-wise open interest in index futures and options: how FIIs and retail clients are positioned.', 'Positioning shows who is trapped if the market moves.', 'FIIs heavily short futures while clients are long is a classic set-up for further falls, or for a sharp short-covering rally.')
lbl('who', 'DATE', 'Date', 'Trading day.', '', '')
lbl('who', 'FII FUT LONG', 'FII futures long %', 'Share of FII index-futures positions that are long.', '', 'Below about 25% = deeply short; above 60% = heavily long.')
lbl('who', 'FII FUT NET', 'FII futures net', 'Long minus short index-futures contracts held by FIIs.', '', '')
lbl('who', 'FII PUT NET', 'FII puts net', 'Net index puts held by FIIs: positive = they bought protection.', '', 'Rising protection buying = FIIs are nervous.')
lbl('who', 'CLIENT LONG', 'Clients long %', 'Share of retail clients\' index-futures positions that are long.', '', 'Clients are often on the wrong side at turning points.')
add('mkt.events', 'EVENTS', 'Scheduled events for the next 3 weeks (IST): central banks, inflation, results, expiries, holidays.', 'Volatility clusters around events.', 'Red edge = high impact. Size down before them, or wait for the reaction.')
add('mkt.brief', 'AI BRIEF', 'Claude\'s pre-market, mid-day and post-market read of the whole data snapshot: stance, drivers, levels, risks, a paper-trade plan.', 'A plain-language summary of everything on the screen.', 'A second opinion, not advice. Check that the signals agree before acting.')
lbl('brief', 'DRIVERS', 'Drivers', 'The main forces the AI sees.', '', '')
lbl('brief', 'IN FOCUS', 'In focus', 'Stocks, sectors or events to watch.', '', '')
lbl('brief', 'RISKS', 'Risks', 'What could go wrong with the stance.', '', '')
lbl('brief', 'DO THE SIGNALS AGREE?', 'Signal agreement', 'Whether the rules, the model and the drivers point the same way.', '', 'Disagreement = lower conviction, smaller size.')
lbl('brief', 'PAPER-TRADE PLAN', 'Paper-trade plan', 'How the AI would paper-trade it. No real orders are placed.', '', '')
lbl('brief', 'NIFTY', 'NIFTY levels', 'Support and resistance the AI picked for NIFTY.', '', '')
lbl('brief', 'SENSEX', 'SENSEX levels', 'Support and resistance the AI picked for SENSEX.', '', '')
add('mkt.news', 'NEWS', 'Headlines from market news feeds, tagged by impact on Indian stocks (−2 to +2) and by the stocks named.', 'News moves stocks before charts show it.', 'Filter to high impact. Click a stock tag for its chart; click a headline to read it at the source.')
add('news.imp', 'Impact score', '−2 strongly negative to +2 strongly positive for the stocks or market named (keyword rules, or Claude when a key is set).', '', 'Big scores on index heavyweights can move the whole index.')
add('news.sym', 'Stock named in the news', 'Hover for its quick chart, click for the full chart.', '', 'Check whether the price has already reacted.')
add('news.filter', 'News filter', 'All headlines, only market-wide news, only stock or sector news, or only the big-impact ones.', '', 'Before the open, read the big-impact filter first.')

// ---- alerts, settings, layout -----------------------------------------------------------------------
add('mkt.time', 'Page time', 'Time of the latest market data on this page (IST). The green dot means the market is open.', '', '')
add('mm.retrain', 'Retrain the model', 'Re-fits the model on the latest 5 years of daily data and re-tests it (about 20 seconds).', 'The model also retrains itself every day; use this after a big market change.', '')
add('mkt.event', 'Scheduled event',
  'A data release or meeting with a known time: central banks, inflation, jobs, GDP, results. High-impact events are marked.',
  'Big scheduled news causes gaps and volatility spikes.',
  'Option premiums (IV) rise before big events and drop right after. Avoid buying options just before a release unless you expect a large move.')
add('brief.stance', 'AI stance',
  'Claude\'s overall read (bullish / bearish / neutral) after reading every number and headline on this page, with its confidence.',
  'A plain-language summary of the evidence.',
  'Use it as a second opinion; it is a summary of the data, not a forecast.')
add('news.item', 'Headline',
  'A headline from a news site\'s RSS feed. The number at the left is its likely impact, the tags are the stocks it names. Click to read it at the source.',
  'News moves stocks and sometimes the whole index.',
  'A strong headline on a stock already on the X-Ray boards explains the move; unexplained moves deserve more caution.')
add('ap.panel', 'PRICE ALERTS', 'Active alerts fire once when the price crosses the level; fired alerts stay listed for reference.', '', 'Click a name for its chart; × deletes the alert.')
add('lay.gutter', 'Resize', 'Drag to resize these panels. Double-click to restore the default size. Saved on this device.', '', '')
add('lay.max', 'Maximise', 'Make this panel fill the page. Click again or press Esc to restore.', '', '')
add('ap.row', 'Price alert', 'One alert: the level and whether it fires on a rise above or a fall below it.', 'Lets the app watch a level for you.', 'Set alerts at levels you would act on, then wait for the price to come to you.')
add('lay.reset', 'Reset layout', 'Restore every panel size and tile layout to the defaults.', '', '')

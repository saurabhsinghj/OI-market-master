import { add, lbl } from '../tipcore'

// ---- top bar ----------------------------------------------------------------------------------------
add('opt.idx', 'Index', 'Switch between NIFTY (NSE) and SENSEX (BSE) options.', '', '')
add('opt.spot', 'Index level', 'Last value and change vs yesterday\'s close. Hover for its quick chart, click for the full chart.', '', '')
lbl('opttop', 'FUTURES', 'Near-month future',
  'The futures price; basis = future − index.',
  'Futures carry a small premium normally (interest cost).',
  'A widening premium shows aggressive futures buying; a discount shows heavy shorting.')
lbl('*', 'INDIA VIX', 'India VIX',
  'The market\'s expected NIFTY volatility over the next 30 days, as a yearly %.',
  'The fear gauge: it prices how much protection costs.',
  'Rising VIX = fear: options get pricier and moves get bigger. Falling VIX = calm, which favours option sellers. Above about 20 is high, below 13 low.')
lbl('opttop', 'PCR', 'Put-call ratio (OI)',
  'Total put open interest ÷ call open interest for this expiry.',
  'Shows whether writers are building floors (puts) or ceilings (calls).',
  'Above 1.2 = heavy put writing (support below). Below 0.8 = heavy call writing (cap above). Extremes can also mean a crowded trade about to unwind.')
lbl('opttop', 'MAX PAIN', 'Max pain',
  'The expiry price at which all option buyers together lose the most.',
  'Writers profit most there, and prices often drift toward it into expiry.',
  'A tendency for expiry week, not a magnet: trends can run straight through it.')
lbl('opttop', 'ATM IV', 'At-the-money implied volatility',
  'The volatility priced into the ATM strike, %.',
  'Tells you if options are cheap or expensive now.',
  'High IV: selling premium pays more, buying needs a bigger move. Low IV: buying is cheaper.')
lbl('opttop', 'STRADDLE', 'ATM straddle',
  'ATM call + ATM put price, and that as % of the index: the move the market prices to expiry.',
  'The options market\'s own estimate of the coming move.',
  'Expect less movement than this? Selling wins. Expect more? Buying wins. Most of the time the index stays inside it.')
lbl('opttop', 'EXPIRY', 'Expiry', 'The weekly expiry date and days left.', 'Time decay speeds up in the last two days.', 'On expiry day gamma is extreme: small index moves swing premiums wildly.')
lbl('opttop', 'LOT ATR', 'Lot size · daily ATR', 'Units per contract · the index\'s average daily range in points.', 'ATR shows how far the index usually travels in a day.', 'An option target beyond about one ATR of index movement is ambitious for one day.')
add('opt.asof', 'Data time', 'The option chain refreshes about once a minute while the market is open.', '', '')
add('opt.tab.oi', 'OI MAP', 'Today\'s index path with the open-interest walls, max pain and expected move, plus OI at every strike.', 'Shows where writers defend the index.', '')
add('opt.tab.lab', 'STRATEGY', 'Build an option position: payoff at expiry and before, Greeks, breakevens, probability of profit.', 'Know the risk before you trade.', '')
add('opt.tab.iv', 'IV SMILE', 'Implied volatility at each strike.', 'Shows skew: which side the market is paying up to protect.', '')
add('opt.tab.flow', 'INTRADAY', 'How the walls, PCR, straddle and IV moved through the day.', 'Shows writers shifting their positions.', '')

// ---- OI map canvas ----------------------------------------------------------------------------------
add('oim.path', 'Index path today', 'The index every minute since 09:15. Dot = now.', '', 'Read it against the walls: stalling under the call wall, bouncing off the put wall.')
add('oim.em', 'Expected move to expiry', 'Shaded band: now ± the ATM straddle price.', 'The range the options market prices.', 'Writers usually sell strikes outside it; moves beyond it are unusual.')
add('oim.callwall', 'Call wall', 'The strike above the index with the most call OI (resistance).', 'Call writers lose if the index rises above it, so they defend it.', 'A ceiling until it breaks; a break can force covering and speed the rally.')
add('oim.putwall', 'Put wall', 'The strike below the index with the most put OI (support).', 'Put writers lose if the index falls below it, so they defend it.', 'A floor until it breaks; a break can speed the fall.')
add('oim.maxpain', 'Max pain', 'The expiry price where option buyers lose most.', '', 'Expiry-week drift target, not a guarantee.')
add('oim.open', 'Today\'s open', 'The index\'s opening level.', '', 'Above it = an up day so far for intraday traders.')
add('oim.pc', 'Previous close', 'Yesterday\'s close.', '', 'Gaps often get tested back to it.')
add('oim.rack', 'OI at each strike',
  'Call OI to the left (red, resistance), put OI to the right (green, support). Bright part = added today; dashed outline = closed today.',
  'Where writers sit and how they moved today.',
  'Fresh put writing below the index is supportive; fresh call writing above it caps rallies. Click a bar for that option\'s chart.')
add('oim.ribbon', 'View ribbon', 'The intraday rule score minute by minute: green bullish, red bearish, grey neutral.', 'Shows how steady the view has been.', 'A view that flips often is unreliable; steady colour = a cleaner trend.')

// ---- chain ------------------------------------------------------------------------------------------
lbl('chain', 'CALLS', 'Calls (CE)', 'Right to buy. Call buyers profit when the index rises; call writers profit when it stays below the strike.', '', 'Heavy call OI above the index = resistance.')
lbl('chain', 'PUTS', 'Puts (PE)', 'Right to sell. Put buyers profit when the index falls; put writers profit when it stays above the strike.', '', 'Heavy put OI below the index = support.')
lbl('chain', 'OI CHG', 'OI change today', 'Contracts added (+) or closed (−) today at this strike.', 'Today\'s fresh positioning matters more than the old total.', 'Big call additions above the index cap it; big put additions below support it.')
lbl('chain', 'OI', 'Open interest', 'Contracts open at this strike; the bar shows its size vs the largest.', 'Large OI = levels writers will defend.', '')
lbl('chain', 'LTP', 'Premium', 'Last traded price, with change today.', '', 'Shaded cells are in the money.')
lbl('chain', 'STRIKE', 'Strike', 'Green = put wall (support), red = call wall (resistance), orange edge = max pain.', '', 'The blue row marks where the index is.')
add('chain.panel', 'Option chain',
  'Every strike of this expiry: calls on the left, puts on the right. Bars behind OI show its size; tags show who is acting (LB/SB/SC/LU).',
  'The raw data behind the walls, max pain, PCR and the ideas.',
  'Look for where fresh OI is being added near the index: those strikes become the day\'s support and resistance.')
add('chain.k', 'Strike',
  'The price at which the option can be exercised. Green = the put wall (support), red = the call wall (resistance), orange edge = max pain.',
  'The strike grid is the map of where option writers have money at risk.',
  'Strikes with big OI act like magnets and barriers; the index often pins near them on expiry day.')
add('chain.oi', 'Open interest',
  'Contracts open at this strike. The bar behind it shows its size against the largest strike.',
  'Big OI = big money that wants the index on one side of this strike.',
  'Call OI above the index caps rallies; put OI below cushions falls. Shifts in the biggest OI show the range moving.')
add('chain.chg', 'OI change today',
  'Contracts added (+) or closed (−) since yesterday. The tag tells you whether buyers or writers did it.',
  'Shows the fresh positioning, which matters more than old OI.',
  'Fresh call writing above = new resistance; fresh put writing below = new support.')
add('chain.px', 'Option price (LTP)',
  'Last traded premium and its change today. Shaded cells are in the money.',
  'What you pay or receive for this strike.',
  'A premium falling while the index moves its way is decay or IV crush: avoid buying those.')
add('journal.row', 'Paper trade',
  'One logged idea: when it opened, its legs, entry, stop, target and how it ended. The reason it was taken is below.',
  'Every idea is tracked to its outcome so you can judge the rules honestly.',
  'Compare winners and losers: which setups and times of day worked?')
add('chain.spot', 'Index now', 'The index sits between these strikes.', '', 'Strikes just around it (ATM) have the most liquidity and gamma.')
add('chain.ce.LB', 'Call long build-up', 'Call price and OI both up: buyers are adding calls.', 'Bullish for the index.', '')
add('chain.ce.SB', 'Call short build-up (call writing)', 'Call price down, OI up: writers are selling calls.', 'Bearish: writers expect the index to stay below.', '')
add('chain.ce.SC', 'Call short covering', 'Call price up, OI down: writers are buying back.', 'Bullish: resistance is being removed.', '')
add('chain.ce.LU', 'Call long unwinding', 'Call price down, OI down: buyers are exiting calls.', 'Bearish: bulls are giving up.', '')
add('chain.pe.LB', 'Put long build-up', 'Put price and OI both up: buyers are adding puts.', 'Bearish for the index (protection or downside bets).', '')
add('chain.pe.SB', 'Put short build-up (put writing)', 'Put price down, OI up: writers are selling puts.', 'Bullish: writers expect the index to stay above.', '')
add('chain.pe.SC', 'Put short covering', 'Put price up, OI down: put writers are buying back.', 'Bearish: support is being removed.', '')
add('chain.pe.LU', 'Put long unwinding', 'Put price down, OI down: put buyers are exiting.', 'Bullish: fear is easing.', '')

// ---- views and ideas --------------------------------------------------------------------------------
add('view.intraday', 'INTRADAY VIEW',
  'A score from up to 8 observable facts for today until 15:15: trend from open, last 15 minutes, breadth, OI flow, PCR, walls, VIX and the ML model.',
  'One summary of the day\'s evidence.',
  'Beyond ±4 = a bias and ideas appear; in between = Sideways (no directional trade). Rules, not a forecast.')
add('view.positional', 'POSITIONAL VIEW',
  'A score for holding to expiry: daily trend, 5-day momentum, stocks above their 20-day average, PCR and OI flow of the expiry, VIX level and the ML model.',
  'Separates the bigger trend from today\'s noise.',
  'Beyond ±3 = a bias. Positional ideas are logged between 14:45 and 15:25.')
add('view.gauge', 'Score gauge', 'Marker = score now. The two ticks are the thresholds for a bias.', '', 'Near a tick, a single factor can flip the view: treat as weak.')
add('fac.Trend from open', 'Trend from open', 'Index move since 09:15 in ATRs: ±2 beyond 0.5 ATR, ±1 beyond 0.2.', '', 'The strongest single intraday fact.')
add('fac.Last 15 minutes', 'Last 15 minutes', 'Index move over the last 15 minutes (±1 beyond 0.15 ATR).', '', 'Catches turns early, but is noisy.')
add('fac.F&O breadth', 'F&O breadth', '(Advancers − decliners) ÷ all F&O stocks.', '', 'Index moves backed by breadth last longer.')
add('fac.OI flow today', 'OI flow today', 'Near-the-money put OI added minus call OI added, scaled −1..+1.', 'Positive = put writing (support), negative = call writing (resistance).', '')
add('fac.PCR', 'PCR', 'Put-call OI ratio: +1 at 1.2 or above, −1 at 0.8 or below.', '', '')
add('fac.OI walls', 'OI walls', '+1 above the call wall, −1 below the put wall, 0 between them.', '', 'A wall break is a strong signal because writers must cover.')
add('fac.India VIX', 'India VIX today', '−1 if VIX is up 4% or more today, +1 if down 4% or more.', 'Rising fear usually comes with falling prices.', '')
add('fac.ML model', 'ML model', 'The machine-learning model\'s up-probability, counted ±1 only when it has a tested edge.', '', 'Shown with its tested accuracy; ignored when it has no edge.')
add('fac.Daily trend', 'Daily trend', 'Close vs the 20-day average and the 20 vs 50 average (±2 for a full stack).', '', 'The backbone of a positional view.')
add('fac.5-day momentum', '5-day momentum', 'Move over 5 sessions in ATRs (±1 beyond 1 ATR).', '', '')
add('fac.Stocks above 20-day avg', 'Stocks above 20-day average', 'Share of F&O stocks above their 20-day average.', 'Broad health of the market.', 'Above 70% is strong; below 30% weak.')
add('fac.PCR (this expiry)', 'PCR (this expiry)', 'Put-call OI ratio of the expiry the positional idea uses.', '', '')
add('fac.OI flow (this expiry)', 'OI flow (this expiry)', 'Put minus call OI added in that expiry (±1 beyond 0.2).', '', '')
add('fac.India VIX level', 'India VIX level', '−1 above 20 (fearful market), +1 below 13 (calm).', '', '')
add('sugg.buy', 'BUY idea',
  'Buy an option in the view\'s direction: risk is limited to the premium paid.',
  'For when the view expects a move soon.',
  'Time decay works against it: if the move does not come quickly, exit at the stop or by the time limit.')
add('sugg.sell', 'SELL idea',
  'Write (sell) options against the view: collect premium that you keep if the index stays away from the strike.',
  'For quieter or range views.',
  'Needs margin and the loss can exceed the premium collected. Always use the stop.')
add('sugg.none', 'NO TRADE', 'The score is in the neutral band or a condition fails.', 'Standing aside is a position.', 'Most losses come from forcing trades in unclear markets.')
lbl('sugg', 'ENTRY', 'Entry premium', 'The option price to enter at.', '', 'Do not chase if the premium has already run past it.')
lbl('sugg', 'STOP', 'Stop premium', 'Exit if the option trades here.', '', 'Decide it before entering, never move it further away.')
lbl('sugg', 'TARGET', 'Target premium', 'Book profit here.', '', '')
add('sugg.idx', 'Index levels', 'The index stop and target behind the premium levels.', '', 'If the index hits its stop first, exit even if the premium stop has not traded.')
add('sugg.lot', 'Per lot', 'Rupee risk and reward for one lot.', '', 'Check one lot\'s risk fits your risk budget.')
add('sugg.why', 'Why', 'The rule reasoning behind this idea.', '', '')
add('combo', 'COMBINED SCORE',
  'Rules 45% + ML model 20% + market drivers 20% + news 15%, scaled −1..+1.',
  'Blends every input in the app into one number.',
  'Beyond the ±entry ticks the "AI" paper trader opens a trade. Paper only: check its record in the journal.')
lbl('combo', 'RULES', 'Rules part', 'The intraday rule view score, scaled.', '', '')
lbl('combo', 'ML MODEL', 'ML model part', 'The model\'s up-probability centred on 50%.', '', '')
lbl('combo', 'MARKET DRIVERS', 'Market drivers part', 'The Market page bias (GIFT Nifty, global markets, flows...).', '', '')
lbl('combo', 'NEWS', 'News part', 'The average impact score of recent headlines.', '', '')

// ---- journal ----------------------------------------------------------------------------------------
add('journal', 'PAPER-TRADE JOURNAL', 'Every idea the app gives is logged and followed to its stop, target or time exit, per 1 lot.', 'An honest record of how the rules perform.', 'Only trust an idea type that shows a positive record over many trades.')
add('journal.trades', 'TRADES', 'The list of paper trades.', '', '')
add('journal.stats', 'STATS', 'Win rate, profit factor, drawdown and splits of the paper trades.', '', '')
add('journal.ai', 'AI trade', 'Opened by the combined score (rules + model + drivers + news).', '', '')
add('journal.note', 'Claude\'s note', 'An AI explanation of the trade (when an Anthropic key is set). Hover the row to read it.', '', '')
lbl('journal', 'DATE', 'Date', 'When the idea was logged.', '', '')
lbl('journal', 'TIME', 'Time', 'Time the idea was logged.', '', '')
lbl('journal', 'INDEX', 'Index', 'NIFTY or SENSEX.', '', '')
lbl('journal', 'TYPE', 'Type', 'BUY (option buying) or SELL (option writing), and intraday or positional.', '', '')
lbl('journal', 'LEGS', 'Legs', 'The option contracts. Hover a leg for its chart.', '', '')
lbl('journal', 'ENTRY', 'Entry', 'Premium at entry (sum of legs).', '', '')
lbl('journal', 'STOP', 'Stop', 'Premium stop.', '', '')
lbl('journal', 'TARGET', 'Target', 'Premium target.', '', '')
lbl('journal', 'EXIT', 'Exit', 'Premium at exit.', '', '')
lbl('journal', 'STATUS', 'Status', 'open, target, stop-loss, 15:15 exit (intraday time limit), expiry, or view changed (the rules flipped).', '', 'Many "view changed" exits mean the rules are noisy for this market.')
lbl('journal', 'P&L', 'P&L', 'Profit or loss for 1 lot, before charges and slippage.', '', 'Real results would be lower.')
lbl('journal', 'ALL CLOSED', 'All closed trades', 'Count, win rate and net P&L of every closed paper trade.', '', '')
lbl('journal', 'OPEN NOW', 'Open now', 'Paper trades still running.', '', '')
lbl('journal', 'INTRADAY BUY', 'Intraday buys', 'Record of intraday option-buying ideas.', '', '')
lbl('journal', 'INTRADAY SELL', 'Intraday sells', 'Record of intraday option-writing ideas.', '', '')
lbl('journal', 'POSITIONAL BUY', 'Positional buys', 'Record of positional option-buying ideas.', '', '')
lbl('journal', 'POSITIONAL SELL', 'Positional sells', 'Record of positional option-writing ideas.', '', '')
lbl('jstats', 'CLOSED', 'Closed trades', 'Number of finished paper trades.', '', 'Fewer than about 30 trades says little about an edge.')
lbl('jstats', 'WIN RATE', 'Win rate', 'Share of trades that made money.', '', 'Meaningless alone: a 40% win rate is fine if winners are twice the losers.')
lbl('jstats', 'NET P&L', 'Net P&L', 'Total profit or loss, 1 lot per trade.', '', '')
lbl('jstats', 'PROFIT FACTOR', 'Profit factor', 'Gross profit ÷ gross loss.', '', 'Above 1 makes money; 1.5+ is good; below 1 loses.')
lbl('jstats', 'EXPECTANCY', 'Expectancy', 'Average P&L per trade.', '', 'What one more trade of this kind is worth on average.')
lbl('jstats', 'AVG WIN LOSS', 'Average win · loss', 'Typical size of winners and losers.', '', 'Winners should be bigger than losers unless the win rate is high.')
lbl('jstats', 'MAX DRAWDOWN', 'Max drawdown', 'Largest fall from a peak of the equity curve.', '', 'Size so you could live through twice this.')
lbl('jstats', 'LOSING STREAK', 'Losing streak', 'Most losses in a row.', '', 'Streaks happen even with an edge: risk per trade must survive them.')
lbl('jstats', 'BEST', 'Best trade', '', '', '')
lbl('jstats', 'WORST', 'Worst trade', '', '', '')
lbl('jstats', 'TRADES', 'Trades', 'Count in this group.', '', '')
lbl('jstats', 'WIN %', 'Win %', 'Winning share in this group.', '', '')
lbl('jstats', 'P&L', 'P&L', 'Net P&L of this group.', '', '')
lbl('jstats', 'PF', 'Profit factor', 'Gross profit ÷ gross loss of this group.', '', 'Keep the groups above 1, drop the ones below.')
lbl('jstats', 'AVG', 'Average', 'Average P&L per trade in this group.', '', '')
add('js.curve', 'Equity curve', 'Cumulative paper P&L, trade by trade.', 'Shows whether the rules make money steadily or in bursts.', 'A falling curve means the rules are not working in this market.')

// ---- strategy builder -------------------------------------------------------------------------------
const pre = (n: string, what: string, impact: string) => add(`lab.p.${n}`, n, what, 'A standard structure; click to load it at today\'s strikes.', impact)
pre('Long call', 'Buy an ATM call. Profits if the index rises past strike + premium.', 'Limited loss (the premium); needs a quick move up before time decay eats it.')
pre('Long put', 'Buy an ATM put. Profits if the index falls below strike − premium.', 'Limited loss; needs a quick move down.')
pre('Bull call spread', 'Buy a call, sell a higher call. Cheaper than a long call; profit capped at the upper strike.', 'Moderately bullish with less decay than a naked call.')
pre('Bear put spread', 'Buy a put, sell a lower put. Cheaper than a long put; profit capped.', 'Moderately bearish with less decay.')
pre('Bull put spread', 'Sell a put below the index, buy a lower put as protection. Collects a credit.', 'Wins if the index stays above the short strike; loss capped by the bought put.')
pre('Bear call spread', 'Sell a call above the index, buy a higher call as protection. Collects a credit.', 'Wins if the index stays below the short strike; loss capped.')
pre('Long straddle', 'Buy the ATM call and put. Profits from a big move either way.', 'Expensive; loses if the index sits still. Best before big events when IV is still low.')
pre('Short straddle', 'Sell the ATM call and put. Profits if the index stays near the strike.', 'Unlimited risk both ways; needs large margin and strict stops.')
pre('Short strangle', 'Sell an OTM call and an OTM put. Wider profit zone than a straddle.', 'Unlimited risk; a gap through a short strike is costly.')
pre('Iron condor', 'Sell an OTM call and put, buy further OTM wings as protection.', 'Range trade with capped loss; most popular structure for option sellers.')
pre('Iron fly', 'Sell the ATM straddle, buy OTM wings.', 'Bigger credit than a condor but a narrow profit zone; loss capped.')
add('lab.delta', 'Leg delta',
  'How much this leg\'s premium moves for a 1-point index move (negative for sold calls and bought puts).',
  'Adds up to the position\'s net delta, its direction.',
  'A delta of 0.50 behaves like half the lot in the index; 0.10 strikes need a big move to pay.')
add('lab.ideas', 'Load an idea', 'Loads the current BUY or SELL idea\'s legs into the builder.', 'See the full payoff of an idea before trusting it.', '')
add('lab.add', 'Add a leg', 'Add a call or a put at the ATM strike; then edit it.', '', '')
lbl('lab', 'SIDE', 'Side', 'BUY pays premium (limited risk); SELL collects premium (margin, larger risk). Click to flip.', '', '')
lbl('lab', 'LOTS', 'Lots', 'Number of lots for this leg.', '', '')
lbl('lab', 'STRIKE', 'Strike', 'The leg\'s strike price.', '', '')
lbl('lab', 'TYPE', 'Type', 'CE (call) or PE (put). Click to flip.', '', '')
lbl('lab', 'PREMIUM', 'Premium', 'Price per unit. Editing it re-derives the IV from the price.', '', '')
lbl('lab', 'IV %', 'IV', 'Implied volatility used to price the leg before expiry.', '', '')
add('lab.days', 'Days forward', 'Shows the payoff N days from now (dashed curve) instead of today.', 'See how time decay changes the position.', 'Short-premium positions improve with time; long ones decay.')
add('lab.ivshift', 'IV shift', 'Moves every leg\'s implied volatility up or down by this many points.', 'See how a volatility change alone affects the position.', 'Long options gain when IV rises (vega); short options gain when it falls.')
add('lab.chart', 'Payoff chart',
  'Solid: P&L at expiry. Dashed orange: P&L on the chosen day with the IV shift. Shaded band: the ±1σ move the IV implies.',
  'Shows exactly where the position makes and loses money.',
  'Most of the time the index ends inside the shaded band: judge the position there first.')
lbl('lab', 'NET CREDIT', 'Net credit', 'Premium collected up front.', '', 'You keep it only if the index stays in the profit zone.')
lbl('lab', 'NET DEBIT', 'Net debit', 'Premium paid up front: your maximum loss for pure buying structures.', '', '')
lbl('lab', 'MAX PROFIT', 'Max profit', 'The best outcome at expiry.', '', '')
lbl('lab', 'MAX LOSS', 'Max loss', 'The worst outcome at expiry. "Unlimited" for naked short options.', '', 'Never hold unlimited-risk positions without a stop.')
lbl('lab', 'BREAKEVEN', 'Breakeven', 'Index levels at expiry where P&L is zero.', '', '')
lbl('lab', 'REWARD : RISK', 'Reward : risk', 'Max profit ÷ max loss.', '', 'Low for high-probability selling, high for low-probability buying: read it with the probability of profit.')
lbl('lab', 'PROB. OF PROFIT', 'Probability of profit',
  'The chance the position makes money at expiry if the index moves as its ATM IV implies (lognormal model).',
  '', 'A model estimate, not a forecast. Combine with reward : risk: a 70% POP with a 0.3 reward : risk is roughly fair, not an edge.')
lbl('lab', 'NET DELTA', 'Net delta', 'Index points of exposure: P&L change per 1-point index move, in units.', '', 'Positive = bullish exposure; near zero = neutral.')
lbl('lab', 'NET GAMMA', 'Net gamma', 'How fast delta changes per index point.', '', 'Short gamma (negative) hurts in fast moves, especially near expiry.')
lbl('lab', 'THETA / DAY', 'Theta per day', 'Rupees gained or lost per day from time decay alone.', '', 'Sellers earn theta, buyers pay it.')
lbl('lab', 'VEGA / 1%', 'Vega per 1% IV', 'Rupees gained or lost per one-point rise in IV.', '', 'Long vega gains if fear rises; short vega gains if it calms.')
add('iv.chart', 'IV smile',
  'Implied volatility at each strike. Left of spot are OTM puts, right are OTM calls. Skew = OTM put IV minus OTM call IV.',
  'Shows which side the market pays more to protect.',
  'A steep put skew = demand for crash protection (nervous market). Strikes with unusually high IV are rich to sell; low IV cheap to buy.')
add('flow.spot', 'Index and walls through the day', 'The index with the call wall, put wall and max pain minute by minute.', 'Shows writers rolling their positions.', 'A put wall moving up = writers raising the floor (bullish). A call wall moving down = writers lowering the ceiling (bearish).')
add('flow.pcr', 'PCR through the day', 'Put-call OI ratio minute by minute; 1.00 marked.', '', 'A rising PCR with a rising index = put writers stepping in (support).')
add('flow.straddle', 'ATM straddle and IV', 'Price of the ATM straddle (orange) and ATM IV (blue) through the day.', 'Shows whether the expected move is being priced up or down.', 'A falling straddle while the index trends = sellers are being paid; a rising one = the move is being priced in.')

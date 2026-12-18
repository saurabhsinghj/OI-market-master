import { add } from '../tipcore'

// Deep analytics: Options tabs (expiry, activity, parity, surface, walls, story), expected values, Market deep panels.

// ---- tabs -------------------------------------------------------------------------------------------
add('opt.tab.expiry', 'EXPIRY', 'Expiry-day mode: straddle decay against normal days and theory, the chance each strike is nearest at settlement, gamma blasts.',
  'Expiry day behaves unlike any other: time decay and gamma dominate.', 'Shows when premium melts fastest and where the index is likely to settle.')
add('opt.tab.activity', 'ACTIVITY', 'Unusual options activity: contracts whose volume or open interest suddenly runs far above their own pace and their neighbours\'.',
  'Big, sudden, concentrated flow is where informed or forced money shows first.', 'A burst of call buying or put writing near the money is a bullish tell; the opposite bearish. One flag is a clue, not a signal.')
add('opt.tab.parity', 'PARITY', 'Put-call parity at every strike: the forward the options imply, the carry (interest) it embeds, futures rich or cheap, box-spread rates.',
  'Parity ties calls, puts and futures together; departures show demand imbalances.', 'Carry well below the interest rate = puts bid up (fear or a dividend); futures rich = aggressive long futures.')
add('opt.tab.surface', 'SURFACE', 'The implied volatility surface in 3D: IV across strikes (smile) and expiries (term structure). Drag to rotate.',
  'Where volatility is cheap or dear across time and strikes.', 'Inverted term structure = stress priced now; steep put skew = crash protection in demand.')
add('opt.tab.walls', 'WALLS', 'Wall migration: the OI ladder every 5 minutes (play or scrub through the day) and how the put and call walls moved.',
  'Writers move their walls before the index follows.', 'Walls stepping up = writers expect higher levels (bullish); stepping down = bearish.')
add('opt.tab.story', 'STORY', 'The story of the day: an automatic timeline of what happened (gap, breakouts, wall shifts, PCR crossings, VIX spikes, unusual activity, big news, paper trades, expiry pin).',
  'Reviews a session in a minute, and past days too.', 'Click an event to open the tab that shows it in detail.')
add('dp.day', 'Day', 'Pick a past day to replay its record (kept from the first day this release ran).', '', '')

// ---- 1. expiry ---------------------------------------------------------------------------------------
add('dp.exp.when', 'Expiry', 'The weekly expiry and the time left to settlement (15:30 IST).', 'On expiry day every minute of time value counts.', 'The last two hours usually hold the fastest decay and the wildest gamma moves.')
add('dp.exp.straddle', 'ATM straddle vs model', 'Today\'s at-the-money call + put, and what Black-Scholes says it should cost at the current ATM IV.',
  'Shows whether the straddle is rich or cheap against its own implied volatility.', 'A straddle well above model = the market expects a move (event, trend); below = a pin is being priced.')
add('dp.exp.decay', 'Decay next hour', 'Points the ATM straddle loses in the next hour if the index and IV stay where they are (theta, from the model).',
  'Option sellers earn this if nothing happens; buyers pay it.', 'A buyer needs the index to move more than this just to stand still.')
add('dp.exp.range', '±1σ settlement range', 'The index range that holds about 2 settlements in 3 if the ATM IV is right: spot × IV × √time.',
  'The options market\'s own forecast band.', 'Strikes outside it are what option writers usually sell; a break of it is unusual.')
add('dp.exp.pin', 'Settlement odds by strike', 'Chance the index settles nearest each strike (± half a step), from each strike\'s own implied volatility. The thin orange bar under it is that strike\'s share of open interest.',
  'Shows the most likely pin and how spread out the outcomes are.', 'A strike with high odds AND heavy OI is a natural pin: writers there will defend it into the close. Edge rows hold the tails.')
add('dp.exp.pins', 'Settlement odds', 'Risk-neutral probability of each strike being nearest at expiry, with open interest beneath.', '', 'Compare the peak with max pain and the walls.')
add('dp.exp.curve', 'Straddle decay curve', 'The ATM straddle through the day as a share of its value at the open: today (orange), the average of past days with the same days left (blue, band = their range), and constant-IV theory (dashed).',
  'Tells you whether premium is melting faster or slower than usual.', 'Today below normal = sellers winning (a quiet, pinned day); above = buyers winning (a trending or event day).')
add('dp.exp.buckets', 'Where the decay happens', 'Share of the straddle lost in each 30-minute window: theory (grey), normal days (blue), today (orange).',
  'Decay is not linear: it clusters after the open and into the close.', 'Sellers often enter after the morning\'s fastest decay window passes; buyers avoid holding through lunch.')
add('dp.exp.blasts', 'Gamma blasts', 'Out-of-the-money options (1–4 strikes away) whose premium multiplied 1.8× or more in about 10 minutes, in the last two days before expiry.',
  'Cheap options explode when the index runs at them: the signature of expiry-day momentum and short-covering.', 'A blast often marks a squeeze in progress; chasing late is risky because it can reverse as fast.')
add('dp.exp.blast', 'Gamma blast', 'An out-of-the-money option whose premium multiplied in minutes. Click for its chart.', '', '')

// ---- 2. unusual activity -------------------------------------------------------------------------------
add('dp.uoa.filter', 'Activity type', 'Filter by what the flow looks like: buying (OI up, premium up), writing (OI up, premium down), short covering (OI down, premium up), long unwinding (OI down, premium down), churn (volume, little OI change).', '', '')
add('dp.uoa.lean', 'Activity lean', 'Score-weighted direction of the last 40 flags: call buying, put writing and call short-covering count bullish; the opposites bearish.',
  'Sums up which side the unusual money is on.', 'Strongly positive or negative and growing = the flow agrees with itself; near zero = mixed.')
add('dp.uoa.row', 'Unusual activity', 'One flagged burst. × OWN = 5-minute volume vs this contract\'s recent 5-minute pace; × NEAR = vs the median of nearby strikes of the same type; turnover = volume × premium.',
  'Concentrated, sudden flow in one contract is rarely random.', 'Writing builds a wall; buying expects a move. Check whether price confirms before acting. Click the strike for its chart.')

// ---- 4. parity ---------------------------------------------------------------------------------------------
add('dp.par.card', 'Parity for this expiry', 'Forward, carry and arbitrage numbers from the call/put pairs of this expiry.', '', '')
add('dp.par.fwd', 'Options-implied forward', 'The index level at expiry that the call and put prices imply: strike + (call − put) × e^(rT), median of strikes near the money.',
  'The true reference for option pricing, cleaner than the spot.', 'Its gap over spot (basis) is the market\'s carry; it should match interest less dividends.')
add('dp.par.carry', 'Implied carry', 'The yearly rate the options forward embeds over the spot, compared with the risk-free rate (RISK_FREE in .env).',
  'Exposes demand imbalances between calls and puts.', 'Well below the rate = puts are expensive relative to calls (hedging demand, or a dividend before expiry); above = calls in demand.')
add('dp.par.fut', 'Futures rich / cheap', 'The near-month future compared with its fair value at the options\' carry.',
  'Futures and options should agree; when they do not, one side is being pushed.', 'Rich futures = aggressive long futures (bullish flow); cheap = shorts or hedges in futures.')
add('dp.par.arb', 'Conversion / reversal', 'The best executable edge from buying the synthetic future at one strike (buy call, sell put at the asks/bids) and selling it at another.',
  'A direct test of whether the chain is consistent.', 'It is almost always negative after spreads. A positive number before costs usually disappears in brokerage, STT and slippage; it is not free money.')
add('dp.par.box', 'Box spread rate', 'A box (bull call spread + bear put spread on the same two strikes) pays exactly the strike gap at expiry, so its price is a loan. Shown: the yearly rate for lending (buying it) or borrowing (selling it), before costs.',
  'Shows the interest rate the option market itself is charging.', 'Close to expiry, bid/ask spreads turn into huge annual rates: read the positional expiry for a sensible rate.')
add('dp.par.dev', 'Synthetic forward by strike', 'Each strike\'s synthetic forward minus the consensus. Near the money it should be close to zero.',
  'Large deviations show where quotes are stale or wide, or where demand distorts one side.', 'Deviations far from the money are mostly spread, not opportunity.')
add('dp.par.hist', 'Carry through the day', 'Options forward minus spot (orange) and futures minus fair value (blue), minute by minute.',
  'Shifts in carry intraday reveal futures or put demand building.', 'Futures turning rich during a rally = real long buying; turning cheap = hedging into strength.')

// ---- 10. surface --------------------------------------------------------------------------------------------
add('dp.surf.3d', 'Volatility surface', 'Implied volatility (height and colour) across moneyness (−8% to +8% from the forward, using the out-of-the-money side) and expiry (depth). White lines are each expiry\'s smile. Drag to rotate.',
  'One picture of how the market prices risk across strikes and time.', 'A tall near edge = short-term stress; a high left side = expensive downside protection (put skew).')
add('dp.surf.term', 'Term structure', 'ATM implied volatility and skew for each expiry. Far expiries come from a background sweep every 30 minutes (low priority, about 100 calls a day).', '', '')
add('dp.surf.row', 'Expiry IV', 'ATM IV for this expiry; skew = IV 3% below the forward minus IV 3% above (positive = puts dearer).', '', 'Rising near-term IV vs far = an event or fear is priced this week.')
add('dp.surf.read', 'Shape', 'How near-term IV compares with longer-dated IV.', '', '')

// ---- 9. walls --------------------------------------------------------------------------------------------------
add('dp.wall.play', 'Play', 'Animate the OI ladder through the day, 5 minutes per frame.', 'Watch writers move their walls.', '')
add('dp.wall.scrub', 'Time', 'Drag to any 5-minute snapshot of the day.', '', '')
add('dp.wall.ladder', 'OI ladder', 'Call OI to the left (red), put OI to the right (green) at each strike, at the chosen time. The dashed outline is the first snapshot of the day; the blue line is the index.',
  'Shows where writers added or pulled positions as the day went on.', 'Bars growing above the index = a ceiling being built; bars growing below = a floor. A wall that shrinks is being abandoned.')
add('dp.wall.path', 'Walls through the day', 'The index with the put wall (support), call wall (resistance) and max pain, minute by minute.',
  'Walls usually move before or with the index.', 'Both walls stepping up together = a bullish shift in writers\' expectations.')
add('dp.wall.day', 'Wall shift on a day', 'Put and call walls at the first and last recorded minute of each day.', '', 'Multi-day wall migration shows the trend writers are positioning for.')

// ---- 8. story ------------------------------------------------------------------------------------------------------
add('dp.story.mark', 'Event on the path', 'Where on the index path the event happened. Green bullish, red bearish, grey neutral.', '', '')
add('dp.story.gap', 'Opening gap', 'The open vs the previous close (shown when 0.25% or more).', 'Gaps set the day\'s first battle.', 'Gaps often get tested back toward the previous close.')
add('dp.story.orb', 'Opening-range break', 'The index left the range of the first 15 minutes.', 'A classic intraday trend trigger.', 'Breaks with OI support (walls moving the same way) hold better.')
add('dp.story.high', 'New day high', 'A fresh high after the first hour (by at least 0.15 ATR).', '', 'Late-day highs with rising PCR = strength.')
add('dp.story.low', 'New day low', 'A fresh low after the first hour.', '', 'Late-day lows with falling PCR = weakness.')
add('dp.story.vix', 'VIX spike', 'India VIX up 4% or more in 15 minutes.', 'Fear arriving fast.', 'Option premiums jump; sellers get hurt.')
add('dp.story.wall', 'Wall shift', 'The biggest call or put OI strike changed and held for 3 minutes.', 'Writers repositioning.', 'Opens the WALLS tab to replay it.')
add('dp.story.pcr', 'PCR crossing 1', 'The put-call ratio crossed above 1.05 or below 0.95.', 'Puts vs calls writing balance flipped.', '')
add('dp.story.view', 'View change', 'The intraday rule view changed between bullish, bearish and sideways.', '', '')
add('dp.story.blast', 'Gamma blast', 'An out-of-the-money premium multiplied in minutes near expiry.', '', 'Opens the EXPIRY tab.')
add('dp.story.uoa', 'Unusual activity', 'A strong unusual-activity flag (score 6+).', '', 'Opens the ACTIVITY tab.')
add('dp.story.news', 'Market headline', 'The strongest-toned market headline of each half hour.', '', 'Opens the Market page. See NEWS IMPACT there for how headlines actually moved prices.')
add('dp.story.trade', 'Paper trade', 'A paper trade the rules opened that day.', '', '')
add('dp.story.pin', 'Expiry pin', 'On expiry day after 14:15, the index sat near max pain while the straddle collapsed.', 'The classic expiry pin.', '')
add('dp.story.info', 'Recording gap', 'The app was not recording before this time, so earlier events may be missing.', '', '')

// ---- 5. expected value ------------------------------------------------------------------------------------------------
add('dp.ev', 'Expected value', 'Thousands of simulated index paths from now to the exit, repricing the legs each 3 minutes and applying the journal\'s exact rules (premium stop, index stop, target, time exit). Bar: target (green), time exit (grey), stop (red).',
  'Turns a stop and target into odds and an average result.', 'At market IV a fairly priced idea should come out near zero (minus spreads). "real-vol" uses the last 20 days\' realised volatility: where it beats zero, the edge is that realised moves differ from what options price.')
add('dp.ev.trade', 'EV from now', 'Expected result of this open paper trade from here to its exit, simulated with the same rules.', '', '')

// ---- Market page ------------------------------------------------------------------------------------------------------
add('mkt.tab.drivers', 'Global · flows · events', 'World markets, FII/DII flows, participant positions and the event calendar.', '', '')
add('mkt.tab.moved', 'WHAT MOVED', 'Today\'s index move split into points by sector and stock, gap vs after the open, and what global cues alone would have predicted.',
  'Know whether the move was broad, a few heavyweights, or the world.', '')
add('mkt.tab.studies', 'EVENT STUDIES', 'How the index reacted to every past RBI decision, Fed decision, budget, election result and logged US data release, and what is coming up.',
  'History of the same event is the best guide to its likely size.', '')
add('mkt.tab.news', 'NEWS IMPACT', 'Measured price moves 5, 15 and 60 minutes after each headline, by tone, source and topic.',
  'Shows which headlines have actually mattered, and which arrive after the move.', '')
add('dp.idx', 'Index', 'Switch between NIFTY and SENSEX.', '', '')
add('dp.moved', 'What moved the index', 'Exact attribution: each member\'s weight × its % change × yesterday\'s index close = its points today, summed by sector.',
  'Separates a broad move from a few heavyweights.', 'A move carried by two stocks is fragile; a move across most sectors is sturdier.')
add('dp.moved.total', 'Today', 'Index points and % vs yesterday\'s close.', '', '')
add('dp.moved.gap', 'Gap vs after the open', 'Points from the opening gap, and points made after the open.', 'Overnight news sets the gap; local buying and selling make the rest.', 'A gap that fades = sellers in control of the session; a gap that extends = conviction.')
add('dp.moved.resid', 'Explained', 'Points the members account for vs the actual move. The rest is weight-estimate error and members not in the stock list.', '', '')
add('dp.moved.bar', 'Waterfall step', 'Previous close, then each sector\'s points, the unexplained rest, and the current level.', '', '')
add('dp.moved.stock', 'Index contribution', 'This stock\'s points for the index today (weight × % change). Click for its chart.', '', '')
add('dp.moved.drivers', 'Global cues', 'A regression of the index\'s daily return on the last US session (S&P 500), USD/INR and Brent over the last ~3 years, applied to today\'s moves. R² says how much of a normal day these explain.',
  'Splits the day into "the world did it" and "India did it".', 'A big "domestic / own story" number = local news or flows drove the day.')
add('dp.study', 'Event studies', 'For each event type: the index\'s move on the first session that could react, compared with that day\'s normal size (median |move| of the 60 sessions before), VIX change and the drift over the next 5 sessions.',
  'Sizes the risk of an upcoming event from its own history.', 'Ratios above 1.2× mean the event reliably moves the market more than a normal day: price options and stops for it.')
add('dp.study.next', 'Upcoming event', 'A scheduled event in the next 30 days with the history of its type.', '', 'Option premiums usually rise into high-ratio events and fall right after (IV crush).')
add('dp.study.type', 'Event type', 'Aggregate reaction of this event type. Click to list every occurrence. * = some dates still to verify.', '', '')
add('dp.study.occ', 'One occurrence', 'Reaction day, return, size vs normal (bar: full = 4× normal, orange = 1.5×+) and the intraday path where the app recorded it.', '', '')
add('dp.news', 'News impact', 'For each headline during market hours: the index (market news) or the stock less the index (company news) 5, 15 and 60 minutes later, and in the 15 minutes before. ✓ = share of headlines where the price moved the way the tone suggested.',
  'Tells you whether a source or topic is worth reacting to.', '50% is a coin flip. A high "before" with a low "after" means the headlines mostly describe moves that already happened.')
add('dp.news.by', 'Group by', 'Group the measurements by tone, source or topic.', '', '')
add('dp.news.lead', 'Lead or lag', 'How often prices had already moved the headline\'s way before it, vs after it.', 'The key test of whether news is tradable.', '')
add('dp.news.row', 'Group result', 'Typical move and hit rates for this group.', '', 'Prefer groups with many headlines; small groups are noisy.')
add('dp.news.item', 'Headline result', 'Price moves around this headline.', '', '')
add('dp.news.badge', 'Measured move', 'How far the index (or the stock, less the index) moved in the 15 minutes after this headline. Green = with its tone, amber = against.', '', '')

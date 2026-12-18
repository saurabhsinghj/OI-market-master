import { useEffect, useMemo, useRef, useState } from 'react'
import { deleteAlert } from '../alertBus'
import type { Position, UserLine } from '../chartDraw'
import type { Indicators } from '../indicators'
import { dmon, hhmm, num, type ChartData, type Tool } from './StockChart'

/** The trade panel beside the full chart: a rule checklist, the nearest levels, a position-size calculator,
 *  and the trader's own lines and alerts. Rule-based reading only, not a forecast. */

interface Props {
  d: ChartData
  ind?: Indicators
  ltp: number | null
  pos: Position
  setPos: (f: (p: Position) => Position) => void
  showPos: boolean
  setShowPos: (v: boolean) => void
  lines: UserLine[]
  setLines: (ls: UserLine[]) => void
  alerts: { id: number; price: number; cond: string }[]
  onAlert: (price: number, note?: string) => void
  tool: Tool
  setTool: (t: Tool) => void
  loading: boolean
}

interface Lv {
  names: string[]
  price: number
  top: number
  bottom: number
  tone: string
}

type Tone = 'up' | 'down' | ''
interface Row { k: string; v: string; tone: Tone; bull?: boolean | null; hint?: string }

/** explanation keys (tips/chart.ts) for checklist rows and level names */
const rowTip = (k: string) =>
  k.startsWith('Last BOS') ? 'cs.BOS' : k.startsWith('Last CHoCH') ? 'cs.CHoCH' : k.startsWith('ATR') ? 'cs.ATR' : k.startsWith('PCR') ? 'cs.PCR' : `cs.${k}`
const LV_TIP: Record<string, string> = {
  PDH: 'cv.pdh', PDL: 'cv.pdl', PDC: 'cv.pdc', PWH: 'cv.pwh', PWL: 'cv.pwl', '52W H': 'cv.w52h', '52W L': 'cv.w52l',
  ORH: 'cv.orh', ORL: 'cv.orl', 'Day open': 'cs.ltp', Pivot: 'cv.piv', R1: 'cv.r', R2: 'cv.r', S1: 'cv.s', S2: 'cv.s',
  'Bull OB': 'cv.ob.bull', 'Bear OB': 'cv.ob.bear', 'Bull FVG': 'cv.fvg.bull', 'Bear FVG': 'cv.fvg.bear',
  POC: 'cv.poc', VAH: 'cv.vah', VAL: 'cv.val', 'Call wall': 'cv.callwall', 'Put wall': 'cv.putwall', 'Max pain': 'cv.maxpain',
  'Exp. move ↑': 'cv.em', 'Exp. move ↓': 'cv.em', VWAP: 'cv.vwap', 'EMA 50': 'cv.ema50', 'EMA 200': 'cv.ema200', 'My line': 'cv.myline',
}
const lvTip = (name: string) =>
  LV_TIP[name] ?? (name.startsWith('Buy-side') ? 'cv.liq.buy' : name.startsWith('Sell-side') ? 'cv.liq.sell' : name.startsWith('S/R') ? 'cv.sr' : 'cs.levels')

const pctOf = (a: number, b: number) => ((a - b) / b) * 100
const fmtP = (p: number) => num(p, p >= 1000 ? 1 : 2)
const rupees = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`
const last = <T,>(s: (T | null)[] | undefined) => (s ? s[s.length - 1] ?? null : null)

function buildLevels(d: ChartData, ind: Indicators | undefined, lines: UserLine[], atr: number): Lv[] {
  const raw: { name: string; top: number; bottom: number; tone: string }[] = []
  const add = (name: string, v: number | null | undefined, tone = '') => {
    if (v != null && Number.isFinite(v) && v > 0) raw.push({ name, top: v, bottom: v, tone })
  }
  const zone = (name: string, top: number, bottom: number, tone: string) => raw.push({ name, top, bottom, tone })
  const r = d.ref
  if (r) {
    add('PDH', r.pdh, 'warn'); add('PDL', r.pdl, 'warn'); add('PDC', r.pdc)
    add('PWH', r.pwh, 'warn'); add('PWL', r.pwl, 'warn'); add('52W H', r.w52h, 'warn'); add('52W L', r.w52l, 'warn')
    add('ORH', r.orh, 'acc'); add('ORL', r.orl, 'acc'); add('Day open', r.open)
    if (r.pivots) {
      const p = r.pivots
      add('Pivot', p.p, 'acc'); add('R1', p.r1, 'down'); add('R2', p.r2, 'down'); add('S1', p.s1, 'up'); add('S2', p.s2, 'up')
    }
  }
  const a = d.analysis
  for (const z of a?.obs ?? []) zone(`${z.side === 'bull' ? 'Bull' : 'Bear'} OB`, z.top, z.bottom, z.side === 'bull' ? 'up' : 'down')
  for (const g of a?.fvgs ?? []) zone(`${g.side === 'bull' ? 'Bull' : 'Bear'} FVG`, g.top, g.bottom, g.side === 'bull' ? 'up' : 'down')
  for (const p of a?.liq ?? []) add(`${p.side === 'buy-side' ? 'Buy-side' : 'Sell-side'} liquidity${p.count > 1 ? ` ×${p.count}` : ''}`, p.price, 'warn')
  for (const z of a?.zones ?? []) zone(`S/R ×${z.touches}`, z.top, z.bottom, '')
  if (a?.profile) {
    add('POC', a.profile.poc, 'warn'); add('VAH', a.profile.vah, 'acc'); add('VAL', a.profile.val, 'acc')
  }
  const o = d.opt
  if (o) {
    add('Call wall', o.callWall, 'down'); add('Put wall', o.putWall, 'up'); add('Max pain', o.maxPain, 'warn')
    add('Exp. move ↑', o.emHi); add('Exp. move ↓', o.emLo)
  }
  if (ind) {
    if (d.res !== 'D') add('VWAP', last(ind.vwap.vw), 'acc')
    add('EMA 50', last(ind.ema50)); add('EMA 200', last(ind.ema200))
  }
  for (const l of lines) add('My line', l.price, 'acc')

  // levels within a hair of each other are one level with more reasons (confluence)
  const tol = Math.max(atr * 0.12, (d.info.ltp ?? raw[0]?.top ?? 0) * 0.0006)
  raw.sort((x, y) => (x.top + x.bottom) / 2 - (y.top + y.bottom) / 2)
  const out: Lv[] = []
  for (const x of raw) {
    const mid = (x.top + x.bottom) / 2
    const m = out.at(-1)
    if (m && Math.abs(mid - m.price) <= tol && x.top === x.bottom && m.top === m.bottom) {
      if (!m.names.includes(x.name)) m.names.push(x.name)
    } else out.push({ names: [x.name], price: mid, top: x.top, bottom: x.bottom, tone: x.tone })
  }
  return out
}

export default function ChartSide(p: Props) {
  const { d, ind, ltp } = p
  const [capital, setCapital] = useState(() => Number(localStorage.getItem('pos.capital')) || 500000)
  const [riskPct, setRiskPct] = useState(() => Number(localStorage.getItem('pos.risk')) || 1)
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    try {
      return { read: true, levels: true, pos: true, mine: true, ...JSON.parse(localStorage.getItem('chart.sideOpen') || '{}') }
    } catch {
      return { read: true, levels: true, pos: true, mine: true }
    }
  })
  const flip = (k: string) => {
    const nx = { ...open, [k]: !open[k] }
    setOpen(nx)
    localStorage.setItem('chart.sideOpen', JSON.stringify(nx))
  }
  const px = ltp ?? d.candles.at(-1)?.[4] ?? 0
  const an = d.analysis
  const posRef = useRef<HTMLElement>(null)
  const hadEntry = useRef(p.pos.entry != null)
  useEffect(() => {      // an entry picked on the chart: bring the calculator into view
    const has = p.pos.entry != null
    if (has && !hadEntry.current) posRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    hadEntry.current = has
  }, [p.pos.entry])
  const atr = an?.atr ?? (d.info.atr as number | undefined) ?? px * 0.005
  const intraday = d.res !== 'D'

  // ---- the read ---------------------------------------------------------------------------------
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []
    if (!ind || !d.candles.length) return out
    const L = d.candles.length - 1
    const c = px
    if (an?.trend) {
      out.push({ k: 'Structure', v: an.trend === 'up' ? 'Uptrend · higher highs & lows' : 'Downtrend · lower highs & lows', tone: an.trend === 'up' ? 'up' : 'down', bull: an.trend === 'up' })
    } else if (an) out.push({ k: 'Structure', v: 'No clear swing structure yet', tone: '' , bull: null })
    const ev = an?.events?.at(-1)
    if (ev) {
      out.push({ k: `Last ${ev.kind}`, v: `${ev.dir === 'up' ? '▲' : '▼'} ${fmtP(ev.price)} · ${intraday ? `${dmon(ev.t)} ${hhmm(ev.t)}` : dmon(ev.t)}`, tone: ev.dir === 'up' ? 'up' : 'down',
                 hint: ev.kind === 'CHoCH' ? 'change of character: the first break against the old trend' : 'break of structure in the trend direction' })
    }
    if (intraday) {
      const vw = ind.vwap.vw[L]
      if (vw != null) {
        const dp = pctOf(c, vw)
        out.push({ k: 'VWAP', v: `${dp >= 0 ? 'Above' : 'Below'} by ${Math.abs(dp).toFixed(2)}% (${fmtP(vw)})`, tone: dp >= 0 ? 'up' : 'down', bull: dp >= 0 })
      }
    }
    const e9 = ind.ema9[L]; const e21 = ind.ema21[L]; const e50 = ind.ema50[L]; const e200 = ind.ema200[L]
    if (e21 != null) {
      const stack = e9 != null && e50 != null ? (e9 > e21 && e21 > e50 ? 'bullish stack 9>21>50' : e9 < e21 && e21 < e50 ? 'bearish stack 9<21<50' : 'mixed') : ''
      out.push({ k: 'EMA 21', v: `${c >= e21 ? 'Above' : 'Below'}${stack ? ` · ${stack}` : ''}`, tone: c >= e21 ? 'up' : 'down', bull: c >= e21 })
    }
    if (e21 != null && e50 != null) out.push({ k: 'EMA 21 / 50', v: e21 >= e50 ? '21 above 50' : '21 below 50', tone: e21 >= e50 ? 'up' : 'down', bull: e21 >= e50 })
    if (e200 != null) out.push({ k: 'EMA 200', v: `${c >= e200 ? 'Above' : 'Below'} (${fmtP(e200)})`, tone: c >= e200 ? 'up' : 'down', bull: c >= e200 })
    const st = ind.st.line[L]
    if (st != null) out.push({ k: 'SuperTrend', v: `${ind.st.dir[L] === 1 ? 'Up' : 'Down'} · trail ${fmtP(st)}`, tone: ind.st.dir[L] === 1 ? 'up' : 'down', bull: ind.st.dir[L] === 1 })
    const ml = ind.macd.line[L]; const sg = ind.macd.signal[L]
    if (ml != null && sg != null) {
      const prevH = ind.macd.hist[L - 1]
      const cross = prevH != null && Math.sign(prevH) !== Math.sign(ml - sg) ? ' · just crossed' : ''
      out.push({ k: 'MACD', v: `${ml >= sg ? 'Above' : 'Below'} signal${cross}`, tone: ml >= sg ? 'up' : 'down', bull: ml >= sg })
    }
    const rs = ind.rsi[L]
    if (rs != null) {
      out.push({ k: 'RSI 14', v: `${rs.toFixed(1)}${rs >= 70 ? ' · overbought' : rs <= 30 ? ' · oversold' : ''}`, tone: rs >= 70 ? 'down' : rs <= 30 ? 'up' : rs >= 50 ? 'up' : 'down', bull: rs >= 50 })
    }
    const va = ind.volAvg[L]
    const v = d.candles[L][5]
    if (va && v) out.push({ k: 'Volume', v: `${(v / va).toFixed(1)}× the 20-bar average`, tone: v >= 1.5 * va ? 'up' : '' })
    if (an?.atr) out.push({ k: `ATR (${d.res === 'D' ? '1D' : `${d.res}m`})`, v: `${fmtP(an.atr)} · ${(an.atr / c * 100).toFixed(2)}%`, tone: '' })
    const atrD = d.ref?.atrD
    if (atrD && d.info.high != null && d.info.low != null && d.info.kind !== 'option') {
      const used = ((d.info.high - d.info.low) / atrD) * 100
      out.push({ k: 'Day range', v: `${used.toFixed(0)}% of daily ATR ${fmtP(atrD)}`, tone: used >= 100 ? 'down' : '',
                 hint: used >= 100 ? 'the day has already moved its usual range: chasing is riskier' : 'room left versus the usual daily range' })
    }
    const pv = d.ref?.pivots
    if (pv) out.push({ k: 'CPR width', v: `${pv.cprWidth.toFixed(2)}%${pv.cprWidth < 0.25 ? ' · narrow' : pv.cprWidth > 0.75 ? ' · wide' : ''}`, tone: '',
                       hint: pv.cprWidth < 0.25 ? 'narrow CPR days often see a larger range' : pv.cprWidth > 0.75 ? 'wide CPR days are often sideways' : '' })
    if (d.ref?.nr7) out.push({ k: 'Yesterday', v: 'NR7 · narrowest range of 7 days', tone: '' })
    if (d.ref?.insideDay) out.push({ k: 'Yesterday', v: 'Inside day', tone: '' })
    const i = d.info
    if (i.kind === 'option') {
      if (i.iv != null) out.push({ k: 'IV', v: `${num(i.iv, 1)}%`, tone: '' })
      if (i.delta != null) out.push({ k: 'Delta', v: num(i.delta), tone: '' })
      if (i.theta != null) out.push({ k: 'Theta / day', v: `${num(i.theta)}${i.lot ? ` · ${num(i.theta * i.lot, 0)} per lot` : ''}`, tone: 'down' })
    }
    const o = d.opt
    if (o) {
      if (o.pcr != null) out.push({ k: 'PCR (OI)', v: num(o.pcr), tone: o.pcr >= 1 ? 'up' : 'down' })
      if (o.maxPain != null) out.push({ k: 'Max pain', v: `${fmtP(o.maxPain)} (${pctOf(o.maxPain, c) >= 0 ? '+' : ''}${pctOf(o.maxPain, c).toFixed(2)}%)`, tone: '' })
      if (o.emHi != null && o.emLo != null) out.push({ k: 'Expected move', v: `${fmtP(o.emLo)} – ${fmtP(o.emHi)} to expiry`, tone: '' })
    }
    return out
  }, [d, ind, an, px, intraday])
  const checks = rows.filter((r) => r.bull != null)
  const bulls = checks.filter((r) => r.bull).length
  const bears = checks.length - bulls

  // ---- levels ----------------------------------------------------------------------------------
  const levels = useMemo(() => buildLevels(d, ind, p.lines, atr), [d, ind, p.lines, atr])
  const inside = levels.filter((l) => l.top !== l.bottom && px <= l.top && px >= l.bottom)
  const above = levels.filter((l) => !inside.includes(l) && l.bottom > px).sort((a, b) => a.bottom - b.bottom).slice(0, 6)
  const below = levels.filter((l) => !inside.includes(l) && l.top < px).sort((a, b) => b.top - a.top).slice(0, 6)
  const useLevel = (l: Lv) => {
    p.setPos((q) => {
      const entry = q.entry ?? px
      const long = q.side === 'long'
      const lvAbove = l.price > entry
      // long: below = stop (just under a support zone), above = target; short is the mirror
      if (long) return lvAbove ? { ...q, entry, target: l.bottom } : { ...q, entry, stop: l.bottom - atr * 0.1 }
      return lvAbove ? { ...q, entry, stop: l.top + atr * 0.1 } : { ...q, entry, target: l.top }
    })
    p.setShowPos(true)
  }
  const lvRow = (l: Lv, dir: 'up' | 'down' | 'in') => {
    const edge = dir === 'up' ? l.bottom : dir === 'down' ? l.top : px
    const dpts = edge - px
    const zone = l.top !== l.bottom
    return (
      <div key={`${l.names.join()}-${l.price}`} className={`lv-row ${dir}`} onClick={() => useLevel(l)} data-tip={lvTip(l.names[0])}
           data-tip-now={`${l.names.join(' · ')}${zone ? ` zone ${fmtP(l.bottom)} – ${fmtP(l.top)}` : ` ${fmtP(l.price)}`}${l.names.length > 1 ? ` · ${l.names.length} levels agree here (stronger)` : ''} · click: use as the ${dir === 'up' ? (p.pos.side === 'long' ? 'target' : 'stop') : (p.pos.side === 'long' ? 'stop' : 'target')}`}>
        <span className={`lv-name t-${l.tone}`}>
          {l.names.slice(0, 3).join(' · ')}
          {l.names.length > 1 && <em className="lv-conf">×{l.names.length}</em>}
        </span>
        <span className="lv-px">{zone ? `${fmtP(l.bottom)}–${fmtP(l.top)}` : fmtP(l.price)}</span>
        <span className={`lv-dist ${dir}`}>{dir === 'in' ? 'inside' : `${dpts >= 0 ? '+' : ''}${fmtP(dpts)} · ${pctOf(edge, px).toFixed(2)}%`}</span>
        <button className="lv-bell owner-only" data-tip="cv.alert" data-tip-now="set a price alert at this level" onClick={(e) => {
          e.stopPropagation()
          p.onAlert(dir === 'up' ? l.bottom : dir === 'down' ? l.top : l.price, l.names.join(' · '))
        }}>⏰</button>
      </div>
    )
  }

  // ---- position --------------------------------------------------------------------------------
  const { side, entry, stop, target } = p.pos
  const lot = d.info.lot && d.info.lot > 0 ? d.info.lot : 1
  const risk = entry != null && stop != null ? Math.abs(entry - stop) : null
  const wrongStop = entry != null && stop != null && (side === 'long' ? stop >= entry : stop <= entry)
  const wrongTarget = entry != null && target != null && (side === 'long' ? target <= entry : target >= entry)
  const budget = (capital * riskPct) / 100
  const rawQty = risk && risk > 0 && !wrongStop ? Math.floor(budget / risk) : 0
  const lots = Math.floor(rawQty / lot)
  const qty = lot > 1 ? lots * lot : rawQty
  const rr = risk && target != null && entry != null && !wrongTarget ? Math.abs(target - entry) / risk : null
  const setNum = (key: 'entry' | 'stop' | 'target', v: string) =>
    p.setPos((q) => ({ ...q, [key]: v === '' ? null : Number(v) }))
  const swingStop = () => {
    const e0 = entry ?? px
    const sw = (an?.swings ?? []).filter((s) => (side === 'long' ? s.kind === 'L' && s.price < e0 : s.kind === 'H' && s.price > e0))
    const ref = sw.length ? sw.reduce((a, b) => (Math.abs(b.price - e0) < Math.abs(a.price - e0) ? b : a)) : null
    if (ref) p.setPos((q) => ({ ...q, entry: e0, stop: side === 'long' ? ref.price - atr * 0.1 : ref.price + atr * 0.1 }))
  }
  const nextLevelTarget = () => {
    const e0 = entry ?? px
    const lv = side === 'long'
      ? levels.filter((l) => l.bottom > e0 + atr * 0.3).sort((a, b) => a.bottom - b.bottom)[0]
      : levels.filter((l) => l.top < e0 - atr * 0.3).sort((a, b) => b.top - a.top)[0]
    if (lv) p.setPos((q) => ({ ...q, entry: e0, target: side === 'long' ? lv.bottom : lv.top }))
  }
  const field = (key: 'entry' | 'stop' | 'target', label: string, extraBtns: React.ReactNode) => (
    <div className={`pz-field k-${key}`} data-tip={`pos.${key}`}>
      <label>{label}</label>
      <input type="number" step="0.05" value={p.pos[key] ?? ''} placeholder="—" onChange={(e) => setNum(key, e.target.value)} />
      <button className={p.tool === key ? 'on' : ''} data-tip={`pos.${key}`} data-tip-now={`click, then click the chart to pick the ${label.toLowerCase()}`}
              onClick={() => p.setTool(p.tool === key ? 'none' : key)}>⌖</button>
      {extraBtns}
    </div>
  )

  const sec = (k: string, title: string, children: React.ReactNode, aside?: React.ReactNode) => (
    <section className={`cs-sec ${open[k] ? 'open' : ''}`} ref={k === 'pos' ? posRef : undefined}>
      <header onClick={() => flip(k)} data-tip={`cs.${k}`}>
        <span className="cs-car">{open[k] ? '▾' : '▸'}</span>
        <b>{title}</b>
        <span className="grow" />
        {aside}
      </header>
      {open[k] && <div className="cs-body">{children}</div>}
    </section>
  )

  return (
    <aside className="cside">
      {sec('read', 'READ', (
        <>
          {p.loading && !an && <div className="cs-note">Loading the full history for the price-action reading…</div>}
          {checks.length > 0 && (
            <div className="cs-conf" data-tip="cs.conf" data-tip-now={`${bulls} bullish, ${bears} bearish of ${checks.length} checks`}>
              <div className="cs-bar">
                <i className="up" style={{ width: `${(bulls / checks.length) * 100}%` }} />
                <i className="down" style={{ width: `${(bears / checks.length) * 100}%` }} />
              </div>
              <span><b className="up">{bulls}</b> bullish · <b className="down">{bears}</b> bearish of {checks.length} checks</span>
            </div>
          )}
          {rows.map((r, j) => (
            <div key={`${r.k}-${j}`} className="cs-row" data-tip={rowTip(r.k)} data-tip-now={`${r.v}${r.hint ? ` · ${r.hint}` : ''}`}>
              <span>{r.k}</span>
              <b className={r.tone}>{r.v}</b>
            </div>
          ))}
        </>
      ), checks.length ? <span className={`cs-pill ${bulls > bears ? 'up' : bears > bulls ? 'down' : ''}`}>{bulls > bears ? 'BULLISH' : bears > bulls ? 'BEARISH' : 'MIXED'}</span> : null)}

      {sec('levels', 'NEAREST LEVELS', (
        <>
          {above.slice().reverse().map((l) => lvRow(l, 'up'))}
          <div className="lv-now" data-tip="cs.ltp">
            <span>LTP</span>
            <b>{fmtP(px)}</b>
          </div>
          {inside.map((l) => lvRow(l, 'in'))}
          {below.map((l) => lvRow(l, 'down'))}
          {!above.length && !below.length && <div className="cs-note">{an ? 'No levels near the price.' : 'Levels appear once the full history loads.'}</div>}
          <div className="cs-note">Click a level to use it as a stop or target · ⏰ sets an alert</div>
        </>
      ))}

      {sec('pos', 'POSITION SIZE', (
        <div className="pz">
          <div className="pz-top">
            <div className="seg pz-side" data-tip="pos.side">
              <button className={side === 'long' ? 'on up' : ''} onClick={() => p.setPos((q) => ({ ...q, side: 'long' }))}>LONG</button>
              <button className={side === 'short' ? 'on down' : ''} onClick={() => p.setPos((q) => ({ ...q, side: 'short' }))}>SHORT</button>
            </div>
            <label className="pz-show" data-tip="pos.show"><input type="checkbox" checked={p.showPos} onChange={(e) => p.setShowPos(e.target.checked)} /> on chart</label>
            <button className="pz-clear" onClick={() => p.setPos((q) => ({ side: q.side, entry: null, stop: null, target: null }))}>clear</button>
          </div>
          <div className="pz-cap">
            <label data-tip="pos.capital">Capital ₹<input type="number" value={capital} onChange={(e) => {
              setCapital(Number(e.target.value))
              localStorage.setItem('pos.capital', e.target.value)
            }} /></label>
            <label data-tip="pos.risk" data-tip-now={`risking ${rupees(budget)} per trade`}>Risk %<input type="number" step="0.25" value={riskPct} onChange={(e) => {
              setRiskPct(Number(e.target.value))
              localStorage.setItem('pos.risk', e.target.value)
            }} /></label>
          </div>
          {field('entry', 'Entry', <button data-tip="pos.entry" data-tip-now="fill the last price" onClick={() => p.setPos((q) => ({ ...q, entry: Math.round(px * 20) / 20 }))}>LTP</button>)}
          {field('stop', 'Stop', (
            <>
              <button data-tip="pos.stop" data-tip-now={`one ATR (${fmtP(atr)}) beyond the entry`} onClick={() => {
                const e0 = entry ?? px
                p.setPos((q) => ({ ...q, entry: e0, stop: Math.round((side === 'long' ? e0 - atr : e0 + atr) * 20) / 20 }))
              }}>ATR</button>
              <button data-tip="pos.stop" data-tip-now="just beyond the nearest swing low (long) or high (short)" onClick={swingStop}>SWING</button>
            </>
          ))}
          {field('target', 'Target', (
            <>
              <button data-tip="pos.target" data-tip-now="two times the risk (2R)" onClick={() => {
                if (entry == null || risk == null) return
                p.setPos((q) => ({ ...q, target: Math.round((side === 'long' ? entry + 2 * risk : entry - 2 * risk) * 20) / 20 }))
              }}>2R</button>
              <button data-tip="pos.target" data-tip-now="the next level in the trade's direction" onClick={nextLevelTarget}>LEVEL</button>
            </>
          ))}
          {wrongStop && <div className="pz-warn">The stop is on the wrong side of the entry for a {side}.</div>}
          {wrongTarget && <div className="pz-warn">The target is on the wrong side of the entry for a {side}.</div>}
          {risk != null && !wrongStop && (
            <div className="pz-out" data-tip-scope="pos">
              <div><span>Risk budget</span><b>{rupees(budget)}</b></div>
              <div><span>Risk / unit</span><b>{fmtP(risk)} ({entry ? (risk / entry * 100).toFixed(2) : '—'}%)</b></div>
              <div><span>Quantity</span><b>{qty.toLocaleString('en-IN')}{lot > 1 ? ` · ${lots} lot${lots === 1 ? '' : 's'} of ${lot}` : ''}</b></div>
              <div><span>Max loss</span><b className="down">{rupees(qty * risk)}</b></div>
              {rr != null && target != null && entry != null && (
                <div><span>Reward</span><b className="up">{rupees(qty * Math.abs(target - entry))} · {rr.toFixed(2)}R</b></div>
              )}
              {entry != null && <div><span>Value</span><b>{rupees(qty * entry)} · {capital ? ((qty * entry) / capital * 100).toFixed(0) : '—'}% of capital</b></div>}
              {lot > 1 && lots === 0 && <div className="pz-warn">One lot risks {rupees(lot * risk)}, more than the {rupees(budget)} budget: widen the budget or skip.</div>}
              {rr != null && rr < 1.5 && <div className="pz-warn">Reward is under 1.5× the risk.</div>}
              {d.info.kind === 'stock' && <div className="cs-note">Futures margin is a fraction of the value; check it with your broker.</div>}
            </div>
          )}
          <div className="cs-note">Paper sizing only: the app places no orders.</div>
        </div>
      ))}

      {sec('mine', 'MY LINES & ALERTS', (
        <>
          {p.lines.map((l) => (
            <div key={l.id} className="my-row">
              <i className="my-line" />
              <span>{fmtP(l.price)}</span>
              <small>{pctOf(l.price, px) >= 0 ? '+' : ''}{pctOf(l.price, px).toFixed(2)}%</small>
              <span className="grow" />
              <button data-tip="cv.alert" data-tip-now="turn this line into an alert" onClick={() => p.onAlert(l.price, 'my line')}>⏰</button>
              <button data-tip="" aria-label="Remove the line" onClick={() => p.setLines(p.lines.filter((x) => x.id !== l.id))}>×</button>
            </div>
          ))}
          {p.alerts.map((a) => (
            <div key={a.id} className="my-row">
              <i className="my-alert" />
              <span>{a.cond === 'above' ? '▲' : '▼'} {fmtP(a.price)}</span>
              <small>{pctOf(a.price, px) >= 0 ? '+' : ''}{pctOf(a.price, px).toFixed(2)}%</small>
              <span className="grow" />
              <button data-tip="" aria-label="Delete the alert" onClick={() => deleteAlert(a.id)}>×</button>
            </div>
          ))}
          {!p.lines.length && !p.alerts.length && <div className="cs-note">Use ─ LINE or ⏰ ALERT above the chart, then click a price.</div>}
          {p.lines.length > 0 && <button className="my-clear" onClick={() => p.setLines([])}>Clear my lines</button>}
        </>
      ), (p.lines.length + p.alerts.length) ? <span className="cs-count">{p.lines.length + p.alerts.length}</span> : null)}
    </aside>
  )
}

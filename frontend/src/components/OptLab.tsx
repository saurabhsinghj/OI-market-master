import { useEffect, useMemo, useRef, useState } from 'react'
import { bs, impliedVol, probProfit, yearsTo } from '../bs'
import { ACCENT, BEAR, BULL, FONT_LABEL, FONT_MONO, GRID, MUTED, TEXT, rgba } from '../theme'
import { clamp, niceTicks, prepCanvas } from '../utils'
import { setTip } from '../tipcore'
import type { Journal, Leg, OptData, Trade } from './Options'

/** Options lab: a strategy builder with payoff and Greeks, the IV smile, the intraday OI flow, and journal stats. */

type Num = number | null | undefined
const num = (v: Num, d = 2) =>
  v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })
const rupees = (v: Num) => (v == null || !Number.isFinite(v) ? '—' : `${v < 0 ? '-' : ''}₹${Math.abs(Math.round(v)).toLocaleString('en-IN')}`)
const strike = (k: Num) => (k == null ? '—' : k.toLocaleString('en-IN', { maximumFractionDigits: 0 }))
const minuteLabel = (i: number) => {
  const t = 9 * 60 + 15 + i
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

export function useBox() {
  const wrap = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [wrap, size] as const
}

// ---- strategy builder ---------------------------------------------------------------------------------
interface LabLeg { id: number; side: 1 | -1; type: 'CE' | 'PE'; k: number; lots: number; px: number; iv: number | null }

const PRESETS: [string, string, (a: number, s: number) => [1 | -1, 'CE' | 'PE', number][]][] = [
  ['Long call', 'Bullish, limited risk', (a) => [[1, 'CE', a]]],
  ['Long put', 'Bearish, limited risk', (a) => [[1, 'PE', a]]],
  ['Bull call spread', 'Bullish debit spread', (a, s) => [[1, 'CE', a], [-1, 'CE', a + 2 * s]]],
  ['Bear put spread', 'Bearish debit spread', (a, s) => [[1, 'PE', a], [-1, 'PE', a - 2 * s]]],
  ['Bull put spread', 'Bullish credit spread', (a, s) => [[-1, 'PE', a - s], [1, 'PE', a - 3 * s]]],
  ['Bear call spread', 'Bearish credit spread', (a, s) => [[-1, 'CE', a + s], [1, 'CE', a + 3 * s]]],
  ['Long straddle', 'Big move either way', (a) => [[1, 'CE', a], [1, 'PE', a]]],
  ['Short straddle', 'Range, unlimited risk', (a) => [[-1, 'CE', a], [-1, 'PE', a]]],
  ['Short strangle', 'Wide range, unlimited risk', (a, s) => [[-1, 'CE', a + 2 * s], [-1, 'PE', a - 2 * s]]],
  ['Iron condor', 'Range, limited risk', (a, s) => [[-1, 'CE', a + 2 * s], [1, 'CE', a + 4 * s], [-1, 'PE', a - 2 * s], [1, 'PE', a - 4 * s]]],
  ['Iron fly', 'Tight range, limited risk', (a, s) => [[-1, 'CE', a], [-1, 'PE', a], [1, 'CE', a + 3 * s], [1, 'PE', a - 3 * s]]],
]

let legSeq = 1

export function StrategyLab({ d }: { d: OptData }) {
  const S = d.spot ?? 0
  const lot = d.lot ?? 1
  const step = d.metrics.step ?? (d.idx === 'SENSEX' ? 100 : 50)
  const atm = d.metrics.atm ?? Math.round(S / step) * step
  const T = yearsTo(d.expiry)
  const atmIv = d.metrics.atmIv ?? 14
  const strikes = useMemo(() => d.chain.map((r) => r.k), [d.chain])
  const store = `lab.${d.idx}`
  const [legs, setLegsState] = useState<LabLeg[]>(() => {
    try {
      const x = JSON.parse(localStorage.getItem(store) || 'null')
      return x && x.expiry === d.expiry ? (x.legs as LabLeg[]) : []
    } catch {
      return []
    }
  })
  const [days, setDays] = useState(0)
  const [ivShift, setIvShift] = useState(0)
  const [hov, setHov] = useState<number | null>(null)
  const [wrap, size] = useBox()
  const cv = useRef<HTMLCanvasElement>(null)
  const setLegs = (ls: LabLeg[]) => {
    setLegsState(ls)
    localStorage.setItem(store, JSON.stringify({ expiry: d.expiry, legs: ls }))
  }

  const quote = (type: 'CE' | 'PE', k: number) => {
    const row = d.chain.find((r) => r.k === k)
    const o = type === 'CE' ? row?.ce : row?.pe
    const px = o?.ltp ?? 0
    const iv = o?.iv ?? (px > 0 ? (impliedVol(type, px, S, k, T) ?? 0) * 100 || null : null)
    return { px, iv }
  }
  const make = (side: 1 | -1, type: 'CE' | 'PE', k: number, lots = 1, px?: number): LabLeg => {
    const q = quote(type, k)
    const p = px ?? q.px
    const iv = px != null && px !== q.px ? (impliedVol(type, p, S, k, T) ?? 0) * 100 || q.iv : q.iv
    return { id: legSeq++, side, type, k, lots, px: Math.round(p * 100) / 100, iv: iv != null ? Math.round(iv * 10) / 10 : null }
  }
  const snapK = (k: number) => strikes.reduce((a, b) => (Math.abs(b - k) < Math.abs(a - k) ? b : a), strikes[0] ?? k)
  const preset = (f: (a: number, s: number) => [1 | -1, 'CE' | 'PE', number][]) =>
    setLegs(f(atm, step).map(([side, type, k]) => make(side, type, snapK(k))))
  const loadIdea = (legsIn: Leg[]) => setLegs(legsIn.map((l) => make(l.side === 'BUY' ? 1 : -1, l.type, l.strike, 1, l.price)))
  const edit = (id: number, p: Partial<LabLeg>) =>
    setLegs(legs.map((l) => {
      if (l.id !== id) return l
      const nx = { ...l, ...p }
      if (p.k != null || p.type != null) {
        const q = quote(nx.type, nx.k)
        nx.px = q.px
        nx.iv = q.iv != null ? Math.round(q.iv * 10) / 10 : null
      }
      return nx
    }))

  const calc = useMemo(() => {
    if (!legs.length || !S) return null
    const Te = Math.max(T - days / 365, 1e-7)
    const L = legs.map((l) => ({ ...l, q: l.side * l.lots * lot, sig: Math.max(0.01, ((l.iv ?? atmIv) + ivShift) / 100) }))
    const atExp = (x: number) => L.reduce((s, l) => s + l.q * (Math.max(0, l.type === 'CE' ? x - l.k : l.k - x) - l.px), 0)
    const atT = (x: number) => L.reduce((s, l) => s + l.q * (bs(l.type, x, l.k, Te, l.sig).price - l.px), 0)
    const g = L.reduce((a, l) => {
      const x = bs(l.type, S, l.k, T, l.sig)
      return { delta: a.delta + l.q * x.delta, gamma: a.gamma + l.q * x.gamma, theta: a.theta + l.q * x.theta, vega: a.vega + l.q * x.vega }
    }, { delta: 0, gamma: 0, theta: 0, vega: 0 })
    const net = L.reduce((s, l) => s - l.q * l.px, 0) // + credit, - debit
    let maxP = -Infinity
    let maxL = Infinity
    const bes: number[] = []
    const a = S * 0.6
    const b = S * 1.4
    let prev = atExp(a)
    for (let j = 0; j <= 2000; j++) {
      const x = a + ((b - a) * j) / 2000
      const v = atExp(x)
      maxP = Math.max(maxP, v)
      maxL = Math.min(maxL, v)
      if (j && Math.sign(v) !== Math.sign(prev) && v !== 0) {
        const x0 = a + ((b - a) * (j - 1)) / 2000
        bes.push(x0 + ((x - x0) * (0 - prev)) / (v - prev))
      }
      prev = v
    }
    const upSlope = atExp(S * 1.5) - atExp(S * 1.4)
    const dnSlope = atExp(S * 0.5) - atExp(S * 0.6)
    const unlimP = upSlope > 1e-6
    const unlimL = upSlope < -1e-6
    const pop = probProfit(atExp, S, T, Math.max(0.01, (atmIv + ivShift) / 100))
    const sd = S * Math.max(0.01, (atmIv + ivShift) / 100) * Math.sqrt(T)
    const lots = legs.reduce((s, l) => s + l.lots, 0)
    return { atExp, atT, g, net, maxP, maxL, unlimP, unlimL, dnSlope, bes, pop, sd, Te, lots, shortLegs: legs.some((l) => l.side < 0) }
  }, [legs, S, T, days, ivShift, lot, atmIv])

  // payoff chart
  useEffect(() => {
    const { w, h } = size
    const canvas = cv.current
    if (!canvas || w < 60 || h < 60) return
    const ctx = prepCanvas(canvas, w, h)
    if (!calc) {
      ctx.fillStyle = MUTED
      ctx.font = `600 13px ${FONT_LABEL}`
      ctx.textAlign = 'center'
      ctx.fillText('Pick a preset, load an idea, or add legs', w / 2, h / 2)
      return
    }
    const L = 8
    const R = w - 64
    const TOP = 10
    const B = h - 20
    const far = Math.max(...legs.map((l) => Math.abs(l.k - S)), 0)
    const half = Math.max(S * 0.035, 2.6 * calc.sd, far * 1.3)
    const lo = S - half
    const hi = S + half
    const N = 320
    const xs = Array.from({ length: N + 1 }, (_, j) => lo + ((hi - lo) * j) / N)
    const ye = xs.map(calc.atExp)
    const yt = xs.map(calc.atT)
    let ymin = Math.min(...ye, ...yt, 0)
    let ymax = Math.max(...ye, ...yt, 0)
    const pad = (ymax - ymin) * 0.08 || 1
    ymin -= pad
    ymax += pad
    const X = (x: number) => L + ((x - lo) / (hi - lo)) * (R - L)
    const Y = (v: number) => TOP + ((ymax - v) / (ymax - ymin)) * (B - TOP)
    // ±1σ band
    ctx.fillStyle = 'rgba(255,196,0,0.05)'
    ctx.fillRect(X(S - calc.sd), TOP, X(S + calc.sd) - X(S - calc.sd), B - TOP)
    ctx.font = `10px ${FONT_MONO}`
    ctx.textBaseline = 'middle'
    for (const t of niceTicks(ymin, ymax, 6)) {
      const y = Math.round(Y(t)) + 0.5
      ctx.strokeStyle = GRID
      ctx.beginPath()
      ctx.moveTo(L, y)
      ctx.lineTo(R, y)
      ctx.stroke()
      ctx.fillStyle = MUTED
      ctx.textAlign = 'left'
      ctx.fillText(Math.abs(t) >= 1e5 ? `${(t / 1e5).toFixed(1)}L` : Math.abs(t) >= 1e3 ? `${(t / 1e3).toFixed(0)}K` : t.toFixed(0), R + 6, y)
    }
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    for (const t of niceTicks(lo, hi, 8)) {
      ctx.fillStyle = MUTED
      ctx.fillText(strike(t), X(t), h - 5)
    }
    // profit / loss areas under the expiry line
    const poly = () => {
      ctx.beginPath()
      ctx.moveTo(X(xs[0]), Y(0))
      xs.forEach((x, j) => ctx.lineTo(X(x), Y(ye[j])))
      ctx.lineTo(X(xs[N]), Y(0))
      ctx.closePath()
    }
    ctx.save()
    ctx.beginPath()
    ctx.rect(L, TOP, R - L, Y(0) - TOP)
    ctx.clip()
    poly()
    ctx.fillStyle = rgba(BULL, 0.16)
    ctx.fill()
    ctx.restore()
    ctx.save()
    ctx.beginPath()
    ctx.rect(L, Y(0), R - L, B - Y(0))
    ctx.clip()
    poly()
    ctx.fillStyle = rgba(BEAR, 0.16)
    ctx.fill()
    ctx.restore()
    ctx.strokeStyle = 'rgba(200,210,225,0.4)'
    ctx.beginPath()
    ctx.moveTo(L, Math.round(Y(0)) + 0.5)
    ctx.lineTo(R, Math.round(Y(0)) + 0.5)
    ctx.stroke()
    const line = (ys: number[], color: string, width: number, dash: number[] = []) => {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.setLineDash(dash)
      ctx.beginPath()
      xs.forEach((x, j) => (j ? ctx.lineTo(X(x), Y(ys[j])) : ctx.moveTo(X(x), Y(ys[j]))))
      ctx.stroke()
      ctx.setLineDash([])
      ctx.lineWidth = 1
    }
    line(yt, 'rgba(255,154,77,0.95)', 1.5, [5, 3])
    line(ye, TEXT, 1.8)
    // spot and breakevens
    ctx.strokeStyle = rgba(ACCENT, 0.9)
    ctx.setLineDash([3, 3])
    ctx.beginPath()
    ctx.moveTo(Math.round(X(S)) + 0.5, TOP)
    ctx.lineTo(Math.round(X(S)) + 0.5, B)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.font = `700 10px ${FONT_LABEL}`
    ctx.fillStyle = rgba(ACCENT, 1)
    ctx.textAlign = 'left'
    ctx.fillText(`SPOT ${strike(S)}`, X(S) + 4, TOP + 10)
    for (const be of calc.bes) {
      if (be < lo || be > hi) continue
      ctx.fillStyle = '#ffc400'
      ctx.beginPath()
      ctx.arc(X(be), Y(0), 3.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.textAlign = 'center'
      ctx.font = `700 9.5px ${FONT_MONO}`
      ctx.fillText(strike(be), X(be), Y(0) + (Y(0) > B - 20 ? -8 : 14))
    }
    if (hov != null && hov >= L && hov <= R) {
      const x = lo + ((hov - L) / (R - L)) * (hi - lo)
      const e = calc.atExp(x)
      const t = calc.atT(x)
      ctx.strokeStyle = 'rgba(230,237,243,0.3)'
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(hov + 0.5, TOP)
      ctx.lineTo(hov + 0.5, B)
      ctx.stroke()
      ctx.setLineDash([])
      const lines = [`${d.name} at ${strike(x)} (${((x / S - 1) * 100).toFixed(2)}%)`, `at expiry ${rupees(e)}`, `${days ? `in ${days}d` : 'today'} ${rupees(t)}`]
      ctx.font = `600 11px ${FONT_MONO}`
      const tw = Math.max(...lines.map((s) => ctx.measureText(s).width)) + 16
      const tx = hov + 12 + tw > R ? hov - 12 - tw : hov + 12
      ctx.fillStyle = 'rgba(10,15,25,0.94)'
      ctx.fillRect(tx, TOP + 18, tw, 54)
      lines.forEach((s, j) => {
        ctx.fillStyle = j === 0 ? TEXT : j === 1 ? (e >= 0 ? rgba(BULL, 1) : rgba(BEAR, 1)) : 'rgba(255,154,77,1)'
        ctx.textAlign = 'left'
        ctx.fillText(s, tx + 8, TOP + 34 + j * 16)
      })
    }
  }, [calc, size, hov, legs, S, d.name, days])

  const sg = d.suggestions ?? {}
  const ideas: [string, Leg[] | undefined][] = [
    ['INTRADAY BUY', sg.intraday?.buy?.legs], ['INTRADAY SELL', sg.intraday?.sell?.legs],
    ['POSITIONAL BUY', sg.positional?.buy?.legs], ['POSITIONAL SELL', sg.positional?.sell?.legs],
  ]
  const daysMax = Math.max(0, Math.floor(T * 365))
  return (
    <div className="lab" data-tip-scope="lab">
      <div className="lab-presets">
        {PRESETS.map(([n, sub, f]) => (
          <button key={n} data-tip={`lab.p.${n}`} data-tip-now={sub} onClick={() => preset(f)}>{n}</button>
        ))}
      </div>
      <div className="lab-ideas">
        <small data-tip="lab.ideas">LOAD IDEA</small>
        {ideas.map(([n, ls]) => (
          <button key={n} disabled={!ls?.length} onClick={() => ls && loadIdea(ls)} data-tip="lab.ideas"
                  data-tip-now={ls?.length ? `${n}: ${ls.map((l) => `${l.side} ${l.strike} ${l.type} @ ${l.price}`).join(' + ')}` : `${n}: no idea right now`}>{n}</button>
        ))}
        <span className="grow" />
        <button data-tip="lab.add" onClick={() => setLegs([...legs, make(1, 'CE', atm)])}>+ CE</button>
        <button data-tip="lab.add" onClick={() => setLegs([...legs, make(1, 'PE', atm)])}>+ PE</button>
        {legs.length > 0 && <button onClick={() => setLegs([])}>clear</button>}
      </div>
      {legs.length > 0 && (
        <table className="lab-legs">
          <thead>
            <tr><th>SIDE</th><th>LOTS</th><th>STRIKE</th><th>TYPE</th><th>PREMIUM</th><th>IV %</th><th data-tip="lab.delta">Δ</th><th /></tr>
          </thead>
          <tbody>
            {legs.map((l) => {
              const g = bs(l.type, S, l.k, T, Math.max(0.01, ((l.iv ?? atmIv) + ivShift) / 100))
              return (
                <tr key={l.id}>
                  <td><button className={`lab-side ${l.side > 0 ? 'b' : 's'}`} onClick={() => edit(l.id, { side: l.side > 0 ? -1 : 1 })}>{l.side > 0 ? 'BUY' : 'SELL'}</button></td>
                  <td><input type="number" min={1} value={l.lots} onChange={(e) => edit(l.id, { lots: Math.max(1, Number(e.target.value) || 1) })} /></td>
                  <td>
                    <select value={l.k} onChange={(e) => edit(l.id, { k: Number(e.target.value) })}>
                      {!strikes.includes(l.k) && <option value={l.k}>{strike(l.k)}</option>}
                      {strikes.map((k) => <option key={k} value={k}>{strike(k)}{k === atm ? ' ATM' : ''}</option>)}
                    </select>
                  </td>
                  <td><button className={`lab-type ${l.type === 'CE' ? 'ce' : 'pe'}`} onClick={() => edit(l.id, { type: l.type === 'CE' ? 'PE' : 'CE' })}>{l.type}</button></td>
                  <td><input type="number" step="0.05" value={l.px} onChange={(e) => {
                    const px = Number(e.target.value) || 0
                    const iv = impliedVol(l.type, px, S, l.k, T)
                    edit(l.id, { px, iv: iv != null ? Math.round(iv * 1000) / 10 : l.iv })
                  }} /></td>
                  <td><input type="number" step="0.5" value={l.iv ?? ''} onChange={(e) => edit(l.id, { iv: e.target.value === '' ? null : Number(e.target.value) })} /></td>
                  <td className="mono">{(l.side * g.delta).toFixed(2)}</td>
                  <td><button className="lab-x" onClick={() => setLegs(legs.filter((x) => x.id !== l.id))}>×</button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <div className="lab-chart" ref={wrap}>
        <canvas ref={cv} data-tip="lab.chart" onMouseMove={(e) => setHov(e.clientX - e.currentTarget.getBoundingClientRect().left)} onMouseLeave={() => setHov(null)} />
      </div>
      <div className="lab-sliders">
        <label data-tip="lab.days">
          <span>{days ? `IN ${days} DAY${days === 1 ? '' : 'S'}` : 'TODAY'}</span>
          <input type="range" min={0} max={daysMax} value={Math.min(days, daysMax)} onChange={(e) => setDays(Number(e.target.value))} disabled={!daysMax} />
        </label>
        <label data-tip="lab.ivshift">
          <span>IV {ivShift >= 0 ? '+' : ''}{ivShift} pts</span>
          <input type="range" min={-10} max={10} value={ivShift} onChange={(e) => setIvShift(Number(e.target.value))} />
        </label>
        <span className="lab-key"><i className="k-exp" /> at expiry <i className="k-t" /> {days ? `in ${days}d` : 'today'} <i className="k-sd" /> ±1σ move</span>
      </div>
      {calc && (
        <div className="lab-stats">
          <div><small>{calc.net >= 0 ? 'NET CREDIT' : 'NET DEBIT'}</small><b className={calc.net >= 0 ? 'up' : 'down'}>{rupees(Math.abs(calc.net))}</b></div>
          <div><small>MAX PROFIT</small><b className="up">{calc.unlimP ? 'Unlimited' : rupees(calc.maxP)}</b></div>
          <div><small>MAX LOSS</small><b className="down">{calc.unlimL ? 'Unlimited' : rupees(calc.maxL)}{!calc.unlimL && calc.dnSlope < -1e-6 ? '+' : ''}</b></div>
          <div><small>BREAKEVEN</small><b>{calc.bes.length ? calc.bes.map((x) => strike(x)).join(' · ') : '—'}</b></div>
          <div><small>REWARD : RISK</small><b>{!calc.unlimP && !calc.unlimL && calc.maxL < 0 ? `${(calc.maxP / -calc.maxL).toFixed(2)}` : '—'}</b></div>
          <div>
            <small>PROB. OF PROFIT</small><b>{(calc.pop * 100).toFixed(0)}%</b>
          </div>
          <div><small>NET DELTA</small><b>{num(calc.g.delta, 1)}</b></div>
          <div><small>NET GAMMA</small><b>{num(calc.g.gamma, 3)}</b></div>
          <div><small>THETA / DAY</small><b className={calc.g.theta >= 0 ? 'up' : 'down'}>{rupees(calc.g.theta)}</b></div>
          <div><small>VEGA / 1%</small><b className={calc.g.vega >= 0 ? 'up' : 'down'}>{rupees(calc.g.vega)}</b></div>
        </div>
      )}
      <div className="lab-note">
        Black-Scholes with each leg's IV (r 6.5%), {lot} per lot, {d.expiry ?? '—'} expiry. Quotes are the last traded prices; real fills differ.
        {calc?.shortLegs ? ' Short options need SPAN + exposure margin: check your broker. ' : ' '}
        Paper analysis only.
      </div>
    </div>
  )
}

// ---- IV smile ---------------------------------------------------------------------------------------------
export function IvSmile({ d }: { d: OptData }) {
  const [wrap, size] = useBox()
  const cv = useRef<HTMLCanvasElement>(null)
  const [hov, setHov] = useState<number | null>(null)
  const S = d.spot ?? 0
  const step = d.metrics.step ?? 50
  const atm = d.metrics.atm ?? S
  const rows = d.chain.filter((r) => Math.abs(r.k - atm) <= step * 14)
  const skew = useMemo(() => {
    const otm = (type: 'CE' | 'PE') => rows
      .filter((r) => (type === 'CE' ? r.k >= atm + 2 * step && r.k <= atm + 5 * step : r.k <= atm - 2 * step && r.k >= atm - 5 * step))
      .map((r) => (type === 'CE' ? r.ce?.iv : r.pe?.iv))
      .filter((v): v is number => v != null && v > 0)
    const c = otm('CE')
    const p = otm('PE')
    if (!c.length || !p.length) return null
    return p.reduce((a, b) => a + b, 0) / p.length - c.reduce((a, b) => a + b, 0) / c.length
  }, [rows, atm, step])

  useEffect(() => {
    const { w, h } = size
    const canvas = cv.current
    if (!canvas || w < 60 || h < 60) return
    const ctx = prepCanvas(canvas, w, h)
    const pts = rows.flatMap((r) => [r.ce?.iv, r.pe?.iv]).filter((v): v is number => v != null && v > 0)
    if (rows.length < 3 || !pts.length) {
      ctx.fillStyle = MUTED
      ctx.font = `600 13px ${FONT_LABEL}`
      ctx.textAlign = 'center'
      ctx.fillText('No implied volatility in the chain yet', w / 2, h / 2)
      return
    }
    const L = 10
    const R = w - 50
    const TOP = 26
    const B = h - 22
    const k0 = rows[0].k
    const k1 = rows[rows.length - 1].k
    // Fyers gives one IV per strike (the same for its call and put): then one curve, puts' side left of spot
    const same = rows.every((r) => r.ce?.iv == null || r.pe?.iv == null || Math.abs(r.ce.iv - r.pe.iv) < 0.01)
    let lo = Math.min(...pts)
    let hi = Math.max(...pts)
    const mid0 = (lo + hi) / 2
    if (hi - lo < 2) {            // a flat smile should look flat
      lo = mid0 - 1
      hi = mid0 + 1
    }
    const pad = (hi - lo) * 0.12
    lo -= pad
    hi += pad
    const X = (k: number) => L + ((k - k0) / (k1 - k0 || 1)) * (R - L)
    const Y = (v: number) => TOP + ((hi - v) / (hi - lo)) * (B - TOP)
    ctx.font = `10px ${FONT_MONO}`
    ctx.textBaseline = 'middle'
    for (const t of niceTicks(lo, hi, 5)) {
      ctx.strokeStyle = GRID
      ctx.beginPath()
      ctx.moveTo(L, Math.round(Y(t)) + 0.5)
      ctx.lineTo(R, Math.round(Y(t)) + 0.5)
      ctx.stroke()
      ctx.fillStyle = MUTED
      ctx.textAlign = 'left'
      ctx.fillText(`${t.toFixed(1)}%`, R + 6, Y(t))
    }
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    const every = Math.max(1, Math.ceil(rows.length / 9))
    rows.forEach((r, j) => {
      if (j % every) return
      ctx.fillStyle = r.k === atm ? TEXT : MUTED
      ctx.fillText(strike(r.k), X(r.k), h - 6)
    })
    ctx.strokeStyle = rgba(ACCENT, 0.8)
    ctx.setLineDash([3, 3])
    ctx.beginPath()
    ctx.moveTo(Math.round(X(S)) + 0.5, TOP)
    ctx.lineTo(Math.round(X(S)) + 0.5, B)
    ctx.stroke()
    ctx.setLineDash([])
    const curve = (get: (r: (typeof rows)[number]) => Num, color: string) => {
      ctx.strokeStyle = color
      ctx.lineWidth = 1.8
      ctx.beginPath()
      let on = false
      for (const r of rows) {
        const v = get(r)
        if (v == null || v <= 0) continue
        if (on) ctx.lineTo(X(r.k), Y(v))
        else ctx.moveTo(X(r.k), Y(v))
        on = true
      }
      ctx.stroke()
      ctx.lineWidth = 1
      ctx.fillStyle = color
      for (const r of rows) {
        const v = get(r)
        if (v == null || v <= 0) continue
        ctx.beginPath()
        ctx.arc(X(r.k), Y(v), 2.4, 0, Math.PI * 2)
        ctx.fill()
      }
    }
    ctx.font = `700 10.5px ${FONT_LABEL}`
    ctx.textAlign = 'left'
    if (same) {
      curve((r) => r.ce?.iv ?? r.pe?.iv, 'rgba(255,154,77,0.95)')
      ctx.fillStyle = 'rgba(255,154,77,1)'
      ctx.fillText('IMPLIED VOLATILITY BY STRIKE', L + 2, 14)
      ctx.fillStyle = rgba(ACCENT, 1)
      ctx.fillText(`SPOT ${strike(S)}`, L + 190, 14)
      ctx.font = `600 10px ${FONT_LABEL}`
      ctx.fillStyle = rgba(BULL, 0.8)
      ctx.fillText('◀ OTM PUTS', L + 4, B - 6)
      ctx.fillStyle = rgba(BEAR, 0.8)
      ctx.textAlign = 'right'
      ctx.fillText('OTM CALLS ▶', R - 4, B - 6)
    } else {
      curve((r) => r.ce?.iv, rgba(BEAR, 0.95))
      curve((r) => r.pe?.iv, rgba(BULL, 0.95))
      ctx.fillStyle = rgba(BEAR, 1)
      ctx.fillText('CALL IV', L + 2, 14)
      ctx.fillStyle = rgba(BULL, 1)
      ctx.fillText('PUT IV', L + 56, 14)
      ctx.fillStyle = rgba(ACCENT, 1)
      ctx.fillText(`SPOT ${strike(S)}`, L + 104, 14)
    }
    if (hov != null && hov >= L && hov <= R) {
      const k = k0 + ((hov - L) / (R - L)) * (k1 - k0)
      const r = rows.reduce((a, b) => (Math.abs(b.k - k) < Math.abs(a.k - k) ? b : a))
      const x = X(r.k)
      ctx.strokeStyle = 'rgba(230,237,243,0.3)'
      ctx.beginPath()
      ctx.moveTo(Math.round(x) + 0.5, TOP)
      ctx.lineTo(Math.round(x) + 0.5, B)
      ctx.stroke()
      const lines = same
        ? [`${strike(r.k)}${r.k === atm ? ' ATM' : ''} · IV ${num(r.ce?.iv ?? r.pe?.iv, 2)}%`, `CE ${num(r.ce?.ltp)} · Δ ${num(r.ce?.delta)}`, `PE ${num(r.pe?.ltp)} · Δ ${num(r.pe?.delta)}`]
        : [`${strike(r.k)}${r.k === atm ? ' ATM' : ''}`, `CE IV ${num(r.ce?.iv, 1)} · ${num(r.ce?.ltp)}`, `PE IV ${num(r.pe?.iv, 1)} · ${num(r.pe?.ltp)}`]
      ctx.font = `600 11px ${FONT_MONO}`
      const tw = Math.max(...lines.map((s) => ctx.measureText(s).width)) + 16
      const tx = clamp(x + 10, L, R - tw)
      ctx.fillStyle = 'rgba(10,15,25,0.94)'
      ctx.fillRect(tx, TOP + 4, tw, 52)
      lines.forEach((s, j) => {
        ctx.fillStyle = j === 0 ? TEXT : j === 1 ? rgba(BEAR, 1) : rgba(BULL, 1)
        ctx.fillText(s, tx + 8, TOP + 20 + j * 15)
      })
    }
  }, [rows, size, hov, S, atm])

  return (
    <div className="lab-iv">
      <div className="lab-chart" ref={wrap}>
        <canvas ref={cv} data-tip="iv.chart" onMouseMove={(e) => setHov(e.clientX - e.currentTarget.getBoundingClientRect().left)} onMouseLeave={() => setHov(null)} />
      </div>
      <div className="lab-note">
        ATM IV <b>{num(d.metrics.atmIv, 1)}%</b>
        {skew != null && (
          <> · put skew <b className={skew > 0 ? 'down' : 'up'}>{skew >= 0 ? '+' : ''}{skew.toFixed(2)} vol pts</b>{' '}
            ({skew > 1 ? 'puts priced richer than calls: the market pays up for downside protection' : skew < -1 ? 'calls priced richer than puts: upside demand' : 'balanced'})</>
        )}
        {' '}· IV well above recent levels favours option sellers; low IV favours buyers.
      </div>
    </div>
  )
}

// ---- intraday flow: spot with the OI walls, PCR, straddle and IV through the day ---------------------------
export function IntradayFlow({ d }: { d: OptData }) {
  const [wrap, size] = useBox()
  const cv = useRef<HTMLCanvasElement>(null)
  const [hov, setHov] = useState<number | null>(null)
  const pts = d.series.filter((p) => p.spot != null)

  useEffect(() => {
    const { w, h } = size
    const canvas = cv.current
    if (!canvas || w < 60 || h < 80) return
    const ctx = prepCanvas(canvas, w, h)
    if (pts.length < 2) {
      ctx.fillStyle = MUTED
      ctx.font = `600 13px ${FONT_LABEL}`
      ctx.textAlign = 'center'
      ctx.fillText('The intraday record starts once the market opens and the app polls the chain', w / 2, h / 2)
      return
    }
    const L = 10
    const R = w - 62
    const B = h - 18
    const panes = [
      { y0: 8, y1: (B - 8) * 0.52 + 8 },
      { y0: (B - 8) * 0.52 + 22, y1: (B - 8) * 0.76 + 8 },
      { y0: (B - 8) * 0.76 + 22, y1: B },
    ]
    const X = (i: number) => L + (i / 375) * (R - L)
    // values outside rng break the line (a wall far from the price is named in the title instead)
    const draw = (vals: { i: number; v: number }[], P: (v: number) => number, color: string, width = 1.4, step = false,
                  rng?: [number, number]) => {
      if (vals.length < 1) return
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      let prev: { i: number; v: number } | null = null
      for (const p of vals) {
        if (rng && (p.v < rng[0] || p.v > rng[1])) {
          prev = null
          continue
        }
        if (!prev) ctx.moveTo(X(p.i), P(p.v))
        else if (step) {
          ctx.lineTo(X(p.i), P(prev.v))
          ctx.lineTo(X(p.i), P(p.v))
        } else ctx.lineTo(X(p.i), P(p.v))
        prev = p
      }
      ctx.stroke()
      ctx.lineWidth = 1
    }
    const pick = (k: 'spot' | 'sup' | 'res' | 'mp' | 'pcr' | 'straddle' | 'iv') =>
      pts.filter((p) => p[k] != null).map((p) => ({ i: p.i, v: p[k] as number }))
    const axis = (y0: number, y1: number, lo: number, hi: number, fmt: (v: number) => string, n = 4) => {
      const P = (v: number) => y0 + ((hi - v) / (hi - lo || 1)) * (y1 - y0)
      ctx.font = `9.5px ${FONT_MONO}`
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      for (const t of niceTicks(lo, hi, n)) {
        const y = Math.round(P(t)) + 0.5
        if (y < y0 - 1 || y > y1 + 1) continue
        ctx.strokeStyle = GRID
        ctx.beginPath()
        ctx.moveTo(L, y)
        ctx.lineTo(R, y)
        ctx.stroke()
        ctx.fillStyle = MUTED
        ctx.fillText(fmt(t), R + 5, y)
      }
      return P
    }
    const title = (y: number, parts: [string, string][]) => {
      let x = L + 2
      ctx.font = `700 9.5px ${FONT_LABEL}`
      ctx.textBaseline = 'top'
      ctx.textAlign = 'left'
      for (const [t, c] of parts) {
        ctx.fillStyle = c
        ctx.fillText(t, x, y)
        x += ctx.measureText(t).width + 10
      }
    }
    // pane 1: spot with support / resistance / max pain
    const spot = pick('spot')
    const sup = pick('sup')
    const res = pick('res')
    const mp = pick('mp')
    const all1 = [...spot, ...sup, ...res, ...mp].map((p) => p.v)
    const smin = Math.min(...spot.map((p) => p.v))
    const smax = Math.max(...spot.map((p) => p.v))
    const lo1 = Math.max(Math.min(...all1), smin - (smax - smin) * 1.5 - 1)
    const hi1 = Math.min(Math.max(...all1), smax + (smax - smin) * 1.5 + 1)
    const r1: [number, number] = [lo1 - (hi1 - lo1) * 0.05, hi1 + (hi1 - lo1) * 0.05]
    const P1 = axis(panes[0].y0 + 16, panes[0].y1, r1[0], r1[1], (v) => strike(v))
    ctx.save()
    ctx.beginPath()
    ctx.rect(L, panes[0].y0 + 14, R - L, panes[0].y1 - panes[0].y0 - 14)
    ctx.clip()
    draw(res, P1, rgba(BEAR, 0.85), 1.4, true, r1)
    draw(sup, P1, rgba(BULL, 0.85), 1.4, true, r1)
    draw(mp, P1, 'rgba(255,196,0,0.8)', 1.2, true, r1)
    draw(spot, P1, TEXT, 1.6)
    ctx.restore()
    const now = (xs: { v: number }[]) => (xs.length ? strike(xs[xs.length - 1].v) : '—')
    title(panes[0].y0, [[`${d.name} ${now(spot)}`, TEXT], [`CALL WALL ${now(res)}`, rgba(BEAR, 1)], [`PUT WALL ${now(sup)}`, rgba(BULL, 1)],
      [`MAX PAIN ${now(mp)}`, 'rgba(255,196,0,1)']])
    // pane 2: PCR
    const pcr = pick('pcr')
    if (pcr.length) {
      const lo = Math.min(...pcr.map((p) => p.v), 0.9)
      const hi = Math.max(...pcr.map((p) => p.v), 1.1)
      const P = axis(panes[1].y0 + 14, panes[1].y1, lo, hi, (v) => v.toFixed(2), 3)
      ctx.strokeStyle = 'rgba(200,210,225,0.35)'
      ctx.setLineDash([2, 3])
      ctx.beginPath()
      ctx.moveTo(L, Math.round(P(1)) + 0.5)
      ctx.lineTo(R, Math.round(P(1)) + 0.5)
      ctx.stroke()
      ctx.setLineDash([])
      draw(pcr, P, 'rgba(190,140,255,0.95)', 1.5)
    }
    title(panes[1].y0, [['PCR (OI)', 'rgba(190,140,255,1)'], ['above 1 = more put writing (support), below 1 = call writing (cap)', MUTED]])
    // pane 3: ATM straddle (left scale) and IV (labels only)
    const str = pick('straddle')
    const iv = pick('iv')
    if (str.length) {
      const lo = Math.min(...str.map((p) => p.v))
      const hi = Math.max(...str.map((p) => p.v))
      const P = axis(panes[2].y0 + 14, panes[2].y1, lo - (hi - lo) * 0.1 - 0.5, hi + (hi - lo) * 0.1 + 0.5, (v) => v.toFixed(0), 3)
      draw(str, P, 'rgba(255,154,77,0.95)', 1.5)
    }
    if (iv.length) {
      const lo = Math.min(...iv.map((p) => p.v))
      const hi = Math.max(...iv.map((p) => p.v))
      const P = (v: number) => panes[2].y0 + 14 + ((hi + 0.3 - v) / (hi - lo + 0.6)) * (panes[2].y1 - panes[2].y0 - 14)
      draw(iv, P, rgba(ACCENT, 0.85), 1.2)
    }
    title(panes[2].y0, [['ATM STRADDLE', 'rgba(255,154,77,1)'], ['ATM IV', rgba(ACCENT, 1)],
      [str.length ? '' : 'recorded from the next restart on', MUTED]])
    // time axis
    ctx.font = `9.5px ${FONT_MONO}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = MUTED
    for (let i = 45; i <= 375; i += 60) ctx.fillText(minuteLabel(i), X(i), h - 4)
    // hover
    if (hov != null && hov >= L && hov <= R) {
      const i = Math.round(((hov - L) / (R - L)) * 375)
      const p = pts.reduce((a, b) => (Math.abs(b.i - i) < Math.abs(a.i - i) ? b : a))
      const x = X(p.i)
      ctx.strokeStyle = 'rgba(230,237,243,0.3)'
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(Math.round(x) + 0.5, 8)
      ctx.lineTo(Math.round(x) + 0.5, B)
      ctx.stroke()
      ctx.setLineDash([])
      const lines = [
        `${minuteLabel(p.i)}  ${d.name} ${num(p.spot)}`,
        `wall ${strike(p.res)} / ${strike(p.sup)} · max pain ${strike(p.mp)}`,
        `PCR ${num(p.pcr)} · straddle ${num(p.straddle)} · IV ${num(p.iv, 1)}`,
      ]
      ctx.font = `600 11px ${FONT_MONO}`
      const tw = Math.max(...lines.map((s) => ctx.measureText(s).width)) + 16
      const tx = x + 12 + tw > R ? x - 12 - tw : x + 12
      ctx.fillStyle = 'rgba(10,15,25,0.94)'
      ctx.fillRect(tx, 24, tw, 52)
      ctx.textAlign = 'left'
      lines.forEach((s, j) => {
        ctx.fillStyle = j === 0 ? TEXT : MUTED
        ctx.fillText(s, tx + 8, 40 + j * 15)
      })
    }
  }, [pts, size, hov, d.name])

  return (
    <div className="lab-flow">
      <div className="lab-chart" ref={wrap}>
        <canvas ref={cv} data-tip="flow.spot" onMouseMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect()
          const B = b.height - 18
          const y = e.clientY - b.top
          setTip(e.currentTarget, y < (B - 8) * 0.52 + 15 ? 'flow.spot' : y < (B - 8) * 0.76 + 15 ? 'flow.pcr' : 'flow.straddle')
          setHov(e.clientX - b.left)
        }} onMouseLeave={() => setHov(null)} />
      </div>
      <div className="lab-note">
        Watch the walls move: a rising put wall (support) with a rising PCR is put writers stepping up; a falling call wall is call writers pressing.
        A straddle that falls while the index trends means sellers are being paid; a rising straddle means the move is being priced in.
      </div>
    </div>
  )
}

// ---- journal stats ----------------------------------------------------------------------------------------
interface Agg { n: number; wins: number; pnl: number; gw: number; gl: number }
const agg = (xs: Trade[]): Agg => xs.reduce((a, t) => {
  const p = t.pnl ?? 0
  return { n: a.n + 1, wins: a.wins + (p > 0 ? 1 : 0), pnl: a.pnl + p, gw: a.gw + Math.max(p, 0), gl: a.gl + Math.min(p, 0) }
}, { n: 0, wins: 0, pnl: 0, gw: 0, gl: 0 })

export function JournalStats({ j }: { j: Journal | null }) {
  const [wrap, size] = useBox()
  const cv = useRef<HTMLCanvasElement>(null)
  const closed = useMemo(
    () => (j?.trades ?? []).filter((t) => t.pnl != null).sort((a, b) => `${a.d} ${a.exit_t ?? a.t}`.localeCompare(`${b.d} ${b.exit_t ?? b.t}`)),
    [j],
  )
  const st = useMemo(() => {
    const a = agg(closed)
    let eq = 0
    let peak = 0
    let dd = 0
    let streak = 0
    let worstStreak = 0
    const curve = closed.map((t) => {
      eq += t.pnl ?? 0
      peak = Math.max(peak, eq)
      dd = Math.min(dd, eq - peak)
      streak = (t.pnl ?? 0) <= 0 ? streak + 1 : 0
      worstStreak = Math.max(worstStreak, streak)
      return eq
    })
    const wins = closed.filter((t) => (t.pnl ?? 0) > 0)
    const losses = closed.filter((t) => (t.pnl ?? 0) <= 0)
    const avgW = wins.length ? a.gw / wins.length : null
    const avgL = losses.length ? a.gl / losses.length : null
    const best = closed.reduce<Trade | null>((m, t) => (!m || (t.pnl ?? 0) > (m.pnl ?? 0) ? t : m), null)
    const worst = closed.reduce<Trade | null>((m, t) => (!m || (t.pnl ?? 0) < (m.pnl ?? 0) ? t : m), null)
    return { a, curve, dd, worstStreak, avgW, avgL, best, worst }
  }, [closed])
  const splits = useMemo(() => {
    const by = (f: (t: Trade) => string) => {
      const m = new Map<string, Trade[]>()
      for (const t of closed) m.set(f(t), [...(m.get(f(t)) ?? []), t])
      return [...m.entries()].sort().map(([k, v]) => [k, agg(v)] as const)
    }
    return [
      ['SOURCE', by((t) => (t.src === 'AI' ? 'AI trader' : 'Rules'))],
      ['HORIZON', by((t) => t.horizon)],
      ['SIDE', by((t) => (t.side === 'BUY' ? 'Option buying' : 'Option selling'))],
      ['INDEX', by((t) => t.idx)],
    ] as const
  }, [closed])

  useEffect(() => {
    const { w, h } = size
    const canvas = cv.current
    if (!canvas || w < 60 || h < 40) return
    const ctx = prepCanvas(canvas, w, h)
    const c = st.curve
    if (c.length < 2) {
      ctx.fillStyle = MUTED
      ctx.font = `600 12px ${FONT_LABEL}`
      ctx.textAlign = 'center'
      ctx.fillText('The equity curve appears after two closed paper trades', w / 2, h / 2)
      return
    }
    const L = 6
    const R = w - 56
    const TOP = 8
    const B = h - 8
    const lo = Math.min(0, ...c)
    const hi = Math.max(0, ...c)
    const X = (j: number) => L + (j / (c.length - 1)) * (R - L)
    const Y = (v: number) => TOP + ((hi - v) / (hi - lo || 1)) * (B - TOP)
    ctx.font = `9.5px ${FONT_MONO}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    for (const t of niceTicks(lo, hi, 4)) {
      ctx.strokeStyle = GRID
      ctx.beginPath()
      ctx.moveTo(L, Math.round(Y(t)) + 0.5)
      ctx.lineTo(R, Math.round(Y(t)) + 0.5)
      ctx.stroke()
      ctx.fillStyle = MUTED
      ctx.fillText(Math.abs(t) >= 1e5 ? `${(t / 1e5).toFixed(1)}L` : Math.abs(t) >= 1e3 ? `${(t / 1e3).toFixed(0)}K` : t.toFixed(0), R + 5, Y(t))
    }
    const up = c[c.length - 1] >= 0
    const g = ctx.createLinearGradient(0, TOP, 0, B)
    g.addColorStop(0, rgba(up ? BULL : BEAR, 0.25))
    g.addColorStop(1, rgba(up ? BULL : BEAR, 0))
    ctx.beginPath()
    ctx.moveTo(X(0), Y(0))
    c.forEach((v, j) => ctx.lineTo(X(j), Y(v)))
    ctx.lineTo(X(c.length - 1), Y(0))
    ctx.closePath()
    ctx.fillStyle = g
    ctx.fill()
    ctx.strokeStyle = rgba(up ? BULL : BEAR, 0.95)
    ctx.lineWidth = 1.6
    ctx.beginPath()
    c.forEach((v, j) => (j ? ctx.lineTo(X(j), Y(v)) : ctx.moveTo(X(j), Y(v))))
    ctx.stroke()
    ctx.lineWidth = 1
    ctx.strokeStyle = 'rgba(200,210,225,0.35)'
    ctx.beginPath()
    ctx.moveTo(L, Math.round(Y(0)) + 0.5)
    ctx.lineTo(R, Math.round(Y(0)) + 0.5)
    ctx.stroke()
  }, [st, size])

  const { a } = st
  const pf = a.gl < 0 ? a.gw / -a.gl : null
  return (
    <div className="jstats2" data-tip-scope="jstats">
      <div className="js-curve" ref={wrap}><canvas ref={cv} data-tip="js.curve" data-tip-now={a.n ? `${a.n} closed trades · net ${rupees(a.pnl)} · deepest drop ${rupees(st.dd)}` : undefined} /></div>
      <div className="js-grid">
        <div><small>CLOSED</small><b>{a.n}</b></div>
        <div><small>WIN RATE</small><b>{a.n ? `${((a.wins / a.n) * 100).toFixed(0)}%` : '—'}</b></div>
        <div><small>NET P&amp;L</small><b className={a.pnl >= 0 ? 'up' : 'down'}>{rupees(a.pnl)}</b></div>
        <div><small>PROFIT FACTOR</small><b className={pf != null && pf >= 1 ? 'up' : 'down'}>{pf == null ? '—' : pf.toFixed(2)}</b></div>
        <div><small>EXPECTANCY</small><b className={a.pnl >= 0 ? 'up' : 'down'}>{a.n ? rupees(a.pnl / a.n) : '—'}</b></div>
        <div><small>AVG WIN · LOSS</small><b>{rupees(st.avgW)} · {rupees(st.avgL)}</b></div>
        <div><small>MAX DRAWDOWN</small><b className="down">{rupees(st.dd)}</b></div>
        <div><small>LOSING STREAK</small><b>{st.worstStreak}</b></div>
        <div><small>BEST</small><b className="up">{st.best ? `${rupees(st.best.pnl)} · ${st.best.idx}` : '—'}</b></div>
        <div><small>WORST</small><b className="down">{st.worst ? `${rupees(st.worst.pnl)} · ${st.worst.idx}` : '—'}</b></div>
      </div>
      <table className="js-split">
        <thead><tr><th /><th>TRADES</th><th>WIN %</th><th>P&amp;L</th><th>PF</th><th>AVG</th></tr></thead>
        <tbody>
          {splits.map(([name, rows]) => (
            rows.map(([k, s], n) => (
              <tr key={`${name}-${k}`} className={n === 0 ? 'first' : ''}>
                <td><small>{n === 0 ? name : ''}</small>{k}</td>
                <td>{s.n}</td>
                <td>{s.n ? `${((s.wins / s.n) * 100).toFixed(0)}%` : '—'}</td>
                <td className={s.pnl >= 0 ? 'up' : 'down'}>{rupees(s.pnl)}</td>
                <td>{s.gl < 0 ? (s.gw / -s.gl).toFixed(2) : '—'}</td>
                <td className={s.pnl >= 0 ? 'up' : 'down'}>{s.n ? rupees(s.pnl / s.n) : '—'}</td>
              </tr>
            ))
          ))}
        </tbody>
      </table>
      <div className="lab-note">From the last {j?.trades.length ?? 0} journal rows, P&amp;L per 1 lot. Paper results: real fills, slippage and charges would lower them.</div>
    </div>
  )
}

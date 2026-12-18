import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ACCENT, FONT_LABEL, FONT_MONO, GRID, MUTED, TEXT, rgba, type RGB } from '../theme'
import { clamp, niceTicks, prepCanvas } from '../utils'
import { hoverChart, openChart, type ChartTarget } from '../chartBus'
import { setTip } from '../tipcore'
import { useBox } from './OptLab'

/** Deep option analytics (backend app/insights.py): expiry-day mode, unusual activity, parity & carry,
 *  the volatility surface, wall migration and the story of the day, plus expected values for ideas. */

type Num = number | null | undefined
const ORANGE: RGB = [255, 154, 77]
const num = (v: Num, d = 2) =>
  v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })
const signed = (v: Num, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${num(v, d)}`)
const pct = (v: Num, d = 0) => (v == null ? '—' : `${(100 * v).toFixed(d)}%`)
const rupees = (v: Num) => (v == null || !Number.isFinite(v) ? '—' : `${v < 0 ? '−' : ''}₹${Math.abs(Math.round(v)).toLocaleString('en-IN')}`)
const strike = (k: Num) => (k == null ? '—' : k.toLocaleString('en-IN', { maximumFractionDigits: 0 }))
const lakh = (v: Num) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = v < 0 ? '−' : ''
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(2)}Cr`
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(1)}L`
  return `${s}₹${Math.round(a).toLocaleString('en-IN')}`
}
const qty = (v: Num) => {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = v < 0 ? '−' : '+'
  return a >= 1e5 ? `${s}${(a / 1e5).toFixed(1)}L` : a >= 1e3 ? `${s}${(a / 1e3).toFixed(0)}K` : `${s}${a.toFixed(0)}`
}
const minuteLabel = (i: number) => {
  const t = 9 * 60 + 15 + i
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
const dayMon = (iso: string | null | undefined) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—'
const tone = (v: Num) => (v == null || v === 0 ? 'flat' : v > 0 ? 'up' : 'down')

const symAt = (e: React.SyntheticEvent): ChartTarget | null => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-sym]')
  return el?.dataset.sym ? { sym: el.dataset.sym, label: el.dataset.label || el.dataset.sym } : null
}
const chartEvents = {
  onMouseOver: (e: React.MouseEvent) => hoverChart(symAt(e), 300),
  onMouseLeave: () => hoverChart(null),
  onClick: (e: React.MouseEvent) => {
    const tg = symAt(e)
    if (tg) openChart(tg)
  },
}

// ---- data ----------------------------------------------------------------------------------------------
export function useInsight<T>(idx: string, part: string, tick: number, every = 30_000, day?: string | null) {
  const [d, setD] = useState<{ key: string; v: T } | null>(null)
  const [err, setErr] = useState('')
  const key = `${idx}|${part}|${day ?? ''}`
  useEffect(() => {
    let alive = true
    const load = () =>
      fetch(`/api/insights?idx=${idx}&part=${part}${day ? `&d=${day}` : ''}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((x) => {
          if (alive) {
            setD({ key, v: x as T })
            setErr('')
          }
        })
        .catch((e) => alive && setErr(String(e.message || e)))
    load()
    const t = setInterval(load, every)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [idx, part, tick, every, day, key])
  return [d && d.key === key ? d.v : null, err] as const
}

function Wait({ err, what }: { err?: string; what: string }) {
  return <div className="rot-msg">{err ? `Cannot load: ${err}` : what}</div>
}

interface Uoa {
  i: number; t: string; kind: string; strike: number; type: 'CE' | 'PE'; sym: string; away: number; score: number; lean: number
  xSelf?: number; xPeer?: number; turnover?: number; dvol?: number; doi?: number; oiPct?: number; ltp?: number; dp?: number; lots?: Num
  x?: number; from?: number; to?: number
}

// =========================================================================================================
// 1. EXPIRY
// =========================================================================================================
interface Pin { k: number; p: number; iv: number; tail: boolean; ce: number; pe: number; oiShare: number }
interface Bucket { from: string; to: string; theory: Num; normal: Num; today: Num; theoryShare?: Num; normalShare?: Num }
interface ExpiryData {
  pending?: boolean; expiry: string; daysLeft: number; tradingDaysLeft: number; isExpiry: boolean; minutesLeft: number
  spot: number; atm: number; step: number; iv: number; sd: number; range: [number, number]; maxPain: Num
  straddle: number; theoryStraddle: number; decay1h: number; pins: Pin[]; topPin: Pin | null
  curve: [number, number][]; normal: [number, number, number, number][]; theory: [number, number][]
  pastDays: string[]; buckets: Bucket[]; blasts: Uoa[]
}

export function ExpiryTab({ idx, tick }: { idx: string; tick: number }) {
  const [d, err] = useInsight<ExpiryData>(idx, 'expiry', tick, 30_000)
  if (!d || d.pending) return <Wait err={err} what="Waiting for the option chain…" />
  const hrs = Math.floor(d.minutesLeft / 60)
  const left = d.isExpiry ? `${hrs}h ${d.minutesLeft % 60}m to settlement` : `${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'} (${d.tradingDaysLeft} sessions) left`
  const rich = d.theoryStraddle ? d.straddle / d.theoryStraddle - 1 : null
  return (
    <div className="dp dp-exp" data-tip-scope="dpexp">
      <div className="dp-stats">
        <DStat k="EXPIRY" tip="dp.exp.when" v={dayMon(d.expiry)} s={left} cls={d.isExpiry ? 'warn' : ''}
               now={d.isExpiry ? 'expiry day: gamma is extreme and the straddle decays fastest into the close' : `${d.tradingDaysLeft} more sessions of decay before settlement`} />
        <DStat k="STRADDLE" tip="dp.exp.straddle" v={num(d.straddle)} s={rich == null ? '' : `${signed(100 * rich, 1)}% vs model`}
               now={`ATM ${strike(d.atm)} straddle ${num(d.straddle)}; at the ATM IV of ${num(d.iv, 1)}% the model price is ${num(d.theoryStraddle)}`} />
        <DStat k="DECAY NEXT HOUR" tip="dp.exp.decay" v={num(d.decay1h)} s={`${(100 * d.decay1h / (d.straddle || 1)).toFixed(1)}%`}
               now={`if the index and IV stay put, the straddle loses about ${num(d.decay1h)} points in the next hour`} />
        <DStat k="±1σ AT EXPIRY" tip="dp.exp.range" v={`${strike(d.range[0])} – ${strike(d.range[1])}`} s={`±${num(d.sd, 0)}`}
               now={`about 2 in 3 settlements land inside ${strike(d.range[0])}–${strike(d.range[1])} if the IV is right`} />
        <DStat k="MOST LIKELY PIN" tip="dp.exp.pin" v={strike(d.topPin?.k)} s={d.topPin ? pct(d.topPin.p, 1) : ''}
               now={d.topPin ? `${strike(d.topPin.k)} has the highest chance of being the nearest strike at settlement (${pct(d.topPin.p, 1)}); max pain is ${strike(d.maxPain)}` : undefined} />
      </div>
      <div className="dp-row2">
        <div className="opanel dp-panel">
          <div className="ohead"><h4 data-tip="dp.exp.curve">STRADDLE DECAY</h4>
            <span className="sub">as a share of its value at the open · {d.pastDays.length ? `normal = ${d.pastDays.length} past days with ${d.tradingDaysLeft} sessions left` : 'no past days with the same days-to-expiry yet'}</span></div>
          <DecayCurve d={d} />
          <Buckets b={d.buckets} />
        </div>
        <div className="opanel dp-panel dp-pins">
          <div className="ohead"><h4 data-tip="dp.exp.pins">SETTLEMENT ODDS</h4><span className="sub">chance each strike is nearest at expiry · bar = open interest</span></div>
          <Pins d={d} />
        </div>
      </div>
      <div className="opanel dp-panel dp-blasts">
        <div className="ohead"><h4 data-tip="dp.exp.blasts">GAMMA BLASTS</h4><span className="sub">out-of-the-money premiums that multiplied ≥1.8× in ~10 minutes (last 2 days to expiry)</span></div>
        {d.blasts.length ? (
          <div className="dp-chips" {...chartEvents}>
            {d.blasts.map((b, n) => (
              <span key={n} className={`dp-chip ${b.type === 'CE' ? 'up' : 'down'}`} data-sym={b.sym} data-label={`${idx} ${strike(b.strike)} ${b.type}`}
                    data-tip="dp.exp.blast" data-tip-now={`${b.t}: ${strike(b.strike)} ${b.type} ${num(b.from)} → ${num(b.to)} (×${b.x}) · ${b.away} steps out of the money`}>
                {b.t} {strike(b.strike)} {b.type} ×{b.x}
              </span>
            ))}
          </div>
        ) : <div className="omuted">None today.{d.daysLeft > 1 ? ' Blasts are watched in the last two days before expiry.' : ''}</div>}
      </div>
    </div>
  )
}

function DStat({ k, v, s, cls, now, tip }: { k: string; v: ReactNode; s?: string; cls?: string; now?: string; tip?: string }) {
  return (
    <div className="ostat" data-tip={tip} data-tip-now={now}>
      <small>{k}</small>
      <span>{v}{s ? <em className={cls}> {s}</em> : null}</span>
    </div>
  )
}

function DecayCurve({ d }: { d: ExpiryData }) {
  const [wrap, size] = useBox()
  const cv = useRef<HTMLCanvasElement>(null)
  const geo = useRef<{ X: (i: number) => number; inv: (x: number) => number } | null>(null)
  useEffect(() => {
    const { w, h } = size
    const canvas = cv.current
    if (!canvas || w < 60 || h < 60) return
    const ctx = prepCanvas(canvas, w, h)
    const L = 8
    const R = w - 44
    const T = 10
    const B = h - 18
    const vals = [...d.curve.map((p) => p[1]), ...d.normal.flatMap((p) => [p[2], p[3]]), ...d.theory.map((p) => p[1])]
    const lo = Math.max(0, Math.min(...vals, 0.4) - 0.05)
    const hi = Math.max(...vals, 1) + 0.03
    const X = (i: number) => L + (i / 375) * (R - L)
    const Y = (v: number) => T + ((hi - v) / (hi - lo)) * (B - T)
    geo.current = { X, inv: (x: number) => clamp(Math.round(((x - L) / (R - L)) * 375), 0, 375) }
    ctx.font = `9.5px ${FONT_MONO}`
    ctx.textBaseline = 'middle'
    for (const t of niceTicks(lo, hi, 4)) {
      ctx.strokeStyle = GRID
      ctx.beginPath()
      ctx.moveTo(L, Math.round(Y(t)) + 0.5)
      ctx.lineTo(R, Math.round(Y(t)) + 0.5)
      ctx.stroke()
      ctx.fillStyle = MUTED
      ctx.fillText(`${Math.round(t * 100)}%`, R + 5, Y(t))
    }
    ctx.textAlign = 'center'
    for (let i = 0; i <= 375; i += 60) ctx.fillText(minuteLabel(i), X(i), B + 10)
    if (d.normal.length > 1) {
      ctx.fillStyle = rgba(ACCENT, 0.13)
      ctx.beginPath()
      d.normal.forEach((p, n) => (n ? ctx.lineTo(X(p[0]), Y(p[3])) : ctx.moveTo(X(p[0]), Y(p[3]))))
      for (let n = d.normal.length - 1; n >= 0; n--) ctx.lineTo(X(d.normal[n][0]), Y(d.normal[n][2]))
      ctx.closePath()
      ctx.fill()
      line(ctx, d.normal.map((p) => [X(p[0]), Y(p[1])]), rgba(ACCENT, 0.9), 1.5)
    }
    ctx.setLineDash([4, 4])
    line(ctx, d.theory.map((p) => [X(p[0]), Y(p[1])]), 'rgba(200,210,225,0.55)', 1.2)
    ctx.setLineDash([])
    line(ctx, d.curve.map((p) => [X(p[0]), Y(p[1])]), rgba(ORANGE, 1), 2.2)
    const last = d.curve[d.curve.length - 1]
    if (last) {
      ctx.fillStyle = rgba(ORANGE, 1)
      ctx.beginPath()
      ctx.arc(X(last[0]), Y(last[1]), 3.5, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    ctx.font = `700 9.5px ${FONT_LABEL}`
    let x = L + 4
    for (const [t, c] of [['TODAY', rgba(ORANGE, 1)], ['NORMAL (avg, band = range)', rgba(ACCENT, 1)], ['THEORY (constant IV)', 'rgba(200,210,225,0.8)']] as const) {
      ctx.fillStyle = c
      ctx.fillText(t, x, T + 2)
      x += ctx.measureText(t).width + 12
    }
  }, [d, size])
  const at = (c: [number, ...number[]][], i: number) => {
    let best: number | null = null
    for (const p of c) if (p[0] <= i) best = p[1]
    return best
  }
  return (
    <div className="dp-canvas" ref={wrap}>
      <canvas ref={cv}
              onMouseMove={(e) => {
                const g = geo.current
                if (!g) return
                const i = g.inv(e.nativeEvent.offsetX)
                const a = at(d.curve, i)
                const b = at(d.normal, i)
                const c = at(d.theory, i)
                setTip(e.currentTarget, 'dp.exp.curve', `${minuteLabel(i)} · today ${a == null ? '—' : pct(a)} · normal ${b == null ? '—' : pct(b)} · theory ${c == null ? '—' : pct(c)} of the opening straddle${a != null && b != null ? ` · decaying ${a < b ? 'faster' : 'slower'} than usual` : ''}`)
              }}
              onMouseLeave={(e) => setTip(e.currentTarget, null)} />
    </div>
  )
}

function line(ctx: CanvasRenderingContext2D, pts: number[][], color: string, w: number) {
  if (pts.length < 2) return
  ctx.strokeStyle = color
  ctx.lineWidth = w
  ctx.beginPath()
  pts.forEach((p, n) => (n ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])))
  ctx.stroke()
  ctx.lineWidth = 1
}

function Buckets({ b }: { b: Bucket[] }) {
  const max = Math.max(0.01, ...b.flatMap((x) => [x.theory ?? 0, x.normal ?? 0, x.today ?? 0]))
  return (
    <div className="dp-buckets" data-tip="dp.exp.buckets">
      {b.map((x) => (
        <div key={x.from} className="dp-bk"
             data-tip-now={`${x.from}–${x.to}: the straddle lost ${x.today == null ? '—' : pct(x.today, 1)} today, ${x.normal == null ? '—' : pct(x.normal, 1)} on normal days, ${x.theory == null ? '—' : pct(x.theory, 1)} in theory (of its opening value)${x.normalShare != null ? ` · ${pct(x.normalShare)} of a normal day's decay happens here` : ''}`}>
          <div className="dp-bars">
            <i className="th" style={{ height: `${(100 * Math.max(0, x.theory ?? 0)) / max}%` }} />
            <i className="nm" style={{ height: `${(100 * Math.max(0, x.normal ?? 0)) / max}%` }} />
            <i className="td" style={{ height: `${(100 * Math.max(0, x.today ?? 0)) / max}%` }} />
          </div>
          <small>{x.from}</small>
        </div>
      ))}
    </div>
  )
}

function Pins({ d }: { d: ExpiryData }) {
  const maxP = Math.max(...d.pins.filter((p) => !p.tail).map((p) => p.p), 0.01)
  const maxOi = Math.max(...d.pins.map((p) => p.oiShare), 0.01)
  const rows = [...d.pins].reverse()
  return (
    <div className="dp-pinlist">
      {rows.map((p, n) => {
        const label = p.tail ? (n === 0 ? `≥ ${strike(p.k)}` : `≤ ${strike(p.k)}`) : strike(p.k)
        const near = Math.abs(p.k - d.spot) <= d.step / 2
        return (
          <div key={p.k} className={`dp-pin ${d.topPin?.k === p.k ? 'top' : ''} ${near ? 'spot' : ''} ${p.k === d.maxPain ? 'mp' : ''}`}
               data-tip="dp.exp.pin" data-tip-now={`${p.tail ? 'tail bucket' : `settles nearest ${strike(p.k)}`}: ${pct(p.p, 1)} (IV ${num(p.iv, 1)}%) · OI here ${pct(p.oiShare, 1)} of the shown strikes${p.k === d.maxPain ? ' · max pain' : ''}${near ? ' · the index is here now' : ''}`}>
            <span className="k">{label}</span>
            <span className="bar"><i style={{ width: `${(100 * Math.min(p.p, maxP)) / maxP}%` }} /><b style={{ width: `${(100 * p.oiShare) / maxOi}%` }} /></span>
            <span className="v">{pct(p.p, 1)}</span>
          </div>
        )
      })}
    </div>
  )
}

// =========================================================================================================
// 2. UNUSUAL ACTIVITY
// =========================================================================================================
interface ActivityData { day: string; events: Uoa[]; counts: Record<string, number>; lean: number; days: string[] }
const KINDS = [['all', 'ALL'], ['Buying', 'BUYING'], ['Writing', 'WRITING'], ['Short covering', 'COVERING'], ['Long unwinding', 'UNWINDING'], ['Churn', 'CHURN']] as const

export function ActivityTab({ idx, tick }: { idx: string; tick: number }) {
  const [day, setDay] = useState<string | null>(null)
  const [d, err] = useInsight<ActivityData>(idx, 'activity', tick, 20_000, day)
  const [kind, setKind] = useState('all')
  if (!d) return <Wait err={err} what="Loading unusual activity…" />
  const evs = d.events.filter((e) => kind === 'all' || e.kind === kind)
  return (
    <div className="dp" data-tip-scope="dpuoa">
      <div className="dp-bar">
        <DaySel days={d.days} day={d.day} set={setDay} />
        <div className="seg sm" data-tip="dp.uoa.filter">
          {KINDS.map(([k, n]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{n}{k !== 'all' && d.counts[k] ? ` ${d.counts[k]}` : ''}</button>)}
        </div>
        <span className="grow" />
        <span className={`dp-lean ${tone(d.lean)}`} data-tip="dp.uoa.lean"
              data-tip-now={`score-weighted lean of the last 40 flags: ${signed(d.lean, 1)} · ${d.lean > 3 ? 'bullish activity dominates' : d.lean < -3 ? 'bearish activity dominates' : 'no clear side'}`}>
          LEAN {signed(d.lean, 1)}
        </span>
      </div>
      <div className="dp-table">
        <table>
          <thead><tr><th>TIME</th><th>WHAT</th><th>STRIKE</th><th>VOL 5m</th><th>× OWN</th><th>× NEAR</th><th>TURNOVER</th><th>OI</th><th>PREMIUM</th><th>READ</th></tr></thead>
          <tbody {...chartEvents}>
            {evs.map((e, n) => (
              <tr key={n} data-tip="dp.uoa.row"
                  data-tip-now={`${e.t}: ${e.kind.toLowerCase()} in ${strike(e.strike)} ${e.type} (${e.away > 0 ? `${e.away} steps above` : e.away < 0 ? `${-e.away} steps below` : 'at'} the money) · score ${e.score}`}>
                <td>{e.t}</td>
                <td><span className={`dp-kind k-${e.kind.split(' ')[0].toLowerCase()}`}>{e.kind}</span></td>
                <td className="sym" data-sym={e.sym} data-label={`${idx} ${strike(e.strike)} ${e.type}`}>{strike(e.strike)} <b className={e.type === 'CE' ? 'up' : 'down'}>{e.type}</b></td>
                <td>{qty(e.dvol)}{e.lots ? <small> {e.lots.toLocaleString('en-IN')} lots</small> : null}</td>
                <td>{e.xSelf != null ? `×${e.xSelf}` : e.x != null ? `×${e.x}` : '—'}</td>
                <td>{e.xPeer != null ? `×${e.xPeer}` : '—'}</td>
                <td>{lakh(e.turnover)}</td>
                <td className={tone(e.oiPct)}>{e.oiPct != null ? `${signed(e.oiPct, 1)}%` : '—'}</td>
                <td>{num(e.ltp)} <small className={tone(e.dp)}>{signed(e.dp, 1)}</small></td>
                <td className={tone(e.lean)}>{e.lean > 0 ? 'bullish' : e.lean < 0 ? 'bearish' : 'neutral'}</td>
              </tr>
            ))}
            {!evs.length && <tr><td colSpan={10} className="omuted">No unusual activity {d.day === d.days[0] ? 'so far today' : 'that day'}. A contract is flagged when its 5-minute volume runs ≥4× its own recent pace and ≥2.5× its neighbours', with real money (≥₹25 lakh) or a sharp OI change behind it.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function DaySel({ days, day, set }: { days: string[]; day: string; set: (d: string | null) => void }) {
  if (!days.length) return null
  return (
    <select className="dp-day" value={day} data-tip="dp.day" onChange={(e) => set(e.target.value === days[0] ? null : e.target.value)}>
      {days.map((x) => <option key={x} value={x}>{dayMon(x)}{x === days[0] ? ' (latest)' : ''}</option>)}
    </select>
  )
}

// =========================================================================================================
// 4. PARITY & CARRY
// =========================================================================================================
interface ParRow { k: number; mid: number; buy?: number; sell?: number; dev: number }
interface Box { k1: number; k2: number; cost?: number; recv?: number; rate: number }
interface Par {
  fwd: number; basis: number; carry: number; r: number; T: number; rows: ParRow[]
  arb?: { buyK: number; buyAt: number; sellK: number; sellAt: number; edge: number }
  boxLend?: Box | null; boxBorrow?: Box | null; fut?: number; futFair?: number; futRich?: number; futCarry?: number
}
interface ParityData { near: Par | Record<string, never>; pos: Par | Record<string, never>; nearExp: string | null; posExp: string | null; futExp: string; spot: Num; hist: [number, number, Num, Num][] }

export function ParityTab({ idx, tick }: { idx: string; tick: number }) {
  const [d, err] = useInsight<ParityData>(idx, 'parity', tick, 30_000)
  if (!d) return <Wait err={err} what="Loading parity…" />
  const near = 'fwd' in d.near ? (d.near as Par) : null
  const pos = 'fwd' in d.pos ? (d.pos as Par) : null
  if (!near) return <Wait what="Waiting for bid/ask on enough strikes near the money…" />
  return (
    <div className="dp" data-tip-scope="dppar">
      <div className="dp-row2 even dp-par-top">
        <ParCard title={`WEEKLY · ${dayMon(d.nearExp)}`} p={near} spot={d.spot} futExp={d.futExp} />
        {pos ? <ParCard title={`POSITIONAL · ${dayMon(d.posExp)}`} p={pos} spot={d.spot} /> : <div className="opanel dp-panel"><div className="omuted">The positional expiry is the weekly one this week.</div></div>}
      </div>
      <div className="dp-row2">
        <div className="opanel dp-panel">
          <div className="ohead"><h4 data-tip="dp.par.dev">SYNTHETIC FORWARD BY STRIKE</h4><span className="sub">K + (call − put) × e^(rT), minus the consensus forward · points</span></div>
          <DevBars p={near} spot={d.spot} />
        </div>
        <div className="opanel dp-panel">
          <div className="ohead"><h4 data-tip="dp.par.hist">CARRY THROUGH THE DAY</h4><span className="sub">options-implied forward − spot (points) and futures rich / cheap</span></div>
          <ParHist h={d.hist} />
        </div>
      </div>
    </div>
  )
}

function ParCard({ title, p, spot, futExp }: { title: string; p: Par; spot: Num; futExp?: string }) {
  const days = p.T * 365
  return (
    <div className="opanel dp-panel dp-par">
      <div className="ohead"><h4 data-tip="dp.par.card">{title}</h4><span className="sub">{days.toFixed(1)} calendar days · r {num(p.r, 2)}%</span></div>
      <div className="dp-kv">
        <KV k="OPTIONS FORWARD" tip="dp.par.fwd" v={num(p.fwd)} s={`basis ${signed(p.basis, 1)}`}
            now={`the price the call/put pairs near the money imply for the index at expiry: ${num(p.fwd)} (spot ${num(spot)})`} />
        <KV k="IMPLIED CARRY" tip="dp.par.carry" v={`${num(p.carry, 2)}%`} s={`${signed(p.carry - p.r, 2)} vs r`} cls={Math.abs(p.carry - p.r) > 1.5 ? 'warn' : ''}
            now={`carry ${num(p.carry, 2)}% a year vs the ${num(p.r, 2)}% rate · ${p.carry < p.r - 1.5 ? 'puts are bid up relative to calls: demand for protection, or a dividend inside the expiry' : p.carry > p.r + 1.5 ? 'calls are bid up relative to puts: aggressive upside demand' : 'in line with interest rates'}`} />
        {p.fut != null && (
          <KV k={`FUTURES (${dayMon(futExp)})`} tip="dp.par.fut" v={num(p.fut)} s={`${signed(p.futRich, 1)} vs fair`} cls={tone(p.futRich)}
              now={`futures ${num(p.fut)}; at the options' carry its fair value is ${num(p.futFair)} → ${Math.abs(p.futRich ?? 0) < 3 ? 'fairly priced' : (p.futRich ?? 0) > 0 ? 'futures rich: long futures demand' : 'futures cheap: futures shorts or hedging'} · futures carry ${num(p.futCarry, 2)}%`} />
        )}
        <KV k="CONVERSION / REVERSAL" tip="dp.par.arb" v={p.arb ? signed(p.arb.edge, 2) : '—'} s="pts before costs" cls={p.arb && p.arb.edge > 0 ? 'up' : ''}
            now={p.arb ? `best: buy the synthetic at ${strike(p.arb.buyK)} for ${num(p.arb.buyAt)}, sell it at ${strike(p.arb.sellK)} for ${num(p.arb.sellAt)} → ${signed(p.arb.edge, 2)} pts${p.arb.edge > 0 ? ' (positive, but costs, taxes and slippage usually eat it)' : ' (negative: no free lunch, as expected)'}` : undefined} />
        <KV k="BOX: LEND AT" tip="dp.par.box" v={p.boxLend ? `${num(p.boxLend.rate, 1)}%` : '—'} s={p.boxLend ? `${strike(p.boxLend.k1)}/${strike(p.boxLend.k2)}` : ''}
            now={p.boxLend ? `buying the ${strike(p.boxLend.k1)}/${strike(p.boxLend.k2)} box costs ${num(p.boxLend.cost)} for a sure ${strike(p.boxLend.k2 - p.boxLend.k1)} at expiry: ${num(p.boxLend.rate, 1)}% a year before costs` : undefined} />
        <KV k="BOX: BORROW AT" tip="dp.par.box" v={p.boxBorrow ? `${num(p.boxBorrow.rate, 1)}%` : '—'} s={p.boxBorrow ? `${strike(p.boxBorrow.k1)}/${strike(p.boxBorrow.k2)}` : ''}
            now={p.boxBorrow ? `selling the box brings ${num(p.boxBorrow.recv)} now against ${strike(p.boxBorrow.k2 - p.boxBorrow.k1)} owed at expiry: ${num(p.boxBorrow.rate, 1)}% a year · spreads make short-dated boxes look extreme` : undefined} />
      </div>
    </div>
  )
}

function KV({ k, v, s, cls, now, tip }: { k: string; v: string; s?: string; cls?: string; now?: string; tip: string }) {
  return (
    <div className="dp-kvi" data-tip={tip} data-tip-now={now}>
      <small>{k}</small><b>{v}</b>{s ? <em className={cls}>{s}</em> : null}
    </div>
  )
}

function DevBars({ p, spot }: { p: Par; spot: Num }) {
  const rows = [...p.rows].reverse()
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.dev)))
  return (
    <div className="dp-devs">
      {rows.map((r) => (
        <div key={r.k} className={`dp-dev ${spot != null && Math.abs(r.k - spot) < (rows[0].k - rows[rows.length - 1].k) / rows.length / 2 ? 'spot' : ''}`}
             data-tip="dp.par.dev"
             data-tip-now={`${strike(r.k)}: synthetic forward ${num(r.mid)} (${signed(r.dev, 2)} vs consensus)${r.buy != null ? ` · executable buy ${num(r.buy)}` : ''}${r.sell != null ? ` / sell ${num(r.sell)}` : ''} · far strikes drift with wide spreads, not mispricing`}>
          <span className="k">{strike(r.k)}</span>
          <span className="bar"><i className={r.dev >= 0 ? 'pos' : 'neg'} style={{ width: `${(50 * Math.min(Math.abs(r.dev), max)) / max}%` }} /></span>
          <span className="v">{signed(r.dev, 1)}</span>
        </div>
      ))}
    </div>
  )
}

function ParHist({ h }: { h: [number, number, Num, Num][] }) {
  if (h.length < 2) return <div className="omuted">The carry line fills in as the day is recorded (from today).</div>
  const W = 600
  const H = 160
  const vals = h.flatMap((x) => [x[1], x[2] ?? x[1]])
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const pad = (hi - lo) * 0.1 || 1
  const X = (i: number) => (i / 375) * W
  const Y = (v: number) => H - ((v - lo + pad) / (hi - lo + 2 * pad)) * H
  const path = (k: 1 | 2) => h.filter((x) => x[k] != null).map((x, n) => `${n ? 'L' : 'M'}${X(x[0]).toFixed(1)},${Y(x[k] as number).toFixed(1)}`).join('')
  const last = h[h.length - 1]
  return (
    <div className="dp-svgwrap" data-tip="dp.par.hist" data-tip-now={`at ${minuteLabel(last[0])}: options forward ${signed(last[1], 1)} pts over spot${last[2] != null ? `, futures ${signed(last[2], 1)} vs fair` : ''}${last[3] != null ? `, carry ${num(last[3], 2)}%` : ''}`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {lo < 0 && hi > 0 && <line x1={0} x2={W} y1={Y(0)} y2={Y(0)} className="zero" />}
        <path d={path(1)} className="l1" />
        <path d={path(2)} className="l2" />
      </svg>
      <div className="dp-legend"><span className="l1">forward − spot</span><span className="l2">futures − fair</span><span>{num(lo, 1)} … {num(hi, 1)} pts</span></div>
    </div>
  )
}

// =========================================================================================================
// 10. VOLATILITY SURFACE (3D, drag to rotate)
// =========================================================================================================
interface SurfExp { exp: string; days: number; T: number; atm: number; skew: Num; iv: (number | null)[] }
interface SurfaceData { pending?: boolean; grid: number[]; expiries: SurfExp[]; sweptAt?: string; sweptDay?: string; spot: number }

const ivColor = (t: number, a = 1) => {
  // blue (low) → teal → gold → red (high)
  const stops: RGB[] = [[47, 123, 255], [25, 230, 160], [255, 210, 90], [255, 61, 110]]
  const x = clamp(t, 0, 1) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(x))
  const f = x - i
  const c = stops[i].map((v, n) => Math.round(v + (stops[i + 1][n] - v) * f)) as unknown as RGB
  return rgba(c, a)
}

export function SurfaceTab({ idx, tick }: { idx: string; tick: number }) {
  const [d, err] = useInsight<SurfaceData>(idx, 'surface', tick, 60_000)
  if (!d || d.pending) return <Wait err={err} what="Waiting for the option chains…" />
  return (
    <div className="dp dp-surf" data-tip-scope="dpsurf">
      <div className="dp-row2 wide">
        <div className="opanel dp-panel">
          <div className="ohead"><h4 data-tip="dp.surf.3d">VOLATILITY SURFACE</h4>
            <span className="sub">IV by moneyness and expiry · drag to rotate · {d.expiries.length} expiries{d.sweptAt ? ` · far expiries swept ${d.sweptDay === d.expiries[0]?.exp ? '' : dayMon(d.sweptDay)} ${d.sweptAt}` : ''}</span></div>
          <Surface3D d={d} />
        </div>
        <div className="opanel dp-panel">
          <div className="ohead"><h4 data-tip="dp.surf.term">TERM STRUCTURE</h4><span className="sub">ATM IV and skew per expiry</span></div>
          <div className="dp-term">
            <div className="dp-th"><span>EXPIRY</span><span>DAYS</span><span>ATM IV</span><span>SKEW</span></div>
            {d.expiries.map((e, n) => {
              const prev = n ? d.expiries[n - 1].atm : null
              return (
                <div key={e.exp} className="dp-tr" data-tip="dp.surf.row"
                     data-tip-now={`${dayMon(e.exp)} (${e.days} days): ATM IV ${num(e.atm, 2)}%${prev != null ? ` (${signed(e.atm - prev, 2)} vs the previous expiry)` : ''}${e.skew != null ? ` · 3% OTM puts cost ${signed(e.skew, 2)} vol points more than 3% OTM calls` : ''}`}>
                  <span>{dayMon(e.exp)}</span><span>{e.days}</span><span>{num(e.atm, 2)}%</span><span className={(e.skew ?? 0) > 0 ? 'down' : 'up'}>{signed(e.skew, 2)}</span>
                </div>
              )
            })}
          </div>
          <TermRead d={d} />
        </div>
      </div>
    </div>
  )
}

function TermRead({ d }: { d: SurfaceData }) {
  const e = d.expiries
  if (e.length < 2) return <div className="omuted">More expiries appear after the first background sweep (every 30 minutes, low priority).</div>
  const slope = e[e.length - 1].atm - e[0].atm
  return (
    <p className="dp-read" data-tip="dp.surf.read">
      {slope < -0.5 ? <><b className="down">Inverted</b>: near-term IV is above longer-dated IV. The market is paying up for protection now: an event or stress is priced in this week.</>
        : slope > 0.5 ? <><b className="up">Upward sloping</b>: calm now, more uncertainty priced further out. The normal shape.</>
          : <><b>Flat</b>: little difference between near and far expiries.</>}
    </p>
  )
}

function Surface3D({ d }: { d: SurfaceData }) {
  const [wrap, size] = useBox()
  const cv = useRef<HTMLCanvasElement>(null)
  const [rot, setRot] = useState({ yaw: -0.6, pitch: 0.55 })
  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null)
  const pts = useRef<{ x: number; y: number; text: string }[]>([])
  const auto = useRef(true)

  useEffect(() => {
    if (!auto.current) return
    const t = setInterval(() => auto.current && setRot((r) => ({ ...r, yaw: r.yaw + 0.004 })), 50)
    return () => clearInterval(t)
  }, [])

  const all = useMemo(() => d.expiries.flatMap((e) => e.iv.filter((v): v is number => v != null)), [d])
  useEffect(() => {
    const { w, h } = size
    const canvas = cv.current
    if (!canvas || w < 80 || h < 80) return
    const ctx = prepCanvas(canvas, w, h)
    const E = d.expiries
    if (!E.length || all.length < 4) {
      ctx.fillStyle = MUTED
      ctx.font = `600 13px ${FONT_LABEL}`
      ctx.textAlign = 'center'
      ctx.fillText('Not enough implied volatility yet', w / 2, h / 2)
      return
    }
    const lo = Math.min(...all)
    const hi = Math.max(...all, lo + 1)
    // fit the moneyness axis to the strikes that exist (the chain covers about ±5% around the money)
    const has = (i: number) => E.some((e) => e.iv[i] != null)
    let i0 = 0
    let i1 = d.grid.length - 1
    while (i0 < i1 && !has(i0)) i0++
    while (i1 > i0 && !has(i1)) i1--
    const G = d.grid.slice(i0, i1 + 1)
    const ivAt = (e: SurfExp, i: number) => e.iv[i + i0]
    // model space: x = moneyness (−1..1), y = expiry (−1..1, by √days), z = IV (0..1)
    const dmax = Math.sqrt(Math.max(...E.map((e) => Math.max(e.days, 0.5))))
    const ey = (e: SurfExp) => (E.length === 1 ? 0 : -1 + 2 * (Math.sqrt(Math.max(e.days, 0.5)) / dmax))
    const cy = Math.cos(rot.yaw)
    const sy = Math.sin(rot.yaw)
    const cp = Math.cos(rot.pitch)
    const sp = Math.sin(rot.pitch)
    const scale = Math.min(w * 0.36, h * 0.42)
    const ox = w / 2
    const oy = h * 0.58
    const P = (x: number, y: number, z: number) => {
      const zz = (z - 0.5) * 1.1
      const x1 = x * cy - y * sy
      const y1 = x * sy + y * cy
      const y2 = y1 * cp - zz * sp
      const z2 = y1 * sp + zz * cp
      return { X: ox + x1 * scale, Y: oy - z2 * scale, depth: y2 }
    }
    const gx = (i: number) => -1 + (2 * i) / (G.length - 1)
    const iz = (v: number) => (v - lo) / (hi - lo)
    // floor grid
    ctx.strokeStyle = 'rgba(120,140,170,0.16)'
    for (const x of [-1, -0.5, 0, 0.5, 1]) {
      const a = P(x, -1, 0)
      const b = P(x, 1, 0)
      ctx.beginPath()
      ctx.moveTo(a.X, a.Y)
      ctx.lineTo(b.X, b.Y)
      ctx.stroke()
    }
    for (const e of E) {
      const a = P(-1, ey(e), 0)
      const b = P(1, ey(e), 0)
      ctx.beginPath()
      ctx.moveTo(a.X, a.Y)
      ctx.lineTo(b.X, b.Y)
      ctx.stroke()
    }
    // surface quads, far first
    const quads: { depth: number; pts: { X: number; Y: number }[]; v: number }[] = []
    for (let j = 0; j + 1 < E.length; j++) {
      for (let i = 0; i + 1 < G.length; i++) {
        const v = [ivAt(E[j], i), ivAt(E[j], i + 1), ivAt(E[j + 1], i + 1), ivAt(E[j + 1], i)]
        if (v.some((x) => x == null)) continue
        const c = [P(gx(i), ey(E[j]), iz(v[0]!)), P(gx(i + 1), ey(E[j]), iz(v[1]!)), P(gx(i + 1), ey(E[j + 1]), iz(v[2]!)), P(gx(i), ey(E[j + 1]), iz(v[3]!))]
        quads.push({ depth: c.reduce((s, p) => s + p.depth, 0) / 4, pts: c, v: (v[0]! + v[1]! + v[2]! + v[3]!) / 4 })
      }
    }
    quads.sort((a, b) => b.depth - a.depth)
    for (const q of quads) {
      ctx.fillStyle = ivColor(iz(q.v), 0.78)
      ctx.strokeStyle = 'rgba(10,14,22,0.55)'
      ctx.beginPath()
      q.pts.forEach((p, n) => (n ? ctx.lineTo(p.X, p.Y) : ctx.moveTo(p.X, p.Y)))
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
    // each expiry's smile as a bright line, and hover points
    const hov: { x: number; y: number; text: string }[] = []
    for (const e of E) {
      ctx.strokeStyle = 'rgba(230,237,243,0.85)'
      ctx.lineWidth = 1.4
      ctx.beginPath()
      let on = false
      G.forEach((_, i) => {
        const v = ivAt(e, i)
        if (v == null) {
          on = false
          return
        }
        const p = P(gx(i), ey(e), iz(v))
        if (on) ctx.lineTo(p.X, p.Y)
        else ctx.moveTo(p.X, p.Y)
        on = true
        hov.push({ x: p.X, y: p.Y, text: `${dayMon(e.exp)} (${e.days}d) · ${signed(100 * G[i], 1)}% from the forward ≈ strike ${strike(d.spot * (1 + G[i]))} · IV ${num(v, 2)}%` })
      })
      ctx.stroke()
      ctx.lineWidth = 1
      const lab = P(1.08, ey(e), 0)
      ctx.fillStyle = MUTED
      ctx.font = `9.5px ${FONT_MONO}`
      ctx.textAlign = 'left'
      ctx.fillText(dayMon(e.exp), lab.X, lab.Y)
    }
    pts.current = hov
    // axis labels
    ctx.fillStyle = MUTED
    ctx.font = `9.5px ${FONT_MONO}`
    ctx.textAlign = 'center'
    const atmX = gx(G.findIndex((g) => Math.abs(g) < 1e-9))
    for (const [x, t] of [[-1, `${(100 * G[0]).toFixed(1)}%`], [atmX, 'ATM'], [1, `+${(100 * G[G.length - 1]).toFixed(1)}%`]] as const) {
      const p = P(x, -1.15, 0)
      ctx.fillText(t, p.X, p.Y + 4)
    }
    // colour key
    const kx = w - 22
    for (let n = 0; n < 60; n++) {
      ctx.fillStyle = ivColor(1 - n / 60)
      ctx.fillRect(kx, 14 + n * 1.6, 8, 1.7)
    }
    ctx.fillStyle = TEXT
    ctx.textAlign = 'right'
    ctx.fillText(`${num(hi, 1)}%`, kx - 4, 18)
    ctx.fillText(`${num(lo, 1)}%`, kx - 4, 14 + 60 * 1.6)
  }, [d, size, rot, all])

  return (
    <div className="dp-canvas tall" ref={wrap}>
      <canvas ref={cv}
              onPointerDown={(e) => {
                auto.current = false
                drag.current = { x: e.clientX, y: e.clientY, yaw: rot.yaw, pitch: rot.pitch }
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerMove={(e) => {
                const g = drag.current
                if (g) {
                  setRot({ yaw: g.yaw + (e.clientX - g.x) / 140, pitch: clamp(g.pitch + (e.clientY - g.y) / 200, 0.05, 1.45) })
                  return
                }
                const x = e.nativeEvent.offsetX
                const y = e.nativeEvent.offsetY
                let best: { x: number; y: number; text: string } | null = null
                let bd = 400
                for (const p of pts.current) {
                  const dd = (p.x - x) ** 2 + (p.y - y) ** 2
                  if (dd < bd) {
                    bd = dd
                    best = p
                  }
                }
                setTip(e.currentTarget, 'dp.surf.3d', best?.text)
              }}
              onPointerLeave={(e) => setTip(e.currentTarget, null)}
              style={{ touchAction: 'none', cursor: 'grab' }} />
    </div>
  )
}

// =========================================================================================================
// 9. WALL MIGRATION (play / scrub)
// =========================================================================================================
interface Snap { i: number; t: string; spot: number; rows: [number, number, number][] }
interface WallsData {
  day: string; pts: [number, Num, Num, Num, Num][]; snaps: Snap[]; dayList: string[]
  days: { d: string; spot: Num; sup: Num; res: Num; mp: Num; pcr: Num; sup0: Num; res0: Num }[]
}

export function WallsTab({ idx, tick }: { idx: string; tick: number }) {
  const [day, setDay] = useState<string | null>(null)
  const [d, err] = useInsight<WallsData>(idx, 'walls', tick, 60_000, day)
  const [pos, setPos] = useState<number | null>(null)
  const [play, setPlay] = useState(false)
  const n = d?.snaps.length ?? 0
  useEffect(() => {
    if (!play || !n) return
    const t = setInterval(() => setPos((p) => {
      const nx = (p ?? -1) + 1
      if (nx >= n) {
        setPlay(false)
        return n - 1
      }
      return nx
    }), 450)
    return () => clearInterval(t)
  }, [play, n])
  useEffect(() => setPos(null), [idx, day])
  if (!d) return <Wait err={err} what="Loading wall history…" />
  const at = pos == null ? n - 1 : Math.min(pos, n - 1)
  const snap = n ? d.snaps[at] : null
  return (
    <div className="dp dp-walls" data-tip-scope="dpwall">
      <div className="dp-bar">
        <DaySel days={d.dayList} day={d.day} set={setDay} />
        <button className="chipbtn" data-tip="dp.wall.play" disabled={n < 2} onClick={() => {
          if (!play && at >= n - 1) setPos(0)
          setPlay(!play)
        }}>{play ? '❚❚ PAUSE' : '▶ PLAY'}</button>
        <input type="range" className="dp-scrub" min={0} max={Math.max(0, n - 1)} value={Math.max(0, at)} disabled={n < 2}
               data-tip="dp.wall.scrub" onChange={(e) => {
                 setPlay(false)
                 setPos(Number(e.target.value))
               }} />
        <span className="dp-time">{snap ? snap.t : '—'}</span>
      </div>
      <div className="dp-row2 even">
        <div className="opanel dp-panel">
          <div className="ohead"><h4 data-tip="dp.wall.ladder">OI LADDER</h4><span className="sub">{snap ? `${snap.t} · outline = the first snapshot of the day` : 'snapshots every 5 minutes from today'}</span></div>
          {snap ? <Ladder snap={snap} first={d.snaps[0]} /> : <div className="omuted">No OI snapshots for this day yet (they start with this release, every 5 minutes while the market is open).</div>}
        </div>
        <div className="opanel dp-panel">
          <div className="ohead"><h4 data-tip="dp.wall.path">WALLS THROUGH THE DAY</h4><span className="sub">spot, put wall, call wall, max pain</span></div>
          <WallPath pts={d.pts} cursor={snap?.i ?? null} />
          <div className="dp-table sm">
            <table>
              <thead><tr><th>DAY</th><th>CLOSE</th><th>PUT WALL</th><th>CALL WALL</th><th>MAX PAIN</th><th>PCR</th></tr></thead>
              <tbody>
                {d.days.map((x) => (
                  <tr key={x.d} data-tip="dp.wall.day" data-tip-now={`${dayMon(x.d)}: put wall ${strike(x.sup0)} → ${strike(x.sup)}, call wall ${strike(x.res0)} → ${strike(x.res)} from the first to the last minute recorded`}>
                    <td>{dayMon(x.d)}</td><td>{num(x.spot, 0)}</td>
                    <td className={(x.sup ?? 0) > (x.sup0 ?? 0) ? 'up' : (x.sup ?? 0) < (x.sup0 ?? 0) ? 'down' : ''}>{strike(x.sup0)}{x.sup !== x.sup0 ? ` → ${strike(x.sup)}` : ''}</td>
                    <td className={(x.res ?? 0) > (x.res0 ?? 0) ? 'up' : (x.res ?? 0) < (x.res0 ?? 0) ? 'down' : ''}>{strike(x.res0)}{x.res !== x.res0 ? ` → ${strike(x.res)}` : ''}</td>
                    <td>{strike(x.mp)}</td><td>{num(x.pcr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}

function Ladder({ snap, first }: { snap: Snap; first: Snap }) {
  const rows = [...snap.rows].sort((a, b) => b[0] - a[0])
  const f = new Map(first.rows.map((r) => [r[0], r]))
  const max = Math.max(1, ...rows.flatMap((r) => [r[1], r[2]]), ...first.rows.flatMap((r) => [r[1], r[2]]))
  const ceTop = rows.reduce((a, r) => (r[0] > snap.spot && r[1] > (a?.[1] ?? 0) ? r : a), null as [number, number, number] | null)
  const peTop = rows.reduce((a, r) => (r[0] < snap.spot && r[2] > (a?.[2] ?? 0) ? r : a), null as [number, number, number] | null)
  let spotDone = false
  const out: ReactNode[] = []
  for (const r of rows) {
    if (!spotDone && r[0] < snap.spot) {
      out.push(<div key="spot" className="dp-lad spot"><span>{num(snap.spot)}</span></div>)
      spotDone = true
    }
    const o = f.get(r[0])
    out.push(
      <div key={r[0]} className={`dp-lad ${ceTop && r[0] === ceTop[0] ? 'res' : ''} ${peTop && r[0] === peTop[0] ? 'sup' : ''}`}
           data-tip="dp.wall.ladder" data-tip-now={`${strike(r[0])}: call OI ${(r[1] / 1e5).toFixed(1)}L${o ? ` (${qty(r[1] - o[1])} since ${first.t})` : ''} · put OI ${(r[2] / 1e5).toFixed(1)}L${o ? ` (${qty(r[2] - o[2])})` : ''}`}>
        <span className="ce"><i style={{ width: `${(100 * r[1]) / max}%` }} />{o && <b style={{ width: `${(100 * o[1]) / max}%` }} />}</span>
        <span className="k">{strike(r[0])}</span>
        <span className="pe"><i style={{ width: `${(100 * r[2]) / max}%` }} />{o && <b style={{ width: `${(100 * o[2]) / max}%` }} />}</span>
      </div>,
    )
  }
  return <div className="dp-ladder">{out}</div>
}

function WallPath({ pts, cursor }: { pts: [number, Num, Num, Num, Num][]; cursor: number | null }) {
  if (pts.length < 2) return <div className="omuted">Not recorded yet.</div>
  const W = 600
  const H = 190
  const spots = pts.map((p) => p[1]).filter((v): v is number => v != null)
  const near = (v: Num) => v != null && Math.abs(v - spots[spots.length - 1]) < spots[spots.length - 1] * 0.025
  const vals = [...spots, ...pts.flatMap((p) => [p[2], p[3], p[4]]).filter((v): v is number => near(v))]
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const pad = (hi - lo) * 0.08 || 10
  const X = (i: number) => (i / 375) * W
  const Y = (v: number) => H - ((v - lo + pad) / (hi - lo + 2 * pad)) * H
  const path = (k: 1 | 2 | 3 | 4, step: boolean) => {
    let s = ''
    let prev: number | null = null
    for (const p of pts) {
      const v = p[k]
      if (v == null || !near(v)) {
        prev = null
        continue
      }
      if (prev == null) s += `M${X(p[0]).toFixed(1)},${Y(v).toFixed(1)}`
      else if (step) s += `L${X(p[0]).toFixed(1)},${Y(prev).toFixed(1)}L${X(p[0]).toFixed(1)},${Y(v).toFixed(1)}`
      else s += `L${X(p[0]).toFixed(1)},${Y(v).toFixed(1)}`
      prev = v
    }
    return s
  }
  return (
    <div className="dp-svgwrap">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <path d={path(3, true)} className="res" />
        <path d={path(2, true)} className="sup" />
        <path d={path(4, true)} className="mp" />
        <path d={path(1, false)} className="spot" />
        {cursor != null && <line x1={X(cursor)} x2={X(cursor)} y1={0} y2={H} className="cur" />}
      </svg>
      <div className="dp-legend"><span className="spot">spot</span><span className="sup">put wall</span><span className="res">call wall</span><span className="mp">max pain</span><span>{num(lo, 0)} … {num(hi, 0)}</span></div>
    </div>
  )
}

// =========================================================================================================
// 8. STORY OF THE DAY
// =========================================================================================================
interface StoryEv { i: number; t: string; kind: string; title: string; text: string; tone: number; go: string; sev: number }
interface StoryData { day: string; pc: Num; path: [number, number][]; events: StoryEv[]; days: string[] }
const ICON: Record<string, string> = {
  gap: '⇅', orb: '⤒', high: '▲', low: '▼', vix: '⚡', wall: '▤', pcr: '⚖', view: '◎', blast: '✸', uoa: '◉', news: '✉', trade: '✎', pin: '⌖', info: 'ℹ',
}

export function StoryTab({ idx, tick, go }: { idx: string; tick: number; go: (tab: string) => void }) {
  const [day, setDay] = useState<string | null>(null)
  const [d, err] = useInsight<StoryData>(idx, 'story', tick, 60_000, day)
  const [hl, setHl] = useState<number | null>(null)
  const list = useRef<HTMLDivElement>(null)
  if (!d) return <Wait err={err} what="Writing the story of the day…" />
  const W = 600
  const H = 120
  const sp = d.path.map((p) => p[1])
  const lo = Math.min(...sp, d.pc ?? Infinity)
  const hi = Math.max(...sp, d.pc ?? -Infinity)
  const pad = (hi - lo) * 0.1 || 10
  const X = (i: number) => (clamp(i, 0, 375) / 375) * W
  const Y = (v: number) => H - ((v - lo + pad) / (hi - lo + 2 * pad)) * H
  const at = (i: number) => {
    let v: number | null = null
    for (const p of d.path) if (p[0] <= i) v = p[1]
    return v ?? d.path[0]?.[1] ?? null
  }
  return (
    <div className="dp dp-story" data-tip-scope="dpstory">
      <div className="dp-bar">
        <DaySel days={d.days} day={d.day} set={setDay} />
        <span className="sub dp-sub">{d.events.length} events · click one to open the tab that shows it</span>
      </div>
      {d.path.length > 1 && (
        <div className="dp-svgwrap story">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
            {d.pc != null && <line x1={0} x2={W} y1={Y(d.pc)} y2={Y(d.pc)} className="pc" />}
            <path d={d.path.map((p, n) => `${n ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('')} className="spot" />
          </svg>
          {d.events.map((e, n) => {
            const v = at(e.i)
            if (v == null) return null
            return (
              <i key={n} className={`dp-mark t${e.tone > 0 ? 'u' : e.tone < 0 ? 'd' : 'n'} ${hl === n ? 'on' : ''}`}
                 style={{ left: `${(100 * X(e.i)) / W}%`, top: `${(100 * Y(v)) / H}%` }}
                 data-tip="dp.story.mark" data-tip-now={`${e.t} · ${e.title}`}
                 onMouseEnter={() => {
                   setHl(n)
                   list.current?.querySelector(`[data-n="${n}"]`)?.scrollIntoView({ block: 'nearest' })
                 }}
                 onMouseLeave={() => setHl(null)} />
            )
          })}
        </div>
      )}
      <div className="dp-tl" ref={list}>
        {d.events.map((e, n) => (
          <div key={n} data-n={n} className={`dp-ev s${e.sev} ${e.tone > 0 ? 'up' : e.tone < 0 ? 'down' : ''} ${hl === n ? 'on' : ''}`}
               data-tip={`dp.story.${e.kind}`} data-tip-now={e.text}
               onMouseEnter={() => setHl(n)} onMouseLeave={() => setHl(null)}
               onClick={() => {
                 if (e.go === 'market') window.location.hash = '#/market'
                 else if (e.go !== 'journal') go(e.go)
               }}>
            <span className="t">{e.t}</span>
            <span className="ic">{ICON[e.kind] ?? '•'}</span>
            <div><b>{e.title}</b><p>{e.text}</p></div>
          </div>
        ))}
        {!d.events.length && <div className="omuted">Nothing notable recorded for this day yet.</div>}
      </div>
    </div>
  )
}

// =========================================================================================================
// 5. EXPECTED VALUE (suggestion cards and open trades)
// =========================================================================================================
export interface Sim {
  ok: boolean; n: number; vol: number; pTarget: number; pStop: number; pTime: number; ev: number; evUnit: number
  p10: number; p50: number; p90: number; pWin: number; worthless: { strike: number; type: string; p: number }[]; perLot: boolean
}
export interface EvPair { implied: Sim; realised?: Sim }
export interface EvData {
  pending?: boolean; at?: string; iv?: number; rv?: Num
  sugg?: Record<string, Record<string, EvPair>>; trades?: Record<string, EvPair>
}

export function EvBlock({ e, side }: { e?: EvPair; side: 'BUY' | 'SELL' | null }) {
  if (!e) return null
  const a = e.implied
  const b = e.realised
  const unit = a.perLot ? 'a lot' : 'a unit'
  const wl = a.worthless.map((w) => `${strike(w.strike)} ${w.type} ${pct(w.p)}`).join(', ')
  return (
    <div className="dp-evb" data-tip="dp.ev"
         data-tip-now={`${a.n.toLocaleString('en-IN')} simulated paths with the journal's exit rules · market IV ${num(a.vol, 1)}%: target ${pct(a.pTarget)}, stop ${pct(a.pStop)}, time exit ${pct(a.pTime)}, EV ${rupees(a.ev)} ${unit}${b ? ` · recent realised volatility ${num(b.vol, 1)}%: target ${pct(b.pTarget)}, stop ${pct(b.pStop)}, EV ${rupees(b.ev)}` : ''} · chance of expiring worthless: ${wl}`}>
      <div className="dp-evbar">
        <i className="tg" style={{ width: `${100 * a.pTarget}%` }} />
        <i className="tm" style={{ width: `${100 * a.pTime}%` }} />
        <i className="sl" style={{ width: `${100 * a.pStop}%` }} />
      </div>
      <div className="dp-evrow">
        <span>P(target) <b className="up">{pct(a.pTarget)}</b></span>
        <span>P(stop) <b className="down">{pct(a.pStop)}</b></span>
        <span>EV <b className={tone(a.ev)}>{rupees(a.ev)}</b>{b ? <> · real-vol <b className={tone(b.ev)}>{rupees(b.ev)}</b></> : null}</span>
      </div>
      {side === 'SELL' && <div className="dp-evrow sm"><span>worthless at expiry: {wl}</span></div>}
    </div>
  )
}

export function evCell(e?: EvPair) {
  if (!e) return '—'
  return (
    <span className={tone(e.implied.ev)} data-tip="dp.ev.trade"
          data-tip-now={`from now: target ${pct(e.implied.pTarget)}, stop ${pct(e.implied.pStop)}, time exit ${pct(e.implied.pTime)} · EV ${rupees(e.implied.ev)} at market IV${e.realised ? `, ${rupees(e.realised.ev)} at realised volatility` : ''}`}>
      {rupees(e.implied.ev)}
    </span>
  )
}


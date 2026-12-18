import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { addAlert, alertStore, refreshAlerts } from '../alertBus'
import { chartStore, closeChart, keyOf, mouse, type ChartTarget } from '../chartBus'
import {
  DEFAULT_OV, drawBack, drawFront, drawMeasure, drawPane, flushLabels, hitAt, seriesTip,
  type Analysis, type Extra, type Frame, type Measure, type OptLevels, type Overlays, type Position, type Ref, type UserLine,
} from '../chartDraw'
import { computeAll, type Indicators } from '../indicators'
import { ACCENT, BEAR, BULL, FONT_LABEL, FONT_MONO, GRID, MUTED, TEXT, rgba, type RGB } from '../theme'
import { clamp, niceTicks, prepCanvas } from '../utils'
import ChartSide from './ChartSide'
import { setTip } from '../tipcore'
import { Gutter, MaxBtn } from './Layout'

/** Candle chart of one stock, option strike or index: a preview on hover, the full chart on click. */

export type Candle = [number, number, number, number, number, number] // epoch s, o, h, l, c, volume
type Num = number | null | undefined
export type Tool = 'none' | 'line' | 'alert' | 'entry' | 'stop' | 'target'

export interface Info {
  kind: 'stock' | 'option' | 'index' | 'other'
  label: string
  name: string
  ltp?: Num; pc?: Num; chgp?: Num; open?: Num; high?: Num; low?: Num; atr?: Num; lot?: Num
  sector?: string; industry?: string; tag?: string | null
  index?: string; strike?: number; type?: 'CE' | 'PE'; expiry?: string | null; spot?: Num
  oi?: Num; oich?: Num; poi?: Num; iv?: Num; delta?: Num; theta?: Num; bid?: Num; ask?: Num; vol?: Num
}

export interface ChartData {
  sym: string
  res: string
  day: string
  live: boolean
  source: 'fyers' | 'stored' | 'local' | 'none'
  note: string
  fetchedAt: string | null
  info: Info
  candles: Candle[]
  analysis?: Analysis
  ref?: Ref
  opt?: OptLevels | null
}

const RES: [string, string][] = [['1', '1m'], ['5', '5m'], ['15', '15m'], ['60', '1h'], ['D', '1D']]
const IST = 19800
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const istDate = (t: number) => new Date((t + IST) * 1000)
const dayKey = (t: number) => Math.floor((t + IST) / 86400)
const isoDay = (t: number) => istDate(t).toISOString().slice(0, 10)
const pad = (n: number) => String(n).padStart(2, '0')
export const hhmm = (t: number) => {
  const d = istDate(t)
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}
export const dmon = (t: number) => {
  const d = istDate(t)
  return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`
}
export const num = (v: Num, d = 2) =>
  v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })
export const signed = (v: Num, d = 2) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${num(v, d)}`)
export function lakh(v: Num) {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = v < 0 ? '-' : ''
  if (a >= 1e7) return `${s}${(a / 1e7).toFixed(2)}Cr`
  if (a >= 1e5) return `${s}${(a / 1e5).toFixed(1)}L`
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(0)}K`
  return `${s}${a.toFixed(0)}`
}
const dayMon = (iso: string | null | undefined) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—'
const tick = (p: number) => Math.round(p * 20) / 20

async function getChart(t: ChartTarget, res: string, local: boolean): Promise<ChartData> {
  const q = new URLSearchParams({ res, local: local ? '1' : '0' })
  if (t.sym) q.set('sym', t.sym)
  else {
    q.set('view', t.view ?? '')
    q.set('s', t.s ?? '')
  }
  const r = await fetch(`/api/chart?${q}`, { cache: 'no-store' })
  if (!r.ok) throw new Error(r.status === 404 ? 'No chart for this symbol' : `HTTP ${r.status}`)
  return r.json()
}

/** price change vs the previous close, from the header info or the candles */
function change(d: ChartData | null) {
  const ltp = d?.info.ltp ?? d?.candles.at(-1)?.[4]
  const pc = d?.info.pc
  const chg = ltp != null && pc ? ltp - pc : null
  const pct = chg != null && pc ? (100 * chg) / pc : d?.info.chgp ?? null
  return { ltp, chg, pct }
}

// ---- the canvas ----------------------------------------------------------------------------------
interface CanvasProps {
  candles: Candle[]
  pc?: Num
  res: string
  compact?: boolean
  extra?: Omit<Extra, 'intraday' | 'ind'>
  ind?: Indicators
  tool?: Tool
  onPick?: (tool: Tool, price: number) => void
}

interface Geo {
  x0: number
  plotR: number
  cw: number
  start: number
  count: number
  back: number
  n: number
  lo: number
  hi: number
  y0: number
  y1: number
}

const TOOL_COLOR: Record<Tool, string> = {
  none: '', line: 'rgba(120,170,255,0.9)', alert: 'rgba(255,196,0,0.95)', entry: 'rgba(120,170,255,1)',
  stop: rgba(BEAR, 1), target: rgba(BULL, 1),
}
const TOOL_TEXT: Record<Tool, string> = {
  none: '', line: 'click to draw a line', alert: 'click to set an alert', entry: 'click to set the entry',
  stop: 'click to set the stop', target: 'click to set the target',
}

export function CandleCanvas({ candles, pc, res, compact = false, extra, ind, tool = 'none', onPick }: CanvasProps) {
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hov, setHov] = useState<{ x: number; y: number } | null>(null)
  const [win, setWin] = useState<{ count: number; back: number } | null>(null)
  const [meas, setMeas] = useState<Measure | null>(null)
  const geo = useRef<Geo | null>(null)
  // the last drawn frame and its regions, for the hover explanations
  const tipGeo = useRef<{
    f: Frame; ex: Extra; volTop: number; volBottom: number; paneTop: number; pane: string | null; botY: number
    lastY: number | null; lastPx: number; pcY: number | null
  } | null>(null)
  const drag = useRef<{ x: number; back: number } | null>(null)
  const touch = useRef<{ x: number; back: number; d0?: number; count0?: number; anchor?: number; frac?: number } | null>(null)
  const down = useRef<{ x: number; y: number; moved: boolean; measure: boolean } | null>(null)
  const sig = `${res}|${candles[0]?.[0] ?? 0}`

  useEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    setWin(null)
    setMeas(null)
  }, [sig])

  // wheel zoom around the mouse (native listener: React's is passive and cannot stop the page scrolling)
  useEffect(() => {
    const el = cv.current
    if (!el || compact) return
    const onWheel = (e: WheelEvent) => {
      const g = geo.current
      if (!g || g.n < 2) return
      e.preventDefault()
      const mx = e.offsetX
      const count = clamp(Math.round(g.count * (e.deltaY > 0 ? 1.18 : 1 / 1.18)), Math.min(g.n, 12), g.n)
      if (count === g.count) return
      const anchor = g.start + clamp((mx - g.x0) / g.cw, 0, g.count)
      const start = anchor - ((mx - g.x0) / (g.plotR - g.x0)) * count
      const back = clamp(Math.round(g.n - (start + count)), 0, g.n - count)
      setWin({ count, back })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [compact])

  useEffect(() => {
    const { w, h } = size
    const canvas = cv.current
    if (!canvas || w < 40 || h < 40) return
    const ctx = prepCanvas(canvas, w, h)
    const n = candles.length
    if (!n) {
      geo.current = null
      return
    }
    const ov: Overlays = extra?.ov ?? { ...DEFAULT_OV, vwap: !compact }
    const intraday = res !== 'D'
    const AX = compact ? 52 : 70
    const TOP = compact ? 6 : 26
    const BOT = compact ? 14 : 22
    const x0 = compact ? 4 : 10
    const plotR = w - AX
    const plotW = plotR - x0
    const fit = Math.max(20, Math.floor(plotW / 2.2))
    const count = clamp(win?.count ?? Math.min(n, fit), Math.min(n, 12), n)
    const back = clamp(win?.back ?? 0, 0, n - count)
    const end = n - back
    const start = end - count
    const cw = plotW / count
    const X = (k: number) => x0 + (k - start + 0.5) * cw
    const vis = candles.slice(start, end)
    const hasVol = ov.vol && vis.some((c) => c[5] > 0)
    const avail = h - TOP - BOT
    const paneOn = !compact && ind && ov.pane !== 'none'
    const paneH = paneOn ? avail * 0.2 : 0
    const volH = hasVol ? avail * (compact ? 0.15 : 0.13) : 0
    const y0 = TOP
    const volBottom = h - BOT - paneH - (paneOn ? 10 : 0)
    const y1 = volBottom - volH - (hasVol ? 6 : 0)

    // the last session's first candle (prev close belongs to it)
    const lastDay = dayKey(candles[n - 1][0])
    let dayStart = n - 1
    while (intraday && dayStart > 0 && dayKey(candles[dayStart - 1][0]) === lastDay) dayStart--

    let lo = Math.min(...vis.map((c) => c[3]))
    let hi = Math.max(...vis.map((c) => c[2]))
    const span0 = Math.max(hi - lo, hi * 0.002)
    const showPc = intraday && pc != null && end > dayStart && pc >= lo - span0 * 0.6 && pc <= hi + span0 * 0.6
    if (showPc && pc != null) {
      lo = Math.min(lo, pc)
      hi = Math.max(hi, pc)
    }
    // keep the trader's own position on screen
    const pos = extra?.pos
    for (const v of [pos?.entry, pos?.stop, pos?.target]) {
      if (v != null && v > lo - span0 * 1.5 && v < hi + span0 * 1.5) {
        lo = Math.min(lo, v)
        hi = Math.max(hi, v)
      }
    }
    const padY = Math.max(hi - lo, hi * 0.002) * 0.08
    lo -= padY
    hi += padY
    const Y = (p: number) => y0 + ((hi - p) / (hi - lo)) * (y1 - y0)
    geo.current = { x0, plotR, cw, start, count, back, n, lo, hi, y0, y1 }

    // price grid
    ctx.font = `${compact ? 9.5 : 10.5}px ${FONT_MONO}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const ticks = niceTicks(lo, hi, compact ? 3 : 7)
    const tstep = ticks.length > 1 ? ticks[1] - ticks[0] : 1
    const tdec = tstep >= 1 ? 0 : tstep >= 0.1 ? 1 : 2
    for (const t of ticks) {
      const y = Math.round(Y(t)) + 0.5
      if (y < y0 - 2 || y > y1 + 2) continue
      ctx.strokeStyle = GRID
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(x0, y)
      ctx.lineTo(plotR, y)
      ctx.stroke()
      ctx.fillStyle = MUTED
      ctx.fillText(num(t, tdec), plotR + 6, y)
    }

    const hk = hov && hov.x >= x0 && hov.x <= plotR && hov.y >= y0 && hov.y <= h - BOT
      ? clamp(start + Math.floor((hov.x - x0) / cw), start, end - 1) : -1

    // time labels and day separators
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    const mins = intraday ? Number(res) : 1440
    const step = [15, 30, 60, 120].find((m) => (m / mins) * cw >= 74) ?? 9999
    let lastX = -1e9
    for (let k = start; k < end; k++) {
      const t = candles[k][0]
      const newDay = k > start && dayKey(t) !== dayKey(candles[k - 1][0])
      let text = ''
      let strong = false
      if (intraday) {
        const mod = ((t + IST) % 86400) / 60
        if (newDay) {
          ctx.strokeStyle = 'rgba(160,180,210,0.18)'
          ctx.setLineDash([3, 4])
          ctx.beginPath()
          ctx.moveTo(Math.round(X(k) - cw / 2) + 0.5, y0)
          ctx.lineTo(Math.round(X(k) - cw / 2) + 0.5, h - BOT)
          ctx.stroke()
          ctx.setLineDash([])
          text = dmon(t)
          strong = true
        } else if (k === start && start === 0) {
          text = count > 1.5 * (375 / mins) ? dmon(t) : hhmm(t)
          strong = text.includes(' ')
        } else if (step < 9999 && mod % step === 0) text = hhmm(t)
      } else {
        const d = istDate(t)
        const pd = k > start ? istDate(candles[k - 1][0]) : null
        if (pd && d.getUTCMonth() !== pd.getUTCMonth()) {
          text = d.getUTCMonth() === 0 ? String(d.getUTCFullYear()) : MON[d.getUTCMonth()]
          strong = d.getUTCMonth() === 0
        }
      }
      if (!text || compact) continue
      const x = Math.max(X(k), x0 + 24)
      if (x - lastX < (strong ? 56 : 70) || x > plotR - 18) continue
      if (hk >= 0 && Math.abs(x - X(hk)) < 60) continue
      ctx.font = strong ? `700 10.5px ${FONT_MONO}` : `10px ${FONT_MONO}`
      ctx.fillStyle = strong ? TEXT : MUTED
      ctx.fillText(text, x, h - 7)
      lastX = x
    }
    if (compact) {
      ctx.font = `9px ${FONT_MONO}`
      ctx.fillStyle = MUTED
      ctx.textAlign = 'left'
      ctx.fillText(intraday ? hhmm(candles[start][0]) : dmon(candles[start][0]), x0, h - 3)
      ctx.textAlign = 'right'
      ctx.fillText(intraday ? hhmm(candles[end - 1][0]) : dmon(candles[end - 1][0]), plotR, h - 3)
    }

    const sessX = !intraday ? x0 : dayStart >= end ? plotR + 1 : Math.max(x0, X(dayStart) - cw / 2)
    const f: Frame = { ctx, c: candles, X, Y, x0, plotR, y0, y1, AX, sessX, start, end, cw, lo, hi, labels: [], tags: [], hits: [] }
    const ex: Extra = { ov, ...extra, ind, intraday }
    const clip = () => {
      ctx.save()
      ctx.beginPath()
      ctx.rect(x0, y0, plotW, y1 - y0)
      ctx.clip()
    }
    if (extra) {
      clip()
      drawBack(f, ex)
      ctx.restore()
    }

    // volume
    const bw = Math.max(1, Math.min(cw * 0.72, 16))
    if (hasVol) {
      const maxV = Math.max(...vis.map((c) => c[5])) || 1
      for (let k = start; k < end; k++) {
        const c = candles[k]
        const vh = (c[5] / maxV) * volH
        const surge = ind && ind.volAvg[k] != null && c[5] >= 2 * ind.volAvg[k]!
        ctx.fillStyle = rgba(c[4] >= c[1] ? BULL : BEAR, surge ? 0.7 : 0.32)
        ctx.fillRect(X(k) - bw / 2, volBottom - vh, bw, vh)
      }
    }

    // prev close
    if (showPc && pc != null) {
      const y = Math.round(Y(pc)) + 0.5
      const xa = Math.max(x0, X(dayStart) - cw / 2)
      ctx.strokeStyle = 'rgba(160,170,185,0.55)'
      ctx.setLineDash([2, 4])
      ctx.beginPath()
      ctx.moveTo(xa, y)
      ctx.lineTo(plotR, y)
      ctx.stroke()
      ctx.setLineDash([])
      if (!compact) {
        ctx.font = `600 10px ${FONT_LABEL}`
        ctx.fillStyle = 'rgba(160,170,185,0.85)'
        ctx.textAlign = 'left'
        ctx.textBaseline = 'bottom'
        ctx.fillText(`PREV CLOSE ${num(pc)}`, xa + 4, y - 2)
      }
    }

    // candles
    for (let k = start; k < end; k++) {
      const [, o, hh, ll, c] = candles[k]
      const color = c >= o ? BULL : BEAR
      const x = X(k)
      ctx.fillStyle = rgba(color, 0.9)
      ctx.fillRect(Math.round(x) - 0.5, Y(hh), 1, Math.max(1, Y(ll) - Y(hh)))
      const top = Y(Math.max(o, c))
      const bh = Math.max(1, Math.abs(Y(o) - Y(c)))
      ctx.fillStyle = rgba(color, c >= o ? 0.85 : 0.9)
      ctx.fillRect(x - bw / 2, top, bw, bh)
    }

    if (extra) {
      clip()
      drawFront(f, ex)
      ctx.restore()
      flushLabels(f)
    }

    // last price
    const last = candles[n - 1]
    const ref = pc ?? candles[dayStart][1]
    const tone: RGB = last[4] >= ref ? BULL : BEAR
    const ly = Y(last[4])
    if (ly >= y0 && ly <= y1) {
      ctx.strokeStyle = rgba(tone, 0.6)
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.moveTo(end === n ? X(n - 1) : x0, Math.round(ly) + 0.5)
      ctx.lineTo(plotR, Math.round(ly) + 0.5)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.font = `700 ${compact ? 9.5 : 11}px ${FONT_MONO}`
      const th = compact ? 15 : 18
      ctx.fillStyle = rgba(tone, 0.95)
      ctx.shadowColor = rgba(tone, 0.8)
      ctx.shadowBlur = 8
      ctx.fillRect(plotR + 1, ly - th / 2, AX - 2, th)
      ctx.shadowBlur = 0
      ctx.fillStyle = '#04110c'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(num(last[4], last[4] >= 1000 ? 1 : 2), plotR + 5, ly + 0.5)
    }

    if (compact) return

    tipGeo.current = {
      f, ex, volTop: hasVol ? volBottom - volH : Infinity, volBottom, paneTop: paneOn ? h - BOT - paneH : Infinity,
      pane: paneOn ? ov.pane : null, botY: h - BOT, lastY: ly >= y0 && ly <= y1 ? ly : null, lastPx: last[4],
      pcY: showPc && pc != null ? Y(pc) : null,
    }
    if (paneOn && ind && ov.pane !== 'none') drawPane(f, ov.pane, ind, h - BOT - paneH, h - BOT - 2, hk)
    if (meas) drawMeasure(f, meas, mins)

    // crosshair and readout
    let k = n - 1
    if (hov && hk >= 0) {
      k = hk
      const x = Math.round(X(k)) + 0.5
      const placing = tool !== 'none' && hov.y <= y1
      ctx.strokeStyle = 'rgba(230,237,243,0.28)'
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(x, y0)
      ctx.lineTo(x, h - BOT)
      if (hov.y <= y1 && !placing) {
        ctx.moveTo(x0, Math.round(hov.y) + 0.5)
        ctx.lineTo(plotR, Math.round(hov.y) + 0.5)
      }
      ctx.stroke()
      ctx.setLineDash([])
      ctx.font = `600 10.5px ${FONT_MONO}`
      if (hov.y <= y1) {
        const p = hi - ((hov.y - y0) / (y1 - y0)) * (hi - lo)
        if (placing) {
          ctx.strokeStyle = TOOL_COLOR[tool]
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.moveTo(x0, Math.round(hov.y) + 0.5)
          ctx.lineTo(plotR, Math.round(hov.y) + 0.5)
          ctx.stroke()
          ctx.lineWidth = 1
          ctx.font = `700 10.5px ${FONT_LABEL}`
          ctx.fillStyle = TOOL_COLOR[tool]
          ctx.textAlign = 'left'
          ctx.textBaseline = 'bottom'
          ctx.fillText(TOOL_TEXT[tool].toUpperCase(), x0 + 6, hov.y - 3)
          ctx.font = `600 10.5px ${FONT_MONO}`
        }
        ctx.fillStyle = placing ? TOOL_COLOR[tool] : '#1b2433'
        ctx.fillRect(plotR + 1, hov.y - 9, AX - 2, 18)
        ctx.fillStyle = placing ? '#04110c' : TEXT
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(num(placing ? tick(p) : p, p >= 1000 ? 1 : 2), plotR + 5, hov.y + 0.5)
      }
      const tt = intraday ? `${dmon(candles[k][0])} ${hhmm(candles[k][0])}` : `${dmon(candles[k][0])} ${istDate(candles[k][0]).getUTCFullYear()}`
      const tw = ctx.measureText(tt).width + 12
      const tx = clamp(x - tw / 2, x0, plotR - tw)
      ctx.fillStyle = '#1b2433'
      ctx.fillRect(tx, h - BOT + 2, tw, 17)
      ctx.fillStyle = TEXT
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(tt, tx + tw / 2, h - BOT + 11)
    }
    const c = candles[k]
    const prevC = k > 0 ? candles[k - 1][4] : c[1]
    const parts: [string, string, string?][] = [
      [intraday ? `${dmon(c[0])} ${hhmm(c[0])}` : `${dmon(c[0])} ${istDate(c[0]).getUTCFullYear()}`, ''],
      ['O', num(c[1])], ['H', num(c[2])], ['L', num(c[3])], ['C', num(c[4])],
      ['', `${signed(prevC ? (100 * (c[4] - prevC)) / prevC : null)}%`, c[4] >= prevC ? 'up' : 'down'],
    ]
    if (c[5] > 0) {
      const va = ind?.volAvg[k]
      parts.push(['VOL', `${lakh(c[5])}${va ? ` (${(c[5] / va).toFixed(1)}×)` : ''}`])
    }
    const vw = intraday && ov.vwap ? ind?.vwap.vw[k] : null
    if (vw != null) parts.push(['VWAP', num(vw), 'acc'])
    if (ov.ema && ind) {
      const e21 = ind.ema21[k]
      const e50 = ind.ema50[k]
      if (e21 != null) parts.push(['EMA21', num(e21), 'e21'])
      if (e50 != null) parts.push(['EMA50', num(e50), 'e50'])
    }
    if (ov.st && ind?.st.line[k] != null) parts.push(['ST', num(ind.st.line[k]), ind.st.dir[k] === 1 ? 'up' : 'down'])
    let rx = x0
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const tone2 = (cls?: string) =>
      cls === 'up' ? rgba(BULL, 1) : cls === 'down' ? rgba(BEAR, 1) : cls === 'acc' ? rgba(ACCENT, 1)
        : cls === 'e21' ? 'rgba(255,145,77,1)' : cls === 'e50' ? 'rgba(77,208,225,1)' : TEXT
    for (const [lab, val, cls] of parts) {
      if (rx > plotR - 60) break
      if (lab) {
        const isDate = /\d{2}:|\d{4}$|^\d/.test(lab)
        ctx.font = `700 10.5px ${isDate ? FONT_MONO : FONT_LABEL}`
        ctx.fillStyle = isDate ? TEXT : cls && cls !== 'up' && cls !== 'down' ? tone2(cls) : MUTED
        ctx.fillText(lab, rx, 12)
        rx += ctx.measureText(lab).width + 5
      }
      if (val) {
        ctx.font = `600 11px ${FONT_MONO}`
        ctx.fillStyle = tone2(cls)
        ctx.fillText(val, rx, 12)
        rx += ctx.measureText(val).width
      }
      rx += 14
    }
  }, [candles, pc, res, size, hov, win, compact, extra, ind, tool, meas])

  const pos = (e: React.MouseEvent) => {
    const b = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - b.left, y: e.clientY - b.top }
  }
  const at = (p: { x: number; y: number }) => {
    const g = geo.current!
    const k = clamp(g.start + Math.floor((p.x - g.x0) / g.cw), 0, g.n - 1)
    const price = g.hi - ((p.y - g.y0) / (g.y1 - g.y0)) * (g.hi - g.lo)
    return { k, price }
  }
  // name the object under the mouse for the explanation box
  const explain = (el: HTMLElement, p: { x: number; y: number }) => {
    const t = tipGeo.current
    const g = geo.current
    if (!t || !g || tool !== 'none' || drag.current || down.current) return setTip(el, null)
    const { f } = t
    const { k, price } = at(p)
    const c = candles[k]
    if (p.y < f.y0 - 2) return setTip(el, 'cv.readout')
    if (p.x > f.plotR) {
      if (p.y >= f.y0 && p.y <= f.y1) return setTip(el, 'cv.axis', `here: ${num(price, price >= 1000 ? 1 : 2)}`)
      return setTip(el, 'cv.axis')
    }
    if (p.y >= t.paneTop && t.pane && ind) {
      if (t.pane === 'rsi') {
        const v = ind.rsi[k]
        return setTip(el, 'cv.rsi', v == null ? undefined : `RSI ${v.toFixed(1)}${v >= 70 ? ' · overbought zone' : v <= 30 ? ' · oversold zone' : ''}`)
      }
      const m = ind.macd.line[k]
      const s = ind.macd.signal[k]
      return setTip(el, 'cv.macd', m == null || s == null ? undefined : `MACD ${m.toFixed(2)} vs signal ${s.toFixed(2)} · momentum ${m >= s ? 'up' : 'down'}`)
    }
    if (p.y >= t.volTop - 2 && p.y <= t.volBottom + 2) {
      const va = ind?.volAvg[k]
      return setTip(el, 'cv.vol', c && c[5] > 0 ? `${lakh(c[5])}${va ? ` · ${(c[5] / va).toFixed(1)}× the 20-bar average` : ''}` : undefined)
    }
    if (p.y > f.y1) return setTip(el, null)
    // drawn objects: the thinnest under the mouse wins; indicator lines beat zones
    const h = hitAt(f, p.x, p.y)
    const sr = seriesTip(f, t.ex, k, p.y)
    if (h && h.y1 - h.y0 <= 10) return setTip(el, h.key, h.now)
    if (sr) return setTip(el, sr[0], sr[1])
    if (t.lastY != null && Math.abs(p.y - t.lastY) <= 4) return setTip(el, 'cv.last', num(t.lastPx))
    if (t.pcY != null && Math.abs(p.y - t.pcY) <= 4) return setTip(el, 'cv.prevclose', pc != null ? num(pc) : undefined)
    if (h) return setTip(el, h.key, h.now)
    if (c && price <= c[2] && price >= c[3]) {
      const body = Math.abs(c[4] - c[1])
      const rng = c[2] - c[3] || 1
      const shape = body / rng < 0.25 ? 'small body: indecision' : c[4] >= c[1] ? 'buyers won this candle' : 'sellers won this candle'
      return setTip(el, 'cv.candle', `O ${num(c[1])} H ${num(c[2])} L ${num(c[3])} C ${num(c[4])} · ${shape}`)
    }
    setTip(el, null)
  }
  return (
    <div ref={wrap} className="ccanvas">
      <canvas
        ref={cv}
        style={tool !== 'none' ? { cursor: 'cell' } : undefined}
        onMouseMove={
          compact
            ? undefined
            : (e) => {
                const p = pos(e)
                const g = geo.current
                const dn = down.current
                if (dn && Math.hypot(p.x - dn.x, p.y - dn.y) > 4) dn.moved = true
                if (dn?.measure && g) {
                  const a = at(p)
                  setMeas((m) => (m ? { ...m, k2: a.k, p2: a.price } : m))
                } else if (drag.current && g) {
                  const back = clamp(drag.current.back + Math.round((p.x - drag.current.x) / g.cw), 0, g.n - g.count)
                  if (back !== g.back) setWin({ count: g.count, back })
                }
                setHov(p)
                explain(e.currentTarget, p)
              }
        }
        onMouseDown={
          compact
            ? undefined
            : (e) => {
                const p = pos(e)
                if (!geo.current) return
                if (e.shiftKey) {
                  const a = at(p)
                  down.current = { ...p, moved: false, measure: true }
                  setMeas({ k1: a.k, p1: a.price, k2: a.k, p2: a.price })
                  return
                }
                setMeas(null)
                down.current = { ...p, moved: false, measure: false }
                drag.current = { x: p.x, back: geo.current.back }
              }
        }
        onMouseUp={(e) => {
          const dn = down.current
          const g = geo.current
          if (dn && !dn.moved && !dn.measure && tool !== 'none' && onPick && g) {
            const p = pos(e)
            if (p.y >= g.y0 && p.y <= g.y1) onPick(tool, tick(at(p).price))
          }
          down.current = null
          drag.current = null
        }}
        onMouseLeave={() => {
          drag.current = null
          down.current = null
          setHov(null)
        }}
        onDoubleClick={compact ? undefined : () => setWin(null)}
        // touch: one finger pans (and moves the crosshair), two fingers pinch to zoom
        onTouchStart={compact ? undefined : (e) => {
          const g = geo.current
          if (!g) return
          const b = e.currentTarget.getBoundingClientRect()
          if (e.touches.length === 1) {
            const t = e.touches[0]
            touch.current = { x: t.clientX - b.left, back: g.back }
            setHov({ x: t.clientX - b.left, y: t.clientY - b.top })
          } else if (e.touches.length === 2) {
            const [a, c] = [e.touches[0], e.touches[1]]
            const mid = (a.clientX + c.clientX) / 2 - b.left
            const frac = clamp((mid - g.x0) / (g.plotR - g.x0), 0, 1)
            touch.current = { x: mid, back: g.back, d0: Math.max(20, Math.abs(a.clientX - c.clientX)), count0: g.count, anchor: g.start + frac * g.count, frac }
            setHov(null)
          }
        }}
        onTouchMove={compact ? undefined : (e) => {
          const g = geo.current
          const t0 = touch.current
          if (!g || !t0) return
          const b = e.currentTarget.getBoundingClientRect()
          if (e.touches.length === 1 && t0.d0 == null) {
            const t = e.touches[0]
            const x = t.clientX - b.left
            const back = clamp(t0.back + Math.round((x - t0.x) / g.cw), 0, g.n - g.count)
            if (back !== g.back) setWin({ count: g.count, back })
            setHov({ x, y: t.clientY - b.top })
          } else if (e.touches.length === 2 && t0.d0 && t0.count0 && t0.anchor != null && t0.frac != null) {
            const d = Math.max(20, Math.abs(e.touches[0].clientX - e.touches[1].clientX))
            const count = clamp(Math.round((t0.count0 * t0.d0) / d), Math.min(g.n, 12), g.n)
            const start = t0.anchor - t0.frac * count
            const back = clamp(Math.round(g.n - (start + count)), 0, g.n - count)
            if (count !== g.count || back !== g.back) setWin({ count, back })
          }
        }}
        onTouchEnd={compact ? undefined : (e) => {
          if (!e.touches.length) touch.current = null
        }}
      />
    </div>
  )
}

// ---- full chart (click) ----------------------------------------------------------------------------
function Meta({ d }: { d: ChartData }) {
  const i = d.info
  const cell = (k: string, v: string, cls = '') => (
    <span key={k}>
      <small>{k}</small>
      <b className={cls}>{v}</b>
    </span>
  )
  if (i.kind === 'option') {
    return (
      <div className="cm-meta" data-tip-scope="chartmeta">
        {cell('EXPIRY', dayMon(i.expiry))}
        {cell('SPOT', num(i.spot))}
        {cell('OI', `${lakh(i.oi)} (${i.oich != null && i.oich >= 0 ? '+' : ''}${lakh(i.oich)})`)}
        {cell('IV', num(i.iv, 1))}
        {cell('DELTA', num(i.delta))}
        {cell('THETA', num(i.theta))}
        {cell('BID · ASK', `${num(i.bid)} · ${num(i.ask)}`)}
        {cell('VOLUME', lakh(i.vol))}
        {cell('LOT', i.lot ? String(i.lot) : '—')}
        {i.tag && <em className={`cm-tag ${/^(LONG BUILD|SHORT COVER)/.test(i.tag) ? 'up' : 'down'}`} data-tip={`oi.${i.tag}`}>{i.tag}</em>}
      </div>
    )
  }
  return (
    <div className="cm-meta" data-tip-scope="chartmeta">
      {cell('OPEN', num(i.open))}
      {cell('HIGH', num(i.high), 'up')}
      {cell('LOW', num(i.low), 'down')}
      {cell('PREV CLOSE', num(i.pc))}
      {i.atr != null && cell('ATR', num(i.atr))}
      {i.lot ? cell('LOT', String(i.lot)) : null}
      {i.sector && <span className="cm-sec">{i.sector}{i.industry && i.industry !== i.sector ? ` · ${i.industry}` : ''}</span>}
      {i.tag && <em className={`cm-tag ${i.tag.startsWith('LONG BUILD') || i.tag.startsWith('SHORT COVER') ? 'up' : 'down'}`} data-tip={`oi.${i.tag}`}>{i.tag}</em>}
    </div>
  )
}

const OV_GROUPS: { name: string; items: [keyof Overlays, string, string][] }[] = [
  { name: 'SMC', items: [
    ['ob', 'OB', 'Order blocks: the last opposite candle before a move that broke structure'],
    ['fvg', 'FVG', 'Fair-value gaps: three-candle imbalances not yet filled'],
    ['liq', 'LIQ', 'Liquidity: equal highs / lows where stops rest, and sweeps of them'],
    ['bos', 'BOS', 'Market structure: break of structure / change of character, HH HL LH LL swings'],
    ['sr', 'S/R', 'Support and resistance zones from repeated swing turns'],
  ] },
  { name: 'LEVELS', items: [
    ['lvl', 'KEY', 'Previous day / week high-low-close, opening range, 52-week high-low'],
    ['piv', 'PIVOTS', 'Floor pivots and the central pivot range (CPR) from yesterday'],
    ['oi', 'OI', 'Index charts: call wall, put wall, max pain and the expected move from the ATM straddle'],
    ['vp', 'VP', 'Volume profile of the session: point of control and value area'],
  ] },
  { name: 'IND', items: [
    ['vwap', 'VWAP', 'Session VWAP with ±1σ and ±2σ bands'],
    ['ema', 'EMA', 'EMA 9 (yellow) · 21 (orange) · 50 (cyan) · 200 (violet)'],
    ['bb', 'BB', 'Bollinger bands 20, 2'],
    ['st', 'ST', 'SuperTrend 10, 3: a trailing stop that flips with the trend'],
    ['vol', 'VOL', 'Volume bars (bright = 2× the 20-bar average)'],
  ] },
]

const LINES_KEY = 'chart.lines'
function loadLines(sym: string): UserLine[] {
  try {
    return (JSON.parse(localStorage.getItem(LINES_KEY) || '{}')[sym] ?? []) as UserLine[]
  } catch {
    return []
  }
}
function saveLines(sym: string, lines: UserLine[]) {
  let all: Record<string, UserLine[]> = {}
  try {
    all = JSON.parse(localStorage.getItem(LINES_KEY) || '{}')
  } catch { /* start fresh */ }
  if (lines.length) all[sym] = lines
  else delete all[sym]
  localStorage.setItem(LINES_KEY, JSON.stringify(all))
}

function loadOv(): Overlays {
  try {
    return { ...DEFAULT_OV, ...JSON.parse(localStorage.getItem('chart.ov') || '{}') }
  } catch {
    return DEFAULT_OV
  }
}

function ChartModal({ t }: { t: ChartTarget }) {
  const [res, setResState] = useState(() => localStorage.getItem('chart.res') || '5')
  const [d, setD] = useState<ChartData | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [ov, setOvState] = useState<Overlays>(loadOv)
  const [tool, setTool] = useState<Tool>('none')
  const [lines, setLinesState] = useState<UserLine[]>([])
  const [pos, setPos] = useState<Position>({ side: 'long', entry: null, stop: null, target: null })
  const [showPos, setShowPos] = useState(true)
  const [side, setSide] = useState(() => localStorage.getItem('chart.side') !== '0')
  const alerts = useSyncExternalStore(alertStore.subscribe, alertStore.get).alerts
  const k = keyOf(t)
  const setRes = (r: string) => {
    localStorage.setItem('chart.res', r)
    setResState(r)
  }
  const setOv = (p: Partial<Overlays>) =>
    setOvState((o) => {
      const nx = { ...o, ...p }
      localStorage.setItem('chart.ov', JSON.stringify(nx))
      return nx
    })
  const setLines = (ls: UserLine[]) => {
    setLinesState(ls)
    if (d?.sym) saveLines(d.sym, ls)
  }
  const toggleSide = () => {
    localStorage.setItem('chart.side', side ? '0' : '1')
    setSide(!side)
  }

  useEffect(() => {
    refreshAlerts()
  }, [])
  useEffect(() => {
    if (d?.sym) setLinesState(loadLines(d.sym))
  }, [d?.sym])

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
        if (e.key === 'Escape') el.blur()
        return
      }
      if (e.key === 'Escape') {
        if (tool !== 'none') setTool('none')
        else closeChart()
      } else if (/^[1-5]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) setRes(RES[Number(e.key) - 1][0])
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [tool])

  useEffect(() => {
    let alive = true
    let full = false
    let busy = false
    setErr('')
    setLoading(true)
    setD(null)
    // what the app already holds comes back at once; the Fyers history replaces it when it arrives
    getChart(t, res, true)
      .then((x) => alive && !full && setD(x))
      .catch(() => {})
    const pull = () => {
      if (busy) return
      busy = true
      getChart(t, res, false)
        .then((x) => {
          if (!alive) return
          full = true
          setD(x)
          setErr('')
        })
        .catch((e) => alive && setErr(String(e.message || e)))
        .finally(() => {
          busy = false
          if (alive) setLoading(false)
        })
    }
    pull()
    const iv = setInterval(() => document.visibilityState === 'visible' && pull(), 20_000)
    return () => {
      alive = false
      clearInterval(iv)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k, res])

  const ind = useMemo(() => (d && d.candles.length ? computeAll(d.candles) : undefined), [d])
  const symAlerts = useMemo(
    () => (d ? alerts.filter((a) => a.sym === d.sym && a.active).map((a) => ({ id: a.id, price: a.price, cond: a.cond })) : []),
    [alerts, d],
  )
  const extra = useMemo(
    () => ({
      ov,
      an: d?.analysis,
      ref: d?.ref,
      opt: d?.opt,
      lines,
      alerts: symAlerts,
      pos: showPos && pos.entry != null ? pos : null,
    }),
    [ov, d, lines, symAlerts, pos, showPos],
  )

  const { ltp, chg, pct } = change(d)
  const i = d?.info
  const label = i?.label ?? t.label
  const setAlertAt = (price: number, note = '') => {
    if (!d) return
    addAlert({ sym: d.sym, label, price, note })
  }
  const onPick = (tl: Tool, price: number) => {
    if (tl === 'line') setLines([...lines, { id: `${Date.now()}`, price }])
    else if (tl === 'alert') setAlertAt(price, 'set on the chart')
    else if (tl === 'entry' || tl === 'stop' || tl === 'target') {
      setPos((p) => ({ ...p, [tl]: price }))
      setShowPos(true)
    }
    setTool('none')
  }
  const src = !d
    ? loading ? 'Loading…' : ''
    : d.source === 'fyers'
      ? `Fyers history · fetched ${d.fetchedAt}${d.live ? ' · refreshes about once a minute' : ''}`
      : d.source === 'stored'
        ? 'Daily bars saved by the app (no API call)'
        : d.source === 'local'
          ? `Prices the app recorded today${loading ? ' · loading the full history from Fyers…' : ''}`
          : loading ? 'Loading from Fyers…' : 'No candles yet'
  const toolBtn = (tl: Tool, text: string, title: string) => (
    <button className={`ct-tool ${tool === tl ? 'on' : ''}${tl === 'alert' ? ' owner-only' : ''}`} data-tip={title} onClick={() => setTool(tool === tl ? 'none' : tl)}>{text}</button>
  )
  return (
    <div className="cmodal-back" onMouseDown={(e) => e.target === e.currentTarget && closeChart()}>
      <div className={`cmodal ${(chg ?? 0) >= 0 ? 'up' : 'down'}`} role="dialog" aria-label={`${label} chart`}>
        <div className="cm-head">
          <span className={`cm-kind ${i?.kind ?? ''}`} data-tip="cm.kind">{i?.kind === 'option' ? i.type : (i?.kind ?? '').toUpperCase() || '…'}</span>
          <div className="cm-title">
            <b>{label}</b>
            <span>{i && i.name !== i.label ? i.name : i?.kind === 'option' ? `${i.index} option` : ''}</span>
          </div>
          <div className="cm-px" data-tip="cm.price"
               data-tip-now={ltp != null ? `${num(ltp)} · ${signed(chg)} (${signed(pct)}%) vs the previous close${d?.live ? ' · market open' : ''}` : undefined}>
            <b>{num(ltp)}</b>
            <span className={(chg ?? 0) >= 0 ? 'up' : 'down'}>
              {signed(chg)} ({signed(pct)}%)
            </span>
            {d?.live && <i className="live" />}
          </div>
          <div className="grow" />
          <div className="seg cm-res" data-tip="cm.res">
            {RES.map(([r, lab], j) => (
              <button key={r} className={res === r ? 'on' : ''} onClick={() => setRes(r)} data-tip-now={`${lab} candles (key ${j + 1})`}>{lab}</button>
            ))}
          </div>
          <button className={`cm-sidebtn ${side ? 'on' : ''}`} onClick={toggleSide} data-tip="cm.panel">PANEL</button>
          <MaxBtn sel=".cmodal" />
          <button className="cm-x" onClick={closeChart} data-tip="" aria-label="Close (Esc)">×</button>
        </div>
        {d && <Meta d={d} />}
        <div className="ctools">
          {OV_GROUPS.map((g) => (
            <div className="ct-group" key={g.name}>
              <small>{g.name}</small>
              {g.items.map(([key, text, title]) =>
                key === 'oi' && !d?.opt ? null : (
                  <button key={key} className={`ct-chip ${ov[key] ? 'on' : ''} k-${key}`} data-tip={`tb.${key}`} data-tip-now={`${title} · ${ov[key] ? 'on' : 'off'}`} onClick={() => setOv({ [key]: !ov[key] })}>{text}</button>
                ),
              )}
            </div>
          ))}
          <div className="ct-group">
            <small>PANE</small>
            {(['none', 'rsi', 'macd'] as const).map((p) => (
              <button key={p} className={`ct-chip ${ov.pane === p ? 'on' : ''}`} onClick={() => setOv({ pane: p })} data-tip={`tb.pane.${p}`}>
                {p === 'none' ? 'OFF' : p.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="grow" />
          <div className="ct-group">
            <small>DRAW</small>
            {toolBtn('line', '─ LINE', 'tb.line')}
            {toolBtn('alert', '⏰ ALERT', 'tb.alert')}
            {toolBtn('entry', '⇅ POSITION', 'tb.pos')}
          </div>
        </div>
        <div className="cm-main">
          <div className="cm-body">
            {d && d.candles.length ? (
              <CandleCanvas candles={d.candles} pc={d.res === 'D' ? null : d.info.pc} res={d.res}
                            extra={extra} ind={ind} tool={tool} onPick={onPick} />
            ) : (
              <div className="cm-empty">{err || (loading ? 'Loading the chart…' : d?.note || 'No candles for this symbol yet.')}</div>
            )}
          </div>
          {side && d && <Gutter k="cm-side" dir="x" panel="next" sign={-1} min={240} max={620} />}
          {side && d && (
            <ChartSide d={d} ind={ind} ltp={ltp ?? null} pos={pos} setPos={setPos} showPos={showPos} setShowPos={setShowPos}
                       lines={lines} setLines={setLines} alerts={symAlerts} onAlert={setAlertAt} tool={tool} setTool={setTool}
                       loading={loading && d.source === 'local'} />
          )}
        </div>
        <div className="cm-foot">
          <span>{src}</span>
          {d?.note && <span className="warn">{d.note}</span>}
          {err && d && <span className="warn">{err}</span>}
          <span className="grow" />
          <span>scroll zoom · drag pan · shift+drag measure · double-click reset · 1–5 timeframe · Esc close</span>
        </div>
      </div>
    </div>
  )
}

// ---- hover preview -----------------------------------------------------------------------------------
const pcache = new Map<string, { at: number; d: ChartData }>()

function HoverPreview({ t }: { t: ChartTarget }) {
  const box = useRef<HTMLDivElement>(null)
  const [d, setD] = useState<ChartData | null>(null)
  const [err, setErr] = useState('')
  const k = keyOf(t)

  useEffect(() => {
    let alive = true
    const hit = pcache.get(k)
    setErr('')
    setD(hit?.d ?? null)
    if (hit && Date.now() - hit.at < 15_000) return
    const tm = window.setTimeout(() => {
      getChart(t, '5', true)
        .then((x) => {
          pcache.set(k, { at: Date.now(), d: x })
          if (pcache.size > 300) pcache.delete(pcache.keys().next().value as string)
          if (alive) setD(x)
        })
        .catch((e) => alive && setErr(String(e.message || e)))
    }, 60)
    return () => {
      alive = false
      clearTimeout(tm)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k])

  useEffect(() => {
    const place = () => {
      const el = box.current
      if (!el) return
      const W = el.offsetWidth || 340
      const H = el.offsetHeight || 220
      let x = mouse.x + 20
      let y = mouse.y + 18
      if (x + W > window.innerWidth - 8) x = mouse.x - W - 20
      if (y + H > window.innerHeight - 8) y = Math.max(8, window.innerHeight - H - 8)
      el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
    }
    place()
    window.addEventListener('pointermove', place, { passive: true })
    return () => window.removeEventListener('pointermove', place)
  }, [])

  const ok = d
  const today = ok ? ok.candles.filter((c) => isoDay(c[0]) === ok.day) : []
  const shown = today.length >= 2 ? today : ok ? ok.candles.slice(-75) : []
  const { ltp, chg, pct } = change(ok)
  const i = ok?.info
  return (
    <div ref={box} className={`cprev ${(chg ?? 0) >= 0 ? 'up' : 'down'}`}>
      <div className="cp-head">
        <b>{i?.label ?? t.label}</b>
        <span className="cp-name">{i && i.name !== i.label ? i.name : i?.kind === 'option' && i.expiry ? `${dayMon(i.expiry)} expiry` : ''}</span>
        <span className="grow" />
        <b className="cp-px">{num(ltp)}</b>
        <span className={(chg ?? 0) >= 0 ? 'up' : 'down'}>{signed(pct)}%</span>
      </div>
      {t.note && <div className="cp-note">{t.note}</div>}
      <div className="cp-body">
        {shown.length >= 2 ? (
          <CandleCanvas candles={shown} pc={ok?.info.pc} res="5" compact />
        ) : (
          <div className="cp-empty">{err || (ok ? 'No prices on hand yet: click to load the chart from Fyers' : 'Loading…')}</div>
        )}
      </div>
      <div className="cp-foot">
        {i?.kind === 'option' ? (
          <span>OI {lakh(i.oi)} ({i.oich != null && i.oich >= 0 ? '+' : ''}{lakh(i.oich)}) · IV {num(i.iv, 1)} · Δ {num(i.delta)}</span>
        ) : i ? (
          <span>O {num(i.open)} · H {num(i.high)} · L {num(i.low)}</span>
        ) : <span />}
        <span className="grow" />
        <em>click for the full chart</em>
      </div>
    </div>
  )
}

/** Mounted once: draws whichever preview / full chart is open. */
export default function ChartLayer() {
  const st = useSyncExternalStore(chartStore.subscribe, chartStore.get)
  return (
    <>
      {st.hover && !st.open && <HoverPreview t={st.hover} />}
      {st.open && <ChartModal key={keyOf(st.open)} t={st.open} />}
    </>
  )
}

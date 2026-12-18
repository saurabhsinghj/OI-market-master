import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { Num, Snapshot, YMode } from '../types'
import { ACCENT, BEAR, BULL, FONT_LABEL, FONT_MONO, GRID, MUTED, TEXT, rgba, type RGB } from '../theme'
import { setTip } from '../tipcore'
import { clamp, fmtPct, prepCanvas, quantile } from '../utils'

export interface ChartGeom {
  canvas: HTMLCanvasElement | null
  rack: Map<string, { x: number; y: number }>
  zeroY: number
  rackRight: number
  rackLeft?: number
  top?: number
  bottom?: number
  // live effects (Flows) draw over these: the board brackets, their dots, the two count badges, the zero line start
  x0?: number
  brackets?: { x: number; y: number; w: number; h: number; bull: boolean; n: number }[]
  dots?: { x: number; y: number; bull: boolean }[]
  tags?: { x: number; y: number; w: number; h: number; text: string }[]
}

interface Props {
  snap: Snapshot
  version: number
  yMode: YMode
  guides: string[]
  onToggleGuide: (name: string) => void
  highlight: string | null
  onHover: (sym: string | null) => void
  onPick: (sym: string | null) => void
  geom: MutableRefObject<ChartGeom>
  onGeom: () => void
  fontsReady: number
}

interface Layout {
  W: number
  H: number
  x0: number
  x1: number
  y0: number
  y1: number
  rx0: number
  rx1: number
  xmax: number
  lo: number
  hi: number
  x: (i: number) => number
  y: (v: number) => number
  v: (y: number) => number   // inverse of y, for the axis reading under the mouse
}

const LADDER_W = 168
/** Log-like y scale, as in the reel: room near zero, extremes squeezed (ticks 0.2, 0.5, 0.75, 1, 1.25 ...). */
const SYM_C = 0.5
const tf = (v: number) => Math.sign(v) * Math.log1p(Math.abs(v) / SYM_C)
const tfi = (t: number) => Math.sign(t) * SYM_C * Math.expm1(Math.abs(t))
const TICKS = [0.1, 0.2, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10, 15, 20, 30]

function makeLayout(W: number, H: number, snap: Snapshot, yMode: YMode): Layout {
  const rackW = Math.round(clamp(W * 0.1, 60, 124))
  const x0 = 46
  const y0 = 12
  const y1 = H - 22
  const rx1 = W - 4
  const rx0 = rx1 - rackW
  const x1 = rx0 - 1
  const vals: number[] = []
  for (const p of snap.paths[yMode]) for (const v of p) if (v != null) vals.push(v)
  vals.sort((a, b) => a - b)
  const lo = Math.min(vals.length ? quantile(vals, 0.002) : -1, -0.3)
  const hi = Math.max(vals.length ? quantile(vals, 0.998) : 1, 0.3)
  const pad = (tf(hi) - tf(lo)) * 0.05
  const tlo = tf(lo) - pad
  const thi = tf(hi) + pad
  const xmax = Math.max(snap.minute, 20)
  return {
    W, H, x0, x1, y0, y1, rx0, rx1, xmax, lo, hi,
    x: (i) => x0 + (i / xmax) * (x1 - x0),
    y: (v) => y0 + ((thi - tf(v)) / (thi - tlo)) * (y1 - y0),
    v: (y) => tfi(thi - ((y - y0) / (y1 - y0)) * (thi - tlo)),
  }
}

function yTicks(L: Layout): number[] {
  const out = [0]
  for (const sign of [1, -1]) {
    let lastY = L.y(0)
    for (const t of TICKS) {
      const v = sign * t
      if (v > L.hi || v < L.lo) break
      const y = L.y(v)
      if (Math.abs(y - lastY) < 26) continue
      out.push(v)
      lastY = y
    }
  }
  return out
}

/** Screen points with a light centred moving average (first and last points exact). */
function screenPoints(arr: Num[], L: Layout): [number, number][] {
  const pts: [number, number][] = []
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i]
    if (v != null) pts.push([i, v])
  }
  const out: [number, number][] = []
  for (let k = 0; k < pts.length; k++) {
    let v = pts[k][1]
    if (k > 0 && k < pts.length - 1) {
      let s = 0
      let n = 0
      for (let j = Math.max(0, k - 3); j <= Math.min(pts.length - 1, k + 3); j++) {
        s += pts[j][1]
        n++
      }
      v = s / n
    }
    out.push([L.x(pts[k][0]), L.y(v)])
  }
  return out
}

function toPath(pts: [number, number][]) {
  const p = new Path2D()
  if (!pts.length) return p
  p.moveTo(pts[0][0], pts[0][1])
  for (let k = 1; k < pts.length; k++) {
    const [px, py] = pts[k - 1]
    const [cx, cy] = pts[k]
    p.quadraticCurveTo(px, py, (px + cx) / 2, (py + cy) / 2)
  }
  const last = pts[pts.length - 1]
  p.lineTo(last[0], last[1])
  return p
}

function lastValue(arr: Num[]): [number, number] | null {
  for (let i = arr.length - 1; i >= 0; i--) {
    const v = arr[i]
    if (v != null) return [i, v]
  }
  return null
}

function valueAt(arr: Num[], i: number): number | null {
  for (let j = Math.min(i, arr.length - 1); j >= Math.max(0, i - 4); j--) {
    const v = arr[j]
    if (v != null) return v
  }
  return null
}

function bracket(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, c: RGB) {
  ctx.save()
  ctx.fillStyle = rgba(c, 0.07)
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = rgba(c, 0.75)
  ctx.shadowColor = rgba(c, 0.9)
  ctx.shadowBlur = 8
  ctx.lineWidth = 1
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
  ctx.lineWidth = 2
  const t = 6
  const corners: [number, number, number, number][] = [
    [x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1],
  ]
  ctx.beginPath()
  for (const [cx, cy, sx, sy] of corners) {
    ctx.moveTo(cx, cy + sy * t)
    ctx.lineTo(cx, cy)
    ctx.lineTo(cx + sx * t, cy)
  }
  ctx.stroke()
  ctx.restore()
}

interface Hit {
  name: string
  x: number
  y: number
  w: number
  h: number
}

export default function Chart(props: Props) {
  const { snap, version, yMode, guides, onToggleGuide, highlight, onHover, onPick, geom, onGeom, fontsReady } = props
  const isOpt = (snap.view ?? '').endsWith('opt')
  const wrapRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const overRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const layoutRef = useRef<Layout | null>(null)
  const hitsRef = useRef<Hit[]>([])
  const rowsRef = useRef<{ s: string; v: number; y: number }[]>([])
  const hoverRaf = useRef(0)

  useEffect(() => {
    const el = wrapRef.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ---- base layer --------------------------------------------------------
  useEffect(() => {
    const canvas = baseRef.current
    if (!canvas || size.w < 50 || size.h < 50) return
    const ctx = prepCanvas(canvas, size.w, size.h)
    const L = makeLayout(size.w, size.h, snap, yMode)
    layoutRef.current = L
    const paths = snap.paths[yMode]
    const yz = L.y(0)
    const onBoard = new Set([...snap.boards.bull, ...snap.boards.bear].map((b) => b.s))

    // y grid + labels
    ctx.font = `10px ${FONT_MONO}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'right'
    for (const t of yTicks(L)) {
      const y = Math.round(L.y(t)) + 0.5
      if (t !== 0) {
        ctx.strokeStyle = GRID
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(L.x0, y)
        ctx.lineTo(L.x1, y)
        ctx.stroke()
      }
      ctx.fillStyle = MUTED
      const txt = String(+t.toFixed(2))
      ctx.fillText(
        yMode === 'pct' && t !== 0 ? `${txt}%` : isOpt && t !== 0 ? `${t > 0 ? '+' : ''}${+(t * 100).toFixed(0)}%` : txt,
        L.x0 - 8, y)
      ctx.fillRect(L.x0 - 6, y - 0.5, 3, 1)
    }

    // NIFTY 50 since the open, on the far left: green above zero, red below, white tick = now
    const ix = snap.index
    if (ix && ix.ltp != null) {
      let hiV: number | null = null
      let loV: number | null = null
      let nowV: number | null = null
      if (yMode === 'str' && ix.o && ix.atr && ix.h != null && ix.l != null) {
        hiV = (ix.h - ix.o) / ix.atr
        loV = (ix.l - ix.o) / ix.atr
        nowV = (ix.ltp - ix.o) / ix.atr
      } else if (yMode === 'pct' && ix.pc && ix.h != null && ix.l != null) {
        hiV = (ix.h / ix.pc - 1) * 100
        loV = (ix.l / ix.pc - 1) * 100
        nowV = (ix.ltp / ix.pc - 1) * 100
      }
      if (hiV != null && loV != null && nowV != null) {
        const bx = 6
        ctx.save()
        ctx.shadowBlur = 8
        if (hiV > 0) {
          const top = clamp(L.y(hiV), L.y0, L.y1)
          ctx.fillStyle = rgba(BULL, 0.85)
          ctx.shadowColor = rgba(BULL, 1)
          ctx.fillRect(bx, top, 3, yz - top)
        }
        if (loV < 0) {
          const bot = clamp(L.y(loV), L.y0, L.y1)
          ctx.fillStyle = rgba(BEAR, 0.85)
          ctx.shadowColor = rgba(BEAR, 1)
          ctx.fillRect(bx, yz, 3, bot - yz)
        }
        ctx.restore()
        ctx.fillStyle = '#fff'
        ctx.fillRect(bx - 3, clamp(L.y(nowV), L.y0, L.y1) - 1, 9, 2)
      }
    }

    // time axis
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    const nowX = L.x(snap.minute)
    const timeLabels: [number, string, boolean][] = [[0, '09:15', false]]
    for (let i = 45; i < snap.minute; i += 60) {
      const t = 9 * 60 + 15 + i
      timeLabels.push([i, `${String(Math.floor(t / 60)).padStart(2, '0')}:00`, false])
    }
    timeLabels.push([snap.minute, snap.asof, true])
    for (const [i, text, now] of timeLabels) {
      const x = L.x(i)
      if (!now && Math.abs(x - nowX) < 44) continue
      ctx.fillStyle = now ? TEXT : MUTED
      ctx.font = now ? `600 11px ${FONT_MONO}` : `10px ${FONT_MONO}`
      ctx.fillText(text, clamp(x, L.x0 + 16, L.x1 - 16), L.H - 6)
    }

    // sector ladder rows, as in the reel: evenly spaced, rising sectors above the zero line, falling below
    const secs = snap.sectors
      .map((s) => ({ name: s.name, v: (yMode === 'str' ? s.score : s.pct) ?? s.pct ?? 0, pct: s.pct, adv: s.adv, dec: s.dec }))
      .sort((a, b) => b.v - a.v)
    const nPos = secs.filter((s) => s.v > 0).length
    const nNeg = secs.length - nPos
    const ys = secs.map((s, k) =>
      s.v > 0
        ? L.y0 + 10 + ((k + 0.5) / nPos) * (yz - 14 - (L.y0 + 10))
        : yz + 14 + ((k - nPos + 0.5) / nNeg) * (L.y1 - 10 - (yz + 14)),
    )
    const gap = 17
    for (let k = 1; k < ys.length; k++) ys[k] = Math.max(ys[k], ys[k - 1] + gap)
    for (let k = ys.length - 1; k >= 0; k--) {
      const limit = k === ys.length - 1 ? L.y1 - 10 : ys[k + 1] - gap
      ys[k] = Math.min(ys[k], limit)
    }
    const ladderY = new Map(secs.map((s, k) => [s.name, ys[k]]))

    // blue sector guide lines, at the sector's ladder row
    for (const name of guides) {
      const y = ladderY.get(name)
      if (y == null) continue
      ctx.save()
      ctx.strokeStyle = rgba(ACCENT, 0.85)
      ctx.shadowColor = rgba(ACCENT, 1)
      ctx.shadowBlur = 8
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(L.x0 + LADDER_W + 2, y)
      ctx.lineTo(L.x1, y)
      ctx.stroke()
      ctx.restore()
    }

    // stock lines: green above zero, red below (clip), additive blend for glow
    const built = paths.map((arr) => toPath(screenPoints(arr, L)))
    const hot = built.filter((_, k) => onBoard.has(snap.stocks[k]?.s))
    const rest = built.filter((_, k) => !onBoard.has(snap.stocks[k]?.s))
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const regions: [number, number, RGB][] = [[L.y0 - 2, yz, BULL], [yz, L.y1 + 2, BEAR]]
    for (const [top, bottom, color] of regions) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(L.x0, top, L.x1 - L.x0 + 2, bottom - top)
      ctx.clip()
      ctx.lineWidth = 3.4
      ctx.strokeStyle = rgba(color, 0.028)
      for (const p of rest) ctx.stroke(p)
      ctx.lineWidth = 1
      ctx.strokeStyle = rgba(color, 0.24)
      for (const p of rest) ctx.stroke(p)
      ctx.lineWidth = 4.5
      ctx.strokeStyle = rgba(color, 0.07)
      for (const p of hot) ctx.stroke(p)
      ctx.lineWidth = 1.3
      ctx.strokeStyle = rgba(color, 0.62)
      for (const p of hot) ctx.stroke(p)
      ctx.lineWidth = 0.6
      ctx.strokeStyle = 'rgba(255,255,255,0.16)'
      for (const p of hot) ctx.stroke(p)
      // index views: the heaviest stocks drawn thicker, so the index movers stand out
      built.forEach((p, k) => {
        const w = snap.stocks[k]?.w
        if (w != null && w >= 3) {
          ctx.lineWidth = 1 + w / 5
          ctx.strokeStyle = rgba(color, 0.22)
          ctx.stroke(p)
        }
      })
      ctx.restore()
    }
    // end dots
    for (const arr of paths) {
      const lv = lastValue(arr)
      if (!lv) continue
      const y = clamp(L.y(lv[1]), L.y0, L.y1)
      ctx.fillStyle = rgba(lv[1] >= 0 ? BULL : BEAR, 0.85)
      ctx.beginPath()
      ctx.arc(L.x(lv[0]), y, 1.3, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()

    // zero line + origin
    ctx.save()
    ctx.strokeStyle = 'rgba(230,237,243,0.85)'
    ctx.shadowColor = 'rgba(255,255,255,0.8)'
    ctx.shadowBlur = 6
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.moveTo(L.x0, yz)
    ctx.lineTo(L.rx1, yz)
    ctx.stroke()
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.arc(L.x0, yz, 3, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    // rack: one evenly spaced row per stock, ranked strongest (top) to weakest (bottom).
    // Rising stocks fill the space above the zero line, falling ones the space below it.
    const cur: { s: string; v: number }[] = []
    snap.stocks.forEach((st, k) => {
      const lv = lastValue(paths[k] ?? [])
      if (lv) cur.push({ s: st.s, v: lv[1] })
    })
    const up = cur.filter((c) => c.v > 0).sort((a, b) => b.v - a.v)
    const dn = cur.filter((c) => c.v <= 0).sort((a, b) => b.v - a.v)
    const rackW = L.rx1 - L.rx0
    const rows: { s: string; v: number; y: number }[] = []
    up.forEach((c, k) => rows.push({ ...c, y: L.y0 + ((k + 0.5) / up.length) * (yz - L.y0) }))
    dn.forEach((c, k) => rows.push({ ...c, y: yz + ((k + 0.5) / dn.length) * (L.y1 - yz) }))
    ctx.fillStyle = rgba(BULL, 0.07)
    ctx.fillRect(L.rx0, L.y0, rackW, yz - L.y0)
    ctx.fillStyle = rgba(BEAR, 0.1)
    ctx.fillRect(L.rx0, yz, rackW, L.y1 - yz)
    const maxAbs = Math.max(0.01, ...cur.map((c) => Math.abs(c.v)))
    const step = (n: number, span: number) => (n ? span / n : 0)
    const hUp = clamp(step(up.length, yz - L.y0) * 0.62, 1, 4)
    const hDn = clamp(step(dn.length, L.y1 - yz) * 0.62, 1, 4)
    for (const r of rows) {
      const len = (0.18 + 0.82 * Math.sqrt(Math.abs(r.v) / maxAbs)) * (rackW - 4)
      const bh = r.v > 0 ? hUp : hDn
      ctx.fillStyle = rgba(r.v > 0 ? BULL : BEAR, 0.38)
      ctx.fillRect(L.rx0 + 3, r.y - bh / 2, len, bh)
    }
    // "now" edge of the rack
    ctx.save()
    ctx.strokeStyle = 'rgba(205,214,255,0.85)'
    ctx.shadowColor = 'rgba(160,180,255,1)'
    ctx.shadowBlur = 8
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(L.rx0 + 0.5, L.y0 - 4)
    ctx.lineTo(L.rx0 + 0.5, L.y1 + 4)
    ctx.stroke()
    ctx.restore()

    const rack = new Map<string, { x: number; y: number }>()
    const brackets: NonNullable<ChartGeom['brackets']> = []
    const dots: NonNullable<ChartGeom['dots']> = []
    const tags: NonNullable<ChartGeom['tags']> = []
    const rowOf = new Map(rows.map((r) => [r.s, r]))
    for (const kind of ['bull', 'bear'] as const) {
      const ys: number[] = []
      for (const it of snap.boards[kind]) {
        const r = rowOf.get(it.s)
        if (!r) continue
        ys.push(r.y)
        rack.set(it.s, { x: L.rx1, y: r.y })
      }
      if (ys.length) {
        const half = (kind === 'bull' ? hUp : hDn) / 0.62 / 2
        const top = Math.max(L.y0 - 4, Math.min(...ys) - half - 2)
        const bot = Math.min(L.y1 + 4, Math.max(...ys) + half + 2)
        const c = kind === 'bull' ? BULL : BEAR
        bracket(ctx, L.rx0, top, rackW, bot - top, c)
        brackets.push({ x: L.rx0, y: top, w: rackW, h: bot - top, bull: kind === 'bull', n: snap.boards[kind].length })
        ctx.save()
        ctx.fillStyle = rgba(c, 0.95)
        ctx.shadowColor = rgba(c, 1)
        ctx.shadowBlur = 10
        ctx.fillRect(L.rx1 - 3, top, 3, bot - top)
        ctx.shadowColor = '#fff'
        ctx.shadowBlur = 6
        ctx.fillStyle = 'rgba(255,255,255,0.85)'
        for (const it of snap.boards[kind]) {
          const r = rowOf.get(it.s)
          if (!r) continue
          const fx = ((it.s.charCodeAt(0) * 37 + it.s.length * 11 + it.rank * 53) % 100) / 100
          ctx.beginPath()
          ctx.arc(L.rx0 + 8 + fx * (rackW - 18), r.y, 1.2, 0, Math.PI * 2)
          dots.push({ x: L.rx0 + 8 + fx * (rackW - 18), y: r.y, bull: kind === 'bull' })
          ctx.fill()
        }
        ctx.restore()
      }
    }
    rowsRef.current = rows
    // counts on the zero line: all stocks (left), stocks on the two boards (right)
    const tag = (text: string, x: number, align: CanvasTextAlign) => {
      ctx.font = `600 10px ${FONT_MONO}`
      const w = ctx.measureText(text).width + 8
      const bx = align === 'right' ? x - w : x
      ctx.fillStyle = '#05080f'
      ctx.fillRect(bx, yz - 17, w, 14)
      ctx.strokeStyle = 'rgba(230,237,243,0.45)'
      ctx.lineWidth = 1
      ctx.strokeRect(bx + 0.5, yz - 16.5, w - 1, 13)
      ctx.fillStyle = TEXT
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, bx + w / 2, yz - 9.5)
      tags.push({ x: bx, y: yz - 17, w, h: 14, text })
    }
    tag(String(snap.breadth.total), L.rx0 - 4, 'right')
    tag(String(snap.boards.bull.length + snap.boards.bear.length), L.rx1 + 2 > L.W - 30 ? L.rx1 - 30 : L.rx1 + 2, 'left')

    // sector ladder labels (rows laid out above)
    const hits: Hit[] = []
    const lx = L.x0 + 6
    secs.forEach((s, k) => {
      const y = ys[k]
      const on = guides.includes(s.name)
      ctx.fillStyle = 'rgba(5,8,15,0.72)'
      ctx.fillRect(lx - 3, y - 8, LADDER_W - 6, 17)
      ctx.font = `700 10.5px ${FONT_LABEL}`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = on ? rgba(ACCENT, 1) : 'rgba(230,237,243,0.82)'
      ctx.fillText(s.name.toUpperCase(), lx, y - 1)
      ctx.font = `600 9.5px ${FONT_MONO}`
      ctx.textAlign = 'right'
      const c = (s.pct ?? 0) >= 0 ? BULL : BEAR
      ctx.fillStyle = rgba(c, 1)
      ctx.fillText(fmtPct(s.pct), lx + LADDER_W - 14, y - 1)
      const bw = LADDER_W - 14
      const tot = s.adv + s.dec
      const gw = tot ? (s.adv / tot) * bw : bw / 2
      ctx.fillStyle = rgba(BULL, 0.7)
      ctx.fillRect(lx, y + 5, gw, 2)
      ctx.fillStyle = rgba(BEAR, 0.7)
      ctx.fillRect(lx + gw, y + 5, bw - gw, 2)
      hits.push({ name: s.name, x: lx - 3, y: y - 8, w: LADDER_W - 6, h: 16 })
    })
    hitsRef.current = hits

    geom.current = { canvas, rack, zeroY: yz, rackRight: L.rx1, rackLeft: L.rx0, top: L.y0, bottom: L.y1, x0: L.x0, brackets, dots, tags }
    onGeom()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, size, yMode, guides, fontsReady])

  // ---- highlight layer -------------------------------------------------
  useEffect(() => {
    const canvas = overRef.current
    const L = layoutRef.current
    if (!canvas || !L) return
    const ctx = prepCanvas(canvas, size.w, size.h)
    if (!highlight) return
    const k = snap.stocks.findIndex((s) => s.s === highlight)
    if (k < 0) return
    const arr = snap.paths[yMode][k]
    const pts = screenPoints(arr, L)
    if (!pts.length) return
    const lv = lastValue(arr)
    const c = lv && lv[1] < 0 ? BEAR : BULL
    ctx.save()
    ctx.beginPath()
    ctx.rect(L.x0, L.y0 - 4, L.rx1 - L.x0, L.y1 - L.y0 + 8)
    ctx.clip()
    ctx.strokeStyle = '#ffffff'
    ctx.shadowColor = rgba(c, 1)
    ctx.shadowBlur = 10
    ctx.lineWidth = 2
    ctx.stroke(toPath(pts))
    ctx.restore()
    const [ex, ey] = pts[pts.length - 1]
    const st = snap.stocks[k]
    const text = `${st.s}  ${fmtPct(st.pct)}  ${st.str == null ? '' : isOpt ? `${fmtPct(st.str * 100, 0)} of open` : `${st.str.toFixed(2)} ATR`}${st.ctr != null ? `  ${st.ctr >= 0 ? '+' : ''}${st.ctr.toFixed(1)} pts` : ''}`
    ctx.font = `700 12px ${FONT_LABEL}`
    const w = ctx.measureText(text).width + 14
    const bx = clamp(ex - w - 10, L.x0 + LADDER_W, L.x1 - w)
    const by = clamp(ey - 24, L.y0, L.y1 - 20)
    ctx.fillStyle = 'rgba(5,8,15,0.92)'
    ctx.strokeStyle = rgba(c, 0.9)
    ctx.lineWidth = 1
    ctx.fillRect(bx, by, w, 20)
    ctx.strokeRect(bx + 0.5, by + 0.5, w - 1, 19)
    ctx.fillStyle = TEXT
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, bx + 7, by + 10.5)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight, version, size, yMode, fontsReady])

  // ---- pointer -----------------------------------------------------------
  const findAt = (mx: number, my: number): string | null => {
    const L = layoutRef.current
    if (!L) return null
    const paths = snap.paths[yMode]
    let best: string | null = null
    let bestD = 9
    if (mx >= L.rx0 - 4) {
      for (const r of rowsRef.current) {
        const d = Math.abs(r.y - my)
        if (d < bestD) {
          bestD = d
          best = r.s
        }
      }
      return best
    }
    if (mx < L.x0 || mx > L.x1) return null
    const i = Math.round(((mx - L.x0) / (L.x1 - L.x0)) * L.xmax)
    snap.stocks.forEach((st, k) => {
      const v = valueAt(paths[k] ?? [], i)
      if (v == null) return
      const d = Math.abs(L.y(v) - my)
      if (d < bestD) {
        bestD = d
        best = st.s
      }
    })
    return best
  }

  const hitSector = (mx: number, my: number) =>
    hitsRef.current.find((h) => mx >= h.x && mx <= h.x + h.w && my >= h.y && my <= h.y + h.h)

  // what the hover explanation names at this point of the canvas
  const explain = (el: HTMLElement, mx: number, my: number, sec: Hit | undefined, stock: string | null) => {
    const L = layoutRef.current
    if (!L) return setTip(el, null)
    const yz = L.y(0)
    const unit = (v: number) => (isOpt ? `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}% of the open premium` : yMode === 'pct' ? `${fmtPct(v)}` : `${v >= 0 ? '+' : ''}${v.toFixed(2)} ATR`)
    const lines = isOpt ? 'xr.lines.opt' : yMode === 'pct' ? 'xr.lines.pct' : 'xr.lines'
    const stockNow = (s: string) => {
      const st = snap.stocks.find((x) => x.s === s)
      if (!st) return s
      return [
        `${st.s} ${fmtPct(st.pct)}`,
        st.str == null ? '' : isOpt ? `premium ${fmtPct(st.str * 100, 0)} vs open` : `${st.str.toFixed(2)} ATR from open`,
        st.ctr != null ? `${st.ctr >= 0 ? '+' : ''}${st.ctr.toFixed(1)} index pts` : '',
        isOpt ? '' : st.sec,
        'click for its chart',
      ].filter(Boolean).join(' · ')
    }
    if (sec) {
      const s = snap.sectors.find((x) => x.name === sec.name)
      const on = guides.includes(sec.name)
      return setTip(el, 'xr.ladder', s ? `${s.name} ${fmtPct(s.pct)} · ${s.adv} up / ${s.dec} down · click to ${on ? 'hide' : 'show'} its guide line` : sec.name)
    }
    if (mx >= L.rx0 - 4) {
      if (Math.abs(my - yz) < 10 && mx > L.rx1 - 34) return setTip(el, 'xr.count', `${snap.boards.bull.length + snap.boards.bear.length} stocks on the boards`)
      return setTip(el, 'xr.rack', stock ? stockNow(stock) : undefined)
    }
    if (mx < 16) {
      const ix = snap.index
      return setTip(el, 'xr.indexbar', ix?.ltp != null ? `${ix.name} ${fmtPct(ix.pct)}` : undefined)
    }
    if (mx < L.x0) return setTip(el, isOpt ? 'xr.yaxis.opt' : yMode === 'pct' ? 'xr.yaxis.pct' : 'xr.yaxis', `here: ${unit(L.v(my))}`)
    if (my > L.y1 + 2) {
      const i = clamp(Math.round(((mx - L.x0) / (L.x1 - L.x0)) * L.xmax), 0, snap.minute)
      const t = 9 * 60 + 15 + i
      return setTip(el, 'xr.time', `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')} · minute ${i} of the session (data to ${snap.asof})`)
    }
    if (Math.abs(my - yz) < 10 && mx > L.rx0 - 40) return setTip(el, 'xr.count', `${snap.breadth.total} stocks tracked`)
    if (stock) return setTip(el, lines, stockNow(stock))
    if (Math.abs(my - yz) <= 4) return setTip(el, 'xr.zero', `${snap.breadth.adv} up / ${snap.breadth.dec} down`)
    return setTip(el, lines, `here: ${unit(L.v(my))}`)
  }

  const onMove = (e: React.MouseEvent) => {
    const el = e.currentTarget as HTMLElement
    const r = el.getBoundingClientRect()
    const mx = e.clientX - r.left
    const my = e.clientY - r.top
    cancelAnimationFrame(hoverRaf.current)
    hoverRaf.current = requestAnimationFrame(() => {
      const sec = hitSector(mx, my)
      el.style.cursor = sec ? 'pointer' : 'crosshair'
      const stock = sec ? null : findAt(mx, my)
      onHover(stock)
      explain(el, mx, my, sec, stock)
    })
  }

  const onClick = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const mx = e.clientX - r.left
    const my = e.clientY - r.top
    const sec = hitSector(mx, my)
    if (sec) onToggleGuide(sec.name)
    else onPick(findAt(mx, my))
  }

  return (
    <div className="chart" ref={wrapRef}>
      <canvas ref={baseRef} className="layer" />
      <canvas
        ref={overRef}
        className="layer top"
        onMouseMove={onMove}
        onMouseLeave={() => onHover(null)}
        onClick={onClick}
      />
    </div>
  )
}

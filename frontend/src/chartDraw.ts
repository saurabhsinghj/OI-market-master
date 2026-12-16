/** Drawing of the chart's price-action overlays: order blocks, gaps, liquidity, structure, levels, indicators. */
import type { Candle, Indicators, Series } from './indicators'
import { ACCENT, BEAR, BULL, FONT_LABEL, FONT_MONO, MUTED, TEXT, rgba, type RGB } from './theme'

// ---- the server's reading (GET /api/chart, full charts only) ----------------------------------------
export interface Zone { t: number; side: 'bull' | 'bear'; top: number; bottom: number; state: string }
export interface Analysis {
  trend?: 'up' | 'down' | null
  atr?: number
  events?: { t: number; tFrom: number; kind: 'BOS' | 'CHoCH'; dir: 'up' | 'down'; price: number }[]
  swings?: { t: number; kind: 'H' | 'L'; price: number; tag: string }[]
  obs?: (Zone & { tMade: number; kind: string })[]
  fvgs?: Zone[]
  liq?: { t: number; tLast: number; side: 'buy-side' | 'sell-side'; price: number; count: number }[]
  sweeps?: { t: number; tFrom: number; side: 'buy-side' | 'sell-side'; price: number }[]
  zones?: { tFirst: number; top: number; bottom: number; touches: number }[]
  profile?: { lo: number; w: number; bins: number[]; poc: number; vah: number; val: number } | null
}
export interface Pivots { p: number; r1: number; r2: number; r3: number; s1: number; s2: number; s3: number; tc: number; bc: number; cprWidth: number }
export interface Ref {
  pdh?: number; pdl?: number; pdc?: number; pdDate?: string; pivots?: Pivots
  pwh?: number; pwl?: number; w52h?: number; w52l?: number; nr7?: boolean; insideDay?: boolean
  open?: number; orh?: number; orl?: number; atrD?: number | null
}
export interface OptLevels { callWall?: number | null; putWall?: number | null; maxPain?: number | null; pcr?: number | null; emHi?: number | null; emLo?: number | null; expiry?: string | null }

export interface Overlays {
  ob: boolean; fvg: boolean; liq: boolean; bos: boolean; sr: boolean; lvl: boolean; piv: boolean; oi: boolean
  vwap: boolean; ema: boolean; bb: boolean; st: boolean; vp: boolean; vol: boolean; pane: 'none' | 'rsi' | 'macd'
}
export const DEFAULT_OV: Overlays = {
  ob: true, fvg: true, liq: true, bos: true, sr: false, lvl: true, piv: false, oi: true,
  vwap: true, ema: true, bb: false, st: false, vp: false, vol: true, pane: 'none',
}

export interface Position { side: 'long' | 'short'; entry: number | null; stop: number | null; target: number | null }
export interface UserLine { id: string; price: number }
export interface Measure { k1: number; p1: number; k2: number; p2: number }

// ---- frame -----------------------------------------------------------------------------------------
export interface Frame {
  ctx: CanvasRenderingContext2D
  c: Candle[]
  X: (k: number) => number
  Y: (p: number) => number
  x0: number; plotR: number; y0: number; y1: number; AX: number
  sessX: number            // where today's session starts: today's levels are drawn from here
  start: number; end: number; cw: number; lo: number; hi: number
  labels: { y: number; text: string; color: string }[]
  tags: { y: number; text: string; bg: string; fg: string }[]
  hits: Hit[]              // where each drawn object sits, for the hover explanations
}
/** a drawn object's screen box and its explanation key (tips/chart.ts), with a live reading */
export interface Hit { x0: number; y0: number; x1: number; y1: number; key: string; now?: string }

/** index of the candle at time t (or the first after it) */
export function idxOf(c: Candle[], t: number) {
  let a = 0
  let b = c.length
  while (a < b) {
    const m = (a + b) >> 1
    if (c[m][0] < t) a = m + 1
    else b = m
  }
  return a
}
const leftOf = (f: Frame, t: number) => Math.max(f.x0, f.X(idxOf(f.c, t)) - f.cw / 2)
const vis = (f: Frame, p: number | null | undefined): p is number => p != null && p >= f.lo && p <= f.hi
const fmt = (p: number) => p.toLocaleString('en-IN', { maximumFractionDigits: p >= 1000 ? 1 : 2 })

function hline(f: Frame, p: number, color: string, dash: number[] = [], xa = f.x0, width = 1) {
  const y = Math.round(f.Y(p)) + 0.5
  f.ctx.strokeStyle = color
  f.ctx.lineWidth = width
  f.ctx.setLineDash(dash)
  f.ctx.beginPath()
  f.ctx.moveTo(xa, y)
  f.ctx.lineTo(f.plotR, y)
  f.ctx.stroke()
  f.ctx.setLineDash([])
  f.ctx.lineWidth = 1
}

function box(f: Frame, top: number, bottom: number, xa: number, fill: string, stroke?: string, dash: number[] = [], xb = f.plotR) {
  const ya = f.Y(Math.min(f.hi, Math.max(top, bottom)))
  const yb = f.Y(Math.max(f.lo, Math.min(top, bottom)))
  if (yb - ya < 0.5 || xb - xa < 1) return
  f.ctx.fillStyle = fill
  f.ctx.fillRect(xa, ya, xb - xa, yb - ya)
  if (stroke) {
    f.ctx.strokeStyle = stroke
    f.ctx.setLineDash(dash)
    f.ctx.strokeRect(Math.round(xa) + 0.5, Math.round(ya) + 0.5, Math.round(xb - xa), Math.round(yb - ya))
    f.ctx.setLineDash([])
  }
}

function hit(f: Frame, x0: number, y0: number, x1: number, y1: number, key: string, now?: string) {
  const a = Math.max(f.x0, Math.min(x0, x1))
  const b = Math.min(f.plotR, Math.max(x0, x1))
  const c = Math.max(f.y0, Math.min(y0, y1))
  const d = Math.min(f.y1, Math.max(y0, y1))
  if (b - a >= 1 && d - c >= 1) f.hits.push({ x0: a, y0: c, x1: b, y1: d, key, now })
}
const hitLine = (f: Frame, p: number, xa: number, key: string, now?: string) => {
  if (vis(f, p)) hit(f, xa, f.Y(p) - 4, f.plotR, f.Y(p) + 4, key, now)
}
const hitBox = (f: Frame, top: number, bottom: number, xa: number, key: string, now?: string) =>
  hit(f, xa, f.Y(Math.min(f.hi, Math.max(top, bottom))), f.plotR, f.Y(Math.max(f.lo, Math.min(top, bottom))), key, now)
const range = (a: number, b: number) => `${fmt(Math.min(a, b))} – ${fmt(Math.max(a, b))}`

const label = (f: Frame, p: number, text: string, color: string) => {
  if (vis(f, p)) f.labels.push({ y: f.Y(p), text, color })
}
const tag = (f: Frame, p: number, text: string, bg: string, fg = '#04110c') => {
  if (vis(f, p)) f.tags.push({ y: f.Y(p), text, bg, fg })
}

function series(f: Frame, s: Series, color: string, width = 1.2, dash: number[] = []) {
  const { ctx } = f
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.setLineDash(dash)
  ctx.beginPath()
  let on = false
  for (let k = f.start; k < f.end; k++) {
    const v = s[k]
    if (v == null) {
      on = false
      continue
    }
    const x = f.X(k)
    const y = f.Y(v)
    if (on) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
    on = true
  }
  ctx.stroke()
  ctx.setLineDash([])
  ctx.lineWidth = 1
}

function fillBetween(f: Frame, a: Series, b: Series, fill: string) {
  const { ctx } = f
  const ks: number[] = []
  for (let k = f.start; k < f.end; k++) if (a[k] != null && b[k] != null) ks.push(k)
  if (ks.length < 2) return
  ctx.fillStyle = fill
  ctx.beginPath()
  ks.forEach((k, j) => (j ? ctx.lineTo(f.X(k), f.Y(a[k]!)) : ctx.moveTo(f.X(k), f.Y(a[k]!))))
  for (let j = ks.length - 1; j >= 0; j--) ctx.lineTo(f.X(ks[j]), f.Y(b[ks[j]]!))
  ctx.closePath()
  ctx.fill()
}

// ---- behind the candles ------------------------------------------------------------------------------
export interface Extra {
  ov: Overlays
  an?: Analysis
  ref?: Ref
  opt?: OptLevels | null
  ind?: Indicators
  intraday: boolean
  lines?: UserLine[]
  alerts?: { id: number; price: number; cond: string }[]
  pos?: Position | null
}

export function drawBack(f: Frame, e: Extra) {
  const { ov, an, ref, ind } = e
  const W = f.plotR - f.x0
  if (ov.vp && an?.profile) {
    const pr = an.profile
    const maxV = Math.max(...pr.bins) || 1
    const bw = W * 0.2
    const bh = Math.abs(f.Y(pr.lo) - f.Y(pr.lo + pr.w))
    pr.bins.forEach((v, q) => {
      const mid = pr.lo + (q + 0.5) * pr.w
      if (!vis(f, mid) || !v) return
      const inVa = mid >= pr.val && mid <= pr.vah
      const len = (v / maxV) * bw
      f.ctx.fillStyle = Math.abs(mid - pr.poc) < pr.w / 2 ? rgba([255, 196, 0], 0.42) : rgba(ACCENT, inVa ? 0.2 : 0.09)
      f.ctx.fillRect(f.plotR - len, f.Y(mid) - bh / 2 + 0.5, len, Math.max(1, bh - 1))
    })
    hline(f, pr.poc, rgba([255, 196, 0], 0.55), [2, 3], f.plotR - bw)
    hitLine(f, pr.poc, f.plotR - bw, 'cv.poc', `POC ${fmt(pr.poc)}`)
    hitLine(f, pr.vah, f.plotR - bw, 'cv.vah', `VAH ${fmt(pr.vah)} · value area ${range(pr.val, pr.vah)}`)
    hitLine(f, pr.val, f.plotR - bw, 'cv.val', `VAL ${fmt(pr.val)} · value area ${range(pr.val, pr.vah)}`)
    label(f, pr.poc, 'POC', 'rgba(255,196,0,0.95)')
    label(f, pr.vah, 'VAH', rgba(ACCENT, 0.9))
    label(f, pr.val, 'VAL', rgba(ACCENT, 0.9))
  }
  if (ov.sr && an?.zones) {
    for (const z of an.zones) {
      box(f, z.top, z.bottom, f.x0, 'rgba(150,170,200,0.08)', 'rgba(150,170,200,0.22)', [3, 3])
      hitBox(f, z.top, z.bottom, f.x0, 'cv.sr', `${range(z.top, z.bottom)} · ${z.touches} touches`)
      label(f, z.top, `S/R ×${z.touches}`, 'rgba(170,185,210,0.85)')
    }
  }
  if (ov.piv && ref?.pivots) {
    const pv = ref.pivots
    box(f, pv.tc, pv.bc, f.sessX, 'rgba(180,120,255,0.10)', 'rgba(180,120,255,0.35)')
    hitBox(f, pv.tc, pv.bc, f.sessX, 'cv.cpr', `CPR ${range(pv.tc, pv.bc)} · width ${pv.cprWidth.toFixed(2)}%${pv.cprWidth < 0.25 ? ' (narrow)' : pv.cprWidth > 0.75 ? ' (wide)' : ''}`)
  }
  if (ov.oi && e.opt?.emHi && e.opt.emLo) {
    box(f, e.opt.emHi, e.opt.emLo, f.sessX, 'rgba(255,196,0,0.035)')
  }
  if (ov.bb && ind) fillBetween(f, ind.bb.up, ind.bb.lo, rgba(ACCENT, 0.05))
  if (ov.vwap && e.intraday && ind) {
    const { vw, sd } = ind.vwap
    const up: Series = vw.map((v, k) => (v != null && sd[k] != null ? v + sd[k]! : null))
    const dn: Series = vw.map((v, k) => (v != null && sd[k] != null ? v - sd[k]! : null))
    fillBetween(f, up, dn, rgba(ACCENT, 0.05))
  }
  if (ov.fvg && an?.fvgs) {
    for (const g of an.fvgs) {
      const col: RGB = g.side === 'bull' ? BULL : BEAR
      box(f, g.top, g.bottom, leftOf(f, g.t), rgba(col, 0.07), rgba(col, 0.35), [2, 3])
      hitBox(f, g.top, g.bottom, leftOf(f, g.t), `cv.fvg.${g.side}`, `${range(g.top, g.bottom)}${g.state === 'partial' ? ' · partly filled' : ' · unfilled'}`)
      label(f, (g.top + g.bottom) / 2, `FVG${g.state === 'partial' ? ' ½' : ''}`, rgba(col, 0.85))
    }
  }
  if (ov.ob && an?.obs) {
    for (const z of an.obs) {
      const col: RGB = z.side === 'bull' ? BULL : BEAR
      const fresh = z.state === 'fresh'
      box(f, z.top, z.bottom, leftOf(f, z.t), rgba(col, fresh ? 0.16 : 0.1), rgba(col, fresh ? 0.75 : 0.45))
      hitBox(f, z.top, z.bottom, leftOf(f, z.t), `cv.ob.${z.side}`, `${range(z.top, z.bottom)} · ${fresh ? 'fresh (untouched)' : z.state}`)
      label(f, z.side === 'bull' ? z.top : z.bottom, `${z.side === 'bull' ? 'Bull' : 'Bear'} OB${fresh ? '' : ' · tested'}`, rgba(col, 1))
    }
  }
  const p = e.pos
  if (p && p.entry != null) {
    const xa = Math.max(f.x0, f.plotR - Math.min(260, W * 0.32))
    if (p.target != null) box(f, p.entry, p.target, xa, rgba(BULL, 0.13), rgba(BULL, 0.5))
    if (p.stop != null) box(f, p.entry, p.stop, xa, rgba(BEAR, 0.13), rgba(BEAR, 0.5))
  }
  void ref
}

// ---- in front of the candles ---------------------------------------------------------------------------
export function drawFront(f: Frame, e: Extra) {
  const { ov, an, ref, ind, intraday } = e
  const { ctx } = f
  if (ind) {
    if (ov.bb) {
      series(f, ind.bb.up, rgba(ACCENT, 0.45), 1)
      series(f, ind.bb.lo, rgba(ACCENT, 0.45), 1)
      series(f, ind.bb.mid, rgba(ACCENT, 0.35), 1, [3, 3])
    }
    if (ov.ema) {
      series(f, ind.ema9, 'rgba(255,214,102,0.85)', 1.1)
      series(f, ind.ema21, 'rgba(255,145,77,0.9)', 1.2)
      series(f, ind.ema50, 'rgba(77,208,225,0.9)', 1.3)
      series(f, ind.ema200, 'rgba(206,147,216,0.95)', 1.6)
    }
    if (ov.vwap && intraday) {
      const { vw, sd } = ind.vwap
      series(f, vw, rgba(ACCENT, 0.95), 1.4)
      series(f, vw.map((v, k) => (v != null && sd[k] != null ? v + 2 * sd[k]! : null)), rgba(ACCENT, 0.35), 1, [2, 3])
      series(f, vw.map((v, k) => (v != null && sd[k] != null ? v - 2 * sd[k]! : null)), rgba(ACCENT, 0.35), 1, [2, 3])
    }
    if (ov.st) {
      const { line, dir } = ind.st
      for (let k = Math.max(f.start, 1); k < f.end; k++) {
        if (line[k] == null || line[k - 1] == null || dir[k] !== dir[k - 1]) continue
        ctx.strokeStyle = rgba(dir[k] === 1 ? BULL : BEAR, 0.9)
        ctx.lineWidth = 1.6
        ctx.beginPath()
        ctx.moveTo(f.X(k - 1), f.Y(line[k - 1]!))
        ctx.lineTo(f.X(k), f.Y(line[k]!))
        ctx.stroke()
      }
      ctx.lineWidth = 1
    }
  }

  if (ov.piv && ref?.pivots) {
    const pv = ref.pivots
    const rows: [string, number, string][] = [
      ['R3', pv.r3, rgba(BEAR, 0.55)], ['R2', pv.r2, rgba(BEAR, 0.55)], ['R1', pv.r1, rgba(BEAR, 0.65)],
      ['P', pv.p, 'rgba(180,120,255,0.8)'], ['S1', pv.s1, rgba(BULL, 0.65)], ['S2', pv.s2, rgba(BULL, 0.55)], ['S3', pv.s3, rgba(BULL, 0.55)],
    ]
    for (const [n, v, col] of rows) {
      if (!vis(f, v)) continue
      hline(f, v, col, [1, 3], f.sessX)
      hitLine(f, v, f.sessX, n === 'P' ? 'cv.piv' : n.startsWith('R') ? 'cv.r' : 'cv.s', `${n} ${fmt(v)}`)
      label(f, v, n, col)
    }
  }
  if (ov.lvl && ref) {
    const L: [string, number | undefined, string, number[]][] = [
      ['PDH', ref.pdh, 'rgba(255,170,60,0.9)', [6, 3]], ['PDL', ref.pdl, 'rgba(255,170,60,0.9)', [6, 3]],
      ['PDC', ref.pdc, 'rgba(200,200,210,0.6)', [2, 3]],
      ['PWH', ref.pwh, 'rgba(255,120,200,0.8)', [8, 4]], ['PWL', ref.pwl, 'rgba(255,120,200,0.8)', [8, 4]],
      ['52W H', ref.w52h, 'rgba(255,215,0,0.9)', [10, 3]], ['52W L', ref.w52l, 'rgba(255,215,0,0.9)', [10, 3]],
    ]
    if (intraday) {
      L.push(['ORH', ref.orh, 'rgba(120,200,255,0.85)', [4, 2]], ['ORL', ref.orl, 'rgba(120,200,255,0.85)', [4, 2]])
    }
    const KEY: Record<string, string> = {
      PDH: 'cv.pdh', PDL: 'cv.pdl', PDC: 'cv.pdc', PWH: 'cv.pwh', PWL: 'cv.pwl', '52W H': 'cv.w52h', '52W L': 'cv.w52l', ORH: 'cv.orh', ORL: 'cv.orl',
    }
    for (const [n, v, col, dash] of L) {
      if (!vis(f, v)) continue
      hline(f, v, col, dash, f.sessX)
      hitLine(f, v, f.sessX, KEY[n], `${n} ${fmt(v)}${n === 'PDH' || n === 'PDL' ? ref.pdDate ? ` (${ref.pdDate})` : '' : ''}`)
      label(f, v, n, col)
    }
  }
  if (ov.oi && e.opt) {
    const o = e.opt
    const L: [string, number | null | undefined, string][] = [
      ['CALL WALL', o.callWall, rgba(BEAR, 0.95)], ['PUT WALL', o.putWall, rgba(BULL, 0.95)],
      ['MAX PAIN', o.maxPain, 'rgba(255,196,0,0.9)'], ['EXP. MOVE ↑', o.emHi, 'rgba(255,196,0,0.6)'], ['EXP. MOVE ↓', o.emLo, 'rgba(255,196,0,0.6)'],
    ]
    for (const [n, v, col] of L) {
      if (!vis(f, v)) continue
      hline(f, v, col, n.startsWith('EXP') ? [2, 4] : [9, 3], f.sessX, n.endsWith('WALL') ? 1.4 : 1)
      hitLine(f, v, f.sessX, n === 'CALL WALL' ? 'cv.callwall' : n === 'PUT WALL' ? 'cv.putwall' : n === 'MAX PAIN' ? 'cv.maxpain' : 'cv.em',
              `${n} ${fmt(v)}${o.expiry ? ` · ${o.expiry} expiry` : ''}${n.startsWith('EXP') && o.emLo && o.emHi ? ` · range ${range(o.emLo, o.emHi)}` : ''}`)
      label(f, v, n, col)
    }
  }
  if (ov.liq && an) {
    for (const p of an.liq ?? []) {
      if (!vis(f, p.price)) continue
      const col: RGB = p.side === 'buy-side' ? BULL : BEAR
      hline(f, p.price, rgba(col, 0.6), [1, 2], leftOf(f, p.t))
      hitLine(f, p.price, leftOf(f, p.t), p.side === 'buy-side' ? 'cv.liq.buy' : 'cv.liq.sell', `${fmt(p.price)}${p.count > 1 ? ` · ${p.count} touches` : ''}`)
      label(f, p.price, `${p.side === 'buy-side' ? 'BSL' : 'SSL'} $$${p.count > 1 ? ` ×${p.count}` : ''}`, rgba(col, 0.9))
    }
    ctx.font = `700 9px ${FONT_LABEL}`
    ctx.textAlign = 'center'
    for (const s of an.sweeps ?? []) {
      const k = idxOf(f.c, s.t)
      if (k < f.start || k >= f.end || !vis(f, s.price)) continue
      const up = s.side === 'buy-side'
      const col: RGB = up ? BEAR : BULL         // a sweep of highs leans bearish, of lows bullish
      const x = f.X(k)
      const y = up ? f.Y(f.c[k][2]) - 6 : f.Y(f.c[k][3]) + 6
      ctx.fillStyle = rgba(col, 0.95)
      ctx.beginPath()
      if (up) {
        ctx.moveTo(x - 4, y - 6); ctx.lineTo(x + 4, y - 6); ctx.lineTo(x, y)
      } else {
        ctx.moveTo(x - 4, y + 6); ctx.lineTo(x + 4, y + 6); ctx.lineTo(x, y)
      }
      ctx.fill()
      hit(f, x - 7, up ? y - 18 : y - 2, x + 7, up ? y + 2 : y + 18, up ? 'cv.sweep.buy' : 'cv.sweep.sell', `swept ${fmt(s.price)}`)
      if (f.cw < 4) continue            // zoomed out: the marker alone
      ctx.textBaseline = up ? 'bottom' : 'top'
      ctx.fillText('SWEEP', x, up ? y - 7 : y + 7)
    }
  }
  if (ov.bos && an) {
    ctx.textAlign = 'center'
    for (const ev of an.events ?? []) {
      const ka = idxOf(f.c, ev.tFrom)
      const kb = idxOf(f.c, ev.t)
      if (kb < f.start || ka >= f.end || !vis(f, ev.price)) continue
      const col: RGB = ev.dir === 'up' ? BULL : BEAR
      const xa = Math.max(f.x0, f.X(ka))
      const xb = Math.min(f.plotR, f.X(kb))
      const y = Math.round(f.Y(ev.price)) + 0.5
      ctx.strokeStyle = rgba(col, 0.85)
      ctx.setLineDash(ev.kind === 'CHoCH' ? [4, 3] : [])
      ctx.beginPath()
      ctx.moveTo(xa, y)
      ctx.lineTo(xb, y)
      ctx.stroke()
      ctx.setLineDash([])
      hit(f, xa, y - 5, xb, y + 5, `cv.${ev.kind === 'BOS' ? 'bos' : 'choch'}.${ev.dir}`, `${ev.kind} ${ev.dir === 'up' ? 'up' : 'down'} through ${fmt(ev.price)}`)
      if (xb - xa < 22) continue
      ctx.font = `700 9.5px ${FONT_LABEL}`
      ctx.fillStyle = rgba(col, 1)
      ctx.textBaseline = ev.dir === 'up' ? 'bottom' : 'top'
      ctx.fillText(ev.kind, (xa + xb) / 2, ev.dir === 'up' ? y - 2 : y + 2)
    }
    ctx.font = `600 8.5px ${FONT_MONO}`
    for (const s of f.cw >= 3.5 ? an.swings ?? [] : []) {
      const k = idxOf(f.c, s.t)
      if (k < f.start || k >= f.end || !s.tag || !vis(f, s.price)) continue
      const hiS = s.kind === 'H'
      ctx.fillStyle = s.tag === 'HH' || s.tag === 'HL' ? rgba(BULL, 0.8) : rgba(BEAR, 0.8)
      ctx.textBaseline = hiS ? 'bottom' : 'top'
      ctx.fillText(s.tag, f.X(k), hiS ? f.Y(s.price) - 3 : f.Y(s.price) + 3)
      hit(f, f.X(k) - 9, hiS ? f.Y(s.price) - 14 : f.Y(s.price), f.X(k) + 9, hiS ? f.Y(s.price) : f.Y(s.price) + 14, 'cv.swing', `${s.tag} at ${fmt(s.price)}`)
    }
  }

  // the trader's own lines, alerts and position
  for (const l of e.lines ?? []) {
    if (!vis(f, l.price)) continue
    hline(f, l.price, 'rgba(120,170,255,0.9)', [], f.x0, 1.2)
    hitLine(f, l.price, f.x0, 'cv.myline', fmt(l.price))
    tag(f, l.price, fmt(l.price), 'rgba(120,170,255,0.95)')
  }
  for (const a of e.alerts ?? []) {
    if (!vis(f, a.price)) continue
    hline(f, a.price, 'rgba(255,196,0,0.85)', [5, 4])
    hitLine(f, a.price, f.x0, 'cv.alert', `alert when the price goes ${a.cond} ${fmt(a.price)}`)
    tag(f, a.price, `⏰ ${fmt(a.price)}`, 'rgba(255,196,0,0.95)')
  }
  const p = e.pos
  if (p && p.entry != null) {
    const risk = p.stop != null ? Math.abs(p.entry - p.stop) : null
    const xa = Math.max(f.x0, f.plotR - Math.min(260, (f.plotR - f.x0) * 0.32))
    const put = (v: number, col: string, txt: string, key = 'cv.entry') => {
      if (!vis(f, v)) return
      hline(f, v, col, [], xa, 1.4)
      hitLine(f, v, xa, key, `${txt} · ${fmt(v)}`)
      ctx.font = `700 10px ${FONT_LABEL}`
      ctx.textAlign = 'left'
      ctx.textBaseline = 'bottom'
      ctx.fillStyle = col
      ctx.fillText(txt, xa + 4, f.Y(v) - 2)
      tag(f, v, fmt(v), col)
    }
    put(p.entry, 'rgba(120,170,255,1)', `ENTRY ${p.side.toUpperCase()}`)
    if (p.stop != null) put(p.stop, rgba(BEAR, 1), `STOP ${fmt(Math.abs(p.entry - p.stop))} pts · ${(Math.abs(p.entry - p.stop) / p.entry * 100).toFixed(2)}%`, 'cv.stop')
    if (p.target != null) {
      const rr = risk ? Math.abs(p.target - p.entry) / risk : null
      put(p.target, rgba(BULL, 1), `TARGET ${fmt(Math.abs(p.target - p.entry))} pts${rr != null ? ` · ${rr.toFixed(2)}R` : ''}`, 'cv.target')
    }
  }
}

/** the indicator line (VWAP, bands, EMAs, Bollinger, SuperTrend) under the mouse at candle k, if any */
export function seriesTip(f: Frame, e: Extra, k: number, my: number): [string, string] | null {
  const { ov, ind } = e
  if (!ind || k < 0) return null
  const c: [string, number | null | undefined, string][] = []
  if (ov.vwap && e.intraday) {
    const vw = ind.vwap.vw[k]
    const sd = ind.vwap.sd[k]
    c.push(['cv.vwap', vw, 'VWAP'])
    if (vw != null && sd != null) c.push(['cv.vwapband', vw + 2 * sd, 'VWAP +2σ'], ['cv.vwapband', vw - 2 * sd, 'VWAP −2σ'])
  }
  if (ov.ema) c.push(['cv.ema9', ind.ema9[k], 'EMA 9'], ['cv.ema21', ind.ema21[k], 'EMA 21'], ['cv.ema50', ind.ema50[k], 'EMA 50'], ['cv.ema200', ind.ema200[k], 'EMA 200'])
  if (ov.bb) c.push(['cv.bb', ind.bb.up[k], 'Upper band'], ['cv.bb', ind.bb.lo[k], 'Lower band'], ['cv.bb', ind.bb.mid[k], 'Middle (20 SMA)'])
  if (ov.st) c.push(['cv.st', ind.st.line[k], ind.st.dir[k] === 1 ? 'SuperTrend up (trail below)' : 'SuperTrend down (trail above)'])
  let best: [string, string] | null = null
  let bd = 5
  for (const [key, v, name] of c) {
    if (v == null || !vis(f, v)) continue
    const d = Math.abs(f.Y(v) - my)
    if (d <= bd) {
      bd = d
      best = [key, `${name} ${fmt(v)}`]
    }
  }
  return best
}

/** the drawn object under the mouse: the thinnest one wins (a line over a zone) */
export function hitAt(f: Frame, x: number, y: number): Hit | null {
  let best: Hit | null = null
  for (const h of f.hits) {
    if (x < h.x0 || x > h.x1 || y < h.y0 || y > h.y1) continue
    if (!best || h.y1 - h.y0 < best.y1 - best.y0) best = h
  }
  return best
}

/** right-edge text labels (merged when they would overlap) and price tags on the axis */
export function flushLabels(f: Frame) {
  const { ctx } = f
  const L = f.labels.filter((l) => l.y >= f.y0 && l.y <= f.y1).sort((a, b) => a.y - b.y)
  const merged: { y: number; parts: { text: string; color: string }[] }[] = []
  for (const l of L) {
    const m = merged.at(-1)
    if (m && l.y - m.y < 11) {
      if (!m.parts.some((p) => p.text === l.text)) m.parts.push({ text: l.text, color: l.color })
    } else merged.push({ y: l.y, parts: [{ text: l.text, color: l.color }] })
  }
  ctx.font = `700 9.5px ${FONT_LABEL}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  for (const m of merged) {
    const parts = m.parts.slice(0, 4)
    const widths = parts.map((p) => ctx.measureText(p.text).width)
    const total = widths.reduce((a, b) => a + b, 0) + (parts.length - 1) * 10 + 8
    let x = f.plotR - total - 3
    const y = Math.round(m.y) - 6.5
    ctx.fillStyle = 'rgba(10,14,22,0.78)'
    ctx.fillRect(x - 1, y, total, 13)
    x += 4
    parts.forEach((p, j) => {
      ctx.fillStyle = p.color
      ctx.fillText(p.text, x, y + 7)
      x += widths[j]
      if (j < parts.length - 1) {
        ctx.fillStyle = MUTED
        ctx.fillText('·', x + 3, y + 7)
        x += 10
      }
    })
  }
  ctx.font = `700 10.5px ${FONT_MONO}`
  const T = f.tags.filter((t) => t.y >= f.y0 - 4 && t.y <= f.y1 + 4).sort((a, b) => a.y - b.y)
  let lastY = -1e9
  for (const t of T) {
    const y = Math.max(t.y, lastY + 16)
    ctx.fillStyle = t.bg
    ctx.fillRect(f.plotR + 1, y - 8, f.AX - 2, 16)
    ctx.fillStyle = t.fg
    ctx.fillText(t.text, f.plotR + 4, y + 0.5)
    lastY = y
  }
}

/** Shift+drag measure box */
export function drawMeasure(f: Frame, m: Measure, mins: number) {
  const { ctx } = f
  const xa = f.X(m.k1)
  const xb = f.X(m.k2)
  const ya = f.Y(m.p1)
  const yb = f.Y(m.p2)
  const up = m.p2 >= m.p1
  const col: RGB = up ? BULL : BEAR
  ctx.fillStyle = rgba(col, 0.12)
  ctx.fillRect(Math.min(xa, xb), Math.min(ya, yb), Math.abs(xb - xa), Math.abs(yb - ya))
  ctx.strokeStyle = rgba(col, 0.7)
  ctx.strokeRect(Math.min(xa, xb) + 0.5, Math.min(ya, yb) + 0.5, Math.abs(xb - xa), Math.abs(yb - ya))
  const d = m.p2 - m.p1
  const bars = Math.abs(m.k2 - m.k1)
  const span = bars * mins
  const tspan = mins >= 1440 ? `${bars} days` : span >= 60 ? `${Math.floor(span / 60)}h ${span % 60}m` : `${span}m`
  const txt = `${d >= 0 ? '+' : ''}${fmt(d)} (${d >= 0 ? '+' : ''}${(d / m.p1 * 100).toFixed(2)}%) · ${bars} bars · ${tspan}`
  ctx.font = `700 11px ${FONT_MONO}`
  const tw = ctx.measureText(txt).width + 14
  const cx = Math.min(Math.max((xa + xb) / 2, f.x0 + tw / 2), f.plotR - tw / 2)
  const cy = up ? Math.min(ya, yb) - 14 : Math.max(ya, yb) + 14
  ctx.fillStyle = rgba(col, 0.92)
  ctx.fillRect(cx - tw / 2, cy - 10, tw, 20)
  ctx.fillStyle = '#04110c'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(txt, cx, cy + 0.5)
}

/** the RSI / MACD pane under the volume */
export function drawPane(f: Frame, kind: 'rsi' | 'macd', ind: Indicators, py0: number, py1: number, hk: number) {
  const { ctx } = f
  ctx.strokeStyle = 'rgba(120,140,170,0.25)'
  ctx.beginPath()
  ctx.moveTo(f.x0, Math.round(py0) - 3.5)
  ctx.lineTo(f.plotR + f.AX, Math.round(py0) - 3.5)
  ctx.stroke()
  const k0 = hk >= 0 ? hk : f.end - 1
  ctx.font = `700 9.5px ${FONT_LABEL}`
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  const line = (s: Series, P: (v: number) => number, color: string, width = 1.2) => {
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.beginPath()
    let on = false
    for (let k = f.start; k < f.end; k++) {
      const v = s[k]
      if (v == null) { on = false; continue }
      if (on) ctx.lineTo(f.X(k), P(v))
      else ctx.moveTo(f.X(k), P(v))
      on = true
    }
    ctx.stroke()
    ctx.lineWidth = 1
  }
  if (kind === 'rsi') {
    const P = (v: number) => py0 + ((100 - v) / 100) * (py1 - py0)
    ctx.fillStyle = 'rgba(180,120,255,0.06)'
    ctx.fillRect(f.x0, P(70), f.plotR - f.x0, P(30) - P(70))
    for (const lv of [70, 50, 30]) {
      ctx.strokeStyle = lv === 50 ? 'rgba(120,140,170,0.18)' : 'rgba(180,120,255,0.35)'
      ctx.setLineDash([2, 3])
      ctx.beginPath()
      ctx.moveTo(f.x0, Math.round(P(lv)) + 0.5)
      ctx.lineTo(f.plotR, Math.round(P(lv)) + 0.5)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = MUTED
      ctx.font = `9.5px ${FONT_MONO}`
      ctx.textBaseline = 'middle'
      ctx.fillText(String(lv), f.plotR + 6, P(lv))
    }
    line(ind.rsi, P, 'rgba(190,140,255,0.95)', 1.3)
    const v = ind.rsi[k0]
    ctx.font = `700 9.5px ${FONT_LABEL}`
    ctx.textBaseline = 'top'
    ctx.fillStyle = MUTED
    ctx.fillText('RSI 14', f.x0 + 2, py0)
    if (v != null) {
      ctx.fillStyle = v >= 70 ? rgba(BEAR, 1) : v <= 30 ? rgba(BULL, 1) : TEXT
      ctx.font = `700 10px ${FONT_MONO}`
      ctx.fillText(v.toFixed(1), f.x0 + 42, py0)
    }
    return
  }
  const { line: ml, signal, hist } = ind.macd
  let m = 1e-9
  for (let k = f.start; k < f.end; k++) {
    for (const s of [ml[k], signal[k], hist[k]]) if (s != null) m = Math.max(m, Math.abs(s))
  }
  const P = (v: number) => (py0 + py1) / 2 - (v / m) * ((py1 - py0) / 2) * 0.92
  const bw = Math.max(1, Math.min(f.cw * 0.6, 10))
  for (let k = f.start; k < f.end; k++) {
    const v = hist[k]
    if (v == null) continue
    const rising = k > 0 && hist[k - 1] != null && Math.abs(v) >= Math.abs(hist[k - 1]!)
    ctx.fillStyle = rgba(v >= 0 ? BULL : BEAR, rising ? 0.6 : 0.3)
    const y = P(v)
    ctx.fillRect(f.X(k) - bw / 2, Math.min(y, P(0)), bw, Math.max(1, Math.abs(y - P(0))))
  }
  ctx.strokeStyle = 'rgba(120,140,170,0.25)'
  ctx.beginPath()
  ctx.moveTo(f.x0, Math.round(P(0)) + 0.5)
  ctx.lineTo(f.plotR, Math.round(P(0)) + 0.5)
  ctx.stroke()
  line(ml, P, rgba(ACCENT, 1), 1.3)
  line(signal, P, 'rgba(255,145,77,0.95)', 1.2)
  ctx.font = `700 9.5px ${FONT_LABEL}`
  ctx.textBaseline = 'top'
  ctx.fillStyle = MUTED
  ctx.fillText('MACD 12 26 9', f.x0 + 2, py0)
  const a = ml[k0]
  const b = signal[k0]
  const hv = hist[k0]
  if (a != null && b != null && hv != null) {
    ctx.font = `700 10px ${FONT_MONO}`
    ctx.fillStyle = rgba(ACCENT, 1)
    ctx.fillText(a.toFixed(2), f.x0 + 82, py0)
    ctx.fillStyle = 'rgba(255,145,77,1)'
    ctx.fillText(b.toFixed(2), f.x0 + 136, py0)
    ctx.fillStyle = rgba(hv >= 0 ? BULL : BEAR, 1)
    ctx.fillText(hv.toFixed(2), f.x0 + 190, py0)
  }
}

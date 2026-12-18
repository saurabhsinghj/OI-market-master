import { useEffect, useRef, useSyncExternalStore, type MutableRefObject, type RefObject } from 'react'
import type { Snapshot } from '../types'
import { BEAR, BULL, rgba, type RGB } from '../theme'
import { prepCanvas } from '../utils'
import { fxOn, fxStore } from '../fx'
import type { ChartGeom } from './Chart'

interface Props {
  mainRef: RefObject<HTMLElement | null>
  snap: Snapshot
  geom: MutableRefObject<ChartGeom>
  geomVersion: number
  highlight: string | null
}

/** one cubic curve: start, two controls, end */
type Pts = [number, number, number, number, number, number, number, number]
interface Curve { p: Pts; color: RGB; on: boolean; phase: number }
interface Scene {
  w: number
  h: number
  zero: { p: Pts; endX: number } | null
  curves: Curve[]
  now: { x: number; y0: number; y1: number; yz: number } | null
  rack: { x0: number; x1: number; line0: number } | null
  brackets: NonNullable<ChartGeom['brackets']>
  dots: NonNullable<ChartGeom['dots']>
  tags: NonNullable<ChartGeom['tags']>
}

/** a point on a rectangle's outline, f = 0..1 clockwise from the top-left corner */
const around = (b: { x: number; y: number; w: number; h: number }, f: number): [number, number] => {
  const per = 2 * (b.w + b.h)
  let d = (((f % 1) + 1) % 1) * per
  if (d < b.w) return [b.x + d, b.y]
  d -= b.w
  if (d < b.h) return [b.x + b.w, b.y + d]
  d -= b.h
  if (d < b.w) return [b.x + b.w - d, b.y + b.h]
  return [b.x, b.y + b.h - (d - b.w)]
}

const bez = (p: Pts, t: number): [number, number] => {
  const u = 1 - t
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
  return [a * p[0] + b * p[2] + c * p[4] + d * p[6], a * p[1] + b * p[3] + c * p[5] + d * p[7]]
}
const curve = (ctx: CanvasRenderingContext2D, p: Pts) => {
  ctx.beginPath()
  ctx.moveTo(p[0], p[1])
  ctx.bezierCurveTo(p[2], p[3], p[4], p[5], p[6], p[7])
}
/** a stable 0..1 offset per stock, so the packets don't all travel in step */
const phaseOf = (s: string) => {
  let h = 7
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return (h % 1000) / 1000
}

/** Curves from each bracketed stock in the rack to its tile, plus the zero line into the board divider.
 *  With live effects on, small packets travel along them and the chart's "now" edge pulses. */
export default function Flows({ mainRef, snap, geom, geomVersion, highlight }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const fx = useSyncExternalStore(fxStore.subscribe, fxStore.get)
  const tagSeen = useRef(new Map<number, { text: string; at: number }>())   // count badges: when each last changed

  useEffect(() => {
    const main = mainRef.current
    const canvas = ref.current
    if (!main || !canvas) return
    let raf = 0
    let scene: Scene | null = null

    const measure = (): Scene | null => {
      const mr = main.getBoundingClientRect()
      const g = geom.current
      if (!g.canvas) return null
      const cr = g.canvas.getBoundingClientRect()
      const ox = cr.left - mr.left
      const oy = cr.top - mr.top
      const out: Scene = { w: mr.width, h: mr.height, zero: null, curves: [], now: null, rack: null, brackets: [], dots: [], tags: [] }
      if (g.rackLeft != null && g.x0 != null) out.rack = { x0: ox + g.rackLeft, x1: ox + g.rackRight, line0: ox + g.x0 }
      out.brackets = (g.brackets ?? []).map((b) => ({ ...b, x: b.x + ox, y: b.y + oy }))
      out.dots = (g.dots ?? []).map((d) => ({ ...d, x: d.x + ox, y: d.y + oy }))
      out.tags = (g.tags ?? []).map((t) => ({ ...t, x: t.x + ox, y: t.y + oy }))
      const t0 = performance.now()
      out.tags.forEach((t, k) => {
        const was = tagSeen.current.get(k)
        if (!was) tagSeen.current.set(k, { text: t.text, at: -1e9 })
        else if (was.text !== t.text) tagSeen.current.set(k, { text: t.text, at: t0 })
      })
      const divider = main.querySelector('.board-divider')
      if (divider) {
        const dr = divider.getBoundingClientRect()
        const sx = ox + g.rackRight
        const sy = oy + g.zeroY
        const tx = dr.left - mr.left
        const ty = dr.top - mr.top + dr.height / 2
        const dx = tx - sx
        out.zero = { p: [sx, sy, sx + dx * 0.5, sy, tx - dx * 0.5, ty, tx, ty], endX: dr.right - mr.left }
      }
      if (g.rackLeft != null && g.top != null && g.bottom != null) {
        out.now = { x: ox + g.rackLeft + 0.5, y0: oy + g.top, y1: oy + g.bottom, yz: oy + g.zeroY }
      }
      for (const kind of ['bull', 'bear'] as const) {
        const color = kind === 'bull' ? BULL : BEAR
        for (const it of snap.boards[kind]) {
          const p = g.rack.get(it.s)
          const el = main.querySelector(`[data-tile="${CSS.escape(it.s)}"]`)
          if (!p || !el) continue
          const tr = el.getBoundingClientRect()
          const br = el.closest('.board')?.getBoundingClientRect()
          if (br && (tr.top + 6 < br.top || tr.top + 6 > br.bottom)) continue   // scrolled out of a list board
          const sx = ox + p.x
          const sy = oy + p.y
          const tx = tr.left - mr.left
          const ty = tr.top - mr.top + Math.min(tr.height / 2, 18)
          const dx = tx - sx
          out.curves.push({ p: [sx, sy, sx + dx * 0.55, sy, tx - dx * 0.45, ty, tx, ty], color, on: highlight === it.s, phase: phaseOf(it.s) })
        }
      }
      return out
    }

    const drawStatic = (ctx: CanvasRenderingContext2D, sc: Scene) => {
      if (sc.zero) {
        const { p, endX } = sc.zero
        ctx.save()
        ctx.strokeStyle = 'rgba(230,237,243,0.85)'
        ctx.shadowColor = 'rgba(255,255,255,0.8)'
        ctx.shadowBlur = 6
        ctx.lineWidth = 1.3
        curve(ctx, p)
        ctx.lineTo(endX, p[7])
        ctx.stroke()
        ctx.fillStyle = '#fff'
        ctx.beginPath()
        ctx.arc(p[6], p[7], 2.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      for (const c of sc.curves) {
        ctx.strokeStyle = c.on ? 'rgba(255,255,255,0.95)' : rgba(c.color, 0.32)
        ctx.lineWidth = c.on ? 1.8 : 1
        curve(ctx, c.p)
        ctx.stroke()
        ctx.fillStyle = rgba(c.color, 0.9)
        ctx.fillRect(c.p[6] - 2, c.p[7] - 1.5, 3, 3)
      }
      ctx.restore()
    }

    // packets travel rack -> tile; a full trip takes 1.8 s while the market is open, 3.6 s when it is closed
    const drawLive = (ctx: CanvasRenderingContext2D, sc: Scene, ms: number) => {
      const trip = snap.phase === 'open' ? 1800 : 3600
      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
      for (const c of sc.curves) {
        const t = (ms / trip + c.phase) % 1
        for (let k = 3; k >= 0; k--) {
          const tt = t - k * 0.025
          if (tt < 0) continue
          const [x, y] = bez(c.p, tt)
          const fade = (1 - k / 4) * Math.min(1, (1 - t) * 6)   // fade out as it reaches the tile
          ctx.fillStyle = c.on ? `rgba(255,255,255,${0.9 * fade})` : rgba(c.color, 0.85 * fade)
          ctx.beginPath()
          ctx.arc(x, y, k === 0 ? (c.on ? 2.4 : 1.8) : 1.2, 0, Math.PI * 2)
          ctx.fill()
          if (k === 0) {
            ctx.fillStyle = rgba(c.color, 0.18 * fade)
            ctx.beginPath()
            ctx.arc(x, y, 5, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }
      if (sc.zero) {
        const t = (ms / (trip * 1.4)) % 1
        const [x, y] = bez(sc.zero.p, t)
        ctx.fillStyle = `rgba(255,255,255,${0.9 * Math.min(1, (1 - t) * 5)})`
        ctx.beginPath()
        ctx.arc(x, y, 2, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.restore()
      // the rack: a scan band sweeping down it, a light running round each board bracket, the board dots twinkling
      if (sc.now && sc.rack) {
        const { x0, x1, line0 } = sc.rack
        const { y0, y1, yz } = sc.now
        ctx.save()
        ctx.globalCompositeOperation = 'lighter'
        ctx.beginPath()
        ctx.rect(x0, y0 - 4, x1 - x0, y1 - y0 + 8)
        ctx.save()
        ctx.clip()
        const sy = y0 - 30 + ((ms % 3600) / 3600) * (y1 - y0 + 60)
        const col = sy < yz ? BULL : BEAR
        const band = ctx.createLinearGradient(0, sy - 28, 0, sy + 28)
        band.addColorStop(0, rgba(col, 0))
        band.addColorStop(0.5, rgba(col, 0.2))
        band.addColorStop(1, rgba(col, 0))
        ctx.fillStyle = band
        ctx.fillRect(x0, sy - 28, x1 - x0, 56)
        ctx.restore()
        for (const b of sc.brackets) {
          const c = b.bull ? BULL : BEAR
          const head = ms / 2600 + (b.bull ? 0 : 0.5)
          for (let k = 0; k < 14; k++) {
            const [px, py] = around(b, head - k * 0.006)
            ctx.fillStyle = k === 0 ? 'rgba(255,255,255,0.95)' : rgba(c, 0.9 * (1 - k / 14))
            ctx.fillRect(px - 1.2, py - 1.2, 2.4, 2.4)
          }
        }
        sc.dots.forEach((d, k) => {
          const a = 0.5 + 0.5 * Math.sin(ms / 380 + k * 1.7)
          ctx.fillStyle = rgba(d.bull ? BULL : BEAR, 0.35 * a)
          ctx.beginPath()
          ctx.arc(d.x, d.y, 3.2, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = `rgba(255,255,255,${0.75 * a})`
          ctx.beginPath()
          ctx.arc(d.x, d.y, 1.3, 0, Math.PI * 2)
          ctx.fill()
        })
        // time flowing toward "now" along the zero line
        const zt = (ms % 4200) / 4200
        const zx = line0 + (x0 - line0) * zt
        const zg = ctx.createLinearGradient(zx - 60, 0, zx, 0)
        zg.addColorStop(0, 'rgba(255,255,255,0)')
        zg.addColorStop(1, `rgba(255,255,255,${0.85 * Math.min(1, (1 - zt) * 6)})`)
        ctx.strokeStyle = zg
        ctx.lineWidth = 2.4
        ctx.beginPath()
        ctx.moveTo(Math.max(line0, zx - 60), yz)
        ctx.lineTo(zx, yz)
        ctx.stroke()
        ctx.restore()
      }
      // the two count badges breathe, and flash when their number changes
      sc.tags.forEach((t, k) => {
        const since = performance.now() - (tagSeen.current.get(k)?.at ?? -1e9)
        const breath = 0.25 + 0.2 * Math.sin(ms / 700 + k * 2)
        ctx.save()
        ctx.strokeStyle = `rgba(230,237,243,${breath})`
        ctx.shadowColor = 'rgba(200,215,255,0.9)'
        ctx.shadowBlur = 6
        ctx.lineWidth = 1
        ctx.strokeRect(t.x - 0.5, t.y - 0.5, t.w + 1, t.h + 1)
        if (since < 1400) {
          const f = since / 1400
          ctx.strokeStyle = `rgba(255,255,255,${0.9 * (1 - f)})`
          ctx.shadowBlur = 12
          ctx.lineWidth = 1.5
          const g = 2 + f * 8
          ctx.strokeRect(t.x - g, t.y - g, t.w + 2 * g, t.h + 2 * g)
        }
        ctx.restore()
      })
      // the chart's "now" edge: a ping from where the zero line meets it, and a light running along it
      if (sc.now) {
        const { x, y0, y1, yz } = sc.now
        const ping = (ms % 2200) / 2200
        ctx.save()
        ctx.strokeStyle = `rgba(190,205,255,${0.75 * (1 - ping)})`
        ctx.lineWidth = 1.4
        ctx.beginPath()
        ctx.arc(x, yz, 3 + ping * 16, 0, Math.PI * 2)
        ctx.stroke()
        const run = (ms % 3000) / 3000
        const ry = y0 + (y1 - y0) * run
        const g = ctx.createLinearGradient(0, ry - 40, 0, ry + 40)
        g.addColorStop(0, 'rgba(190,205,255,0)')
        g.addColorStop(0.5, 'rgba(225,232,255,0.95)')
        g.addColorStop(1, 'rgba(190,205,255,0)')
        ctx.strokeStyle = g
        ctx.lineWidth = 2.5
        ctx.beginPath()
        ctx.moveTo(x, Math.max(y0 - 4, ry - 40))
        ctx.lineTo(x, Math.min(y1 + 4, ry + 40))
        ctx.stroke()
        ctx.restore()
      }
    }

    let lastFrame = 0
    const frame = (ms: number) => {
      raf = requestAnimationFrame(frame)
      if (ms - lastFrame < 32) return   // ~30 fps is plenty and kinder to phones
      lastFrame = ms
      if (!scene) return
      const ctx = prepCanvas(canvas, scene.w, scene.h)
      drawStatic(ctx, scene)
      drawLive(ctx, scene, ms)
    }
    const schedule = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        scene = measure()
        if (fx && fxOn()) {
          lastFrame = 0
          raf = requestAnimationFrame(frame)
        } else if (scene) {
          drawStatic(prepCanvas(canvas, scene.w, scene.h), scene)
        }
      })
    }
    schedule()
    const ro = new ResizeObserver(schedule)
    ro.observe(main)
    window.addEventListener('layoutchange', schedule)
    main.addEventListener('scroll', schedule, true)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('layoutchange', schedule)
      main.removeEventListener('scroll', schedule, true)
    }
  }, [mainRef, snap, geom, geomVersion, highlight, fx])

  return <canvas ref={ref} className="flows" />
}

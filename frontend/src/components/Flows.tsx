import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react'
import type { Snapshot } from '../types'
import { BEAR, BULL, rgba } from '../theme'
import { prepCanvas } from '../utils'
import type { ChartGeom } from './Chart'

interface Props {
  mainRef: RefObject<HTMLElement | null>
  snap: Snapshot
  geom: MutableRefObject<ChartGeom>
  geomVersion: number
  highlight: string | null
}

/** Curves from each bracketed stock in the rack to its tile, plus the zero line into the board divider. */
export default function Flows({ mainRef, snap, geom, geomVersion, highlight }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const main = mainRef.current
    const canvas = ref.current
    if (!main || !canvas) return
    let raf = 0
    const draw = () => {
      const mr = main.getBoundingClientRect()
      const ctx = prepCanvas(canvas, mr.width, mr.height)
      const g = geom.current
      if (!g.canvas) return
      const cr = g.canvas.getBoundingClientRect()
      const ox = cr.left - mr.left
      const oy = cr.top - mr.top

      // zero line -> divider between the boards
      const divider = main.querySelector('.board-divider')
      if (divider) {
        const dr = divider.getBoundingClientRect()
        const sx = ox + g.rackRight
        const sy = oy + g.zeroY
        const tx = dr.left - mr.left
        const ty = dr.top - mr.top + dr.height / 2
        ctx.save()
        ctx.strokeStyle = 'rgba(230,237,243,0.85)'
        ctx.shadowColor = 'rgba(255,255,255,0.8)'
        ctx.shadowBlur = 6
        ctx.lineWidth = 1.3
        ctx.beginPath()
        ctx.moveTo(sx, sy)
        const dx = tx - sx
        ctx.bezierCurveTo(sx + dx * 0.5, sy, tx - dx * 0.5, ty, tx, ty)
        ctx.lineTo(dr.right - mr.left, ty)
        ctx.stroke()
        ctx.fillStyle = '#fff'
        ctx.beginPath()
        ctx.arc(tx, ty, 2.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }

      ctx.save()
      ctx.globalCompositeOperation = 'lighter'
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
          const on = highlight === it.s
          ctx.strokeStyle = on ? 'rgba(255,255,255,0.95)' : rgba(color, 0.32)
          ctx.lineWidth = on ? 1.8 : 1
          ctx.beginPath()
          ctx.moveTo(sx, sy)
          ctx.bezierCurveTo(sx + dx * 0.55, sy, tx - dx * 0.45, ty, tx, ty)
          ctx.stroke()
          ctx.fillStyle = rgba(color, 0.9)
          ctx.fillRect(tx - 2, ty - 1.5, 3, 3)
        }
      }
      ctx.restore()
    }
    const schedule = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(draw)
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
  }, [mainRef, snap, geom, geomVersion, highlight])

  return <canvas ref={ref} className="flows" />
}

import { useEffect, useRef, useState } from 'react'
import type { Snapshot } from '../types'
import { BEAR, BULL, FONT_LABEL, FONT_MONO, rgba } from '../theme'
import { fmtPct, prepCanvas, quantile } from '../utils'

/** "Market picture": histogram of all F&O stocks by strength, weakest left, strongest right. */
export default function MarketStrip({ snap, version, fontsReady }: { snap: Snapshot; version: number; fontsReady: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const ref = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })

  useEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || size.w < 40) return
    const { w, h } = size
    const ctx = prepCanvas(canvas, w, h)
    // Lollipop histogram of where every stock stands (strength from the open; % if no ATR yet),
    // weakest left, strongest right. In each bin, green stems rise for stocks up on the day,
    // red stems hang down for stocks down on the day, so both colours meet around zero.
    const withStr = snap.stocks.filter((s) => s.str != null).length >= snap.stocks.length * 0.5
    const pts = snap.stocks
      .map((s) => ({ v: withStr ? s.str : s.pct, up: (s.pct ?? 0) > 0, dn: (s.pct ?? 0) < 0 }))
      .filter((p): p is { v: number; up: boolean; dn: boolean } => p.v != null)
    if (!pts.length) return
    const sorted = pts.map((p) => p.v).sort((a, b) => a - b)
    const lo = Math.min(-0.05, quantile(sorted, 0.005))
    const hi = Math.max(0.05, quantile(sorted, 0.995))
    const left = 70
    const right = w - 70
    const base = Math.round(h * 0.56) + 0.5
    const top = 18
    const bottom = h - 4
    const nb = Math.max(20, Math.floor((right - left) / 6))
    const ups = new Array<number>(nb).fill(0)
    const dns = new Array<number>(nb).fill(0)
    for (const p of pts) {
      const k = Math.min(nb - 1, Math.max(0, Math.floor(((p.v - lo) / (hi - lo)) * nb)))
      if (p.up) ups[k]++
      else if (p.dn) dns[k]++
    }
    const maxC = Math.max(1, ...ups, ...dns)

    ctx.strokeStyle = 'rgba(230,237,243,0.16)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(left - 40, base)
    ctx.lineTo(right + 40, base)
    ctx.stroke()

    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const stem = (x: number, n: number, upSide: boolean) => {
      const frac = 0.12 + 0.88 * (n / maxC)
      const y = upSide ? base - frac * (base - top) : base + frac * (bottom - base)
      const c = upSide ? BULL : BEAR
      ctx.strokeStyle = rgba(c, 0.5)
      ctx.beginPath()
      ctx.moveTo(x, base)
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.fillStyle = rgba(c, 1)
      ctx.shadowColor = rgba(c, 1)
      ctx.shadowBlur = 5
      ctx.beginPath()
      ctx.arc(x, y, 1.7, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0
    }
    for (let k = 0; k < nb; k++) {
      const x = Math.round(left + ((k + 0.5) / nb) * (right - left)) + 0.5
      if (ups[k]) stem(x, ups[k], true)
      if (dns[k]) stem(x, dns[k], false)
    }
    ctx.restore()

    const secs = snap.sectors.filter((s) => s.n >= 3)   // a 1-stock "sector" is just a stock
    if (secs.length) {
      const lead = secs[0]
      const lag = secs[secs.length - 1]
      const label = (name: string, pct: number | null, x: number, align: CanvasTextAlign, up: boolean) => {
        ctx.textAlign = align
        ctx.textBaseline = 'top'
        ctx.font = `700 11px ${FONT_LABEL}`
        const arrow = up ? '↗ ' : '↘ '
        const nameText = align === 'left' ? `${name.toUpperCase()} ` : `${arrow}${name.toUpperCase()} `
        const pctText = align === 'left' ? `${fmtPct(pct)} ${arrow}` : fmtPct(pct)
        ctx.fillStyle = 'rgba(5,8,15,0.75)'
        ctx.font = `700 11px ${FONT_LABEL}`
        const w1 = ctx.measureText(nameText).width
        ctx.font = `600 10px ${FONT_MONO}`
        const w2 = ctx.measureText(pctText).width
        const bx = align === 'left' ? x : x - w1 - w2
        ctx.fillRect(bx - 3, 1, w1 + w2 + 6, 13)
        ctx.textAlign = 'left'
        ctx.font = `700 11px ${FONT_LABEL}`
        ctx.fillStyle = 'rgba(230,237,243,0.9)'
        ctx.fillText(nameText, bx, 2)
        ctx.font = `600 10px ${FONT_MONO}`
        ctx.fillStyle = rgba((pct ?? 0) >= 0 ? BULL : BEAR, 1)
        ctx.fillText(pctText, bx + w1, 3)
      }
      label(lag.name, lag.pct, left + (right - left) * 0.16, 'left', false)
      label(lead.name, lead.pct, left + (right - left) * 0.84, 'right', true)
    }
  }, [snap, version, size, fontsReady])

  const now = (() => {
    const up = snap.stocks.filter((s) => (s.pct ?? 0) > 0).length
    const dn = snap.stocks.filter((s) => (s.pct ?? 0) < 0).length
    const s1 = snap.stocks.filter((s) => (s.str ?? 0) >= 1).length
    const w1 = snap.stocks.filter((s) => (s.str ?? 0) <= -1).length
    const secs = snap.sectors.filter((s) => s.n >= 3)
    const lead = secs[0]
    const lag = secs[secs.length - 1]
    return [
      `${up} up · ${dn} down`,
      `${s1} stocks 1+ ATR above their open, ${w1} 1+ ATR below`,
      lead && lag ? `leading ${lead.name} ${fmtPct(lead.pct)} · lagging ${lag.name} ${fmtPct(lag.pct)}` : '',
    ].filter(Boolean).join(' · ')
  })()

  return (
    <div className="strip" ref={wrap}>
      <canvas ref={ref} data-tip="xr.strip" data-tip-now={now} />
    </div>
  )
}

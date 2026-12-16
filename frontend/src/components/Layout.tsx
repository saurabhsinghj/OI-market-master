import { useEffect, useRef, useState } from 'react'

/** Adjustable layout: drag handles between panels (sizes kept per device) and a maximise button. */

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
export const layoutChanged = () => window.dispatchEvent(new Event('layoutchange'))

interface GutterProps {
  k: string                       // CSS variable (without --) and storage key
  dir: 'x' | 'y'                  // x: drag sideways (between columns), y: drag up/down (between rows)
  panel: 'prev' | 'next' | 'parent'   // the element whose size the variable sets
  sign?: 1 | -1                   // +1: dragging right/down grows it
  unit?: 'px' | '%'               // % of the host element
  min: number
  max: number
  on?: string                     // selector of the element that holds the variable (default: parent)
  className?: string
  pair?: { k: string; min: number; max: number }   // px: the panel on the other side gives up what this one gains
}

export function Gutter({ k, dir, panel, sign = 1, unit = 'px', min, max, on, className = '', pair }: GutterProps) {
  const ref = useRef<HTMLDivElement>(null)
  const hostOf = () => {
    const g = ref.current
    return g ? (on ? g.closest<HTMLElement>(on) : g.parentElement) : null
  }
  useEffect(() => {
    const host = hostOf()
    let changed = false
    for (const key of [k, pair?.k]) {
      const v = key && localStorage.getItem(`lay.${key}`)
      if (host && key && v) {
        host.style.setProperty(`--${key}`, v)
        changed = true
      }
    }
    if (changed) layoutChanged()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k])

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const g = ref.current
    const host = hostOf()
    const p = (panel === 'prev' ? g?.previousElementSibling : panel === 'next' ? g?.nextElementSibling : g?.parentElement) as HTMLElement | null
    if (!g || !host || !p) return
    e.preventDefault()
    const horiz = dir === 'x'
    const start = horiz ? e.clientX : e.clientY
    const r = p.getBoundingClientRect()
    const size0 = horiz ? r.width : r.height
    const hostSize = Math.max(1, horiz ? host.clientWidth : host.clientHeight)
    const q = (panel === 'next' ? g.previousElementSibling : g.nextElementSibling) as HTMLElement | null
    const qr = q?.getBoundingClientRect()
    const qsize0 = qr ? (horiz ? qr.width : qr.height) : 0
    let val = ''
    let qval = ''
    g.setPointerCapture(e.pointerId)
    document.body.classList.add(horiz ? 'resizing-x' : 'resizing-y')
    const move = (ev: PointerEvent) => {
      let delta = ((horiz ? ev.clientX : ev.clientY) - start) * sign
      if (pair && q) {
        // both panels have fixed sizes: keep their total, limited by both ranges
        delta = clamp(delta, Math.max(min - size0, qsize0 - pair.max), Math.min(max - size0, qsize0 - pair.min))
        qval = `${Math.round(qsize0 - delta)}px`
        host.style.setProperty(`--${pair.k}`, qval)
      }
      const px = size0 + delta
      val = unit === '%' ? `${clamp((px / hostSize) * 100, min, max).toFixed(2)}%` : `${Math.round(clamp(px, min, max))}px`
      host.style.setProperty(`--${k}`, val)
      layoutChanged()
    }
    const up = () => {
      g.removeEventListener('pointermove', move)
      g.removeEventListener('pointerup', up)
      g.removeEventListener('pointercancel', up)
      document.body.classList.remove('resizing-x', 'resizing-y')
      if (val) localStorage.setItem(`lay.${k}`, val)
      if (pair && qval) localStorage.setItem(`lay.${pair.k}`, qval)
      layoutChanged()
    }
    g.addEventListener('pointermove', move)
    g.addEventListener('pointerup', up)
    g.addEventListener('pointercancel', up)
  }
  const reset = () => {
    for (const key of [k, pair?.k]) {
      if (!key) continue
      hostOf()?.style.removeProperty(`--${key}`)
      localStorage.removeItem(`lay.${key}`)
    }
    layoutChanged()
  }
  return <div ref={ref} className={`gutter g${dir} ${className}`} data-tip="lay.gutter" onPointerDown={onDown} onDoubleClick={reset} />
}

/** Makes the closest `sel` fill the page; Esc or a second click restores it. */
export function MaxBtn({ sel = '.opanel' }: { sel?: string }) {
  const [max, setMax] = useState(false)
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const p = ref.current?.closest(sel)
    if (!p) return
    p.classList.toggle('maxed', max)
    layoutChanged()
    if (!max) return
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.cmodal')) setMax(false)
    }
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('keydown', esc)
      p.classList.remove('maxed')
    }
  }, [max, sel])
  return (
    <button ref={ref} className={`maxbtn${max ? ' on' : ''}`} data-tip="lay.max" aria-label={max ? 'Restore' : 'Maximise'}
            onClick={(e) => {
              e.stopPropagation()
              setMax(!max)
            }}>
      {max ? '⤡' : '⤢'}
    </button>
  )
}

/** Every saved panel size and tile layout back to the defaults. */
export function resetLayout() {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('lay.') || key === 'xr.boardLayout') localStorage.removeItem(key)
  }
  document.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
    for (const p of Array.from(el.style)) if (p.startsWith('--')) el.style.removeProperty(p)
  })
  layoutChanged()
}

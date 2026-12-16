import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { autoTip, getTip, tipsStore, type Tip } from '../tipcore'
import '../tips'

/** The one hover explanation box. Mouse: rest on anything with an explanation. Touch: press and hold.
 *  Canvases name what is under the pointer through data-tip / data-tip-now (see setTip). */

// label cards and headers explained by their label text (inside a data-tip-scope)
const AUTO = 'th, .ostat, .jstat, .lab-stats > div, .js-grid > div, .olevels > div, .ocparts > div, .cm-meta > span, .pz-out > div, .mb-sec, .mb-levels > div'

interface Hit { el: HTMLElement; key: string; tip: Tip; now?: string; follow: boolean }

function labelOf(n: HTMLElement) {
  if (n.tagName === 'TH') return n.textContent ?? ''
  return (n.querySelector('small') ?? n.querySelector('span'))?.textContent ?? ''
}

export function resolveTip(start: Element | null): Hit | null {
  for (let n: Element | null = start; n && n !== document.body; n = n.parentElement) {
    if (!(n instanceof HTMLElement)) continue
    const k = n.dataset.tip
    if (k !== undefined) {
      if (!k) return null                       // data-tip="" : nothing to explain here
      const tip = getTip(k)
      if (tip) return { el: n, key: k, tip, now: n.dataset.tipNow, follow: n.tagName === 'CANVAS' }
      continue
    }
    if (n.matches(AUTO)) {
      const scope = n.closest<HTMLElement>('[data-tip-scope]')?.dataset.tipScope
      const label = labelOf(n)
      const tip = autoTip(scope, label)
      if (tip) return { el: n, key: `${scope}:${label}`, tip, now: n.dataset.tipNow, follow: false }
    }
  }
  return null
}

const same = (a: Hit | null, b: Hit | null) => !!a && !!b && a.el === b.el && a.key === b.key
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
function overlap(x: number, y: number, w: number, h: number, r: DOMRect | null | undefined) {
  if (!r) return 0
  const ox = Math.max(0, Math.min(x + w, r.right) - Math.max(x, r.left))
  const oy = Math.max(0, Math.min(y + h, r.bottom) - Math.max(y, r.top))
  return ox * oy
}

export default function TipLayer() {
  const on = useSyncExternalStore(tipsStore.subscribe, tipsStore.get)
  const [hit, setHit] = useState<Hit | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const s = useRef({
    timer: 0, raf: 0, lp: 0, pending: null as Hit | null, shown: null as Hit | null, lastHide: 0,
    mx: 0, my: 0, target: null as Element | null, touch: null as { x: number; y: number; el: Element } | null,
    suppress: 0, byTouch: false,
  }).current

  // where the box goes: beside the item (or the pointer, on canvases), clear of the chart preview
  const place = () => {
    const b = box.current
    const h = s.shown
    if (!b || !h) return
    const W = b.offsetWidth
    const H = b.offsetHeight
    const vw = window.innerWidth
    const vh = window.innerHeight
    const m = 8
    const prev = document.querySelector('.cprev')?.getBoundingClientRect()
    const r = h.follow ? null : h.el.getBoundingClientRect()
    const cands: [number, number][] = h.follow
      ? [[s.mx - W - 16, s.my + 16], [s.mx - W - 16, s.my - H - 16], [s.mx + 16, s.my + 18], [s.mx + 16, s.my - H - 16]]
      : [[r!.left + r!.width / 2 - W / 2, r!.top - H - 8], [r!.left + r!.width / 2 - W / 2, r!.bottom + 8],
         [r!.left - W - 8, r!.top], [r!.right + 8, r!.top]]
    let best: [number, number] = [m, m]
    let bestPen = Infinity
    for (const [x0, y0] of cands) {
      const x = clamp(x0, m, vw - W - m)
      const y = clamp(y0, m, vh - H - m)
      let pen = overlap(x, y, W, H, prev) * 3 + (Math.abs(x - x0) + Math.abs(y - y0)) * 0.6
      if (r) pen += overlap(x, y, W, H, r) * 2
      else if (s.mx >= x && s.mx <= x + W && s.my >= y && s.my <= y + H) pen += 1e7
      if (pen < bestPen) {
        bestPen = pen
        best = [x, y]
      }
    }
    b.style.transform = `translate(${Math.round(best[0])}px, ${Math.round(best[1])}px)`
  }
  useLayoutEffect(place)

  useEffect(() => {
    if (!on) {
      setHit(null)
      return
    }
    const restoreTitle = (h: Hit | null) => {
      if (h?.el.dataset.tipTitle != null && !h.el.hasAttribute('title')) h.el.setAttribute('title', h.el.dataset.tipTitle)
      if (h) delete h.el.dataset.tipTitle
    }
    const hide = () => {
      clearTimeout(s.timer)
      s.pending = null
      if (s.shown) {
        restoreTitle(s.shown)
        s.shown = null
        s.byTouch = false
        s.lastHide = Date.now()
        setHit(null)
      }
    }
    const show = (h: Hit) => {
      if (s.shown && s.shown.el !== h.el) restoreTitle(s.shown)
      const t = h.el.getAttribute('title')          // no double tooltip from the browser
      if (t) {
        h.el.dataset.tipTitle = t
        h.el.removeAttribute('title')
      }
      s.shown = h
      setHit({ ...h })
    }
    const schedule = (h: Hit | null) => {
      clearTimeout(s.timer)
      s.pending = h
      if (!h) {
        if (s.shown) s.timer = window.setTimeout(hide, 90)
        return
      }
      const warm = s.shown || Date.now() - s.lastHide < 700
      s.timer = window.setTimeout(() => {
        s.pending = null
        show(h)
      }, warm ? 70 : 420)
    }
    // after the page's own handlers (canvases update data-tip on mouse move, some in the next frame)
    const check = () => {
      if (s.byTouch) return
      const h = s.target ? resolveTip(s.target) : null
      if (same(h, s.shown)) {
        clearTimeout(s.timer)
        s.pending = null
        if (h!.now !== s.shown!.now) show(h!)
        else if (h!.follow || document.querySelector('.cprev')) place()
        return
      }
      if (same(h, s.pending)) return
      schedule(h)
    }
    const onMove = (e: MouseEvent) => {
      s.mx = e.clientX
      s.my = e.clientY
      s.target = e.target as Element
      cancelAnimationFrame(s.raf)
      s.raf = requestAnimationFrame(() => (s.raf = requestAnimationFrame(check)))
    }
    const onOut = (e: MouseEvent) => {
      if (!e.relatedTarget) {
        s.target = null
        schedule(null)
      }
    }
    const onDown = () => {
      if (!s.byTouch) hide()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide()

    // touch: press and hold
    const cancelLp = () => {
      clearTimeout(s.lp)
      s.touch = null
    }
    const onTouchStart = (e: TouchEvent) => {
      hide()
      cancelLp()
      if (e.touches.length !== 1) return
      const t = e.touches[0]
      s.touch = { x: t.clientX, y: t.clientY, el: e.target as Element }
      s.lp = window.setTimeout(() => {
        const tc = s.touch
        if (!tc) return
        if (tc.el instanceof HTMLCanvasElement) {
          tc.el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: tc.x, clientY: tc.y }))
        }
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const h = resolveTip(document.elementFromPoint(tc.x, tc.y))
          if (!h) return
          s.mx = tc.x
          s.my = tc.y
          s.byTouch = true
          s.suppress = Date.now() + 1500
          show(h)
          navigator.vibrate?.(8)
        }))
      }, 480)
    }
    const onTouchMove = (e: TouchEvent) => {
      const t = e.touches[0]
      if (s.touch && t && Math.hypot(t.clientX - s.touch.x, t.clientY - s.touch.y) > 10) cancelLp()
    }
    const onTouchEnd = (e: TouchEvent) => {
      cancelLp()
      if (s.byTouch && Date.now() < s.suppress) e.preventDefault()    // the hold was for reading, not tapping
    }
    const onClick = (e: MouseEvent) => {
      if (Date.now() < s.suppress) {
        e.preventDefault()
        e.stopPropagation()
        s.suppress = 0
      }
    }
    const onMenu = (e: Event) => {
      if (s.byTouch || s.touch) e.preventDefault()
    }
    const onScroll = () => {
      if (!s.byTouch) hide()
    }
    document.addEventListener('mousemove', onMove, { passive: true })
    document.addEventListener('mouseover', onMove, { passive: true })
    document.addEventListener('mouseout', onOut, { passive: true })
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('wheel', hide, { passive: true, capture: true })
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('blur', hide)
    document.addEventListener('touchstart', onTouchStart, { passive: true, capture: true })
    document.addEventListener('touchmove', onTouchMove, { passive: true, capture: true })
    document.addEventListener('touchend', onTouchEnd, { passive: false, capture: true })
    document.addEventListener('click', onClick, true)
    document.addEventListener('contextmenu', onMenu, true)
    return () => {
      hide()
      cancelLp()
      cancelAnimationFrame(s.raf)
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseover', onMove)
      document.removeEventListener('mouseout', onOut)
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('wheel', hide, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('blur', hide)
      document.removeEventListener('touchstart', onTouchStart, true)
      document.removeEventListener('touchmove', onTouchMove, true)
      document.removeEventListener('touchend', onTouchEnd, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('contextmenu', onMenu, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on])

  if (!on || !hit) return null
  const t = hit.tip
  return (
    <div ref={box} className={`tipbox${hit.follow ? ' follow' : ''}`} role="tooltip">
      <b className="tip-t">{t.t}</b>
      {hit.now && <div className="tip-now">{hit.now}</div>}
      {t.what && <p><em>WHAT</em>{t.what}</p>}
      {t.why && <p><em>WHY HERE</em>{t.why}</p>}
      {t.impact && <p><em>FOR YOUR TRADE</em>{t.impact}</p>}
    </div>
  )
}

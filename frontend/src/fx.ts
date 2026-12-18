/** Live effects: numbers flash green/red when they tick, a light sweeps the top edge when data arrives,
 *  and canvases (Flows) can ask fxOn() before running their own animation loop.
 *  One switch in Settings (kept per device); "reduce motion" in the OS turns them off too. */

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
let on = localStorage.getItem('xr.fx') !== '0'
const subs = new Set<() => void>()

export const fxOn = () => on && !reduced.matches
export const fxStore = {
  subscribe(f: () => void) {
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  },
  get: () => on,
}
function apply() {
  document.documentElement.classList.toggle('nofx', !fxOn())
  subs.forEach((f) => f())
}
export function setFxOn(v: boolean) {
  on = v
  localStorage.setItem('xr.fx', v ? '1' : '0')
  apply()
}
reduced.addEventListener('change', apply)

// ---- number ticks ------------------------------------------------------------------------------------
// A plain number in a leaf element: 1,234.50 · +0.42% · −1.2 pts · ₹ 98.10 · 3.2x · 12L — never a time like 09:42.
const NUM = /^[+\-−]?\s*[₹$]?\s*[+\-−]?\d[\d,]*(\.\d+)?\s*(%|pts?|x|×|L|Cr|K|M|k)?$/
const parse = (t: string): number | null => {
  const s = t.trim()
  if (!s || s.length > 22 || !NUM.test(s)) return null
  const v = parseFloat(s.replace(/[₹$,\s]|pts?|%|x|×|L|Cr|K|M|k/g, '').replace('−', '-'))
  return Number.isFinite(v) ? v : null
}
const last = new WeakMap<Element, number>()
const busy = new WeakSet<Element>()
const UP = 'rgba(25, 230, 160, 0.38)'
const DOWN = 'rgba(255, 61, 110, 0.38)'

function flash(el: HTMLElement, up: boolean) {
  if (busy.has(el) || el.closest('[data-nofx], input, textarea, select, .tipbox')) return
  busy.add(el)
  const c = up ? UP : DOWN
  const a = el.animate(
    [
      { backgroundColor: c, boxShadow: `0 0 10px ${c}`, offset: 0 },
      { backgroundColor: c, boxShadow: `0 0 10px ${c}`, offset: 0.25 },
    ],
    { duration: 900, easing: 'ease-out' },
  )
  a.onfinish = a.oncancel = () => busy.delete(el)
}

function check(el: Element | null, oldText: string | null) {
  if (!(el instanceof HTMLElement) || el.childElementCount) return
  const now = parse(el.textContent ?? '')
  const before = last.has(el) ? last.get(el)! : oldText != null ? parse(oldText) : null
  if (now == null) {
    last.delete(el)
    return
  }
  last.set(el, now)
  if (before == null || before === now || !fxOn() || document.hidden) return
  flash(el, now > before)
}

export function startFx() {
  apply()
  const root = document.getElementById('root')
  if (!root) return
  new MutationObserver((list) => {
    if (!fxOn()) return
    const seen = new Set<Element>()
    for (const m of list) {
      if (m.type === 'characterData') {
        const el = m.target.parentElement
        if (!el || seen.has(el)) continue
        seen.add(el)
        // the whole old text of the element: its other text nodes as they are, this one as it was
        let old = ''
        el.childNodes.forEach((n) => (old += n === m.target ? (m.oldValue ?? '') : (n.textContent ?? '')))
        check(el, old)
      } else if (m.type === 'childList' && m.target instanceof Element && !seen.has(m.target)) {
        const removed = [...m.removedNodes]
        if (!removed.length || removed.some((n) => n.nodeType !== Node.TEXT_NODE)) continue
        seen.add(m.target)
        check(m.target, removed.map((n) => n.textContent).join(''))
      }
    }
  }).observe(root, { subtree: true, characterData: true, characterDataOldValue: true, childList: true })
}

// ---- data heartbeat -----------------------------------------------------------------------------------
let beatEl: HTMLElement | null = null
let lastBeat = 0
/** a light sweeping the top edge of the screen: new data just arrived */
export function beat() {
  const t = performance.now()
  if (!fxOn() || document.hidden || t - lastBeat < 700) return
  lastBeat = t
  if (!beatEl) {
    beatEl = document.createElement('div')
    beatEl.className = 'fx-beat'
    document.body.appendChild(beatEl)
  }
  beatEl.animate(
    [
      { transform: 'translateX(-30vw)', opacity: 0 },
      { opacity: 1, offset: 0.15 },
      { transform: 'translateX(100vw)', opacity: 0 },
    ],
    { duration: 1100, easing: 'cubic-bezier(.4,0,.2,1)' },
  )
}

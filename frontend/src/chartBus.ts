/** Opens the candle chart of a stock, option strike or index from anywhere on screen.
 *  Hover (after a short rest) shows a small preview next to the mouse; a click opens the full chart. */

export interface ChartTarget {
  sym?: string        // Fyers symbol, e.g. NSE:NIFTY26D2226000CE
  view?: string       // or an X-Ray row: its view and row name
  s?: string
  label: string       // shown until the server answers
  note?: string       // extra line for the hover preview (what the tile's tooltip used to say)
}

interface State {
  open: ChartTarget | null
  hover: ChartTarget | null
}

let state: State = { open: null, hover: null }
const subs = new Set<() => void>()
const set = (next: Partial<State>) => {
  state = { ...state, ...next }
  subs.forEach((f) => f())
}

export const chartStore = {
  subscribe(f: () => void) {
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  },
  get: () => state,
}

export const keyOf = (t: ChartTarget) => t.sym ?? `${t.view}|${t.s}`

let timer = 0
let pending: string | null = null      // target waiting out the hover delay

export function openChart(t: ChartTarget) {
  clearTimeout(timer)
  pending = null
  set({ open: t, hover: null })
}

export function closeChart() {
  set({ open: null })
}

/** Show (after `delay` ms resting on it) or hide the hover preview. Moving straight from one
 *  item to the next switches the preview at once; leaving hides it after a short grace. */
// touch screens have no hover: a tap opens the full chart instead of a preview
const noHover = typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches

export function hoverChart(t: ChartTarget | null, delay = 320) {
  if (t && noHover) return
  if (!t) {
    clearTimeout(timer)
    pending = null
    if (state.hover) timer = window.setTimeout(() => set({ hover: null }), 140)
    return
  }
  if (state.open) return
  const k = keyOf(t)
  if (state.hover) {
    clearTimeout(timer)
    pending = null
    if (keyOf(state.hover) !== k) set({ hover: t })
    return
  }
  if (pending === k) return
  clearTimeout(timer)
  pending = k
  timer = window.setTimeout(() => {
    pending = null
    set({ hover: t })
  }, delay)
}

/** Last mouse position, for placing the preview. */
export const mouse = { x: 0, y: 0 }
window.addEventListener(
  'pointermove',
  (e) => {
    mouse.x = e.clientX
    mouse.y = e.clientY
  },
  { passive: true },
)

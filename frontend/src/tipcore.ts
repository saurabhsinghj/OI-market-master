/** Hover explanations: one registry of "what it is · why it's here · what it means for a trade".
 *  Elements opt in with data-tip="key" (and data-tip-now="live reading"); canvases set those on mouse move.
 *  Repeated label cards (stat chips, table headers) are matched by their label text within a data-tip-scope. */

export interface Tip {
  t: string        // title
  what: string     // what it is
  why?: string     // why it is on this screen
  impact?: string  // what it means for a trade
}

const T: Record<string, Tip> = {}

/** label text -> lookup key part: upper case, no brackets, digits or punctuation (keeps & and /) */
export const norm = (s: string) =>
  s.toUpperCase().replace(/\(.*?\)/g, ' ').replace(/[▲▼]/g, ' ').replace(/[^A-Z&/ ]+/g, ' ').replace(/\s+/g, ' ').trim()

export function add(key: string, t: string, what: string, why?: string, impact?: string) {
  T[key] = { t, what, why, impact }
}
/** a tip found by the label text of a stat card or header inside data-tip-scope="scope" ('*' = anywhere) */
export function lbl(scope: string, label: string, t: string, what: string, why?: string, impact?: string) {
  T[`${scope}:${norm(label)}`] = { t, what, why, impact }
}
/** reuse an existing tip under another key */
export function alias(key: string, of: string) {
  if (T[of]) T[key] = T[of]
}
export const getTip = (key: string): Tip | undefined => T[key]
export function autoTip(scope: string | undefined, label: string): Tip | undefined {
  const n = norm(label)
  if (!n) return undefined
  return (scope ? T[`${scope}:${n}`] : undefined) ?? T[`*:${n}`]
}
export const tipKeys = () => Object.keys(T)

// ---- on / off --------------------------------------------------------------------------------------
let on = localStorage.getItem('tips') !== '0'
const subs = new Set<() => void>()
export const tipsStore = {
  subscribe(f: () => void) {
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  },
  get: () => on,
}
export function setTipsOn(v: boolean) {
  on = v
  localStorage.setItem('tips', v ? '1' : '0')
  subs.forEach((f) => f())
}

/** canvases: name what is under the mouse (null clears it) */
export function setTip(el: Element | null | undefined, key: string | null, now?: string) {
  if (!(el instanceof HTMLElement)) return
  if (key) {
    if (el.dataset.tip !== key) el.dataset.tip = key
    if (now) el.dataset.tipNow = now
    else delete el.dataset.tipNow
  } else {
    el.dataset.tip = ''
    delete el.dataset.tipNow
  }
}

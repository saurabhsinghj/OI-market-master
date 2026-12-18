import { viewer } from './viewer'
/** Price alerts and toasts, shared by the chart, the alerts panel and the WebSocket handler. */

export interface PriceAlert {
  id: number
  sym: string
  label: string
  cond: 'above' | 'below'
  price: number
  note: string
  created: string
  active: number | boolean
  fired: string | null
  fired_px: number | null
  last: number | null
  tracked?: boolean
}

export interface Toast {
  id: number
  title: string
  body: string
  tone: 'up' | 'down' | 'info' | 'warn'
  sym?: string
}

interface State {
  alerts: PriceAlert[]
  toasts: Toast[]
  panel: boolean
  loaded: boolean
}

let state: State = { alerts: [], toasts: [], panel: false, loaded: false }
const subs = new Set<() => void>()
const set = (p: Partial<State>) => {
  state = { ...state, ...p }
  subs.forEach((f) => f())
}

export const alertStore = {
  subscribe(f: () => void) {
    subs.add(f)
    return () => subs.delete(f)
  },
  get: () => state,
}

let toastSeq = 1
export function toast(t: Omit<Toast, 'id'>, ms = 9000) {
  const id = toastSeq++
  set({ toasts: [...state.toasts, { ...t, id }].slice(-5) })
  if (ms > 0) window.setTimeout(() => dismissToast(id), ms)
}
export const dismissToast = (id: number) => set({ toasts: state.toasts.filter((x) => x.id !== id) })
export const togglePanel = (on?: boolean) => {
  const panel = on ?? !state.panel
  set({ panel })
  if (panel) refreshAlerts()
}

export async function refreshAlerts() {
  try {
    const r = await fetch('/api/alerts', { cache: 'no-store' })
    if (r.ok) set({ alerts: (await r.json()).alerts ?? [], loaded: true })
  } catch {
    /* backend down */
  }
}

/** ask once, on a click (browsers only show the prompt after a user action) */
function askNotify() {
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {})
  }
}

export interface NewAlert {
  sym?: string
  view?: string
  s?: string
  label: string
  price: number
  note?: string
}

export async function addAlert(a: NewAlert): Promise<PriceAlert | null> {
  askNotify()
  try {
    const r = await fetch('/api/alerts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...a, price: Math.round(a.price * 100) / 100, note: a.note ?? '' }),
    })
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`)
    const x = (await r.json()) as PriceAlert
    set({ alerts: [x, ...state.alerts.filter((y) => y.id !== x.id)] })
    toast({
      title: `Alert set · ${x.label}`,
      body: `when the price goes ${x.cond} ${x.price.toLocaleString('en-IN')}${x.tracked ? '' : ' (no live price yet: checked once it trades)'}`,
      tone: 'info',
    }, 4500)
    return x
  } catch (e) {
    toast({ title: 'Could not set the alert', body: String((e as Error).message || e), tone: 'warn' })
    return null
  }
}

export async function deleteAlert(id: number) {
  set({ alerts: state.alerts.filter((x) => x.id !== id) })
  await fetch(`/api/alerts/${id}`, { method: 'DELETE' }).catch(() => {})
}

let audio: AudioContext | null = null
function beep() {
  try {
    audio = audio ?? new AudioContext()
    const t0 = audio.currentTime
    for (const [k, f] of [[0, 880], [0.18, 1175], [0.36, 1568]] as const) {
      const o = audio.createOscillator()
      const g = audio.createGain()
      o.type = 'sine'
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t0 + k)
      g.gain.exponentialRampToValueAtTime(0.22, t0 + k + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + k + 0.16)
      o.connect(g).connect(audio.destination)
      o.start(t0 + k)
      o.stop(t0 + k + 0.18)
    }
  } catch {
    /* no audio until the page has been clicked once */
  }
}

/** a fired alert pushed by the server */
export function alertFired(a: PriceAlert) {
  set({ alerts: [a, ...state.alerts.filter((x) => x.id !== a.id)] })
  if (viewer.guest) return          // the owner's alerts: no toast, tone or notification on a guest's screen
  const body = `${a.cond === 'above' ? 'Crossed above' : 'Fell below'} ${a.price.toLocaleString('en-IN')} · now ${
    a.fired_px?.toLocaleString('en-IN') ?? '—'}${a.note ? ` · ${a.note}` : ''}`
  toast({ title: `🔔 ${a.label}`, body, tone: a.cond === 'above' ? 'up' : 'down', sym: a.sym }, 0)
  beep()
  if ('Notification' in window && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
    try {
      new Notification(`Alert: ${a.label}`, { body, tag: `alert-${a.id}` })
    } catch {
      /* some browsers only allow notifications from a service worker */
    }
  }
}

export const activeAlertsFor = (sym: string | undefined) =>
  sym ? state.alerts.filter((a) => a.sym === sym && a.active) : []

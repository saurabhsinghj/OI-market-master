import { useEffect, useSyncExternalStore } from 'react'
import { alertStore, deleteAlert, dismissToast, refreshAlerts, togglePanel, type PriceAlert } from '../alertBus'
import { openChart } from '../chartBus'

/** Toasts (bottom right) and the alerts panel (opened from the bell in the nav rail). */

const fmt = (v: number | null | undefined) =>
  v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const when = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso)
  const today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

function Row({ a }: { a: PriceAlert }) {
  const dist = a.last ? ((a.price - a.last) / a.last) * 100 : null
  const open = () => {
    togglePanel(false)
    openChart({ sym: a.sym, label: a.label })
  }
  return (
    <div className={`ap-row ${a.active ? '' : 'fired'}`}>
      <span className="ap-name" onClick={open} data-tip="ap.row" data-tip-now={`${a.cond === 'above' ? 'fires when the price rises above' : 'fires when the price falls below'} ${fmt(a.price)} · click for the chart`}>
        {a.label}
        <small>{a.active ? `${a.note ? `${a.note} · ` : ''}set ${when(a.created)}` : `fired ${when(a.fired)} at ${fmt(a.fired_px)}`}</small>
      </span>
      <span className={`ap-px ${a.cond === 'above' ? 'up' : 'down'}`}>{a.cond === 'above' ? '▲' : '▼'} {fmt(a.price)}</span>
      <span className="ap-dist">{a.active && dist != null ? `${dist >= 0 ? '+' : ''}${dist.toFixed(2)}%` : ''}</span>
      <button className="owner-only" data-tip="" aria-label="Delete" onClick={() => deleteAlert(a.id)}>×</button>
    </div>
  )
}

export default function AlertsLayer() {
  const st = useSyncExternalStore(alertStore.subscribe, alertStore.get)
  useEffect(() => {
    refreshAlerts()
    const iv = window.setInterval(() => document.visibilityState === 'visible' && refreshAlerts(), 60_000)
    return () => window.clearInterval(iv)
  }, [])
  const active = st.alerts.filter((a) => a.active)
  const fired = st.alerts.filter((a) => !a.active).slice(0, 30)
  return (
    <>
      <div className="toasts">
        {st.toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <div>
              <b>{t.title}</b>
              <span>{t.body}</span>
            </div>
            {t.sym && (
              <button className="t-chart" onClick={() => {
                openChart({ sym: t.sym, label: t.title.replace(/^🔔\s*/, '') })
                dismissToast(t.id)
              }}>CHART</button>
            )}
            <button onClick={() => dismissToast(t.id)} aria-label="Dismiss">×</button>
          </div>
        ))}
      </div>
      {st.panel && (
        <div className="apanel" role="dialog" aria-label="Price alerts">
          <header>
            <b data-tip="ap.panel">PRICE ALERTS</b>
            <span className="grow" style={{ flex: 1 }} />
            <button onClick={() => togglePanel(false)} aria-label="Close">×</button>
          </header>
          <div className="ap-list">
            <h4>ACTIVE · {active.length}</h4>
            {active.map((a) => <Row key={a.id} a={a} />)}
            {!active.length && (
              <div className="ap-empty">No active alerts. Open any chart, then use ⏰ ALERT or the ⏰ next to a level.</div>
            )}
            {fired.length > 0 && <h4>FIRED</h4>}
            {fired.map((a) => <Row key={a.id} a={a} />)}
          </div>
          <footer>
            Checked every 10 s against the prices the app already polls (about once a minute), so no extra API calls.
            A fired alert shows a toast, plays a tone, and sends a browser notification when this tab is in the background.
          </footer>
        </div>
      )}
    </>
  )
}

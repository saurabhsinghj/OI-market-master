import { useState, useSyncExternalStore } from 'react'
import { setTipsOn, tipsStore } from '../tipcore'
import { fxStore, setFxOn } from '../fx'
import { resetLayout } from './Layout'
import type { Snapshot, Status, YMode } from '../types'

interface Props {
  snap: Snapshot | null
  status: Status | null
  yMode: YMode
  setYMode: (m: YMode) => void
  onClose: () => void
  onChanged: () => void
}

const SPEEDS = [
  { v: 0, label: 'Instant' },
  { v: 60, label: '60× (1 min / sec)' },
  { v: 300, label: '300×' },
  { v: 900, label: '900×' },
]

export default function ControlPanel({ snap, status, yMode, setYMode, onClose, onChanged }: Props) {
  const [date, setDate] = useState('2026-10-29')
  const [until, setUntil] = useState('11:47')
  const [speed, setSpeed] = useState(0)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const post = async (body: object) => {
    setBusy(true)
    setErr('')
    try {
      const r = await fetch('/api/mode', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        setErr(j.detail ?? `Failed (${r.status})`)
        return
      }
      onChanged()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const auth = status?.auth
  const api = status?.api
  return (
    <div className="panel-back" onMouseDown={onClose}>
      <div className="panel" onMouseDown={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <b>Settings</b>
          <button onClick={onClose}>✕</button>
        </div>

        <section>
          <h4>Fyers</h4>
          {!auth?.credentials && (
            <p className="warn">
              No keys yet. Copy <code>.env.example</code> to <code>.env</code>, fill in <code>FYERS_APP_ID</code> and{' '}
              <code>FYERS_SECRET</code>, then restart <code>scripts\start.ps1</code>.
            </p>
          )}
          {auth?.credentials && (
            <p>
              {auth.loggedIn ? <span className="ok">Logged in</span> : <span className="bad">Not logged in</span>}{' '}
              <a className="btn owner-only" href="/login">{auth.loggedIn ? 'Login again' : 'Login to Fyers'}</a>
            </p>
          )}
          {api && (
            <p className="muted">
              API calls today: <b>{api.usedToday}</b> / {api.dailyBudget} · last minute {api.lastMinute}/{api.perMinute}
              {api.errors429 > 0 && <span className="bad"> · rate-limit errors {api.errors429}</span>}
              {' '}· plan {status?.plan}
            </p>
          )}
        </section>

        <section className="owner-only">
          <h4>Data source</h4>
          <div className="row">
            <button className={snap?.mode === 'live' ? 'btn on' : 'btn'} disabled={busy} onClick={() => post({ mode: 'live' })}>
              Live (Fyers)
            </button>
            <button className={snap?.mode === 'demo' ? 'btn on' : 'btn'} disabled={busy} onClick={() => post({ mode: 'demo' })}>
              Demo (simulated)
            </button>
          </div>
        </section>

        <section className="owner-only">
          <h4>Replay a past day</h4>
          <div className="row">
            <label>Date <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label>Until <input type="time" value={until} min="09:16" max="15:30" onChange={(e) => setUntil(e.target.value)} /></label>
            <label>
              Speed
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {SPEEDS.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
              </select>
            </label>
            <button className="btn" disabled={busy} onClick={() => post({ mode: 'replay', date, until, speed })}>Start replay</button>
          </div>
          <p className="muted">
            The reel was filmed on 29 Oct 2026 at 11:47. The first replay of a day downloads ~218 minute-history calls
            (about 6 minutes on the free plan), then it is cached. Run it outside market hours.
          </p>
        </section>

        <section>
          <h4>Chart</h4>
          <div className="row">
            <button className={yMode === 'str' ? 'btn on' : 'btn'} onClick={() => setYMode('str')}>Strength (ATR from open)</button>
            <button className={yMode === 'pct' ? 'btn on' : 'btn'} onClick={() => setYMode('pct')}>% change</button>
          </div>
          <p className="muted">Click a sector name on the chart to add or remove its blue guide line.</p>
        </section>

        <LayoutSection />

        {err && <p className="bad">{err}</p>}
      </div>
    </div>
  )
}

function LayoutSection() {
  const tips = useSyncExternalStore(tipsStore.subscribe, tipsStore.get)
  const fx = useSyncExternalStore(fxStore.subscribe, fxStore.get)
  const [done, setDone] = useState(false)
  return (
    <section>
      <h4>Screen</h4>
      <div className="row">
        <button className={tips ? 'btn on' : 'btn'} data-tip="nav.tips" onClick={() => setTipsOn(!tips)}>
          Explanations on hover: {tips ? 'ON' : 'OFF'}
        </button>
        <button className={fx ? 'btn on' : 'btn'} data-tip="nav.fx" onClick={() => setFxOn(!fx)}>
          Live effects: {fx ? 'ON' : 'OFF'}
        </button>
        <button className="btn" data-tip="lay.reset" onClick={() => {
          resetLayout()
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        }}>{done ? 'Layout reset ✓' : 'Reset layout'}</button>
      </div>
      <p className="muted">
        Drag the thin handles between panels to resize them (double-click a handle to reset it). ⤢ makes a panel fill the
        screen. Sizes are saved on this device. Live effects flash numbers green or red as they tick and animate the X-Ray flows; turn them off on a slow phone. On a phone or tablet, press and hold anything to see its explanation.
      </p>
    </section>
  )
}

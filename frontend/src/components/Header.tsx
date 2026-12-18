import { useEffect, useRef, useState } from 'react'
import type { Snapshot, Status, StockRow, XView } from '../types'
import { fmtDate, fmtPct, fmtPrice } from '../utils'
import MarketStrip from './MarketStrip'
import { viewer } from '../viewer'

interface Props {
  snap: Snapshot | null
  version: number
  status: Status | null
  connected: boolean
  fontsReady: number
  view: XView
  onView: (v: XView) => void
  onPick: (s: string | null) => void
  onOpenPanel: () => void
}

const VIEWS: [XView, string][] = [
  ['stocks', 'F&O STOCKS'],
  ['nifty50', 'NIFTY 50'],
  ['sensex30', 'SENSEX 30'],
  ['niftyopt', 'NIFTY OPTIONS'],
  ['sensexopt', 'SENSEX OPTIONS'],
]

export default function Header({ snap, version, status, connected, fontsReady, view, onView, onPick, onOpenPanel }: Props) {
  return (
    <header className="hdr">
      <div className="hdr-row1">
        <Search stocks={snap?.stocks ?? []} onPick={onPick} />
        <div className="seg xview">
          {VIEWS.map(([v, label]) => (
            <button key={v} className={view === v ? 'on' : ''} data-tip={`xr.view.${v}`} onClick={() => onView(v)}>{label}</button>
          ))}
        </div>
        <div className="spacer" />
        {snap?.index?.ltp != null && (
          <span className="idx" data-tip="xr.index"
                data-tip-now={`${snap.index.name} ${fmtPrice(snap.index.ltp)} (${fmtPct(snap.index.pct)})${snap.breadth.adv + snap.breadth.dec > 0 ? ` · breadth ${snap.breadth.adv}:${snap.breadth.dec}` : ''}`}>
            {snap.index.name} <b>{fmtPrice(snap.index.ltp)}</b>{' '}
            <i className={(snap.index.pct ?? 0) >= 0 ? 'up' : 'down'}>{fmtPct(snap.index.pct)}</i>
          </span>
        )}
        {viewer.guest && <span className="pill guest" data-tip="pill.guest" data-tip-now={viewer.name ? `signed in to Tailscale as ${viewer.name}` : undefined}>VIEW ONLY</span>}
        <StatusPill snap={snap} status={status} connected={connected} onOpenPanel={onOpenPanel} />
      </div>
      <div className="hdr-row2">
        {snap ? <MarketStrip snap={snap} version={version} fontsReady={fontsReady} /> : <div className="strip" />}
        <div className="counters">
          <div className="adv" data-tip="xr.adv" data-tip-now={breadthNow(snap)}>
            <small>▲ ADVANCING</small>
            <b>{snap?.breadth.adv ?? '—'}</b>
          </div>
          <div className="dec" data-tip="xr.dec" data-tip-now={breadthNow(snap)}>
            <small>▼ DECLINING</small>
            <b>{snap?.breadth.dec ?? '—'}</b>
          </div>
        </div>
      </div>
    </header>
  )
}

function breadthNow(snap: Snapshot | null) {
  if (!snap) return undefined
  const { adv, dec } = snap.breadth
  if (adv + dec === 0) return undefined
  const r = adv / Math.max(1, dec)
  return `${adv} up / ${dec} down · ratio ${r.toFixed(2)} · ${r >= 2 ? 'broad buying' : r <= 0.5 ? 'broad selling' : r >= 1.2 ? 'buyers ahead' : r <= 0.83 ? 'sellers ahead' : 'evenly split'}`
}

function StatusPill({ snap, status, connected, onOpenPanel }: {
  snap: Snapshot | null; status: Status | null; connected: boolean; onOpenPanel: () => void
}) {
  if (!connected) return <span className="pill err" data-tip="pill.login" data-tip-now="the backend (python run.py) is not answering">BACKEND OFFLINE</span>
  const mode = snap?.mode ?? status?.mode
  if (mode === 'demo') return <button className="pill demo" data-tip="pill.demo" onClick={onOpenPanel}>DEMO DATA</button>
  if (mode === 'replay' && snap) {
    return <button className="pill replay" data-tip="pill.replay" onClick={onOpenPanel}>REPLAY · {fmtDate(snap.date)} · {snap.asof}</button>
  }
  if (status && !status.auth.loggedIn) {
    return status.auth.credentials
      ? viewer.guest
        ? <span className="pill err" data-tip="pill.login" data-tip-now="the owner has not logged in to Fyers today">NOT LOGGED IN</span>
        : <a className="pill err" href="/login" data-tip="pill.login">LOGIN TO FYERS</a>
      : <button className="pill err" data-tip="pill.login" data-tip-now="FYERS_APP_ID / FYERS_SECRET are not in .env" onClick={onOpenPanel}>FYERS KEYS MISSING</button>
  }
  if (snap?.phase === 'open') return <button className="pill live" data-tip="pill.live" onClick={onOpenPanel}><span className="dot" />LIVE · {snap.asof}</button>
  return <button className="pill closed" data-tip="pill.closed" onClick={onOpenPanel}>CLOSED · {snap ? fmtDate(snap.date) : ''}</button>
}

function Search({ stocks, onPick }: { stocks: StockRow[]; onPick: (s: string | null) => void }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const Q = q.trim().toUpperCase()
  const matches = Q
    ? stocks
        .filter((s) => s.s.includes(Q) || s.n.toUpperCase().includes(Q) || s.sec.toUpperCase() === Q)
        .sort((a, b) => Number(!a.s.startsWith(Q)) - Number(!b.s.startsWith(Q)))
        .slice(0, 8)
    : []

  const choose = (s: StockRow | undefined) => {
    if (!s) return
    onPick(s.s)
    setQ('')
    input.current?.blur()
  }

  return (
    <div className="search" data-tip={matches.length ? '' : 'xr.search'}>
      <input
        ref={input}
        value={q}
        placeholder={`Search ${stocks.length || ''} stocks`}
        onChange={(e) => {
          setQ(e.target.value)
          setSel(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setSel((v) => Math.min(v + 1, matches.length - 1))
          else if (e.key === 'ArrowUp') setSel((v) => Math.max(v - 1, 0))
          else if (e.key === 'Enter') choose(matches[sel])
          else if (e.key === 'Escape') {
            setQ('')
            onPick(null)
            input.current?.blur()
          }
        }}
      />
      <kbd>Ctrl K</kbd>
      {matches.length > 0 && (
        <ul className="results">
          {matches.map((s, k) => (
            <li key={s.s} className={k === sel ? 'sel' : ''} onMouseDown={() => choose(s)}>
              <b>{s.s}</b>
              <span>{s.n}</span>
              <i className={(s.pct ?? 0) >= 0 ? 'up' : 'down'}>{fmtPct(s.pct)}</i>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

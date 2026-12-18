import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Board from './components/Board'
import Chart, { type ChartGeom } from './components/Chart'
import ControlPanel from './components/ControlPanel'
import Flows from './components/Flows'
import Header from './components/Header'
import NavRail, { type Page } from './components/NavRail'
import Options from './components/Options'
import Market from './components/Market'
import Rotation from './components/Rotation'
import Scanner from './components/Scanner'
import AlertsLayer from './components/AlertsLayer'
import TipLayer from './components/TipLayer'
import { Gutter } from './components/Layout'
import { alertStore, togglePanel } from './alertBus'
import ChartLayer from './components/StockChart'
import { closeChart, hoverChart, openChart } from './chartBus'
import { fmtPct } from './utils'
import type { XView, YMode } from './types'
import { useMarket } from './useMarket'

const DEFAULT_GUIDES = ['Bank', 'IT', 'Metal', 'Auto', 'Consumer']

export default function App() {
  const [xview, setXviewState] = useState<XView>(() => (localStorage.getItem('xview') as XView) || 'stocks')
  const { snap, version, status, connected, reload, refreshStatus, optTick, bus } = useMarket(xview)
  const [yMode, setYModeState] = useState<YMode>(() => (localStorage.getItem('ymode') as YMode) || 'str')
  const [guides, setGuides] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('guides') || 'null') ?? DEFAULT_GUIDES
    } catch {
      return DEFAULT_GUIDES
    }
  })
  const pageOf = (h: string): Page =>
    h === '#/sectors' ? 'sectors' : h === '#/options' ? 'options' : h === '#/market' ? 'market' : h === '#/scanner' ? 'scanner' : 'xray'
  const [page, setPage] = useState<Page>(() => pageOf(location.hash))
  useEffect(() => {
    const on = () => setPage(pageOf(location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const nav = (p: Page) => {
    location.hash = p === 'xray' ? '' : `#/${p}`
    hoverChart(null)
    closeChart()
    setPage(p)
  }
  const [hover, setHover] = useState<string | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)
  const [panel, setPanel] = useState(false)
  const setXview = (v: XView) => {
    localStorage.setItem('xview', v)
    setPinned(null)
    setHover(null)
    setXviewState(v)
  }
  const [fontsReady, setFontsReady] = useState(0)
  const [geomVersion, setGeomVersion] = useState(0)
  const mainRef = useRef<HTMLElement>(null)
  const geom = useRef<ChartGeom>({ canvas: null, rack: new Map(), zeroY: 0, rackRight: 0 })

  useEffect(() => {
    document.fonts.ready.then(() => setFontsReady((v) => v + 1))
  }, [])

  const setYMode = (m: YMode) => {
    localStorage.setItem('ymode', m)
    setYModeState(m)
  }
  const toggleGuide = (name: string) => {
    setGuides((g) => {
      const next = g.includes(name) ? g.filter((x) => x !== name) : [...g, name]
      localStorage.setItem('guides', JSON.stringify(next))
      return next
    })
  }
  const onGeom = useCallback(() => setGeomVersion((v) => v + 1), [])
  // a stock (or strike, in the option views): hover shows a small chart, a click opens the full one
  const target = (s: string) => {
    const st = snap?.stocks.find((x) => x.s === s)
    const opt = st && (st.sec.startsWith('CALLS') || st.sec.startsWith('PUTS'))
    const bits = st
      ? [
          st.str == null ? '' : opt ? `premium ${fmtPct(st.str * 100, 0)} of the open` : `strength ${st.str.toFixed(2)} ATR from open`,
          st.w != null ? `index weight ${st.w.toFixed(1)}%` : '',
          st.ctr != null ? `${st.ctr >= 0 ? '+' : ''}${st.ctr.toFixed(1)} index pts` : '',
          opt ? '' : st.sec,
        ]
      : []
    return { view: xview, s, label: s, note: bits.filter(Boolean).join(' · ') }
  }
  const pick = (s: string | null) => {
    setPinned(s)
    if (s) openChart(target(s))
  }
  const hoverTile = (s: string | null) => {
    setHover(s)
    hoverChart(s ? target(s) : null, 300)
  }
  const hoverLine = (s: string | null) => {
    setHover(s)
    hoverChart(s ? target(s) : null, 650)
  }
  const highlight = hover ?? pinned
  const activeAlerts = useSyncExternalStore(alertStore.subscribe, alertStore.get).alerts.filter((a) => a.active).length

  return (
    <div className="app">
      <NavRail page={page} onNav={nav} onSettings={() => setPanel(true)} alerts={activeAlerts} onAlerts={() => togglePanel()} />
      {page === 'scanner' ? (
        <main key="scanner" className="scanpage page-in">
          <Scanner />
        </main>
      ) : page === 'market' ? (
        <main key="market" className="options page-in">
          <Market bus={bus} />
        </main>
      ) : page === 'options' ? (
        <main key="options" className="options page-in">
          <Options fontsReady={fontsReady} tick={optTick} />
        </main>
      ) : page === 'sectors' ? (
        <main key="sectors" className="rotation page-in">
          <Rotation fontsReady={fontsReady} />
        </main>
      ) : (
      <main key="xray" className="xray page-in" ref={mainRef}>
        <section className="left">
          <Header
            snap={snap}
            version={version}
            status={status}
            connected={connected}
            fontsReady={fontsReady}
            view={xview}
            onView={setXview}
            onPick={pick}
            onOpenPanel={() => setPanel(true)}
          />
          {snap ? (
            <Chart
              snap={snap}
              version={version}
              yMode={yMode}
              guides={guides}
              onToggleGuide={toggleGuide}
              highlight={highlight}
              onHover={hoverLine}
              onPick={pick}
              geom={geom}
              onGeom={onGeom}
              fontsReady={fontsReady}
            />
          ) : (
            <div className="chart loading"><span className="fx-radar" />Connecting…</div>
          )}
          {snap && (snap.note || snap.progress) && (
            <div className="note">
              {snap.note}
              {snap.progress && (
                <span className="prog">
                  {snap.progress.label} {snap.progress.done}/{snap.progress.total}
                  <i style={{ width: `${(100 * snap.progress.done) / Math.max(1, snap.progress.total)}%` }} />
                </span>
              )}
            </div>
          )}
        </section>
        <Gutter k="xr-right" dir="x" panel="next" sign={-1} unit="%" min={22} max={60} className="xr-gut" />
        <section className="right">
          {snap && <Board kind="bull" snap={snap} highlight={highlight} onHover={hoverTile} onPick={pick} />}
          <Gutter k="xr-bull" dir="y" panel="prev" unit="%" min={18} max={82} className="board-divider" />
          {snap && <Board kind="bear" snap={snap} highlight={highlight} onHover={hoverTile} onPick={pick} />}
        </section>
        {snap && <Flows mainRef={mainRef} snap={snap} geom={geom} geomVersion={geomVersion} highlight={highlight} />}
      </main>
      )}
      <ChartLayer />
      <AlertsLayer />
      <TipLayer />
      {panel && (
        <ControlPanel
          snap={snap}
          status={status}
          yMode={yMode}
          setYMode={setYMode}
          onClose={() => setPanel(false)}
          onChanged={() => {
            reload()
            refreshStatus()
          }}
        />
      )}
    </div>
  )
}

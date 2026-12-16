import { useSyncExternalStore } from 'react'
import { setTipsOn, tipsStore } from '../tipcore'

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7"
       strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
)

export type Page = 'xray' | 'sectors' | 'options' | 'market' | 'scanner'

export default function NavRail({ page, onNav, onSettings, alerts = 0, onAlerts }: {
  page: Page; onNav: (p: Page) => void; onSettings: () => void; alerts?: number; onAlerts?: () => void
}) {
  const tips = useSyncExternalStore(tipsStore.subscribe, tipsStore.get)
  return (
    <nav className="rail">
      <div className="mark" data-tip="">
        <i style={{ width: 16 }} />
        <i style={{ width: 11 }} />
        <i className="r" style={{ width: 13 }} />
      </div>
      <button className={page === 'xray' ? 'on' : ''} data-tip="nav.xray" aria-label="Market X-Ray" onClick={() => onNav('xray')}>
        {icon('M3 3v18h18M7 15l4-4 3 3 5-6')}
      </button>
      <button className={page === 'sectors' ? 'on' : ''} data-tip="nav.sectors" aria-label="Sector rotation" onClick={() => onNav('sectors')}>
        {icon('M12 3a9 9 0 1 0 9 9M12 3v9h9')}
      </button>
      <button className={page === 'options' ? 'on' : ''} data-tip="nav.options" aria-label="Options" onClick={() => onNav('options')}>
        {icon('M3 5h18M3 12h18M3 19h18M12 3v18')}
      </button>
      <button className={page === 'market' ? 'on' : ''} data-tip="nav.market" aria-label="Market" onClick={() => onNav('market')}>
        {icon('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20')}
      </button>
      <button className={page === 'scanner' ? 'on' : ''} data-tip="nav.scanner" aria-label="Scanner" onClick={() => onNav('scanner')}>
        {icon('M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.3-4.3M8 11h6M11 8v6')}
      </button>
      <div className="grow" />
      <button className={`help${tips ? ' on' : ''}`} data-tip="nav.tips" aria-label="Explanations on hover" onClick={() => setTipsOn(!tips)}>
        {icon('M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01')}
      </button>
      <button className="bell" onClick={onAlerts} data-tip="nav.alerts" aria-label="Price alerts">
        {icon('M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0')}
        {alerts > 0 && <em>{alerts}</em>}
      </button>
      <button onClick={onSettings} data-tip="nav.settings" aria-label="Settings">
        {icon('M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z')}
      </button>
    </nav>
  )
}

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ACCENT, BEAR, BULL, FONT_LABEL, FONT_MONO, MUTED, TEXT, rgba, type RGB } from '../theme'
import { clamp, prepCanvas } from '../utils'
import { hoverChart, openChart, type ChartTarget } from '../chartBus'
import { IntradayFlow, IvSmile, JournalStats, StrategyLab } from './OptLab'
import { Gutter, MaxBtn } from './Layout'
import { ActivityTab, EvBlock, ExpiryTab, ParityTab, StoryTab, SurfaceTab, WallsTab, evCell, useInsight, type EvData, type EvPair } from './OptDeep'
import { setTip } from '../tipcore'

/** NIFTY / SENSEX options: OI map, chain, rule-based views, buy/sell ideas and a paper-trade journal. */

export type Idx = 'NIFTY' | 'SENSEX'
type Bias = 'Bullish' | 'Bearish' | 'Sideways'
type Num = number | null | undefined

export interface Opt {
  sym: string; ltp: Num; chg: Num; chgp: Num; oi: number; oich: number; poi: number; vol: number
  bid: Num; ask: Num; iv: Num; delta: Num; theta: Num; tag: string | null
}
export interface ChainRow { k: number; ce?: Opt | null; pe?: Opt | null }
export interface Metrics {
  step?: number; atm?: number; callOi?: number; putOi?: number; pcr?: Num; ceChg?: number; peChg?: number
  flow?: number; support?: Num; resistance?: Num; maxPain?: Num; atmIv?: Num; straddle?: Num
}
interface Factor { name: string; score: number; text: string }
interface View { score: number; max: number; limit?: number; bias: Bias; factors: Factor[] }
interface Combo { score: number; bias: Bias; trade: boolean; entry: number; parts: { name: string; w: number; v: number; text: string }[]; text: string }
export interface Leg { sym: string; strike: number; type: 'CE' | 'PE'; side: 'BUY' | 'SELL'; price: number }
export interface Sugg {
  action: 'BUY' | 'SELL' | null; legs?: Leg[]; entry?: number; sl?: number; target?: number
  slIdx?: Num; tgtIdx?: Num; lot?: Num; risk?: Num; reward?: Num; why: string
}
export interface Horizon { buy: Sugg; sell: Sugg; expiry: string | null }
export interface SeriesPt {
  i: number; spot: Num; score: Num; pscore: Num; pcr?: Num; flow?: Num; mp?: Num; sup?: Num; res?: Num; straddle?: Num; iv?: Num
}
export interface Trade {
  id: number; d: string; t: string; idx: string; horizon: string; side: string; bias: string; score: number
  expiry: string | null; legs: Leg[]; spot: number; entry: number; sl: number; target: number
  lot: Num; status: string; exit: Num; exit_t: string | null; pnl: Num; why: string; src?: string | null; note?: string | null
}
export interface Stats { trades: number; wins: number; winRate: Num; pnl: number; avg: Num }
export interface Journal { trades: Trade[]; all: Stats; by: Record<string, Stats>; open: number }
export interface OptData {
  idx: Idx; name: string; day: string | null; phase: string; updated: string | null; minute: number; asof: string
  note: string; spot: Num; pc: Num; pct: Num; open: Num; high: Num; low: Num; fut: Num; basis: Num
  vix: Num; vixPct: Num; atr: Num; lot: Num; expiry: string | null; daysLeft: Num; posExpiry: string | null
  metrics: Metrics; posMetrics: Metrics; chain: ChainRow[]; path: Num[]; series: SeriesPt[]
  views: { intraday: View | null; positional: View | null }
  combo?: Combo | null
  suggestions: { intraday?: Horizon; positional?: Horizon } | null
  trades: Trade[]
}

const ORANGE: RGB = [255, 154, 77]
const UND: Record<Idx, string> = { NIFTY: 'NSE:NIFTY50-INDEX', SENSEX: 'BSE:SENSEX-INDEX' }

/** any element with data-sym (a strike, an index) opens its chart: preview on hover, full chart on click */
const symAt = (e: React.SyntheticEvent): ChartTarget | null => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-sym]')
  return el?.dataset.sym ? { sym: el.dataset.sym, label: el.dataset.label || el.dataset.sym } : null
}
const chartEvents = {
  onMouseOver: (e: React.MouseEvent) => hoverChart(symAt(e), 300),
  onMouseLeave: () => hoverChart(null),
  onClick: (e: React.MouseEvent) => {
    const tg = symAt(e)
    if (tg) openChart(tg)
  },
}
const SESSION = 375

// ---- formatting ---------------------------------------------------------------------------------
const num = (v: Num, d = 2) =>
  v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })
const signed = (v: Num, d = 2) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${num(v, d)}`)
const rupees = (v: Num) => (v == null ? '—' : `₹${Math.round(v).toLocaleString('en-IN')}`)
const strike = (k: Num) => (k == null ? '—' : k.toLocaleString('en-IN', { maximumFractionDigits: 0 }))
function lakh(v: Num) {
  if (v == null) return '—'
  const a = Math.abs(v)
  const s = v < 0 ? '-' : ''
  if (a >= 1e7) return `${s}${(a / 1e7).toFixed(2)}Cr`
  if (a >= 1e5) return `${s}${(a / 1e5).toFixed(1)}L`
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(0)}K`
  return `${s}${a.toFixed(0)}`
}
const dayMon = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '—'
const minuteLabel = (i: number) => {
  const t = 9 * 60 + 15 + i
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}
const biasClass = (b?: Bias | string) => (b === 'Bullish' ? 'up' : b === 'Bearish' ? 'down' : 'flat')

/** what an option build-up means for the index: CE writing is bearish, PE writing bullish, and so on */
const TAGS: Record<string, [string, number, number]> = {
  'LONG BUILD-UP': ['LB', 1, -1],
  'SHORT BUILD-UP': ['SB', -1, 1],
  'SHORT COVERING': ['SC', 1, -1],
  'LONG UNWINDING': ['LU', -1, 1],
}

// ---- page -----------------------------------------------------------------------------------------
export default function Options({ fontsReady, tick }: { fontsReady: number; tick: number }) {
  const [idx, setIdx] = useState<Idx>(() => (localStorage.getItem('opt.idx') as Idx) || 'NIFTY')
  const [d, setD] = useState<OptData | null>(null)
  const [j, setJ] = useState<Journal | null>(null)
  const [error, setError] = useState('')
  const [tab, setTabState] = useState(() => localStorage.getItem('opt.tab') || 'oi')
  const setTab = (t: string) => {
    localStorage.setItem('opt.tab', t)
    setTabState(t)
  }

  useEffect(() => {
    localStorage.setItem('opt.idx', idx)
    let alive = true
    const get = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    const load = () =>
      Promise.all([get(`/api/options?idx=${idx}`), get('/api/journal')])
        .then(([a, b]) => {
          if (!alive) return
          setD(a as OptData)
          setJ(b as Journal)
          setError('')
        })
        .catch((e) => alive && setError(String(e.message || e)))
    load()
    const t = setInterval(load, 20_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [idx, tick])

  const [ev] = useInsight<EvData>(idx, 'ev', tick, 30_000)
  const data = d && d.idx === idx ? d : null
  const m = data?.metrics ?? {}
  const sg = data?.suggestions ?? {}

  return (
    <div className="opt">
      <div className="opt-top" data-tip-scope="opttop">
        <div className="seg" data-tip="opt.idx">
          {(['NIFTY', 'SENSEX'] as Idx[]).map((x) => (
            <button key={x} className={idx === x ? 'on' : ''} onClick={() => setIdx(x)}>{x}</button>
          ))}
        </div>
        {data && (
          <>
            <div className="opt-spot" data-sym={UND[idx]} data-label={data.name} title="" {...chartEvents}
                 data-tip="opt.spot" data-tip-now={spotNow(data)}>
              <b>{num(data.spot)}</b>
              <span className={(data.pct ?? 0) >= 0 ? 'up' : 'down'}>
                {signed(data.spot != null && data.pc != null ? data.spot - data.pc : null)} ({signed(data.pct)}%)
              </span>
            </div>
            <Stat k="FUTURES" v={num(data.fut)} s={data.basis != null ? `basis ${signed(data.basis, 0)}` : ''}
                  now={data.basis == null ? undefined : `futures ${signed(data.basis, 0)} pts vs spot · ${data.basis >= 0 ? 'a premium (normal cost of carry)' : 'a discount: heavy shorts, or a dividend is near'}`} />
            <Stat k="INDIA VIX" v={num(data.vix)} s={data.vixPct != null ? `${signed(data.vixPct)}%` : ''}
                  cls={(data.vixPct ?? 0) > 0 ? 'down' : 'up'}
                  now={data.vix == null ? undefined : `VIX ${num(data.vix)} ≈ ±${(data.vix / Math.sqrt(365)).toFixed(2)}% expected daily move · ${data.vix < 13 ? 'calm' : data.vix > 20 ? 'fearful' : 'normal'}${data.vixPct != null ? ` · ${data.vixPct > 0 ? 'rising' : 'falling'} today` : ''}`} />
            <Stat k="PCR (OI)" v={num(m.pcr)} cls={(m.pcr ?? 1) >= 1.2 ? 'up' : (m.pcr ?? 1) <= 0.8 ? 'down' : ''}
                  now={m.pcr == null ? undefined : `${num(m.pcr)} → ${m.pcr >= 1.2 ? 'puts heavy: writers expect support (bullish lean)' : m.pcr <= 0.8 ? 'calls heavy: writers expect resistance (bearish lean)' : 'balanced'}`} />
            <Stat k="MAX PAIN" v={strike(m.maxPain)}
                  now={m.maxPain == null || data.spot == null ? undefined : `${signed(m.maxPain - data.spot, 0)} pts from spot${data.daysLeft != null && data.daysLeft <= 1 ? ' · expiry is close: the pull is strongest now' : ''}`} />
            <Stat k="ATM IV" v={num(m.atmIv, 1)}
                  now={m.atmIv == null ? undefined : `${num(m.atmIv, 1)}% a year ≈ ±${(m.atmIv / Math.sqrt(365)).toFixed(2)}% a day${data.vix != null ? ` · ${m.atmIv > data.vix + 1 ? 'above' : m.atmIv < data.vix - 1 ? 'below' : 'in line with'} VIX` : ''}`} />
            <Stat k="STRADDLE" v={num(m.straddle)} s={m.straddle != null ? `±${(100 * m.straddle / (data.spot || 1)).toFixed(2)}%` : ''}
                  now={m.straddle == null || data.spot == null ? undefined : `market-implied expiry range ${strike(data.spot - m.straddle)} – ${strike(data.spot + m.straddle)}`} />
            <Stat k="EXPIRY" v={dayMon(data.expiry)}
                  s={data.daysLeft == null ? '' : data.daysLeft === 0 ? 'today' : `${data.daysLeft}d left`}
                  cls={data.daysLeft === 0 ? 'warn' : ''}
                  now={data.daysLeft == null ? undefined : `${data.daysLeft} day${data.daysLeft === 1 ? '' : 's'} left · time decay is ${data.daysLeft <= 1 ? 'very fast' : data.daysLeft <= 3 ? 'fast' : 'slow'}`} />
            <Stat k="LOT · ATR" v={`${data.lot ?? '—'} · ${num(data.atr, 0)}`}
                  now={data.lot != null && data.atr != null ? `1 lot over one average day's range ≈ ${rupees(data.lot * data.atr)} of index exposure` : undefined} />
          </>
        )}
        <div className="grow" />
        {data && (
          <span className="opt-asof" data-tip="opt.asof">
            {data.phase === 'open' ? <i className="live" /> : null}
            {data.phase === 'open' ? 'LIVE' : 'MARKET CLOSED'} · as of {data.asof}
            {data.updated ? ` · ${data.updated}` : ''}
          </span>
        )}
      </div>
      {(error || data?.note) && <div className="opt-note">{error ? `Cannot load options: ${error}` : data?.note}</div>}

      <div className="opt-body">
        <section className="opt-left">
          <div className="opt-tabs">
            {([['oi', 'OI MAP'], ['lab', 'STRATEGY'], ['iv', 'IV SMILE'], ['flow', 'INTRADAY'], ['expiry', 'EXPIRY'], ['activity', 'ACTIVITY'],
               ['parity', 'PARITY'], ['surface', 'SURFACE'], ['walls', 'WALLS'], ['story', 'STORY']] as const).map(([k, n]) => (
              <button key={k} className={tab === k ? 'on' : ''} data-tip={`opt.tab.${k}`} onClick={() => setTab(k)}>{n}</button>
            ))}
            <span className="grow" />
            <MaxBtn sel=".opt-left" />
          </div>
          <div className={`opt-map ${tab !== 'oi' ? 'lab-host' : ''}`}>
            {tab === 'expiry' ? <ExpiryTab idx={idx} tick={tick} />
              : tab === 'activity' ? <ActivityTab idx={idx} tick={tick} />
              : tab === 'parity' ? <ParityTab idx={idx} tick={tick} />
              : tab === 'surface' ? <SurfaceTab idx={idx} tick={tick} />
              : tab === 'walls' ? <WallsTab idx={idx} tick={tick} />
              : tab === 'story' ? <StoryTab idx={idx} tick={tick} go={setTab} />
              : !data || !data.chain.length ? <div className="rot-msg">{error ? '' : 'Loading the option chain…'}</div>
              : tab === 'lab' ? <StrategyLab key={`${data.idx}-${data.expiry}`} d={data} />
              : tab === 'iv' ? <IvSmile d={data} />
              : tab === 'flow' ? <IntradayFlow d={data} />
              : <OiMap d={data} fontsReady={fontsReady} />}
          </div>
          <Gutter k="opt-map" dir="y" panel="prev" unit="%" min={20} max={85} />
          <JournalPanel j={j} ev={ev?.trades} />
        </section>
        <Gutter k="opt-chain" dir="x" panel="next" sign={-1} min={300} max={900} />
        <section className="opanel opt-chain" data-tip-scope="chain">
          <div className="ohead">
            <h4 data-tip="chain.panel">OPTION CHAIN</h4>
            <span className="sub">{data ? `${data.name} · ${dayMon(data.expiry)} expiry` : ''}</span>
            <span className="grow" />
            <MaxBtn />
          </div>
          {data && <Chain d={data} />}
        </section>
        <Gutter k="opt-right" dir="x" panel="next" sign={-1} min={300} max={900} pair={{ k: 'opt-chain', min: 300, max: 900 }} />
        <section className="opt-right">
          <div className="osec">
            <ViewCard title="INTRADAY VIEW" sub={`till 15:15 · ${dayMon(sg.intraday?.expiry ?? data?.expiry ?? null)} expiry`}
                      v={data?.views.intraday ?? null} />
            <div className="ocards">
              <SuggCard title="BUY" sub="intraday" s={sg.intraday?.buy} ev={ev?.sugg?.intraday?.buy} />
              <SuggCard title="SELL" sub="intraday" s={sg.intraday?.sell} ev={ev?.sugg?.intraday?.sell} />
            </div>
          </div>
          <div className="osec">
            <ViewCard title="POSITIONAL VIEW" sub={`hold to ${dayMon(sg.positional?.expiry ?? data?.posExpiry ?? null)} expiry`}
                      v={data?.views.positional ?? null} />
            <div className="ocards">
              <SuggCard title="BUY" sub="positional" s={sg.positional?.buy} ev={ev?.sugg?.positional?.buy} />
              <SuggCard title="SELL" sub="positional" s={sg.positional?.sell} ev={ev?.sugg?.positional?.sell} />
            </div>
          </div>
          <ComboCard c={data?.combo ?? null} />
          <div className="opt-disclaimer">
            Rule-based signals from price, open interest, breadth and VIX — not a prediction and not advice.
            Every idea is paper-traded in the journal; check its record before risking money.
            SEBI found about 9 in 10 F&amp;O traders lose money. Selling options needs margin and has large risk.
          </div>
        </section>
      </div>
    </div>
  )
}

function spotNow(d: OptData) {
  const m = d.metrics || {}
  const bits = [`${d.name} ${num(d.spot)} (${signed(d.pct)}%)`]
  if (d.spot != null && m.resistance != null && m.support != null) bits.push(`between the put wall ${strike(m.support)} and the call wall ${strike(m.resistance)}`)
  if (d.spot != null && d.open != null) bits.push(`${signed(d.spot - d.open, 0)} pts from the open`)
  bits.push('hover for a quick chart, click for the full one')
  return bits.join(' · ')
}

function Stat({ k, v, s, cls, now }: { k: string; v: string; s?: string; cls?: string; now?: string }) {
  return (
    <div className="ostat" data-tip-now={now}>
      <small>{k}</small>
      <span>{v}{s ? <em className={cls}> {s}</em> : null}</span>
    </div>
  )
}

// ---- views & suggestions -------------------------------------------------------------------------
function ViewCard({ title, sub, v }: { title: string; sub: string; v: View | null }) {
  const lim = v ? v.limit ?? (v.max >= 10 ? 4 : 3) : 0
  return (
    <div className="opanel oview">
      <div className="ohead">
        <h4 data-tip={title.startsWith('INTRADAY') ? 'view.intraday' : 'view.positional'}
            data-tip-now={v ? `${v.bias.toUpperCase()} · score ${v.score > 0 ? '+' : ''}${v.score} of ±${v.max} · an idea needs ±${lim}` : undefined}>{title}</h4>
        <span className="sub">{sub}</span>
      </div>
      {!v ? (
        <div className="omuted">Waiting for data…</div>
      ) : (
        <>
          <div className="obias" data-tip="view.gauge"
               data-tip-now={`score ${v.score > 0 ? '+' : ''}${v.score}: ${Math.abs(v.score) >= lim ? `past the ±${lim} line, so an idea is shown` : `inside ±${lim}, so no trade`}`}>
            <b className={biasClass(v.bias)}>{v.bias.toUpperCase()}</b>
            <span>score {v.score > 0 ? '+' : ''}{v.score} of ±{v.max}</span>
            <div className="ogauge">
              <i className="mid" />
              <i className="neg" style={{ left: `${50 - 50 * (v.limit ?? (v.max >= 10 ? 4 : 3)) / v.max}%` }} />
              <i className="pos" style={{ left: `${50 + 50 * (v.limit ?? (v.max >= 10 ? 4 : 3)) / v.max}%` }} />
              <b className={biasClass(v.bias)} style={{ left: `${clamp(50 + (50 * v.score) / v.max, 0, 100)}%` }} />
            </div>
          </div>
          <ul className="ofactors">
            {v.factors.map((f) => (
              <li key={f.name} data-tip={`fac.${f.name}`} data-tip-now={`${f.score > 0 ? '+' : ''}${f.score} · ${f.text}`}>
                <span className={`pts ${f.score > 0 ? 'up' : f.score < 0 ? 'down' : ''}`}>
                  {f.score > 0 ? '+' : ''}{f.score}
                </span>
                <span className="fname">{f.name}</span>
                <span className="ftext">{f.text}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function ComboCard({ c }: { c: Combo | null }) {
  if (!c) return null
  return (
    <div className="opanel ocombo" data-tip-scope="combo">
      <div className="ohead">
        <h4 data-tip="combo" data-tip-now={`${c.bias.toUpperCase()} ${c.score > 0 ? '+' : ''}${c.score.toFixed(2)} · the AI paper trader acts beyond ±${c.entry}`}>COMBINED SCORE</h4>
        <span className="sub">rules + ML model + market drivers + news · "AI" paper trades at ±{c.entry}</span>
      </div>
      <div className="obias">
        <b className={biasClass(c.bias)}>{c.bias.toUpperCase()}</b>
        <span>{c.score > 0 ? '+' : ''}{c.score.toFixed(2)} of ±1</span>
        <div className="ogauge">
          <i className="mid" />
          <i style={{ left: `${50 - 50 * c.entry}%` }} /><i style={{ left: `${50 + 50 * c.entry}%` }} />
          <b className={biasClass(c.bias)} style={{ left: `${clamp(50 + 50 * c.score, 0, 100)}%` }} />
        </div>
      </div>
      <div className="ocparts">
        {c.parts.map((p) => (
          <div key={p.name} data-tip-now={`${p.v > 0 ? '+' : ''}${p.v.toFixed(2)} × weight ${Math.round(p.w * 100)}% · ${p.text}`}>
            <small>{p.name.toUpperCase()} {Math.round(p.w * 100)}%</small>
            <span className={p.v > 0 ? 'up' : p.v < 0 ? 'down' : 'flat'}>{p.v > 0 ? '+' : ''}{p.v.toFixed(2)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function SuggCard({ title, sub, s, ev }: { title: string; sub: string; s?: Sugg; ev?: EvPair }) {
  if (!s || !s.action || !s.legs?.length) {
    return (
      <div className="opanel osugg none" data-tip="sugg.none" data-tip-now={s?.why}>
        <div className="ohead"><h4>{title}</h4><span className="sub">{sub}</span></div>
        <div className="onotrade">NO TRADE</div>
        <p className="owhy">{s?.why ?? 'Waiting for data…'}</p>
      </div>
    )
  }
  const tone = s.legs.length > 1 ? 'acc' : s.legs[0].type === 'CE' ? (s.action === 'BUY' ? 'up' : 'down') : s.action === 'BUY' ? 'down' : 'up'
  return (
    <div className={`opanel osugg ${tone}`} data-tip-scope="sugg">
      <div className="ohead" data-tip={title === 'BUY' ? 'sugg.buy' : 'sugg.sell'}
           data-tip-now={`${s.legs.map((l) => `${l.side} ${strike(l.strike)} ${l.type} @ ${num(l.price)}`).join(' + ')}${s.risk != null && s.reward != null && s.risk > 0 ? ` · reward : risk ${(s.reward / s.risk).toFixed(2)}` : ''}`}>
        <h4>{title}</h4><span className="sub">{sub}</span>
      </div>
      <div className="olegs" {...chartEvents}>
        {s.legs.map((l) => (
          <div key={l.sym} data-sym={l.sym} data-label={`${strike(l.strike)} ${l.type}`}>
            <em>{l.side}</em> {strike(l.strike)} <b className={l.type === 'CE' ? 'up' : 'down'}>{l.type}</b>
            <span> @ {num(l.price)}</span>
          </div>
        ))}
      </div>
      <div className="olevels">
        <div><small>ENTRY</small><span>{num(s.entry)}</span></div>
        <div data-tip-now={s.entry != null && s.sl != null ? `${signed(s.sl - s.entry)} on the premium (${((100 * (s.sl - s.entry)) / (s.entry || 1)).toFixed(0)}%)` : undefined}><small>STOP</small><span className="down">{num(s.sl)}</span></div>
        <div data-tip-now={s.entry != null && s.target != null ? `${signed(s.target - s.entry)} on the premium (${((100 * (s.target - s.entry)) / (s.entry || 1)).toFixed(0)}%)` : undefined}><small>TARGET</small><span className="up">{num(s.target)}</span></div>
      </div>
      {s.slIdx != null && (
        <div className="oidx" data-tip="sugg.idx">index stop <b>{strike(s.slIdx)}</b> · target <b>{strike(s.tgtIdx)}</b></div>
      )}
      <div className="oidx" data-tip="sugg.lot">per lot ({s.lot ?? '—'}): risk <b className="down">{rupees(s.risk)}</b> · reward <b className="up">{rupees(s.reward)}</b></div>
      <EvBlock e={ev} side={s.action} />
      <p className="owhy" data-tip="sugg.why">{s.why}</p>
    </div>
  )
}

// ---- chain table ---------------------------------------------------------------------------------
function Chain({ d }: { d: OptData }) {
  const box = useRef<HTMLDivElement>(null)
  const spotRow = useRef<HTMLTableRowElement>(null)
  const shown = useRef('')
  const spot = d.spot ?? 0
  const m = d.metrics
  const maxOi = Math.max(1, ...d.chain.flatMap((r) => [r.ce?.oi ?? 0, r.pe?.oi ?? 0]))

  useEffect(() => {
    const key = `${d.idx}${d.expiry}`
    if (shown.current !== key && box.current && spotRow.current) {
      box.current.scrollTop = spotRow.current.offsetTop - box.current.clientHeight / 2
      shown.current = key
    }
  }, [d])

  const tag = (o: Opt | null | undefined, side: 1 | 2) => {
    if (!o?.tag || !TAGS[o.tag]) return null
    const [abbr, ce, pe] = TAGS[o.tag]
    const dir = side === 1 ? ce : pe
    return <i className={`otag ${dir > 0 ? 'up' : 'down'}`} data-tip={`chain.${side === 1 ? 'ce' : 'pe'}.${abbr}`}
              data-tip-now={`${o.tag.toLowerCase()}: OI ${o.oich >= 0 ? '+' : ''}${lakh(o.oich)} today, premium ${signed(o.chg, 1)} · ${dir > 0 ? 'bullish' : 'bearish'} for the index`}>{abbr}</i>
  }
  const bar = (o: Opt | null | undefined, c: string, right: boolean) => {
    const p = (100 * (o?.oi ?? 0)) / maxOi
    return { background: `linear-gradient(${right ? 'to left' : 'to right'}, ${c} ${p}%, transparent ${p}%)` }
  }
  const rows: ReactNode[] = []
  let spotDone = false
  for (const r of d.chain) {
    if (!spotDone && r.k > spot) {
      rows.push(
        <tr key="spot" className="spotrow" ref={spotRow} data-tip="chain.spot">
          <td colSpan={7}><span>{d.name} {num(spot)}</span></td>
        </tr>,
      )
      spotDone = true
    }
    const cls = [r.k === m.support ? 'sup' : '', r.k === m.resistance ? 'res' : '', r.k === m.maxPain ? 'mp' : ''].join(' ')
    const ce = r.ce?.sym ? { 'data-sym': r.ce.sym, 'data-label': `${d.name} ${strike(r.k)} CE` } : {}
    const pe = r.pe?.sym ? { 'data-sym': r.pe.sym, 'data-label': `${d.name} ${strike(r.k)} PE` } : {}
    const cell = (o: Opt | null | undefined, t: 'CE' | 'PE', what: 'chg' | 'oi' | 'px') => {
      if (!o) return {}
      const itm = t === 'CE' ? r.k < spot : r.k > spot
      const now = what === 'px'
        ? `${strike(r.k)} ${t} ${num(o.ltp)} (${signed(o.chg, 1)} today) · ${itm ? 'in the money' : 'out of the money'} · click for its chart`
        : what === 'oi'
          ? `${strike(r.k)} ${t} OI ${lakh(o.oi)}${o.poi ? ` (yesterday ${lakh(o.poi)})` : ''} · ${t === 'CE' ? 'call writers defend this level from above' : 'put writers defend this level from below'}`
          : `${strike(r.k)} ${t}: ${o.oich >= 0 ? '+' : ''}${lakh(o.oich)} contracts today${o.tag ? ` · ${o.tag.toLowerCase()}` : ''}`
      return { 'data-tip': `chain.${what}`, 'data-tip-now': now }
    }
    const role = [r.k === m.resistance ? 'CALL WALL (resistance)' : '', r.k === m.support ? 'PUT WALL (support)' : '', r.k === m.maxPain ? 'MAX PAIN' : '', r.k === m.atm ? 'at the money' : '']
      .filter(Boolean).join(' · ')
    const pcrK = r.ce?.oi && r.pe?.oi ? r.pe.oi / r.ce.oi : null
    rows.push(
      <tr key={r.k} className={cls}>
        <td className={`chg ${r.k < spot ? 'itm' : ''}`} {...ce} {...cell(r.ce, 'CE', 'chg')}>{tag(r.ce, 1)}<span className={(r.ce?.oich ?? 0) >= 0 ? '' : 'neg'}>{lakh(r.ce?.oich)}</span></td>
        <td className={`oi ${r.k < spot ? 'itm' : ''}`} style={bar(r.ce, 'rgba(255,61,110,0.28)', true)} {...ce} {...cell(r.ce, 'CE', 'oi')}>{lakh(r.ce?.oi)}</td>
        <td className={`px ${r.k < spot ? 'itm' : ''}`} {...ce} {...cell(r.ce, 'CE', 'px')}>{num(r.ce?.ltp)}<small className={(r.ce?.chg ?? 0) >= 0 ? 'up' : 'down'}>{signed(r.ce?.chg, 1)}</small></td>
        <td className="k" data-tip="chain.k"
            data-tip-now={`${strike(r.k)} · ${signed(r.k - spot, 0)} from spot${role ? ` · ${role}` : ''}${pcrK != null ? ` · put/call OI here ${pcrK.toFixed(2)}` : ''}`}>{strike(r.k)}</td>
        <td className={`px ${r.k > spot ? 'itm' : ''}`} {...pe} {...cell(r.pe, 'PE', 'px')}>{num(r.pe?.ltp)}<small className={(r.pe?.chg ?? 0) >= 0 ? 'up' : 'down'}>{signed(r.pe?.chg, 1)}</small></td>
        <td className={`oi ${r.k > spot ? 'itm' : ''}`} style={bar(r.pe, 'rgba(25,230,160,0.24)', false)} {...pe} {...cell(r.pe, 'PE', 'oi')}>{lakh(r.pe?.oi)}</td>
        <td className={`chg ${r.k > spot ? 'itm' : ''}`} {...pe} {...cell(r.pe, 'PE', 'chg')}><span className={(r.pe?.oich ?? 0) >= 0 ? '' : 'neg'}>{lakh(r.pe?.oich)}</span>{tag(r.pe, 2)}</td>
      </tr>,
    )
  }
  return (
    <div className="ochain" ref={box}>
      <table>
        <thead>
          <tr className="sides"><th colSpan={3} className="down">CALLS</th><th /><th colSpan={3} className="up">PUTS</th></tr>
          <tr><th>OI CHG</th><th>OI</th><th>LTP</th><th>STRIKE</th><th>LTP</th><th>OI</th><th>OI CHG</th></tr>
        </thead>
        <tbody {...chartEvents}>{rows}</tbody>
      </table>
    </div>
  )
}

// ---- journal -------------------------------------------------------------------------------------
function JournalPanel({ j, ev }: { j: Journal | null; ev?: Record<string, EvPair> }) {
  const [view, setViewState] = useState(() => localStorage.getItem('opt.jview') || 'trades')
  const setView = (v: string) => {
    localStorage.setItem('opt.jview', v)
    setViewState(v)
  }
  const chip = (name: string, s: Stats) => (
    <div className="jstat" key={name}>
      <small>{name.toUpperCase()}</small>
      <span>{s.trades} trades · {s.winRate == null ? '—' : `${s.winRate}% won`}</span>
      <b className={s.pnl >= 0 ? 'up' : 'down'}>{s.trades ? rupees(s.pnl) : '—'}</b>
    </div>
  )
  return (
    <div className="opanel opt-journal" data-tip-scope="journal">
      <div className="ohead">
        <h4 data-tip="journal" data-tip-now={j ? `${j.all.trades} closed · ${j.all.winRate == null ? 'no win rate yet' : `${j.all.winRate}% won`} · net ${rupees(j.all.pnl)} · ${j.open} open` : undefined}>PAPER-TRADE JOURNAL</h4>
        <span className="sub">every suggestion is logged and scored automatically · P&amp;L per 1 lot</span>
        <span className="grow" />
        <div className="seg jtabs">
          <button className={view === 'trades' ? 'on' : ''} data-tip="journal.trades" onClick={() => setView('trades')}>TRADES</button>
          <button className={view === 'stats' ? 'on' : ''} data-tip="journal.stats" onClick={() => setView('stats')}>STATS</button>
        </div>
        <MaxBtn />
      </div>
      {view === 'stats' ? <JournalStats j={j} /> : <>
      {j && (
        <div className="jstats">
          {chip('all closed', j.all)}
          {Object.entries(j.by).map(([k, s]) => chip(k, s))}
          <div className="jstat"><small>OPEN NOW</small><span>{j.open} trades</span></div>
        </div>
      )}
      <div className="jlist">
        <table>
          <thead>
            <tr><th>DATE</th><th>TIME</th><th>INDEX</th><th>TYPE</th><th>LEGS</th><th>ENTRY</th><th>STOP</th><th>TARGET</th><th>EXIT</th><th>STATUS</th><th>P&amp;L</th><th>EV NOW</th></tr>
          </thead>
          <tbody {...chartEvents}>
            {j?.trades.map((t) => (
              <tr key={t.id} data-tip="journal.row" data-tip-now={t.note ? `${t.why} · AI note: ${t.note}` : t.why}>
                <td>{dayMon(t.d)}</td>
                <td>{t.t}</td>
                <td>{t.idx}</td>
                <td>{t.src === 'AI' && <span className="jai" data-tip="journal.ai">AI</span>}<span className={t.side === 'BUY' ? 'jbuy' : 'jsell'}>{t.side}</span> {t.horizon}{t.note ? <span className="jnote" data-tip="journal.note" data-tip-now={t.note}> ✦</span> : null}</td>
                <td>{t.legs.map((l, n) => (
                  <span key={n}>{n ? ' + ' : ''}<span className="jleg" data-sym={l.sym} data-label={`${t.idx} ${strike(l.strike)} ${l.type}`}>{strike(l.strike)} {l.type}</span></span>
                ))}</td>
                <td>{num(t.entry)}</td>
                <td>{num(t.sl)}</td>
                <td>{num(t.target)}</td>
                <td>{num(t.exit)}</td>
                <td className={t.status === 'open' ? 'acc' : t.status === 'target' ? 'up' : t.status === 'stop-loss' ? 'down' : ''}>{t.status}</td>
                <td className={(t.pnl ?? 0) >= 0 ? 'up' : 'down'}>{t.pnl == null ? '—' : rupees(t.pnl)}</td>
                <td>{t.status === 'open' ? evCell(ev?.[String(t.id)]) : ''}</td>
              </tr>
            ))}
            {j && !j.trades.length && (
              <tr><td colSpan={12} className="omuted">No paper trades yet. Intraday ideas are logged after 3 minutes of a steady view (09:30–14:45); positional ones between 14:45 and 15:25.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      </>}
    </div>
  )
}

// ---- OI map canvas -------------------------------------------------------------------------------
function OiMap({ d, fontsReady }: { d: OptData; fontsReady: number }) {
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [mouse, setMouse] = useState<{ x: number; y: number } | null>(null)
  const geo = useRef<{
    rackL: number; rackR: number; cx: number; y0: number; y1: number; hi: number; lo: number; step: number
    xL: number; xT: number; xa: number; yr: number; emA: number | null; emB: number | null
    lines: { y: number; key: string; now: string }[]
  } | null>(null)

  useEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const { w, h } = size
    const spot = d.spot
    if (!w || !h || !cv.current || spot == null) return
    const ctx = prepCanvas(cv.current, w, h)
    const m = d.metrics || {}
    const step = m.step || 50
    const vals = d.path.filter((v): v is number => v != null)
    const em = m.straddle || 0

    // vertical range: today's path, the expected move and nearby OI walls, at least ±5 strikes
    let lo = Math.min(spot - 5 * step, spot - em, ...vals)
    let hi = Math.max(spot + 5 * step, spot + em, ...vals)
    for (const k of [m.support, m.resistance, m.maxPain]) {
      if (k != null && Math.abs(k - spot) <= 12 * step) {
        lo = Math.min(lo, k)
        hi = Math.max(hi, k)
      }
    }
    lo -= step * 0.7
    hi += step * 0.7
    // phones: a narrower rack, two header lines and fewer time labels, so the path keeps room
    const nar = w < 620
    const R = nar ? clamp(w * 0.44, 150, 260) : clamp(w * 0.33, 240, 400)
    const xL = nar ? 50 : 64
    const xT = w - R - (nar ? 10 : 18)
    const y0 = nar ? 50 : 34
    const y1 = h - 40
    const rackL = xT + (nar ? 10 : 18)
    const rackR = w - (nar ? 4 : 10)
    const Y = (p: number) => y0 + ((hi - p) / (hi - lo)) * (y1 - y0)
    const X = (i: number) => xL + (i / SESSION) * (xT - xL)
    const rowH = ((y1 - y0) * step) / (hi - lo)
    const up = (d.pct ?? 0) >= 0
    const tone = up ? BULL : BEAR
    const away = (p: number) => `${signed(p - spot, 0)} pts from spot`
    const oiAt = (k: Num, t: 'ce' | 'pe') => lakh(d.chain.find((r) => r.k === k)?.[t]?.oi)
    const tl: { y: number; key: string; now: string }[] = []
    const ln = (p: Num, key: string, now: string) => {
      if (p != null && p >= lo && p <= hi) tl.push({ y: Y(p), key, now })
    }
    ln(m.resistance, 'oim.callwall', `call wall ${strike(m.resistance)} · ${oiAt(m.resistance, 'ce')} calls open · ${m.resistance != null ? away(m.resistance) : ''}`)
    ln(m.support, 'oim.putwall', `put wall ${strike(m.support)} · ${oiAt(m.support, 'pe')} puts open · ${m.support != null ? away(m.support) : ''}`)
    ln(m.maxPain, 'oim.maxpain', `max pain ${strike(m.maxPain)} · ${m.maxPain != null ? away(m.maxPain) : ''}`)
    ln(d.open, 'oim.open', `open ${strike(d.open)} · ${d.open != null ? away(d.open) : ''}`)
    ln(d.pc, 'oim.pc', `previous close ${strike(d.pc)} · ${d.pc != null ? away(d.pc) : ''}`)
    const curI = Math.max(0, Math.min(SESSION, d.path.length - 1))
    geo.current = {
      rackL, rackR, cx: (rackL + rackR) / 2, y0, y1, hi, lo, step, xL, xT, xa: X(curI), yr: y1 + 24,
      emA: em > 0 ? Y(spot + em) : null, emB: em > 0 ? Y(spot - em) : null, lines: tl,
    }

    // title
    ctx.font = `700 12px ${FONT_LABEL}`
    ctx.fillStyle = MUTED
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const emText = em > 0 ? `▮ expected move to expiry ±${em.toFixed(0)}` : ''
    const fullTitle = `${d.name} · INTRADAY PATH WITH OPEN-INTEREST WALLS`
    const roomy = !nar && ctx.measureText(fullTitle).width + ctx.measureText(emText).width + 30 < xT - xL
    ctx.fillText(roomy ? fullTitle : `${d.name} · PATH + OI WALLS`, nar ? 8 : xL, 16, nar ? rackL - 14 : xT - xL)
    ctx.textAlign = 'center'
    const cx = (rackL + rackR) / 2
    const half = (rackR - rackL) / 2 - 4
    ctx.fillStyle = rgba(BEAR, 0.9)
    ctx.fillText(nar ? 'CALL OI' : 'CALL OI (resistance)', (rackL + cx - 30) / 2, 16, half)
    ctx.fillStyle = rgba(BULL, 0.9)
    ctx.fillText(nar ? 'PUT OI' : 'PUT OI (support)', (cx + 30 + rackR) / 2, 16, half)

    // strike grid + left price labels
    const every = Math.max(1, Math.ceil(18 / rowH))
    const k0 = Math.ceil(lo / step) * step
    ctx.font = `500 10.5px ${FONT_MONO}`
    ctx.textAlign = 'right'
    for (let k = k0; k <= hi; k += step) {
      const y = Y(k)
      ctx.strokeStyle = 'rgba(120,140,170,0.07)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(xL, Math.round(y) + 0.5)
      ctx.lineTo(xT, Math.round(y) + 0.5)
      ctx.stroke()
      if (Math.round(k / step) % every === 0) {
        ctx.fillStyle = MUTED
        ctx.fillText(strike(k), xL - 8, y)
      }
    }

    // time axis
    ctx.textAlign = 'center'
    ctx.font = `500 10.5px ${FONT_MONO}`
    let lastX = -Infinity
    for (const i of [0, 45, 105, 165, 225, 285, 345, 375]) {
      const x = X(i)
      if (x - lastX < 46) continue
      lastX = x
      ctx.strokeStyle = 'rgba(120,140,170,0.07)'
      ctx.beginPath()
      ctx.moveTo(Math.round(x) + 0.5, y0)
      ctx.lineTo(Math.round(x) + 0.5, y1)
      ctx.stroke()
      ctx.fillStyle = MUTED
      ctx.fillText(minuteLabel(i), x, y1 + 12)
    }

    const cur = Math.max(0, Math.min(SESSION, d.path.length - 1))

    // expected move to expiry (ATM straddle), from now to the close
    if (em > 0) {
      const xa = X(cur)
      const ya = Y(spot + em)
      const yb = Y(spot - em)
      ctx.fillStyle = rgba(ACCENT, 0.08)
      ctx.fillRect(xa, ya, xT - xa, yb - ya)
      ctx.strokeStyle = rgba(ACCENT, 0.55)
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(xa, ya)
      ctx.lineTo(xT, ya)
      ctx.moveTo(xa, yb)
      ctx.lineTo(xT, yb)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.font = `600 11px ${FONT_LABEL}`
      ctx.fillStyle = rgba(ACCENT, 0.95)
      ctx.textAlign = nar ? 'left' : 'right'
      if (nar) ctx.fillText(emText, 8, 34, w - 16)
      else ctx.fillText(emText, xT, 16)
    }

    // reference lines: open, previous close, max pain, walls (labels drawn last, see below)
    const marks: { p: number; c: string; text: string }[] = []
    const hline = (p: Num, c: string, dash: number[], text: string, width = 1) => {
      if (p == null || p < lo || p > hi) return
      const y = Math.round(Y(p)) + 0.5
      ctx.strokeStyle = c
      ctx.lineWidth = width
      ctx.setLineDash(dash)
      ctx.beginPath()
      ctx.moveTo(xL, y)
      ctx.lineTo(rackR, y)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.lineWidth = 1
      const same = marks.find((k) => k.p === p)
      if (same) same.text += `  ·  ${text}`
      else marks.push({ p, c, text })
    }
    hline(d.pc, 'rgba(125,133,144,0.55)', [2, 4], `PREV CLOSE ${strike(d.pc)}`)
    hline(d.open, 'rgba(230,237,243,0.35)', [6, 4], `OPEN ${strike(d.open)}`)
    hline(m.maxPain, rgba(ORANGE, 0.75), [2, 3], `MAX PAIN ${strike(m.maxPain)}`)
    hline(m.resistance, rgba(BEAR, 0.85), [7, 4], `CALL WALL ${strike(m.resistance)} · ${lakh(d.chain.find((r) => r.k === m.resistance)?.ce?.oi)}`, 1.4)
    hline(m.support, rgba(BULL, 0.85), [7, 4], `PUT WALL ${strike(m.support)} · ${lakh(d.chain.find((r) => r.k === m.support)?.pe?.oi)}`, 1.4)

    // spot path
    ctx.save()
    ctx.beginPath()
    let started = false
    d.path.forEach((v, i) => {
      if (v == null) return
      if (!started) ctx.moveTo(X(i), Y(v))
      else ctx.lineTo(X(i), Y(v))
      started = true
    })
    ctx.strokeStyle = TEXT
    ctx.lineWidth = 1.7
    ctx.shadowColor = rgba(tone, 0.9)
    ctx.shadowBlur = 8
    ctx.stroke()
    ctx.restore()
    const xs = X(cur)
    const ys = Y(spot)
    ctx.fillStyle = rgba(tone, 1)
    ctx.shadowColor = rgba(tone, 1)
    ctx.shadowBlur = 10
    ctx.beginPath()
    ctx.arc(xs, ys, 3.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.strokeStyle = rgba(tone, 0.5)
    ctx.setLineDash([2, 3])
    ctx.beginPath()
    ctx.moveTo(xs, Math.round(ys) + 0.5)
    ctx.lineTo(rackR, Math.round(ys) + 0.5)
    ctx.stroke()
    ctx.setLineDash([])
    // price tag on the right edge of the time area
    ctx.font = `700 11.5px ${FONT_MONO}`
    const tag = num(spot)
    const tw = ctx.measureText(tag).width + 12
    ctx.fillStyle = rgba(tone, 0.92)
    ctx.fillRect(xT - tw, ys - 9, tw, 18)
    ctx.fillStyle = '#04110c'
    ctx.textAlign = 'center'
    ctx.fillText(tag, xT - tw / 2, ys + 0.5)

    // line labels: boxed, top-down, at least 15 px apart
    ctx.font = `700 10.5px ${FONT_LABEL}`
    ctx.textAlign = 'left'
    let prevY = -Infinity
    for (const k of [...marks].sort((a, b) => b.p - a.p)) {
      const ly = Math.max(Y(k.p) - 8, prevY + 15)
      prevY = ly
      const room = xT - xL - 14
      const tw2 = Math.min(ctx.measureText(k.text).width, room) + 10
      ctx.fillStyle = 'rgba(5,10,20,0.82)'
      ctx.fillRect(xL + 2, ly - 7, tw2, 14)
      ctx.fillStyle = k.c
      ctx.fillText(k.text, xL + 7, ly, room)
    }

    // bias ribbon: intraday view score through the day
    const yr = y1 + 24
    ctx.font = `700 10px ${FONT_LABEL}`
    ctx.fillStyle = MUTED
    ctx.textAlign = 'right'
    ctx.fillText('VIEW', xL - 8, yr + 4)
    ctx.fillStyle = 'rgba(255,255,255,0.04)'
    ctx.fillRect(xL, yr, xT - xL, 8)
    const sw = (xT - xL) / SESSION
    for (const p of d.series) {
      if (p.score == null) continue
      const v = clamp(p.score / 10, -1, 1)
      ctx.fillStyle = Math.abs(p.score) < 4 ? `rgba(125,133,144,${0.25 + Math.abs(v)})` : rgba(v > 0 ? BULL : BEAR, 0.45 + 0.55 * Math.abs(v))
      ctx.fillRect(X(p.i), yr, Math.max(1, sw + 0.5), 8)
    }

    // OI butterfly rack
    const LW = 30
    const barMax = (rackR - rackL) / 2 - LW - 4
    const visible = d.chain.filter((r) => r.k >= lo && r.k <= hi)
    const maxOi = Math.max(1, ...visible.flatMap((r) => [r.ce?.oi ?? 0, r.ce?.poi ?? 0, r.pe?.oi ?? 0, r.pe?.poi ?? 0]))
    const th = clamp(rowH * 0.56, 3, 13)
    const drawBar = (o: Opt | null | undefined, c: RGB, dir: -1 | 1, y: number) => {
      if (!o) return
      const x0 = dir < 0 ? cx - LW : cx + LW
      const L = (v: number) => (barMax * v) / maxOi
      const base = Math.min(o.oi, o.poi || o.oi)
      ctx.fillStyle = rgba(c, 0.5)
      ctx.fillRect(dir < 0 ? x0 - L(base) : x0, y - th / 2, L(base), th)
      if (o.oi > (o.poi || o.oi)) {
        // fresh positions today
        ctx.fillStyle = rgba(c, 1)
        ctx.shadowColor = rgba(c, 0.8)
        ctx.shadowBlur = 6
        const a = L(o.poi || 0)
        const b = L(o.oi)
        ctx.fillRect(dir < 0 ? x0 - b : x0 + a, y - th / 2, b - a, th)
        ctx.shadowBlur = 0
      } else if (o.poi > o.oi) {
        // positions closed today
        const a = L(o.oi)
        const b = L(o.poi)
        ctx.strokeStyle = rgba(c, 0.75)
        ctx.setLineDash([2, 2])
        ctx.strokeRect((dir < 0 ? x0 - b : x0 + a) + 0.5, y - th / 2 + 0.5, b - a - 1, th - 1)
        ctx.setLineDash([])
      }
    }
    ctx.textAlign = 'center'
    for (const r of visible) {
      const y = Y(r.k)
      drawBar(r.ce, BEAR, -1, y)
      drawBar(r.pe, BULL, 1, y)
      const isS = r.k === m.support
      const isR = r.k === m.resistance
      const isA = r.k === m.atm
      if (isS || isR || isA || Math.round(r.k / step) % every === 0) {
        ctx.font = `${isS || isR || isA ? 700 : 500} 10.5px ${FONT_MONO}`
        ctx.fillStyle = isS ? rgba(BULL, 1) : isR ? rgba(BEAR, 1) : isA ? TEXT : MUTED
        ctx.fillText(strike(r.k), cx, y + 0.5)
      }
      if (r.k === m.maxPain) {
        ctx.fillStyle = rgba(ORANGE, 0.95)
        ctx.beginPath()
        ctx.moveTo(cx - LW + 2, y)
        ctx.lineTo(cx - LW + 7, y - 4)
        ctx.lineTo(cx - LW + 7, y + 4)
        ctx.fill()
      }
    }
    // legend
    ctx.font = `600 10px ${FONT_LABEL}`
    ctx.fillStyle = MUTED
    ctx.textAlign = 'center'
    ctx.fillText(nar ? 'bright new · dashed closed · ◀ max pain' : 'bright = new positions today · dashed = closed today · ◀ max pain', cx, y1 + 24, rackR - rackL)

    // hover
    if (mouse) {
      const { x, y } = mouse
      if (x >= xL && x <= xT && y >= y0 && y <= y1) {
        const i = clamp(Math.round(((x - xL) / (xT - xL)) * SESSION), 0, SESSION)
        const p = d.path[i]
        const sp = d.series.find((s) => s.i === i)
        ctx.strokeStyle = 'rgba(230,237,243,0.25)'
        ctx.beginPath()
        ctx.moveTo(Math.round(X(i)) + 0.5, y0)
        ctx.lineTo(Math.round(X(i)) + 0.5, y1)
        ctx.stroke()
        const lines = [`${minuteLabel(i)}  ${p == null ? '—' : num(p)}`]
        if (p != null && d.open != null) lines.push(`from open ${signed(p - d.open, 1)}`)
        if (sp?.score != null) lines.push(`intraday view ${sp.score > 0 ? '+' : ''}${sp.score}`)
        tip(ctx, x, y, lines, w)
      } else if (x >= rackL && x <= rackR && y >= y0 && y <= y1) {
        const k = Math.round((hi - ((y - y0) / (y1 - y0)) * (hi - lo)) / step) * step
        const r = d.chain.find((c) => c.k === k)
        if (r) {
          const yk = Math.round(Y(k)) + 0.5
          ctx.strokeStyle = 'rgba(230,237,243,0.3)'
          ctx.beginPath()
          ctx.moveTo(rackL, yk)
          ctx.lineTo(rackR, yk)
          ctx.stroke()
          const line = (t: string, o?: Opt | null) =>
            o ? `${t} ${num(o.ltp)}  OI ${lakh(o.oi)} (${o.oich >= 0 ? '+' : ''}${lakh(o.oich)})${o.tag ? `  ${o.tag.toLowerCase()}` : ''}` : `${t} —`
          tip(ctx, x, y, [`STRIKE ${strike(k)}`, line('CE', r.ce), line('PE', r.pe), `click for the ${x < cx ? 'CE' : 'PE'} chart`], w)
        }
      }
    }
  }, [d, size, mouse, fontsReady])

  // the hover explanation for this point of the map
  const explainOi = (el: HTMLCanvasElement, x: number, y: number) => {
    const g = geo.current
    const m = d.metrics || {}
    if (!g || d.spot == null) return setTip(el, null)
    if (x >= g.rackL && x <= g.rackR && y >= g.y0 && y <= g.y1) {
      const k = Math.round((g.hi - ((y - g.y0) / (g.y1 - g.y0)) * (g.hi - g.lo)) / g.step) * g.step
      const r = d.chain.find((c) => c.k === k)
      const o = x < g.cx ? r?.ce : r?.pe
      const t = x < g.cx ? 'CE' : 'PE'
      return setTip(el, 'oim.rack', o
        ? `${strike(k)} ${t}: OI ${lakh(o.oi)}, ${o.oich >= 0 ? '+' : ''}${lakh(o.oich)} today${o.tag ? ` (${o.tag.toLowerCase()})` : ''}${k === m.resistance ? ' · the call wall' : k === m.support ? ' · the put wall' : ''} · click for its chart`
        : undefined)
    }
    if (x >= g.xL && x <= g.xT && y >= g.yr - 4 && y <= g.yr + 12) {
      const i = clamp(Math.round(((x - g.xL) / (g.xT - g.xL)) * SESSION), 0, SESSION)
      const sp = d.series.find((s) => s.i === i)
      return setTip(el, 'oim.ribbon', sp?.score != null ? `${minuteLabel(i)}: intraday view ${sp.score > 0 ? '+' : ''}${sp.score}${Math.abs(sp.score) >= 4 ? ' (an idea was live)' : ' (no trade)'}` : minuteLabel(i))
    }
    if (x >= g.xL - 60 && x <= g.rackR && y >= g.y0 && y <= g.y1) {
      let best: { y: number; key: string; now: string } | null = null
      for (const l of g.lines) if (Math.abs(l.y - y) <= 5 && (!best || Math.abs(l.y - y) < Math.abs(best.y - y))) best = l
      if (best) return setTip(el, best.key, best.now)
      if (g.emA != null && g.emB != null && x >= g.xa && x <= g.xT && y >= g.emA - 4 && y <= g.emB + 4) {
        const em = m.straddle ?? 0
        return setTip(el, 'oim.em', `±${em.toFixed(0)} pts: ${strike(d.spot - em)} – ${strike(d.spot + em)} by expiry`)
      }
      if (x < g.xL) return setTip(el, 'oim.path', 'strike prices of the index')
      const i = clamp(Math.round(((x - g.xL) / (g.xT - g.xL)) * SESSION), 0, SESSION)
      const p = d.path[i]
      return setTip(el, 'oim.path', p == null ? minuteLabel(i) : `${minuteLabel(i)} ${num(p)}${d.open != null ? ` · ${signed(p - d.open, 0)} from the open` : ''}`)
    }
    setTip(el, null)
  }

  return (
    <div ref={wrap} style={{ position: 'absolute', inset: 0 }}>
      <canvas
        ref={cv}
        onMouseMove={(e) => {
          const b = e.currentTarget.getBoundingClientRect()
          const p = { x: e.clientX - b.left, y: e.clientY - b.top }
          const g = geo.current
          e.currentTarget.style.cursor = g && p.x >= g.rackL && p.x <= g.rackR && p.y >= g.y0 && p.y <= g.y1 ? 'pointer' : 'default'
          setMouse(p)
          explainOi(e.currentTarget, p.x, p.y)
        }}
        onClick={(e) => {
          const g = geo.current
          if (!g) return
          const b = e.currentTarget.getBoundingClientRect()
          const x = e.clientX - b.left
          const y = e.clientY - b.top
          if (x < g.rackL || x > g.rackR || y < g.y0 || y > g.y1) return
          const k = Math.round((g.hi - ((y - g.y0) / (g.y1 - g.y0)) * (g.hi - g.lo)) / g.step) * g.step
          const typ = x < g.cx ? 'CE' : 'PE'
          const o = d.chain.find((c) => c.k === k)?.[typ === 'CE' ? 'ce' : 'pe']
          if (o?.sym) openChart({ sym: o.sym, label: `${d.name} ${strike(k)} ${typ}` })
        }}
        onMouseLeave={() => setMouse(null)}
      />
    </div>
  )
}

function tip(ctx: CanvasRenderingContext2D, x: number, y: number, lines: string[], w: number) {
  ctx.font = `500 11px ${FONT_MONO}`
  const tw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16
  const th = lines.length * 16 + 8
  const bx = x + 14 + tw > w ? x - 14 - tw : x + 14
  const by = Math.max(4, y - th - 8)
  ctx.fillStyle = 'rgba(8,13,22,0.94)'
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'
  ctx.fillRect(bx, by, tw, th)
  ctx.strokeRect(bx + 0.5, by + 0.5, tw - 1, th - 1)
  ctx.fillStyle = TEXT
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  lines.forEach((l, n) => ctx.fillText(l, bx + 8, by + 12 + n * 16))
}

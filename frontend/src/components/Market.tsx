import { useEffect, useMemo, useState } from 'react'
import { clamp } from '../utils'
import { hoverChart, openChart } from '../chartBus'
import { Gutter } from './Layout'
import { ImpactBadge, MovedPanel, NewsImpactPanel, StudiesPanel, useNewsImpact, type NewsImpactItem } from './MarketDeep'

/** Market page: market bias from global/flow/news drivers, the ML model, Claude's brief, news, flows, events. */

type Num = number | null | undefined
interface Driver { key: string; label: string; w: number; s: number; value: string; note: string }
interface Bias { score: Num; label: string; coverage: number; eventRisk?: string[] }
interface GItem { sym: string; label: string; unit: '%' | 'bp'; price?: number; prev?: Num; chg?: Num; pct?: Num; t?: number; spark?: number[] }
interface Src { ok: boolean; at: string; error: string | null; lastOk?: string; feeds?: string }
interface FlowDay { date: string; fii?: Num; dii?: Num; fiiBuy?: Num; fiiSell?: Num; diiBuy?: Num; diiSell?: Num }
interface Pos { futNet: number; longPct: Num; callNet: number; putNet: number }
interface PartDay { date: string; FII: Pos; DII: Pos; Pro: Pos; Client: Pos }
interface Ev { date: string; time?: string; title: string; country?: string; impact?: string; forecast?: string | null; previous?: string | null }
interface IdxQ { spot: Num; pc: Num; pct: Num; vix: Num; vixPct: Num; pcr: Num; maxPain: Num; expiry: string | null }
interface MarketData {
  now: string; phase: string; global: { group: string; items: GItem[] }[]
  gift: { price: number; chg: Num; pct: Num; expiry: string; t: string; impliedPts?: Num } | null
  indices: Record<string, IdxQ>; fiidii: FlowDay[]; participants: PartDay[]
  drivers: Driver[]; bias: Bias; events: Ev[]; newsMood: { n: number; avg: Num; ai: number }
  sources: Record<string, Src>; yahoo: boolean
}
interface AiTag { impact: number; scope: string; category: string; symbols: string[]; sector: string; why: string; skipped?: boolean }
interface News { id: string; ts: number; src: string; title: string; link: string; cat: string; syms: string[]; scope: string; sent: number; ai: AiTag | null }
interface NewsData { items: News[]; categories: Record<string, number>; total: number }
interface Oos { n: number; from: string; to: string; accuracy: number; baseline: number; baseUp: number; auc: Num; brier: number; brierBase: number; confident: number; confidentAcc: Num; edge: boolean }
interface Hz { h: number; p?: number; asof?: string; oos?: Oos; drivers?: { f: string; label: string; push: number }[]; error?: string }
interface ModelData { at?: string; indices?: Record<string, { lastClose: number; lastDate: string; usClosed: boolean; h1: Hz; h5: Hz }>; error: string | null; busy: boolean }
interface Brief {
  kind: string; name: string; at: string; model: string; headline: string; stance: string; confidence: string
  drivers: string[]; levels: { index: string; support: string; resistance: string; note: string }[]
  focus: string[]; risks: string[]; alignment: string; plan: string[]
}
interface AiData {
  status: { state: string; enabled: boolean; model: string; newsModel: string; spentToday: number; calls: number; budget: number; error: string | null }
  brief: Brief | null; history: { key: string; name: string; at: string; headline: string }[]
}

const num = (v: Num, d = 2) => (v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }))
const signed = (v: Num, d = 2) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${num(v, d)}`)
const cr = (v: Num) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}₹${Math.abs(Math.round(v)).toLocaleString('en-IN')} cr`)
const k = (v: Num) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${(Math.abs(v) / 1000).toFixed(0)}K`)
const cls = (v: Num, flip = false) => (v == null || v === 0 ? 'flat' : (v > 0) !== flip ? 'up' : 'down')
const dayMon = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
const ago = (ts: number) => {
  const m = Math.round((Date.now() / 1000 - ts) / 60)
  return m < 60 ? `${Math.max(m, 0)}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}
const get = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))

export type Bus = { market: number; news: number; model: number; ai: number }

export default function Market({ bus }: { bus: Bus }) {
  const [d, setD] = useState<MarketData | null>(null)
  const [news, setNews] = useState<NewsData | null>(null)
  const [model, setModel] = useState<ModelData | null>(null)
  const [ai, setAi] = useState<AiData | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<string>(() => localStorage.getItem('mkt.news') || 'all')
  const [mtab, setMtabState] = useState<string>(() => localStorage.getItem('mkt.tab') || 'drivers')
  const setMtab = (t: string) => { localStorage.setItem('mkt.tab', t); setMtabState(t) }
  const impact = useNewsImpact(bus.news)
  const impactMap = useMemo(() => new Map((impact?.items ?? []).map((x) => [x.id, x])), [impact])

  useEffect(() => {
    let alive = true
    const load = () => get('/api/market').then((x) => { if (alive) { setD(x); setError('') } }).catch((e) => alive && setError(String(e.message || e)))
    load()
    const t = setInterval(load, 30_000)
    return () => { alive = false; clearInterval(t) }
  }, [bus.market])
  useEffect(() => {
    let alive = true
    const load = () => get('/api/news?hours=48').then((x) => alive && setNews(x)).catch(() => {})
    load()
    const t = setInterval(load, 60_000)
    return () => { alive = false; clearInterval(t) }
  }, [bus.news])
  useEffect(() => {
    let alive = true
    get('/api/model').then((x) => alive && setModel(x)).catch(() => {})
    const t = setInterval(() => get('/api/model').then((x) => alive && setModel(x)).catch(() => {}), 120_000)
    return () => { alive = false; clearInterval(t) }
  }, [bus.model])
  useEffect(() => {
    let alive = true
    const load = () => get('/api/ai').then((x) => alive && setAi(x)).catch(() => {})
    load()
    const t = setInterval(load, 60_000)
    return () => { alive = false; clearInterval(t) }
  }, [bus.ai, bus.news])

  const nifty = d?.indices?.NIFTY
  const sensex = d?.indices?.SENSEX
  const lastFlow = d?.fiidii?.length ? d.fiidii[d.fiidii.length - 1] : null

  return (
    <div className="mkt">
      <div className="opt-top" data-tip-scope="mkttop">
        <h3 className="mkt-title">MARKET</h3>
        {nifty && <IdxChip name="NIFTY" q={nifty} />}
        {sensex && <IdxChip name="SENSEX" q={sensex} />}
        {d?.gift && (
          <div className="ostat" data-tip-now={`near-month future (${d.gift.expiry}), updated ${d.gift.t}${d.gift.impliedPts != null ? ` · points to a ${d.gift.impliedPts >= 0 ? 'higher' : 'lower'} NIFTY open by about ${Math.abs(Math.round(d.gift.impliedPts))} pts` : ''}`}>
            <small>GIFT NIFTY</small>
            <span>{num(d.gift.price, 1)}<em className={cls(d.gift.pct)}> {signed(d.gift.pct)}%{d.gift.impliedPts != null ? ` ≈ ${signed(d.gift.impliedPts, 0)} pts` : ''}</em></span>
          </div>
        )}
        {nifty?.vix != null && (
          <div className="ostat" data-tip-now={`VIX ${num(nifty.vix)} ≈ ±${(nifty.vix / Math.sqrt(365)).toFixed(2)}% expected daily move · ${nifty.vix < 13 ? 'calm' : nifty.vix > 20 ? 'fearful' : 'normal'}`}><small>INDIA VIX</small><span>{num(nifty.vix)}<em className={cls(nifty.vixPct, true)}> {signed(nifty.vixPct, 1)}%</em></span></div>
        )}
        {lastFlow && (
          <div className="ostat" data-tip-now={`cash market on ${lastFlow.date}: FII ${cr(lastFlow.fii)}, DII ${cr(lastFlow.dii)} crore · net ${cr((lastFlow.fii ?? 0) + (lastFlow.dii ?? 0))}`}>
            <small>FII · DII ({new Date(`${lastFlow.date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })})</small>
            <span><b className={cls(lastFlow.fii)}>{cr(lastFlow.fii)}</b> · <b className={cls(lastFlow.dii)}>{cr(lastFlow.dii)}</b></span>
          </div>
        )}
        <div className="grow" />
        {ai && <AiChip a={ai} />}
        {d && <span className="opt-asof" data-tip="mkt.time">{d.phase === 'open' ? <i className="live" /> : null}{new Date(d.now).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} IST</span>}
      </div>
      {error && <div className="opt-note">Cannot load market data: {error}</div>}

      <div className="mkt-body">
        <section className="mkt-col">
          <BiasPanel d={d} />
          <ModelPanel m={model} />
          <AiTraderPanel tick={bus.market} />
        </section>
        <Gutter k="mkt-l" dir="x" panel="prev" min={300} max={760} />
        <section className="mkt-col mid">
          <div className="opt-tabs mkt-tabs">
            {([['drivers', 'GLOBAL · FLOWS · EVENTS'], ['moved', 'WHAT MOVED'], ['studies', 'EVENT STUDIES'], ['news', 'NEWS IMPACT']] as const).map(([k, n]) => (
              <button key={k} className={mtab === k ? 'on' : ''} data-tip={`mkt.tab.${k}`} onClick={() => setMtab(k)}>{n}</button>
            ))}
          </div>
          {mtab === 'moved' ? <MovedPanel tick={bus.market} />
            : mtab === 'studies' ? <StudiesPanel tick={bus.model} />
            : mtab === 'news' ? <NewsImpactPanel d={impact} />
            : <>
              <GlobalPanel d={d} />
              <div className="mkt-row">
                <FlowsPanel d={d} />
                <EventsPanel d={d} />
              </div>
            </>}
        </section>
        <Gutter k="mkt-r" dir="x" panel="next" sign={-1} min={320} max={900} />
        <section className="mkt-col">
          <BriefPanel a={ai} onDone={(b) => setAi((x) => (x ? { ...x, brief: b } : x))} />
          <NewsPanel n={news} moves={impactMap} filter={filter} setFilter={(f) => { localStorage.setItem('mkt.news', f); setFilter(f) }} />
        </section>
      </div>
      <div className="opt-disclaimer mkt-disc">
        Context, not predictions: drivers are rule-based and the ML model's tested accuracy is shown next to every
        probability. Real trading is off; ideas are paper-traded. Sources: Fyers, NSE, NSE IX, Yahoo Finance
        (personal, low-frequency use), news sites' RSS (headlines and links only). SEBI found about 9 in 10 F&amp;O traders lose money.
      </div>
    </div>
  )
}

// ---- top chips ------------------------------------------------------------------------------------
const IDX_SYM: Record<string, string> = { NIFTY: 'NSE:NIFTY50-INDEX', SENSEX: 'BSE:SENSEX-INDEX' }

function IdxChip({ name, q }: { name: string; q: IdxQ }) {
  const t = { sym: IDX_SYM[name], label: name, note: `VIX ${num(q.vix)} · PCR ${num(q.pcr)} · max pain ${num(q.maxPain, 0)}` }
  return (
    <div className="ostat mchart" onMouseEnter={() => hoverChart(t, 250)} onMouseLeave={() => hoverChart(null)}
         onClick={() => openChart(t)} data-tip="mkt.idx" data-tip-now={`${name} ${num(q.spot)} (${signed(q.pct)}%) · ${t.note}`}>
      <small>{name}</small>
      <span>{num(q.spot)}<em className={cls(q.pct)}> {signed(q.pct)}%</em></span>
    </div>
  )
}

function AiChip({ a }: { a: AiData }) {
  const s = a.status
  const label = s.state === 'ready' ? 'AI ON' : s.state === 'no-key' ? 'AI: ADD KEY' : s.state === 'budget' ? 'AI: BUDGET HIT' : s.state === 'off' ? 'AI OFF' : 'AI ERROR'
  return (
    <div className={`ostat aichip ${s.state}`} data-tip="ai.chip" data-tip-now={s.error || `${s.model} · news: ${s.newsModel} · $${s.spentToday.toFixed(2)} of $${s.budget.toFixed(2)} used today`}>
      <small>{label}</small>
      <span>${s.spentToday.toFixed(2)}<em> of ${s.budget.toFixed(2)} today · {s.calls} calls</em></span>
    </div>
  )
}

// ---- bias & drivers ---------------------------------------------------------------------------------
function BiasPanel({ d }: { d: MarketData | null }) {
  const b = d?.bias
  const score = b?.score ?? 0
  const c = score >= 15 ? 'up' : score <= -15 ? 'down' : 'flat'
  const drivers = useMemo(() => [...(d?.drivers ?? [])].sort((x, y) => Math.abs(y.s * y.w) - Math.abs(x.s * x.w)), [d])
  return (
    <div className="opanel">
      <div className="ohead"><h4 data-tip="mkt.bias" data-tip-now={b?.score != null ? `${b.label} ${score > 0 ? '+' : ''}${score} of ±100 from ${b.coverage} inputs` : undefined}>MARKET BIAS</h4><span className="sub">weighted pushes on Indian stocks · {b?.coverage ?? 0} inputs</span></div>
      {!b || b.score == null ? <div className="omuted">Collecting data…</div> : (
        <>
          <div className="obias" data-tip="mkt.bias" data-tip-now={`${score > 0 ? '+' : ''}${score}: ${Math.abs(score) >= 15 ? `beyond ±15, so ${score > 0 ? 'bullish' : 'bearish'}` : 'inside ±15, so neutral'}`}>
            <b className={c}>{b.label.toUpperCase()}</b>
            <span>{score > 0 ? '+' : ''}{score} of ±100</span>
            <div className="ogauge">
              <i className="mid" />
              <i style={{ left: '35%' }} /><i style={{ left: '65%' }} />
              <b className={c} style={{ left: `${clamp(50 + score / 2, 0, 100)}%` }} />
            </div>
          </div>
          {!!b.eventRisk?.length && <div className="mkt-risk" data-tip="mkt.risk">Event risk: {b.eventRisk.slice(0, 3).join(' · ')}</div>}
          <ul className="mdrivers">
            {drivers.map((x) => (
              <li key={x.key} data-tip={`drv.${x.key}`} data-tip-now={`${x.value}${x.note ? ` · ${x.note}` : ''} · push ${x.s > 0 ? '+' : ''}${x.s.toFixed(2)} × weight ${x.w}`}>
                <span className="mbar"><i className={x.s >= 0 ? 'pos' : 'neg'} style={{ width: `${Math.abs(x.s) * 50}%` }} /></span>
                <span className="fname">{x.label}</span>
                <span className={`mval ${cls(x.s)}`}>{x.value}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

// ---- ML model ---------------------------------------------------------------------------------------
function ModelPanel({ m }: { m: ModelData | null }) {
  const [busy, setBusy] = useState(false)
  const retrain = () => { setBusy(true); fetch('/api/model/refresh', { method: 'POST' }).finally(() => setTimeout(() => setBusy(false), 4000)) }
  return (
    <div className="opanel">
      <div className="ohead">
        <h4 data-tip="mkt.model">ML MODEL</h4>
        <span className="sub">logistic regression · 5 yrs daily data · trained on this PC</span>
        <div className="grow" />
        <button className="chipbtn owner-only" data-tip="mm.retrain" disabled={busy || m?.busy} onClick={retrain}>{busy || m?.busy ? 'Training…' : 'Retrain'}</button>
      </div>
      {!m?.indices ? <div className="omuted">{m?.error ? `Model not ready: ${m.error}` : 'Training on first start (about 20 seconds)…'}</div> : (
        <div className="mmodel">
          {Object.entries(m.indices).map(([name, v]) => (
            <div key={name} className="mm-idx">
              <div className="mm-name">{name} <span>after {v.lastDate}{v.usClosed ? '' : ' · US close pending'}</span></div>
              {(['h1', 'h5'] as const).map((h) => <Prob key={h} hz={v[h]} label={h === 'h1' ? 'next session' : 'over 5 sessions'} />)}
            </div>
          ))}
          <div className="mm-foot">
            Tested walk-forward: re-trained monthly on past data only, scored on the next month. "Edge" needs AUC ≥ 0.55 and
            accuracy above always guessing the more common outcome. {m.at ? `Updated ${m.at.replace('T', ' ')}.` : ''}
          </div>
        </div>
      )}
    </div>
  )
}

function Prob({ hz, label }: { hz: Hz; label: string }) {
  if (hz?.p == null || !hz.oos) return <div className="omuted">{hz?.error ?? '—'}</div>
  const p = Math.round(hz.p * 100)
  const o = hz.oos
  return (
    <div className={`mm-row ${o.edge ? '' : 'noedge'}`} data-tip="mm.row"
         data-tip-now={`${p}% up ${label} · ${o.edge ? 'has a tested edge' : 'no tested edge: treat as a coin flip'}${hz.drivers?.length ? ` · biggest pushes: ${hz.drivers.slice(0, 4).map((x) => `${x.label} ${x.push > 0 ? '+' : ''}${x.push.toFixed(2)}`).join(', ')}` : ''}`}>
      <span className="mm-h">P(up) {label}</span>
      <b className={p >= 55 ? 'up' : p <= 45 ? 'down' : 'flat'}>{p}%</b>
      <span className="mm-bar"><i style={{ left: `${p}%` }} /></span>
      <span className="mm-oos">
        tested {(o.accuracy * 100).toFixed(1)}% vs {(o.baseline * 100).toFixed(1)}% · AUC {o.auc?.toFixed(2) ?? '—'}
        <em className={o.edge ? 'up' : 'warn'}>{o.edge ? ' edge' : ' no edge'}</em>
      </span>
    </div>
  )
}

// ---- combined score & AI paper trades -----------------------------------------------------------------
interface Part { name: string; w: number; v: number; text: string }
interface Combo { score: number; bias: string; trade: boolean; entry: number; parts: Part[]; text: string }
interface JTrade { id: number; d: string; t: string; idx: string; horizon: string; side: string; legs: { strike: number; type: string }[]; entry: number; exit: Num; status: string; pnl: Num; why: string; src?: string | null; note?: string | null }
interface JStats { trades: number; wins: number; winRate: Num; pnl: number }

function AiTraderPanel({ tick }: { tick: number }) {
  const [combo, setCombo] = useState<Record<string, Combo | null>>({})
  const [trades, setTrades] = useState<JTrade[]>([])
  const [stats, setStats] = useState<JStats | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => {
      Promise.all([get('/api/options?idx=NIFTY'), get('/api/options?idx=SENSEX'), get('/api/journal')]).then(([n, s, j]) => {
        if (!alive) return
        setCombo({ NIFTY: n.combo ?? null, SENSEX: s.combo ?? null })
        const ai = (j.trades as JTrade[]).filter((t) => t.src === 'AI')
        setTrades(ai.slice(0, 8))
        const closed = ai.filter((t) => t.pnl != null)
        const wins = closed.filter((t) => (t.pnl ?? 0) > 0).length
        setStats({ trades: closed.length, wins, winRate: closed.length ? Math.round((100 * wins) / closed.length) : null, pnl: closed.reduce((a, t) => a + (t.pnl ?? 0), 0) })
      }).catch(() => {})
    }
    load()
    const t = setInterval(load, 30_000)
    return () => { alive = false; clearInterval(t) }
  }, [tick])
  const bc = (b: string) => (b === 'Bullish' ? 'up' : b === 'Bearish' ? 'down' : 'flat')
  return (
    <div className="opanel" data-tip-scope="aitr">
      <div className="ohead">
        <h4 data-tip="mkt.aitrader" data-tip-now={stats?.trades ? `${stats.trades} closed · ${stats.winRate}% won · ₹${Math.round(stats.pnl).toLocaleString('en-IN')} (1 lot)` : undefined}>AI PAPER TRADER</h4>
        <span className="sub">rules 45% · model 20% · drivers 20% · news 15% · trading OFF</span>
      </div>
      {(['NIFTY', 'SENSEX'] as const).map((k) => {
        const c = combo[k]
        return (
          <div key={k} className="mt-row" data-tip="combo" data-tip-now={c ? `${k}: ${c.score > 0 ? '+' : ''}${c.score.toFixed(2)} · ${c.text}` : undefined}>
            <span className="mt-k">{k}</span>
            {c ? (
              <>
                <b className={bc(c.bias)}>{c.bias.toUpperCase()}</b>
                <span className="mm-bar"><i style={{ left: `${clamp(50 + 50 * c.score, 0, 100)}%` }} /></span>
                <span className="mval">{c.score > 0 ? '+' : ''}{c.score.toFixed(2)}</span>
              </>
            ) : <span className="omuted">waiting for the option chain…</span>}
          </div>
        )
      })}
      <div className="mm-foot">
        Opens a paper option buy when the combined score passes ±{combo.NIFTY?.entry ?? 0.45} (09:30–14:45, at most 2 a day per index).
        Stops, targets and the 15:15 exit are the same as the rule trades. {stats && stats.trades ? `Closed: ${stats.trades}, won ${stats.winRate}%, P&L ₹${Math.round(stats.pnl).toLocaleString('en-IN')} (1 lot).` : 'No closed AI trades yet.'}
      </div>
      {!!trades.length && (
        <table className="mtable">
          <thead><tr><th>DATE</th><th>INDEX</th><th>OPTION</th><th>ENTRY</th><th>STATUS</th><th>P&amp;L</th></tr></thead>
          <tbody>
            {trades.map((t) => (
              <tr key={t.id} data-tip="journal.row" data-tip-now={t.note ? `${t.why} · Claude: ${t.note}` : t.why}>
                <td>{new Date(`${t.d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} {t.t}</td>
                <td>{t.idx}</td>
                <td>{t.legs.map((l) => `${l.strike} ${l.type}`).join(' + ')}{t.note ? <span className="jnote"> ✦</span> : null}</td>
                <td>{num(t.entry)}</td>
                <td className={t.status === 'open' ? 'acc' : t.status === 'target' ? 'up' : t.status === 'stop-loss' ? 'down' : ''}>{t.status}</td>
                <td className={cls(t.pnl)}>{t.pnl == null ? '—' : `₹${Math.round(t.pnl).toLocaleString('en-IN')}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ---- global markets ---------------------------------------------------------------------------------
function Spark({ v, up }: { v?: number[]; up: boolean }) {
  if (!v || v.length < 2) return <svg className="spark" />
  const lo = Math.min(...v), hi = Math.max(...v), r = hi - lo || 1
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * 100).toFixed(1)},${(28 - ((y - lo) / r) * 26 - 1).toFixed(1)}`).join(' ')
  return (
    <svg className="spark" viewBox="0 0 100 28" preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke={up ? 'var(--bull)' : 'var(--bear)'} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function GlobalPanel({ d }: { d: MarketData | null }) {
  const src = d?.sources?.global
  return (
    <div className="opanel">
      <div className="ohead">
        <h4 data-tip="mkt.global">GLOBAL MARKETS</h4>
        <span className="sub">{!d?.yahoo ? 'off (MARKET_YAHOO=0)' : src && !src.ok ? `source unavailable · last ok ${src.lastOk ?? '—'}` : 'Yahoo Finance · every 3 min · today vs previous close'}</span>
      </div>
      <div className="mglobal">
        {d?.global.map((g) => (
          <div key={g.group} className="mg-group">
            <small data-tip={`glb.${g.group}`}>{g.group.toUpperCase()}</small>
            {g.items.map((x) => {
              const ch = x.unit === 'bp' ? (x.chg == null ? null : x.chg * 100) : x.pct
              const stale = x.t ? Date.now() / 1000 - x.t > 20 * 3600 : false
              const bad = x.sym === 'BZ=F' || x.sym === 'CL=F' || x.sym === 'INR=X' || x.sym === 'DX-Y.NYB' || x.sym === '^TNX'
              return (
                <div key={x.sym} className={`mg-item ${stale ? 'stale' : ''}`} data-tip={`glb.${g.group}`}
                     data-tip-now={`${x.label} ${x.price == null ? '—' : num(x.price, x.price > 1000 ? 0 : 2)} (${ch == null ? '—' : x.unit === 'bp' ? `${signed(ch, 1)}bp` : `${signed(ch)}%`}) · ${x.sym}${x.t ? ` · ${new Date(x.t * 1000).toLocaleString('en-GB')}` : ''}${bad ? ' · a rise here is bad for Indian stocks' : ''}${stale ? ' · last quote is old (that market is closed)' : ''}`}>
                  <span className="mg-l">{x.label}</span>
                  <span className="mg-p">{x.price == null ? '—' : num(x.price, x.price > 1000 ? 0 : 2)}</span>
                  <span className={`mg-c ${cls(ch, bad)}`}>{ch == null ? '—' : x.unit === 'bp' ? `${signed(ch, 1)}bp` : `${signed(ch)}%`}</span>
                  <Spark v={x.spark} up={(x.pct ?? 0) >= 0} />
                </div>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

// ---- flows & positioning ----------------------------------------------------------------------------
function FlowsPanel({ d }: { d: MarketData | null }) {
  const days = d?.fiidii ?? []
  const part = d?.participants ?? []
  const max = Math.max(1, ...days.flatMap((x) => [Math.abs(x.fii ?? 0), Math.abs(x.dii ?? 0)]))
  return (
    <div className="opanel mflows">
      <div className="ohead"><h4 data-tip="mkt.flows">FII / DII FLOWS</h4><span className="sub">cash market, ₹ crore · NSE provisional</span></div>
      {!days.length ? <div className="omuted">Published by NSE around 6 pm; the history builds up from today.</div> : (
        <table className="mtable" data-tip-scope="flows">
          <thead><tr><th>DATE</th><th>FII</th><th /><th>DII</th></tr></thead>
          <tbody>
            {[...days].reverse().slice(0, 7).map((x) => (
              <tr key={x.date}>
                <td>{new Date(`${x.date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</td>
                <td className={cls(x.fii)}>{cr(x.fii)}</td>
                <td className="mfbar">
                  <i className="neg" style={{ width: `${(Math.max(0, -(x.fii ?? 0)) / max) * 50}%` }} />
                  <i className="pos" style={{ width: `${(Math.max(0, x.fii ?? 0) / max) * 50}%` }} />
                </td>
                <td className={cls(x.dii)}>{cr(x.dii)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="ohead mt"><h4 data-tip="mkt.who">WHO HOLDS WHAT</h4><span className="sub">index futures &amp; options, contracts (NSE participant OI)</span></div>
      {!part.length ? <div className="omuted">Loading…</div> : (
        <table className="mtable" data-tip-scope="who">
          <thead><tr><th>DATE</th><th>FII FUT LONG</th><th>FII FUT NET</th><th>FII PUT NET</th><th>CLIENT LONG</th></tr></thead>
          <tbody>
            {[...part].reverse().slice(0, 6).map((x) => (
              <tr key={x.date}>
                <td>{new Date(`${x.date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</td>
                <td className={(x.FII.longPct ?? 50) < 30 ? 'down' : (x.FII.longPct ?? 50) > 60 ? 'up' : ''}>{x.FII.longPct ?? '—'}%</td>
                <td className={cls(x.FII.futNet)}>{k(x.FII.futNet)}</td>
                <td className={cls(x.FII.putNet, true)}>{k(x.FII.putNet)}</td>
                <td>{x.Client.longPct ?? '—'}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

// ---- events -----------------------------------------------------------------------------------------
function EventsPanel({ d }: { d: MarketData | null }) {
  const evs = d?.events ?? []
  let last = ''
  return (
    <div className="opanel mevents">
      <div className="ohead"><h4 data-tip="mkt.events">EVENTS</h4><span className="sub">next 3 weeks · IST · edit data/events.json</span></div>
      <div className="mev-list">
        {evs.map((e, i) => {
          const head = e.date !== last
          last = e.date
          return (
            <div key={i}>
              {head && <div className="mev-day">{dayMon(e.date)}</div>}
              <div className={`mev ${e.impact ?? ''}`} data-tip="mkt.event"
                   data-tip-now={[e.title, e.impact ? `${e.impact} impact` : '', e.forecast ? `forecast ${e.forecast}` : '', e.previous ? `previous ${e.previous}` : ''].filter(Boolean).join(' · ')}>
                <span className="mev-t">{e.time ?? ''}</span>
                <span className="mev-c">{e.country ?? ''}</span>
                <span className="mev-x">{e.title}</span>
              </div>
            </div>
          )
        })}
        {!evs.length && <div className="omuted">No events loaded.</div>}
      </div>
    </div>
  )
}

// ---- Claude's brief ---------------------------------------------------------------------------------
function BriefPanel({ a, onDone }: { a: AiData | null; onDone: (b: Brief) => void }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const b = a?.brief
  const st = a?.status
  const write = () => {
    setBusy(true)
    setMsg('')
    fetch('/api/ai/brief', { method: 'POST' })
      .then(async (r) => (r.ok ? onDone(await r.json()) : setMsg((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`)))
      .catch((e) => setMsg(String(e)))
      .finally(() => setBusy(false))
  }
  const stance = b?.stance ?? ''
  const sc = stance.includes('bull') ? 'up' : stance.includes('bear') ? 'down' : 'flat'
  return (
    <div className="opanel mbrief" data-tip-scope="brief">
      <div className="ohead">
        <h4 data-tip="mkt.brief">AI BRIEF</h4>
        <span className="sub">{b ? `${b.name} · ${b.at.slice(11, 16)} · ${b.at.slice(0, 10)}` : 'Claude reads all of this page and writes the brief'}</span>
        <div className="grow" />
        <button className="chipbtn owner-only" disabled={busy || st?.state !== 'ready'} onClick={write}>{busy ? 'Writing…' : 'Write now'}</button>
      </div>
      {st && st.state !== 'ready' && (
        <div className="mkt-key">
          {st.state === 'no-key' ? (
            <>AI is off until you add an Anthropic API key: put <code>ANTHROPIC_API_KEY=…</code> in the project's <code>.env</code>
              file (never paste it into chat), then restart. Calls are paid per use; the daily cap is ${st.budget.toFixed(2)}.</>
          ) : st.state === 'budget' ? <>Today's AI budget is used up (${st.spentToday.toFixed(2)}). Raise AI_DAILY_BUDGET_USD in .env to allow more.</>
            : st.state === 'off' ? <>AI is switched off (AI_ENABLED=0).</> : <>{st.error}</>}
        </div>
      )}
      {msg && <div className="mkt-risk">{msg}</div>}
      {!b ? (st?.state === 'ready' && <div className="omuted">Briefs are written at 08:50, 12:30 and 16:05 on trading days, or press Write now.</div>) : (
        <div className="mb-body">
          <div className="mb-head" data-tip="brief.stance" data-tip-now={`${stance} · confidence ${b.confidence}`}><b className={sc}>{stance.toUpperCase()}</b><span>confidence {b.confidence}</span></div>
          <p className="mb-line">{b.headline}</p>
          <Bul title="DRIVERS" xs={b.drivers} />
          {!!b.levels?.length && (
            <div className="mb-levels">
              {b.levels.map((l) => (
                <div key={l.index}>
                  <small>{l.index}</small>
                  <span><em className="up">S</em> {l.support} · <em className="down">R</em> {l.resistance}</span>
                  <p>{l.note}</p>
                </div>
              ))}
            </div>
          )}
          <Bul title="IN FOCUS" xs={b.focus} />
          <Bul title="RISKS" xs={b.risks} />
          <div className="mb-sec"><small>DO THE SIGNALS AGREE?</small><p>{b.alignment}</p></div>
          <Bul title="PAPER-TRADE PLAN" xs={b.plan} />
        </div>
      )}
    </div>
  )
}

function Bul({ title, xs }: { title: string; xs?: string[] }) {
  if (!xs?.length) return null
  return (
    <div className="mb-sec">
      <small>{title}</small>
      <ul>{xs.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  )
}

// ---- news -------------------------------------------------------------------------------------------
const FILTERS: [string, string][] = [['all', 'ALL'], ['market', 'MARKET'], ['stock', 'STOCKS'], ['big', 'BIG MOVERS']]

function NewsPanel({ n, moves, filter, setFilter }: { n: NewsData | null; moves: Map<string, NewsImpactItem>; filter: string; setFilter: (f: string) => void }) {
  const items = useMemo(() => {
    const xs = (n?.items ?? []).filter((x) => ((x.ai?.scope ?? x.scope) !== 'none') || filter === 'all')
    return xs.filter((x) => {
      const scope = x.ai?.scope ?? x.scope
      const imp = x.ai?.impact ?? x.sent
      if (filter === 'market') return scope === 'market' || scope === 'global'
      if (filter === 'stock') return scope === 'stock' || scope === 'sector'
      if (filter === 'big') return Math.abs(imp) >= 2 || (Math.abs(imp) >= 1 && scope === 'market')
      return true
    }).slice(0, 150)
  }, [n, filter])
  const tagged = (n?.items ?? []).filter((x) => x.ai && !x.ai.skipped).length
  return (
    <div className="opanel mnews">
      <div className="ohead">
        <h4 data-tip="mkt.news">NEWS</h4>
        <span className="sub">{n ? `${n.total} headlines · 48 h · ${tagged ? `${tagged} read by AI` : 'keyword tags'}` : ''}</span>
        <div className="grow" />
        <div className="seg sm" data-tip="news.filter">
          {FILTERS.map(([f, l]) => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{l}</button>)}
        </div>
      </div>
      <div className="mn-list">
        {items.map((x) => {
          const imp = x.ai?.impact ?? x.sent
          const syms = x.ai?.symbols?.length ? x.ai.symbols : x.syms
          return (
            <a key={x.id} className="mn" href={x.link || undefined} target="_blank" rel="noreferrer noopener"
               data-tip="news.item" data-tip-now={[x.ai?.why, `${x.src} · ${ago(x.ts)}`].filter(Boolean).join(' · ')}>
              <span className={`mn-imp i${imp}`} data-tip="news.imp" data-tip-now={`${imp > 0 ? '+' : ''}${imp} · ${x.ai && !x.ai.skipped ? 'scored by AI' : 'scored by keywords'}${x.ai?.scope ?? x.scope ? ` · scope: ${x.ai?.scope ?? x.scope}` : ''}`}>{imp > 0 ? `+${imp}` : imp}</span>
              <div className="mn-main">
                <div className="mn-title">{x.title}</div>
                <div className="mn-meta">
                  <span>{ago(x.ts)}</span><span>{x.src}</span><span>{x.ai?.category ?? x.cat}</span>
                  {syms.slice(0, 4).map((s) => (
                    <b key={s} className="mn-sym" data-tip="news.sym"
                       onMouseEnter={() => hoverChart({ view: 'stocks', s, label: s, note: x.title }, 250)}
                       onMouseLeave={() => hoverChart(null)}
                       onClick={(e) => {
                         e.preventDefault()
                         e.stopPropagation()
                         hoverChart(null)
                         openChart({ view: 'stocks', s, label: s, note: x.title })
                       }}>{s}</b>
                  ))}
                  <ImpactBadge x={moves.get(x.id)} />
                  {x.ai?.why && <em>{x.ai.why}</em>}
                </div>
              </div>
            </a>
          )
        })}
        {n && !items.length && <div className="omuted">No headlines for this filter.</div>}
        {!n && <div className="omuted">Loading headlines…</div>}
      </div>
    </div>
  )
}

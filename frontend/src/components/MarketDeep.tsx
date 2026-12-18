import { useEffect, useState } from 'react'
import { hoverChart, openChart } from '../chartBus'

/** Market page deep panels: what moved the index today (exact attribution + global-cue estimate), automatic
 *  event studies (RBI, Fed, budget, CPI, ...) and measured news impact. Backend: moved.py, studies.py. */

type Num = number | null | undefined
const num = (v: Num, d = 2) => (v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d }))
const signed = (v: Num, d = 2) => (v == null || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : ''}${num(v, d)}`)
const pct = (v: Num, d = 0) => (v == null ? '—' : `${(100 * v).toFixed(d)}%`)
const tone = (v: Num) => (v == null || v === 0 ? 'flat' : v > 0 ? 'up' : 'down')
const dayMon = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' })
const get = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))

function usePoll<T>(url: string, every: number, dep: unknown) {
  const [d, setD] = useState<{ url: string; v: T } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let alive = true
    const load = () => get(url).then((x) => { if (alive) { setD({ url, v: x }); setErr('') } }).catch((e) => alive && setErr(String(e.message || e)))
    load()
    const t = setInterval(load, every)
    return () => { alive = false; clearInterval(t) }
  }, [url, every, dep])
  return [d && d.url === url ? d.v : null, err] as const
}

const IdxSeg = ({ idx, set }: { idx: string; set: (x: string) => void }) => (
  <div className="seg sm" data-tip="dp.idx">
    {['NIFTY', 'SENSEX'].map((x) => <button key={x} className={idx === x ? 'on' : ''} onClick={() => set(x)}>{x}</button>)}
  </div>
)

// ---- 3. what moved the index --------------------------------------------------------------------------
interface Step { label: string; kind: 'base' | 'sector' | 'resid'; v: number }
interface Contrib { s: string; sec: string; w: number; pct: number; pts: number; gap: Num; intra: Num }
interface Moved {
  pending?: boolean; why?: string; idx: string; asof: string; pc: number; ltp: number; open: Num; total: number; gapPts: Num; intraPts: Num
  explained: number; coverage: number; steps: Step[]; sectors: { sec: string; pts: number; gap: number; intra: number; w: number; n: number }[]
  top: Contrib[]; bottom: Contrib[]; n: number
  drivers?: { parts: { name: string; pct: number; beta: number; t: Num; pts: number }[]; est: number; r2: number; n: number; rest: number }
}

export function MovedPanel({ tick }: { tick: number }) {
  const [idx, setIdx] = useState(() => localStorage.getItem('mkt.movedIdx') || 'NIFTY')
  const [d, err] = usePoll<Moved>(`/api/moved?idx=${idx}`, 30_000, tick)
  const set = (x: string) => { localStorage.setItem('mkt.movedIdx', x); setIdx(x) }
  return (
    <div className="opanel dp-panel dp-moved" data-tip-scope="dpmoved">
      <div className="ohead">
        <h4 data-tip="dp.moved">WHAT MOVED {idx} TODAY</h4>
        <span className="sub">{d && !d.pending ? `points by sector · as of ${d.asof} · ${d.n} members, ${num(d.coverage, 0)}% of the weight` : ''}</span>
        <span className="grow" />
        <IdxSeg idx={idx} set={set} />
      </div>
      {!d || d.pending ? <div className="omuted">{err || d?.why || 'Loading…'}</div> : <>
        <div className="dp-mvhead">
          <div data-tip="dp.moved.total" data-tip-now={`${idx} ${num(d.ltp)} vs ${num(d.pc)} yesterday`}><small>TODAY</small><b className={tone(d.total)}>{signed(d.total, 1)} pts</b><em>{signed((100 * d.total) / d.pc)}%</em></div>
          <div data-tip="dp.moved.gap" data-tip-now={`the opening gap was ${signed(d.gapPts, 1)} pts; ${signed(d.intraPts, 1)} pts came after the open`}><small>GAP · AFTER OPEN</small><b><span className={tone(d.gapPts)}>{signed(d.gapPts, 0)}</span> · <span className={tone(d.intraPts)}>{signed(d.intraPts, 0)}</span></b></div>
          <div data-tip="dp.moved.resid" data-tip-now={`members explain ${signed(d.explained, 1)} pts of ${signed(d.total, 1)}; the rest is weight-estimate error and members not in the stock list`}><small>EXPLAINED</small><b>{signed(d.explained, 1)}</b><em>of {signed(d.total, 1)}</em></div>
        </div>
        <Waterfall steps={d.steps} />
        <div className="dp-mvcols">
          <Movers title="PUSHED UP" xs={d.top.filter((x) => x.pts > 0)} />
          <Movers title="DRAGGED DOWN" xs={d.bottom.filter((x) => x.pts < 0)} />
        </div>
        {d.drivers && (
          <div className="dp-drv" data-tip="dp.moved.drivers"
               data-tip-now={`a regression of ${idx}'s daily return on the last US session, the rupee and Brent over ${d.drivers.n} days explains ${pct(d.drivers.r2)} of daily moves; today it predicts ${signed(d.drivers.est, 0)} pts`}>
            <small>GLOBAL CUES ALONE WOULD SAY</small>
            <b className={tone(d.drivers.est)}>{signed(d.drivers.est, 0)} pts</b>
            {d.drivers.parts.map((p) => (
              <span key={p.name} data-tip-now={`${p.name} ${signed(p.pct)}% × β ${num(p.beta, 3)}${p.t != null ? ` (t ${num(p.t, 1)})` : ''} → ${signed(p.pts, 0)} pts`}>{p.name} <b className={tone(p.pts)}>{signed(p.pts, 0)}</b></span>
            ))}
            <span>domestic / own story <b className={tone(d.drivers.rest)}>{signed(d.drivers.rest, 0)}</b></span>
            <em>R² {pct(d.drivers.r2)}: {d.drivers.r2 < 0.15 ? 'a weak link, read loosely' : 'a meaningful link'}</em>
          </div>
        )}
      </>}
    </div>
  )
}

function Waterfall({ steps }: { steps: Step[] }) {
  const W = 640
  const H = 210
  let run = 0
  const bars = steps.map((s) => {
    if (s.kind === 'base') {
      run = s.v
      return { ...s, a: s.v, b: s.v }
    }
    const a = run
    run += s.v
    return { ...s, a, b: run }
  })
  const vals = bars.flatMap((b) => [b.a, b.b])
  const lo = Math.min(...vals)
  const hi = Math.max(...vals)
  const pad = (hi - lo) * 0.12 || 5
  const Y = (v: number) => 14 + ((hi + pad - v) / (hi - lo + 2 * pad)) * (H - 44)
  const bw = W / bars.length
  return (
    <div className="dp-svgwrap wf">
      <svg viewBox={`0 0 ${W} ${H}`}>
        {bars.map((b, n) => {
          const x = n * bw + bw * 0.15
          const w = bw * 0.7
          const base = b.kind === 'base'
          const y0 = base ? Y(b.v) - 1.5 : Y(Math.max(b.a, b.b))
          const h = base ? 3 : Math.max(1.5, Math.abs(Y(b.a) - Y(b.b)))
          return (
            <g key={n} data-tip="dp.moved.bar" data-tip-now={base ? `${b.label}: ${num(b.v)}` : `${b.label}: ${signed(b.v, 1)} pts`}>
              <rect x={x} y={y0} width={w} height={h} className={base ? 'base' : b.kind === 'resid' ? 'resid' : b.v >= 0 ? 'up' : 'down'} />
              {n + 1 < bars.length && <line x1={x + w} x2={x + bw} y1={Y(b.b)} y2={Y(b.b)} className="link" />}
              <text x={x + w / 2} y={base ? y0 - 5 : y0 - 4} className="val">{base ? num(b.v, 0) : signed(b.v, 0)}</text>
              <text x={x + w / 2} y={H - 6} className="lab">{b.label.length > 12 ? `${b.label.slice(0, 11)}…` : b.label}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

function Movers({ title, xs }: { title: string; xs: Contrib[] }) {
  return (
    <div className="dp-movers">
      <small>{title}</small>
      {xs.slice(0, 6).map((x) => (
        <div key={x.s} className="dp-mv" data-tip="dp.moved.stock"
             data-tip-now={`${x.s} (${x.sec}, weight ${num(x.w, 1)}%): ${signed(x.pct)}% → ${signed(x.pts, 1)} index pts${x.gap != null ? ` (gap ${signed(x.gap, 1)}, after open ${signed(x.intra, 1)})` : ''} · click for its chart`}
             onMouseEnter={() => hoverChart({ view: 'stocks', s: x.s, label: x.s }, 250)} onMouseLeave={() => hoverChart(null)}
             onClick={() => { hoverChart(null); openChart({ view: 'stocks', s: x.s, label: x.s }) }}>
          <span>{x.s}</span><em className={tone(x.pct)}>{signed(x.pct)}%</em><b className={tone(x.pts)}>{signed(x.pts, 1)}</b>
        </div>
      ))}
      {!xs.length && <div className="omuted">None.</div>}
    </div>
  )
}

// ---- 6. event studies ---------------------------------------------------------------------------------
interface TypeAgg { type: string; name: string; country: string; n: number; meanRet: number; medAbs: number; ratio: Num; big: Num; up: number; vix: Num; drift5: Num; last: string; unchecked: number }
interface Occ { type: string; date: string; react: string; title: string; ret: number; pts: number; ratio: Num; norm: number; vix?: Num; drift5?: Num; check?: boolean; note?: string; path?: [number, number][] }
interface Studies {
  pending?: boolean; why?: string; idx: string; base: Num; types: TypeAgg[]; events: Occ[]
  upcoming: { date: string; time?: string; title: string; country?: string; impact?: string; type: string | null; react: string; stats: TypeAgg | null }[]
  from: string; to: string
}

export function StudiesPanel({ tick }: { tick: number }) {
  const [idx, setIdx] = useState(() => localStorage.getItem('mkt.studyIdx') || 'NIFTY')
  const [d, err] = usePoll<Studies>(`/api/studies/events?idx=${idx}`, 600_000, tick)
  const [type, setType] = useState<string | null>(null)
  const set = (x: string) => { localStorage.setItem('mkt.studyIdx', x); setIdx(x) }
  const occ = (d?.events ?? []).filter((e) => !type || e.type === type)
  return (
    <div className="opanel dp-panel dp-studies" data-tip-scope="dpstudy">
      <div className="ohead">
        <h4 data-tip="dp.study">EVENT STUDIES</h4>
        <span className="sub">{d && !d.pending ? `${idx} on the reaction day · ${dayMon(d.from)} – ${dayMon(d.to)} · a normal day moves ±${num(d.base)}%` : ''}</span>
        <span className="grow" />
        <IdxSeg idx={idx} set={set} />
      </div>
      {!d || d.pending ? <div className="omuted">{err || d?.why || 'Loading…'}</div> : <>
        {!!d.upcoming.length && (
          <div className="dp-upc">
            <small>COMING UP</small>
            {d.upcoming.filter((u) => u.stats || u.impact === 'high').slice(0, 6).map((u, n) => (
              <div key={n} className="dp-up" data-tip="dp.study.next"
                   data-tip-now={u.stats ? `${u.title}: on the last ${u.stats.n} ${u.stats.name} days ${idx} moved a median ${num(u.stats.medAbs)}% (${u.stats.ratio == null ? '—' : `${num(u.stats.ratio)}× a normal day`}), up ${pct(u.stats.up)} of the time · reaction day ${dayMon(u.react)}` : `${u.title}: no history of this event type yet (logged from now on)`}>
                <span>{new Date(`${u.date}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} {u.time ?? ''}</span><b>{u.title}</b>
                {u.stats ? <em className={(u.stats.ratio ?? 1) >= 1.2 ? 'warn' : ''}>{num(u.stats.ratio)}× normal</em> : <em>new</em>}
              </div>
            ))}
          </div>
        )}
        <div className="dp-table sm">
          <table>
            <thead><tr><th>EVENT</th><th>TIMES</th><th>MEDIAN |MOVE|</th><th>× NORMAL</th><th>BIG DAYS</th><th>UP</th><th>NEXT 5 DAYS</th></tr></thead>
            <tbody>
              {d.types.map((t) => (
                <tr key={t.type} className={type === t.type ? 'sel' : ''} onClick={() => setType(type === t.type ? null : t.type)}
                    data-tip="dp.study.type"
                    data-tip-now={`${t.name}: ${t.n} occurrences since ${dayMon(d.from)}; median reaction ${num(t.medAbs)}% = ${num(t.ratio)}× that day's normal size; ${pct(t.big)} were big days (≥1.5×); ${idx} rose ${pct(t.up)} of the time and drifted ${signed(t.drift5)}% over the next 5 sessions${t.unchecked ? ` · ${t.unchecked} dates not yet verified` : ''} · click to list them`}>
                  <td>{t.name}{t.unchecked ? <small className="warn"> *</small> : null}</td><td>{t.n}</td><td>{num(t.medAbs)}%</td>
                  <td className={(t.ratio ?? 1) >= 1.2 ? 'warn' : ''}>{num(t.ratio)}×</td><td>{pct(t.big)}</td><td>{pct(t.up)}</td>
                  <td className={tone(t.drift5)}>{signed(t.drift5)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="dp-occ">
          {occ.slice(0, 40).map((e, n) => (
            <div key={n} className="dp-oc" data-tip="dp.study.occ"
                 data-tip-now={`${e.title} ${dayMon(e.date)} → reaction ${dayMon(e.react)}: ${signed(e.ret)}% (${signed(e.pts, 0)} pts) vs a normal ±${num(e.norm)}%${e.vix != null ? ` · VIX ${signed(e.vix, 1)}%` : ''}${e.drift5 != null ? ` · next 5 days ${signed(e.drift5)}%` : ''}${e.check ? ' · date not yet verified' : ''}${e.note ? ` · ${e.note}` : ''}`}>
              <span>{dayMon(e.react)}</span><b>{e.type}</b>
              <em className={tone(e.ret)}>{signed(e.ret)}%</em>
              <i className="dp-ratio"><i style={{ width: `${Math.min(100, 25 * (e.ratio ?? 0))}%` }} className={(e.ratio ?? 0) >= 1.5 ? 'big' : ''} /></i>
              {e.path && e.path.length > 2 ? <Spark pts={e.path} /> : <span />}
            </div>
          ))}
        </div>
      </>}
    </div>
  )
}

function Spark({ pts }: { pts: [number, number][] }) {
  const v = pts.map((p) => p[1])
  const lo = Math.min(...v)
  const hi = Math.max(...v)
  const d = pts.map((p, n) => `${n ? 'L' : 'M'}${((p[0] / 375) * 60).toFixed(1)},${(16 - ((p[1] - lo) / (hi - lo || 1)) * 14).toFixed(1)}`).join('')
  return <svg className="dp-spark" viewBox="0 0 60 18"><path d={d} className={v[v.length - 1] >= v[0] ? 'up' : 'down'} /></svg>
}

// ---- 7. news impact -------------------------------------------------------------------------------------
export interface NewsImpactItem { id: string; ts: number; src: string; cat: Num | string; title: string; sent: Num; sym: string | null; m5?: number; m15?: number; m60?: number; pre?: number; d: string }
interface Sum { n: number; abs5?: number; abs15?: number; abs60?: number; align5?: number; align15?: number; align60?: number; hit5?: number; hit15?: number; hit60?: number; nTone15?: number; alignPre?: number; hitPre?: number }
export interface NewsImpact { days: number; all: Sum; groups: { src: (Sum & { k: string })[]; cat: (Sum & { k: string })[]; tone: (Sum & { k: string })[] }; items: NewsImpactItem[]; baseIdx15: Num }

export function useNewsImpact(tick: number) {
  return usePoll<NewsImpact>('/api/studies/news?days=10', 300_000, tick)[0]
}

export function NewsImpactPanel({ d }: { d: NewsImpact | null }) {
  const [by, setBy] = useState<'tone' | 'src' | 'cat'>('tone')
  if (!d) return <div className="opanel dp-panel"><div className="omuted">Measuring headlines against prices…</div></div>
  const rows = d.groups[by]
  const pp = (v: Num) => (v == null ? '—' : `${num(v, 2)}%`)
  return (
    <div className="opanel dp-panel dp-news" data-tip-scope="dpnews">
      <div className="ohead">
        <h4 data-tip="dp.news">NEWS IMPACT</h4>
        <span className="sub">{d.all.n} headlines in market hours · last {d.days} days · a quiet 15 minutes moves NIFTY ±{pp(d.baseIdx15)}</span>
        <span className="grow" />
        <div className="seg sm" data-tip="dp.news.by">
          {(['tone', 'src', 'cat'] as const).map((k) => <button key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{k === 'tone' ? 'TONE' : k === 'src' ? 'SOURCE' : 'TOPIC'}</button>)}
        </div>
      </div>
      <div className="dp-lead" data-tip="dp.news.lead"
           data-tip-now={`price agreed with the headline's tone ${pct(d.all.hitPre)} of the time in the 15 minutes BEFORE it, and ${pct(d.all.hit15)} in the 15 minutes AFTER`}>
        <div><small>MOVED THE HEADLINE'S WAY BEFORE IT</small><b>{pct(d.all.hitPre)}</b></div>
        <div><small>… AND IN THE 15 MIN AFTER</small><b>{pct(d.all.hit15)}</b></div>
        <p>{(d.all.hitPre ?? 0) > (d.all.hit15 ?? 0) + 0.05
          ? 'Headlines mostly report moves that already happened: trading on them is usually late.'
          : (d.all.hit15 ?? 0) > 0.55 ? 'Headlines have led prices in this sample: worth watching closely.' : 'No clear lead either way in this sample.'}</p>
      </div>
      <div className="dp-table sm">
        <table>
          <thead><tr><th>{by === 'tone' ? 'TONE' : by === 'src' ? 'SOURCE' : 'TOPIC'}</th><th>N</th><th>|MOVE| 15m</th><th>BEFORE ✓</th><th>AFTER 5m ✓</th><th>15m ✓</th><th>60m ✓</th><th>AVG WITH TONE 15m</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k} data-tip="dp.news.row"
                  data-tip-now={`${r.k}: ${r.n} headlines · typical move 15 minutes later ${pp(r.abs15)} · moved with the tone ${pct(r.hit5)} / ${pct(r.hit15)} / ${pct(r.hit60)} of the time at 5 / 15 / 60 minutes (50% = a coin flip) · in the 15 minutes before: ${pct(r.hitPre)}`}>
                <td>{r.k}</td><td>{r.n}</td><td>{pp(r.abs15)}</td>
                <td>{pct(r.hitPre)}</td>
                <td className={hitCls(r.hit5)}>{pct(r.hit5)}</td><td className={hitCls(r.hit15)}>{pct(r.hit15)}</td><td className={hitCls(r.hit60)}>{pct(r.hit60)}</td>
                <td className={tone(r.align15)}>{r.align15 == null ? '—' : `${signed(r.align15, 3)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="dp-nlist">
        {d.items.filter((x) => x.sent).slice(0, 40).map((x) => (
          <div key={x.id} className="dp-ni" data-tip="dp.news.item"
               data-tip-now={`${x.sym ? `${x.sym} less the index` : 'NIFTY'}: ${x.pre != null ? `${signed(x.pre, 2)}% in the 15 min before, ` : ''}${signed(x.m5, 2)}% / ${signed(x.m15, 2)}% / ${signed(x.m60, 2)}% at 5 / 15 / 60 minutes after · tone ${signed(x.sent, 0)}`}>
            <span className={`mn-imp i${x.sent}`}>{(x.sent ?? 0) > 0 ? `+${x.sent}` : x.sent}</span>
            <span className="tt">{x.title}</span>
            <ImpactBadge x={x} />
          </div>
        ))}
      </div>
    </div>
  )
}

const hitCls = (v: Num) => (v == null ? '' : v >= 0.6 ? 'up' : v <= 0.4 ? 'down' : '')

export function ImpactBadge({ x }: { x?: NewsImpactItem }) {
  if (!x || x.m15 == null) return null
  const with_ = x.sent ? Math.sign(x.sent) * x.m15 > 0 : null
  return (
    <span className={`dp-badge ${with_ == null ? '' : with_ ? 'ok' : 'no'}`} data-tip="dp.news.badge"
          data-tip-now={`${x.sym ? `${x.sym} (less the index)` : 'NIFTY'} moved ${signed(x.m15, 2)}% in the 15 minutes after this headline${x.pre != null ? ` and ${signed(x.pre, 2)}% in the 15 before` : ''}${with_ == null ? '' : with_ ? ' · in the headline\'s direction' : ' · against the headline\'s tone'}`}>
      15m {signed(x.m15, 2)}%
    </span>
  )
}

import { useEffect, useMemo, useState } from 'react'
import { hoverChart, openChart } from '../chartBus'

/** Every F&O stock checked against the levels traders watch: previous day / opening range breaks, gaps,
 *  52-week zones, daily order blocks, volume surges, NR7 / inside days, narrow CPR. No API calls. */

interface Near { name: string; price: number; pct: number }
interface Row {
  s: string; n: string; sec: string; ltp: number; pct: number | null; str: number | null; tag: string | null
  volx: number | null; rangeAtr: number | null; trend: 'up' | 'down' | 'mixed'; flags: string[]
  above: Near | null; below: Near | null
}
interface Scan {
  day: string; minute: number; asof: string; phase: string; rows: Row[]
  counts: Record<string, number>; flags: Record<string, string>; note: string
}

const GROUPS: { name: string; keys: [string, 'up' | 'down' | ''][] }[] = [
  { name: 'BREAKOUTS', keys: [['pdh', 'up'], ['pdl', 'down'], ['orbUp', 'up'], ['orbDn', 'down'], ['r1', 'up'], ['s1', 'down']] },
  { name: 'OPEN', keys: [['gapUp', 'up'], ['gapDn', 'down']] },
  { name: 'ZONES', keys: [['hi52', 'up'], ['lo52', 'down'], ['obSup', 'up'], ['obRes', 'down']] },
  { name: 'ACTIVITY', keys: [['volx', '']] },
  { name: 'SETUPS', keys: [['nr7', ''], ['inside', ''], ['cpr', '']] },
]
const TONE: Record<string, 'up' | 'down' | ''> = Object.fromEntries(GROUPS.flatMap((g) => g.keys))
const SHORT: Record<string, string> = {
  pdh: 'PDH↑', pdl: 'PDL↓', orbUp: 'ORB↑', orbDn: 'ORB↓', r1: 'R1↑', s1: 'S1↓', gapUp: 'GAP↑', gapDn: 'GAP↓',
  hi52: '52W H', lo52: '52W L', obSup: 'OB SUP', obRes: 'OB RES', volx: 'VOL×', nr7: 'NR7', inside: 'INSIDE', cpr: 'CPR',
}

type SortKey = 's' | 'pct' | 'str' | 'volx' | 'rangeAtr' | 'flags' | 'above' | 'below'
const fmt = (v: number | null | undefined, d = 2) =>
  v == null ? '—' : v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })

export default function Scanner() {
  const [data, setData] = useState<Scan | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('scan.sel') || '[]')
    } catch {
      return []
    }
  })
  const [all, setAll] = useState(() => localStorage.getItem('scan.all') === '1')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'flags', dir: -1 })

  useEffect(() => {
    let alive = true
    const pull = () =>
      fetch('/api/scanner', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((x) => {
          if (alive) {
            setData(x)
            setErr('')
          }
        })
        .catch((e) => alive && setErr(String(e.message || e)))
    pull()
    const iv = window.setInterval(() => document.visibilityState === 'visible' && pull(), 30_000)
    return () => {
      alive = false
      window.clearInterval(iv)
      hoverChart(null)
    }
  }, [])

  const toggle = (k: string) => {
    const nx = sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]
    setSel(nx)
    localStorage.setItem('scan.sel', JSON.stringify(nx))
  }
  const setMode = (v: boolean) => {
    setAll(v)
    localStorage.setItem('scan.all', v ? '1' : '0')
  }

  const rows = useMemo(() => {
    if (!data) return []
    const qq = q.trim().toUpperCase()
    let r = data.rows.filter((x) => !qq || x.s.includes(qq) || x.n.toUpperCase().includes(qq) || x.sec.toUpperCase().includes(qq))
    if (sel.length) r = r.filter((x) => (all ? sel.every((k) => x.flags.includes(k)) : sel.some((k) => x.flags.includes(k))))
    const val = (x: Row): number | string => {
      switch (sort.k) {
        case 's': return x.s
        case 'flags': return x.flags.filter((f) => TONE[f]).length * 10 + x.flags.length
        case 'above': return x.above ? x.above.pct : 1e9
        case 'below': return x.below ? -x.below.pct : 1e9
        default: return x[sort.k] ?? -1e9
      }
    }
    return [...r].sort((a, b) => {
      const va = val(a)
      const vb = val(b)
      return (typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number)) * sort.dir
    })
  }, [data, q, sel, all, sort])

  const th = (k: SortKey, text: string) => (
    <th className={sort.k === k ? 'on' : ''}
        onClick={() => setSort((s) => (s.k === k ? { k, dir: (s.dir * -1) as 1 | -1 } : { k, dir: k === 's' || k === 'above' || k === 'below' ? 1 : -1 }))}>
      {text}{sort.k === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
    </th>
  )
  const target = (x: Row) => ({
    view: 'stocks', s: x.s, label: x.s,
    note: [x.n, x.flags.map((f) => data?.flags[f] ?? f).join(' · ')].filter(Boolean).join(' — '),
  })

  return (
    <div className="scan">
      <div className="scan-head">
        <div className="scan-title">
          <b>SCANNER</b>
          <span>{data ? `${data.rows.length} F&O stocks · as of ${data.asof} · ${data.phase}` : err || 'Loading…'}</span>
        </div>
        <div className="grow" />
        <input className="scan-q" data-tip="scan.search" placeholder="Search symbol, name or sector" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="seg">
          <button className={!all ? 'on' : ''} onClick={() => setMode(false)} data-tip="scan.any">ANY</button>
          <button className={all ? 'on' : ''} onClick={() => setMode(true)} data-tip="scan.all">ALL</button>
        </div>
        {sel.length > 0 && <button className="scan-clear" onClick={() => { setSel([]); localStorage.setItem('scan.sel', '[]') }}>clear</button>}
      </div>
      <div className="scan-chips">
        {GROUPS.map((g) => (
          <div className="sc-group" key={g.name}>
            <small>{g.name}</small>
            {g.keys.map(([k, tone]) => (
              <button key={k} className={`sc-chip ${tone} ${sel.includes(k) ? 'on' : ''}`} onClick={() => toggle(k)} data-tip={`flag.${k}`}
                      data-tip-now={`${data?.counts[k] ?? 0} stocks now · click to ${sel.includes(k) ? 'remove the filter' : 'filter the table'}`}>
                {data?.flags[k] ?? k}
                <em>{data?.counts[k] ?? 0}</em>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="scan-table" data-tip-scope="scan">
        <table>
          <thead>
            <tr>
              {th('s', 'STOCK')}
              <th>LTP</th>
              {th('pct', '% CHG')}
              {th('str', 'STRENGTH')}
              {th('volx', 'VOL ×')}
              {th('rangeAtr', 'RANGE')}
              <th>TREND</th>
              <th>OI</th>
              {th('above', 'NEXT ABOVE')}
              {th('below', 'NEXT BELOW')}
              {th('flags', 'FLAGS')}
            </tr>
          </thead>
          <tbody onMouseLeave={() => hoverChart(null)}>
            {rows.map((x) => (
              <tr key={x.s} onMouseEnter={() => hoverChart(target(x), 350)} onClick={() => openChart(target(x))}>
                <td className="sc-sym"><b>{x.s}</b><small>{x.sec}</small></td>
                <td className="num">{fmt(x.ltp)}</td>
                <td className={`num ${(x.pct ?? 0) >= 0 ? 'up' : 'down'}`}>{x.pct == null ? '—' : `${x.pct >= 0 ? '+' : ''}${x.pct.toFixed(2)}%`}</td>
                <td className={`num ${(x.str ?? 0) >= 0 ? 'up' : 'down'}`} data-tip="scan:STRENGTH"
                    data-tip-now={x.str == null ? undefined : `${x.s} ${x.str >= 0 ? '+' : ''}${x.str.toFixed(2)} ATR from its open${Math.abs(x.str) >= 1 ? ' · a full normal day\'s move already' : ''}`}>{fmt(x.str)}</td>
                <td className={`num ${(x.volx ?? 0) >= 1.5 ? 'hot' : ''}`} data-tip="scan:VOL"
                    data-tip-now={x.volx == null ? undefined : `${x.volx.toFixed(1)}× its usual volume by this time${x.volx >= 1.5 ? ' · heavy: institutions likely active' : x.volx < 0.7 ? ' · light: moves are less reliable' : ''}`}>{x.volx == null ? '—' : `${x.volx.toFixed(1)}×`}</td>
                <td className={`num ${(x.rangeAtr ?? 0) >= 1 ? 'hot' : ''}`} data-tip="scan:RANGE"
                    data-tip-now={x.rangeAtr == null ? undefined : `high-low ${x.rangeAtr.toFixed(2)} ATR${x.rangeAtr >= 1 ? ' · range already used up: expect less extension' : ' · room left for a move'}`}>{x.rangeAtr == null ? '—' : x.rangeAtr.toFixed(2)}</td>
                <td data-tip="scan:TREND"><span className={`sc-trend ${x.trend}`}>{x.trend === 'up' ? '▲ UP' : x.trend === 'down' ? '▼ DOWN' : '◆ MIXED'}</span></td>
                <td className={`sc-tag ${x.tag && /^(LONG BUILD|SHORT COVER)/.test(x.tag) ? 'up' : x.tag ? 'down' : ''}`} data-tip={x.tag ? `oi.${x.tag}` : 'scan:OI'}>{x.tag ?? '—'}</td>
                <td className="sc-near" data-tip="scan:NEXT ABOVE" data-tip-now={x.above ? `${x.above.name} at ${fmt(x.above.price)}, ${x.above.pct.toFixed(2)}% above` : undefined}>{x.above ? <><b>{x.above.name}</b> {fmt(x.above.price)} <small className="up">+{x.above.pct.toFixed(2)}%</small></> : '—'}</td>
                <td className="sc-near" data-tip="scan:NEXT BELOW" data-tip-now={x.below ? `${x.below.name} at ${fmt(x.below.price)}, ${Math.abs(x.below.pct).toFixed(2)}% below` : undefined}>{x.below ? <><b>{x.below.name}</b> {fmt(x.below.price)} <small className="down">{x.below.pct.toFixed(2)}%</small></> : '—'}</td>
                <td className="sc-flags">
                  {x.flags.map((f) => (
                    <span key={f} className={`sc-flag ${TONE[f] ?? ''}`} data-tip={`flag.${f}`} data-tip-now={`${x.s}: ${data?.flags[f] ?? f}`}>{SHORT[f] ?? f}</span>
                  ))}
                </td>
              </tr>
            ))}
            {data && !rows.length && (
              <tr><td colSpan={11} className="sc-empty">{data.note || 'No stock matches the chosen flags right now.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="scan-foot">
        Hover a row for its chart · click for the full chart with order blocks and levels · refreshes every 30 s from the
        prices the app already polls (no extra API calls). Flags describe where the price is versus well-known levels; they are not
        trade signals.
      </div>
    </div>
  )
}

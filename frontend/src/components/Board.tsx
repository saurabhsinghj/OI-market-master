import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { BoardItem, BoardKind, OiInfo, Profile, Snapshot, StockRow } from '../types'
import { BEAR, BULL, rgba } from '../theme'
import { fmtPct, fmtPrice, hashHue, initials, prepCanvas } from '../utils'
import { layoutChanged } from './Layout'

type Size = 's' | 'm' | 'l' | 'xl'
// Four columns, small -> large, like the reel: 8 + 5 + 4 + 3 = 20 tiles. Rank 1 sits in the large column.
const COLS: { from: number; to: number; size: Size; flex: number }[] = [
  { from: 13, to: 20, size: 's', flex: 19 },
  { from: 8, to: 12, size: 'm', flex: 23 },
  { from: 4, to: 7, size: 'l', flex: 27 },
  { from: 1, to: 3, size: 'xl', flex: 31 },
]
// the top 10 only, in two columns of bigger tiles
const BIG: typeof COLS = [
  { from: 6, to: 10, size: 'l', flex: 45 },
  { from: 1, to: 5, size: 'xl', flex: 55 },
]

// ---- tile layout (one choice for both boards, kept per device) -------------------------------------
export type BoardLayout = 'reel' | 'big' | 'grid' | 'list'
const LAYOUTS: [BoardLayout, string][] = [['reel', '20'], ['big', '10'], ['grid', '▦'], ['list', '☰']]
const readLayout = (): BoardLayout =>
  (localStorage.getItem('xr.boardLayout') as BoardLayout) || (window.matchMedia('(max-width: 900px)').matches ? 'list' : 'reel')
let layout = readLayout()
const subs = new Set<() => void>()
window.addEventListener('layoutchange', () => {
  const v = readLayout()
  if (v !== layout) {
    layout = v
    subs.forEach((f) => f())
  }
})
const layoutStore = {
  subscribe(f: () => void) {
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  },
  get: () => layout,
}
function setLayout(v: BoardLayout) {
  layout = v
  localStorage.setItem('xr.boardLayout', v)
  subs.forEach((f) => f())
  requestAnimationFrame(layoutChanged)
}

interface Props {
  kind: BoardKind
  snap: Snapshot
  highlight: string | null
  onHover: (s: string | null) => void
  onPick: (s: string | null) => void
}

export default function Board({ kind, snap, highlight, onHover, onPick }: Props) {
  const stocks = useMemo(() => new Map(snap.stocks.map((s) => [s.s, s])), [snap.stocks])
  const byRank = new Map(snap.boards[kind].map((it) => [it.rank, it]))
  const lay = useSyncExternalStore(layoutStore.subscribe, layoutStore.get)
  const isOpt = (snap.view ?? '').endsWith('opt')
  const items = snap.boards[kind]
  const strs = items.map((it) => stocks.get(it.s)?.str).filter((v): v is number => v != null)
  const avg = strs.length ? strs.reduce((a, b) => a + b, 0) / strs.length : null
  const boardNow = `${items.length} on the board${avg != null ? ` · average ${isOpt ? `${fmtPct(avg * 100, 0)} vs open` : `${avg >= 0 ? '+' : ''}${avg.toFixed(2)} ATR`}` : ''}${
    items[0] ? ` · #1 ${items[0].s}` : ''}`
  const tile = (it: BoardItem | undefined, size: Size, rank: number, row = false) => {
    const st = it && stocks.get(it.s)
    if (!it || !st) return <div key={`empty-${rank}`} className={`tile empty ${row ? 'row' : size}`} data-tip="" />
    const P = { key: it.s, item: it, stock: st, kind, size, isOpt, oi: snap.oi[it.s], active: highlight === it.s, onHover, onPick }
    return row ? <RowTile {...P} /> : <Tile {...P} profile={snap.profiles[it.s]} />
  }
  const label = (
    <span className="board-label">
      <span data-tip={`xr.board.${kind}`} data-tip-now={boardNow}>{kind === 'bull' ? 'BULLISH' : 'BEARISH'} · {items.length}</span>
      {kind === 'bull' && (
        <span className="lay-seg" data-tip="xr.layout">
          {LAYOUTS.map(([v, t]) => (
            <button key={v} className={lay === v ? 'on' : ''} onClick={() => setLayout(v)} aria-label={`Tile layout ${t}`}>{t}</button>
          ))}
        </span>
      )}
    </span>
  )
  if (lay === 'grid' || lay === 'list') {
    const n = Math.max(lay === 'list' ? items.length : 20, 1)
    return (
      <div className={`board ${kind} ${lay}`}>
        {label}
        {Array.from({ length: lay === 'list' ? items.length : n }, (_, k) => tile(byRank.get(k + 1), 'm', k + 1, lay === 'list'))}
      </div>
    )
  }
  return (
    <div className={`board ${kind} ${lay}`}>
      {label}
      {(lay === 'big' ? BIG : COLS).map((col) => (
        <div key={col.size} className={`bcol ${col.size}`} style={{ flex: col.flex }}>
          {Array.from({ length: col.to - col.from + 1 }, (_, k) => col.from + k).map((rank) => tile(byRank.get(rank), col.size, rank))}
        </div>
      ))}
    </div>
  )
}

interface TileProps {
  item: BoardItem
  stock: StockRow
  kind: BoardKind
  size: Size
  isOpt: boolean
  oi?: OiInfo
  profile?: Profile
  active: boolean
  onHover: (s: string | null) => void
  onPick: (s: string | null) => void
}

/** the live readings behind each part of a tile's explanation */
function tileNow(item: BoardItem, st: StockRow, kind: BoardKind, isOpt: boolean, oi?: OiInfo) {
  const score = st.str != null ? Math.round(Math.abs(st.str) * 10) : null
  const strTxt = st.str == null ? '' : isOpt ? `premium ${fmtPct(st.str * 100, 0)} vs its open` : `${st.str >= 0 ? '+' : ''}${st.str.toFixed(2)} ATR from the open`
  const range = st.h != null && st.l != null && st.ltp != null && st.h > st.l
    ? `in the day's range ${fmtPrice(st.l)}–${fmtPrice(st.h)} at ${Math.round(((st.ltp - st.l) / (st.h - st.l)) * 100)}%`
    : ''
  return {
    tile: [`${st.s} · #${item.rank} ${kind === 'bull' ? 'bullish' : 'bearish'}`, strTxt, range, isOpt ? '' : st.sec, 'click for its chart'].filter(Boolean).join(' · '),
    badge: score != null ? `${strTxt} → score ${score}` : undefined,
    pct: st.pc != null && st.ltp != null ? `${fmtPct(st.pct)} vs yesterday's close ${fmtPrice(st.pc)}${st.o != null ? ` · opened ${fmtPrice(st.o)}` : ''}` : undefined,
    ltp: range || undefined,
    ctr: st.ctr != null ? `${st.ctr >= 0 ? '+' : ''}${st.ctr.toFixed(1)} index points${st.w != null ? ` · weight ${st.w.toFixed(1)}%` : ''}` : undefined,
    delta: item.new ? 'just entered the board' : item.delta ? `${item.delta > 0 ? 'up' : 'down'} ${Math.abs(item.delta)} place${Math.abs(item.delta) === 1 ? '' : 's'} since the last update` : undefined,
    oi: oi ? `OI ${fmtPct(oi.oiPct)} · future ${fmtPct(oi.futPct)} · as of ${oi.at}` : undefined,
  }
}

function Tile({ item, stock, kind, size, isOpt, oi, profile, active, onHover, onPick }: TileProps) {
  const pctClass = (stock.pct ?? 0) >= 0 ? 'up' : 'down'
  const score = stock.str != null ? Math.round(Math.abs(stock.str) * 10) : null
  const tagClass = oi?.tag?.includes('BUILD-UP') ? (oi.tag.startsWith('LONG') ? 'lb' : 'sb') : 'other'
  const now = tileNow(item, stock, kind, isOpt, oi)
  return (
    <div
      className={`tile ${kind} ${size}${active ? ' active' : ''}${item.new ? ' enter' : ''}`}
      data-tile={item.s}
      data-tip="tile"
      data-tip-now={now.tile}
      onMouseEnter={() => onHover(item.s)}
      onMouseLeave={() => onHover(null)}
      onClick={() => onPick(item.s)}
    >
      <ProfileCanvas profile={profile} stock={stock} />
      <div className="t-head">
        {size === 'xl' && (
          <span className="logo" style={{ background: `hsl(${hashHue(item.s)} 45% 38%)` }}>{initials(item.s)}</span>
        )}
        <div className="t-names">
          <div className="sym">{item.s}</div>
          <div className={`pct ${pctClass}`} data-tip="tile.pct" data-tip-now={now.pct}>{fmtPct(stock.pct)}</div>
        </div>
        {score != null && <span className="badge" data-tip={isOpt ? 'tile.badge.opt' : 'tile.badge'} data-tip-now={now.badge}>{score}</span>}
      </div>
      {oi?.tag && size !== 's' && (
        <div className={`tag ${tagClass}`} data-tip={`oi.${oi.tag}`} data-tip-now={now.oi}>
          {oi.tag}
          <span className="dash" />
        </div>
      )}
      {size !== 's' && <div className="ltp" data-tip="tile.ltp" data-tip-now={now.ltp}>{fmtPrice(stock.ltp)}</div>}
      {stock.ctr != null && size !== 's' && (
        <div className={`ctr ${stock.ctr >= 0 ? 'up' : 'down'}`} data-tip="tile.ctr" data-tip-now={now.ctr}>{stock.ctr >= 0 ? '+' : ''}{stock.ctr.toFixed(1)} pts</div>
      )}
      {item.delta ? (
        <span className={`delta ${item.delta > 0 ? 'up' : 'down'}`} data-tip="tile.delta" data-tip-now={now.delta}>
          {item.delta > 0 ? '▲' : '▼'}
          {Math.abs(item.delta)}
        </span>
      ) : item.new ? (
        <span className="delta new" data-tip="tile.delta" data-tip-now={now.delta}>NEW</span>
      ) : null}
    </div>
  )
}

/** list layout: one compact row per stock (phones, small windows) */
function RowTile({ item, stock, kind, isOpt, oi, active, onHover, onPick }: TileProps) {
  const score = stock.str != null ? Math.round(Math.abs(stock.str) * 10) : null
  const tagClass = oi?.tag?.includes('BUILD-UP') ? (oi.tag.startsWith('LONG') ? 'lb' : 'sb') : 'other'
  const now = tileNow(item, stock, kind, isOpt, oi)
  return (
    <div className={`tile ${kind} row${active ? ' active' : ''}${item.new ? ' enter' : ''}`} data-tile={item.s} data-tip="tile" data-tip-now={now.tile}
         onMouseEnter={() => onHover(item.s)} onMouseLeave={() => onHover(null)} onClick={() => onPick(item.s)}>
      <span className="rk">{item.rank}</span>
      <span className="sym">{item.s}</span>
      <span className={`pct ${(stock.pct ?? 0) >= 0 ? 'up' : 'down'}`} data-tip="tile.pct" data-tip-now={now.pct}>{fmtPct(stock.pct)}</span>
      {oi?.tag ? <span className={`tag ${tagClass}`} data-tip={`oi.${oi.tag}`} data-tip-now={now.oi}>{oi.tag}</span> : <span className="tag" />}
      {stock.ctr != null && <span className={`ctr ${stock.ctr >= 0 ? 'up' : 'down'}`} data-tip="tile.ctr" data-tip-now={now.ctr}>{stock.ctr >= 0 ? '+' : ''}{stock.ctr.toFixed(1)}</span>}
      <span className="ltp" data-tip="tile.ltp" data-tip-now={now.ltp}>{fmtPrice(stock.ltp)}</span>
      {score != null && <span className="badge" data-tip={isOpt ? 'tile.badge.opt' : 'tile.badge'} data-tip-now={now.badge}>{score}</span>}
      {item.delta ? (
        <span className={`delta ${item.delta > 0 ? 'up' : 'down'}`} data-tip="tile.delta" data-tip-now={now.delta}>{item.delta > 0 ? '▲' : '▼'}{Math.abs(item.delta)}</span>
      ) : item.new ? <span className="delta new" data-tip="tile.delta" data-tip-now={now.delta}>NEW</span> : <span className="delta" />}
    </div>
  )
}

/** Volume-at-price profile behind the tile text: buy (green) then sell (red), one thin bar per price row. */
function ProfileCanvas({ profile, stock }: { profile?: Profile; stock: StockRow }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const draw = () => {
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      const ctx = prepCanvas(canvas, w, h)
      if (!profile || !profile.bins.length) return
      let lo = stock.l ?? Infinity
      let hi = stock.h ?? -Infinity
      for (const [k] of profile.bins) {
        const p = profile.o + (k + 0.5) * profile.w
        lo = Math.min(lo, p)
        hi = Math.max(hi, p)
      }
      if (!(hi > lo)) return
      // Bars fill the tile below its header, like the reel: one thick row per price level.
      const y0 = Math.round(Math.min(h * 0.4, Math.max(24, h * 0.3)))
      const ph = h - y0 - 2
      const nBins = Math.round((hi - lo) / profile.w) + 1
      const rows = Math.max(6, Math.min(nBins, Math.floor(ph / 3.4)))
      const buy = new Float64Array(rows)
      const sell = new Float64Array(rows)
      for (const [k, b, s] of profile.bins) {
        const p = profile.o + (k + 0.5) * profile.w
        const r = Math.min(rows - 1, Math.max(0, Math.floor(((hi - p) / (hi - lo)) * rows)))
        buy[r] += b
        sell[r] += s
      }
      let max = 0
      for (let r = 0; r < rows; r++) max = Math.max(max, buy[r] + sell[r])
      if (!max) return
      const rowH = ph / rows
      const barH = Math.max(1, Math.min(rowH * 0.74, 7))
      for (let r = 0; r < rows; r++) {
        const total = buy[r] + sell[r]
        if (!total) continue
        const len = Math.max(3, (total / max) * (w - 4))
        const bl = (buy[r] / total) * len
        const y = y0 + r * rowH + (rowH - barH) / 2
        ctx.fillStyle = rgba(BULL, 0.6)
        ctx.fillRect(2, y, bl, barH)
        ctx.fillStyle = rgba(BEAR, 0.6)
        ctx.fillRect(2 + bl, y, len - bl, barH)
      }
      if (stock.ltp != null) {
        const r = Math.min(rows - 1, Math.max(0, Math.floor(((hi - stock.ltp) / (hi - lo)) * rows)))
        const y = y0 + r * rowH + rowH / 2
        ctx.fillStyle = 'rgba(255,255,255,0.9)'
        ctx.fillRect(2, y - Math.max(3, rowH), 2, Math.max(6, rowH * 2))
        ctx.fillStyle = 'rgba(255,255,255,0.12)'
        ctx.fillRect(6, y - 0.5, w - 6, 1)
      }
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [profile, stock.ltp, stock.h, stock.l])
  return <canvas ref={ref} className="profile" />
}

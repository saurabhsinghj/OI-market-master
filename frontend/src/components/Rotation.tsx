import { useEffect, useMemo, useRef, useState } from 'react'
import { setTip } from '../tipcore'
import { Gutter, MaxBtn } from './Layout'
import { ACCENT, BEAR, BULL, FONT_LABEL, FONT_MONO, MUTED, TEXT, rgba, type RGB } from '../theme'
import { clamp, prepCanvas } from '../utils'

/** Sector rotation (Relative Rotation Graph), like the laptop screen in the reel. */

type Level = 'industry' | 'sector'
type Quad = 'Leading' | 'Improving' | 'Weakening' | 'Lagging'
type Pt = [number, number] | null

interface Group {
  name: string
  n: number
  pts: Pt[]
}

interface RrgData {
  level: Level
  dates: string[]
  groups: Group[]
  weeks: number
  live: boolean
}

const QUADS: Quad[] = ['Leading', 'Improving', 'Weakening', 'Lagging']
const YELLOW: RGB = [255, 196, 64]
const QCOLOR: Record<Quad, RGB> = { Leading: BULL, Improving: ACCENT, Weakening: YELLOW, Lagging: BEAR }
const TRAILS = [2, 4, 8, 12, 26]

const quadOf = (p: [number, number]): Quad =>
  p[0] >= 100 ? (p[1] >= 100 ? 'Leading' : 'Weakening') : p[1] >= 100 ? 'Improving' : 'Lagging'

const fmtDay = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

function loadSet(key: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || '[]'))
  } catch {
    return new Set()
  }
}

export default function Rotation({ fontsReady }: { fontsReady: number }) {
  const [level, setLevel] = useState<Level>(() => (localStorage.getItem('rrg.level') as Level) || 'industry')
  const [data, setData] = useState<RrgData | null>(null)
  const [error, setError] = useState('')
  const [trail, setTrail] = useState(() => Number(localStorage.getItem('rrg.trail')) || 4)
  const [end, setEnd] = useState<number | null>(null) // null = latest week
  const [hidden, setHidden] = useState<Set<string>>(() => loadSet(`rrg.hidden.${level}`))
  const [quads, setQuads] = useState<Set<Quad>>(() => new Set(QUADS))
  const [filter, setFilter] = useState('')
  const [labels, setLabels] = useState(() => localStorage.getItem('rrg.labels') !== '0')
  const [hover, setHover] = useState<string | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const heads = useRef<{ name: string; x: number; y: number; rs: number; mom: number; prev?: [number, number] }[]>([])
  const frame = useRef<{ cx: number; cy: number; l: number; r: number; t: number; b: number; dx: number; dy: number } | null>(null)

  // data: on open, on level change, and every minute (the current week moves with live prices)
  useEffect(() => {
    let alive = true
    const load = () =>
      fetch(`/api/rrg?level=${level}`)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((d: RrgData) => {
          if (alive) {
            setData(d)
            setError('')
          }
        })
        .catch((e) => alive && setError(String(e.message || e)))
    load()
    const t = setInterval(load, 60_000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [level])

  useEffect(() => {
    setHidden(loadSet(`rrg.hidden.${level}`))
    localStorage.setItem('rrg.level', level)
  }, [level])

  useEffect(() => {
    const el = wrap.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const firstValid = useMemo(() => {
    if (!data) return 0
    let k = data.dates.length
    for (const g of data.groups) {
      const i = g.pts.findIndex((p) => p != null)
      if (i >= 0) k = Math.min(k, i)
    }
    return k
  }, [data])
  const last = data ? data.dates.length - 1 : 0
  const endIdx = clamp(end ?? last, firstValid, last)

  const heads0 = useMemo(() => {
    const m = new Map<string, Quad>()
    if (!data) return m
    for (const g of data.groups) {
      const p = g.pts[endIdx]
      if (p) m.set(g.name, quadOf(p))
    }
    return m
  }, [data, endIdx])

  const counts = useMemo(() => {
    const c: Record<Quad, number> = { Leading: 0, Improving: 0, Weakening: 0, Lagging: 0 }
    for (const q of heads0.values()) c[q]++
    return c
  }, [heads0])

  const visible = useMemo(() => {
    if (!data) return []
    const f = filter.trim().toLowerCase()
    return data.groups.filter((g) => {
      const q = heads0.get(g.name)
      return q && quads.has(q) && !hidden.has(g.name) && (!f || g.name.toLowerCase().includes(f))
    })
  }, [data, heads0, quads, hidden, filter])

  const saveHidden = (next: Set<string>) => {
    localStorage.setItem(`rrg.hidden.${level}`, JSON.stringify([...next]))
    setHidden(next)
  }
  const toggleGroup = (name: string) => {
    const next = new Set(hidden)
    if (next.has(name)) next.delete(name)
    else next.add(name)
    saveHidden(next)
  }
  const toggleQuad = (q: Quad) => {
    const next = new Set(quads)
    if (next.has(q) && next.size > 1) next.delete(q)
    else next.add(q)
    setQuads(next)
  }

  // ---- drawing -------------------------------------------------------------
  useEffect(() => {
    const cv = canvas.current
    if (!cv || size.w < 50 || !data) return
    const { w, h } = size
    const ctx = prepCanvas(cv, w, h)
    const pad = { l: 46, r: 18, t: 16, b: 34 }
    const from = Math.max(firstValid, endIdx - trail)
    const series = visible.map((g) => ({
      g,
      pts: g.pts.slice(from, endIdx + 1).filter((p): p is [number, number] => p != null),
    }))
    let dx = 1.5
    let dy = 1.5
    for (const s of series)
      for (const [x, y] of s.pts) {
        dx = Math.max(dx, Math.abs(x - 100) * 1.12)
        dy = Math.max(dy, Math.abs(y - 100) * 1.12)
      }
    const X = (v: number) => pad.l + ((v - (100 - dx)) / (2 * dx)) * (w - pad.l - pad.r)
    const Y = (v: number) => pad.t + (((100 + dy) - v) / (2 * dy)) * (h - pad.t - pad.b)
    const cx = X(100)
    const cy = Y(100)
    frame.current = { cx, cy, l: pad.l, r: w - pad.r, t: pad.t, b: h - pad.b, dx, dy }

    // quadrants
    const quadRects: [Quad, number, number, number, number][] = [
      ['Improving', pad.l, pad.t, cx, cy],
      ['Leading', cx, pad.t, w - pad.r, cy],
      ['Lagging', pad.l, cy, cx, h - pad.b],
      ['Weakening', cx, cy, w - pad.r, h - pad.b],
    ]
    for (const [q, x0, y0, x1, y1] of quadRects) {
      ctx.fillStyle = rgba(QCOLOR[q], 0.045)
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
    }
    // grid + ticks
    ctx.font = `10px ${FONT_MONO}`
    ctx.fillStyle = MUTED
    ctx.strokeStyle = 'rgba(120,140,170,0.08)'
    ctx.lineWidth = 1
    const stepX = dx > 6 ? 2 : dx > 3 ? 1 : 0.5
    const stepY = dy > 6 ? 2 : dy > 3 ? 1 : 0.5
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    for (let v = Math.ceil((100 - dx) / stepX) * stepX; v <= 100 + dx; v += stepX) {
      const x = Math.round(X(v)) + 0.5
      ctx.beginPath()
      ctx.moveTo(x, pad.t)
      ctx.lineTo(x, h - pad.b)
      ctx.stroke()
      ctx.fillText(String(+v.toFixed(1)), x, h - pad.b + 5)
    }
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    for (let v = Math.ceil((100 - dy) / stepY) * stepY; v <= 100 + dy; v += stepY) {
      const y = Math.round(Y(v)) + 0.5
      ctx.beginPath()
      ctx.moveTo(pad.l, y)
      ctx.lineTo(w - pad.r, y)
      ctx.stroke()
      ctx.fillText(String(+v.toFixed(1)), pad.l - 6, y)
    }
    ctx.strokeStyle = 'rgba(230,237,243,0.35)'
    ctx.beginPath()
    ctx.moveTo(Math.round(cx) + 0.5, pad.t)
    ctx.lineTo(Math.round(cx) + 0.5, h - pad.b)
    ctx.moveTo(pad.l, Math.round(cy) + 0.5)
    ctx.lineTo(w - pad.r, Math.round(cy) + 0.5)
    ctx.stroke()
    ctx.fillStyle = MUTED
    ctx.textAlign = 'right'
    ctx.textBaseline = 'bottom'
    ctx.fillText('RS-RATIO →', w - pad.r - 4, h - pad.b - 4)
    ctx.save()
    ctx.translate(pad.l + 12, pad.t + 4)
    ctx.rotate(-Math.PI / 2)
    ctx.textAlign = 'right'
    ctx.textBaseline = 'top'
    ctx.fillText('RS-MOMENTUM →', 0, 0)
    ctx.restore()
    // quadrant names
    ctx.font = `700 15px ${FONT_LABEL}`
    const qLabel = (q: Quad, x: number, y: number, align: CanvasTextAlign, base: CanvasTextBaseline) => {
      ctx.fillStyle = rgba(QCOLOR[q], 0.9)
      ctx.shadowColor = rgba(QCOLOR[q], 0.8)
      ctx.shadowBlur = 8
      ctx.textAlign = align
      ctx.textBaseline = base
      ctx.fillText(q.toUpperCase(), x, y)
      ctx.shadowBlur = 0
    }
    qLabel('Improving', pad.l + 26, pad.t + 8, 'left', 'top')
    qLabel('Leading', w - pad.r - 10, pad.t + 8, 'right', 'top')
    qLabel('Lagging', pad.l + 26, h - pad.b - 10, 'left', 'bottom')
    qLabel('Weakening', w - pad.r - 110, h - pad.b - 10, 'right', 'bottom')

    // trails
    const focus = hover ?? pinned
    const hs: { name: string; x: number; y: number; rs: number; mom: number; prev?: [number, number] }[] = []
    const drawOne = (g: Group, pts: [number, number][], strong: boolean) => {
      if (!pts.length) return
      const head = pts[pts.length - 1]
      const c = QCOLOR[quadOf(head)]
      ctx.save()
      ctx.globalAlpha = focus && !strong ? 0.25 : 1
      ctx.strokeStyle = rgba(c, strong ? 1 : 0.75)
      ctx.lineWidth = strong ? 2.4 : 1.5
      ctx.lineJoin = 'round'
      ctx.beginPath()
      pts.forEach(([x, y], k) => (k ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))))
      ctx.stroke()
      ctx.fillStyle = rgba(c, 0.85)
      for (const [x, y] of pts.slice(0, -1)) {
        ctx.beginPath()
        ctx.arc(X(x), Y(y), strong ? 2.6 : 2, 0, Math.PI * 2)
        ctx.fill()
      }
      const hx = X(head[0])
      const hy = Y(head[1])
      ctx.fillStyle = rgba(c, 1)
      ctx.shadowColor = rgba(c, 1)
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.arc(hx, hy, strong ? 6 : 4.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0
      if (labels || strong) {
        ctx.font = `700 ${strong ? 13 : 11}px ${FONT_LABEL}`
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        const tw = ctx.measureText(g.name).width
        ctx.fillStyle = 'rgba(5,8,15,0.7)'
        ctx.fillRect(hx + 7, hy - 7, tw + 6, 14)
        ctx.fillStyle = strong ? '#fff' : 'rgba(230,237,243,0.9)'
        ctx.fillText(g.name, hx + 10, hy)
      }
      ctx.restore()
      hs.push({ name: g.name, x: hx, y: hy, rs: head[0], mom: head[1], prev: pts.length > 1 ? pts[pts.length - 2] : undefined })
    }
    for (const s of series) if (s.g.name !== focus) drawOne(s.g, s.pts, false)
    const f = series.find((s) => s.g.name === focus)
    if (f) {
      drawOne(f.g, f.pts, true)
      const head = f.pts[f.pts.length - 1]
      if (head) {
        const text = `${f.g.name} · ${f.g.n} stocks · RS-Ratio ${head[0].toFixed(2)} · RS-Mom ${head[1].toFixed(2)} · ${quadOf(head)}`
        ctx.font = `600 12px ${FONT_LABEL}`
        const tw = ctx.measureText(text).width + 16
        ctx.fillStyle = 'rgba(5,8,15,0.92)'
        ctx.strokeStyle = rgba(QCOLOR[quadOf(head)], 0.9)
        ctx.fillRect(pad.l + 8, h - pad.b - 34, tw, 22)
        ctx.strokeRect(pad.l + 8.5, h - pad.b - 33.5, tw - 1, 21)
        ctx.fillStyle = TEXT
        ctx.textAlign = 'left'
        ctx.textBaseline = 'middle'
        ctx.fillText(text, pad.l + 16, h - pad.b - 23)
      }
    }
    heads.current = hs
  }, [data, size, visible, trail, endIdx, firstValid, labels, hover, pinned, fontsReady])

  const nearest = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const mx = e.clientX - r.left
    const my = e.clientY - r.top
    let best: string | null = null
    let bd = 14
    for (const hd of heads.current) {
      const d = Math.hypot(hd.x - mx, hd.y - my)
      if (d < bd) {
        bd = d
        best = hd.name
      }
    }
    return best
  }

  // hover explanation for the graph: a group dot, a quadrant or an axis
  const explain = (el: HTMLElement, mx: number, my: number, name: string | null) => {
    const f = frame.current
    if (!f) return setTip(el, null)
    const hd = name ? heads.current.find((x) => x.name === name) : null
    if (hd) {
      const q = quadOf([hd.rs, hd.mom])
      const dir = hd.prev ? `${hd.rs >= hd.prev[0] ? 'gaining' : 'losing'} relative strength, momentum ${hd.mom >= hd.prev[1] ? 'rising' : 'falling'}` : ''
      return setTip(el, 'rot.head', `${hd.name} · ${q} · RS ${hd.rs.toFixed(2)}, momentum ${hd.mom.toFixed(2)}${dir ? ` · ${dir}` : ''} · click to pin`)
    }
    if (my > f.b) return setTip(el, 'rot.axisx')
    if (mx < f.l) return setTip(el, 'rot.axisy')
    if (mx > f.r || my < f.t) return setTip(el, null)
    const q: Quad = mx >= f.cx ? (my <= f.cy ? 'Leading' : 'Weakening') : my <= f.cy ? 'Improving' : 'Lagging'
    const names = heads.current.filter((x) => quadOf([x.rs, x.mom]) === q).map((x) => x.name)
    setTip(el, `rot.q.${q}`, names.length ? `${names.length} here: ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}` : 'no groups here now')
  }

  const enough = (t: number) => (data ? data.weeks >= t + 1 : false)
  const list = data ? [...data.groups].sort((a, b) => a.name.localeCompare(b.name)) : []

  return (
    <div className="rot">
      <div className="rot-top">
        <div className="seg" data-tip="rot.level">
          <button className={level === 'sector' ? 'on' : ''} onClick={() => setLevel('sector')}>Sectors</button>
          <button className={level === 'industry' ? 'on' : ''} onClick={() => setLevel('industry')}>Industries</button>
        </div>
        <div className="grow" />
        <span className="muted">Trail</span>
        {TRAILS.map((t) => (
          <button
            key={t}
            className={`chipbtn${trail === t ? ' on' : ''}`}
            disabled={!enough(t)}
            data-tip="rot.trail" data-tip-now={enough(t) ? `${t} weeks of trail` : 'needs more daily history (loads at the next morning start)'}
            onClick={() => {
              setTrail(t)
              localStorage.setItem('rrg.trail', String(t))
            }}
          >
            {t}W
          </button>
        ))}
        <button
          className={`chipbtn aa${labels ? ' on' : ''}`}
          data-tip="rot.labels"
          onClick={() => {
            setLabels(!labels)
            localStorage.setItem('rrg.labels', labels ? '0' : '1')
          }}
        >
          Aa
        </button>
      </div>
      <div className="rot-slider" data-tip="rot.slider">
        <input
          type="range"
          min={firstValid}
          max={last}
          value={endIdx}
          disabled={!data || last <= firstValid}
          onChange={(e) => {
            const v = Number(e.target.value)
            setEnd(v >= last ? null : v)
          }}
        />
        <span className="datepill">
          {data && data.dates[endIdx] ? fmtDay(data.dates[endIdx]) : '—'}
          {data?.live && endIdx === last ? ' · live' : ''}
        </span>
      </div>
      <div className="rot-body">
        <div className="rot-chart" ref={wrap}>
          <canvas
            ref={canvas}
            onMouseMove={(e) => {
              const n = nearest(e)
              setHover(n)
              const r = e.currentTarget.getBoundingClientRect()
              explain(e.currentTarget, e.clientX - r.left, e.clientY - r.top, n)
            }}
            onMouseLeave={() => setHover(null)}
            onClick={(e) => {
              const n = nearest(e)
              setPinned((p) => (n && p !== n ? n : null))
            }}
          />
          {!data && !error && <div className="rot-msg">Loading sector rotation…</div>}
          {error && <div className="rot-msg">Could not load: {error}</div>}
          {data && data.weeks === 0 && (
            <div className="rot-msg">Not enough daily history yet. It fills in after the first live start.</div>
          )}
          <span className="rot-max"><MaxBtn sel=".rot-chart" /></span>
        </div>
        <Gutter k="rot-side" dir="x" panel="next" sign={-1} min={200} max={640} />
        <aside className="rot-side">
          <div className="side-head" data-tip="rot.list">
            <span>
              {level === 'industry' ? 'INDUSTRIES' : 'SECTORS'} <b>{data?.groups.length ?? 0}</b>
            </span>
            <span>
              <a onClick={() => saveHidden(new Set())}>Show all</a>
              <a onClick={() => saveHidden(new Set(data?.groups.map((g) => g.name)))}>Hide all</a>
            </span>
          </div>
          <input className="side-filter" data-tip="rot.filter" placeholder="Filter sectors…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="quad-chips" data-tip="rot.chips">
            {QUADS.map((q) => (
              <button key={q} className={`qchip${quads.has(q) ? ' on' : ''}`} onClick={() => toggleQuad(q)}>
                <i style={{ background: rgba(QCOLOR[q], 1) }} />
                {q} {counts[q]}
              </button>
            ))}
          </div>
          <div className="glist">
            {list.map((g) => {
              const q = heads0.get(g.name)
              return (
                <button
                  key={g.name}
                  className={`gitem${hidden.has(g.name) ? ' off' : ''}${(hover ?? pinned) === g.name ? ' hot' : ''}`}
                  onClick={() => toggleGroup(g.name)}
                  onMouseEnter={() => setHover(g.name)}
                  onMouseLeave={() => setHover(null)}
                  data-tip="rot.list" data-tip-now={`${g.name} · ${g.n} F&O stocks${q ? ` · ${q}` : ''} · click to ${hidden.has(g.name) ? 'show' : 'hide'}`}
                >
                  <i style={{ background: q ? rgba(QCOLOR[q], 1) : MUTED }} />
                  {g.name}
                </button>
              )
            })}
          </div>
        </aside>
      </div>
    </div>
  )
}

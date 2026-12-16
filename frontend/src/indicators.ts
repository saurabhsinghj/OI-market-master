/** Standard chart indicators on candle arrays. Every series has one value per candle; null until it has enough bars. */

export type Candle = [number, number, number, number, number, number] // epoch s, o, h, l, c, volume
export type Series = (number | null)[]

const IST = 19800
export const sessionOf = (t: number) => Math.floor((t + IST) / 86400)

export function sma(v: number[], n: number): Series {
  const out: Series = new Array(v.length).fill(null)
  let s = 0
  for (let i = 0; i < v.length; i++) {
    s += v[i]
    if (i >= n) s -= v[i - n]
    if (i >= n - 1) out[i] = s / n
  }
  return out
}

/** exponential average seeded with the simple average of the first n values */
export function ema(v: number[], n: number): Series {
  const out: Series = new Array(v.length).fill(null)
  if (v.length < n) return out
  const k = 2 / (n + 1)
  let e = v.slice(0, n).reduce((a, b) => a + b, 0) / n
  out[n - 1] = e
  for (let i = n; i < v.length; i++) {
    e = v[i] * k + e * (1 - k)
    out[i] = e
  }
  return out
}

/** Wilder's RSI */
export function rsi(v: number[], n = 14): Series {
  const out: Series = new Array(v.length).fill(null)
  if (v.length <= n) return out
  let up = 0
  let dn = 0
  for (let i = 1; i <= n; i++) {
    const d = v[i] - v[i - 1]
    if (d > 0) up += d
    else dn -= d
  }
  up /= n
  dn /= n
  const val = () => (dn === 0 ? (up === 0 ? 50 : 100) : 100 - 100 / (1 + up / dn))
  out[n] = val()
  for (let i = n + 1; i < v.length; i++) {
    const d = v[i] - v[i - 1]
    up = (up * (n - 1) + Math.max(d, 0)) / n
    dn = (dn * (n - 1) + Math.max(-d, 0)) / n
    out[i] = val()
  }
  return out
}

export function macd(v: number[], fast = 12, slow = 26, sig = 9) {
  const f = ema(v, fast)
  const s = ema(v, slow)
  const line: Series = v.map((_, i) => (f[i] != null && s[i] != null ? f[i]! - s[i]! : null))
  const first = line.findIndex((x) => x != null)
  const signal: Series = new Array(v.length).fill(null)
  if (first >= 0) {
    const tail = ema(line.slice(first) as number[], sig)
    tail.forEach((x, j) => (signal[first + j] = x))
  }
  const hist: Series = line.map((x, i) => (x != null && signal[i] != null ? x - signal[i]! : null))
  return { line, signal, hist }
}

export function bollinger(v: number[], n = 20, mult = 2) {
  const mid = sma(v, n)
  const up: Series = new Array(v.length).fill(null)
  const lo: Series = new Array(v.length).fill(null)
  for (let i = n - 1; i < v.length; i++) {
    const m = mid[i]!
    let s = 0
    for (let j = i - n + 1; j <= i; j++) s += (v[j] - m) ** 2
    const sd = Math.sqrt(s / n)
    up[i] = m + mult * sd
    lo[i] = m - mult * sd
  }
  return { mid, up, lo }
}

/** Wilder's average true range */
export function atr(c: Candle[], n = 14): Series {
  const out: Series = new Array(c.length).fill(null)
  if (c.length < 2) return out
  const tr = c.map((x, i) => (i ? Math.max(x[2] - x[3], Math.abs(x[2] - c[i - 1][4]), Math.abs(x[3] - c[i - 1][4])) : x[2] - x[3]))
  if (c.length < n) return out
  let a = tr.slice(0, n).reduce((p, q) => p + q, 0) / n
  out[n - 1] = a
  for (let i = n; i < c.length; i++) {
    a = (a * (n - 1) + tr[i]) / n
    out[i] = a
  }
  return out
}

/** SuperTrend(n, mult): the trailing line and its direction (1 up, -1 down) */
export function supertrend(c: Candle[], n = 10, mult = 3) {
  const a = atr(c, n)
  const line: Series = new Array(c.length).fill(null)
  const dir: (1 | -1 | 0)[] = new Array(c.length).fill(0)
  let fu = 0
  let fl = 0
  let d: 1 | -1 = 1
  for (let i = 0; i < c.length; i++) {
    if (a[i] == null) continue
    const mid = (c[i][2] + c[i][3]) / 2
    const bu = mid + mult * a[i]!
    const bl = mid - mult * a[i]!
    const pc = i ? c[i - 1][4] : c[i][4]
    const started = line[i - 1] != null
    fu = !started || bu < fu || pc > fu ? bu : fu
    fl = !started || bl > fl || pc < fl ? bl : fl
    if (!started) d = c[i][4] >= mid ? 1 : -1
    else if (d === 1 && c[i][4] < fl) d = -1
    else if (d === -1 && c[i][4] > fu) d = 1
    line[i] = d === 1 ? fl : fu
    dir[i] = d
  }
  return { line, dir }
}

/** session VWAP with ±1σ and ±2σ volume-weighted bands; restarts each session (intraday charts) */
export function vwapBands(c: Candle[]) {
  const n = c.length
  const vw: Series = new Array(n).fill(null)
  const sd: Series = new Array(n).fill(null)
  let day = -1
  let pv = 0
  let vv = 0
  let pv2 = 0
  for (let i = 0; i < n; i++) {
    const s = sessionOf(c[i][0])
    if (s !== day) {
      day = s
      pv = vv = pv2 = 0
    }
    const tp = (c[i][2] + c[i][3] + c[i][4]) / 3
    pv += tp * c[i][5]
    pv2 += tp * tp * c[i][5]
    vv += c[i][5]
    if (vv > 0) {
      const m = pv / vv
      vw[i] = m
      sd[i] = Math.sqrt(Math.max(0, pv2 / vv - m * m))
    }
  }
  return { vw, sd }
}

/** every indicator the chart can draw, computed once per candle set */
export function computeAll(c: Candle[]) {
  const cl = c.map((x) => x[4])
  return {
    ema9: ema(cl, 9),
    ema21: ema(cl, 21),
    ema50: ema(cl, 50),
    ema200: ema(cl, 200),
    bb: bollinger(cl, 20, 2),
    st: supertrend(c, 10, 3),
    rsi: rsi(cl, 14),
    macd: macd(cl),
    vwap: vwapBands(c),
    volAvg: sma(c.map((x) => x[5]), 20),
  }
}
export type Indicators = ReturnType<typeof computeAll>

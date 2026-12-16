export type YMode = 'str' | 'pct'
export type BoardKind = 'bull' | 'bear'
export type Num = number | null

export interface StockRow {
  s: string
  n: string
  sec: string
  ind: string
  ltp: Num
  pct: Num
  str: Num
  o: Num
  h: Num
  l: Num
  pc: Num
  atr: Num
  w?: Num      // index weight % (index views)
  ctr?: Num    // contribution to the index in points (index views)
}

export interface BoardItem {
  s: string
  rank: number
  delta: number | null
  new: boolean
}

export interface OiInfo {
  tag: string | null
  oiPct: Num
  futPct: Num
  at: string
}

export interface Profile {
  w: number
  o: number
  bins: [number, number, number][]
}

export interface Sector {
  name: string
  score: Num
  pct: Num
  n: number
  adv: number
  dec: number
}

export interface Breadth {
  adv: number
  dec: number
  flat: number
  neutral: number
  total: number
}

export interface Progress {
  label: string
  done: number
  total: number
}

export type XView = 'stocks' | 'nifty50' | 'sensex30' | 'niftyopt' | 'sensexopt'

export interface Snapshot {
  type: 'snapshot'
  view?: XView
  title?: string
  mode: string
  phase: string
  live: boolean
  date: string
  minute: number
  asof: string
  sessionMinutes: number
  stocks: StockRow[]
  boards: Record<BoardKind, BoardItem[]>
  oi: Record<string, OiInfo>
  profiles: Record<string, Profile>
  sectors: Sector[]
  breadth: Breadth
  index: { name: string; ltp: Num; pct: Num; o?: Num; h?: Num; l?: Num; pc?: Num; atr?: Num } | null
  note: string
  progress: Progress | null
  paths: Record<YMode, Num[][]>
}

export interface Status {
  type: 'status'
  mode: string
  auth: { credentials: boolean; loggedIn: boolean; since: string | null }
  api: { usedToday: number; dailyBudget: number; lastMinute: number; perMinute: number; errors429: number }
  plan: string
  marketPhase: string
  now: string
  note: string
}

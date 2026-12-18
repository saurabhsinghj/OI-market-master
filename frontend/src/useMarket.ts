import { useCallback, useEffect, useRef, useState } from 'react'
import { alertFired } from './alertBus'
import { beat } from './fx'
import { checkAccess, viewer } from './viewer'
import type { Snapshot, Status, XView } from './types'

/** Full snapshot over REST, then minute ticks / meta / reload messages over the WebSocket. */
export function useMarket(view: XView) {
  const viewRef = useRef<XView>(view)
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [version, setVersion] = useState(0)
  const [status, setStatus] = useState<Status | null>(null)
  const [connected, setConnected] = useState(false)
  const [optTick, setOptTick] = useState(0)
  const [bus, setBus] = useState({ market: 0, news: 0, model: 0, ai: 0 })
  const ref = useRef<Snapshot | null>(null)
  const loading = useRef(false)
  const pending = useRef(false)

  const commit = (s: Snapshot, bump = true) => {
    ref.current = s
    setSnap(s)
    if (bump) setVersion((v) => v + 1)
  }

  const load = useCallback(async () => {
    if (loading.current) {
      pending.current = true
      return
    }
    loading.current = true
    try {
      const want = viewRef.current
      const r = await fetch(`/api/snapshot?view=${want}`, { cache: 'no-store' })
      const s = await r.json()
      if (want !== viewRef.current) pending.current = true          // switched view meanwhile
      else if (s && !s.empty && s.paths) commit(s as Snapshot)
      else setTimeout(load, 2000)
    } catch {
      setTimeout(load, 2000)
    } finally {
      loading.current = false
      if (pending.current) {
        pending.current = false
        load()
      }
    }
  }, [])

  const refreshStatus = useCallback(async () => {
    try {
      const r = await fetch('/api/status', { cache: 'no-store' })
      setStatus(await r.json())
    } catch {
      /* backend down; the WebSocket handler shows it */
    }
  }, [])

  useEffect(() => {
    let ws: WebSocket | null = null
    let stopped = false
    let timer: number | undefined

    const onMessage = (ev: MessageEvent) => {
      const msg = JSON.parse(ev.data)
      if (msg.type !== 'status' && msg.type !== 'meta') beat()
      const cur = ref.current
      if ((msg.type === 'tick' || msg.type === 'meta') && (msg.view ?? 'stocks') !== viewRef.current) return
      if (msg.type === 'viewreload') {
        if (msg.view === viewRef.current) load()
        return
      }
      if (msg.type === 'tick') {
        if (!cur || cur.date !== msg.date || cur.mode !== msg.mode || msg.minute > cur.minute + 1
            || msg.minute < cur.minute || msg.pstr.length !== cur.stocks.length) {
          load()
          return
        }
        const i: number = msg.minute
        for (let k = 0; k < msg.pstr.length; k++) {
          cur.paths.str[k][i] = msg.pstr[k]
          cur.paths.pct[k][i] = msg.ppct[k]
        }
        const { pstr: _a, ppct: _b, type: _c, ...rest } = msg
        commit({ ...cur, ...rest, type: 'snapshot', paths: cur.paths })
      } else if (msg.type === 'meta') {
        if (cur && cur.date === msg.date && cur.mode === msg.mode) {
          commit({ ...cur, note: msg.note, progress: msg.progress, phase: msg.phase }, false)
        } else load()
      } else if (msg.type === 'reload') {
        load()
        refreshStatus()
      } else if (msg.type === 'options') {
        setOptTick((v) => v + 1)
      } else if (msg.type === 'market' || msg.type === 'news' || msg.type === 'model' || msg.type === 'ai') {
        const key = msg.type as 'market' | 'news' | 'model' | 'ai'
        setBus((b) => ({ ...b, [key]: b[key] + 1 }))
      } else if (msg.type === 'status') {
        setStatus(msg)
      } else if (msg.type === 'alert' && msg.alert) {
        alertFired(msg.alert)
      }
    }

    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      ws = new WebSocket(`${proto}://${location.host}/ws`)
      ws.onopen = () => {
        setConnected(true)
        load()
      }
      ws.onmessage = onMessage
      ws.onclose = () => {
        setConnected(false)
        if (viewer.guest) checkAccess()
        if (!stopped) timer = window.setTimeout(connect, 2000)
      }
    }

    load()
    refreshStatus()
    connect()
    const poll = window.setInterval(refreshStatus, 10_000)
    return () => {
      stopped = true
      window.clearInterval(poll)
      window.clearTimeout(timer)
      ws?.close()
    }
  }, [load, refreshStatus])

  useEffect(() => {
    if (viewRef.current === view) return
    viewRef.current = view
    ref.current = null
    setSnap(null)
    load()
  }, [view, load])

  return { snap, version, status, connected, reload: load, refreshStatus, optTick, bus }
}

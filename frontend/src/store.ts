// Global Zustand store: live simulation state (from WebSocket) + UI state.
import { create } from 'zustand'
import { clearAccessPassword, getAccessPassword, WS_CLOSE_UNAUTHORIZED } from './access'
import { api } from './api'
import type { Alert, DemoState, StatePayload, WsEvent } from './types'

export type PageKey = 'overview' | 'simulation' | 'fleet' | 'tasks' | 'routes' | 'analytics' | 'alerts' | 'settings' | 'demo'

export const PAGE_KEYS: PageKey[] = ['overview', 'simulation', 'fleet', 'tasks', 'routes', 'analytics', 'alerts', 'settings', 'demo']

export interface FleetEvent {
  seq: number
  type: string
  sim_time: number
  message: string
  alert?: Alert
  raw: WsEvent
}

interface FleetStore {
  page: PageKey
  connected: boolean
  state: StatePayload | null
  events: FleetEvent[]
  selectedRobotId: string | null
  alertVersion: number
  unackedAlerts: number
  demo: DemoState | null
  setDemo: (demo: DemoState | null) => void
  setUnacked: (n: number) => void
  setPage: (page: PageKey) => void
  selectRobot: (id: string | null) => void
  applyState: (state: StatePayload) => void
  pushEvent: (event: WsEvent) => void
  setConnected: (connected: boolean) => void
}

function readHash(): PageKey {
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase() as PageKey
  return PAGE_KEYS.includes(hash) ? hash : 'overview'
}

let eventSeq = 0

export const useFleet = create<FleetStore>((set) => ({
  page: readHash(),
  connected: false,
  state: null,
  events: [],
  selectedRobotId: null,
  alertVersion: 0,
  unackedAlerts: 0,
  demo: null,
  setDemo: (demo) => set({ demo }),
  setUnacked: (n) => set({ unackedAlerts: n }),
  setPage: (page) => {
    const prev = useFleet.getState()
    if (window.location.hash !== `#/${page}`) window.location.hash = `#/${page}`
    set({ page })
    // Leaving the guided demo through global navigation exits it cleanly so the normal fleet
    // session is restored (Exit Demo does this explicitly first, so the guard avoids a double call).
    if (prev.page === 'demo' && page !== 'demo' && prev.demo?.active && typeof api.demoCancel === 'function') {
      api
        .demoCancel()
        .then((state) => useFleet.getState().setDemo(state))
        .catch(() => undefined)
    }
  },
  selectRobot: (id) => set({ selectedRobotId: id }),
  applyState: (state) => set({ state }),
  pushEvent: (data) => {
    const item: FleetEvent = {
      seq: ++eventSeq,
      type: String(data.type || 'EVENT'),
      sim_time: Number(data.sim_time ?? 0),
      message: String(data.message || data.type || ''),
      alert: data.alert,
      raw: data,
    }
    set((prev) => {
      const events = [item, ...prev.events].slice(0, 80)
      const update: Partial<FleetStore> = { events }
      if (item.alert) {
        update.alertVersion = prev.alertVersion + 1
        const unacked = item.alert.acknowledged ? prev.unackedAlerts : prev.unackedAlerts + 1
        update.unackedAlerts = unacked
      }
      return update
    })
  },
  setConnected: (connected) => set({ connected }),
}))

// ---------------------------------------------------------------- WebSocket client
let socket: WebSocket | null = null
let reconnectTimer: number | null = null
let intentionallyClosed = false

/**
 * Resolve the WebSocket endpoint.
 * - `VITE_WS_URL` (full ws:// or wss:// URL) wins when provided.
 * - Otherwise derive from `VITE_API_BASE_URL` (https → wss, http → ws) if set.
 * - Default: same host as the page (`wss://` on HTTPS, `ws://` on HTTP) — used by the
 *   single-service Render deployment and local development.
 */
export function resolveWebSocketUrl(): string {
  const explicit = (import.meta.env.VITE_WS_URL ?? '').trim()
  if (explicit) return explicit
  const apiBase = (import.meta.env.VITE_API_BASE_URL ?? '').trim()
  if (apiBase) {
    try {
      const url = new URL(apiBase, window.location.origin)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      const prefix = url.pathname.replace(/\/+$/, '')
      return `${url.protocol}//${url.host}${prefix}/ws`
    } catch {
      /* fall back to same-origin below */
    }
  }
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
  return `${proto}://${window.location.host}/ws`
}

export function connectSocket(): void {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return
  intentionallyClosed = false
  const ws = new WebSocket(resolveWebSocketUrl())
  socket = ws
  ws.onopen = () => {
    // Deployment-only access protection: when a shared password is configured on the backend,
    // the first WebSocket frame authenticates the socket (never put the password in the URL).
    const accessPassword = getAccessPassword()
    if (accessPassword) {
      try {
        ws.send(JSON.stringify({ type: 'auth', password: accessPassword }))
      } catch {
        /* ignore send errors; the server will close the socket if not authenticated */
      }
    }
    useFleet.getState().setConnected(true)
    // Resynchronise after (re)connecting: events may have been missed while offline, so
    // fetch a fresh full snapshot + alert summary over REST.
    api
      .state()
      .then((state) => useFleet.getState().applyState(state))
      .catch(() => undefined)
    api
      .alerts({ acknowledged: false, limit: 1 })
      .then((res) => useFleet.getState().setUnacked(res.unacknowledged))
      .catch(() => undefined)
    if (typeof api.demoState === 'function') {
      api
        .demoState()
        .then((demo) => useFleet.getState().setDemo(demo))
        .catch(() => undefined)
    }
  }
  ws.onclose = (ev?: CloseEvent) => {
    if (socket !== ws) return // a newer socket already replaced this one
    socket = null
    useFleet.getState().setConnected(false)
    if (ev?.code === WS_CLOSE_UNAUTHORIZED) {
      // The shared password was rejected (e.g. it was rotated on the server): forget it and
      // reload so the unlock screen asks again instead of reconnect-looping forever.
      clearAccessPassword()
      if (typeof window !== 'undefined') window.location.reload()
      return
    }
    if (!intentionallyClosed) {
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      reconnectTimer = window.setTimeout(() => connectSocket(), 1500)
    }
  }
  ws.onerror = () => {
    try {
      ws.close()
    } catch {
      /* ignore */
    }
  }
  ws.onmessage = (raw) => {
    try {
      const msg = JSON.parse(raw.data as string)
      if (msg.type === 'state' && msg.data) {
        useFleet.getState().applyState(msg.data as StatePayload)
      } else if (msg.type === 'event' && msg.data) {
        useFleet.getState().pushEvent(msg.data as WsEvent)
      } else if (msg.type === 'demo' && msg.data) {
        useFleet.getState().setDemo(msg.data as DemoState)
      }
    } catch {
      /* ignore malformed frames */
    }
  }
}

export function disconnectSocket(): void {
  intentionallyClosed = true
  if (reconnectTimer) window.clearTimeout(reconnectTimer)
  reconnectTimer = null
  const current = socket
  socket = null
  try {
    current?.close()
  } catch {
    /* ignore */
  }
  useFleet.getState().setConnected(false)
}

window.addEventListener('hashchange', () => {
  useFleet.getState().setPage(readHash())
})

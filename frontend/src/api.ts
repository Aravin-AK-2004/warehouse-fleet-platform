// Thin typed REST client for the fleet management backend.
import { ACCESS_HEADER, getAccessPassword } from './access'
import type {
  Alert,
  AlertList,
  AllocationPreview,
  AnalyticsSummary,
  AssignmentRow,
  CommunicationStatus,
  DemoScenarioMeta,
  DemoState,
  EngineSettings,
  LogEntry,
  ReplayData,
  ReplaySessionInfo,
  Robot,
  RobotHistory,
  RobotType,
  RouteInfo,
  RoutePreviewResult,
  SimulationSessionRow,
  StatePayload,
  Task,
  TaskBreakdownEntry,
  TimeseriesSample,
  Warehouse,
} from './types'

// Optional build-time API origin (e.g. https://api.example.com) for split frontend/backend hosting.
// When empty (default) all requests stay same-origin, which is what the single-service Render
// deployment (FastAPI serving frontend/dist) uses.
const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').trim()
export const API_BASE_URL = RAW_API_BASE.replace(/\/+$/, '')

/** Resolve an API path (starting with /api/...) against the configured base URL. */
export function apiUrl(path: string): string {
  return API_BASE_URL ? `${API_BASE_URL}${path}` : path
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (method !== 'GET' && method !== 'HEAD') {
    // Deployment-only shared-password protection: write APIs require the header when enabled.
    const accessPassword = getAccessPassword()
    if (accessPassword) headers[ACCESS_HEADER] = accessPassword
  }
  const hasHeaders = Object.keys(headers).length > 0
  try {
    res = await fetch(apiUrl(path), {
      method,
      headers: hasHeaders ? headers : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the backend API. Is the server running?')
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const data = await res.json()
      if (typeof data?.detail === 'string') detail = data.detail
      else if (Array.isArray(data?.detail)) {
        detail = data.detail.map((d: any) => `${(d.loc || []).slice(1).join('.')}: ${d.msg}`).join('; ')
      }
    } catch {
      /* ignore body parse errors */
    }
    throw new ApiError(res.status, detail)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export interface CreateTaskPayload {
  type: string
  pickup_location_id: string
  destination_location_id?: string | null
  priority?: number
  auto_assign?: boolean
  estimated_duration?: number | null
}

export const api = {
  // deployment access protection (shared password configured on the backend)
  accessStatus: () => request<{ protected: boolean }>('GET', '/api/access/status'),
  verifyAccess: async (password: string): Promise<boolean> => {
    let res: Response
    try {
      res = await fetch(apiUrl('/api/access/verify'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [ACCESS_HEADER]: password },
        body: '{}',
      })
    } catch {
      throw new ApiError(0, 'Cannot reach the backend API. Is the server running?')
    }
    if (res.status === 401) return false
    if (!res.ok) throw new ApiError(res.status, `${res.status} ${res.statusText}`)
    return true
  },

  // simulation
  state: () => request<StatePayload>('GET', '/api/simulation/state'),
  start: () => request<StatePayload>('POST', '/api/simulation/start'),
  pause: () => request<StatePayload>('POST', '/api/simulation/pause'),
  resume: () => request<StatePayload>('POST', '/api/simulation/resume'),
  reset: (seed?: number) => request<StatePayload>('POST', '/api/simulation/reset', seed === undefined ? {} : { seed }),
  setSpeed: (speed: number) => request<StatePayload>('POST', '/api/simulation/speed', { speed }),
  logs: (limit = 120) => request<{ logs: LogEntry[]; live_events: unknown[] }>('GET', `/api/simulation/logs?limit=${limit}`),
  sessions: () => request<SimulationSessionRow[]>('GET', '/api/simulation/sessions'),
  addObstacle: (x: number, y: number) => request<{ ok: boolean; message: string }>('POST', '/api/simulation/obstacles', { x, y }),
  removeObstacle: (x: number, y: number) => request<{ ok: boolean; message: string }>('DELETE', `/api/simulation/obstacles/${x}/${y}`),

  // warehouse / meta
  warehouse: () => request<Warehouse>('GET', '/api/warehouse'),
  robotTypes: () => request<RobotType[]>('GET', '/api/robot-types'),
  communication: () => request<CommunicationStatus>('GET', '/api/system/communication'),

  // robots
  robots: () => request<Robot[]>('GET', '/api/robots'),
  addRobot: (payload: { type: string; name?: string; x?: number; y?: number; battery?: number }) =>
    request<Robot>('POST', '/api/robots', payload),
  removeRobot: (id: string) => request<{ ok: boolean; message: string }>('DELETE', `/api/robots/${id}`),
  failRobot: (id: string) => request<{ ok: boolean; message: string }>('POST', `/api/robots/${id}/failure`),
  commFailRobot: (id: string, duration = 15) =>
    request<{ ok: boolean; message: string }>('POST', `/api/robots/${id}/comm-failure`, { duration }),
  recoverRobot: (id: string) => request<{ ok: boolean; message: string }>('POST', `/api/robots/${id}/recover`),
  robotHistory: (id: string) => request<RobotHistory>('GET', `/api/robots/${id}/history`),

  // tasks
  tasks: () => request<Task[]>('GET', '/api/tasks'),
  createTask: (payload: CreateTaskPayload) => request<Task>('POST', '/api/tasks', payload),
  generateTasks: (count: number, auto_assign = true) =>
    request<{ ok: boolean; message: string; tasks: Task[] }>('POST', '/api/tasks/generate', { count, auto_assign }),
  assignTask: (id: string, robotId?: string) =>
    request<{ ok: boolean; message: string }>('POST', `/api/tasks/${id}/assign`, robotId ? { robot_id: robotId } : {}),
  cancelTask: (id: string) => request<{ ok: boolean; message: string }>('POST', `/api/tasks/${id}/cancel`),
  taskAllocation: (id: string) => request<AllocationPreview>('GET', `/api/tasks/${id}/allocation`),
  taskAssignments: (id: string) => request<AssignmentRow[]>('GET', `/api/tasks/${id}/assignments`),

  // routes
  routes: () => request<RouteInfo[]>('GET', '/api/routes'),
  previewRoute: (payload: { start: [number, number]; goal: [number, number]; blocked?: [number, number][] }) =>
    request<RoutePreviewResult>('POST', '/api/routes/preview', payload),

  // alerts
  alerts: (params?: { acknowledged?: boolean; category?: string; severity?: string; limit?: number }) => {
    const q = new URLSearchParams()
    if (params?.acknowledged !== undefined) q.set('acknowledged', String(params.acknowledged))
    if (params?.category) q.set('category', params.category)
    if (params?.severity) q.set('severity', params.severity)
    q.set('limit', String(params?.limit ?? 200))
    return request<AlertList>('GET', `/api/alerts?${q.toString()}`)
  },
  ackAlert: (id: number) => request<{ ok: boolean; alert: Alert }>('POST', `/api/alerts/${id}/acknowledge`),
  ackAllAlerts: () => request<{ ok: boolean; acknowledged: number; message: string }>('POST', '/api/alerts/acknowledge-all'),

  // analytics
  analyticsSummary: () => request<AnalyticsSummary>('GET', '/api/analytics/summary'),
  analyticsTimeseries: () => request<{ samples: TimeseriesSample[]; interval_seconds: number }>('GET', '/api/analytics/timeseries'),
  analyticsTasks: () => request<{ breakdown: Record<string, TaskBreakdownEntry>; completed: Task[] }>('GET', '/api/analytics/tasks'),
  exportCsvUrl: () => apiUrl('/api/analytics/export.csv'),

  // settings
  settings: () => request<{ settings: EngineSettings; speed: number }>('GET', '/api/settings'),
  updateSettings: (payload: Partial<EngineSettings>) =>
    request<{ settings: EngineSettings; speed: number }>('PUT', '/api/settings', payload),

  // session replay
  replaySessions: () => request<ReplaySessionInfo[]>('GET', '/api/replay/sessions'),
  replaySession: (id: number) => request<ReplayData>('GET', `/api/replay/sessions/${id}`),

  // guided live demonstration
  demoScenarios: () => request<DemoScenarioMeta[]>('GET', '/api/demo/scenarios'),
  demoState: () => request<DemoState>('GET', '/api/demo/state'),
  demoStart: (scenarioId: string, autoplay = true) =>
    request<DemoState>('POST', '/api/demo/start', { scenario_id: scenarioId, autoplay }),
  demoPause: () => request<DemoState>('POST', '/api/demo/pause'),
  demoResume: () => request<DemoState>('POST', '/api/demo/resume'),
  demoRestart: (autoplay = true) => request<DemoState>('POST', '/api/demo/restart', { autoplay }),
  demoNext: (autoplay = true) => request<DemoState>('POST', '/api/demo/next', { autoplay }),
  demoPrevious: (autoplay = true) => request<DemoState>('POST', '/api/demo/previous', { autoplay }),
  demoAdvance: () => request<DemoState>('POST', '/api/demo/advance'),
  demoReset: (autoplay = true) => request<DemoState>('POST', '/api/demo/reset', { autoplay }),
  demoCancel: () => request<DemoState>('POST', '/api/demo/cancel'),
}

export type Api = typeof api

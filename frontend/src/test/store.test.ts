import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAccessPassword, setAccessPassword } from '../access'
import { makeRobot, makeState } from './fixtures'

const mockApi = vi.hoisted(() => ({
  state: vi.fn(),
  alerts: vi.fn(),
  demoState: vi.fn(),
  demoCancel: vi.fn(),
}))
vi.mock('../api', () => ({ api: mockApi }))

import { connectSocket, disconnectSocket, useFleet } from '../store'

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeWebSocket[] = []
  url: string
  readyState = FakeWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  send = vi.fn()
  close = vi.fn(() => {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.()
  })

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.()
  }

  emit(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }
}

const flush = async () => {
  await Promise.resolve()
  await Promise.resolve()
}

describe('fleet store and websocket client', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    FakeWebSocket.instances = []
    vi.stubGlobal('WebSocket', FakeWebSocket)
    mockApi.state.mockReset().mockResolvedValue(makeState({ sim_time: 33 }))
    mockApi.alerts.mockReset().mockResolvedValue({ alerts: [], unacknowledged: 4, unacknowledged_by_severity: {} })
    mockApi.demoState.mockReset().mockResolvedValue({ active: false, status: 'idle', history: [] })
    mockApi.demoCancel.mockReset().mockResolvedValue({ active: false, status: 'idle', history: [] })
    useFleet.setState({
      page: 'overview',
      connected: false,
      state: null,
      events: [],
      selectedRobotId: null,
      alertVersion: 0,
      unackedAlerts: 0,
      demo: null,
    })
  })

  afterEach(() => {
    disconnectSocket()
    clearAccessPassword()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('connects, resynchronises over REST and applies streamed state', async () => {
    connectSocket()
    const ws = FakeWebSocket.instances[0]
    expect(ws.url).toContain('/ws')
    ws.open()
    expect(useFleet.getState().connected).toBe(true)
    await flush()
    expect(mockApi.state).toHaveBeenCalledTimes(1)
    expect(useFleet.getState().state?.sim_time).toBe(33)
    expect(mockApi.alerts).toHaveBeenCalledWith({ acknowledged: false, limit: 1 })
    expect(useFleet.getState().unackedAlerts).toBe(4)

    const live = makeState({ sim_time: 40, robots: [makeRobot({ battery: 71 })] })
    ws.emit({ type: 'state', data: live })
    expect(useFleet.getState().state?.sim_time).toBe(40)
    expect(useFleet.getState().state?.robots[0].battery).toBe(71)
  })

  it('records events and increments alert counters for alert events only', () => {
    useFleet.getState().pushEvent({ type: 'TASK_CREATED', sim_time: 1, message: 'Task T-0001 created' })
    expect(useFleet.getState().events).toHaveLength(1)
    expect(useFleet.getState().alertVersion).toBe(0)
    expect(useFleet.getState().unackedAlerts).toBe(0)

    useFleet.getState().pushEvent({
      type: 'ROBOT_FAILED',
      sim_time: 2,
      message: 'Spark-1 failed',
      alert: {
        id: 9,
        category: 'ROBOT_FAILURE',
        severity: 'CRITICAL',
        title: 'Robot failure',
        message: 'Spark-1 failed',
        robot_id: 'R-01',
        task_id: null,
        sim_time: 2,
        created_at: null,
        acknowledged: false,
        acknowledged_at: null,
      },
    })
    expect(useFleet.getState().alertVersion).toBe(1)
    expect(useFleet.getState().unackedAlerts).toBe(1)
    expect(useFleet.getState().events[0].message).toBe('Spark-1 failed')
    expect(useFleet.getState().events[0].alert?.severity).toBe('CRITICAL')
  })

  it('caps the in-memory event buffer at 80 items', () => {
    for (let i = 0; i < 100; i++) {
      useFleet.getState().pushEvent({ type: 'TASK_CREATED', sim_time: i, message: `event ${i}` })
    }
    const events = useFleet.getState().events
    expect(events).toHaveLength(80)
    expect(events[0].message).toBe('event 99')
    expect(events[79].message).toBe('event 20')
  })

  it('updates hash-based routing and selection', () => {
    useFleet.getState().setPage('analytics')
    expect(window.location.hash).toBe('#/analytics')
    expect(useFleet.getState().page).toBe('analytics')
    useFleet.getState().selectRobot('R-03')
    expect(useFleet.getState().selectedRobotId).toBe('R-03')
  })

  it('synchronises guided demo state over REST and WebSocket demo messages', async () => {
    connectSocket()
    const ws = FakeWebSocket.instances[0]
    ws.open()
    await flush()
    expect(mockApi.demoState).toHaveBeenCalledTimes(1)
    expect(useFleet.getState().demo?.status).toBe('idle')
    expect(useFleet.getState().demo?.active).toBe(false)

    ws.emit({
      type: 'demo',
      data: { active: true, status: 'running', scenario_id: 'collision_avoidance', progress: 25, history: [] },
    })
    expect(useFleet.getState().demo?.active).toBe(true)
    expect(useFleet.getState().demo?.status).toBe('running')
    expect(useFleet.getState().demo?.scenario_id).toBe('collision_avoidance')

    ws.emit({ type: 'demo', data: { active: false, status: 'idle', scenario_id: null, history: [] } })
    expect(useFleet.getState().demo?.active).toBe(false)
    expect(useFleet.getState().demo?.status).toBe('idle')
  })

  it('exits an active demo cleanly when navigating away from the demo page', async () => {
    useFleet.setState({ page: 'demo', demo: { active: true, status: 'running', history: [] } as any })
    useFleet.getState().setPage('overview')
    expect(useFleet.getState().page).toBe('overview')
    expect(mockApi.demoCancel).toHaveBeenCalledTimes(1)
    await flush()
    expect(useFleet.getState().demo?.status).toBe('idle')
  })

  it('does not cancel the demo when navigating while no demo is active', async () => {
    useFleet.setState({ page: 'demo', demo: { active: false, status: 'idle', history: [] } as any })
    useFleet.getState().setPage('overview')
    expect(mockApi.demoCancel).not.toHaveBeenCalled()
  })

  it('sends the WebSocket auth frame only when a shared access password is stored', async () => {
    setAccessPassword('ws-shared-pw')
    connectSocket()
    const authed = FakeWebSocket.instances[0]
    authed.open()
    await flush()
    expect(authed.send).toHaveBeenCalledWith(JSON.stringify({ type: 'auth', password: 'ws-shared-pw' }))
    expect(authed.url).toContain('/ws')
    expect(authed.url).not.toContain('ws-shared-pw') // password never appears in the URL
    disconnectSocket()
    clearAccessPassword()
    FakeWebSocket.instances = []

    connectSocket()
    const open = FakeWebSocket.instances[0]
    open.open()
    await flush()
    expect(open.send).not.toHaveBeenCalled()
  })

  it('reconnects after an unexpected close and stops reconnecting after disconnectSocket', () => {
    connectSocket()
    const first = FakeWebSocket.instances[0]
    first.open()
    first.onclose?.()
    expect(useFleet.getState().connected).toBe(false)
    vi.advanceTimersByTime(1600)
    expect(FakeWebSocket.instances).toHaveLength(2)
    const second = FakeWebSocket.instances[1]
    second.open()
    expect(useFleet.getState().connected).toBe(true)

    disconnectSocket()
    expect(second.close).toHaveBeenCalled()
    expect(useFleet.getState().connected).toBe(false)
    vi.advanceTimersByTime(5000)
    expect(FakeWebSocket.instances).toHaveLength(2) // no further reconnect attempts
  })
})

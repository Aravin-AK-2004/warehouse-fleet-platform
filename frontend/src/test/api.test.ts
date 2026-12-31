import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearAccessPassword, setAccessPassword } from '../access'
import { ApiError, api } from '../api'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('api client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    clearAccessPassword()
  })

  it('attaches the shared access password header to write requests only when configured', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)
    setAccessPassword('shared-secret')
    await api.state()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/simulation/state', { method: 'GET', headers: undefined, body: undefined })
    await api.pause()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/simulation/pause', {
      method: 'POST',
      headers: { 'X-Access-Password': 'shared-secret' },
      body: undefined,
    })
    await api.createTask({ type: 'CLEANING', pickup_location_id: 'cleaning-1' })
    expect(fetchMock).toHaveBeenLastCalledWith('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Password': 'shared-secret' },
      body: JSON.stringify({ type: 'CLEANING', pickup_location_id: 'cleaning-1' }),
    })
  })

  it('verifies the access password through the protected endpoint', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ ok: true, protected: true }))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Access password required' }, 401))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.verifyAccess('right-pw')).resolves.toBe(true)
    expect(fetchMock).toHaveBeenLastCalledWith('/api/access/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Password': 'right-pw' },
      body: '{}',
    })
    await expect(api.verifyAccess('wrong-pw')).resolves.toBe(false)
    await expect(api.accessStatus()).rejects.toBeInstanceOf(ApiError)
  })

  it('sends JSON payloads with the right method and URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'T-0001', status: 'ASSIGNED' }))
    vi.stubGlobal('fetch', fetchMock)
    const res = await api.createTask({ type: 'PICKING', pickup_location_id: 'pickup-1', destination_location_id: 'destination-1', priority: 4 })
    expect(res.id).toBe('T-0001')
    expect(fetchMock).toHaveBeenCalledWith('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'PICKING', pickup_location_id: 'pickup-1', destination_location_id: 'destination-1', priority: 4 }),
    })
  })

  it('omits body and content-type for GET requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ status: 'ok' }))
    vi.stubGlobal('fetch', fetchMock)
    await api.state()
    expect(fetchMock).toHaveBeenCalledWith('/api/simulation/state', { method: 'GET', headers: undefined, body: undefined })
  })

  it('surfaces string error details as ApiError with status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ detail: 'Robot R-01 rejected: missing capability: clean' }, 409)))
    await expect(api.assignTask('T-0001', 'R-01')).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      message: 'Robot R-01 rejected: missing capability: clean',
    })
    try {
      await api.assignTask('T-0001', 'R-01')
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError)
    }
  })

  it('joins Pydantic validation error arrays into a readable message', async () => {
    const detail = [{ loc: ['body', 'priority'], msg: 'Input should be less than or equal to 5', type: 'less_than_equal' }]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ detail }, 422)))
    await expect(api.createTask({ type: 'PICKING', pickup_location_id: 'pickup-1', priority: 9 })).rejects.toThrow(
      'priority: Input should be less than or equal to 5',
    )
  })

  it('wraps network failures in a friendly ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(api.robots()).rejects.toMatchObject({ status: 0, message: expect.stringContaining('Cannot reach the backend API') })
  })

  it('builds query strings for alert filters and replay endpoints', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ alerts: [], unacknowledged: 0 }))
    vi.stubGlobal('fetch', fetchMock)
    await api.alerts({ acknowledged: false, category: 'ROBOT_FAILURE', severity: 'CRITICAL', limit: 5 })
    const url = fetchMock.mock.calls[0][0] as string
    expect(url).toContain('/api/alerts?')
    expect(url).toContain('acknowledged=false')
    expect(url).toContain('category=ROBOT_FAILURE')
    expect(url).toContain('severity=CRITICAL')
    expect(url).toContain('limit=5')
    fetchMock.mockResolvedValueOnce(jsonResponse({ frames: [] }))
    await api.replaySession(7)
    expect(fetchMock).toHaveBeenLastCalledWith('/api/replay/sessions/7', { method: 'GET', headers: undefined, body: undefined })
    expect(api.exportCsvUrl()).toBe('/api/analytics/export.csv')
  })
})

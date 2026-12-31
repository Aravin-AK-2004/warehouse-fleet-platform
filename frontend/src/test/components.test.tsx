import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAccessPassword, getAccessPassword } from '../access'
import { makeAlert, makeState } from './fixtures'

const mockApi = vi.hoisted(() => ({
  alerts: vi.fn(),
  ackAlert: vi.fn(),
  ackAllAlerts: vi.fn(),
  analyticsSummary: vi.fn(),
  start: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  reset: vi.fn(),
  setSpeed: vi.fn(),
  generateTasks: vi.fn(),
  verifyAccess: vi.fn(),
}))
vi.mock('../api', () => ({ api: mockApi }))

import AccessGate from '../components/AccessGate'
import Layout, { SimControls } from '../components/Layout'
import Alerts from '../pages/Alerts'
import Overview from '../pages/Overview'
import { useFleet } from '../store'

const emptyAlerts = { alerts: [], unacknowledged: 0, unacknowledged_by_severity: {} }

const minimalSummary = {
  stats: makeState().stats,
  robots: [],
  task_breakdown: {},
  history: [],
  database: {
    alerts_total: 0,
    alerts_unacknowledged: 0,
    assignments_total: 0,
    reassignments: 0,
    completed_assignments: 0,
    sessions_total: 1,
  },
  session: { id: 3, seed: 42, speed: 1, paused: false },
}

describe('fleet UI components', () => {
  beforeEach(() => {
    mockApi.alerts.mockReset().mockResolvedValue(emptyAlerts)
    mockApi.ackAlert.mockReset().mockResolvedValue({ ok: true })
    mockApi.ackAllAlerts.mockReset().mockResolvedValue({ ok: true, acknowledged: 1, message: 'done' })
    mockApi.analyticsSummary.mockReset().mockResolvedValue(minimalSummary)
    mockApi.start.mockReset().mockResolvedValue(makeState({ paused: false }))
    mockApi.pause.mockReset().mockResolvedValue(makeState({ paused: true }))
    mockApi.setSpeed.mockReset().mockResolvedValue(makeState({ speed: 2 }))
    mockApi.generateTasks.mockReset().mockResolvedValue({ ok: true, tasks: [] })
    mockApi.verifyAccess.mockReset()
    clearAccessPassword()
    useFleet.setState({
      page: 'overview',
      connected: true,
      state: makeState(),
      events: [],
      selectedRobotId: null,
      alertVersion: 0,
      unackedAlerts: 0,
    })
  })

  it('renders the application shell with navigation, clock and live state', async () => {
    render(
      <Layout>
        <div>page-body</div>
      </Layout>,
    )
    expect(screen.getByText('Fleet Overview')).toBeInTheDocument()
    expect(screen.getByText('page-body')).toBeInTheDocument()
    expect(screen.getByText('SIM 00:12')).toBeInTheDocument()
    expect(screen.getAllByText('RUNNING').length).toBeGreaterThan(0)
    expect(screen.getAllByText('3D Simulation').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Analytics & Reports').length).toBeGreaterThan(0)
    expect(screen.getAllByText('System Settings').length).toBeGreaterThan(0)
    await waitFor(() => expect(mockApi.alerts).toHaveBeenCalled())
  })

  it('starts, pauses and changes speed through the simulation controls', async () => {
    useFleet.setState({ state: makeState({ paused: true, sim_time: 0, speed: 1 }) })
    const { rerender } = render(<SimControls />)
    fireEvent.click(screen.getByRole('button', { name: /start/i }))
    await waitFor(() => expect(mockApi.start).toHaveBeenCalledTimes(1))

    useFleet.setState({ state: makeState({ paused: false, sim_time: 12, speed: 1 }) })
    rerender(<SimControls />)
    fireEvent.click(screen.getByRole('button', { name: /pause/i }))
    await waitFor(() => expect(mockApi.pause).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: '2×' }))
    await waitFor(() => expect(mockApi.setSpeed).toHaveBeenCalledWith(2))
    fireEvent.click(screen.getByRole('button', { name: /reset/i }))
    await waitFor(() => expect(mockApi.reset).toHaveBeenCalledTimes(1))
  })

  it('renders the overview dashboard from live state and acknowledges alerts', async () => {
    const alert = makeAlert({ id: 7, title: 'Low battery', message: 'Spark-1 battery low at 24.5%' })
    mockApi.alerts.mockResolvedValue({ alerts: [alert], unacknowledged: 1, unacknowledged_by_severity: { WARNING: 1 } })
    render(<Overview />)
    expect(screen.getByText('Live Fleet Status')).toBeInTheDocument()
    expect(screen.getByText('Spark-1')).toBeInTheDocument()
    expect(screen.getByText('Picker-1')).toBeInTheDocument()
    expect(screen.getAllByText('Fleet Trends').length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.getAllByText('Low battery').length).toBeGreaterThan(0))
    expect(screen.getByText('1 unacknowledged')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /generate 3 sample tasks/i }))
    await waitFor(() => expect(mockApi.generateTasks).toHaveBeenCalledWith(3, true))
  })

  it('unlocks the deployment access gate with the shared password and stores it for the tab session', async () => {
    mockApi.verifyAccess.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const onUnlocked = vi.fn()
    render(<AccessGate onUnlocked={onUnlocked} />)
    const input = screen.getByLabelText(/access password/i)
    fireEvent.change(input, { target: { value: 'wrong' } })
    fireEvent.click(screen.getByRole('button', { name: /unlock demo/i }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toMatch(/incorrect access password/i)
    expect(onUnlocked).not.toHaveBeenCalled()
    expect(getAccessPassword()).toBe('')

    fireEvent.change(input, { target: { value: 'correct-secret' } })
    fireEvent.click(screen.getByRole('button', { name: /unlock demo/i }))
    await waitFor(() => expect(mockApi.verifyAccess).toHaveBeenLastCalledWith('correct-secret'))
    await waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1))
    expect(getAccessPassword()).toBe('correct-secret')
  })

  it('launches the guided live demo from the dashboard', async () => {
    render(<Overview />)
    const button = screen.getByRole('button', { name: /launch live demo/i })
    expect(button).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /open 3d simulation/i })).toBeInTheDocument()
    fireEvent.click(button)
    expect(useFleet.getState().page).toBe('demo')
    expect(window.location.hash).toBe('#/demo')
  })

  it('lists alerts, filters by acknowledgement and acknowledges them', async () => {
    const open = makeAlert({ id: 11, title: 'Robot failure', message: 'Spark-1 failed: manual', severity: 'CRITICAL', category: 'ROBOT_FAILURE' })
    const done = makeAlert({ id: 12, title: 'Task completed', message: 'Task T-0001 completed', severity: 'INFO', category: 'TASK_COMPLETION', acknowledged: true })
    mockApi.alerts.mockResolvedValue({ alerts: [open, done], unacknowledged: 1, unacknowledged_by_severity: { CRITICAL: 1 } })
    render(<Alerts />)
    await waitFor(() => expect(screen.getByText('Robot failure')).toBeInTheDocument())
    expect(screen.getByText('Task completed')).toBeInTheDocument()
    expect(screen.getByText('1 unacknowledged')).toBeInTheDocument()
    // filter tab + acknowledged badge on the already-acknowledged alert
    expect(screen.getAllByText('Acknowledged').length).toBeGreaterThanOrEqual(2)

    const ackButtons = screen.getAllByRole('button', { name: /^acknowledge$/i })
    expect(ackButtons).toHaveLength(1)
    fireEvent.click(ackButtons[0])
    await waitFor(() => expect(mockApi.ackAlert).toHaveBeenCalledWith(11))

    fireEvent.click(screen.getByRole('button', { name: /acknowledge all/i }))
    await waitFor(() => expect(mockApi.ackAllAlerts).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Unacknowledged' }))
    await waitFor(() =>
      expect(mockApi.alerts).toHaveBeenLastCalledWith(
        expect.objectContaining({ acknowledged: false, limit: 200 }),
      ),
    )
  })
})

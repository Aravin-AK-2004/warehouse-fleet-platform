import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeState, makeTask, makeRobot, makeWarehouse } from './fixtures'
import type { DemoReport, DemoScenarioMeta, DemoState, ReplayData, ReplaySessionInfo } from '../types'

const mockApi = vi.hoisted(() => ({
  warehouse: vi.fn(),
  demoScenarios: vi.fn(),
  demoState: vi.fn(),
  demoStart: vi.fn(),
  demoPause: vi.fn(),
  demoResume: vi.fn(),
  demoRestart: vi.fn(),
  demoNext: vi.fn(),
  demoPrevious: vi.fn(),
  demoAdvance: vi.fn(),
  demoReset: vi.fn(),
  demoCancel: vi.fn(),
  setSpeed: vi.fn(),
  replaySessions: vi.fn(),
  replaySession: vi.fn(),
}))
vi.mock('../api', () => ({ api: mockApi }))

vi.mock('../three/WarehouseScene', async () => {
  const React = await import('react')
  return {
    default: (props: any) =>
      React.createElement('div', {
        'data-testid': 'warehouse-scene',
        'data-robots': props.robots?.length ?? 0,
        'data-obstacles': props.obstacles?.length ?? 0,
      }),
  }
})

import Demo from '../pages/Demo'
import { useFleet } from '../store'

const stage = (id: string, title: string, what: string, why = 'because', algorithm = 'A*', expected = 'result') => ({
  id,
  title,
  what,
  why,
  algorithm,
  expected,
})

const meta1: DemoScenarioMeta = {
  id: 'intelligent_allocation',
  number: 1,
  title: 'Intelligent Task Allocation',
  short: 'Weighted, capability-aware allocation',
  objective: 'Demonstrate automatic task assignment.',
  description: 'An 8-robot mixed fleet receives 12 warehouse tasks with priorities from 1 to 5.',
  expected_result: 'Suitable robots receive tasks.',
  algorithms: ['Capability validation', 'Weighted scoring'],
  seed: 101,
  default_speed: 2,
  stages: [
    stage('fleet_ready', 'Initialize 8 robots', 'Eight robots are placed in their bays.'),
    stage('tasks_created', 'Create 12 prioritized tasks', 'Twelve tasks are created with priorities 1–5.'),
    stage('initial_allocated', 'Initial allocation', 'Capability validation and weighted scoring run for each task.'),
  ],
}

const meta6: DemoScenarioMeta = {
  id: 'complete_operation',
  number: 6,
  title: 'Complete Warehouse Operation',
  short: 'All subsystems working together',
  objective: 'Demonstrate the complete system.',
  description: 'A 9-robot fleet runs an 8-task mixed operation.',
  expected_result: 'All tasks resolved with real metrics.',
  algorithms: ['Weighted allocation', 'A* navigation'],
  seed: 606,
  default_speed: 2,
  stages: [
    stage('operation_ready', 'Initialize fleet', 'Nine robots receive eight tasks.'),
    stage('operation_complete', 'Operation complete', 'Final performance summary is computed.'),
  ],
}

const idleDemo: DemoState = {
  active: false,
  status: 'idle',
  scenario_id: null,
  scenario: null,
  seed: null,
  session_id: 3,
  speed: 1,
  paused: true,
  sim_time: 0,
  started_sim_time: 0,
  completed_sim_time: null,
  elapsed_sim_time: 0,
  auto_stage: 0,
  stage_index: 0,
  total_stages: 0,
  progress: 0,
  stages: [],
  guide: null,
  events: [],
  evidence: {},
  report: null,
  error: null,
  history: [],
}

const runningDemo: DemoState = {
  active: true,
  status: 'running',
  scenario_id: 'intelligent_allocation',
  scenario: meta1,
  seed: 101,
  session_id: 12,
  speed: 2,
  paused: false,
  sim_time: 4.2,
  started_sim_time: 0,
  completed_sim_time: null,
  elapsed_sim_time: 4.2,
  auto_stage: 1,
  stage_index: 1,
  total_stages: 3,
  progress: 33.3,
  stages: [
    { ...meta1.stages[0], status: 'done', reached_sim_time: 0.1 },
    { ...meta1.stages[1], status: 'active', reached_sim_time: null },
    { ...meta1.stages[2], status: 'pending', reached_sim_time: null },
  ],
  guide: { ...meta1.stages[1], step: 2, total_steps: 3, status: 'active', manual_preview: false },
  events: [
    {
      seq: 4,
      type: 'TASK_ASSIGNED',
      sim_time: 0.1,
      message: 'Task T-0001 assigned to Hauler-1',
      level: 'info',
      robot_id: 'D-05',
      robot_name: 'Hauler-1',
      task_id: 'T-0001',
    },
    {
      seq: 3,
      type: 'TASK_CREATED',
      sim_time: 0.0,
      message: 'Task T-0001 (TRANSPORT) created · priority 5',
      level: 'info',
      robot_id: null,
      robot_name: null,
      task_id: 'T-0001',
    },
  ],
  evidence: {
    decisions: [
      {
        task_id: 'T-0001',
        type: 'TRANSPORT',
        priority: 5,
        pickup_location_id: 'loading-1',
        destination_location_id: 'unloading-1',
        sim_time: 0.1,
        best_robot_id: 'D-05',
        best_robot_name: 'Hauler-1',
        best_score: 0.3381,
        candidates: [
          { robot_id: 'D-05', name: 'Hauler-1', robot_type: 'transport', score: 0.3381 },
          { robot_id: 'D-06', name: 'Hauler-2', robot_type: 'transport', score: 0.417 },
        ],
        rejected: [{ robot_id: 'D-01', name: 'Spark-1', robot_type: 'cleaning', reason: 'missing capability: transport' }],
        assigned_robot_id: 'D-05',
        assigned_robot_name: 'Hauler-1',
      },
    ],
    tasks_planned: 12,
  },
  report: null,
  error: null,
  history: [],
}

const report: DemoReport = {
  scenario_id: 'complete_operation',
  scenario_title: 'Complete Warehouse Operation',
  session_id: 14,
  seed: 606,
  sim_time: 46.5,
  duration_sim_s: 46.5,
  generated_at: '2026-01-01T12:00:00+00:00',
  total_tasks: 8,
  completed_tasks: 8,
  failed_tasks: 0,
  cancelled_tasks: 0,
  pending_tasks: 0,
  avg_task_completion_time: 17.85,
  robots_total: 9,
  robots_utilized: 9,
  robot_idle_time_total: 195.2,
  robot_idle_time_avg: 21.69,
  battery_consumed: 35.6,
  distance_travelled: 149,
  collision_avoidance_events: 8,
  reassignment_events: 1,
  route_recalculations: 5,
  charging_sessions: 1,
  fleet_utilization: 43.6,
  task_completion_rate: 100,
  avg_battery: 86.5,
  robots: [
    {
      id: 'D-05',
      name: 'Hauler-1',
      type: 'transport',
      type_name: 'Transport Robot',
      status: 'FAILED',
      battery: 91.8,
      tasks_completed: 0,
      tasks_assigned_total: 1,
      idle_time: 3.2,
      busy_time: 5.6,
      charging_time: 0,
      distance_travelled: 4,
      battery_consumed: 1.2,
      collisions_avoided: 0,
    },
  ],
  tasks: [
    {
      id: 'T-0005',
      type: 'TRANSPORT',
      type_label: 'Transport',
      priority: 5,
      status: 'COMPLETED',
      assigned_robot_id: 'D-06',
      reassign_count: 1,
      created_sim_time: 0,
      completed_sim_time: 30,
      completion_time: 30,
    },
  ],
}

const completedDemo: DemoState = {
  ...runningDemo,
  status: 'completed',
  paused: true,
  scenario_id: 'complete_operation',
  scenario: meta6,
  seed: 606,
  session_id: 14,
  sim_time: 46.5,
  auto_stage: 2,
  stage_index: 1,
  total_stages: 2,
  progress: 100,
  stages: [
    { ...meta6.stages[0], status: 'done', reached_sim_time: 0.1 },
    { ...meta6.stages[1], status: 'done', reached_sim_time: 46.5 },
  ],
  guide: { ...meta6.stages[1], step: 2, total_steps: 2, status: 'done', manual_preview: false },
  events: [
    {
      seq: 9,
      type: 'TASK_COMPLETED',
      sim_time: 46.4,
      message: 'Task T-0005 completed by Hauler-2 in 30.0s',
      level: 'info',
      robot_id: 'D-06',
      robot_name: 'Hauler-2',
      task_id: 'T-0005',
    },
  ],
  evidence: {
    obstacle: {
      x: 7,
      y: 0,
      added_sim_time: 2.5,
      removed_sim_time: 5.5,
      robot_id: 'D-03',
      robot_name: 'Picker-1',
      path_index: 3,
      recalculated: { sim_time: 4.8, robot_id: 'D-03', robot_name: 'Picker-1', reason: 'PATH_BLOCKED', steps: 4 },
    },
    failure_injected: { sim_time: 5.6, robot_id: 'D-05', robot_name: 'Hauler-1', task_id: 'T-0005' },
    failure: {
      robot_id: 'D-05',
      robot_name: 'Hauler-1',
      sim_time: 5.6,
      reason: 'DEMO_CONTROLLED_FAILURE',
      alert: { id: 3, category: 'ROBOT_FAILURE', severity: 'CRITICAL', message: 'Hauler-1 failed' },
    },
    reassignment: { from_robot_id: 'D-05', to_robot_id: 'D-06', to_robot_name: 'Hauler-2', sim_time: 5.6, reassign_count: 1 },
    charging: {
      robot_id: 'D-01',
      robot_name: 'Spark-1',
      station_id: 'charging-3',
      low_battery_sim: 3.0,
      low_battery_battery: 25,
      dispatched_sim: 5.9,
      started_sim: 7.4,
      completed_sim: 25.1,
      completed_battery: 95.2,
      available_sim: 27.4,
    },
    collisions_observed: 8,
    collision_reroutes: 4,
    peak_active_robots: 8,
    peak_active_types: 4,
  },
  report,
  history: [
    {
      scenario_id: 'complete_operation',
      title: 'Complete Warehouse Operation',
      session_id: 14,
      status: 'completed',
      sim_time: 46.5,
      seed: 606,
      finished_at: '2026-01-01T12:00:00+00:00',
    },
  ],
}

const replaySession: ReplaySessionInfo = {
  id: 14,
  seed: 606,
  status: 'PAUSED',
  speed: 2,
  started_at: '2026-01-01T12:00:00',
  ended_at: null,
  sim_time: 46.5,
  tasks_completed: 8,
  tasks_failed: 0,
  reassignments: 1,
  collisions_avoided: 8,
  frames_count: 2,
  robots_count: 9,
  events_count: 12,
  replayable: true,
  current: true,
}

const replayData: ReplayData = {
  session: replaySession,
  robots: [
    { id: 'D-06', name: 'Hauler-2', type: 'transport', type_name: 'Transport Robot', color: '#fb923c', speed: 1.1 },
    { id: 'D-01', name: 'Spark-1', type: 'cleaning', type_name: 'Cleaning Robot', color: '#22d3ee', speed: 1.5 },
  ],
  frames: [
    {
      t: 0,
      robots: [
        { id: 'D-06', x: 10, y: 12, status: 'IDLE', battery: 88 },
        { id: 'D-01', x: 20, y: 11, status: 'MOVING', battery: 25.3 },
      ],
      obstacles: [],
    },
    {
      t: 20,
      robots: [
        { id: 'D-06', x: 3, y: 11, status: 'MOVING', battery: 86 },
        { id: 'D-01', x: 23, y: 13, status: 'CHARGING', battery: 55 },
      ],
      obstacles: [[7, 0]],
    },
  ],
  events: [
    { id: 1, sim_time: 5.6, category: 'ROBOT_FAILED', level: 'error', robot_id: 'D-05', task_id: 'T-0005', message: 'Hauler-1 failed: DEMO_CONTROLLED_FAILURE' },
    { id: 2, sim_time: 30, category: 'TASK_COMPLETED', level: 'info', robot_id: 'D-06', task_id: 'T-0005', message: 'Task T-0005 completed by Hauler-2' },
  ],
  truncated: false,
  frame_count: 2,
  sampling_hint: 'Frames sampled every ~2 simulated seconds',
}

describe('guided live demo page', () => {
  beforeEach(() => {
    mockApi.warehouse.mockReset().mockResolvedValue(makeWarehouse())
    mockApi.demoScenarios.mockReset().mockResolvedValue([meta1, meta6])
    mockApi.demoState.mockReset().mockResolvedValue(idleDemo)
    mockApi.demoStart.mockReset().mockResolvedValue(runningDemo)
    mockApi.demoPause.mockReset().mockResolvedValue({ ...runningDemo, status: 'paused', paused: true })
    mockApi.demoResume.mockReset().mockResolvedValue(runningDemo)
    mockApi.demoRestart.mockReset().mockResolvedValue({ ...runningDemo, auto_stage: 0, stage_index: 0 })
    mockApi.demoNext.mockReset().mockResolvedValue(runningDemo)
    mockApi.demoPrevious.mockReset().mockResolvedValue(runningDemo)
    mockApi.demoAdvance.mockReset().mockResolvedValue({
      ...runningDemo,
      stage_index: 2,
      guide: { ...meta1.stages[2], step: 3, total_steps: 3, status: 'pending', manual_preview: true },
    })
    mockApi.demoReset.mockReset().mockResolvedValue(runningDemo)
    mockApi.demoCancel.mockReset().mockResolvedValue(idleDemo)
    mockApi.setSpeed.mockReset().mockResolvedValue(makeState({ speed: 4 }))
    mockApi.replaySessions.mockReset().mockResolvedValue([replaySession])
    mockApi.replaySession.mockReset().mockResolvedValue(replayData)
    useFleet.setState({
      page: 'demo',
      connected: true,
      state: makeState({ robots: [makeRobot(), makeRobot({ id: 'R-02', name: 'Spark-2', type: 'cleaning' })], tasks: [makeTask()] }),
      events: [],
      selectedRobotId: null,
      alertVersion: 0,
      unackedAlerts: 0,
      demo: null,
    })
  })

  it('renders the control-room interface and starts the selected scenario', async () => {
    render(<Demo />)
    await waitFor(() => expect(screen.getAllByText('Intelligent Task Allocation').length).toBeGreaterThan(0))
    expect(screen.getByTestId('warehouse-scene')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start demo/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /previous scenario/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /next scenario/i })).toBeInTheDocument()
    for (const label of ['Total robots', 'Active robots', 'Idle robots', 'Charging robots', 'Completed tasks', 'Pending tasks', 'Failed tasks', 'Battery average']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    // live statistics come from the store state (8 robots, 3 active, 2 completed...)
    expect(screen.getByText('81.2%')).toBeInTheDocument()
    expect(screen.getByText('Event Timeline')).toBeInTheDocument()
    expect(screen.getByText('Guided Explanation')).toBeInTheDocument()
    expect(screen.getByText('What is happening?')).toBeInTheDocument()
    expect(screen.getByText('Why is it happening?')).toBeInTheDocument()
    expect(screen.getByText('Algorithm responsible')).toBeInTheDocument()
    expect(screen.getByText('Expected result')).toBeInTheDocument()
    expect(screen.getByText('Final Performance Report')).toBeInTheDocument()
    expect(screen.getByText('Report not available yet')).toBeInTheDocument()
    // simulator speed selector
    expect(screen.getByRole('button', { name: '4×' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /start demo/i }))
    await waitFor(() => expect(mockApi.demoStart).toHaveBeenCalledWith('intelligent_allocation', true))
    await waitFor(() => expect(useFleet.getState().demo?.active).toBe(true))
    // running demo shows pause / exit / restart and hides start
    await screen.findByRole('button', { name: /pause demo/i })
    expect(screen.getByRole('button', { name: /exit demo/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /start demo/i })).not.toBeInTheDocument()
  })

  it('shows the active guide, real event timeline and allocation evidence; controls pause, advance and exit', async () => {
    mockApi.demoState.mockResolvedValue(runningDemo)
    useFleet.setState({ demo: runningDemo })
    render(<Demo />)
    await screen.findByText('Pause Demo')
    // guide for the current stage
    expect(screen.getAllByText(/Create 12 prioritized tasks/).length).toBeGreaterThan(0)
    expect(screen.getByText('Twelve tasks are created with priorities 1–5.')).toBeInTheDocument()
    expect(screen.getByText('Step 2 of 3 · Create 12 prioritized tasks')).toBeInTheDocument()
    // scene receives live robots and obstacles
    expect(screen.getByTestId('warehouse-scene').getAttribute('data-robots')).toBe('2')
    // event timeline: readable labels + engine messages
    expect(screen.getByText('Task assigned')).toBeInTheDocument()
    expect(screen.getByText('Task T-0001 assigned to Hauler-1')).toBeInTheDocument()
    expect(screen.getByText('Task created')).toBeInTheDocument()
    // allocation evidence panel: decision expands to scored + rejected candidates
    expect(screen.getByText('Allocation Decisions')).toBeInTheDocument()
    expect(screen.getByText('1 / 12 tasks decided · real scores & rejection reasons')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /T-0001/ }))
    expect(screen.getByText(/missing capability: transport/)).toBeInTheDocument()
    expect(screen.getByText('Scored candidates (lower is better)')).toBeInTheDocument()
    expect(screen.getByText('0.3381')).toBeInTheDocument()

    // pause → store updates → Resume Demo button appears
    fireEvent.click(screen.getByRole('button', { name: /pause demo/i }))
    await waitFor(() => expect(mockApi.demoPause).toHaveBeenCalledTimes(1))
    await screen.findByRole('button', { name: /resume demo/i })
    fireEvent.click(screen.getByRole('button', { name: /resume demo/i }))
    await waitFor(() => expect(mockApi.demoResume).toHaveBeenCalledTimes(1))
    await screen.findByRole('button', { name: /pause demo/i })

    // manual progression calls the backend advance endpoint and updates the guide
    fireEvent.click(screen.getByRole('button', { name: /next step/i }))
    await waitFor(() => expect(mockApi.demoAdvance).toHaveBeenCalledTimes(1))
    await screen.findByText('Step 3 of 3 · Initial allocation')
    expect(screen.getByText(/Previewing ahead/)).toBeInTheDocument()

    // speed selector uses the real simulation speed endpoint
    fireEvent.click(screen.getByRole('button', { name: '4×' }))
    await waitFor(() => expect(mockApi.setSpeed).toHaveBeenCalledWith(4))

    // exit demo cancels/cleans up on the backend and returns to the dashboard
    fireEvent.click(screen.getByRole('button', { name: /exit demo/i }))
    await waitFor(() => expect(mockApi.demoCancel).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(useFleet.getState().page).toBe('overview'))
    expect(useFleet.getState().demo?.active).toBe(false)
  })

  it('shows the final performance report, operation evidence, CSV export and session replay', async () => {
    mockApi.demoState.mockResolvedValue(completedDemo)
    useFleet.setState({ demo: completedDemo })
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:mock')
    const revokeObjectURL = vi.fn()
    ;(URL as any).createObjectURL = createObjectURL
    ;(URL as any).revokeObjectURL = revokeObjectURL
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    render(<Demo />)
    await screen.findByText('Final Performance Report')
    // report metrics
    expect(screen.getByText('Complete Warehouse Operation · session #14 · seed 606 · 00:46 sim time')).toBeInTheDocument()
    expect(screen.getByText('completion rate 100%')).toBeInTheDocument()
    expect(screen.getByText('17.9s')).toBeInTheDocument()
    expect(screen.getByText('9 / 9')).toBeInTheDocument()
    expect(screen.getByText('195.2s')).toBeInTheDocument()
    expect(screen.getByText('35.6%')).toBeInTheDocument()
    expect(screen.getByText('149 cells')).toBeInTheDocument()
    expect(screen.getByText('5 route recalculations')).toBeInTheDocument()
    expect(screen.getByText('1 charging sessions')).toBeInTheDocument()
    // per-robot / per-task tables
    expect(screen.getAllByText('Hauler-1').length).toBeGreaterThan(0)
    expect(screen.getAllByText('T-0005').length).toBeGreaterThan(0)
    // operation evidence (real orchestrated events)
    expect(screen.getByText('Operation Evidence')).toBeInTheDocument()
    expect(screen.getByText(/Cell \(7, 0\) placed at 00:02 ahead of Picker-1's path · removed at 00:05/)).toBeInTheDocument()
    expect(screen.getByText(/Picker-1 replanned with A\* at 00:04 \(PATH_BLOCKED, 4 steps\)/)).toBeInTheDocument()
    expect(screen.getByText(/Alert: CRITICAL · ROBOT_FAILURE/)).toBeInTheDocument()
    expect(screen.getByText(/Task preserved and reassigned D-05 → D-06 \(Hauler-2\)/)).toBeInTheDocument()
    expect(screen.getByText(/Robot IDLE and available again at 00:27/)).toBeInTheDocument()
    // completed scenario cannot pause, can restart
    expect(screen.queryByRole('button', { name: /pause demo/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /restart scenario/i })).toBeInTheDocument()

    // CSV export builds a blob and triggers a download
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }))
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(clickSpy).toHaveBeenCalled()
    const blobArg = createObjectURL.mock.calls[0][0]
    expect(blobArg.type).toContain('text/csv')
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock'))
    clickSpy.mockRestore()

    // Session Replay tab reuses the existing replay endpoints and lists demo sessions
    fireEvent.click(screen.getByRole('tab', { name: /session replay/i }))
    await waitFor(() => expect(mockApi.replaySessions).toHaveBeenCalled())
    await waitFor(() => expect(mockApi.replaySession).toHaveBeenCalledWith(14))
    expect(await screen.findByText('Recorded demo sessions')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Play$/ })).toBeInTheDocument()
    expect(screen.getByText(/completed 8 tasks · 1 reassignments · 8 conflicts avoided/)).toBeInTheDocument()
    // replay timeline starts at 0 and replays recorded events up to current replay time
    expect(screen.getByText('Replay Events')).toBeInTheDocument()
  })
})

import type { Alert, EngineSettings, Location, Robot, StatePayload, Stats, Task, Warehouse } from '../types'

const LAYOUT_ROWS = [
  '..C.....P.......D....C..',
  '........................',
  '.####..####..####..####.',
  '.####..####..####..####.',
  '........................',
  '.####..####..####..####.',
  '.####..####..####..####.',
  '........................',
  '.####..####..####..####.',
  '.####..####..####..####.',
  '........................',
  'L......U......I....Z...P',
  '........................',
  '......O.....O..........C',
]

const CHAR_TO_KIND: Record<string, string> = {
  C: 'charging',
  P: 'pickup',
  D: 'destination',
  L: 'loading',
  U: 'unloading',
  I: 'inspection',
  Z: 'cleaning',
}

const KIND_LABELS: Record<string, string> = {
  charging: 'Charging Station',
  pickup: 'Pickup Station',
  destination: 'Delivery Station',
  loading: 'Loading Zone',
  unloading: 'Unloading Zone',
  inspection: 'Inspection Area',
  cleaning: 'Cleaning Zone',
  obstacle: 'Obstacle',
}

/** Mirrors the backend warehouse layout (24x14 grid, stations & extra zones). */
export function makeWarehouse(): Warehouse {
  const width = LAYOUT_ROWS[0].length
  const height = LAYOUT_ROWS.length
  const cells: string[][] = []
  const locations: Location[] = []
  const staticBlocked: [number, number][] = []
  const counters: Record<string, number> = {}
  const addLocation = (kind: string, x: number, y: number) => {
    const idx = (counters[kind] = (counters[kind] ?? 0) + 1)
    const label = KIND_LABELS[kind] ?? kind
    locations.push({
      id: `${kind}-${idx}`,
      name: idx === 1 ? label : `${label} ${idx}`,
      kind,
      kind_label: label,
      x,
      y,
      description: '',
    })
  }
  LAYOUT_ROWS.forEach((row, y) => {
    const rowCells: string[] = []
    for (let x = 0; x < width; x++) {
      const ch = row[x]
      if (ch === '#') {
        rowCells.push('shelf')
        staticBlocked.push([x, y])
      } else if (ch === 'O') {
        rowCells.push('obstacle')
        staticBlocked.push([x, y])
        addLocation('obstacle', x, y)
      } else if (CHAR_TO_KIND[ch]) {
        rowCells.push('station')
        addLocation(CHAR_TO_KIND[ch], x, y)
      } else {
        rowCells.push('floor')
      }
    }
    cells.push(rowCells)
  })
  locations.push(
    { id: 'inspection-2', name: 'Inspection Area 2', kind: 'inspection', kind_label: 'Inspection Area', x: 15, y: 12, description: '' },
    { id: 'cleaning-2', name: 'Cleaning Zone 2', kind: 'cleaning', kind_label: 'Cleaning Zone', x: 22, y: 12, description: '' },
  )
  return {
    width,
    height,
    cells,
    locations,
    static_blocked: staticBlocked,
    spawn_cells: [
      [1, 12],
      [2, 12],
    ],
    dynamic_obstacles: [],
    kind_labels: KIND_LABELS,
  }
}

export function makeRobot(overrides: Partial<Robot> = {}): Robot {
  return {
    id: 'R-01',
    name: 'Spark-1',
    type: 'cleaning',
    type_name: 'Cleaning Robot',
    capabilities: ['clean'],
    speed: 1.5,
    color: '#22d3ee',
    battery: 82.5,
    battery_per_cell: 0.22,
    battery_per_second: 0.18,
    status: 'IDLE',
    x: 1,
    y: 12,
    cell: [1, 12],
    target_cell: null,
    progress: 0,
    path: [],
    task_id: null,
    phase: null,
    charging_intent: false,
    workload: 0,
    est_operating_time: 120,
    tasks_completed: 2,
    tasks_failed: 0,
    tasks_assigned_total: 2,
    distance_travelled: 12.5,
    busy_time: 40,
    idle_time: 80,
    charging_time: 0,
    collisions_avoided: 1,
    battery_consumed: 7.5,
    ...overrides,
  }
}

export function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'T-0001',
    type: 'PICKING',
    type_label: 'Picking',
    pickup_location_id: 'pickup-1',
    destination_location_id: 'destination-1',
    pickup_cell: [8, 0],
    destination_cell: [16, 0],
    priority: 4,
    required_capabilities: ['pick'],
    estimated_duration: 6,
    assigned_robot_id: 'R-03',
    status: 'ASSIGNED',
    progress: 0.25,
    work_done: 1.5,
    reassign_count: 0,
    auto_assign: true,
    failure_reason: null,
    created_sim_time: 0,
    assigned_sim_time: 0,
    started_sim_time: 4,
    completed_sim_time: null,
    completion_time: null,
    ...overrides,
  }
}

export function makeStats(overrides: Partial<Stats> = {}): Stats {
  return {
    total_robots: 8,
    active_robots: 3,
    idle_robots: 4,
    charging_robots: 1,
    waiting_robots: 0,
    offline_robots: 0,
    failed_robots: 0,
    offline_or_failed_robots: 0,
    robots_by_status: {},
    tasks_total: 5,
    active_tasks: 2,
    assigned_tasks: 1,
    in_progress_tasks: 1,
    pending_tasks: 1,
    completed_tasks: 2,
    failed_tasks: 0,
    cancelled_tasks: 0,
    tasks_by_status: { PENDING: 1, ASSIGNED: 1, IN_PROGRESS: 1, COMPLETED: 2 },
    avg_battery: 81.2,
    fleet_utilization: 45.5,
    instant_utilization: 37.5,
    task_completion_rate: 40,
    avg_completion_time: 18.4,
    avg_service_time: 12.1,
    avg_idle_time: 15,
    avg_busy_time: 22,
    reassignments: 1,
    collisions_avoided: 4,
    routes_recalculated: 6,
    paths_blocked: 0,
    pullovers: 1,
    deadlocks_detected: 0,
    charging_sessions: 2,
    total_distance: 120.5,
    battery_consumed: 34.2,
    tasks_generated: 5,
    ...overrides,
  }
}

export function makeSettings(overrides: Partial<EngineSettings> = {}): EngineSettings {
  return {
    low_battery: 25,
    critical_battery: 10,
    charge_target: 95,
    charge_rate: 4,
    min_battery_to_accept: 25,
    reserve_margin: 10,
    station_capacity: 1,
    pickup_dwell: 1.5,
    reroute_delay: 1,
    deadlock_timeout: 5,
    auto_generate: false,
    auto_generate_interval: 18,
    sample_interval: 2,
    weight_eta: 0.45,
    weight_battery: 0.25,
    weight_workload: 0.2,
    weight_capability: 0.1,
    default_speed: 1,
    seed: 42,
    ...overrides,
  }
}

export function makeState(overrides: Partial<StatePayload> = {}): StatePayload {
  return {
    sim_time: 12.5,
    tick: 25,
    seed: 42,
    robots: [
      makeRobot(),
      makeRobot({ id: 'R-03', name: 'Picker-1', type: 'picking', type_name: 'Picking Robot', color: '#60a5fa', task_id: 'T-0001', status: 'MOVING', phase: 'to_pickup' }),
    ],
    tasks: [makeTask()],
    stats: makeStats(),
    obstacles: [],
    settings: makeSettings(),
    paused: false,
    speed: 1,
    session_id: 3,
    running: true,
    ws_connections: 1,
    ...overrides,
  }
}

export function makeAlert(overrides: Partial<Alert> = {}): Alert {
  return {
    id: 1,
    category: 'LOW_BATTERY',
    severity: 'WARNING',
    title: 'Low battery',
    message: 'Spark-1 battery low at 24.5%',
    robot_id: 'R-01',
    task_id: null,
    sim_time: 12,
    created_at: '2026-12-30T10:00:00',
    acknowledged: false,
    acknowledged_at: null,
    ...overrides,
  }
}

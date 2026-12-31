// Shared TypeScript contracts mirroring the backend API / WebSocket payloads.

export type RobotStatus = 'IDLE' | 'MOVING' | 'EXECUTING' | 'CHARGING' | 'WAITING' | 'OFFLINE' | 'FAILED'
export type TaskStatus = 'PENDING' | 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'REASSIGNED' | 'CANCELLED'
export type TaskType = 'CLEANING' | 'PICKING' | 'TRANSPORT' | 'INSPECTION'
export type Cell = [number, number]

export interface Robot {
  id: string
  name: string
  type: string
  type_name: string
  capabilities: string[]
  speed: number
  color: string
  battery: number
  battery_per_cell: number
  battery_per_second: number
  status: RobotStatus
  x: number
  y: number
  cell: Cell
  target_cell: Cell | null
  progress: number
  path: Cell[]
  task_id: string | null
  phase: string | null
  charging_intent: boolean
  workload: number
  est_operating_time: number
  tasks_completed: number
  tasks_failed: number
  tasks_assigned_total: number
  distance_travelled: number
  busy_time: number
  idle_time: number
  charging_time: number
  collisions_avoided: number
  battery_consumed: number
}

export interface Task {
  id: string
  type: TaskType
  type_label: string
  pickup_location_id: string
  destination_location_id: string
  pickup_cell: Cell
  destination_cell: Cell
  priority: number
  required_capabilities: string[]
  estimated_duration: number
  assigned_robot_id: string | null
  status: TaskStatus
  progress: number
  work_done: number
  reassign_count: number
  auto_assign: boolean
  failure_reason: string | null
  created_sim_time: number
  assigned_sim_time: number | null
  started_sim_time: number | null
  completed_sim_time: number | null
  completion_time: number | null
}

export interface Stats {
  total_robots: number
  active_robots: number
  idle_robots: number
  charging_robots: number
  waiting_robots: number
  offline_robots: number
  failed_robots: number
  offline_or_failed_robots: number
  robots_by_status: Record<string, number>
  tasks_total: number
  active_tasks: number
  assigned_tasks: number
  in_progress_tasks: number
  pending_tasks: number
  completed_tasks: number
  failed_tasks: number
  cancelled_tasks: number
  tasks_by_status: Record<string, number>
  avg_battery: number
  fleet_utilization: number
  instant_utilization: number
  task_completion_rate: number
  avg_completion_time: number
  avg_service_time: number
  avg_idle_time: number
  avg_busy_time: number
  reassignments: number
  collisions_avoided: number
  routes_recalculated: number
  paths_blocked: number
  pullovers: number
  deadlocks_detected: number
  charging_sessions: number
  total_distance: number
  battery_consumed: number
  tasks_generated: number
}

export interface EngineSettings {
  low_battery: number
  critical_battery: number
  charge_target: number
  charge_rate: number
  min_battery_to_accept: number
  reserve_margin: number
  station_capacity: number
  pickup_dwell: number
  reroute_delay: number
  deadlock_timeout: number
  auto_generate: boolean
  auto_generate_interval: number
  sample_interval: number
  weight_eta: number
  weight_battery: number
  weight_workload: number
  weight_capability: number
  default_speed: number
  seed: number
}

export interface StatePayload {
  sim_time: number
  tick: number
  seed: number
  robots: Robot[]
  tasks: Task[]
  stats: Stats
  obstacles: Cell[]
  settings: EngineSettings
  paused: boolean
  speed: number
  session_id: number | null
  running: boolean
  ws_connections: number
}

export interface Alert {
  id: number
  category: string
  severity: string
  title: string
  message: string
  robot_id: string | null
  task_id: string | null
  sim_time: number
  created_at: string | null
  acknowledged: boolean
  acknowledged_at: string | null
}

export interface AlertList {
  alerts: Alert[]
  unacknowledged: number
  unacknowledged_by_severity: Record<string, number>
}

export interface Location {
  id: string
  name: string
  kind: string
  kind_label: string
  x: number
  y: number
  description: string
}

export interface Warehouse {
  width: number
  height: number
  cells: string[][]
  locations: Location[]
  static_blocked: Cell[]
  spawn_cells: Cell[]
  dynamic_obstacles: Cell[]
  kind_labels: Record<string, string>
}

export interface RobotType {
  id: string
  name: string
  capabilities: string[]
  default_speed: number
  battery_per_cell: number
  battery_per_second: number
  color: string
  description: string
}

export interface LogEntry {
  id: number
  sim_time: number
  category: string
  level: string
  robot_id: string | null
  task_id: string | null
  message: string
  created_at: string | null
}

export interface SimulationSessionRow {
  id: number
  seed: number
  status: string
  speed: number
  started_at: string | null
  ended_at: string | null
  sim_time: number
  tasks_completed: number
  tasks_failed: number
  reassignments: number
  collisions_avoided: number
  current: boolean
}

export interface RouteInfo {
  robot_id: string
  robot_name: string
  robot_type: string
  status: string
  phase: string | null
  task_id: string | null
  task_type: string | null
  goal: Cell | null
  remaining_steps: number
  path: Cell[]
}

export interface RoutePreviewResult {
  found: boolean
  path: Cell[]
  cost: number
  explored: number
  steps: number
  start: Cell
  goal: Cell
  blocked: Cell[]
}

export interface AllocationPreview {
  task_id: string
  best_robot_id: string | null
  best_score: number | null
  scores: Record<string, number>
  rejected: Record<string, string>
}

export interface AssignmentRow {
  id: number
  task_id: string
  robot_id: string
  outcome: string
  reason: string | null
  sim_time: number
  assigned_at: string | null
  ended_at: string | null
}

export interface RobotPerformance {
  id: string
  name: string
  type: string
  status: string
  battery: number
  tasks_completed: number
  tasks_failed: number
  tasks_assigned_total: number
  distance_travelled: number
  busy_time: number
  idle_time: number
  charging_time: number
  utilization: number
  battery_consumed: number
  collisions_avoided: number
}

export interface TaskBreakdownEntry {
  type: string
  total: number
  completed: number
  failed: number
  pending: number
  in_progress: number
  avg_completion_time: number
}

export interface TimeseriesSample {
  t: number
  avg_battery: number
  active_tasks: number
  pending_tasks: number
  completed_tasks: number
  failed_tasks: number
  task_completion_rate: number
  fleet_utilization: number
  instant_utilization: number
  charging_robots: number
  active_robots: number
  reassignments: number
  collisions_avoided: number
  routes_recalculated: number
}

export interface AnalyticsSummary {
  stats: Stats
  robots: RobotPerformance[]
  task_breakdown: Record<string, TaskBreakdownEntry>
  history: TimeseriesSample[]
  database: {
    alerts_total: number
    alerts_unacknowledged: number
    assignments_total: number
    reassignments: number
    completed_assignments: number
    sessions_total: number
  }
  session: { id: number | null; seed: number; speed: number; paused: boolean }
}

export interface RobotHistory {
  robot_id: string
  battery: { sim_time: number; battery: number; event: string | null }[]
  positions: { sim_time: number; x: number; y: number; status: string }[]
  assignments: AssignmentRow[]
  activity: { id: number; sim_time: number; category: string; level: string; message: string; created_at: string | null }[]
}

export interface CommunicationStatus {
  rest: { active: boolean; base_path: string }
  websocket: { path: string; active_connections: number; total_connections: number; state_interval_ms: number }
  mqtt: {
    configured: boolean
    available: boolean
    connected: boolean
    topic_prefix: string
    published: number
    last_error: string | null
    supported_topics: string[]
  }
}

export interface WsEvent {
  type: string
  sim_time: number
  message: string
  alert?: Alert
  [key: string]: unknown
}

// ---------------------------------------------------------------- guided live demo
export type DemoStatus = 'idle' | 'starting' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error'

export interface DemoStageGuide {
  id: string
  title: string
  what: string
  why: string
  algorithm: string
  expected: string
}

export interface DemoStage extends DemoStageGuide {
  status: 'done' | 'active' | 'pending'
  reached_sim_time?: number | null
}

export interface DemoGuide extends DemoStageGuide {
  status: 'done' | 'active' | 'pending'
  step: number
  total_steps: number
  manual_preview: boolean
}

export interface DemoScenarioMeta {
  id: string
  number: number
  title: string
  short: string
  objective: string
  description: string
  expected_result: string
  algorithms: string[]
  seed: number
  default_speed: number
  stages: DemoStageGuide[]
}

export interface DemoEvent {
  seq: number
  type: string
  sim_time: number
  message: string
  level: string
  robot_id: string | null
  robot_name: string | null
  task_id: string | null
  alert?: { id?: number; category?: string; severity?: string; title?: string; message?: string }
}

export interface DemoDecisionCandidate {
  robot_id: string
  name: string
  robot_type: string
  score: number
}

export interface DemoDecisionRejected {
  robot_id: string
  name: string
  robot_type: string
  reason: string
}

export interface DemoDecision {
  task_id: string
  type: TaskType
  priority: number
  pickup_location_id: string
  destination_location_id: string
  sim_time: number
  best_robot_id: string
  best_robot_name: string
  best_score: number | null
  candidates: DemoDecisionCandidate[]
  rejected: DemoDecisionRejected[]
  assigned_robot_id: string
  assigned_robot_name: string | null
}

export interface DemoReportRobot {
  id: string
  name: string
  type: string
  type_name: string
  status: string
  battery: number
  tasks_completed: number
  tasks_assigned_total: number
  idle_time: number
  busy_time: number
  charging_time: number
  distance_travelled: number
  battery_consumed: number
  collisions_avoided: number
}

export interface DemoReportTask {
  id: string
  type: TaskType
  type_label: string
  priority: number
  status: TaskStatus
  assigned_robot_id: string | null
  reassign_count: number
  created_sim_time: number
  completed_sim_time: number | null
  completion_time: number | null
}

export interface DemoReport {
  scenario_id: string
  scenario_title: string
  session_id: number | null
  seed: number
  sim_time: number
  duration_sim_s: number
  generated_at: string
  total_tasks: number
  completed_tasks: number
  failed_tasks: number
  cancelled_tasks: number
  pending_tasks: number
  avg_task_completion_time: number
  robots_total: number
  robots_utilized: number
  robot_idle_time_total: number
  robot_idle_time_avg: number
  battery_consumed: number
  distance_travelled: number
  collision_avoidance_events: number
  reassignment_events: number
  route_recalculations: number
  charging_sessions: number
  fleet_utilization: number
  task_completion_rate: number
  avg_battery: number
  robots: DemoReportRobot[]
  tasks: DemoReportTask[]
}

export interface DemoHistoryEntry {
  scenario_id: string
  title: string
  session_id: number | null
  status: string
  sim_time: number | null
  seed: number
  finished_at: string | null
}

export type DemoEvidence = Record<string, any>

export interface DemoState {
  active: boolean
  status: DemoStatus
  scenario_id: string | null
  scenario: DemoScenarioMeta | null
  seed: number | null
  session_id: number | null
  speed: number
  paused: boolean
  sim_time: number
  started_sim_time: number
  completed_sim_time: number | null
  elapsed_sim_time: number
  auto_stage: number
  stage_index: number
  total_stages: number
  progress: number
  stages: DemoStage[]
  guide: DemoGuide | null
  events: DemoEvent[]
  evidence: DemoEvidence
  report: DemoReport | null
  error: string | null
  history: DemoHistoryEntry[]
  server_time?: string
}

// ---------------------------------------------------------------- session replay
export interface ReplaySessionInfo {
  id: number
  seed: number
  status: string
  speed: number
  started_at: string | null
  ended_at: string | null
  sim_time: number
  tasks_completed: number
  tasks_failed: number
  reassignments: number
  collisions_avoided: number
  frames_count: number
  robots_count: number
  events_count: number
  replayable: boolean
  current: boolean
}

export interface ReplayRobotMeta {
  id: string
  name: string
  type: string
  type_name: string
  color: string
  speed: number
}

export interface ReplayFrameRobot {
  id: string
  x: number
  y: number
  status: string
  battery: number | null
}

export interface ReplayFrame {
  t: number
  robots: ReplayFrameRobot[]
  obstacles: Cell[]
}

export interface ReplayEvent {
  id: number
  sim_time: number
  category: string
  level: string
  robot_id: string | null
  task_id: string | null
  message: string
}

export interface ReplayData {
  session: ReplaySessionInfo
  robots: ReplayRobotMeta[]
  frames: ReplayFrame[]
  events: ReplayEvent[]
  truncated: boolean
  frame_count: number
  sampling_hint: string
}

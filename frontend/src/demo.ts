// Pure helpers for the Guided Live Demonstration UI (CSV export, event labels/tones).
import type { DemoReport } from './types'

/** CSV-safe cell: neutralises spreadsheet formula prefixes and quotes separators. */
export function csvEscape(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`
  return s
}

function csvRow(values: unknown[]): string {
  return values.map(csvEscape).join(',')
}

export function reportCsvFilename(report: DemoReport): string {
  const safe = `${report.scenario_id}-session-${report.session_id ?? 'x'}`.replace(/[^A-Za-z0-9_.-]+/g, '-')
  return `demo-report-${safe}.csv`
}

/** Build the CSV export for the final performance report using the real recorded metrics. */
export function buildDemoReportCsv(report: DemoReport): string {
  const lines: string[] = []
  lines.push('# Guided Live Demo — Final Performance Report')
  lines.push(csvRow(['scenario', report.scenario_title]))
  lines.push(csvRow(['scenario_id', report.scenario_id]))
  lines.push(csvRow(['session_id', report.session_id]))
  lines.push(csvRow(['seed', report.seed]))
  lines.push(csvRow(['sim_time_s', report.sim_time]))
  lines.push(csvRow(['duration_sim_s', report.duration_sim_s]))
  lines.push(csvRow(['generated_at', report.generated_at]))
  lines.push('')
  lines.push(csvRow(['metric', 'value']))
  const metrics: [string, unknown][] = [
    ['Total tasks', report.total_tasks],
    ['Completed tasks', report.completed_tasks],
    ['Failed tasks', report.failed_tasks],
    ['Average task completion time (sim s)', report.avg_task_completion_time],
    ['Robots total', report.robots_total],
    ['Robots utilized', report.robots_utilized],
    ['Robot idle time total (sim s)', report.robot_idle_time_total],
    ['Robot idle time average (sim s)', report.robot_idle_time_avg],
    ['Battery consumption (%)', report.battery_consumed],
    ['Distance travelled (cells)', report.distance_travelled],
    ['Collision avoidance events', report.collision_avoidance_events],
    ['Reassignment events', report.reassignment_events],
    ['Route recalculations', report.route_recalculations],
    ['Charging sessions', report.charging_sessions],
    ['Fleet utilization (%)', report.fleet_utilization],
    ['Task completion rate (%)', report.task_completion_rate],
    ['Average battery (%)', report.avg_battery],
  ]
  for (const [label, value] of metrics) lines.push(csvRow([label, value]))
  lines.push('')
  lines.push(csvRow(['Robots']))
  lines.push(
    csvRow([
      'id',
      'name',
      'type',
      'status',
      'battery_pct',
      'tasks_completed',
      'tasks_assigned_total',
      'idle_time_s',
      'busy_time_s',
      'charging_time_s',
      'distance_travelled_cells',
      'battery_consumed_pct',
      'collisions_avoided',
    ]),
  )
  for (const r of report.robots) {
    lines.push(
      csvRow([
        r.id,
        r.name,
        r.type,
        r.status,
        r.battery,
        r.tasks_completed,
        r.tasks_assigned_total,
        r.idle_time,
        r.busy_time,
        r.charging_time,
        r.distance_travelled,
        r.battery_consumed,
        r.collisions_avoided,
      ]),
    )
  }
  lines.push('')
  lines.push(csvRow(['Tasks']))
  lines.push(
    csvRow([
      'id',
      'type',
      'priority',
      'status',
      'assigned_robot_id',
      'reassign_count',
      'created_sim_time',
      'completed_sim_time',
      'completion_time_s',
    ]),
  )
  for (const t of report.tasks) {
    lines.push(
      csvRow([
        t.id,
        t.type,
        t.priority,
        t.status,
        t.assigned_robot_id,
        t.reassign_count,
        t.created_sim_time,
        t.completed_sim_time,
        t.completion_time,
      ]),
    )
  }
  return `${lines.join('\n')}\n`
}

/** Trigger a browser download for generated text (CSV reports). */
export function downloadTextFile(filename: string, content: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

export const DEMO_EVENT_LABELS: Record<string, string> = {
  TASK_CREATED: 'Task created',
  TASK_ASSIGNED: 'Task assigned',
  TASK_STARTED: 'Robot started moving',
  TASK_COMPLETED: 'Task completed',
  TASK_REASSIGNED: 'Task reassigned',
  TASK_FAILED: 'Task failed',
  TASK_CANCELLED: 'Task cancelled',
  COLLISION_CONFLICT: 'Path conflict detected',
  ROUTE_RECALCULATED: 'Route recalculated',
  PATH_BLOCKED: 'Path blocked',
  ROBOT_LOW_BATTERY: 'Battery warning',
  ROBOT_CRITICAL_BATTERY: 'Battery critical',
  ROBOT_CHARGING_DISPATCHED: 'Charging dispatched',
  ROBOT_CHARGING_STARTED: 'Charging started',
  ROBOT_CHARGING_COMPLETED: 'Charging complete',
  ROBOT_FAILED: 'Robot failure',
  ROBOT_RECOVERED: 'Robot recovered',
  ROBOT_PULLED_OVER: 'Pull-over',
  ROBOT_MAKING_WAY: 'Robot made way',
  DEADLOCK_DETECTED: 'Deadlock detected',
  OBSTACLE_ADDED: 'Obstacle added',
  OBSTACLE_REMOVED: 'Obstacle removed',
  DEMO_NOTE: 'Demo step',
}

export function demoEventLabel(type: string): string {
  return DEMO_EVENT_LABELS[type] ?? type.replace(/_/g, ' ').toLowerCase()
}

export function demoEventTone(level: string): string {
  if (level === 'error') return 'text-red-300'
  if (level === 'warning') return 'text-amber-300'
  if (level === 'info') return 'text-slate-300'
  return 'text-slate-400'
}

export function demoEventDot(level: string): string {
  if (level === 'error') return '#f87171'
  if (level === 'warning') return '#fbbf24'
  return '#38bdf8'
}

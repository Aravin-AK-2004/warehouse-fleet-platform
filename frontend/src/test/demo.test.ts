import { describe, expect, it } from 'vitest'
import {
  buildDemoReportCsv,
  csvEscape,
  demoEventDot,
  demoEventLabel,
  demoEventTone,
  reportCsvFilename,
} from '../demo'
import type { DemoReport } from '../types'

const report: DemoReport = {
  scenario_id: 'collision_avoidance',
  scenario_title: 'Collision Avoidance',
  session_id: 7,
  seed: 303,
  sim_time: 21.5,
  duration_sim_s: 21.5,
  generated_at: '2026-01-01T00:00:00+00:00',
  total_tasks: 2,
  completed_tasks: 2,
  failed_tasks: 0,
  cancelled_tasks: 0,
  pending_tasks: 0,
  avg_task_completion_time: 19.05,
  robots_total: 2,
  robots_utilized: 2,
  robot_idle_time_total: 2.3,
  robot_idle_time_avg: 1.15,
  battery_consumed: 7.83,
  distance_travelled: 36,
  collision_avoidance_events: 3,
  reassignment_events: 0,
  route_recalculations: 1,
  charging_sessions: 0,
  fleet_utilization: 80.1,
  task_completion_rate: 100,
  avg_battery: 90.2,
  robots: [
    {
      id: 'D-01',
      name: 'Picker-A',
      type: 'picking',
      type_name: 'Picking Robot',
      status: 'IDLE',
      battery: 92.1,
      tasks_completed: 1,
      tasks_assigned_total: 1,
      idle_time: 1.2,
      busy_time: 19.0,
      charging_time: 0,
      distance_travelled: 18,
      battery_consumed: 3.9,
      collisions_avoided: 2,
    },
  ],
  tasks: [
    {
      id: 'T-0001',
      type: 'PICKING',
      type_label: 'Picking',
      priority: 5,
      status: 'COMPLETED',
      assigned_robot_id: 'D-01',
      reassign_count: 0,
      created_sim_time: 0,
      completed_sim_time: 16.7,
      completion_time: 16.7,
    },
  ],
}

describe('guided demo CSV export', () => {
  it('escapes separators, quotes and neutralises spreadsheet formulas', () => {
    expect(csvEscape('plain')).toBe('plain')
    expect(csvEscape('a,b')).toBe('"a,b"')
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""')
    expect(csvEscape('line\nbreak')).toBe('"line\nbreak"')
    expect(csvEscape('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)")
    expect(csvEscape('+cmd|calc')).toBe("'+cmd|calc")
    expect(csvEscape('-2+3')).toBe("'-2+3")
    expect(csvEscape('@import')).toBe("'@import")
    expect(csvEscape('=cmd,1')).toBe(`"'=cmd,1"`)
    expect(csvEscape(null)).toBe('')
    expect(csvEscape(42)).toBe('42')
  })

  it('builds a CSV with header, summary metrics, per-robot and per-task tables from the report', () => {
    const csv = buildDemoReportCsv(report)
    expect(csv.endsWith('\n')).toBe(true)
    expect(csv).toContain('# Guided Live Demo — Final Performance Report')
    expect(csv).toContain('scenario,Collision Avoidance')
    expect(csv).toContain('scenario_id,collision_avoidance')
    expect(csv).toContain('session_id,7')
    expect(csv).toContain('seed,303')
    expect(csv).toContain('Total tasks,2')
    expect(csv).toContain('Completed tasks,2')
    expect(csv).toContain('Failed tasks,0')
    expect(csv).toContain('Average task completion time (sim s),19.05')
    expect(csv).toContain('Robots utilized,2')
    expect(csv).toContain('Robot idle time total (sim s),2.3')
    expect(csv).toContain('Battery consumption (%),7.83')
    expect(csv).toContain('Distance travelled (cells),36')
    expect(csv).toContain('Collision avoidance events,3')
    expect(csv).toContain('Reassignment events,0')
    // per-robot row
    expect(csv).toContain('D-01,Picker-A,picking,IDLE,92.1,1,1,1.2,19,0,18,3.9,2')
    // per-task row
    expect(csv).toContain('T-0001,PICKING,5,COMPLETED,D-01,0,0,16.7,16.7')
    // three table sections
    expect(csv).toContain('\nRobots\nid,name,type,status,battery_pct')
    expect(csv).toContain('\nTasks\nid,type,priority,status,assigned_robot_id')
  })

  it('includes every metric required by the final performance report', () => {
    const csv = buildDemoReportCsv(report)
    for (const label of [
      'Total tasks',
      'Completed tasks',
      'Failed tasks',
      'Average task completion time',
      'Robots utilized',
      'Robot idle time total',
      'Battery consumption',
      'Distance travelled',
      'Collision avoidance events',
      'Reassignment events',
    ]) {
      expect(csv).toContain(label)
    }
  })

  it('creates a safe filename from scenario id and session id', () => {
    expect(reportCsvFilename(report)).toBe('demo-report-collision_avoidance-session-7.csv')
    expect(reportCsvFilename({ ...report, scenario_id: 'weird / id', session_id: null })).toBe(
      'demo-report-weird-id-session-x.csv',
    )
  })
})

describe('guided demo event helpers', () => {
  it('maps engine event types to readable timeline labels', () => {
    expect(demoEventLabel('TASK_CREATED')).toBe('Task created')
    expect(demoEventLabel('TASK_ASSIGNED')).toBe('Task assigned')
    expect(demoEventLabel('TASK_STARTED')).toBe('Robot started moving')
    expect(demoEventLabel('COLLISION_CONFLICT')).toBe('Path conflict detected')
    expect(demoEventLabel('ROBOT_LOW_BATTERY')).toBe('Battery warning')
    expect(demoEventLabel('ROBOT_CHARGING_STARTED')).toBe('Charging started')
    expect(demoEventLabel('ROBOT_FAILED')).toBe('Robot failure')
    expect(demoEventLabel('TASK_REASSIGNED')).toBe('Task reassigned')
    expect(demoEventLabel('TASK_COMPLETED')).toBe('Task completed')
    expect(demoEventLabel('UNKNOWN_CUSTOM_EVENT')).toBe('unknown custom event')
  })

  it('colours timeline entries by real event level', () => {
    expect(demoEventTone('error')).toBe('text-red-300')
    expect(demoEventTone('warning')).toBe('text-amber-300')
    expect(demoEventTone('info')).toBe('text-slate-300')
    expect(demoEventDot('warning')).toBe('#fbbf24')
    expect(demoEventDot('info')).toBe('#38bdf8')
  })
})

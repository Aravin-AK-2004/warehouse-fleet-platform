import { useCallback, useEffect, useState } from 'react'
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell as RCell,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  Clock,
  Download,
  GitBranch,
  Route as RouteIcon,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react'
import { api } from '../api'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorBanner,
  Loading,
  StatCard,
  StatusBadge,
  TASK_TYPE_META,
  cx,
  fmtNumber,
  useInterval,
} from '../ui'
import type { AnalyticsSummary, TaskBreakdownEntry } from '../types'

const TOOLTIP_STYLE = {
  contentStyle: {
    background: '#0d1526',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: 10,
    fontSize: 12,
    color: '#e2e8f0',
  },
  labelStyle: { color: '#94a3b8' },
}

const TYPE_COLORS: Record<string, string> = {
  cleaning: '#22d3ee',
  picking: '#60a5fa',
  transport: '#fb923c',
  inspection: '#a78bfa',
}

export default function Analytics() {
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const data = await api.analyticsSummary()
      setSummary(data)
      setError(null)
    } catch (e: any) {
      setError(e?.message ?? String(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])
  useInterval(refresh, 2500)

  if (!summary && !error) {
    return (
      <Card>
        <Loading label="Loading analytics…" />
      </Card>
    )
  }
  if (!summary) {
    return <ErrorBanner message={error} onRetry={() => void refresh()} />
  }

  const s = summary.stats
  const history = summary.history
  const robots = summary.robots
  const breakdown = Object.values(summary.task_breakdown) as TaskBreakdownEntry[]
  const totalDistance = robots.reduce((acc, r) => acc + r.distance_travelled, 0)
  const totalEnergy = robots.reduce((acc, r) => acc + r.battery_consumed, 0)
  const avgUtil = robots.length ? robots.reduce((acc, r) => acc + r.utilization, 0) / robots.length : 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <Badge className="border-white/10 bg-white/[0.03] text-slate-300">Session #{summary.session.id}</Badge>
          <Badge className="border-white/10 bg-white/[0.03] text-slate-300">Seed {summary.session.seed}</Badge>
          <Badge className="border-white/10 bg-white/[0.03] text-slate-300">{history.length} telemetry samples</Badge>
          <span>All metrics are computed from live engine telemetry and persisted simulation events.</span>
        </div>
        <a href={api.exportCsvUrl()} download className="btn btn-primary btn-xs">
          <Download className="h-3.5 w-3.5" /> Download CSV report
        </a>
      </div>

      <ErrorBanner message={error} onRetry={() => void refresh()} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Tasks Completed" value={s.completed_tasks} sub={`${s.task_completion_rate.toFixed(0)}% completion rate`} icon={<CheckCircle2 className="h-4 w-4" />} tone="emerald" />
        <StatCard label="Tasks Pending" value={s.pending_tasks} sub={`${s.active_tasks} active · ${s.failed_tasks} failed`} icon={<Clock className="h-4 w-4" />} tone="amber" />
        <StatCard label="Avg Completion Time" value={`${s.avg_completion_time.toFixed(1)}s`} sub={`${s.avg_service_time.toFixed(1)}s from first assignment`} icon={<TrendingUp className="h-4 w-4" />} tone="sky" />
        <StatCard label="Task Reassignments" value={s.reassignments} sub={`${s.paths_blocked} blocked-route events`} icon={<GitBranch className="h-4 w-4" />} tone={s.reassignments > 0 ? 'amber' : 'slate'} />
        <StatCard label="Collision Avoidance Events" value={s.collisions_avoided} sub={`${s.routes_recalculated} route recalculations`} icon={<ShieldAlert className="h-4 w-4" />} tone={s.collisions_avoided > 0 ? 'amber' : 'slate'} />
        <StatCard label="Distance Travelled" value={`${fmtNumber(totalDistance, 0)}`} sub="cells across all robots" icon={<RouteIcon className="h-4 w-4" />} tone="cyan" />
        <StatCard label="Battery Consumed" value={`${fmtNumber(totalEnergy, 1)}%`} sub={`${s.charging_sessions} charging sessions`} icon={<BatteryCharging className="h-4 w-4" />} tone="violet" />
        <StatCard label="Avg Robot Utilization" value={`${avgUtil.toFixed(1)}%`} sub={`fleet ${s.fleet_utilization.toFixed(1)}% · idle ${s.avg_idle_time.toFixed(0)}s/robot`} icon={<TrendingUp className="h-4 w-4" />} tone="emerald" />
      </div>

      {history.length === 0 ? (
        <Card>
          <EmptyState title="No telemetry yet" hint="Run the simulation to collect time-series analytics." />
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader title="Task Throughput Over Time" subtitle="Completed, pending and active tasks (simulated seconds)" />
            <div className="h-64 p-3">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={history} margin={{ top: 8, right: 16, left: -14, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="t" stroke="#64748b" fontSize={11} tickFormatter={(v) => `${v}s`} />
                  <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} />
                  <Tooltip {...TOOLTIP_STYLE} labelFormatter={(v) => `t = ${v}s`} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Area type="monotone" dataKey="completed_tasks" name="Completed" stroke="#34d399" fill="#34d399" fillOpacity={0.18} strokeWidth={2} />
                  <Line type="monotone" dataKey="active_tasks" name="Active" stroke="#a78bfa" strokeWidth={1.5} dot={false} />
                  <Line type="monotone" dataKey="pending_tasks" name="Pending" stroke="#94a3b8" strokeWidth={1.5} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card>
            <CardHeader title="Battery & Fleet Utilization" subtitle="Average battery % and time-weighted utilization %" />
            <div className="h-64 p-3">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={history} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="t" stroke="#64748b" fontSize={11} tickFormatter={(v) => `${v}s`} />
                  <YAxis yAxisId="left" domain={[0, 100]} stroke="#64748b" fontSize={11} />
                  <YAxis yAxisId="right" orientation="right" domain={[0, 100]} stroke="#64748b" fontSize={11} />
                  <Tooltip {...TOOLTIP_STYLE} labelFormatter={(v) => `t = ${v}s`} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Area yAxisId="left" type="monotone" dataKey="avg_battery" name="Avg battery %" stroke="#38bdf8" fill="#38bdf8" fillOpacity={0.2} strokeWidth={2} />
                  <Line yAxisId="right" type="monotone" dataKey="fleet_utilization" name="Utilization %" stroke="#fbbf24" strokeWidth={2} dot={false} />
                  <Line yAxisId="right" type="monotone" dataKey="instant_utilization" name="Active now %" stroke="#fb923c" strokeWidth={1.5} strokeDasharray="4 3" dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card>
            <CardHeader title="Tasks Completed per Robot" subtitle="Robot performance comparison" />
            {robots.length === 0 ? (
              <EmptyState title="No robots in fleet" />
            ) : (
              <div className="h-64 p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={robots} margin={{ top: 8, right: 16, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="name" stroke="#64748b" fontSize={10} interval={0} angle={-25} textAnchor="end" height={50} />
                    <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} />
                    <Tooltip {...TOOLTIP_STYLE} />
                    <Bar dataKey="tasks_completed" name="Tasks completed" radius={[4, 4, 0, 0]}>
                      {robots.map((r) => (
                        <RCell key={r.id} fill={TYPE_COLORS[r.type] ?? '#38bdf8'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          <Card>
            <CardHeader title="Robot Utilization Comparison" subtitle="Share of active (busy) time since session start" />
            {robots.length === 0 ? (
              <EmptyState title="No robots in fleet" />
            ) : (
              <div className="h-64 p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={robots} layout="vertical" margin={{ top: 4, right: 24, left: 14, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} stroke="#64748b" fontSize={11} tickFormatter={(v) => `${v}%`} />
                    <YAxis type="category" dataKey="name" stroke="#64748b" fontSize={10} width={64} />
                    <Tooltip {...TOOLTIP_STYLE} formatter={(v: any) => [`${Number(v).toFixed(1)}%`, 'Utilization']} />
                    <Bar dataKey="utilization" name="Utilization %" radius={[0, 4, 4, 0]}>
                      {robots.map((r) => (
                        <RCell key={r.id} fill={TYPE_COLORS[r.type] ?? '#38bdf8'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>
        </div>
      )}

      <Card>
        <CardHeader title="Robot Performance Comparison" subtitle="Distance, energy, utilization and collaboration metrics per robot" />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead className="border-b border-white/[0.05]">
              <tr>
                <th className="table-th">Robot</th>
                <th className="table-th">Type</th>
                <th className="table-th">Status</th>
                <th className="table-th text-right">Tasks done</th>
                <th className="table-th text-right">Failed</th>
                <th className="table-th text-right">Distance</th>
                <th className="table-th text-right">Busy (s)</th>
                <th className="table-th text-right">Idle (s)</th>
                <th className="table-th text-right">Charging (s)</th>
                <th className="table-th text-right">Utilization</th>
                <th className="table-th text-right">Energy %</th>
                <th className="table-th text-right">Conflicts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {robots.map((r) => (
                <tr key={r.id} className="hover:bg-white/[0.02]">
                  <td className="table-td">
                    <span className="flex items-center gap-2 font-medium text-slate-100">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: TYPE_COLORS[r.type] ?? '#38bdf8' }} />
                      {r.name} <span className="font-mono text-[11px] text-slate-500">{r.id}</span>
                    </span>
                  </td>
                  <td className="table-td text-xs capitalize text-slate-400">{r.type}</td>
                  <td className="table-td">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="table-td text-right tabular-nums">{r.tasks_completed}</td>
                  <td className="table-td text-right tabular-nums">{r.tasks_failed}</td>
                  <td className="table-td text-right tabular-nums">{r.distance_travelled.toFixed(1)}</td>
                  <td className="table-td text-right tabular-nums">{r.busy_time.toFixed(0)}</td>
                  <td className="table-td text-right tabular-nums">{r.idle_time.toFixed(0)}</td>
                  <td className="table-td text-right tabular-nums">{r.charging_time.toFixed(0)}</td>
                  <td className="table-td text-right tabular-nums">{r.utilization.toFixed(1)}%</td>
                  <td className="table-td text-right tabular-nums">{r.battery_consumed.toFixed(1)}</td>
                  <td className="table-td text-right tabular-nums">{r.collisions_avoided}</td>
                </tr>
              ))}
              {robots.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-3 py-8 text-center text-xs text-slate-500">
                    No robots in the fleet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Task Breakdown by Type" subtitle="Completed, pending and failure counts with average completion time" />
          {breakdown.length === 0 ? (
            <EmptyState title="No tasks yet" hint="Create tasks or enable automatic task generation in Settings." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="border-b border-white/[0.05]">
                  <tr>
                    <th className="table-th">Type</th>
                    <th className="table-th text-right">Total</th>
                    <th className="table-th text-right">Completed</th>
                    <th className="table-th text-right">In progress</th>
                    <th className="table-th text-right">Pending</th>
                    <th className="table-th text-right">Failed</th>
                    <th className="table-th text-right">Avg time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {breakdown.map((b) => (
                    <tr key={b.type}>
                      <td className="table-td">
                        <Badge className={TASK_TYPE_META[b.type]?.cls}>{TASK_TYPE_META[b.type]?.label ?? b.type}</Badge>
                      </td>
                      <td className="table-td text-right tabular-nums">{b.total}</td>
                      <td className="table-td text-right tabular-nums text-emerald-300">{b.completed}</td>
                      <td className="table-td text-right tabular-nums text-violet-300">{b.in_progress}</td>
                      <td className="table-td text-right tabular-nums">{b.pending}</td>
                      <td className="table-td text-right tabular-nums text-red-300">{b.failed}</td>
                      <td className="table-td text-right tabular-nums">{b.avg_completion_time.toFixed(1)}s</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Persisted Records" subtitle="Database-backed history across sessions" />
          <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
            {[
              ['Alerts total', summary.database.alerts_total],
              ['Alerts unacknowledged', summary.database.alerts_unacknowledged],
              ['Assignments total', summary.database.assignments_total],
              ['Completed assignments', summary.database.completed_assignments],
              ['Reassignments persisted', summary.database.reassignments],
              ['Sessions recorded', summary.database.sessions_total],
            ].map(([label, value]) => (
              <div key={label as string} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                <p className="label">{label}</p>
                <p className="mt-1 text-xl font-semibold text-slate-100">{value}</p>
              </div>
            ))}
          </div>
          <div className="border-t border-white/[0.05] px-4 py-3 text-[11px] text-slate-500">
            <AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-amber-400" />
            Every chart and table on this page is derived from the simulation engine and the SQL database — no synthetic
            or hard-coded figures are used.
          </div>
        </Card>
      </div>
    </div>
  )
}

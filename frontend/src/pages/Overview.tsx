import { useCallback, useEffect, useState } from 'react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  AlertTriangle,
  BatteryCharging,
  Bot,
  CheckCircle2,
  Clock,
  Gauge,
  ListTodo,
  PlayCircle,
  PlugZap,
  Sparkles,
  TrendingUp,
  Wrench,
  Zap,
} from 'lucide-react'
import { api } from '../api'
import { useFleet } from '../store'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorBanner,
  Loading,
  ProgressBar,
  SEVERITY_STYLES,
  StatCard,
  StatusBadge,
  TASK_TYPE_META,
  batteryTone,
  cx,
  fmtDateTime,
  fmtSim,
  humanizePhase,
  priorityInfo,
  useAction,
  useInterval,
} from '../ui'
import type { AlertList, AnalyticsSummary, Task } from '../types'

function eventTone(type: string): string {
  if (type.includes('FAILED') || type.includes('CRITICAL')) return 'text-red-300'
  if (type.includes('REASSIGNED') || type.includes('BLOCKED') || type.includes('COLLISION') || type.includes('LOW_BATTERY'))
    return 'text-amber-300'
  if (type.includes('COMPLETED') || type.includes('CHARGING')) return 'text-emerald-300'
  if (type.includes('ASSIGNED') || type.includes('STARTED')) return 'text-sky-300'
  return 'text-slate-400'
}

const CHART_TOOLTIP = {
  contentStyle: {
    background: '#0d1526',
    border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: 10,
    fontSize: 12,
    color: '#e2e8f0',
  },
  labelStyle: { color: '#94a3b8' },
}

export default function Overview() {
  const state = useFleet((s) => s.state)
  const events = useFleet((s) => s.events)
  const alertVersion = useFleet((s) => s.alertVersion)
  const selectRobot = useFleet((s) => s.selectRobot)
  const setPage = useFleet((s) => s.setPage)
  const [alerts, setAlerts] = useState<AlertList | null>(null)
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const { busy, error, run } = useAction()

  const refresh = useCallback(async () => {
    try {
      const [a, s] = await Promise.all([api.alerts({ limit: 8 }), api.analyticsSummary()])
      setAlerts(a)
      setSummary(s)
      setLoadError(null)
    } catch (e: any) {
      setLoadError(e?.message ?? String(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh, alertVersion])

  useInterval(refresh, 3000)

  if (!state) {
    return (
      <Card>
        <Loading label="Connecting to the live simulation stream…" />
      </Card>
    )
  }

  const s = state.stats
  const taskById = new Map<string, Task>(state.tasks.map((t) => [t.id, t]))
  const history = summary?.history ?? []
  const pipeline: { key: string; label: string; color: string }[] = [
    { key: 'PENDING', label: 'Pending', color: '#94a3b8' },
    { key: 'ASSIGNED', label: 'Assigned', color: '#38bdf8' },
    { key: 'IN_PROGRESS', label: 'In Progress', color: '#a78bfa' },
    { key: 'COMPLETED', label: 'Completed', color: '#34d399' },
    { key: 'FAILED', label: 'Failed', color: '#f87171' },
    { key: 'CANCELLED', label: 'Cancelled', color: '#64748b' },
  ]
  const maxPipeline = Math.max(1, ...pipeline.map((p) => s.tasks_by_status[p.key] ?? 0))

  return (
    <div className="space-y-4">
      {/* header actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="flex items-center gap-1.5 rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1">
            <Clock className="h-3.5 w-3.5" /> Sim clock {fmtSim(state.sim_time)}
          </span>
          <span className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1">Seed {state.seed}</span>
          <span className="rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1">
            {state.settings.auto_generate ? `Auto tasks / ${state.settings.auto_generate_interval}s` : 'Auto tasks off'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            icon={<PlayCircle className="h-4 w-4" />}
            onClick={() => setPage('demo')}
            className="border border-cyan-300/40 bg-gradient-to-r from-cyan-400 to-sky-500 px-3.5 font-semibold text-ink-950 shadow-[0_0_26px_-6px_rgba(34,211,238,0.75)] hover:from-cyan-300 hover:to-sky-400"
            title="Open the guided control-room demonstration of all six scenarios"
          >
            Launch Live Demo
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<Sparkles className="h-3.5 w-3.5" />}
            loading={busy}
            onClick={() => run(() => api.generateTasks(3, true))}
          >
            Generate 3 sample tasks
          </Button>
          <Button variant="ghost" size="sm" icon={<Bot className="h-3.5 w-3.5" />} onClick={() => setPage('simulation')}>
            Open 3D Simulation
          </Button>
        </div>
      </div>

      <ErrorBanner message={error ?? loadError} onRetry={() => void refresh()} />

      {/* KPI grid */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Total Robots" value={s.total_robots} sub={`${s.idle_robots} idle · ${s.charging_robots} charging`} icon={<Bot className="h-4 w-4" />} tone="sky" />
        <StatCard label="Active Robots" value={s.active_robots} sub={`${s.waiting_robots} waiting on traffic`} icon={<Gauge className="h-4 w-4" />} tone="cyan" />
        <StatCard label="Idle Robots" value={s.idle_robots} sub="available for allocation" icon={<PlugZap className="h-4 w-4" />} tone="emerald" />
        <StatCard label="Charging" value={s.charging_robots} sub={`${s.charging_sessions} sessions total`} icon={<BatteryCharging className="h-4 w-4" />} tone="amber" />
        <StatCard label="Offline / Failed" value={s.offline_or_failed_robots} sub={`${s.failed_robots} failed · ${s.offline_robots} offline`} icon={<Wrench className="h-4 w-4" />} tone={s.offline_or_failed_robots > 0 ? 'red' : 'slate'} />
        <StatCard label="Avg Battery" value={`${s.avg_battery.toFixed(1)}%`} sub={`${s.battery_consumed.toFixed(1)}% consumed`} icon={<Zap className="h-4 w-4" />} tone="emerald" />
        <StatCard label="Active Tasks" value={s.active_tasks} sub={`${s.in_progress_tasks} in progress · ${s.assigned_tasks} assigned`} icon={<ListTodo className="h-4 w-4" />} tone="violet" />
        <StatCard label="Pending Tasks" value={s.pending_tasks} sub="waiting for a suitable robot" icon={<Clock className="h-4 w-4" />} tone="slate" />
        <StatCard label="Completed Tasks" value={s.completed_tasks} sub={`${s.failed_tasks} failed · ${s.cancelled_tasks} cancelled`} icon={<CheckCircle2 className="h-4 w-4" />} tone="emerald" />
        <StatCard label="Fleet Utilization" value={`${s.fleet_utilization.toFixed(1)}%`} sub={`${s.instant_utilization.toFixed(0)}% active right now`} icon={<TrendingUp className="h-4 w-4" />} tone="cyan" />
        <StatCard label="Completion Rate" value={`${s.task_completion_rate.toFixed(0)}%`} sub={`${s.tasks_total} tasks created`} icon={<CheckCircle2 className="h-4 w-4" />} tone="sky" />
        <StatCard label="Avg Completion Time" value={`${s.avg_completion_time.toFixed(1)}s`} sub={`${s.avg_service_time.toFixed(1)}s from first assignment`} icon={<Clock className="h-4 w-4" />} tone="violet" />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        {/* live fleet table */}
        <Card className="xl:col-span-2">
          <CardHeader
            title="Live Fleet Status"
            subtitle="Robots update automatically from the simulation engine"
            right={
              <Button variant="ghost" size="xs" onClick={() => setPage('fleet')}>
                Manage fleet
              </Button>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead className="border-b border-white/[0.05]">
                <tr>
                  <th className="table-th">Robot</th>
                  <th className="table-th">Status</th>
                  <th className="table-th">Battery</th>
                  <th className="table-th">Current task</th>
                  <th className="table-th">Activity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {state.robots.map((r) => {
                  const task = r.task_id ? taskById.get(r.task_id) : undefined
                  return (
                    <tr
                      key={r.id}
                      className="cursor-pointer transition-colors hover:bg-white/[0.025]"
                      onClick={() => {
                        selectRobot(r.id)
                        setPage('simulation')
                      }}
                    >
                      <td className="table-td">
                        <div className="flex items-center gap-2.5">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: r.color }} />
                          <div>
                            <p className="font-medium text-slate-100">{r.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {r.id} · {r.type_name}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="table-td">
                        <StatusBadge status={r.status} />
                      </td>
                      <td className="table-td">
                        <div className="flex items-center gap-2">
                          <div className="w-20">
                            <ProgressBar value={r.battery} color={batteryTone(r.battery)} />
                          </div>
                          <span className="w-10 text-right text-xs tabular-nums text-slate-300">{r.battery.toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className="table-td">
                        {task ? (
                          <div className="flex items-center gap-2">
                            <Badge className={TASK_TYPE_META[task.type]?.cls}>{TASK_TYPE_META[task.type]?.label ?? task.type}</Badge>
                            <span className="text-xs text-slate-300">{task.id}</span>
                            <span className={cx('text-[11px]', priorityInfo(task.priority).cls, 'rounded border px-1 py-0.5')}>
                              P{task.priority}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-600">—</span>
                        )}
                      </td>
                      <td className="table-td">
                        <span className="text-xs text-slate-400">{humanizePhase(r.phase)}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {/* right column */}
        <div className="space-y-4">
          <Card>
            <CardHeader title="Task Pipeline" subtitle={`${s.tasks_total} tasks in this session`} />
            <div className="space-y-2.5 p-4">
              {pipeline.map((p) => {
                const count = s.tasks_by_status[p.key] ?? 0
                return (
                  <div key={p.key} className="flex items-center gap-3">
                    <span className="w-20 text-xs text-slate-400">{p.label}</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.05]">
                      <div
                        className="h-full rounded-full transition-[width] duration-300"
                        style={{ width: `${(count / maxPipeline) * 100}%`, backgroundColor: p.color }}
                      />
                    </div>
                    <span className="w-6 text-right text-xs tabular-nums text-slate-300">{count}</span>
                  </div>
                )
              })}
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Recent Alerts"
              subtitle={alerts ? `${alerts.unacknowledged} unacknowledged` : 'Loading…'}
              right={
                <Button variant="ghost" size="xs" onClick={() => setPage('alerts')}>
                  Alert center
                </Button>
              }
            />
            {alerts && alerts.alerts.length > 0 ? (
              <ul className="divide-y divide-white/[0.04]">
                {alerts.alerts.slice(0, 5).map((a) => (
                  <li key={a.id} className="flex items-start gap-2.5 px-4 py-2.5">
                    <AlertTriangle className={cx('mt-0.5 h-3.5 w-3.5 shrink-0', a.acknowledged ? 'text-slate-600' : 'text-amber-400')} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-slate-200">{a.title}</p>
                      <p className="truncate text-[11px] text-slate-500">{a.message}</p>
                    </div>
                    <Badge className={SEVERITY_STYLES[a.severity] ?? SEVERITY_STYLES.INFO}>{fmtSim(a.sim_time)}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={<CheckCircle2 className="h-5 w-5 text-emerald-400" />} title="No alerts yet" hint="Operational alerts will appear here as the simulation runs." />
            )}
          </Card>

          <Card>
            <CardHeader title="Live Activity" subtitle="Event stream from the simulation engine" />
            {events.length > 0 ? (
              <ul className="max-h-64 space-y-1.5 overflow-y-auto px-4 py-3">
                {events.slice(0, 12).map((e) => (
                  <li key={e.seq} className="flex gap-2 text-xs">
                    <span className="w-11 shrink-0 font-mono text-[11px] text-slate-600">{fmtSim(e.sim_time)}</span>
                    <span className={cx('min-w-0 flex-1 break-words', eventTone(e.type))}>{e.message}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Waiting for events" hint="Start the simulation or create a task to see live activity." />
            )}
          </Card>
        </div>
      </div>

      {/* trend chart */}
      <Card>
        <CardHeader
          title="Fleet Trends"
          subtitle="Sampled every 2 simulated seconds from engine telemetry"
          right={
            <Badge className="border-white/10 bg-white/[0.03] text-slate-400">
              {history.length} samples · updated {fmtDateTime(new Date().toISOString())}
            </Badge>
          }
        />
        {history.length > 1 ? (
          <div className="grid gap-2 p-3 lg:grid-cols-2">
            <div className="h-56">
              <p className="label px-2 pb-1">Task throughput</p>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history} margin={{ top: 8, right: 16, left: -14, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradCompleted" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#34d399" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="#34d399" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="t" stroke="#64748b" fontSize={11} tickFormatter={(v) => `${v}s`} />
                  <YAxis stroke="#64748b" fontSize={11} allowDecimals={false} />
                  <Tooltip {...CHART_TOOLTIP} />
                  <Area type="monotone" dataKey="completed_tasks" name="Completed" stroke="#34d399" fill="url(#gradCompleted)" strokeWidth={2} />
                  <Area type="monotone" dataKey="pending_tasks" name="Pending" stroke="#94a3b8" fill="transparent" strokeWidth={1.5} />
                  <Area type="monotone" dataKey="active_tasks" name="Active" stroke="#a78bfa" fill="transparent" strokeWidth={1.5} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            <div className="h-56">
              <p className="label px-2 pb-1">Battery &amp; utilization</p>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history} margin={{ top: 8, right: 16, left: -14, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradBattery" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.3} />
                      <stop offset="100%" stopColor="#38bdf8" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                  <XAxis dataKey="t" stroke="#64748b" fontSize={11} tickFormatter={(v) => `${v}s`} />
                  <YAxis yAxisId="left" domain={[0, 100]} stroke="#64748b" fontSize={11} />
                  <YAxis yAxisId="right" orientation="right" domain={[0, 100]} stroke="#64748b" fontSize={11} />
                  <Tooltip {...CHART_TOOLTIP} />
                  <Area yAxisId="left" type="monotone" dataKey="avg_battery" name="Avg battery %" stroke="#38bdf8" fill="url(#gradBattery)" strokeWidth={2} />
                  <Line yAxisId="right" type="monotone" dataKey="fleet_utilization" name="Utilization %" stroke="#fbbf24" strokeWidth={2} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <EmptyState title="Not enough telemetry yet" hint="Run the simulation for a few seconds to populate trend charts." />
        )}
      </Card>
    </div>
  )
}

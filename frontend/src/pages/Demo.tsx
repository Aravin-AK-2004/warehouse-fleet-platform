import { type ReactNode, useEffect, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Crosshair,
  Download,
  Eye,
  FileText,
  Flag,
  Footprints,
  History,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Target,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { api } from '../api'
import { DemoEvidencePanel } from '../components/DemoEvidence'
import { ReplayTransport } from '../components/ReplayTransport'
import { buildDemoReportCsv, demoEventDot, demoEventLabel, demoEventTone, downloadTextFile, reportCsvFilename } from '../demo'
import { useFleet } from '../store'
import WarehouseScene, { type CameraMode } from '../three/WarehouseScene'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorBanner,
  Loading,
  ProgressBar,
  StatusBadge,
  cx,
  fmtSim,
  useAction,
  useInterval,
} from '../ui'
import { useReplay } from '../useReplay'
import type {
  DemoGuide,
  DemoReport,
  DemoScenarioMeta,
  DemoStage,
  DemoState,
  DemoStatus,
  ReplaySessionInfo,
  Warehouse,
} from '../types'

const STATUS_META: Record<DemoStatus, { label: string; cls: string }> = {
  idle: { label: 'Ready', cls: 'border-white/10 bg-white/[0.03] text-slate-300' },
  starting: { label: 'Starting', cls: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-200' },
  running: { label: 'Running', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' },
  paused: { label: 'Paused', cls: 'border-amber-400/30 bg-amber-400/10 text-amber-300' },
  completed: { label: 'Completed', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300' },
  cancelled: { label: 'Cancelled', cls: 'border-white/10 bg-white/[0.03] text-slate-300' },
  error: { label: 'Error', cls: 'border-red-400/30 bg-red-400/10 text-red-300' },
}

function GuideBlock({ icon, label, text, mono }: { icon: ReactNode; label: string; text: string; mono?: boolean }) {
  return (
    <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3">
      <p className="label flex items-center gap-1.5">
        {icon}
        {label}
      </p>
      <p className={cx('mt-1.5 text-xs leading-relaxed', mono ? 'font-mono text-[11px] text-cyan-200/90' : 'text-slate-300')}>{text}</p>
    </div>
  )
}

function ReportCard({ report, onExport }: { report: DemoReport | null; onExport: () => void }) {
  return (
    <Card>
      <CardHeader
        title="Final Performance Report"
        subtitle={
          report
            ? `${report.scenario_title} · session #${report.session_id} · seed ${report.seed} · ${fmtSim(report.sim_time)} sim time`
            : 'Computed from real recorded simulation data when the scenario completes'
        }
        right={
          report ? (
            <Button variant="primary" size="xs" icon={<Download className="h-3.5 w-3.5" />} onClick={onExport}>
              Export CSV
            </Button>
          ) : undefined
        }
      />
      {!report ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" />}
          title="Report not available yet"
          hint="Finish the active scenario and the final performance summary — tasks, utilisation, energy, distance, conflicts and reassignments — appears here."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-3 xl:grid-cols-5">
            {[
              ['Total tasks', report.total_tasks, `${report.tasks.length} recorded`],
              ['Completed tasks', report.completed_tasks, `completion rate ${report.task_completion_rate.toFixed(0)}%`],
              ['Failed tasks', report.failed_tasks, `${report.cancelled_tasks} cancelled · ${report.pending_tasks} pending`],
              ['Avg completion time', `${report.avg_task_completion_time.toFixed(1)}s`, 'creation → completion'],
              ['Robots utilized', `${report.robots_utilized} / ${report.robots_total}`, 'assigned or charged'],
              ['Robot idle time', `${report.robot_idle_time_total.toFixed(1)}s`, `avg ${report.robot_idle_time_avg.toFixed(1)}s / robot`],
              ['Battery consumption', `${report.battery_consumed.toFixed(1)}%`, `avg battery ${report.avg_battery.toFixed(1)}%`],
              ['Distance travelled', `${report.distance_travelled.toFixed(0)} cells`, 'fleet total'],
              ['Collision avoidance', report.collision_avoidance_events, `${report.route_recalculations} route recalculations`],
              ['Reassignment events', report.reassignment_events, `${report.charging_sessions} charging sessions`],
            ].map(([label, value, sub]) => (
              <div key={String(label)} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                <p className="label">{label}</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-100">{value}</p>
                <p className="text-[10px] leading-snug text-slate-500">{sub}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-4 border-t border-white/[0.06] p-4 xl:grid-cols-2">
            <div>
              <p className="label mb-1.5">Per-robot results</p>
              <div className="max-h-64 overflow-auto rounded-lg border border-white/[0.06]">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-ink-900 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-2 py-1.5 font-medium">Robot</th>
                      <th className="px-2 py-1.5 font-medium">Status</th>
                      <th className="px-2 py-1.5 text-right font-medium">Tasks</th>
                      <th className="px-2 py-1.5 text-right font-medium">Idle</th>
                      <th className="px-2 py-1.5 text-right font-medium">Dist.</th>
                      <th className="px-2 py-1.5 text-right font-medium">Battery Δ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.robots.map((r) => (
                      <tr key={r.id} className="border-t border-white/[0.04] text-slate-300">
                        <td className="px-2 py-1.5">
                          <span className="font-medium text-slate-200">{r.name}</span>{' '}
                          <span className="text-slate-500">{r.id}</span>
                        </td>
                        <td className="px-2 py-1.5">{r.status}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{r.tasks_completed}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{r.idle_time.toFixed(1)}s</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{r.distance_travelled.toFixed(0)}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">{r.battery_consumed.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div>
              <p className="label mb-1.5">Recorded tasks</p>
              <div className="max-h-64 overflow-auto rounded-lg border border-white/[0.06]">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-ink-900 text-[10px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-2 py-1.5 font-medium">Task</th>
                      <th className="px-2 py-1.5 font-medium">Type</th>
                      <th className="px-2 py-1.5 font-medium">Robot</th>
                      <th className="px-2 py-1.5 font-medium">Status</th>
                      <th className="px-2 py-1.5 text-right font-medium">Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.tasks.map((t) => (
                      <tr key={t.id} className="border-t border-white/[0.04] text-slate-300">
                        <td className="px-2 py-1.5 font-mono">{t.id}</td>
                        <td className="px-2 py-1.5">
                          {t.type_label} <span className="text-slate-500">P{t.priority}</span>
                        </td>
                        <td className="px-2 py-1.5">{t.assigned_robot_id ?? '—'}</td>
                        <td className="px-2 py-1.5">{t.status}</td>
                        <td className="px-2 py-1.5 text-right tabular-nums">
                          {t.completion_time != null ? `${t.completion_time.toFixed(1)}s` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <p className="border-t border-white/[0.06] px-4 py-2 text-[10px] text-slate-600">
            Generated {report.generated_at} · values computed directly from recorded engine statistics (no estimated or fabricated numbers).
          </p>
        </>
      )}
    </Card>
  )
}

export default function Demo() {
  const state = useFleet((s) => s.state)
  const connected = useFleet((s) => s.connected)
  const demo = useFleet((s) => s.demo)
  const setDemo = useFleet((s) => s.setDemo)
  const setPage = useFleet((s) => s.setPage)
  const selectedRobotId = useFleet((s) => s.selectedRobotId)
  const selectRobot = useFleet((s) => s.selectRobot)
  const [warehouse, setWarehouse] = useState<Warehouse | null>(null)
  const [warehouseError, setWarehouseError] = useState<string | null>(null)
  const [scenarios, setScenarios] = useState<DemoScenarioMeta[] | null>(null)
  const [scenarioError, setScenarioError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string>('intelligent_allocation')
  const [view, setView] = useState<'live' | 'replay'>('live')
  const [cameraMode, setCameraMode] = useState<CameraMode>('perspective')
  const [cameraResetToken, setCameraResetToken] = useState(0)
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null)
  const { busy, error: actionError, run, clearError } = useAction()
  const preferReplayId = demo?.active && demo.session_id != null ? demo.session_id : null
  const replay = useReplay(view === 'replay', preferReplayId)

  useEffect(() => {
    let alive = true
    api
      .warehouse()
      .then((w) => {
        if (alive) setWarehouse(w)
      })
      .catch((e) => {
        if (alive) setWarehouseError(e?.message ?? String(e))
      })
    api
      .demoScenarios()
      .then((rows) => {
        if (!alive) return
        setScenarios(rows)
        setSelectedId((prev) => (rows.some((r) => r.id === prev) ? prev : rows[0]?.id ?? prev))
      })
      .catch((e) => {
        if (alive) setScenarioError(e?.message ?? String(e))
      })
    api
      .demoState()
      .then((st) => {
        if (alive) setDemo(st)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [setDemo])

  // Fallback synchronisation for REST actions / reconnects; the WebSocket also pushes 'demo' snapshots.
  useInterval(async () => {
    try {
      const st = await api.demoState()
      setDemo(st)
    } catch {
      /* ignore transient polling errors */
    }
  }, 2500)

  if (!state) {
    return (
      <Card>
        <Loading label="Connecting to the live simulation stream…" />
      </Card>
    )
  }
  if (warehouseError) return <ErrorBanner message={warehouseError} onRetry={() => window.location.reload()} />
  if (!warehouse) {
    return (
      <Card>
        <Loading label="Loading warehouse map…" />
      </Card>
    )
  }
  if (scenarioError) return <ErrorBanner message={scenarioError} onRetry={() => window.location.reload()} />
  if (!scenarios || !demo) {
    return (
      <Card>
        <Loading label="Loading guided demonstration…" />
      </Card>
    )
  }

  const meta: DemoScenarioMeta | null =
    (demo.active && demo.scenario) || scenarios.find((s) => s.id === selectedId) || scenarios[0] || null
  if (!meta) {
    return (
      <Card>
        <EmptyState icon={<FileText className="h-5 w-5" />} title="No demo scenarios available" />
      </Card>
    )
  }

  const active = demo.active === true
  const status: DemoStatus = active ? demo.status : 'idle'
  const statusMeta = STATUS_META[status] ?? STATUS_META.idle
  const scenarioId = active ? demo.scenario_id : meta.id
  const stages: DemoStage[] = active ? demo.stages : meta.stages.map((s) => ({ ...s, status: 'pending', reached_sim_time: null }))
  const totalStages = Math.max(1, stages.length)
  const stageIndex = active ? Math.min(demo.stage_index, totalStages - 1) : 0
  const currentStage = stages[stageIndex] ?? stages[0]
  const progress = active ? demo.progress : 0
  const guide: DemoGuide | null =
    active && demo.guide
      ? demo.guide
      : meta.stages[0]
        ? { ...meta.stages[0], step: 1, total_steps: meta.stages.length, status: 'pending', manual_preview: false }
        : null
  const history = demo.history ?? []
  const report = active ? demo.report : null
  const isReplayView = view === 'replay'
  const s = state.stats
  const displayRobots = state.robots
  const selectedRobot = displayRobots.find((r) => r.id === selectedRobotId) ?? null
  const selectedZone = selectedZoneId ? warehouse.locations.find((l) => l.id === selectedZoneId) ?? null : null
  const sceneRobots = isReplayView ? replay.sample?.robots ?? [] : displayRobots
  const sceneObstacles = isReplayView ? replay.sample?.obstacles ?? [] : state.obstacles
  const timelineEvents = isReplayView
    ? replay.data
      ? replay.data.events
          .filter((e) => e.sim_time <= replay.t + 0.001)
          .slice(-40)
          .reverse()
          .map((e) => ({ seq: e.id, type: e.category, sim_time: e.sim_time, message: e.message, level: e.level }))
      : []
    : active
      ? demo.events
      : []

  // ------------------------------------------------------------------ actions
  const runDemo = (fn: () => Promise<DemoState>, toLive = true) =>
    run(async () => {
      const res = await fn()
      setDemo(res)
      if (toLive) setView('live')
      return res
    })
  const handleStart = (id?: string) => {
    const target = id ?? meta.id
    if (active && target === scenarioId) return
    void runDemo(() => api.demoStart(target, true))
  }
  const handleCard = (id: string) => {
    if (busy) return
    setSelectedId(id)
    if (active && id !== scenarioId) void runDemo(() => api.demoStart(id, true))
  }
  const handleRestart = () => void runDemo(() => api.demoRestart(true))
  const handleReset = () => void runDemo(() => api.demoReset(true))
  const handleNext = () => void runDemo(() => api.demoNext(true))
  const handlePrev = () => void runDemo(() => api.demoPrevious(true))
  const handlePause = () => void runDemo(() => api.demoPause(), false)
  const handleResume = () => void runDemo(() => api.demoResume(), false)
  const handleAdvance = () => void runDemo(() => api.demoAdvance(), false)
  const handleExit = () =>
    run(async () => {
      const res = await api.demoCancel()
      setDemo(res)
      setView('live')
      setPage('overview')
    })
  const handleSpeed = (speed: number) =>
    run(async () => {
      const res = await api.setSpeed(speed)
      useFleet.getState().applyState(res)
    })
  const handleExport = () => {
    if (!report) return
    downloadTextFile(reportCsvFilename(report), buildDemoReportCsv(report))
  }
  const sessionLabel = (sess: ReplaySessionInfo) => {
    const h = history.find((x) => x.session_id === sess.id)
    return `Session #${sess.id}${h ? ` · Demo: ${h.title}` : ''} · seed ${sess.seed} · ${fmtSim(sess.sim_time)} · ${sess.frames_count} frames${sess.current ? ' (current)' : ''}`
  }
  const liveChip = !active
    ? 'STANDBY'
    : status === 'completed'
      ? 'FINAL STATE'
      : status === 'paused'
        ? 'PAUSED'
        : 'LIVE'
  const statTiles: [string, ReactNode, string][] = [
    ['Total robots', s.total_robots, `${s.failed_robots} failed · ${s.offline_robots} offline`],
    ['Active robots', s.active_robots, `${s.waiting_robots} waiting on traffic`],
    ['Idle robots', s.idle_robots, 'available for allocation'],
    ['Charging robots', s.charging_robots, `${s.charging_sessions} sessions`],
    ['Completed tasks', s.completed_tasks, `of ${s.tasks_total} total`],
    ['Pending tasks', s.pending_tasks, `${s.active_tasks} active · ${s.in_progress_tasks} in progress`],
    ['Failed tasks', s.failed_tasks, `${s.cancelled_tasks} cancelled`],
    ['Battery average', `${s.avg_battery.toFixed(1)}%`, `${s.battery_consumed.toFixed(1)}% consumed`],
  ]

  return (
    <div className="space-y-4">
      {/* A. Demo header */}
      <Card className="overflow-hidden">
        <div className="border-b border-white/[0.06] bg-gradient-to-r from-cyan-500/[0.09] via-sky-500/[0.04] to-transparent px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cx(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em]',
                    status === 'running'
                      ? 'border-cyan-400/40 bg-cyan-400/10 text-cyan-200'
                      : status === 'completed'
                        ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
                        : 'border-white/10 bg-white/[0.03] text-slate-300',
                  )}
                >
                  <span
                    className={cx(
                      'h-1.5 w-1.5 rounded-full',
                      status === 'running' ? 'animate-pulse bg-cyan-300' : status === 'completed' ? 'bg-emerald-400' : 'bg-slate-400',
                    )}
                  />
                  Live Demo
                </span>
                <span className={cx('inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider', statusMeta.cls)}>
                  {statusMeta.label}
                </span>
                <span className="text-[11px] text-slate-500">
                  Scenario {meta.number} of 6 · seed {active ? demo.seed : meta.seed} · session #{active ? demo.session_id : '—'}
                </span>
              </div>
              <div>
                <h2 className="text-lg font-semibold text-slate-50 sm:text-xl">{meta.title}</h2>
                <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">{meta.description}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {active ? (
                <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-3.5 w-3.5" />} onClick={handleExit} loading={busy}>
                  Exit Demo
                </Button>
              ) : (
                <Button variant="ghost" size="sm" icon={<ArrowLeft className="h-3.5 w-3.5" />} onClick={() => setPage('overview')}>
                  Back to Dashboard
                </Button>
              )}
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-x-4 gap-y-2">
            <div className="min-w-[200px] flex-1">
              <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-slate-400">
                  Stage {stageIndex + 1} of {totalStages}: <span className="text-slate-200">{currentStage?.title}</span>
                </span>
                <span className="font-mono text-slate-300">{Math.round(progress)}%</span>
              </div>
              <ProgressBar value={progress} color="#22d3ee" />
            </div>
            <span className="text-[11px] text-slate-500">
              Sim clock <span className="font-mono text-slate-300">{fmtSim(active ? demo.sim_time : state.sim_time)}</span> ·{' '}
              {state.paused ? 'paused' : `${state.speed}× running`}
            </span>
          </div>
        </div>

        {/* E. Demonstration controls */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5" role="group" aria-label="Demo controls">
          {!active ? (
            <Button variant="primary" size="sm" icon={<Play className="h-3.5 w-3.5" />} onClick={() => handleStart()} loading={busy}>
              Start Demo
            </Button>
          ) : null}
          {active && status === 'running' ? (
            <Button variant="primary" size="sm" icon={<Pause className="h-3.5 w-3.5" />} onClick={handlePause} loading={busy}>
              Pause Demo
            </Button>
          ) : null}
          {active && status === 'paused' ? (
            <Button variant="primary" size="sm" icon={<Play className="h-3.5 w-3.5" />} onClick={handleResume} loading={busy}>
              Resume Demo
            </Button>
          ) : null}
          {active && status === 'completed' ? (
            <Button variant="primary" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={handleRestart} loading={busy}>
              Restart Scenario
            </Button>
          ) : null}
          {active && status !== 'completed' ? (
            <Button variant="ghost" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={handleRestart} loading={busy}>
              Restart Scenario
            </Button>
          ) : null}
          {active ? (
            <Button variant="ghost" size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={handleReset} loading={busy}>
              Reset Simulation
            </Button>
          ) : null}
          <div className="mx-1 hidden h-5 w-px bg-white/10 sm:block" />
          <Button
            variant="ghost"
            size="sm"
            icon={<ArrowLeft className="h-3.5 w-3.5" />}
            onClick={handlePrev}
            loading={busy}
            title="Previous scenario"
          >
            Previous Scenario
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<ArrowRight className="h-3.5 w-3.5" />}
            onClick={handleNext}
            loading={busy}
            title="Next scenario"
          >
            Next Scenario
          </Button>
          <div className="ml-auto flex items-center gap-1.5">
            <span className="text-[11px] text-slate-500">Sim clock speed</span>
            <div
              className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5"
              role="group"
              aria-label="Demo simulation speed"
              title="Changes the real simulation clock, not just visual animations"
            >
              {[1, 2, 4].map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => handleSpeed(sp)}
                  className={cx(
                    'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                    state.speed === sp ? 'bg-cyan-400/20 text-cyan-200' : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  {sp}×
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {/* Scenario selector */}
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" role="tablist" aria-label="Demo scenarios">
        {scenarios.map((sc) => {
          const isSelected = sc.id === scenarioId
          const done = history.some((h) => h.scenario_id === sc.id && h.status === 'completed')
          return (
            <button
              key={sc.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              disabled={busy}
              onClick={() => handleCard(sc.id)}
              className={cx(
                'flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-60',
                isSelected
                  ? 'border-cyan-400/40 bg-cyan-400/[0.08]'
                  : 'border-white/[0.06] bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.04]',
              )}
            >
              <span
                className={cx(
                  'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-[11px] font-bold',
                  isSelected ? 'border-cyan-400/40 bg-cyan-400/15 text-cyan-200' : 'border-white/10 bg-white/[0.03] text-slate-400',
                )}
              >
                {sc.number}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                  <span className="truncate">{sc.title}</span>
                  {done ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" /> : null}
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-slate-500">{sc.short}</span>
              </span>
            </button>
          )
        })}
      </div>

      {actionError || demo.error ? <ErrorBanner message={actionError ?? demo.error} onRetry={clearError} /> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* left column: 3D warehouse, guide, report */}
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-ink-950/50 px-3 py-2">
              <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.02] p-0.5" role="tablist" aria-label="View source">
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isReplayView}
                  onClick={() => setView('live')}
                  className={cx(
                    'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                    !isReplayView ? 'bg-cyan-400/15 text-cyan-200' : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  <Eye className="h-3.5 w-3.5" /> Live 3D View
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isReplayView}
                  onClick={() => setView('replay')}
                  className={cx(
                    'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                    isReplayView ? 'bg-amber-400/15 text-amber-200' : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  <History className="h-3.5 w-3.5" /> Session Replay
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Camera controls">
                <button
                  type="button"
                  onClick={() => setCameraMode('perspective')}
                  className={cx(
                    'flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                    cameraMode === 'perspective' ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                  )}
                >
                  <Eye className="h-3.5 w-3.5" /> Perspective
                </button>
                <button
                  type="button"
                  onClick={() => setCameraMode('top')}
                  className={cx(
                    'flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                    cameraMode === 'top' ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                  )}
                >
                  <Crosshair className="h-3.5 w-3.5" /> Top-down
                </button>
                <button
                  type="button"
                  onClick={() => setCameraMode('first')}
                  className={cx(
                    'flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                    cameraMode === 'first' ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                  )}
                  title="First-person walkthrough (WASD + drag to look)"
                >
                  <Footprints className="h-3.5 w-3.5" /> First-person
                </button>
                <button
                  type="button"
                  onClick={() => setCameraResetToken((t) => t + 1)}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium text-slate-400 transition-colors hover:bg-white/[0.04] hover:text-slate-200"
                  title="Reset camera position"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset camera
                </button>
              </div>
            </div>
            <div className="relative h-[46vh] min-h-[360px] w-full xl:h-[calc(100vh-560px)] xl:min-h-[400px]">
              <WarehouseScene
                warehouse={warehouse}
                robots={sceneRobots}
                obstacles={sceneObstacles}
                selectedRobotId={isReplayView ? null : selectedRobotId}
                selectedZoneId={isReplayView ? null : selectedZoneId}
                onSelectRobot={(id) => {
                  if (isReplayView) return
                  selectRobot(id)
                  if (id) setSelectedZoneId(null)
                }}
                onSelectZone={(id) => {
                  if (isReplayView) return
                  setSelectedZoneId(id)
                  if (id) selectRobot(null)
                }}
                cameraMode={cameraMode}
                cameraResetToken={cameraResetToken}
              />
              <div className="pointer-events-none absolute left-3 top-3 flex flex-wrap gap-1.5">
                {isReplayView ? (
                  <span className="rounded-md border border-amber-400/30 bg-ink-950/85 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-200 backdrop-blur">
                    Replay · {fmtSim(replay.t)}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 rounded-md border border-white/10 bg-ink-950/85 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-200 backdrop-blur">
                    <span
                      className={cx(
                        'h-1.5 w-1.5 rounded-full',
                        active && status === 'running' ? 'animate-pulse bg-emerald-400' : active && status === 'paused' ? 'bg-amber-400' : 'bg-slate-400',
                      )}
                    />
                    {liveChip} · {fmtSim(state.sim_time)} · {state.speed}×
                  </span>
                )}
                {!isReplayView && selectedRobot ? (
                  <span className="rounded-md border border-cyan-400/30 bg-ink-950/85 px-2 py-1 text-[11px] text-cyan-100 backdrop-blur">
                    {selectedRobot.name} · {selectedRobot.status} · {selectedRobot.battery.toFixed(1)}%
                  </span>
                ) : null}
                {!isReplayView && selectedZone ? (
                  <span className="rounded-md border border-sky-400/30 bg-ink-950/85 px-2 py-1 text-[11px] text-sky-100 backdrop-blur">
                    Zone: {selectedZone.name}
                  </span>
                ) : null}
              </div>
              {!isReplayView ? (
                <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="rounded-md border border-white/10 bg-ink-950/80 px-2 py-1 text-[10px] text-slate-400 backdrop-blur">
                    {cameraMode === 'first'
                      ? 'W A S D / arrows: walk · drag: look · Shift: sprint'
                      : 'Click a robot or station to highlight · drag to orbit · scroll to zoom'}
                  </span>
                  {active ? (
                    <span className="rounded-md border border-white/10 bg-ink-950/80 px-2 py-1 text-[10px] text-slate-400 backdrop-blur">
                      {state.tasks.length} tasks · {displayRobots.length} demo robots
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
            {isReplayView ? (
              <>
                {history.some((h) => h.session_id != null) ? (
                  <div className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] bg-ink-900/70 px-4 py-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Recorded demo sessions</span>
                    {history
                      .filter((h) => h.session_id != null)
                      .slice(0, 6)
                      .map((h) => (
                        <button
                          key={`${h.session_id}-${h.finished_at ?? h.status}`}
                          type="button"
                          onClick={() => replay.selectSession(h.session_id as number)}
                          className={cx(
                            'rounded-md border px-2 py-0.5 text-[11px] transition-colors',
                            replay.sessionId === h.session_id
                              ? 'border-amber-400/40 bg-amber-400/10 text-amber-200'
                              : 'border-white/10 bg-white/[0.03] text-slate-300 hover:text-slate-100',
                          )}
                        >
                          #{h.session_id} · {h.title} <span className="text-slate-500">({h.status})</span>
                        </button>
                      ))}
                  </div>
                ) : null}
                <ReplayTransport
                  sessions={replay.sessions}
                  sessionId={replay.sessionId}
                  onSelectSession={replay.selectSession}
                  onRefresh={replay.refresh}
                  data={replay.data}
                  loading={replay.loading}
                  error={replay.error}
                  onRetry={replay.retry}
                  t={replay.t}
                  duration={replay.duration}
                  playing={replay.playing}
                  speed={replay.speed}
                  onTogglePlay={replay.togglePlay}
                  onSeek={replay.setT}
                  onSpeedChange={replay.setSpeed}
                  sessionLabel={sessionLabel}
                  sessionSummary={
                    replay.currentSession ? (
                      <span>
                        · completed {replay.currentSession.tasks_completed} tasks · {replay.currentSession.reassignments} reassignments ·{' '}
                        {replay.currentSession.collisions_avoided} conflicts avoided
                      </span>
                    ) : null
                  }
                  emptyHint="Run a demo scenario first — its session is then listed here for replay with recorded robot movements and events."
                />
              </>
            ) : null}
          </Card>

          {/* Guided explanation */}
          <Card>
            <CardHeader
              title="Guided Explanation"
              subtitle={guide ? `Step ${guide.step} of ${guide.total_steps} · ${guide.title}` : 'Scenario guide'}
              right={
                guide?.manual_preview && active ? (
                  <Badge className="border-amber-400/30 bg-amber-400/10 text-amber-200">Previewing ahead — waiting for the real condition</Badge>
                ) : active && currentStage ? (
                  <Badge
                    className={
                      currentStage.status === 'done'
                        ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-200'
                        : 'border-cyan-400/30 bg-cyan-400/10 text-cyan-200'
                    }
                  >
                    {currentStage.status === 'done' ? 'Stage complete' : `Stage ${stageIndex + 1} active`}
                  </Badge>
                ) : (
                  <Badge className="border-white/10 bg-white/[0.03] text-slate-300">Preview</Badge>
                )
              }
            />
            <div className="space-y-3 p-4">
              <ol className="flex flex-wrap gap-1.5" aria-label="Scenario stages">
                {stages.map((st, idx) => (
                  <li
                    key={st.id}
                    className={cx(
                      'flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]',
                      st.status === 'done'
                        ? 'border-emerald-400/25 bg-emerald-400/[0.08] text-emerald-200'
                        : st.status === 'active'
                          ? 'border-cyan-400/40 bg-cyan-400/10 text-cyan-100'
                          : 'border-white/[0.06] bg-white/[0.02] text-slate-500',
                    )}
                  >
                    {st.status === 'done' ? <CheckCircle2 className="h-3 w-3" /> : <span className="font-mono text-[10px]">{idx + 1}</span>}
                    <span>{st.title}</span>
                  </li>
                ))}
              </ol>
              {guide ? (
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <GuideBlock icon={<Activity className="h-3.5 w-3.5 text-cyan-300" />} label="What is happening?" text={guide.what} />
                  <GuideBlock icon={<Target className="h-3.5 w-3.5 text-sky-300" />} label="Why is it happening?" text={guide.why} />
                  <GuideBlock icon={<Cpu className="h-3.5 w-3.5 text-violet-300" />} label="Algorithm responsible" text={guide.algorithm} mono />
                  <GuideBlock icon={<Flag className="h-3.5 w-3.5 text-emerald-300" />} label="Expected result" text={guide.expected} />
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="max-w-xl text-[11px] leading-relaxed text-slate-500">
                  {active
                    ? 'Stages advance automatically only when the real engine satisfies each condition. “Next step” moves the explanation forward manually without faking progress.'
                    : 'Scenario objectives: ' + meta.objective + ' Expected: ' + meta.expected_result}
                </p>
                <Button
                  variant="ghost"
                  size="xs"
                  icon={<SkipForward className="h-3.5 w-3.5" />}
                  onClick={handleAdvance}
                  disabled={!active || busy || status === 'completed'}
                  loading={busy}
                  title="Manual progression (explanation only — scenario completion still requires real conditions)"
                >
                  Next step
                </Button>
              </div>
            </div>
          </Card>

          <ReportCard report={report} onExport={handleExport} />
        </div>

        {/* right column: live stats, timeline, scenario evidence */}
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Live Statistics"
              subtitle={active ? 'Scenario fleet · streamed from the engine (~10 Hz)' : 'Current fleet · waiting for scenario start'}
              right={
                <span className={cx('flex items-center gap-1.5 text-[11px]', connected ? 'text-emerald-300' : 'text-amber-300')}>
                  {connected ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                  {connected ? 'Real-time' : 'Reconnecting'}
                </span>
              }
            />
            <div className="grid grid-cols-2 gap-2 p-3">
              {statTiles.map(([label, value, sub]) => (
                <div key={label} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">{label}</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-100">{value}</p>
                  <p className="truncate text-[10px] text-slate-500" title={sub}>
                    {sub}
                  </p>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader
              title={isReplayView ? 'Replay Events' : 'Event Timeline'}
              subtitle={
                isReplayView
                  ? replay.data
                    ? `${timelineEvents.length} shown · up to ${fmtSim(replay.t)}`
                    : 'Recorded session events'
                  : `${timelineEvents.length} recent events · real engine stream`
              }
            />
            {timelineEvents.length ? (
              <ul className="max-h-[320px] space-y-1 overflow-y-auto p-2">
                {timelineEvents.slice(0, 80).map((e, idx) => (
                  <li key={`${e.seq}-${idx}`} className="flex gap-2 rounded-md px-1.5 py-1 text-[11px] hover:bg-white/[0.02]">
                    <span className="w-10 shrink-0 font-mono text-[10px] leading-4 text-slate-600">{fmtSim(e.sim_time)}</span>
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: demoEventDot(e.level) }} />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium text-slate-300">{demoEventLabel(e.type)}</span>
                      <span className={cx('ml-1.5 break-words', demoEventTone(e.level))}>{e.message}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                icon={<Activity className="h-5 w-5" />}
                title={isReplayView ? 'No events at this replay time' : 'No demo events yet'}
                hint={
                  isReplayView
                    ? 'Press Play or drag the replay timeline to step through the recorded session.'
                    : 'Start a scenario to stream real task, navigation, charging and fault events here.'
                }
              />
            )}
          </Card>

          <DemoEvidencePanel
            scenarioId={active ? scenarioId : null}
            demo={active ? demo : null}
            liveRobots={displayRobots}
            liveUtilization={s.instant_utilization}
            tasks={state.tasks}
          />
        </div>
      </div>
    </div>
  )
}

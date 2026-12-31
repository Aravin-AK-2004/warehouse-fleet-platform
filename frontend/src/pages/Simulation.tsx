import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Building2,
  Camera,
  Crosshair,
  Eye,
  Footprints,
  History,
  Layers,
  MapPin,
  MousePointer2,
  Navigation,
  RotateCcw,
  Route as RouteIcon,
  Zap,
} from 'lucide-react'
import { api } from '../api'
import { ReplayTransport } from '../components/ReplayTransport'
import { useFleet } from '../store'
import WarehouseScene, { type CameraMode } from '../three/WarehouseScene'
import { useReplay } from '../useReplay'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorBanner,
  Loading,
  ProgressBar,
  STATION_COLORS,
  STATUS_DOT,
  StatusBadge,
  TASK_TYPE_META,
  batteryTone,
  cx,
  fmtDateTime,
  fmtSim,
  humanizePhase,
} from '../ui'
import type { Cell, Warehouse } from '../types'

const ROBOT_TYPES = [
  { key: 'cleaning', label: 'Cleaning', color: '#22d3ee' },
  { key: 'picking', label: 'Picking', color: '#60a5fa' },
  { key: 'transport', label: 'Transport', color: '#fb923c' },
  { key: 'inspection', label: 'Inspection', color: '#a78bfa' },
]

const STATUS_LEGEND = ['IDLE', 'MOVING', 'EXECUTING', 'CHARGING', 'WAITING', 'OFFLINE', 'FAILED']

export default function Simulation() {
  const state = useFleet((s) => s.state)
  const selectedRobotId = useFleet((s) => s.selectedRobotId)
  const selectRobot = useFleet((s) => s.selectRobot)
  const setPage = useFleet((s) => s.setPage)
  const [warehouse, setWarehouse] = useState<Warehouse | null>(null)
  const [warehouseError, setWarehouseError] = useState<string | null>(null)
  const [cameraMode, setCameraMode] = useState<CameraMode>('perspective')
  const [cameraResetToken, setCameraResetToken] = useState(0)
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null)
  const [mode, setMode] = useState<'live' | 'replay'>('live')
  const replay = useReplay(mode === 'replay')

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
    return () => {
      alive = false
    }
  }, [])

  const selectZone = useCallback(
    (id: string | null) => {
      setSelectedZoneId(id)
      if (id) selectRobot(null)
    },
    [selectRobot],
  )
  const handleSelectRobot = useCallback(
    (id: string | null) => {
      selectRobot(id)
      if (id) setSelectedZoneId(null)
    },
    [selectRobot],
  )

  if (!state) {
    return (
      <Card>
        <Loading label="Connecting to the live simulation stream…" />
      </Card>
    )
  }
  if (warehouseError) {
    return <ErrorBanner message={warehouseError} onRetry={() => window.location.reload()} />
  }
  if (!warehouse) {
    return (
      <Card>
        <Loading label="Loading warehouse map…" />
      </Card>
    )
  }

  const isReplay = mode === 'replay'
  const displayRobots = isReplay ? replay.sample?.robots ?? [] : state.robots
  const displayObstacles: Cell[] = isReplay ? replay.sample?.obstacles ?? [] : state.obstacles
  const selectedRobot = displayRobots.find((r) => r.id === selectedRobotId) ?? null
  const selectedTask = !isReplay && selectedRobot?.task_id ? state.tasks.find((t) => t.id === selectedRobot.task_id) ?? null : null
  const stationKinds = Array.from(new Map(warehouse.locations.map((l) => [l.kind, l])).values()).filter((l) => l.kind !== 'obstacle')
  const replayEvents = replay.data
    ? replay.data.events
        .filter((e) => e.sim_time <= replay.t + 0.001)
        .slice(-40)
        .reverse()
    : []
  const currentReplaySession = replay.currentSession
  const selectedZone = selectedZoneId ? warehouse.locations.find((l) => l.id === selectedZoneId) ?? null : null
  const zoneTasks =
    selectedZone && !isReplay
      ? state.tasks.filter((t) => t.pickup_location_id === selectedZone.id || t.destination_location_id === selectedZone.id)
      : []
  const zoneActiveTasks = zoneTasks.filter((t) => t.status === 'PENDING' || t.status === 'ASSIGNED' || t.status === 'IN_PROGRESS')
  const zoneCompleted = zoneTasks.filter((t) => t.status === 'COMPLETED').length
  const zoneRobots = selectedZone ? displayRobots.filter((r) => Math.hypot(r.x - selectedZone.x, r.y - selectedZone.y) <= 2.4) : []

  return (
    <div className="space-y-4">
      {/* mode toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-white/[0.02] p-0.5" role="tablist" aria-label="View mode">
          <button
            type="button"
            role="tab"
            aria-selected={!isReplay}
            onClick={() => setMode('live')}
            className={cx(
              'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              !isReplay ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:text-slate-200',
            )}
          >
            <Eye className="h-3.5 w-3.5" /> Live Simulation
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isReplay}
            onClick={() => setMode('replay')}
            className={cx(
              'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
              isReplay ? 'bg-amber-400/15 text-amber-200' : 'text-slate-400 hover:text-slate-200',
            )}
          >
            <History className="h-3.5 w-3.5" /> Session Replay
          </button>
        </div>
        <span className="text-[11px] text-slate-500">
          {isReplay
            ? 'Historical playback from persisted samples — the live simulation keeps running in the background.'
            : 'Live state streamed from the simulation engine (~10 Hz).'}
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* 3D viewport */}
        <Card className="relative overflow-hidden">
          {/* camera & view toolbar (own header row so it never overlaps canvas overlays) */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-ink-950/50 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Camera controls">
              <button
                type="button"
                onClick={() => setCameraMode('perspective')}
                className={cx(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                  cameraMode === 'perspective' ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                )}
              >
                <Eye className="h-3.5 w-3.5" /> Perspective
              </button>
              <button
                type="button"
                onClick={() => setCameraMode('top')}
                className={cx(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                  cameraMode === 'top' ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                )}
              >
                <Crosshair className="h-3.5 w-3.5" /> Top-down
              </button>
              <button
                type="button"
                onClick={() => setCameraMode('first')}
                className={cx(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors',
                  cameraMode === 'first' ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
                )}
                title="First-person warehouse walkthrough (WASD + drag to look)"
              >
                <Footprints className="h-3.5 w-3.5" /> First-person
              </button>
              <button
                type="button"
                onClick={() => setCameraResetToken((t) => t + 1)}
                className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium text-slate-400 transition-colors hover:bg-white/[0.04] hover:text-slate-200"
                title="Reset camera position"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset camera
              </button>
            </div>
            {isReplay ? (
              <span className="rounded-md border border-amber-400/30 bg-amber-400/15 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-200">
                Replay · {fmtSim(replay.t)}
              </span>
            ) : (
              <span className="hidden text-[11px] text-slate-500 sm:inline">Industrial digital twin · live backend telemetry</span>
            )}
          </div>
          <div className="relative h-[56vh] min-h-[420px] w-full xl:h-[calc(100vh-260px)] xl:min-h-[480px]">
            <WarehouseScene
              warehouse={warehouse}
              robots={displayRobots}
              obstacles={displayObstacles}
              selectedRobotId={selectedRobotId}
              selectedZoneId={selectedZoneId}
              onSelectRobot={handleSelectRobot}
              onSelectZone={selectZone}
              cameraMode={cameraMode}
              cameraResetToken={cameraResetToken}
            />

            {/* overlays */}
            <div className="pointer-events-none absolute left-3 top-3 flex max-w-[calc(100%-1.5rem)] flex-wrap gap-1.5">
              {ROBOT_TYPES.map((t) => (
                <span
                  key={t.key}
                  className="pointer-events-auto flex items-center gap-1.5 rounded-md border border-white/10 bg-ink-950/80 px-2 py-1 text-[11px] text-slate-300 backdrop-blur"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.color }} />
                  {t.label}
                </span>
              ))}
              <span className="pointer-events-auto flex items-center gap-1.5 rounded-md border border-white/10 bg-ink-950/80 px-2 py-1 text-[11px] text-slate-300 backdrop-blur">
                <span className="inline-block h-0.5 w-4 rounded bg-sky-400" /> Planned route
              </span>
            </div>

            <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
              <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-lg border border-white/10 bg-ink-950/80 px-2.5 py-1.5 backdrop-blur">
                {STATUS_LEGEND.map((s) => (
                  <span key={s} className="flex items-center gap-1 text-[10px] font-medium text-slate-400">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_DOT[s] }} />
                    {s}
                  </span>
                ))}
              </div>
              <span className="pointer-events-auto hidden items-center gap-1.5 rounded-lg border border-white/10 bg-ink-950/80 px-2.5 py-1.5 text-[11px] text-slate-400 backdrop-blur sm:flex">
                <MousePointer2 className="h-3 w-3" />
                {cameraMode === 'first'
                  ? 'W A S D / arrows: walk · drag: look around · Shift: sprint'
                  : cameraMode === 'top'
                    ? 'Drag: pan · right-drag: rotate · scroll: zoom · click a robot or zone'
                    : 'Drag: orbit · right-drag: pan · scroll: zoom · click a robot or zone'}
              </span>
            </div>
          </div>

          {/* replay transport bar (shared with the guided demo page) */}
          {isReplay ? (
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
              emptyHint="Run the simulation for a few seconds (samples are recorded every ~2 simulated seconds), then try again."
              sessionSummary={
                currentReplaySession ? (
                  <span>
                    · completed {currentReplaySession.tasks_completed} tasks · {currentReplaySession.reassignments} reassignments ·{' '}
                    {currentReplaySession.collisions_avoided} conflicts avoided
                  </span>
                ) : null
              }
            />
          ) : null}
        </Card>

        {/* side panel */}
        <div className="space-y-4">
          {selectedZone ? (
            <Card>
              <CardHeader
                title="Zone Inspector"
                subtitle={selectedZone.kind_label}
                right={
                  <button
                    type="button"
                    onClick={() => selectZone(null)}
                    className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[11px] text-slate-400 hover:text-slate-200"
                  >
                    Clear
                  </button>
                }
              />
              <div className="space-y-3 p-4">
                <div className="flex items-center gap-2.5">
                  <div
                    className="flex h-9 w-9 items-center justify-center rounded-lg border"
                    style={{
                      borderColor: `${STATION_COLORS[selectedZone.kind] ?? '#38bdf8'}55`,
                      backgroundColor: `${STATION_COLORS[selectedZone.kind] ?? '#38bdf8'}1a`,
                      color: STATION_COLORS[selectedZone.kind] ?? '#38bdf8',
                    }}
                  >
                    <Building2 className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-100">{selectedZone.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {selectedZone.id} · cell ({selectedZone.x}, {selectedZone.y})
                    </p>
                  </div>
                </div>
                {selectedZone.description ? <p className="text-xs text-slate-400">{selectedZone.description}</p> : null}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2">
                    <p className="label">Active tasks</p>
                    <p className="mt-0.5 text-lg font-semibold text-slate-100">{isReplay ? '—' : zoneActiveTasks.length}</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2">
                    <p className="label">Completed</p>
                    <p className="mt-0.5 text-lg font-semibold text-slate-100">{isReplay ? '—' : zoneCompleted}</p>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2">
                    <p className="label">Nearby robots</p>
                    <p className="mt-0.5 text-lg font-semibold text-slate-100">{zoneRobots.length}</p>
                  </div>
                </div>
                {!isReplay && zoneTasks.length > 0 ? (
                  <div>
                    <p className="label mb-1.5">Tasks at this zone</p>
                    <ul className="max-h-32 space-y-1 overflow-y-auto text-xs">
                      {zoneTasks
                        .slice(-6)
                        .reverse()
                        .map((t) => (
                          <li key={t.id} className="flex items-center justify-between gap-2 rounded-md bg-white/[0.02] px-2 py-1">
                            <span className="font-mono text-[11px] text-slate-300">{t.id}</span>
                            <span className="text-[11px] text-slate-500">{t.type_label}</span>
                            <StatusBadge status={t.status} />
                          </li>
                        ))}
                    </ul>
                  </div>
                ) : null}
                <div>
                  <p className="label mb-1.5">Robots within 2.5 cells</p>
                  {zoneRobots.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {zoneRobots.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => handleSelectRobot(r.id)}
                          className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] text-slate-300 hover:border-sky-400/40 hover:text-sky-200"
                        >
                          <span className="mr-1 inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: r.color }} />
                          {r.id}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">No robots currently at this zone.</p>
                  )}
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Click a station tile, floor marking or hanging zone sign in the 3D view to inspect another zone. Clicking a robot
                  switches back to the robot inspector.
                </p>
              </div>
            </Card>
          ) : null}
          <Card>
            <CardHeader
              title={selectedRobot ? (isReplay ? 'Selected Robot (Replay)' : 'Selected Robot') : 'Robot Inspector'}
              subtitle={selectedRobot ? selectedRobot.name : 'Click any robot in the 3D warehouse'}
            />
            {selectedRobot ? (
              <div className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-full" style={{ backgroundColor: selectedRobot.color }} />
                      <p className="text-base font-semibold text-slate-100">{selectedRobot.name}</p>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {selectedRobot.id} · {selectedRobot.type_name}
                    </p>
                  </div>
                  <StatusBadge status={selectedRobot.status} />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1 text-slate-400">
                      <Zap className="h-3.5 w-3.5" /> Battery
                    </span>
                    <span className="tabular-nums text-slate-200">{selectedRobot.battery.toFixed(1)}%</span>
                  </div>
                  <ProgressBar value={selectedRobot.battery} color={batteryTone(selectedRobot.battery)} />
                  {!isReplay ? (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Est. remaining operating time ≈ {selectedRobot.est_operating_time.toFixed(0)}s · {selectedRobot.battery_per_cell.toFixed(2)}%/cell
                    </p>
                  ) : null}
                </div>

                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                    <dt className="label">Activity</dt>
                    <dd className="mt-0.5 text-slate-200">{isReplay ? selectedRobot.status : humanizePhase(selectedRobot.phase)}</dd>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                    <dt className="label">Position</dt>
                    <dd className="mt-0.5 font-mono text-slate-200">
                      ({selectedRobot.x.toFixed(1)}, {selectedRobot.y.toFixed(1)})
                    </dd>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                    <dt className="label">Speed</dt>
                    <dd className="mt-0.5 text-slate-200">{selectedRobot.speed.toFixed(1)} cells/s</dd>
                  </div>
                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                    <dt className="label">Workload</dt>
                    <dd className="mt-0.5 text-slate-200">{Math.round(selectedRobot.workload * 100)}%</dd>
                  </div>
                  {!isReplay ? (
                    <>
                      <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                        <dt className="label">Tasks completed</dt>
                        <dd className="mt-0.5 text-slate-200">{selectedRobot.tasks_completed}</dd>
                      </div>
                      <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                        <dt className="label">Distance</dt>
                        <dd className="mt-0.5 text-slate-200">{selectedRobot.distance_travelled.toFixed(1)} cells</dd>
                      </div>
                    </>
                  ) : null}
                </dl>

                {!isReplay ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedRobot.capabilities.map((c) => (
                      <Badge key={c} className="border-white/10 bg-white/[0.03] text-slate-300">
                        {c}
                      </Badge>
                    ))}
                    {selectedRobot.charging_intent ? (
                      <Badge className="border-amber-400/30 bg-amber-400/10 text-amber-300">seeking charger</Badge>
                    ) : null}
                    {selectedRobot.collisions_avoided > 0 ? (
                      <Badge className="border-orange-400/30 bg-orange-400/10 text-orange-300">
                        {selectedRobot.collisions_avoided} conflicts avoided
                      </Badge>
                    ) : null}
                  </div>
                ) : null}

                {selectedTask ? (
                  <div className="rounded-lg border border-violet-400/20 bg-violet-400/[0.06] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-medium text-violet-200">
                        <Navigation className="h-3.5 w-3.5" /> {selectedTask.id}
                      </span>
                      <Badge className={TASK_TYPE_META[selectedTask.type]?.cls}>{TASK_TYPE_META[selectedTask.type]?.label ?? selectedTask.type}</Badge>
                    </div>
                    <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                      <MapPin className="h-3 w-3" /> {selectedTask.pickup_location_id}
                      <RouteIcon className="h-3 w-3" /> → {selectedTask.destination_location_id}
                    </p>
                    <div className="mt-2">
                      <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                        <span>Progress</span>
                        <span>{Math.round(selectedTask.progress * 100)}%</span>
                      </div>
                      <ProgressBar value={selectedTask.progress * 100} color="#a78bfa" />
                    </div>
                  </div>
                ) : null}

                <div className="flex gap-2">
                  {!isReplay ? (
                    <Button variant="ghost" size="xs" icon={<Layers className="h-3.5 w-3.5" />} onClick={() => setPage('fleet')}>
                      Open in Fleet
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="xs" onClick={() => selectRobot(null)}>
                    Clear selection
                  </Button>
                </div>
              </div>
            ) : (
              <EmptyState
                icon={<MousePointer2 className="h-5 w-5" />}
                title="No robot selected"
                hint="Select a robot in the 3D scene to inspect its battery, task, route and status. Click empty floor to deselect."
              />
            )}
          </Card>

          {isReplay ? (
            <Card>
              <CardHeader
                title="Replay Events"
                subtitle={replay.data ? `${replayEvents.length} shown · up to ${fmtSim(replay.t)}` : 'Playback event timeline'}
              />
              {replayEvents.length > 0 ? (
                <ul className="max-h-72 space-y-1.5 overflow-y-auto p-3">
                  {replayEvents.slice(0, 24).map((e) => (
                    <li key={e.id} className="flex gap-2 text-xs">
                      <span className="w-11 shrink-0 font-mono text-[11px] text-slate-600">{fmtSim(e.sim_time)}</span>
                      <span
                        className={cx(
                          'min-w-0 flex-1 break-words',
                          e.level === 'error'
                            ? 'text-red-300'
                            : e.level === 'warning'
                              ? 'text-amber-300'
                              : 'text-slate-300',
                        )}
                      >
                        {e.message}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  title="No events at this time"
                  hint={replay.data ? 'Press Play or drag the timeline to step through the recorded events.' : undefined}
                />
              )}
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Warehouse Legend" subtitle={`${warehouse.width} × ${warehouse.height} navigation grid · A* routing`} />
            <div className="grid grid-cols-2 gap-1.5 p-4 text-xs">
              {stationKinds.map((l) => (
                <div key={l.kind} className="flex items-center gap-2 text-slate-400">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: STATION_COLORS[l.kind] ?? '#38bdf8' }} />
                  <span className="capitalize">{l.kind}</span>
                </div>
              ))}
              <div className="flex items-center gap-2 text-slate-400">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#3b4f73]" /> Shelf
              </div>
              <div className="flex items-center gap-2 text-slate-400">
                <span className="h-2.5 w-2.5 rounded-sm bg-red-500" /> Dynamic obstacle
              </div>
            </div>
          </Card>

          {!isReplay ? (
            <Card>
              <CardHeader title="Simulation Snapshot" subtitle="Live engine telemetry" right={<Camera className="h-4 w-4 text-slate-500" />} />
              <div className="grid grid-cols-2 gap-2 p-4 text-xs">
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">Sim time</p>
                  <p className="mt-0.5 font-mono text-slate-200">{fmtSim(state.sim_time)}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">Tick</p>
                  <p className="mt-0.5 font-mono text-slate-200">{state.tick}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">Active tasks</p>
                  <p className="mt-0.5 text-slate-200">{state.stats.active_tasks}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">Conflicts avoided</p>
                  <p className="mt-0.5 text-slate-200">{state.stats.collisions_avoided}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">Pull-overs</p>
                  <p className="mt-0.5 text-slate-200">{state.stats.pullovers}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">Deadlock alerts</p>
                  <p className="mt-0.5 text-slate-200">{state.stats.deadlocks_detected}</p>
                </div>
              </div>
            </Card>
          ) : currentReplaySession ? (
            <Card>
              <CardHeader title="Session Details" subtitle={`Started ${fmtDateTime(currentReplaySession.started_at)}`} />
              <div className="grid grid-cols-2 gap-2 p-4 text-xs">
                {[
                  ['Session', `#${currentReplaySession.id}`],
                  ['Seed', String(currentReplaySession.seed)],
                  ['Duration', fmtSim(currentReplaySession.sim_time)],
                  ['Frames', String(currentReplaySession.frames_count)],
                  ['Tasks completed', String(currentReplaySession.tasks_completed)],
                  ['Reassignments', String(currentReplaySession.reassignments)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                    <p className="label">{k}</p>
                    <p className="mt-0.5 text-slate-200">{v}</p>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  )
}

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Crosshair, Flag, MapPin, Play, Route as RouteIcon, SquareDashed, Trash2, X } from 'lucide-react'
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
  STATION_COLORS,
  STATUS_DOT,
  cx,
  humanizePhase,
  useAction,
} from '../ui'
import type { Cell, RoutePreviewResult, Warehouse } from '../types'

type Tool = 'inspect' | 'start' | 'goal' | 'obstacle'

const TOOLS: { key: Tool; label: string; icon: React.ReactNode; cls: string }[] = [
  { key: 'inspect', label: 'Inspect', icon: <Crosshair className="h-3.5 w-3.5" />, cls: 'text-slate-200' },
  { key: 'start', label: 'Set start', icon: <MapPin className="h-3.5 w-3.5" />, cls: 'text-amber-200' },
  { key: 'goal', label: 'Set goal', icon: <Flag className="h-3.5 w-3.5" />, cls: 'text-emerald-200' },
  { key: 'obstacle', label: 'Toggle obstacle', icon: <SquareDashed className="h-3.5 w-3.5" />, cls: 'text-red-200' },
]

function cellKey(c: Cell): string {
  return `${c[0]},${c[1]}`
}

export default function Routes() {
  const state = useFleet((s) => s.state)
  const [warehouse, setWarehouse] = useState<Warehouse | null>(null)
  const [warehouseError, setWarehouseError] = useState<string | null>(null)
  const [tool, setTool] = useState<Tool>('inspect')
  const [previewStart, setPreviewStart] = useState<Cell | null>(null)
  const [previewGoal, setPreviewGoal] = useState<Cell | null>(null)
  const [preview, setPreview] = useState<RoutePreviewResult | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const { busy, error, run, clearError } = useAction()

  useEffect(() => {
    api
      .warehouse()
      .then(setWarehouse)
      .catch((e) => setWarehouseError(e?.message ?? String(e)))
  }, [])

  const locationByCell = useMemo(() => {
    const map = new Map<string, string>()
    warehouse?.locations.forEach((l) => map.set(`${l.x},${l.y}`, l.kind))
    return map
  }, [warehouse])

  const runPreview = useCallback(async (start: Cell, goal: Cell) => {
    setPreviewLoading(true)
    setPreviewError(null)
    try {
      const res = await api.previewRoute({ start, goal })
      setPreview(res)
    } catch (e: any) {
      setPreviewError(e?.message ?? String(e))
      setPreview(null)
    } finally {
      setPreviewLoading(false)
    }
  }, [])

  const dynamicSet = useMemo(() => new Set((state?.obstacles ?? []).map(([x, y]) => `${x},${y}`)), [state?.obstacles])

  const handleCellClick = async (x: number, y: number) => {
    const cell: Cell = [x, y]
    if (tool === 'start') {
      setPreviewStart(cell)
      setTool('inspect')
      if (previewGoal) await runPreview(cell, previewGoal)
      return
    }
    if (tool === 'goal') {
      setPreviewGoal(cell)
      setTool('inspect')
      if (previewStart) await runPreview(previewStart, cell)
      return
    }
    if (tool === 'obstacle') {
      const isObstacle = dynamicSet.has(`${x},${y}`)
      const ok = await run(async () => {
        if (isObstacle) await api.removeObstacle(x, y)
        else await api.addObstacle(x, y)
      })
      if (ok && previewStart && previewGoal) await runPreview(previewStart, previewGoal)
    }
  }

  const removeObstacle = async (x: number, y: number) => {
    const ok = await run(() => api.removeObstacle(x, y))
    if (ok && previewStart && previewGoal) await runPreview(previewStart, previewGoal)
  }

  const clearAll = () => {
    setPreviewStart(null)
    setPreviewGoal(null)
    setPreview(null)
    setPreviewError(null)
    clearError()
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
  if (!state) {
    return (
      <Card>
        <Loading label="Connecting to the live simulation stream…" />
      </Card>
    )
  }

  const { width, height, cells } = warehouse
  const previewPathSet = new Set((preview?.found ? preview.path : []).map(([x, y]) => `${x},${y}`))
  const robotsWithRoutes = state.robots.filter((r) => r.path.length > 0 || r.target_cell !== null)
  const previewPathText = preview?.found
    ? preview.path
        .slice(0, 14)
        .map(([x, y]) => `(${x},${y})`)
        .join(' → ') + (preview.path.length > 14 ? ` → … (${preview.path.length - 14} more)` : '')
    : ''

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        {/* toolbar */}
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1">
              {TOOLS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setTool(t.key)
                    clearError()
                  }}
                  className={cx(
                    'flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                    tool === t.key
                      ? 'border-sky-400/50 bg-sky-400/10 ' + t.cls
                      : 'border-white/[0.06] bg-white/[0.02] text-slate-400 hover:text-slate-200',
                  )}
                >
                  {t.icon}
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="primary"
                size="sm"
                icon={<Play className="h-3.5 w-3.5" />}
                loading={previewLoading}
                disabled={!previewStart || !previewGoal}
                onClick={() => previewStart && previewGoal && void runPreview(previewStart, previewGoal)}
              >
                Run A* Preview
              </Button>
              <Button variant="ghost" size="sm" icon={<X className="h-3.5 w-3.5" />} onClick={clearAll}>
                Clear
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.05] px-3 py-2 text-[11px] text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />
              Start: {previewStart ? `(${previewStart[0]}, ${previewStart[1]})` : 'not set'}
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />
              Goal: {previewGoal ? `(${previewGoal[0]}, ${previewGoal[1]})` : 'not set'}
            </span>
            <span className="text-slate-500">
              {tool === 'inspect'
                ? 'Pick “Set start” / “Set goal” and click the grid, or toggle obstacles on any free floor cell.'
                : tool === 'obstacle'
                  ? 'Click a free floor cell to place/remove a dynamic obstacle. Robots replan around it in real time.'
                  : `Click a grid cell to set the ${tool}.`}
            </span>
          </div>
        </Card>

        <ErrorBanner message={error} />

        {/* map */}
        <Card className="overflow-hidden">
          <div className="border-b border-white/[0.06] px-4 py-2.5">
            <h3 className="text-sm font-semibold text-slate-100">Warehouse Navigation Grid</h3>
            <p className="text-xs text-slate-500">
              {width} × {height} cells · shelves, stations, live robots, planned routes, dynamic obstacles and A* preview
            </p>
          </div>
          <div className="bg-[#0a1020] p-2 sm:p-3">
            <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full select-none rounded-lg" role="img" aria-label="Warehouse grid map">
              {cells.map((row, y) =>
                row.map((kind, x) => {
                  const key = `${x},${y}`
                  const stationKind = locationByCell.get(key)
                  const isDynamic = dynamicSet.has(key)
                  const isPreviewPath = previewPathSet.has(key)
                  let fill = '#101b30'
                  let fillOpacity = 1
                  if (kind === 'shelf') fill = '#24344f'
                  else if (kind === 'obstacle') fill = '#7c2d12'
                  else if (stationKind && stationKind !== 'obstacle') {
                    fill = STATION_COLORS[stationKind] ?? '#38bdf8'
                    fillOpacity = 0.42
                  }
                  if (isPreviewPath) {
                    fill = '#38bdf8'
                    fillOpacity = 0.45
                  }
                  if (isDynamic) {
                    fill = '#ef4444'
                    fillOpacity = 0.9
                  }
                  return (
                    <rect
                      key={key}
                      x={x}
                      y={y}
                      width={1}
                      height={1}
                      fill={fill}
                      fillOpacity={fillOpacity}
                      stroke="#1b2942"
                      strokeWidth={0.03}
                    />
                  )
                }),
              )}

              {/* live planned routes */}
              {robotsWithRoutes.map((r) => {
                const pts: string[] = [`${r.cell[0] + 0.5},${r.cell[1] + 0.5}`]
                if (r.target_cell) pts.push(`${r.target_cell[0] + 0.5},${r.target_cell[1] + 0.5}`)
                r.path.forEach(([x, y]) => {
                  const last = pts[pts.length - 1]
                  const p = `${x + 0.5},${y + 0.5}`
                  if (last !== p) pts.push(p)
                })
                return (
                  <polyline
                    key={`route-${r.id}`}
                    points={pts.join(' ')}
                    fill="none"
                    stroke={r.color}
                    strokeWidth={0.09}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={r.status === 'WAITING' ? '0.2 0.14' : undefined}
                    opacity={0.85}
                  />
                )
              })}

              {/* A* preview path */}
              {preview?.found && preview.path.length > 1 ? (
                <polyline
                  points={preview.path.map(([x, y]) => `${x + 0.5},${y + 0.5}`).join(' ')}
                  fill="none"
                  stroke="#e0f2fe"
                  strokeWidth={0.16}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.95}
                />
              ) : null}
              {preview?.found ? (
                <>
                  <circle cx={preview.path[0][0] + 0.5} cy={preview.path[0][1] + 0.5} r={0.26} fill="#fbbf24" stroke="#0a1020" strokeWidth={0.06} />
                  <circle cx={preview.path[preview.path.length - 1][0] + 0.5} cy={preview.path[preview.path.length - 1][1] + 0.5} r={0.26} fill="#34d399" stroke="#0a1020" strokeWidth={0.06} />
                </>
              ) : null}

              {/* start / goal markers even without a preview */}
              {previewStart ? (
                <circle cx={previewStart[0] + 0.5} cy={previewStart[1] + 0.5} r={0.3} fill="none" stroke="#fbbf24" strokeWidth={0.12} />
              ) : null}
              {previewGoal ? (
                <circle cx={previewGoal[0] + 0.5} cy={previewGoal[1] + 0.5} r={0.3} fill="none" stroke="#34d399" strokeWidth={0.12} />
              ) : null}

              {/* robots */}
              {state.robots.map((r) => (
                <g key={r.id}>
                  <circle
                    cx={r.x + 0.5}
                    cy={r.y + 0.5}
                    r={0.4}
                    fill="none"
                    stroke={STATUS_DOT[r.status] ?? '#38bdf8'}
                    strokeWidth={0.08}
                    opacity={0.9}
                  />
                  <circle cx={r.x + 0.5} cy={r.y + 0.5} r={0.27} fill={r.color} stroke="#0a1020" strokeWidth={0.06} />
                  <text x={r.x + 0.5} y={r.y + 0.5 + 0.075} textAnchor="middle" fontSize={0.2} fontWeight={700} fill="#08101f">
                    {r.id.replace('R-', '')}
                  </text>
                </g>
              ))}

              {/* click layer */}
              {cells.map((row, y) =>
                row.map((_, x) => (
                  <rect
                    key={`hit-${x}-${y}`}
                    x={x}
                    y={y}
                    width={1}
                    height={1}
                    fill="transparent"
                    className={tool === 'inspect' ? 'cursor-default' : 'cursor-crosshair'}
                    onClick={() => void handleCellClick(x, y)}
                  />
                )),
              )}
            </svg>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-white/[0.06] px-4 py-2.5 text-[11px] text-slate-400">
            {Object.entries(STATION_COLORS)
              .filter(([k]) => k !== 'obstacle')
              .map(([kind, color]) => (
                <span key={kind} className="flex items-center gap-1.5 capitalize">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: color }} />
                  {kind}
                </span>
              ))}
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#24344f] ring-1 ring-white/20" /> shelf
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-[#ef4444]" /> dynamic obstacle
            </span>
          </div>
        </Card>
      </div>

      {/* right column */}
      <div className="space-y-4">
        <Card>
          <CardHeader title="A* Preview Result" subtitle="Shortest feasible 4-neighbour route" />
          {previewError ? (
            <div className="p-4">
              <ErrorBanner message={previewError} />
            </div>
          ) : preview ? (
            <div className="space-y-3 p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">Result</span>
                <Badge
                  className={
                    preview.found
                      ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                      : 'border-red-400/30 bg-red-400/10 text-red-300'
                  }
                >
                  {preview.found ? 'Path found' : 'No path'}
                </Badge>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2">
                  <p className="label">Cost</p>
                  <p className="mt-0.5 text-lg font-semibold text-slate-100">{preview.cost}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2">
                  <p className="label">Steps</p>
                  <p className="mt-0.5 text-lg font-semibold text-slate-100">{preview.steps}</p>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2 py-2">
                  <p className="label">Explored</p>
                  <p className="mt-0.5 text-lg font-semibold text-slate-100">{preview.explored}</p>
                </div>
              </div>
              {preview.found ? (
                <p className="break-words rounded-lg border border-white/[0.06] bg-ink-950/40 p-2.5 font-mono text-[11px] leading-relaxed text-slate-300">
                  {previewPathText}
                </p>
              ) : (
                <p className="text-xs text-amber-300/90">
                  The goal is blocked, unwalkable or walled off by shelves/obstacles. Try another cell or remove a dynamic obstacle.
                </p>
              )}
              <p className="text-[11px] text-slate-500">
                Dynamic obstacles currently active: {state.obstacles.length} · the engine replans affected robots automatically.
              </p>
            </div>
          ) : (
            <EmptyState
              icon={<RouteIcon className="h-5 w-5" />}
              title="No preview yet"
              hint="Set a start and goal on the grid, then press “Run A* Preview”."
            />
          )}
        </Card>

        <Card>
          <CardHeader
            title="Live Planned Routes"
            subtitle={`${robotsWithRoutes.length} robot${robotsWithRoutes.length === 1 ? '' : 's'} currently navigating`}
          />
          {robotsWithRoutes.length === 0 ? (
            <EmptyState title="No active routes" hint="Assign tasks or resume the simulation to see robots navigating." />
          ) : (
            <ul className="max-h-72 divide-y divide-white/[0.04] overflow-y-auto">
              {robotsWithRoutes.map((r) => (
                <li key={r.id} className="flex items-center gap-2.5 px-4 py-2.5">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: r.color }} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-slate-200">
                      {r.name} <span className="font-mono text-slate-500">{r.id}</span>
                    </p>
                    <p className="truncate text-[11px] text-slate-500">
                      {humanizePhase(r.phase)}
                      {r.task_id ? ` · ${r.task_id}` : ''}
                    </p>
                  </div>
                  <Badge className="border-white/10 bg-white/[0.03] text-slate-300">
                    {r.path.length + (r.target_cell ? 1 : 0)} steps
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Dynamic Obstacles"
            subtitle="Blocked cells affecting pathfinding"
            right={<Badge className="border-white/10 bg-white/[0.03] text-slate-300">{state.obstacles.length}</Badge>}
          />
          {state.obstacles.length === 0 ? (
            <EmptyState title="No dynamic obstacles" hint="Use “Toggle obstacle” and click a free floor cell to block it." />
          ) : (
            <ul className="divide-y divide-white/[0.04]">
              {state.obstacles.map(([x, y]) => (
                <li key={`${x},${y}`} className="flex items-center justify-between px-4 py-2 text-xs">
                  <span className="flex items-center gap-2 text-slate-300">
                    <span className="h-2.5 w-2.5 rounded-sm bg-red-500" /> Cell ({x}, {y})
                  </span>
                  <Button size="xs" variant="danger" icon={<Trash2 className="h-3.5 w-3.5" />} loading={busy} onClick={() => void removeObstacle(x, y)}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}

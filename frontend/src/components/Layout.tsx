import { type ReactNode, useEffect } from 'react'
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Boxes,
  ClipboardList,
  Gauge,
  LayoutDashboard,
  Map as MapIcon,
  Pause,
  Play,
  RotateCcw,
  Route,
  Settings,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { api } from '../api'
import { useFleet, type PageKey } from '../store'
import { Button, cx, fmtSim, useAction } from '../ui'

const NAV: { key: PageKey; label: string; icon: ReactNode }[] = [
  { key: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
  { key: 'simulation', label: '3D Simulation', icon: <Boxes className="h-4 w-4" /> },
  { key: 'fleet', label: 'Robot Fleet', icon: <Bot className="h-4 w-4" /> },
  { key: 'tasks', label: 'Task Management', icon: <ClipboardList className="h-4 w-4" /> },
  { key: 'routes', label: 'Route Planning', icon: <Route className="h-4 w-4" /> },
  { key: 'analytics', label: 'Analytics & Reports', icon: <BarChart3 className="h-4 w-4" /> },
  { key: 'alerts', label: 'Alerts', icon: <Bell className="h-4 w-4" /> },
  { key: 'settings', label: 'System Settings', icon: <Settings className="h-4 w-4" /> },
]

const PAGE_META: Record<PageKey, { title: string; subtitle: string }> = {
  overview: { title: 'Fleet Overview', subtitle: 'Real-time operational picture of the warehouse fleet' },
  simulation: { title: '3D Warehouse Simulation', subtitle: 'Interactive digital twin of the robot fleet at work' },
  fleet: { title: 'Robot Fleet', subtitle: 'Monitor, add and manage individual robots' },
  tasks: { title: 'Task Management', subtitle: 'Create warehouse tasks, assign robots and track progress' },
  routes: { title: 'Route Planning', subtitle: 'A* pathfinding preview, live routes and dynamic obstacles' },
  analytics: { title: 'Analytics & Reports', subtitle: 'Performance metrics derived from real simulation events' },
  alerts: { title: 'Alert Center', subtitle: 'Operational alerts and notifications requiring attention' },
  settings: { title: 'System Settings', subtitle: 'Simulation controls, allocation weights, logs and connectivity' },
  demo: { title: 'Guided Live Demonstration', subtitle: 'Control-room walkthrough of the real multi-robot fleet engine' },
}

const SPEEDS = [0.5, 1, 2, 4, 8]

export function SimControls({ showReset = true }: { showReset?: boolean }) {
  const state = useFleet((s) => s.state)
  const { busy, error, run } = useAction()
  const paused = state?.paused ?? true
  const simTime = state?.sim_time ?? 0
  const speed = state?.speed ?? 1
  const startLabel = simTime > 0 ? 'Resume' : 'Start'

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {paused ? (
        <Button
          variant="primary"
          size="xs"
          icon={<Play className="h-3.5 w-3.5" />}
          loading={busy}
          onClick={() => run(() => api.start())}
          title="Start / resume the simulation clock"
        >
          {startLabel}
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          icon={<Pause className="h-3.5 w-3.5" />}
          loading={busy}
          onClick={() => run(() => api.pause())}
          title="Pause the simulation clock"
        >
          Pause
        </Button>
      )}
      {showReset ? (
        <Button
          variant="ghost"
          size="xs"
          icon={<RotateCcw className="h-3.5 w-3.5" />}
          loading={busy}
          onClick={() => run(() => api.reset())}
          title="Reset simulation (new session, robots back to bays)"
        >
          Reset
        </Button>
      ) : null}
      <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" title="Simulation speed">
        <Gauge className="ml-1 h-3.5 w-3.5 text-slate-500" />
        {SPEEDS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => run(() => api.setSpeed(s))}
            className={cx(
              'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
              s === speed ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200',
            )}
          >
            {s}×
          </button>
        ))}
      </div>
      {error ? (
        <span className="max-w-[120px] truncate text-[11px] text-red-300" title={error}>
          {error}
        </span>
      ) : null}
    </div>
  )
}

function SidebarContent() {
  const page = useFleet((s) => s.page)
  const setPage = useFleet((s) => s.setPage)
  const unacked = useFleet((s) => s.unackedAlerts)
  const state = useFleet((s) => s.state)
  const connected = useFleet((s) => s.connected)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-4 py-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-400/10 text-sky-300">
          <Boxes className="h-5 w-5" />
        </div>
        <div>
          <p className="text-sm font-semibold tracking-wide text-slate-100">FleetOps</p>
          <p className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Warehouse Control</p>
        </div>
      </div>

      <nav className="mt-2 flex-1 space-y-0.5 px-2">
        {NAV.map((item) => {
          const active = page === item.key
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setPage(item.key)}
              className={cx(
                'group flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                active
                  ? 'bg-sky-400/10 font-medium text-sky-200 shadow-[inset_2px_0_0_0_#38bdf8]'
                  : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
              )}
            >
              <span className={cx(active ? 'text-sky-300' : 'text-slate-500 group-hover:text-slate-300')}>{item.icon}</span>
              <span className="flex-1 truncate">{item.label}</span>
              {item.key === 'alerts' && unacked > 0 ? (
                <span className="rounded-full bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                  {unacked > 99 ? '99+' : unacked}
                </span>
              ) : null}
            </button>
          )
        })}
      </nav>

      <div className="m-3 rounded-xl border border-white/[0.06] bg-ink-950/50 p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 text-slate-400">
            <Activity className="h-3.5 w-3.5 text-sky-400" /> Session
          </span>
          <span className="font-mono text-slate-300">#{state?.session_id ?? '—'}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs">
          <span className="text-slate-500">Seed</span>
          <span className="font-mono text-slate-300">{state?.seed ?? '—'}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-xs">
          <span className="text-slate-500">Stream</span>
          <span className={cx('flex items-center gap-1', connected ? 'text-emerald-300' : 'text-amber-300')}>
            {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
            {connected ? 'Live' : 'Reconnecting'}
          </span>
        </div>
      </div>
    </div>
  )
}

export default function Layout({ children }: { children: ReactNode }) {
  const page = useFleet((s) => s.page)
  const state = useFleet((s) => s.state)
  const connected = useFleet((s) => s.connected)
  const alertVersion = useFleet((s) => s.alertVersion)
  const unacked = useFleet((s) => s.unackedAlerts)
  const setUnacked = useFleet((s) => s.setUnacked)
  const setPage = useFleet((s) => s.setPage)
  const meta = PAGE_META[page]

  // keep the unacknowledged alert badge in sync with the backend
  useEffect(() => {
    let alive = true
    api
      .alerts({ acknowledged: false, limit: 1 })
      .then((d) => {
        if (alive) setUnacked(d.unacknowledged)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [alertVersion, setUnacked])

  return (
    <div className="flex h-full w-full overflow-hidden bg-ink-950">
      <aside className="hidden w-[228px] shrink-0 border-r border-white/[0.05] bg-ink-900/70 lg:block">
        <SidebarContent />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="shrink-0 border-b border-white/[0.05] bg-ink-900/60 backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-400/10 text-sky-300 lg:hidden">
                <Boxes className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold text-slate-100">{meta.title}</h1>
                <p className="hidden truncate text-xs text-slate-500 sm:block">{meta.subtitle}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-ink-950/60 px-2.5 py-1.5 font-mono text-xs text-slate-300">
                <span className={cx('h-1.5 w-1.5 rounded-full', state?.paused ? 'bg-amber-400' : 'animate-pulse bg-emerald-400')} />
                <span>SIM {fmtSim(state?.sim_time)}</span>
                <span className="text-slate-600">·</span>
                <span className={state?.paused ? 'text-amber-300' : 'text-emerald-300'}>
                  {state?.paused ? 'PAUSED' : 'RUNNING'}
                </span>
              </div>
              {/* the Guided Demo page provides its own dedicated demo controls */}
              {page !== 'demo' ? <SimControls /> : null}
              <button
                type="button"
                onClick={() => setPage('alerts')}
                className="relative rounded-lg border border-white/10 bg-white/[0.03] p-2 text-slate-400 transition-colors hover:text-slate-100"
                title="Alerts"
              >
                <Bell className="h-4 w-4" />
                {unacked > 0 ? (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                    {unacked > 9 ? '9+' : unacked}
                  </span>
                ) : null}
              </button>
              <span
                className={cx(
                  'hidden items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium xl:flex',
                  connected
                    ? 'border-emerald-400/20 bg-emerald-400/10 text-emerald-300'
                    : 'border-amber-400/20 bg-amber-400/10 text-amber-300',
                )}
              >
                {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                {connected ? 'Real-time' : 'Offline'}
              </span>
            </div>
          </div>

          {/* mobile navigation */}
          <div className="flex gap-1 overflow-x-auto px-3 pb-2 lg:hidden">
            {NAV.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setPage(item.key)}
                className={cx(
                  'flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs',
                  page === item.key ? 'bg-sky-400/10 text-sky-200' : 'text-slate-400',
                )}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto px-4 py-4 lg:px-6 lg:py-5">{children}</main>
      </div>
    </div>
  )
}

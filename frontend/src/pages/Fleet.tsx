import { useCallback, useEffect, useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Activity, BatteryCharging, Bot, Plus, Trash2, Wrench } from 'lucide-react'
import { api } from '../api'
import { useFleet } from '../store'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorBanner,
  Field,
  Loading,
  Modal,
  ProgressBar,
  ROBOT_TYPE_COLORS,
  StatusBadge,
  TASK_TYPE_META,
  batteryTone,
  cx,
  fmtDateTime,
  fmtSim,
  humanizePhase,
  useAction,
  useInterval,
} from '../ui'
import type { Robot, RobotHistory, RobotType } from '../types'

const STATUS_FILTERS = ['ALL', 'IDLE', 'MOVING', 'EXECUTING', 'CHARGING', 'WAITING', 'OFFLINE', 'FAILED']

export default function Fleet() {
  const state = useFleet((s) => s.state)
  const [typeFilter, setTypeFilter] = useState<string>('ALL')
  const [statusFilter, setStatusFilter] = useState<string>('ALL')
  const [robotTypes, setRobotTypes] = useState<RobotType[]>([])
  const [addOpen, setAddOpen] = useState(false)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [history, setHistory] = useState<RobotHistory | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [form, setForm] = useState({ type: 'picking', name: '', battery: '' })
  const { busy, error, run } = useAction()

  useEffect(() => {
    api
      .robotTypes()
      .then(setRobotTypes)
      .catch(() => undefined)
  }, [])

  const loadHistory = useCallback(async (id: string) => {
    try {
      const data = await api.robotHistory(id)
      setHistory(data)
      setHistoryError(null)
    } catch (e: any) {
      setHistoryError(e?.message ?? String(e))
    }
  }, [])

  useEffect(() => {
    if (detailId) {
      setHistory(null)
      void loadHistory(detailId)
    } else {
      setHistory(null)
    }
  }, [detailId, loadHistory])

  useInterval(() => (detailId ? loadHistory(detailId) : undefined), detailId ? 2000 : null)

  if (!state) {
    return (
      <Card>
        <Loading label="Connecting to the live simulation stream…" />
      </Card>
    )
  }

  const robots = state.robots
  const taskById = new Map(state.tasks.map((t) => [t.id, t]))
  const filtered = robots.filter(
    (r) => (typeFilter === 'ALL' || r.type === typeFilter) && (statusFilter === 'ALL' || r.status === statusFilter),
  )
  const typeCounts: Record<string, number> = {}
  robots.forEach((r) => {
    typeCounts[r.type] = (typeCounts[r.type] ?? 0) + 1
  })
  const detailRobot: Robot | undefined = detailId ? robots.find((r) => r.id === detailId) : undefined
  const detailTask = detailRobot?.task_id ? taskById.get(detailRobot.task_id) : undefined

  const submitAdd = async () => {
    const ok = await run(() =>
      api.addRobot({
        type: form.type,
        name: form.name.trim() || undefined,
        battery: form.battery === '' ? undefined : Number(form.battery),
      }),
    )
    if (ok) {
      setAddOpen(false)
      setForm({ type: 'picking', name: '', battery: '' })
    }
  }

  const removeRobot = async (r: Robot) => {
    if (!window.confirm(`Remove ${r.name} (${r.id}) from the fleet? History is preserved.`)) return
    const ok = await run(() => api.removeRobot(r.id))
    if (ok && detailId === r.id) setDetailId(null)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {['ALL', 'cleaning', 'picking', 'transport', 'inspection'].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTypeFilter(t)}
              className={cx(
                'rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                typeFilter === t
                  ? 'border-sky-400/40 bg-sky-400/10 text-sky-200'
                  : 'border-white/[0.06] bg-white/[0.02] text-slate-400 hover:text-slate-200',
              )}
            >
              {t === 'ALL' ? `All (${robots.length})` : `${t[0].toUpperCase()}${t.slice(1)} (${typeCounts[t] ?? 0})`}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <select className="input w-36 py-1.5" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            {STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>
                {s === 'ALL' ? 'All statuses' : s}
              </option>
            ))}
          </select>
          <Button variant="primary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
            Add Robot
          </Button>
        </div>
      </div>

      <ErrorBanner message={error} />

      {filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Bot className="h-5 w-5" />}
            title="No robots match these filters"
            hint="Adjust the filters or add a new robot to the fleet."
          />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((r) => {
            const task = r.task_id ? taskById.get(r.task_id) : undefined
            const down = r.status === 'FAILED' || r.status === 'OFFLINE'
            return (
              <Card key={r.id} className="relative overflow-hidden">
                <div className="absolute inset-x-0 top-0 h-0.5" style={{ backgroundColor: r.color }} />
                <div className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div
                        className="flex h-9 w-9 items-center justify-center rounded-lg border"
                        style={{ borderColor: `${r.color}55`, backgroundColor: `${r.color}1a`, color: r.color }}
                      >
                        <Bot className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-100">{r.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {r.id} · {r.type_name}
                        </p>
                      </div>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>

                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1 text-slate-400">
                        <BatteryCharging className="h-3.5 w-3.5" /> Battery
                      </span>
                      <span className="tabular-nums text-slate-200">{r.battery.toFixed(1)}%</span>
                    </div>
                    <ProgressBar value={r.battery} color={batteryTone(r.battery)} />
                  </div>

                  <div className="mt-3 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-2 text-xs">
                    {task ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Badge className={TASK_TYPE_META[task.type]?.cls}>{TASK_TYPE_META[task.type]?.label ?? task.type}</Badge>
                          <span className="truncate text-slate-300">{task.id}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-slate-500">{humanizePhase(r.phase)}</span>
                      </div>
                    ) : (
                      <span className="text-slate-500">{r.charging_intent ? 'Heading to a charger' : humanizePhase(r.phase)}</span>
                    )}
                  </div>

                  <div className="mt-3 grid grid-cols-4 gap-2 text-center">
                    <div className="rounded-md bg-white/[0.02] py-1.5">
                      <p className="text-[10px] uppercase tracking-wide text-slate-500">Done</p>
                      <p className="text-sm font-semibold text-slate-200">{r.tasks_completed}</p>
                    </div>
                    <div className="rounded-md bg-white/[0.02] py-1.5">
                      <p className="text-[10px] uppercase tracking-wide text-slate-500">Dist</p>
                      <p className="text-sm font-semibold text-slate-200">{r.distance_travelled.toFixed(0)}</p>
                    </div>
                    <div className="rounded-md bg-white/[0.02] py-1.5">
                      <p className="text-[10px] uppercase tracking-wide text-slate-500">Est. op</p>
                      <p className="text-sm font-semibold text-slate-200">{r.est_operating_time.toFixed(0)}s</p>
                    </div>
                    <div className="rounded-md bg-white/[0.02] py-1.5">
                      <p className="text-[10px] uppercase tracking-wide text-slate-500">Avoid</p>
                      <p className="text-sm font-semibold text-slate-200">{r.collisions_avoided}</p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <Button size="xs" variant="ghost" icon={<Activity className="h-3.5 w-3.5" />} onClick={() => setDetailId(r.id)}>
                      Inspect
                    </Button>
                    {!down ? (
                      <>
                        <Button
                          size="xs"
                          variant="warn"
                          icon={<Wrench className="h-3.5 w-3.5" />}
                          loading={busy}
                          onClick={() => run(() => api.failRobot(r.id))}
                        >
                          Fail
                        </Button>
                        <Button
                          size="xs"
                          variant="warn"
                          loading={busy}
                          title="Simulate communication loss (auto-recovers after 15s)"
                          onClick={() => run(() => api.commFailRobot(r.id, 15))}
                        >
                          Comm loss
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="xs"
                        variant="primary"
                        loading={busy}
                        onClick={() => run(() => api.recoverRobot(r.id))}
                      >
                        Recover
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="danger"
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      loading={busy}
                      onClick={() => void removeRobot(r)}
                      title="Remove robot"
                    />
                  </div>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      {/* Add robot modal */}
      {addOpen ? (
        <Modal
          title="Add Robot"
          subtitle="New robots join the fleet as IDLE and become available for allocation"
          onClose={() => setAddOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void submitAdd()}>
                Add to fleet
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <ErrorBanner message={error} />
            <Field label="Robot type" hint={robotTypes.find((t) => t.id === form.type)?.description}>
              <div className="grid grid-cols-2 gap-2">
                {robotTypes.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setForm({ ...form, type: t.id })}
                    className={cx(
                      'rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                      form.type === t.id
                        ? 'border-sky-400/50 bg-sky-400/10 text-sky-100'
                        : 'border-white/10 bg-white/[0.02] text-slate-400 hover:text-slate-200',
                    )}
                  >
                    <span className="flex items-center gap-2 font-medium">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.color }} />
                      {t.name}
                    </span>
                    <span className="mt-1 block text-[10px] text-slate-500">
                      caps: {t.capabilities.join(', ')} · {t.default_speed} cells/s
                    </span>
                  </button>
                ))}
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Name (optional)">
                <input
                  className="input"
                  placeholder="Auto-generated, e.g. Picker-3"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
              <Field label="Initial battery % (optional)" hint="Blank = seeded random 75–100%">
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={100}
                  placeholder="e.g. 85"
                  value={form.battery}
                  onChange={(e) => setForm({ ...form, battery: e.target.value })}
                />
              </Field>
            </div>
          </div>
        </Modal>
      ) : null}

      {/* Robot detail modal */}
      {detailRobot ? (
        <Modal
          title={`${detailRobot.name} · ${detailRobot.id}`}
          subtitle={`${detailRobot.type_name} · ${detailRobot.status}`}
          onClose={() => setDetailId(null)}
          width="max-w-3xl"
        >
          <div className="space-y-4">
            <ErrorBanner message={historyError} />
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {[
                ['Status', detailRobot.status],
                ['Battery', `${detailRobot.battery.toFixed(1)}%`],
                ['Workload', `${Math.round(detailRobot.workload * 100)}%`],
                ['Activity', humanizePhase(detailRobot.phase)],
                ['Capabilities', detailRobot.capabilities.join(', ')],
                ['Speed', `${detailRobot.speed.toFixed(1)} cells/s`],
                ['Est. operating time', `${detailRobot.est_operating_time.toFixed(0)}s`],
                ['Distance travelled', `${detailRobot.distance_travelled.toFixed(1)}`],
                ['Tasks completed', String(detailRobot.tasks_completed)],
                ['Tasks failed', String(detailRobot.tasks_failed)],
                ['Conflicts avoided', String(detailRobot.collisions_avoided)],
                ['Energy consumed', `${detailRobot.battery_consumed.toFixed(1)}%`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">{label}</p>
                  <p className="mt-0.5 truncate text-xs font-medium text-slate-200" title={value}>
                    {value}
                  </p>
                </div>
              ))}
            </div>

            {detailTask ? (
              <div className="rounded-lg border border-violet-400/20 bg-violet-400/[0.06] px-3 py-2.5">
                <p className="text-xs font-medium text-violet-200">
                  Current task: {detailTask.id} · {detailTask.type_label} · {detailTask.status}
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {detailTask.pickup_location_id} → {detailTask.destination_location_id} · priority P{detailTask.priority} · progress{' '}
                  {Math.round(detailTask.progress * 100)}%
                </p>
              </div>
            ) : null}

            <div>
              <p className="mb-2 text-xs font-semibold text-slate-300">Battery history</p>
              {history && history.battery.length > 1 ? (
                <div className="h-44 w-full rounded-lg border border-white/[0.06] bg-ink-950/50 p-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={history.battery} margin={{ top: 6, right: 12, left: -16, bottom: 0 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                      <XAxis dataKey="sim_time" stroke="#64748b" fontSize={11} tickFormatter={(v) => `${v}s`} />
                      <YAxis domain={[0, 100]} stroke="#64748b" fontSize={11} />
                      <Tooltip
                        contentStyle={{ background: '#0d1526', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 10, fontSize: 12 }}
                        labelFormatter={(v) => `t = ${v}s`}
                      />
                      <Line type="monotone" dataKey="battery" name="Battery %" stroke="#38bdf8" strokeWidth={2} dot={false} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyState title="Collecting history" hint="Battery samples are recorded every 2 simulated seconds." />
              )}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-300">Assignment history</p>
                {history && history.assignments.length > 0 ? (
                  <div className="max-h-52 overflow-y-auto rounded-lg border border-white/[0.06]">
                    <table className="w-full">
                      <thead className="bg-white/[0.02]">
                        <tr>
                          <th className="table-th">Task</th>
                          <th className="table-th">Outcome</th>
                          <th className="table-th">Sim time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.04]">
                        {history.assignments.map((a) => (
                          <tr key={a.id}>
                            <td className="table-td py-2 text-xs">{a.task_id}</td>
                            <td className="table-td py-2 text-xs">
                              {a.outcome}
                              {a.reason ? <span className="text-slate-500"> ({a.reason})</span> : null}
                            </td>
                            <td className="table-td py-2 text-xs">{fmtSim(a.sim_time)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <EmptyState title="No assignments yet" />
                )}
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold text-slate-300">Recent activity</p>
                {history && history.activity.length > 0 ? (
                  <ul className="max-h-52 space-y-1.5 overflow-y-auto rounded-lg border border-white/[0.06] p-2.5">
                    {history.activity.slice(0, 20).map((a) => (
                      <li key={a.id} className="flex gap-2 text-xs">
                        <span className="w-10 shrink-0 font-mono text-[11px] text-slate-600">{fmtSim(a.sim_time)}</span>
                        <span className="min-w-0 flex-1 text-slate-300">{a.message}</span>
                        <span className="shrink-0 text-[10px] text-slate-600">{fmtDateTime(a.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="No activity recorded" />
                )}
              </div>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}

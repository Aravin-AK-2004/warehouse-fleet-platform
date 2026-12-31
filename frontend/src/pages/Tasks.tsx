import { useCallback, useEffect, useMemo, useState } from 'react'
import { ClipboardList, History, Plus, Sparkles, UserCheck, XCircle } from 'lucide-react'
import { api } from '../api'
import { useFleet } from '../store'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorBanner,
  Field,
  Loading,
  Modal,
  ProgressBar,
  StatusBadge,
  TASK_TYPE_META,
  fmtSim,
  priorityInfo,
  useAction,
  useInterval,
} from '../ui'
import type { AllocationPreview, AssignmentRow, Location, Task, TaskStatus, TaskType, Warehouse } from '../types'

const TASK_TYPES: TaskType[] = ['CLEANING', 'PICKING', 'TRANSPORT', 'INSPECTION']
const STATUS_TABS: ('ALL' | TaskStatus)[] = ['ALL', 'PENDING', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED']

const PICKUP_KINDS: Record<TaskType, string[]> = {
  CLEANING: ['cleaning'],
  PICKING: ['pickup'],
  TRANSPORT: ['pickup', 'loading'],
  INSPECTION: ['inspection'],
}
const DEST_KINDS: Record<TaskType, string[]> = {
  CLEANING: ['cleaning'],
  PICKING: ['destination'],
  TRANSPORT: ['destination', 'unloading'],
  INSPECTION: ['inspection'],
}
const SINGLE_LOCATION: TaskType[] = ['CLEANING', 'INSPECTION']
const REQUIRED_CAPS: Record<TaskType, string> = {
  CLEANING: 'clean',
  PICKING: 'pick',
  TRANSPORT: 'transport',
  INSPECTION: 'inspect',
}

export default function Tasks() {
  const state = useFleet((s) => s.state)
  const [warehouse, setWarehouse] = useState<Warehouse | null>(null)
  const [statusTab, setStatusTab] = useState<'ALL' | TaskStatus>('ALL')
  const [typeFilter, setTypeFilter] = useState<'ALL' | TaskType>('ALL')
  const [createOpen, setCreateOpen] = useState(false)
  const [allocTaskId, setAllocTaskId] = useState<string | null>(null)
  const [alloc, setAlloc] = useState<AllocationPreview | null>(null)
  const [historyTaskId, setHistoryTaskId] = useState<string | null>(null)
  const [assignments, setAssignments] = useState<AssignmentRow[] | null>(null)
  const [genCount, setGenCount] = useState(3)
  const [genAuto, setGenAuto] = useState(true)
  const [form, setForm] = useState({
    type: 'PICKING' as TaskType,
    pickup: '',
    destination: '',
    priority: 3,
    duration: '',
    autoAssign: true,
  })
  const { busy, error, run, clearError, setError } = useAction()

  useEffect(() => {
    api
      .warehouse()
      .then((w) => {
        setWarehouse(w)
        const first = w.locations.filter((l) => PICKUP_KINDS.PICKING.includes(l.kind))[0]
        const dest = w.locations.filter((l) => DEST_KINDS.PICKING.includes(l.kind))[0]
        setForm((f) => ({ ...f, pickup: first?.id ?? '', destination: dest?.id ?? '' }))
      })
      .catch(() => undefined)
  }, [])

  const locations = warehouse?.locations ?? []
  const pickupOptions = useMemo(
    () => locations.filter((l) => PICKUP_KINDS[form.type].includes(l.kind)),
    [locations, form.type],
  )
  const destOptions = useMemo(
    () => locations.filter((l) => DEST_KINDS[form.type].includes(l.kind)),
    [locations, form.type],
  )

  const changeType = (type: TaskType) => {
    const single = SINGLE_LOCATION.includes(type)
    const p = locations.filter((l) => PICKUP_KINDS[type].includes(l.kind))[0]?.id ?? ''
    const d = single ? p : locations.filter((l) => DEST_KINDS[type].includes(l.kind))[0]?.id ?? ''
    setForm((f) => ({ ...f, type, pickup: p, destination: d }))
  }

  const openAllocation = async (taskId: string) => {
    setAllocTaskId(taskId)
    setAlloc(null)
    clearError()
    await run(async () => setAlloc(await api.taskAllocation(taskId)))
  }

  const openHistory = async (taskId: string) => {
    setHistoryTaskId(taskId)
    setAssignments(null)
    clearError()
    await run(async () => setAssignments(await api.taskAssignments(taskId)))
  }

  const refreshAllocation = useCallback(
    async (taskId: string) => {
      try {
        setAlloc(await api.taskAllocation(taskId))
      } catch (e: any) {
        setError(e?.message ?? String(e))
      }
    },
    [setError],
  )
  useInterval(() => (allocTaskId ? refreshAllocation(allocTaskId) : undefined), allocTaskId ? 1500 : null)

  if (!state) {
    return (
      <Card>
        <Loading label="Connecting to the live simulation stream…" />
      </Card>
    )
  }

  const tasks = [...state.tasks].sort((a, b) => b.id.localeCompare(a.id))
  const robotById = new Map(state.robots.map((r) => [r.id, r]))

  const counts: Record<string, number> = { ALL: tasks.length }
  tasks.forEach((t) => {
    counts[t.status] = (counts[t.status] ?? 0) + 1
  })

  const filtered = tasks.filter(
    (t) => (statusTab === 'ALL' || t.status === statusTab) && (typeFilter === 'ALL' || t.type === typeFilter),
  )

  const submitCreate = async () => {
    if (!form.pickup || (!SINGLE_LOCATION.includes(form.type) && !form.destination)) {
      setError('Please select pickup and destination locations.')
      return
    }
    const ok = await run(() =>
      api.createTask({
        type: form.type,
        pickup_location_id: form.pickup,
        destination_location_id: SINGLE_LOCATION.includes(form.type) ? undefined : form.destination,
        priority: form.priority,
        auto_assign: form.autoAssign,
        estimated_duration: form.duration === '' ? null : Number(form.duration),
      }),
    )
    if (ok) {
      setCreateOpen(false)
      setForm((f) => ({ ...f, duration: '', priority: 3 }))
    }
  }

  const generate = async () => {
    await run(() => api.generateTasks(genCount, genAuto))
  }

  const assign = async (taskId: string, robotId?: string) => {
    const ok = await run(() => api.assignTask(taskId, robotId))
    if (ok) setAllocTaskId(null)
  }

  const cancel = async (taskId: string) => {
    await run(() => api.cancelTask(taskId))
  }

  const allocTask: Task | undefined = allocTaskId ? state.tasks.find((t) => t.id === allocTaskId) : undefined
  const historyTask: Task | undefined = historyTaskId ? state.tasks.find((t) => t.id === historyTaskId) : undefined

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => { clearError(); setCreateOpen(true) }}>
            New Task
          </Button>
          <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.02] px-2 py-1">
            <Sparkles className="h-3.5 w-3.5 text-amber-300" />
            <select className="bg-transparent text-xs text-slate-300 focus:outline-none" value={genCount} onChange={(e) => setGenCount(Number(e.target.value))}>
              {[1, 3, 5, 8].map((n) => (
                <option key={n} value={n} className="bg-ink-900">
                  {n} task{n > 1 ? 's' : ''}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-xs text-slate-400">
              <input type="checkbox" checked={genAuto} onChange={(e) => setGenAuto(e.target.checked)} className="accent-sky-500" />
              auto-assign
            </label>
            <Button size="xs" variant="ghost" loading={busy} onClick={() => void generate()}>
              Generate sample tasks
            </Button>
          </div>
        </div>
        <select className="input w-40 py-1.5" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as any)}>
          <option value="ALL">All task types</option>
          {TASK_TYPES.map((t) => (
            <option key={t} value={t}>
              {TASK_TYPE_META[t].label}
            </option>
          ))}
        </select>
      </div>

      <ErrorBanner message={error} />

      <Card>
        <div className="flex flex-wrap gap-1 border-b border-white/[0.06] px-3 pt-3">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusTab(tab)}
              className={
                statusTab === tab
                  ? 'rounded-t-lg border-b-2 border-sky-400 px-3 py-2 text-xs font-medium text-sky-200'
                  : 'rounded-t-lg border-b-2 border-transparent px-3 py-2 text-xs text-slate-400 hover:text-slate-200'
              }
            >
              {tab === 'ALL' ? 'All' : tab.replace('_', ' ')} <span className="ml-1 text-slate-500">{counts[tab] ?? 0}</span>
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
            <ClipboardList className="mb-3 h-6 w-6 text-slate-600" />
            <p className="text-sm font-medium text-slate-300">No tasks to show</p>
            <p className="mt-1 text-xs text-slate-500">
              Create a task manually or generate sample tasks to see the fleet go to work.
            </p>
            <Button className="mt-4" variant="primary" size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
              Create task
            </Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px]">
              <thead className="border-b border-white/[0.05]">
                <tr>
                  <th className="table-th">Task</th>
                  <th className="table-th">Type</th>
                  <th className="table-th">Priority</th>
                  <th className="table-th">Route</th>
                  <th className="table-th">Status</th>
                  <th className="table-th">Robot</th>
                  <th className="table-th">Progress</th>
                  <th className="table-th">Reassign</th>
                  <th className="table-th text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filtered.map((t) => {
                  const robot = t.assigned_robot_id ? robotById.get(t.assigned_robot_id) : undefined
                  const prio = priorityInfo(t.priority)
                  const active = t.status === 'ASSIGNED' || t.status === 'IN_PROGRESS'
                  const single = t.pickup_location_id === t.destination_location_id
                  return (
                    <tr key={t.id} className="hover:bg-white/[0.02]">
                      <td className="table-td">
                        <p className="font-mono text-xs font-semibold text-slate-100">{t.id}</p>
                        <p className="text-[11px] text-slate-500">t={fmtSim(t.created_sim_time)}</p>
                      </td>
                      <td className="table-td">
                        <Badge className={TASK_TYPE_META[t.type]?.cls}>{t.type_label}</Badge>
                      </td>
                      <td className="table-td">
                        <Badge className={prio.cls}>{prio.label}</Badge>
                      </td>
                      <td className="table-td">
                        <span className="text-xs text-slate-300">{t.pickup_location_id}</span>
                        {!single ? (
                          <>
                            <span className="mx-1 text-slate-600">→</span>
                            <span className="text-xs text-slate-300">{t.destination_location_id}</span>
                          </>
                        ) : (
                          <span className="ml-1 text-[11px] text-slate-600">(on-site)</span>
                        )}
                      </td>
                      <td className="table-td">
                        <StatusBadge status={t.status} />
                        {t.failure_reason ? <p className="mt-1 text-[10px] text-red-300/80">{t.failure_reason}</p> : null}
                      </td>
                      <td className="table-td">
                        {robot ? (
                          <div>
                            <p className="flex items-center gap-1.5 text-xs text-slate-200">
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: robot.color }} />
                              {robot.name}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {robot.id} · {robot.status}
                            </p>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-600">—</span>
                        )}
                      </td>
                      <td className="table-td">
                        <div className="w-24">
                          <ProgressBar value={t.progress * 100} color={t.status === 'COMPLETED' ? '#34d399' : '#a78bfa'} />
                          <p className="mt-1 text-[11px] text-slate-500">{Math.round(t.progress * 100)}%</p>
                        </div>
                      </td>
                      <td className="table-td text-center text-xs tabular-nums text-slate-300">{t.reassign_count}</td>
                      <td className="table-td">
                        <div className="flex justify-end gap-1">
                          {t.status === 'PENDING' ? (
                            <Button size="xs" variant="primary" icon={<UserCheck className="h-3.5 w-3.5" />} onClick={() => void openAllocation(t.id)}>
                              Assign
                            </Button>
                          ) : null}
                          {active ? (
                            <Button size="xs" variant="danger" icon={<XCircle className="h-3.5 w-3.5" />} loading={busy} onClick={() => void cancel(t.id)}>
                              Cancel
                            </Button>
                          ) : null}
                          <Button size="xs" variant="ghost" icon={<History className="h-3.5 w-3.5" />} onClick={() => void openHistory(t.id)} title="Assignment history" />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Create task modal */}
      {createOpen ? (
        <Modal
          title="Create Warehouse Task"
          subtitle="The weighted allocation engine assigns the most suitable idle robot automatically"
          onClose={() => setCreateOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void submitCreate()}>
                Create task
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <ErrorBanner message={error} />
            <Field label="Task type">
              <div className="grid grid-cols-2 gap-2">
                {TASK_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => changeType(t)}
                    className={
                      form.type === t
                        ? 'rounded-lg border border-sky-400/50 bg-sky-400/10 px-3 py-2 text-left text-xs font-medium text-sky-100'
                        : 'rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-left text-xs text-slate-400 hover:text-slate-200'
                    }
                  >
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: TASK_TYPE_META[t].color }} />
                      {TASK_TYPE_META[t].label}
                    </span>
                    <span className="mt-1 block text-[10px] text-slate-500">requires: {REQUIRED_CAPS[t]}</span>
                  </button>
                ))}
              </div>
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Pickup / start location">
                <select className="input" value={form.pickup} onChange={(e) => setForm({ ...form, pickup: e.target.value, ...(SINGLE_LOCATION.includes(form.type) ? { destination: e.target.value } : {}) })}>
                  {pickupOptions.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.id})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Destination" hint={SINGLE_LOCATION.includes(form.type) ? 'On-site task: robot works at the same location' : undefined}>
                <select
                  className="input disabled:opacity-50"
                  disabled={SINGLE_LOCATION.includes(form.type)}
                  value={SINGLE_LOCATION.includes(form.type) ? form.pickup : form.destination}
                  onChange={(e) => setForm({ ...form, destination: e.target.value })}
                >
                  {(SINGLE_LOCATION.includes(form.type) ? locations.filter((l) => l.id === form.pickup) : destOptions).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.id})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Priority" hint="5 = critical · 1 = minimal. Higher priority wins right-of-way in corridors.">
                <select className="input" value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}>
                  {[1, 2, 3, 4, 5].map((p) => (
                    <option key={p} value={p}>
                      {priorityInfo(p).label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Estimated work duration (sim s, optional)" hint="Defaults by task type: cleaning 10s, picking 6s, transport 8s, inspection 9s">
                <input
                  className="input"
                  type="number"
                  min={0.5}
                  max={600}
                  placeholder="default"
                  value={form.duration}
                  onChange={(e) => setForm({ ...form, duration: e.target.value })}
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={form.autoAssign} onChange={(e) => setForm({ ...form, autoAssign: e.target.checked })} className="accent-sky-500" />
              Auto-assign to the best eligible robot immediately
            </label>
            <p className="text-[11px] text-slate-500">
              Required capability: <span className="font-medium text-slate-300">{form.type === 'CLEANING' ? 'clean' : form.type === 'PICKING' ? 'pick' : form.type === 'TRANSPORT' ? 'transport' : 'inspect'}</span>. Robots without it are rejected by the allocation engine.
            </p>
          </div>
        </Modal>
      ) : null}

      {/* Allocation modal */}
      {allocTaskId && allocTask ? (
        <Modal
          title={`Assign task ${allocTask.id}`}
          subtitle={`${allocTask.type_label} · ${allocTask.pickup_location_id}${allocTask.pickup_location_id !== allocTask.destination_location_id ? ` → ${allocTask.destination_location_id}` : ''} · priority P${allocTask.priority}`}
          onClose={() => setAllocTaskId(null)}
          width="max-w-2xl"
          footer={
            <>
              <Button variant="ghost" onClick={() => setAllocTaskId(null)}>
                Close
              </Button>
              <Button variant="primary" loading={busy} icon={<Sparkles className="h-3.5 w-3.5" />} onClick={() => void assign(allocTask.id)}>
                Auto-assign best robot
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <ErrorBanner message={error} />
            {alloc === null ? (
              <Loading label="Scoring eligible robots…" />
            ) : (
              <>
                <div className="rounded-lg border border-sky-400/20 bg-sky-400/[0.06] px-3 py-2.5 text-xs">
                  {alloc.best_robot_id ? (
                    <span className="text-slate-200">
                      Recommended robot: <span className="font-semibold text-sky-200">{alloc.best_robot_id}</span> · weighted score{' '}
                      <span className="font-mono">{alloc.best_score?.toFixed(4)}</span> (lower is better)
                    </span>
                  ) : (
                    <span className="text-amber-200">No eligible robot right now. Check rejection reasons below.</span>
                  )}
                </div>

                <div>
                  <p className="mb-1.5 text-xs font-semibold text-slate-300">Eligible candidates</p>
                  {Object.keys(alloc.scores).length === 0 ? (
                    <p className="rounded-lg border border-white/[0.06] px-3 py-3 text-xs text-slate-500">
                      No robot currently satisfies capability, availability, battery and reachability constraints.
                    </p>
                  ) : (
                    <div className="overflow-hidden rounded-lg border border-white/[0.06]">
                      <table className="w-full">
                        <thead className="bg-white/[0.02]">
                          <tr>
                            <th className="table-th">Robot</th>
                            <th className="table-th">Type</th>
                            <th className="table-th">Battery</th>
                            <th className="table-th">Score</th>
                            <th className="table-th" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.04]">
                          {Object.entries(alloc.scores)
                            .sort((a, b) => a[1] - b[1])
                            .map(([robotId, score]) => {
                              const robot = robotById.get(robotId)
                              return (
                                <tr key={robotId}>
                                  <td className="table-td py-2 font-mono text-xs">{robotId}</td>
                                  <td className="table-td py-2 text-xs">{robot?.type_name ?? '—'}</td>
                                  <td className="table-td py-2 text-xs">{robot ? `${robot.battery.toFixed(1)}%` : '—'}</td>
                                  <td className="table-td py-2 font-mono text-xs">{score.toFixed(4)}</td>
                                  <td className="table-td py-2 text-right">
                                    <Button size="xs" variant={robotId === alloc.best_robot_id ? 'primary' : 'ghost'} loading={busy} onClick={() => void assign(allocTask.id, robotId)}>
                                      Assign
                                    </Button>
                                  </td>
                                </tr>
                              )
                            })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {Object.keys(alloc.rejected).length > 0 ? (
                  <div>
                    <p className="mb-1.5 text-xs font-semibold text-slate-300">Rejected robots</p>
                    <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-white/[0.06] p-2.5 text-xs">
                      {Object.entries(alloc.rejected).map(([robotId, reason]) => (
                        <li key={robotId} className="flex gap-2">
                          <span className="w-12 shrink-0 font-mono text-slate-300">{robotId}</span>
                          <span className="text-amber-300/80">{reason}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </Modal>
      ) : null}

      {/* Assignment history modal */}
      {historyTaskId ? (
        <Modal
          title={`Assignment history · ${historyTaskId}`}
          subtitle={historyTask?.type_label ? `${historyTask.type_label} · currently ${historyTask.status}` : undefined}
          onClose={() => setHistoryTaskId(null)}
          width="max-w-2xl"
        >
          <div className="space-y-3">
            <ErrorBanner message={error} />
            {assignments === null ? (
              <Loading />
            ) : assignments.length === 0 ? (
              <p className="text-xs text-slate-500">No assignment records yet.</p>
            ) : (
              <div className="overflow-hidden rounded-lg border border-white/[0.06]">
                <table className="w-full">
                  <thead className="bg-white/[0.02]">
                    <tr>
                      <th className="table-th">Robot</th>
                      <th className="table-th">Outcome</th>
                      <th className="table-th">Reason</th>
                      <th className="table-th">Assigned (sim)</th>
                      <th className="table-th">Ended (sim)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {assignments.map((a) => (
                      <tr key={a.id}>
                        <td className="table-td py-2 font-mono text-xs">{a.robot_id}</td>
                        <td className="table-td py-2">
                          <StatusBadge status={a.outcome === 'ACTIVE' ? 'ASSIGNED' : a.outcome} />
                        </td>
                        <td className="table-td py-2 text-xs text-slate-400">{a.reason ?? '—'}</td>
                        <td className="table-td py-2 font-mono text-xs">{fmtSim(a.sim_time)}</td>
                        <td className="table-td py-2 font-mono text-xs">{a.ended_at ? fmtSim(historyTask?.assigned_sim_time ?? 0) : 'active'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Modal>
      ) : null}
    </div>
  )
}

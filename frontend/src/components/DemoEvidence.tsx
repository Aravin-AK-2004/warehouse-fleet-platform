// Scenario-specific evidence panels for the Guided Live Demonstration page.
// Every value shown here comes from real engine state recorded by the backend orchestrator.
import { useState, type ReactNode } from 'react'
import { AlertTriangle, BatteryCharging, CheckCircle2, Circle, GitBranch, ShieldCheck, Timer, Zap } from 'lucide-react'
import {
  Badge,
  Card,
  CardHeader,
  ProgressBar,
  TASK_TYPE_META,
  batteryTone,
  cx,
  fmtSim,
  priorityInfo,
} from '../ui'
import type { DemoDecision, DemoEvidence, DemoState, Robot, Task } from '../types'

function Tile({ label, value, sub, className }: { label: string; value: ReactNode; sub?: string; className?: string }) {
  return (
    <div className={cx('rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2', className)}>
      <p className="label">{label}</p>
      <p className="mt-0.5 text-base font-semibold tabular-nums text-slate-100">{value}</p>
      {sub ? <p className="mt-0.5 text-[10px] leading-snug text-slate-500">{sub}</p> : null}
    </div>
  )
}

function Pending({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-white/10 px-3 py-2 text-[11px] text-slate-500">{children}</p>
}

function Milestone({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-[11px]">
      {done ? (
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
      ) : (
        <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-600" />
      )}
      <span className={cx('min-w-0 flex-1', done ? 'text-slate-300' : 'text-slate-500')}>{children}</span>
    </li>
  )
}

function AllocationEvidence({ decisions }: { decisions: DemoDecision[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const capabilityRejections = decisions.reduce(
    (n, d) => n + d.rejected.filter((r) => r.reason.includes('missing capability')).length,
    0,
  )
  const scored = decisions.reduce((n, d) => n + d.candidates.length, 0)
  const rejected = decisions.reduce((n, d) => n + d.rejected.length, 0)
  return (
    <Card>
      <CardHeader title="Allocation Decisions" subtitle={`${decisions.length} / 12 tasks decided · real scores & rejection reasons`} />
      <div className="space-y-2 p-3">
        <div className="flex flex-wrap gap-1.5">
          <Badge className="border-cyan-400/30 bg-cyan-400/10 text-cyan-200">{decisions.length} decisions</Badge>
          <Badge className="border-white/10 bg-white/[0.03] text-slate-300">{scored} candidates scored</Badge>
          <Badge className="border-white/10 bg-white/[0.03] text-slate-300">{capabilityRejections} capability rejections</Badge>
          <Badge className="border-white/10 bg-white/[0.03] text-slate-300">{rejected} total rejections</Badge>
        </div>
        {decisions.length === 0 ? <Pending>Waiting for the first allocation decision…</Pending> : null}
        <ul className="max-h-[440px] space-y-1.5 overflow-y-auto pr-1">
          {decisions.map((d) => {
            const isOpen = open === d.task_id
            return (
              <li key={d.task_id} className="rounded-lg border border-white/[0.06] bg-white/[0.02]">
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : d.task_id)}
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left"
                  aria-expanded={isOpen}
                >
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[11px] text-slate-300">{d.task_id}</span>
                      <Badge className={TASK_TYPE_META[d.type]?.cls}>{TASK_TYPE_META[d.type]?.label ?? d.type}</Badge>
                      <Badge className={priorityInfo(d.priority).cls}>{priorityInfo(d.priority).label}</Badge>
                    </span>
                    <span className="mt-1 block truncate text-[11px] text-slate-500">
                      {d.pickup_location_id} → {d.destination_location_id} · t={fmtSim(d.sim_time)}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-xs font-medium text-cyan-200">{d.assigned_robot_name ?? d.best_robot_name}</span>
                    <span className="block font-mono text-[10px] text-slate-500">
                      score {d.best_score !== null ? d.best_score.toFixed(4) : '—'} · {isOpen ? 'hide' : 'details'}
                    </span>
                  </span>
                </button>
                {isOpen ? (
                  <div className="grid gap-2 border-t border-white/[0.06] px-2.5 py-2 text-[11px] sm:grid-cols-2">
                    <div>
                      <p className="label mb-1">Scored candidates (lower is better)</p>
                      <ul className="space-y-0.5">
                        {d.candidates.map((c) => (
                          <li
                            key={c.robot_id}
                            className={cx(
                              'flex items-center justify-between gap-2 rounded px-1.5 py-0.5',
                              c.robot_id === d.assigned_robot_id ? 'bg-cyan-400/10 text-cyan-200' : 'text-slate-300',
                            )}
                          >
                            <span>
                              {c.robot_id} · {c.name} <span className="text-slate-500">({c.robot_type})</span>
                            </span>
                            <span className="font-mono">{c.score.toFixed(4)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <p className="label mb-1">Rejected candidates & reasons</p>
                      <ul className="space-y-0.5">
                        {d.rejected.map((r) => (
                          <li key={r.robot_id} className="rounded px-1.5 py-0.5 text-slate-400">
                            <span className="text-slate-300">
                              {r.robot_id} · {r.name}
                            </span>{' '}
                            — <span className="text-amber-300/90">{r.reason}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      </div>
    </Card>
  )
}

function CoordinationEvidence({ ev, liveUtilization }: { ev: DemoEvidence; liveUtilization: number }) {
  const assignments: { task_id: string; type: string; robot_id: string; robot_name: string }[] = ev.assignments ?? []
  return (
    <Card>
      <CardHeader title="Coordination Evidence" subtitle="Concurrency measured from real robot statuses" />
      <div className="space-y-3 p-3">
        <div className="grid grid-cols-2 gap-2">
          <Tile label="Peak active robots" value={`${ev.peak_active_robots ?? 0} / 8`} sub="MOVING + EXECUTING + WAITING" />
          <Tile label="Peak robot types active" value={`${ev.peak_active_types ?? 0} / 4`} sub={(ev.peak_active_type_list ?? []).join(', ') || '—'} />
          <Tile label="Peak instant utilization" value={`${ev.peak_instant_utilization ?? 0}%`} sub="fraction of fleet active together" />
          <Tile label="Live instant utilization" value={`${liveUtilization.toFixed(0)}%`} sub="right now" />
        </div>
        <div>
          <p className="label mb-1.5">Tasks assigned to distinct robots</p>
          <ul className="space-y-1">
            {assignments.map((a) => (
              <li
                key={a.task_id}
                className="flex items-center justify-between gap-2 rounded-md border border-white/[0.05] bg-white/[0.02] px-2 py-1 text-[11px]"
              >
                <span className="flex items-center gap-1.5 text-slate-300">
                  <span className="font-mono">{a.task_id}</span>
                  <Badge className={TASK_TYPE_META[a.type as keyof typeof TASK_TYPE_META]?.cls}>{a.type}</Badge>
                </span>
                <span className="text-slate-400">
                  {a.robot_id} · <span className="text-slate-200">{a.robot_name}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  )
}

function ConflictEvidence({ ev }: { ev: DemoEvidence }) {
  const conflicts: any[] = ev.conflicts ?? []
  const reroutes: any[] = ev.reroutes ?? []
  const waiting: any[] = ev.waiting_robots ?? []
  return (
    <Card>
      <CardHeader title="Conflict Evidence" subtitle="Only real observed conflicts are reported" />
      <div className="space-y-3 p-3">
        <div className="grid grid-cols-2 gap-2">
          <Tile label="Conflicts detected" value={conflicts.length} sub="reservation blocks in shared corridor" />
          <Tile label="Collision reroutes" value={reroutes.length} sub="A* detours around the blocker" />
          <Tile label="Robots that waited" value={waiting.length} sub={waiting.map((w) => w.robot_name).join(', ') || '—'} />
          <Tile
            label="Cell overlaps"
            value={ev.cell_overlaps ?? 0}
            sub="must stay 0 (coordinator invariant)"
            className={(ev.cell_overlaps ?? 0) === 0 ? 'border-emerald-400/20' : 'border-red-400/40'}
          />
        </div>
        <div>
          <p className="label mb-1.5">Detected conflicts</p>
          {conflicts.length === 0 ? (
            <Pending>No conflict observed yet — the robots are approaching each other on the shared corridor.</Pending>
          ) : (
            <ul className="space-y-1">
              {conflicts.map((c, idx) => (
                <li
                  key={`${c.sim_time}-${idx}`}
                  className="rounded-md border border-amber-400/20 bg-amber-400/[0.05] px-2 py-1.5 text-[11px] text-slate-300"
                >
                  <span className="font-mono text-slate-500">{fmtSim(c.sim_time)}</span>{' '}
                  <span className="font-medium text-amber-200">{c.robot_name}</span>{' '}
                  {c.action === 'YIELD' ? 'yields to' : 'waits for'}{' '}
                  <span className="font-medium text-slate-200">{c.other_robot_name}</span> at cell ({c.cell?.[0]}, {c.cell?.[1]})
                  <Badge className="ml-1.5 border-amber-400/30 bg-amber-400/10 text-amber-200">{c.action}</Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
        {reroutes.length ? (
          <div>
            <p className="label mb-1.5">Collision reroutes</p>
            <ul className="space-y-1">
              {reroutes.map((r, idx) => (
                <li key={idx} className="rounded-md border border-white/[0.05] bg-white/[0.02] px-2 py-1 text-[11px] text-slate-300">
                  <span className="font-mono text-slate-500">{fmtSim(r.sim_time)}</span>{' '}
                  <span className="font-medium text-cyan-200">{r.robot_name}</span> replanned with A* ({r.reason?.toLowerCase()}, {r.steps} steps)
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="text-[11px] leading-relaxed text-slate-500">
          The reservation coordinator lets only the higher-priority robot reroute; the other robot waits or backs out of the way.
        </p>
      </div>
    </Card>
  )
}

function BatteryEvidence({ ev, liveRobots }: { ev: DemoEvidence; liveRobots: Robot[] }) {
  const robot = ev.robot ?? {}
  const milestones: any[] = ev.milestones ?? []
  const live = liveRobots.find((r) => r.id === robot.id)
  const liveBattery = live ? live.battery : robot.start_battery ?? 0
  const have = new Set(milestones.map((m) => m.key))
  const rejection = ev.scheduling_rejection
  return (
    <Card>
      <CardHeader title="Battery & Charging Evidence" subtitle="Controlled low-battery start, real drain and recharge" />
      <div className="space-y-3 p-3">
        <div className="grid grid-cols-2 gap-2">
          <Tile label="Start battery" value={`${Number(robot.start_battery ?? 0).toFixed(1)}%`} sub={`${robot.id} · ${robot.name}`} />
          <Tile label="Low-battery threshold" value={`${robot.threshold ?? '—'}%`} sub="configured in engine settings" />
          <Tile label="Charge target" value={`${robot.charge_target ?? '—'}%`} sub={robot.station ? `station ${robot.station}` : 'nearest free charger'} />
          <Tile label="Live battery" value={`${liveBattery.toFixed(1)}%`} sub={live ? live.status : '—'} />
        </div>
        <div>
          <div className="mb-1 flex justify-between text-[11px] text-slate-400">
            <span>Battery level</span>
            <span className="tabular-nums">{liveBattery.toFixed(1)}%</span>
          </div>
          <ProgressBar value={liveBattery} color={batteryTone(liveBattery)} />
          <div className="mt-1 flex justify-between text-[10px] text-slate-500">
            <span>threshold {robot.threshold}%</span>
            <span>target {robot.charge_target}%</span>
          </div>
        </div>
        <div>
          <p className="label mb-1.5">Milestones (real engine events)</p>
          <ul className="space-y-1.5">
            <Milestone done={have.has('low_battery')}>
              Low-battery threshold crossed
              {have.has('low_battery') ? (
                <span className="text-slate-500">
                  {' '}
                  · {fmtSim(milestones.find((m) => m.key === 'low_battery')?.sim_time)} · battery {milestones.find((m) => m.key === 'low_battery')?.battery}%
                </span>
              ) : null}
            </Milestone>
            <Milestone done={have.has('dispatched')}>
              Charging route dispatched
              {have.has('dispatched') ? (
                <span className="text-slate-500">
                  {' '}
                  · {fmtSim(milestones.find((m) => m.key === 'dispatched')?.sim_time)} · {milestones.find((m) => m.key === 'dispatched')?.detail}
                </span>
              ) : null}
            </Milestone>
            <Milestone done={have.has('charging_started')}>
              Charging started
              {have.has('charging_started') ? (
                <span className="text-slate-500">
                  {' '}
                  · {fmtSim(milestones.find((m) => m.key === 'charging_started')?.sim_time)} · battery{' '}
                  {milestones.find((m) => m.key === 'charging_started')?.battery}%
                </span>
              ) : null}
            </Milestone>
            <Milestone done={have.has('charging_completed')}>
              Battery restored to target
              {have.has('charging_completed') ? (
                <span className="text-slate-500">
                  {' '}
                  · {fmtSim(milestones.find((m) => m.key === 'charging_completed')?.sim_time)} · battery{' '}
                  {milestones.find((m) => m.key === 'charging_completed')?.battery}%
                </span>
              ) : null}
            </Milestone>
            <Milestone done={have.has('available')}>
              Robot available again (IDLE)
              {have.has('available') ? (
                <span className="text-slate-500"> · {fmtSim(milestones.find((m) => m.key === 'available')?.sim_time)}</span>
              ) : null}
            </Milestone>
          </ul>
        </div>
        {rejection ? (
          <div className="rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-3 py-2 text-[11px] text-amber-100/90">
            <p className="flex items-center gap-1.5 font-medium text-amber-200">
              <Zap className="h-3.5 w-3.5" /> Energy-aware scheduling check
            </p>
            <p className="mt-1 leading-relaxed">
              At battery <span className="font-mono">{rejection.battery}%</span> (threshold {rejection.threshold}%), the allocator rejects
              this robot with: <span className="font-mono text-amber-200">{rejection.reason}</span>
            </p>
          </div>
        ) : null}
      </div>
    </Card>
  )
}

function FailureEvidence({ ev, taskStatus, liveRobots }: { ev: DemoEvidence; taskStatus?: string; liveRobots: Robot[] }) {
  const injected = ev.failure_injected
  const failure = ev.failure
  const reassignment = ev.reassignment
  const chronological: any[] = []
  if (injected) {
    chronological.push({
      title: `Controlled failure injected → ${injected.robot_name}`,
      time: injected.sim_time,
      body: `Robot was executing ${injected.task_id} (task IN_PROGRESS) at cell (${injected.cell?.[0]}, ${injected.cell?.[1]}) while driving to its destination.`,
    })
  }
  if (failure) {
    chronological.push({
      title: `Failure detected — alert ${failure.alert?.severity ?? 'CRITICAL'} (${failure.alert?.category ?? 'ROBOT_FAILURE'})`,
      time: failure.sim_time,
      body: `${failure.robot_name} failed (${failure.reason}). Its cell becomes a routing obstacle.`,
      tone: 'alert',
    })
  }
  if (reassignment) {
    chronological.push({
      title: `Task reassigned → ${reassignment.to_robot_name}`,
      time: reassignment.sim_time,
      body: `${reassignment.from_robot_id} → ${reassignment.to_robot_id} · reassign_count ${reassignment.reassign_count ?? 1} · replacement score ${reassignment.score != null ? Number(reassignment.score).toFixed(3) : '—'}.`,
      tone: 'ok',
    })
  }
  if (ev.replacement_started_sim != null) {
    chronological.push({
      title: 'Replacement robot starts executing the task',
      time: ev.replacement_started_sim,
      body: `${reassignment?.to_robot_name ?? 'Replacement'} collected the load and continued the preserved task on a recomputed A* route.`,
    })
  }
  const liveTask = liveRobots.find((r) => r.id === (reassignment?.to_robot_id ?? ev.initial_robot_id))
  return (
    <Card>
      <CardHeader title="Failure & Reassignment Evidence" subtitle="Fault detection with task-state preservation" />
      <div className="space-y-3 p-3">
        <div className="grid grid-cols-2 gap-2">
          <Tile label="Task" value={ev.task_id ?? '—'} sub={taskStatus ? `live status: ${taskStatus}` : ev.initial_robot_name ? `initially ${ev.initial_robot_name}` : undefined} />
          <Tile
            label="Reassignments"
            value={reassignment ? '1' : '0'}
            sub={reassignment ? `${reassignment.from_robot_id} → ${reassignment.to_robot_id}` : 'waiting'}
          />
        </div>
        {chronological.length === 0 ? (
          <Pending>Waiting for {ev.initial_robot_name ?? 'the robot'} to reach the corridor and begin executing its task…</Pending>
        ) : (
          <ol className="space-y-2">
            {chronological.map((step, i) => (
              <li
                key={i}
                className={cx(
                  'rounded-lg border px-3 py-2 text-[11px]',
                  step.tone === 'alert'
                    ? 'border-red-400/25 bg-red-500/[0.06]'
                    : step.tone === 'ok'
                      ? 'border-amber-400/25 bg-amber-400/[0.05]'
                      : 'border-white/[0.06] bg-white/[0.02]',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-medium text-slate-100">
                    {step.tone === 'alert' ? (
                      <AlertTriangle className="h-3.5 w-3.5 text-red-300" />
                    ) : step.tone === 'ok' ? (
                      <GitBranch className="h-3.5 w-3.5 text-amber-300" />
                    ) : (
                      <Timer className="h-3.5 w-3.5 text-cyan-300" />
                    )}
                    {step.title}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">{fmtSim(step.time)}</span>
                </div>
                <p className="mt-1 leading-relaxed text-slate-400">{step.body}</p>
              </li>
            ))}
          </ol>
        )}
        {liveTask ? (
          <p className="text-[11px] text-slate-500">
            Live check · {liveTask.name}: <span className="text-slate-300">{liveTask.status}</span>
            {liveTask.task_id ? ` on ${liveTask.task_id}` : ' (no active task)'}
          </p>
        ) : null}
      </div>
    </Card>
  )
}

function CompleteOperationEvidence({ ev }: { ev: DemoEvidence }) {
  const obstacle = ev.obstacle
  const failure = ev.failure
  const reassignment = ev.reassignment
  const charging = ev.charging ?? {}
  return (
    <Card>
      <CardHeader title="Operation Evidence" subtitle="Live evidence from every subsystem" />
      <div className="space-y-2.5 p-3">
        <div className="grid grid-cols-3 gap-2">
          <Tile label="Peak active" value={`${ev.peak_active_robots ?? 0}`} sub={`${ev.peak_active_types ?? 0} robot types`} />
          <Tile label="Conflicts" value={ev.collisions_observed ?? 0} sub={`${ev.collision_reroutes ?? 0} collision reroutes`} />
          <Tile label="Reassignments" value={reassignment ? 1 : 0} sub={failure ? `${failure.robot_name} failed` : 'none yet'} />
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5 text-[11px]">
          <p className="flex items-center justify-between gap-2 font-medium text-slate-200">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-cyan-300" /> Dynamic obstacle
            </span>
            <span className={obstacle ? 'text-cyan-200' : 'text-slate-500'}>{obstacle ? `${obstacle.removed_sim_time != null ? 'handled' : 'active'}` : 'pending'}</span>
          </p>
          {obstacle ? (
            <ul className="mt-1.5 space-y-0.5 text-slate-400">
              <li>
                Cell ({obstacle.x}, {obstacle.y}) placed at {fmtSim(obstacle.added_sim_time)} ahead of {obstacle.robot_name}'s path
                {obstacle.removed_sim_time != null ? ` · removed at ${fmtSim(obstacle.removed_sim_time)}` : ''}
              </li>
              {obstacle.recalculated ? (
                <li>
                  {obstacle.recalculated.robot_name} replanned with A* at {fmtSim(obstacle.recalculated.sim_time)} ({obstacle.recalculated.reason},{' '}
                  {obstacle.recalculated.steps} steps)
                </li>
              ) : (
                <li>Waiting for a robot to reach the blocked cell…</li>
              )}
            </ul>
          ) : (
            <p className="mt-1 text-slate-500">Will be placed on a moving robot's planned route after 2.5 sim seconds.</p>
          )}
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5 text-[11px]">
          <p className="flex items-center justify-between gap-2 font-medium text-slate-200">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-red-300" /> Failure & reassignment
            </span>
            <span className={reassignment ? 'text-emerald-300' : 'text-slate-500'}>{reassignment ? 'recovered' : failure || ev.failure_injected ? 'investigating' : 'pending'}</span>
          </p>
          {ev.failure_injected ? (
            <ul className="mt-1.5 space-y-0.5 text-slate-400">
              <li>
                {ev.failure_injected.robot_name} failed at {fmtSim(ev.failure_injected.sim_time)} while executing {ev.failure_injected.task_id}
              </li>
              {failure?.alert ? (
                <li>
                  Alert: {failure.alert.severity} · {failure.alert.category} — {failure.alert.message}
                </li>
              ) : null}
              {reassignment ? (
                <li className="text-emerald-200/90">
                  Task preserved and reassigned {reassignment.from_robot_id} → {reassignment.to_robot_id} ({reassignment.to_robot_name}) at{' '}
                  {fmtSim(reassignment.sim_time)}
                </li>
              ) : (
                <li>Waiting for reassignment…</li>
              )}
            </ul>
          ) : (
            <p className="mt-1 text-slate-500">A transport robot will fail mid-route once it is in transit with the spare robot idle.</p>
          )}
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5 text-[11px]">
          <p className="flex items-center justify-between gap-2 font-medium text-slate-200">
            <span className="flex items-center gap-1.5">
              <BatteryCharging className="h-3.5 w-3.5 text-amber-300" /> Low-battery charging cycle
            </span>
            <span className={charging.available_sim != null ? 'text-emerald-300' : charging.started_sim != null ? 'text-amber-300' : 'text-slate-500'}>
              {charging.available_sim != null ? 'available' : charging.started_sim != null ? 'charging' : 'pending'}
            </span>
          </p>
          {charging.low_battery_sim != null ? (
            <ul className="mt-1.5 space-y-0.5 text-slate-400">
              <li>
                {charging.robot_name} low battery at {fmtSim(charging.low_battery_sim)} ({charging.low_battery_battery}%)
              </li>
              {charging.started_sim != null ? (
                <li>
                  Charging started at {fmtSim(charging.started_sim)} on {charging.station_id}
                </li>
              ) : null}
              {charging.completed_sim != null ? (
                <li>
                  Charge complete at {fmtSim(charging.completed_sim)} ({charging.completed_battery}%)
                </li>
              ) : null}
              {charging.available_sim != null ? <li>Robot IDLE and available again at {fmtSim(charging.available_sim)}</li> : null}
            </ul>
          ) : (
            <p className="mt-1 text-slate-500">Spark-1 starts at 25.5% and will be routed to a charger after its cleaning task.</p>
          )}
        </div>
      </div>
    </Card>
  )
}

export function DemoEvidencePanel({
  scenarioId,
  demo,
  liveRobots,
  liveUtilization,
  tasks,
}: {
  scenarioId: string | null
  demo: DemoState | null
  liveRobots: Robot[]
  liveUtilization: number
  tasks: Task[]
}) {
  const ev: DemoEvidence = demo?.evidence ?? {}
  if (!scenarioId) {
    return (
      <Card>
        <CardHeader title="Scenario Evidence" subtitle="Appears while a scenario runs" />
        <p className="p-4 text-xs text-slate-500">Select a scenario and press “Start Demo” to capture evidence from the real engine.</p>
      </Card>
    )
  }
  switch (scenarioId) {
    case 'intelligent_allocation':
      return <AllocationEvidence decisions={(ev.decisions as DemoDecision[]) ?? []} />
    case 'multi_robot_coordination':
      return <CoordinationEvidence ev={ev} liveUtilization={liveUtilization} />
    case 'collision_avoidance':
      return <ConflictEvidence ev={ev} />
    case 'battery_charging':
      return <BatteryEvidence ev={ev} liveRobots={liveRobots} />
    case 'failure_reassignment': {
      const taskStatus = tasks.find((t) => t.id === ev.task_id)?.status
      return <FailureEvidence ev={ev} taskStatus={taskStatus} liveRobots={liveRobots} />
    }
    case 'complete_operation':
      return <CompleteOperationEvidence ev={ev} />
    default:
      return null
  }
}

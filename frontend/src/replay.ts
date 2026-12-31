// Pure helpers for session replay playback (interpolation between persisted frames).
import type { Cell, ReplayData, ReplayFrame, ReplayFrameRobot, ReplayRobotMeta, Robot } from './types'

export interface ReplaySample {
  robots: Robot[]
  obstacles: Cell[]
  frameA: ReplayFrame | null
  frameB: ReplayFrame | null
}

/** Find the surrounding frames for replay time `t` and the interpolation factor between them. */
export function locateReplayFrames(frames: ReplayFrame[], t: number): { a: ReplayFrame | null; b: ReplayFrame | null; alpha: number } {
  if (frames.length === 0) return { a: null, b: null, alpha: 0 }
  if (t <= frames[0].t) return { a: frames[0], b: frames[0], alpha: 0 }
  const last = frames[frames.length - 1]
  if (t >= last.t) return { a: last, b: last, alpha: 0 }
  let lo = 0
  let hi = frames.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (frames[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = frames[lo]
  const b = frames[hi]
  const span = b.t - a.t
  const alpha = span > 0 ? Math.max(0, Math.min(1, (t - a.t) / span)) : 0
  return { a, b, alpha }
}

function toReplayRobot(meta: ReplayRobotMeta, a: ReplayFrameRobot, b: ReplayFrameRobot, alpha: number): Robot {
  const x = a.x + (b.x - a.x) * alpha
  const y = a.y + (b.y - a.y) * alpha
  const battA = a.battery ?? b.battery ?? 0
  const battB = b.battery ?? a.battery ?? 0
  const battery = battA + (battB - battA) * alpha
  const status = (alpha < 0.5 ? a.status : b.status) as Robot['status']
  return {
    id: meta.id,
    name: meta.name,
    type: meta.type,
    type_name: meta.type_name,
    capabilities: [],
    speed: meta.speed,
    color: meta.color,
    battery: Math.max(0, Math.min(100, battery)),
    battery_per_cell: 0,
    battery_per_second: 0,
    status,
    x,
    y,
    cell: [Math.round(x), Math.round(y)],
    target_cell: null,
    progress: 0,
    path: [],
    task_id: null,
    phase: null,
    charging_intent: false,
    workload: 0,
    est_operating_time: 0,
    tasks_completed: 0,
    tasks_failed: 0,
    tasks_assigned_total: 0,
    distance_travelled: 0,
    busy_time: 0,
    idle_time: 0,
    charging_time: 0,
    collisions_avoided: 0,
    battery_consumed: 0,
  }
}

/** Interpolate robot positions/battery between two persisted replay frames. */
export function buildReplayRobots(meta: ReplayRobotMeta[], a: ReplayFrameRobot[], b: ReplayFrameRobot[], alpha: number): Robot[] {
  const byIdB = new Map(b.map((r) => [r.id, r]))
  const robots: Robot[] = []
  for (const m of meta) {
    const ra = a.find((r) => r.id === m.id)
    if (!ra) continue
    const rb = byIdB.get(m.id) ?? ra
    robots.push(toReplayRobot(m, ra, rb, alpha))
  }
  return robots
}

/** Compute robots and active obstacles at replay time `t`. */
export function sampleReplay(data: ReplayData, t: number): ReplaySample {
  const { a, b, alpha } = locateReplayFrames(data.frames, t)
  if (!a) return { robots: [], obstacles: [], frameA: null, frameB: null }
  const robots = buildReplayRobots(data.robots, a.robots, b?.robots ?? a.robots, alpha)
  const obstacles = (alpha < 0.5 ? a.obstacles : b?.obstacles ?? a.obstacles) as Cell[]
  return { robots, obstacles, frameA: a, frameB: b ?? a }
}

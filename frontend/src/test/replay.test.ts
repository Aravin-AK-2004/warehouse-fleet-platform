import { describe, expect, it } from 'vitest'
import { buildReplayRobots, locateReplayFrames, sampleReplay } from '../replay'
import type { ReplayData } from '../types'

const data: ReplayData = {
  session: {
    id: 1,
    seed: 42,
    status: 'COMPLETED',
    speed: 1,
    started_at: null,
    ended_at: null,
    sim_time: 4,
    tasks_completed: 1,
    tasks_failed: 0,
    reassignments: 0,
    collisions_avoided: 0,
    frames_count: 3,
    robots_count: 1,
    events_count: 0,
    replayable: true,
    current: false,
  },
  robots: [{ id: 'R-01', name: 'Spark-1', type: 'cleaning', type_name: 'Cleaning Robot', color: '#22d3ee', speed: 1.5 }],
  frames: [
    { t: 0, robots: [{ id: 'R-01', x: 0, y: 10, status: 'MOVING', battery: 90 }], obstacles: [] },
    { t: 2, robots: [{ id: 'R-01', x: 2, y: 10, status: 'EXECUTING', battery: 80 }], obstacles: [[4, 7]] },
    { t: 4, robots: [{ id: 'R-01', x: 4, y: 10, status: 'IDLE', battery: 70 }], obstacles: [] },
  ],
  events: [],
  truncated: false,
  frame_count: 3,
  sampling_hint: 'test',
}

describe('replay interpolation helpers', () => {
  it('locates surrounding frames and interpolation factor', () => {
    expect(locateReplayFrames([], 1)).toEqual({ a: null, b: null, alpha: 0 })
    expect(locateReplayFrames(data.frames, 0).a?.t).toBe(0)
    const mid = locateReplayFrames(data.frames, 1)
    expect(mid.a?.t).toBe(0)
    expect(mid.b?.t).toBe(2)
    expect(mid.alpha).toBeCloseTo(0.5)
    const clampedLow = locateReplayFrames(data.frames, -5)
    expect(clampedLow.a?.t).toBe(0)
    const clampedHigh = locateReplayFrames(data.frames, 99)
    expect(clampedHigh.a?.t).toBe(4)
  })

  it('interpolates robot position and battery between frames', () => {
    const robots = buildReplayRobots(data.robots, data.frames[0].robots, data.frames[1].robots, 0.5)
    expect(robots).toHaveLength(1)
    expect(robots[0].x).toBeCloseTo(1)
    expect(robots[0].y).toBeCloseTo(10)
    expect(robots[0].battery).toBeCloseTo(85)
    expect(robots[0].status).toBe('EXECUTING') // status switches to the next frame at the midpoint
    expect(robots[0].name).toBe('Spark-1')
    expect(robots[0].color).toBe('#22d3ee')
    // before the midpoint the previous frame's status is shown
    const early = buildReplayRobots(data.robots, data.frames[0].robots, data.frames[1].robots, 0.25)
    expect(early[0].status).toBe('MOVING')
    expect(early[0].x).toBeCloseTo(0.5)
  })

  it('samples obstacles according to replay time', () => {
    expect(sampleReplay(data, 0).obstacles).toEqual([])
    expect(sampleReplay(data, 2).obstacles).toEqual([[4, 7]])
    expect(sampleReplay(data, 3.5).obstacles).toEqual([])
    const moving = sampleReplay(data, 1)
    expect(moving.robots[0].x).toBeCloseTo(1)
  })

  it('handles robots missing from a frame gracefully', () => {
    const robots = buildReplayRobots(data.robots, [], data.frames[1].robots, 0.5)
    expect(robots).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import { PITCH_LIMIT, applyLook, defaultWalkState, stepFirstPerson } from '../three/firstPerson'

const baseOpts = { speed: 2, width: 24, height: 14, isBlocked: (_cx: number, _cy: number) => false }

describe('first-person walkthrough controls', () => {
  it('starts near the south entrance facing the warehouse centre', () => {
    const s = defaultWalkState(24, 14)
    expect(s.x).toBe(0)
    expect(s.z).toBeCloseTo(14 / 2 - 1.1)
    expect(s.yaw).toBe(0)
    expect(s.pitch).toBe(0)
  })

  it('moves forward along -Z at yaw 0 and strafes right along +X', () => {
    const start = { x: 0, z: 4, yaw: 0, pitch: 0 }
    const fwd = stepFirstPerson(start, { forward: 1, strafe: 0 }, 0.5, baseOpts)
    expect(fwd.x).toBeCloseTo(0)
    expect(fwd.z).toBeCloseTo(3)
    const right = stepFirstPerson(start, { forward: 0, strafe: 1 }, 0.5, baseOpts)
    expect(right.x).toBeCloseTo(1)
    expect(right.z).toBeCloseTo(4)
  })

  it('rotates the walking direction with yaw', () => {
    const start = { x: 0, z: 0, yaw: -Math.PI / 2, pitch: 0 }
    const moved = stepFirstPerson(start, { forward: 1, strafe: 0 }, 0.5, baseOpts)
    expect(moved.x).toBeCloseTo(1)
    expect(moved.z).toBeCloseTo(0)
  })

  it('normalises diagonal movement so speed is not faster', () => {
    const start = { x: 0, z: 0, yaw: 0, pitch: 0 }
    const diag = stepFirstPerson(start, { forward: 1, strafe: 1 }, 0.5, baseOpts)
    expect(Math.hypot(diag.x - start.x, diag.z - start.z)).toBeCloseTo(1)
  })

  it('cannot walk through blocked cells but slides along free axes', () => {
    // block the cell directly ahead (x=0.5 world -> cell x=12, z=4.5 world -> cell y=11)
    const blocked = (cx: number, cy: number) => cx === 12 && cy === 11
    const opts = { ...baseOpts, isBlocked: blocked }
    const start = { x: 0.5, z: 5.0, yaw: 0, pitch: 0 } // cell (12, 12)
    // straight forward into blocked cell (12, 11) is refused
    const forward = stepFirstPerson(start, { forward: 1, strafe: 0 }, 0.5, opts)
    expect(forward.z).toBeGreaterThanOrEqual(4.75)
    // diagonal forward+right moves into a free neighbouring cell, never into the blocked one
    const slide = stepFirstPerson(start, { forward: 1, strafe: 1 }, 0.5, opts)
    expect(slide.x).toBeGreaterThan(start.x)
    const cellX = Math.round(slide.x + (24 - 1) / 2)
    const cellY = Math.round(slide.z + (14 - 1) / 2)
    expect(`${cellX},${cellY}`).not.toBe('12,11')
  })

  it('keeps the walker inside the warehouse floor bounds', () => {
    const opts = { ...baseOpts, speed: 20, isBlocked: () => false }
    let state = { x: 0, z: 0, yaw: -Math.PI / 2, pitch: 0 }
    for (let i = 0; i < 10; i++) state = stepFirstPerson(state, { forward: 1, strafe: 0 }, 0.5, opts)
    expect(state.x).toBeLessThanOrEqual(24 / 2 - 0.3)
    expect(state.x).toBeGreaterThan(9) // moved as far as the floor boundary allows, never past it
  })

  it('updates look direction with clamping on pitch', () => {
    const s = { x: 0, z: 0, yaw: 0, pitch: 0 }
    const turned = applyLook(s, 100, 0, 0.01)
    expect(turned.yaw).toBeCloseTo(-1)
    const up = applyLook(s, 0, -100000, 0.01)
    expect(up.pitch).toBeCloseTo(PITCH_LIMIT)
    const down = applyLook(s, 0, 100000, 0.01)
    expect(down.pitch).toBeCloseTo(-PITCH_LIMIT)
  })

  it('does nothing for zero input or zero dt', () => {
    const s = { x: 2, z: 2, yaw: 0.3, pitch: 0 }
    expect(stepFirstPerson(s, { forward: 0, strafe: 0 }, 0.2, baseOpts)).toBe(s)
    expect(stepFirstPerson(s, { forward: 1, strafe: 0 }, 0, baseOpts)).toBe(s)
  })
})

import { describe, expect, it } from 'vitest'
import { BEACON_COLORS, beaconPosition, deriveRobotVisuals, ringRadius } from '../three/robotVisuals'

describe('robot visual state mapping', () => {
  it('animates cleaning brushes and spray only from backend phases', () => {
    const moving = deriveRobotVisuals({ type: 'cleaning', status: 'MOVING', phase: 'to_pickup', task_id: 'T-1' })
    expect(moving.brushActive).toBe(true)
    expect(moving.unloading).toBe(false)
    expect(moving.carrying).toBe(false)

    const cleaning = deriveRobotVisuals({ type: 'cleaning', status: 'EXECUTING', phase: 'main_work', task_id: 'T-1' })
    expect(cleaning.unloading).toBe(true)
    expect(cleaning.brushActive).toBe(true)

    const idle = deriveRobotVisuals({ type: 'cleaning', status: 'IDLE', phase: null, task_id: null })
    expect(idle.brushActive).toBe(false)
    expect(idle.moving).toBe(false)
    expect(idle.beaconColor).toBe(BEACON_COLORS.idle)
  })

  it('shows parcel cargo only after pickup for picking/transport robots', () => {
    const loading = deriveRobotVisuals({ type: 'picking', status: 'EXECUTING', phase: 'pickup_dwell', task_id: 'T-2' })
    expect(loading.loading).toBe(true)
    expect(loading.carrying).toBe(false)

    const delivering = deriveRobotVisuals({ type: 'picking', status: 'MOVING', phase: 'to_destination', task_id: 'T-2' })
    expect(delivering.carrying).toBe(true)
    expect(delivering.loading).toBe(false)

    const unloading = deriveRobotVisuals({ type: 'transport', status: 'EXECUTING', phase: 'main_work', task_id: 'T-3' })
    expect(unloading.carrying).toBe(true)
    expect(unloading.unloading).toBe(true)

    const inspection = deriveRobotVisuals({ type: 'inspection', status: 'MOVING', phase: 'to_destination', task_id: 'T-4' })
    expect(inspection.carrying).toBe(false)
  })

  it('drives inspection scanning from movement/execution state', () => {
    const scanning = deriveRobotVisuals({ type: 'inspection', status: 'EXECUTING', phase: 'main_work', task_id: 'T-5' })
    expect(scanning.scanActive).toBe(true)
    const idle = deriveRobotVisuals({ type: 'inspection', status: 'IDLE', phase: null, task_id: null })
    expect(idle.scanActive).toBe(false)
  })

  it('indicates charging, warning, failure and movement through the beacon', () => {
    expect(deriveRobotVisuals({ type: 'picking', status: 'CHARGING', phase: 'charging', task_id: null })).toMatchObject({
      charging: true,
      beaconColor: BEACON_COLORS.charging,
      blink: true,
    })
    expect(deriveRobotVisuals({ type: 'picking', status: 'WAITING', phase: 'to_destination', task_id: 'T-9' })).toMatchObject({
      warning: true,
      beaconColor: BEACON_COLORS.warning,
      blink: true,
    })
    expect(deriveRobotVisuals({ type: 'picking', status: 'FAILED', phase: null, task_id: null })).toMatchObject({
      failed: true,
      dimmed: true,
      beaconColor: BEACON_COLORS.failed,
      blink: true,
    })
    expect(deriveRobotVisuals({ type: 'picking', status: 'MOVING', phase: 'to_pickup', task_id: 'T-9' })).toMatchObject({
      moving: true,
      beaconColor: BEACON_COLORS.moving,
      blink: false,
    })
  })

  it('provides per-type beacon positions and ring radii', () => {
    for (const type of ['cleaning', 'picking', 'transport', 'inspection']) {
      const pos = beaconPosition(type)
      expect(pos).toHaveLength(3)
      expect(pos[1]).toBeGreaterThan(0.2)
      expect(ringRadius(type)).toBeGreaterThan(0.35)
    }
    expect(ringRadius('transport')).toBeGreaterThan(ringRadius('inspection'))
    expect(beaconPosition('unknown')).toEqual([0, 0.35, 0])
  })
})

// Pure mapping from backend robot state to visual animation flags.
import type { Robot } from '../types'

export interface RobotVisualState {
  moving: boolean
  charging: boolean
  failed: boolean
  dimmed: boolean
  warning: boolean
  loading: boolean
  unloading: boolean
  carrying: boolean
  brushActive: boolean
  scanActive: boolean
  beaconColor: string
  blink: boolean
}

export const BEACON_COLORS = {
  failed: '#ef4444',
  charging: '#fbbf24',
  warning: '#f59e0b',
  moving: '#38bdf8',
  idle: '#475569',
} as const

export function deriveRobotVisuals(robot: Pick<Robot, 'type' | 'status' | 'phase' | 'task_id'>): RobotVisualState {
  const moving = robot.status === 'MOVING'
  const charging = robot.status === 'CHARGING'
  const failed = robot.status === 'FAILED' || robot.status === 'OFFLINE'
  const waiting = robot.status === 'WAITING'
  const executing = robot.status === 'EXECUTING'
  const loading = robot.phase === 'pickup_dwell'
  const unloading = robot.phase === 'main_work'
  const cargoType = robot.type === 'picking' || robot.type === 'transport'
  const carrying = cargoType && (robot.phase === 'to_destination' || robot.phase === 'main_work')
  const brushActive = robot.type === 'cleaning' && (moving || executing)
  const scanActive = robot.type === 'inspection' && (moving || executing)
  const warning = waiting || failed
  const beaconColor = failed
    ? BEACON_COLORS.failed
    : charging
      ? BEACON_COLORS.charging
      : waiting
        ? BEACON_COLORS.warning
        : moving
          ? BEACON_COLORS.moving
          : BEACON_COLORS.idle
  return {
    moving,
    charging,
    failed,
    dimmed: failed,
    warning,
    loading,
    unloading,
    carrying,
    brushActive,
    scanActive,
    beaconColor,
    blink: waiting || failed || charging,
  }
}

/** Beacon light position in robot-local space for each robot type. */
export function beaconPosition(type: string): [number, number, number] {
  switch (type) {
    case 'cleaning':
      return [0.17, 0.3, -0.13]
    case 'picking':
      return [0.15, 0.32, -0.06]
    case 'transport':
      return [0.22, 0.31, -0.3]
    case 'inspection':
      return [0.1, 0.4, -0.16]
    default:
      return [0, 0.35, 0]
  }
}

/** Ground footprint of the status ring per robot type. */
export function ringRadius(type: string): number {
  switch (type) {
    case 'transport':
      return 0.47
    case 'cleaning':
      return 0.42
    default:
      return 0.4
  }
}

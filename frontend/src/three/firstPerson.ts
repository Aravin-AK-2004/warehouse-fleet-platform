// Pure first-person walkthrough movement + collision logic (unit-testable).
export interface WalkState {
  x: number
  z: number
  yaw: number
  pitch: number
}

export interface WalkInput {
  /** -1 backward .. +1 forward */
  forward: number
  /** -1 left .. +1 right */
  strafe: number
}

export interface WalkOptions {
  speed: number
  width: number
  height: number
  /** Returns true when the grid cell is not walkable (shelf / obstacle / robot etc.). */
  isBlocked: (cx: number, cy: number) => boolean
  margin?: number
}

export const EYE_HEIGHT = 1.55
export const PITCH_LIMIT = 1.15

function worldToCell(x: number, z: number, width: number, height: number): [number, number] {
  return [Math.round(x + (width - 1) / 2), Math.round(z + (height - 1) / 2)]
}

function canStand(x: number, z: number, opts: WalkOptions): boolean {
  const halfW = opts.width / 2 - 0.3
  const halfH = opts.height / 2 - 0.3
  if (x < -halfW || x > halfW || z < -halfH || z > halfH) return false
  const [cx, cy] = worldToCell(x, z, opts.width, opts.height)
  if (cx < 0 || cy < 0 || cx >= opts.width || cy >= opts.height) return false
  return !opts.isBlocked(cx, cy)
}

/** Advance a first-person camera by dt seconds, sliding along blocked cells/obstacles. */
export function stepFirstPerson(state: WalkState, input: WalkInput, dt: number, opts: WalkOptions): WalkState {
  const len = Math.hypot(input.forward, input.strafe)
  if (len < 1e-6 || dt <= 0) return state
  const nf = input.forward / Math.max(1, len)
  const ns = input.strafe / Math.max(1, len)
  const sinY = Math.sin(state.yaw)
  const cosY = Math.cos(state.yaw)
  // forward vector for camera rotation.y = yaw is (-sin, -cos); right is (cos, -sin)
  const dx = (-sinY * nf + cosY * ns) * opts.speed * dt
  const dz = (-cosY * nf - sinY * ns) * opts.speed * dt
  let nx = state.x
  let nz = state.z
  if (canStand(state.x + dx, state.z + dz, opts)) {
    nx = state.x + dx
    nz = state.z + dz
  } else if (canStand(state.x + dx, state.z, opts)) {
    nx = state.x + dx
  } else if (canStand(state.x, state.z + dz, opts)) {
    nz = state.z + dz
  }
  return { ...state, x: nx, z: nz }
}

export function defaultWalkState(width: number, height: number): WalkState {
  return { x: 0, z: height / 2 - 1.1, yaw: 0, pitch: 0 }
}

/** Apply a pointer drag (pixels) to look direction. */
export function applyLook(state: WalkState, dx: number, dy: number, sensitivity = 0.0035): WalkState {
  const yaw = state.yaw - dx * sensitivity
  const pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, state.pitch - dy * sensitivity))
  return { ...state, yaw, pitch }
}

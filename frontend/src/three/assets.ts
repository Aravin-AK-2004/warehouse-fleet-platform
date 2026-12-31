// Shared geometries and cached materials (created once, reused across robots & scene objects).
import * as THREE from 'three'

export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 24),
  cylLow: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  sphere: new THREE.SphereGeometry(0.5, 20, 14),
  sphereLow: new THREE.SphereGeometry(0.5, 10, 8),
  cone: new THREE.ConeGeometry(0.5, 1, 20),
  plane: new THREE.PlaneGeometry(1, 1),
  ring: new THREE.RingGeometry(0.42, 0.5, 40),
}

export interface StdOptions {
  roughness?: number
  metalness?: number
  emissive?: string
  emissiveIntensity?: number
  transparent?: boolean
  opacity?: number
  flatShading?: boolean
  side?: THREE.Side
}

const stdCache = new Map<string, THREE.MeshStandardMaterial>()

/** Cached standard material. */
export function std(color: string, opts: StdOptions = {}): THREE.MeshStandardMaterial {
  const key = `std|${color}|${opts.roughness ?? 0.55}|${opts.metalness ?? 0.25}|${opts.emissive ?? ''}|${opts.emissiveIntensity ?? 0}|${!!opts.transparent}|${opts.opacity ?? 1}|${!!opts.flatShading}|${opts.side ?? ''}`
  const existing = stdCache.get(key)
  if (existing) return existing
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.55,
    metalness: opts.metalness ?? 0.25,
    emissive: opts.emissive ?? '#000000',
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    transparent: !!opts.transparent,
    opacity: opts.opacity ?? 1,
    flatShading: !!opts.flatShading,
  })
  if (opts.side !== undefined) material.side = opts.side
  stdCache.set(key, material)
  return material
}

export interface BasicOptions {
  transparent?: boolean
  opacity?: number
  side?: THREE.Side
  depthWrite?: boolean
  blending?: THREE.Blending
  toneMapped?: boolean
}

const basicCache = new Map<string, THREE.MeshBasicMaterial>()

/** Cached unlit material (used for LEDs, laser lines, glows). */
export function basic(color: string, opts: BasicOptions = {}): THREE.MeshBasicMaterial {
  const key = `basic|${color}|${!!opts.transparent}|${opts.opacity ?? 1}|${opts.side ?? ''}|${opts.depthWrite ?? true}|${opts.blending ?? ''}|${opts.toneMapped ?? true}`
  const existing = basicCache.get(key)
  if (existing) return existing
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: !!opts.transparent,
    opacity: opts.opacity ?? 1,
    depthWrite: opts.depthWrite ?? true,
  })
  if (opts.side !== undefined) material.side = opts.side
  if (opts.blending !== undefined) material.blending = opts.blending
  if (opts.toneMapped !== undefined) material.toneMapped = opts.toneMapped
  basicCache.set(key, material)
  return material
}

/** Shared robot material palette. */
export const MAT = {
  rubber: std('#0b0d10', { roughness: 0.95, metalness: 0.05 }),
  hub: std('#cbd5e1', { roughness: 0.35, metalness: 0.85 }),
  darkSteel: std('#252c36', { roughness: 0.55, metalness: 0.6 }),
  midSteel: std('#7b8794', { roughness: 0.45, metalness: 0.7 }),
  brushedSteel: std('#9aa6b4', { roughness: 0.32, metalness: 0.85 }),
  darkGloss: std('#141a22', { roughness: 0.22, metalness: 0.5 }),
  white: std('#e2e8f0', { roughness: 0.45, metalness: 0.15 }),
  glass: std('#0b1626', { roughness: 0.12, metalness: 0.55 }),
  bristle: std('#9aa8b8', { roughness: 0.95, metalness: 0.05 }),
  wood: std('#9a6b3d', { roughness: 0.88, metalness: 0.02 }),
  woodDark: std('#6f4a28', { roughness: 0.9, metalness: 0.02 }),
  cardboardA: std('#b07a45', { roughness: 0.92, metalness: 0.0 }),
  cardboardB: std('#c6925a', { roughness: 0.92, metalness: 0.0 }),
  tape: std('#d9bc86', { roughness: 0.75, metalness: 0.0 }),
  labelWhite: std('#f1f5f9', { roughness: 0.8, metalness: 0.0 }),
  crateBlue: std('#1e3a8a', { roughness: 0.6, metalness: 0.3 }),
  tankTeal: std('#0e7490', { roughness: 0.35, metalness: 0.25 }),
  hazardYellow: std('#eab308', { roughness: 0.5, metalness: 0.15, emissive: '#eab308', emissiveIntensity: 0.06 }),
  hazardBlack: std('#111827', { roughness: 0.6, metalness: 0.2 }),
  ledOff: basic('#1f2937', { toneMapped: false }),
  ledGreen: basic('#34d399', { toneMapped: false }),
  ledCyan: basic('#67e8f9', { toneMapped: false }),
  ledWhite: basic('#fef9c3', { toneMapped: false }),
  ledAmber: basic('#fbbf24', { toneMapped: false }),
  ledRed: basic('#f87171', { toneMapped: false }),
}

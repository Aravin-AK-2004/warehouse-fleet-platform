// Detailed, animated robot models driven exclusively by backend simulation state.
// All motion is derived from robot position/status/phase delivered over WebSocket.
import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import * as THREE from 'three'
import type { Robot } from '../types'
import { GEO, MAT, basic, std } from './assets'
import { beaconPosition, deriveRobotVisuals, ringRadius } from './robotVisuals'
import { toWorld } from './warehouseLayout'
import { STATUS_DOT } from '../ui'

export interface BodyRefs {
  wheels: [RefObject<THREE.Group>, RefObject<THREE.Group>, RefObject<THREE.Group>, RefObject<THREE.Group>]
  brushes: [RefObject<THREE.Group>, RefObject<THREE.Group>, RefObject<THREE.Group>]
  armYaw: RefObject<THREE.Group>
  armFore: RefObject<THREE.Group>
  cargo: RefObject<THREE.Group>
  head: RefObject<THREE.Group>
  rotor: RefObject<THREE.Group>
}

interface ModelProps {
  color: string
  visuals: ReturnType<typeof deriveRobotVisuals>
  refs: BodyRefs
}

function lerpAngle(current: number, target: number, t: number): number {
  let diff = target - current
  while (diff > Math.PI) diff -= Math.PI * 2
  while (diff < -Math.PI) diff += Math.PI * 2
  return current + diff * t
}

// ------------------------------------------------------------------ shared wheel
function Wheel({
  innerRef,
  x,
  z,
  radius = 0.085,
  width = 0.055,
}: {
  innerRef: RefObject<THREE.Group>
  x: number
  z: number
  radius?: number
  width?: number
}) {
  return (
    <group ref={innerRef} position={[x, radius, z]}>
      <mesh geometry={GEO.cyl} material={MAT.rubber} scale={[radius * 2, width, radius * 2]} rotation-z={Math.PI / 2} castShadow />
      <mesh geometry={GEO.cyl} material={MAT.hub} scale={[radius * 0.95, width + 0.016, radius * 0.95]} rotation-z={Math.PI / 2} />
      <mesh geometry={GEO.cyl} material={MAT.darkSteel} scale={[radius * 0.38, width + 0.026, radius * 0.38]} rotation-z={Math.PI / 2} />
    </group>
  )
}

// ------------------------------------------------------------------ A. Cleaning robot
function CleaningModel({ color, refs }: ModelProps) {
  const body = std(color, { roughness: 0.3, metalness: 0.5, emissive: color, emissiveIntensity: 0.07 })
  return (
    <group>
      <mesh geometry={GEO.cyl} material={MAT.rubber} position={[0, 0.055, 0]} scale={[0.64, 0.055, 0.64]} castShadow receiveShadow />
      <mesh geometry={GEO.cyl} material={body} position={[0, 0.12, 0]} scale={[0.6, 0.09, 0.6]} castShadow />
      <mesh geometry={GEO.cyl} material={MAT.darkSteel} position={[0, 0.172, 0]} scale={[0.54, 0.035, 0.54]} />
      <mesh geometry={GEO.sphere} material={MAT.darkGloss} position={[0, 0.18, 0]} scale={[0.4, 0.17, 0.4]} castShadow />
      {/* glowing LED ring around dome base */}
      <mesh position={[0, 0.19, 0]} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.225, 0.014, 8, 40]} />
        <primitive object={basic(color, { toneMapped: false })} attach="material" />
      </mesh>
      {/* front bumper, sensor bar, headlights */}
      <mesh geometry={GEO.box} material={MAT.rubber} position={[0, 0.085, 0.285]} scale={[0.34, 0.06, 0.045]} />
      <mesh geometry={GEO.box} material={MAT.darkGloss} position={[0, 0.15, 0.27]} scale={[0.2, 0.035, 0.03]} />
      <mesh geometry={GEO.sphere} material={MAT.ledWhite} position={[-0.12, 0.115, 0.295]} scale={[0.05, 0.032, 0.02]} />
      <mesh geometry={GEO.sphere} material={MAT.ledWhite} position={[0.12, 0.115, 0.295]} scale={[0.05, 0.032, 0.02]} />
      {/* clean-water tank module */}
      <mesh geometry={GEO.box} material={MAT.tankTeal} position={[0, 0.225, -0.19]} scale={[0.26, 0.085, 0.12]} castShadow />
      <mesh geometry={GEO.box} material={MAT.darkSteel} position={[0, 0.275, -0.19]} scale={[0.2, 0.015, 0.08]} />
      {/* rotating side brushes */}
      <group ref={refs.brushes[0]} position={[-0.235, 0.05, 0.14]}>
        <mesh geometry={GEO.cyl} material={MAT.bristle} scale={[0.2, 0.04, 0.2]} />
        <mesh geometry={GEO.cyl} material={MAT.darkSteel} scale={[0.1, 0.045, 0.1]} position={[0, 0.012, 0]} />
      </group>
      <group ref={refs.brushes[1]} position={[0.235, 0.05, 0.14]}>
        <mesh geometry={GEO.cyl} material={MAT.bristle} scale={[0.2, 0.04, 0.2]} />
        <mesh geometry={GEO.cyl} material={MAT.darkSteel} scale={[0.1, 0.045, 0.1]} position={[0, 0.012, 0]} />
      </group>
      {/* under-body scrub disc */}
      <group ref={refs.brushes[2]} position={[0, 0.03, 0.02]}>
        <mesh geometry={GEO.cyl} material={MAT.bristle} scale={[0.3, 0.03, 0.3]} />
      </group>
    </group>
  )
}

// ------------------------------------------------------------------ B. Picking robot
function PickingModel({ color, visuals, refs }: ModelProps) {
  const body = std(color, { roughness: 0.32, metalness: 0.5, emissive: color, emissiveIntensity: 0.06 })
  return (
    <group>
      <mesh geometry={GEO.box} material={MAT.rubber} position={[0, 0.085, 0]} scale={[0.42, 0.07, 0.48]} />
      <mesh geometry={GEO.box} material={body} position={[0, 0.17, 0]} scale={[0.4, 0.14, 0.44]} castShadow />
      <mesh geometry={GEO.box} material={MAT.darkSteel} position={[0, 0.25, 0]} scale={[0.36, 0.03, 0.4]} />
      <Wheel innerRef={refs.wheels[0]} x={-0.212} z={-0.15} />
      <Wheel innerRef={refs.wheels[1]} x={0.212} z={-0.15} />
      <Wheel innerRef={refs.wheels[2]} x={-0.212} z={0.15} />
      <Wheel innerRef={refs.wheels[3]} x={0.212} z={0.15} />
      {/* front lidar puck */}
      <mesh geometry={GEO.cyl} material={MAT.darkGloss} position={[0, 0.285, 0.13]} scale={[0.11, 0.05, 0.11]} />
      <mesh geometry={GEO.cyl} material={MAT.ledCyan} position={[0, 0.314, 0.13]} scale={[0.075, 0.012, 0.075]} />
      {/* open parcel compartment */}
      <group position={[0, 0.268, -0.13]}>
        <mesh geometry={GEO.box} material={MAT.crateBlue} scale={[0.28, 0.018, 0.22]} />
        <mesh geometry={GEO.box} material={MAT.crateBlue} position={[-0.13, 0.065, 0]} scale={[0.02, 0.115, 0.22]} />
        <mesh geometry={GEO.box} material={MAT.crateBlue} position={[0.13, 0.065, 0]} scale={[0.02, 0.115, 0.22]} />
        <mesh geometry={GEO.box} material={MAT.crateBlue} position={[0, 0.065, -0.1]} scale={[0.24, 0.115, 0.02]} />
        <mesh geometry={GEO.box} material={MAT.crateBlue} position={[0, 0.065, 0.1]} scale={[0.24, 0.115, 0.02]} />
      </group>
      {/* parcel carried after pickup */}
      {(visuals.carrying || visuals.unloading) && (
        <group ref={refs.cargo} position={[0, 0.305, -0.13]}>
          <mesh geometry={GEO.box} material={MAT.cardboardB} scale={[0.2, 0.13, 0.17]} castShadow />
          <mesh geometry={GEO.box} material={MAT.tape} position={[0, 0.07, 0]} scale={[0.205, 0.01, 0.045]} />
          <mesh geometry={GEO.box} material={MAT.labelWhite} position={[0.04, 0.068, 0.04]} scale={[0.07, 0.01, 0.05]} />
        </group>
      )}
      {/* articulated picking arm */}
      <mesh geometry={GEO.cyl} material={MAT.darkSteel} position={[-0.11, 0.28, -0.03]} scale={[0.11, 0.05, 0.11]} />
      <group ref={refs.armYaw} position={[-0.11, 0.3, -0.03]}>
        <mesh geometry={GEO.box} material={MAT.midSteel} position={[0, 0, 0.13]} scale={[0.05, 0.05, 0.26]} castShadow />
        <group ref={refs.armFore} position={[0, 0, 0.26]}>
          <mesh geometry={GEO.box} material={MAT.midSteel} position={[0, -0.1, 0]} scale={[0.045, 0.2, 0.045]} castShadow />
          <mesh geometry={GEO.box} material={MAT.darkSteel} position={[0, -0.2, 0]} scale={[0.07, 0.025, 0.035]} />
          <mesh geometry={GEO.box} material={MAT.darkGloss} position={[-0.036, -0.225, 0]} scale={[0.016, 0.05, 0.03]} />
          <mesh geometry={GEO.box} material={MAT.darkGloss} position={[0.036, -0.225, 0]} scale={[0.016, 0.05, 0.03]} />
        </group>
      </group>
      {/* front status light strip & headlights */}
      <mesh geometry={GEO.box} material={basic(color, { toneMapped: false })} position={[0, 0.235, 0.216]} scale={[0.2, 0.018, 0.012]} />
      <mesh geometry={GEO.sphere} material={MAT.ledWhite} position={[-0.12, 0.15, 0.225]} scale={[0.045, 0.035, 0.02]} />
      <mesh geometry={GEO.sphere} material={MAT.ledWhite} position={[0.12, 0.15, 0.225]} scale={[0.045, 0.035, 0.02]} />
    </group>
  )
}

// ------------------------------------------------------------------ C. Transport robot
function TransportModel({ color, visuals, refs }: ModelProps) {
  const body = std(color, { roughness: 0.38, metalness: 0.45, emissive: color, emissiveIntensity: 0.06 })
  const loaded = visuals.carrying || visuals.unloading
  return (
    <group>
      <mesh geometry={GEO.box} material={MAT.darkSteel} position={[0, 0.16, 0]} scale={[0.54, 0.12, 0.72]} castShadow />
      <mesh geometry={GEO.box} material={body} position={[-0.28, 0.17, 0]} scale={[0.02, 0.09, 0.64]} castShadow />
      <mesh geometry={GEO.box} material={body} position={[0.28, 0.17, 0]} scale={[0.02, 0.09, 0.64]} castShadow />
      <mesh geometry={GEO.box} material={MAT.rubber} position={[0, 0.11, -0.36]} scale={[0.58, 0.07, 0.06]} />
      <mesh geometry={GEO.box} material={MAT.rubber} position={[0, 0.11, 0.36]} scale={[0.58, 0.07, 0.06]} />
      <mesh geometry={GEO.box} material={MAT.midSteel} position={[0, 0.24, 0]} scale={[0.54, 0.03, 0.68]} />
      {/* conveyor rollers */}
      {[-0.25, -0.15, -0.05, 0.05, 0.15, 0.25].map((z, i) => (
        <mesh key={i} geometry={GEO.cylLow} material={MAT.brushedSteel} position={[0, 0.262, z]} scale={[0.05, 0.48, 0.05]} rotation-z={Math.PI / 2} />
      ))}
      <Wheel innerRef={refs.wheels[0]} x={-0.29} z={-0.24} radius={0.105} width={0.07} />
      <Wheel innerRef={refs.wheels[1]} x={0.29} z={-0.24} radius={0.105} width={0.07} />
      <Wheel innerRef={refs.wheels[2]} x={-0.29} z={0.24} radius={0.105} width={0.07} />
      <Wheel innerRef={refs.wheels[3]} x={0.29} z={0.24} radius={0.105} width={0.07} />
      {/* front sensor bar & headlights */}
      <mesh geometry={GEO.box} material={MAT.darkGloss} position={[0, 0.16, 0.366]} scale={[0.3, 0.035, 0.025]} />
      <mesh geometry={GEO.sphere} material={MAT.ledWhite} position={[-0.19, 0.205, 0.368]} scale={[0.06, 0.045, 0.02]} />
      <mesh geometry={GEO.sphere} material={MAT.ledWhite} position={[0.19, 0.205, 0.368]} scale={[0.06, 0.045, 0.02]} />
      {/* rear load indicator LEDs */}
      {[-0.1, 0, 0.1].map((x, i) => (
        <mesh key={i} geometry={GEO.box} material={loaded ? MAT.ledCyan : MAT.ledOff} position={[x, 0.215, -0.372]} scale={[0.075, 0.022, 0.012]} />
      ))}
      {/* pallet + cartons carried after pickup */}
      {loaded && (
        <group ref={refs.cargo} position={[0, 0.305, 0]}>
          <mesh geometry={GEO.box} material={MAT.wood} scale={[0.42, 0.055, 0.54]} castShadow />
          <mesh geometry={GEO.box} material={MAT.woodDark} position={[0, -0.012, -0.21]} scale={[0.42, 0.03, 0.07]} />
          <mesh geometry={GEO.box} material={MAT.woodDark} position={[0, -0.012, 0]} scale={[0.42, 0.03, 0.07]} />
          <mesh geometry={GEO.box} material={MAT.woodDark} position={[0, -0.012, 0.21]} scale={[0.42, 0.03, 0.07]} />
          <mesh geometry={GEO.box} material={MAT.cardboardA} position={[-0.01, 0.1375, 0.01]} scale={[0.34, 0.22, 0.4]} castShadow />
          <mesh geometry={GEO.box} material={MAT.cardboardB} position={[0.02, 0.3375, -0.02]} scale={[0.24, 0.18, 0.26]} castShadow />
          <mesh geometry={GEO.box} material={MAT.tape} position={[-0.01, 0.2515, 0.01]} scale={[0.345, 0.01, 0.06]} />
          <mesh geometry={GEO.box} material={MAT.tape} position={[0.02, 0.4315, -0.02]} scale={[0.245, 0.01, 0.05]} />
        </group>
      )}
    </group>
  )
}

// ------------------------------------------------------------------ D. Inspection robot
function InspectionModel({ color, visuals, refs }: ModelProps) {
  const body = std(color, { roughness: 0.32, metalness: 0.5, emissive: color, emissiveIntensity: 0.07 })
  return (
    <group>
      <mesh geometry={GEO.box} material={MAT.rubber} position={[0, 0.075, 0]} scale={[0.36, 0.06, 0.48]} />
      <mesh geometry={GEO.box} material={body} position={[0, 0.16, 0]} scale={[0.34, 0.13, 0.46]} castShadow />
      <mesh geometry={GEO.box} material={MAT.darkSteel} position={[0, 0.226, 0]} scale={[0.3, 0.025, 0.4]} />
      <Wheel innerRef={refs.wheels[0]} x={-0.19} z={-0.16} radius={0.075} width={0.05} />
      <Wheel innerRef={refs.wheels[1]} x={0.19} z={-0.16} radius={0.075} width={0.05} />
      <Wheel innerRef={refs.wheels[2]} x={-0.19} z={0.16} radius={0.075} width={0.05} />
      <Wheel innerRef={refs.wheels[3]} x={0.19} z={0.16} radius={0.075} width={0.05} />
      {/* front bumper & headlights */}
      <mesh geometry={GEO.box} material={MAT.rubber} position={[0, 0.1, 0.245]} scale={[0.3, 0.045, 0.035]} />
      <mesh geometry={GEO.sphere} material={MAT.ledCyan} position={[-0.1, 0.14, 0.235]} scale={[0.045, 0.03, 0.02]} />
      <mesh geometry={GEO.sphere} material={MAT.ledCyan} position={[0.1, 0.14, 0.235]} scale={[0.045, 0.03, 0.02]} />
      {/* side status strips */}
      <mesh geometry={GEO.box} material={basic(color, { toneMapped: false })} position={[-0.172, 0.17, 0]} scale={[0.006, 0.025, 0.3]} />
      <mesh geometry={GEO.box} material={basic(color, { toneMapped: false })} position={[0.172, 0.17, 0]} scale={[0.006, 0.025, 0.3]} />
      {/* camera mast */}
      <mesh geometry={GEO.cyl} material={MAT.darkSteel} position={[0, 0.245, -0.1]} scale={[0.1, 0.04, 0.1]} />
      <mesh geometry={GEO.cyl} material={MAT.brushedSteel} position={[0, 0.47, -0.1]} scale={[0.06, 0.46, 0.06]} castShadow />
      {/* panning camera head + spinning lidar + scan cone */}
      <group ref={refs.head} position={[0, 0.73, -0.1]}>
        <mesh geometry={GEO.box} material={MAT.darkGloss} scale={[0.16, 0.1, 0.17]} castShadow />
        <mesh geometry={GEO.cyl} material={MAT.darkSteel} position={[0, -0.005, 0.11]} scale={[0.09, 0.06, 0.09]} rotation-x={Math.PI / 2} />
        <mesh geometry={GEO.cyl} material={basic('#67e8f9', { toneMapped: false })} position={[0, -0.005, 0.143]} scale={[0.07, 0.02, 0.07]} rotation-x={Math.PI / 2} />
        <mesh geometry={GEO.box} material={MAT.midSteel} position={[-0.1, 0, 0]} scale={[0.035, 0.06, 0.08]} />
        <mesh geometry={GEO.box} material={MAT.midSteel} position={[0.1, 0, 0]} scale={[0.035, 0.06, 0.08]} />
        <group ref={refs.rotor} position={[0, 0.075, 0]}>
          <mesh geometry={GEO.cyl} material={MAT.brushedSteel} scale={[0.09, 0.035, 0.09]} />
          <mesh geometry={GEO.box} material={MAT.darkSteel} position={[0, 0.02, 0.02]} scale={[0.02, 0.012, 0.09]} />
        </group>
        {visuals.scanActive ? <ScanCone /> : null}
      </group>
      {/* antenna */}
      <mesh geometry={GEO.cyl} material={MAT.darkSteel} position={[0.1, 0.3, -0.16]} scale={[0.014, 0.16, 0.014]} />
    </group>
  )
}

// ------------------------------------------------------------------ effects
function ScanCone() {
  const mesh = useRef<THREE.Mesh>(null)
  const geometry = useMemo(() => new THREE.ConeGeometry(0.22, 0.6, 18, 1, true), [])
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#67e8f9',
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  )
  useEffect(
    () => () => {
      geometry.dispose()
      material.dispose()
    },
    [geometry, material],
  )
  useFrame((state) => {
    if (!mesh.current) return
    const s = 1 + 0.08 * Math.sin(state.clock.elapsedTime * 8)
    mesh.current.scale.set(s, 1, s)
  })
  return <mesh ref={mesh} geometry={geometry} material={material} position={[0, -0.02, 0.44]} rotation-x={-Math.PI / 2} />
}

function CleaningSpray({ color = '#67e8f9' }: { color?: string }) {
  const mats = useMemo(
    () =>
      [0, 1].map(
        () =>
          new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity: 0.18,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
          }),
      ),
    [color],
  )
  useEffect(() => () => mats.forEach((m) => m.dispose()), [mats])
  useFrame((state) => {
    const opacity = 0.1 + 0.09 * (0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 9))
    mats.forEach((m) => {
      m.opacity = opacity
    })
  })
  return (
    <group>
      {[-1, 1].map((side, i) => (
        <mesh key={side} position={[side * 0.13, 0.16, 0.34]} rotation-x={2.0}>
          <coneGeometry args={[0.085, 0.34, 12, 1, true]} />
          <primitive object={mats[i]} attach="material" />
        </mesh>
      ))}
    </group>
  )
}

function ChargingEffect({ color = '#fbbf24' }: { color?: string }) {
  const r0 = useRef<THREE.Mesh>(null)
  const r1 = useRef<THREE.Mesh>(null)
  const orb = useRef<THREE.Mesh>(null)
  const beamMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    [color],
  )
  const ringMats = useMemo(
    () => [0, 1].map(() => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide })),
    [color],
  )
  useEffect(
    () => () => {
      beamMat.dispose()
      ringMats.forEach((m) => m.dispose())
    },
    [beamMat, ringMats],
  )
  useFrame((state) => {
    const t = state.clock.elapsedTime
    const rings = [r0.current, r1.current]
    rings.forEach((ring, i) => {
      if (!ring) return
      const p = (t * 0.85 + i * 0.5) % 1
      ring.position.y = 0.08 + p * 0.95
      const s = 1.15 - p * 0.65
      ring.scale.set(s, s, s)
      ringMats[i].opacity = 0.65 * (1 - p)
    })
    if (orb.current) orb.current.position.y = 0.58 + Math.sin(t * 3) * 0.12
  })
  return (
    <group>
      <mesh position={[0, 0.9, 0]}>
        <cylinderGeometry args={[0.03, 0.12, 1.6, 12, 1, true]} />
        <primitive object={beamMat} attach="material" />
      </mesh>
      <mesh ref={r0} rotation-x={-Math.PI / 2} position={[0, 0.08, 0]}>
        <ringGeometry args={[0.3, 0.4, 36]} />
        <primitive object={ringMats[0]} attach="material" />
      </mesh>
      <mesh ref={r1} rotation-x={-Math.PI / 2} position={[0, 0.08, 0]}>
        <ringGeometry args={[0.3, 0.4, 36]} />
        <primitive object={ringMats[1]} attach="material" />
      </mesh>
      <mesh ref={orb} geometry={GEO.sphereLow} material={basic(color, { transparent: true, opacity: 0.85, toneMapped: false })} position={[0, 0.58, 0]} scale={[0.09, 0.09, 0.09]} />
    </group>
  )
}

// ------------------------------------------------------------------ robot tag sprite (canvas texture)
function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function RobotTag({ robot, selected, y }: { robot: Robot; selected: boolean; y: number }) {
  const { canvas, texture } = useMemo(() => {
    const c = document.createElement('canvas')
    c.width = 256
    c.height = 64
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.minFilter = THREE.LinearFilter
    tex.generateMipmaps = false
    return { canvas: c, texture: tex }
  }, [])
  const battery = Math.round(robot.battery)
  const statusColor = STATUS_DOT[robot.status] ?? '#38bdf8'
  useEffect(() => {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, 256, 64)
    ctx.fillStyle = selected ? 'rgba(56,189,248,0.96)' : 'rgba(7,12,22,0.84)'
    roundRect(ctx, 4, 8, 248, 48, 14)
    ctx.fill()
    ctx.lineWidth = 4
    ctx.strokeStyle = selected ? '#e0f2fe' : 'rgba(255,255,255,0.24)'
    roundRect(ctx, 4, 8, 248, 48, 14)
    ctx.stroke()
    ctx.fillStyle = selected ? '#0b1220' : statusColor
    ctx.beginPath()
    ctx.arc(32, 32, 9, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = selected ? '#08111d' : '#e2e8f0'
    ctx.font = '700 26px "Helvetica Neue", Arial, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(`${robot.id} · ${battery}%`, 50, 33)
    texture.needsUpdate = true
  }, [canvas, texture, robot.id, battery, robot.status, selected, statusColor])
  useEffect(() => () => texture.dispose(), [texture])
  return (
    <sprite position={[0, y, 0]} scale={selected ? [1.0, 0.25, 1] : [0.86, 0.215, 1]} renderOrder={20}>
      <spriteMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </sprite>
  )
}

const TAG_Y: Record<string, number> = { cleaning: 0.78, picking: 0.98, transport: 1.08, inspection: 1.2 }

// ------------------------------------------------------------------ robot mesh
export interface RobotMeshProps {
  robot: Robot
  width: number
  height: number
  selected: boolean
  onSelect: (id: string) => void
}

export const RobotMesh = memo(function RobotMesh({ robot, width, height, selected, onSelect }: RobotMeshProps) {
  const group = useRef<THREE.Group>(null)
  const ring = useRef<THREE.Mesh>(null)
  const beacon = useRef<THREE.Mesh>(null)
  const heading = useRef(0)
  const spin = useRef(0)
  const wheels0 = useRef<THREE.Group>(null)
  const wheels1 = useRef<THREE.Group>(null)
  const wheels2 = useRef<THREE.Group>(null)
  const wheels3 = useRef<THREE.Group>(null)
  const brush0 = useRef<THREE.Group>(null)
  const brush1 = useRef<THREE.Group>(null)
  const brush2 = useRef<THREE.Group>(null)
  const armYaw = useRef<THREE.Group>(null)
  const armFore = useRef<THREE.Group>(null)
  const cargo = useRef<THREE.Group>(null)
  const head = useRef<THREE.Group>(null)
  const rotor = useRef<THREE.Group>(null)
  const refs: BodyRefs = {
    wheels: [wheels0, wheels1, wheels2, wheels3],
    brushes: [brush0, brush1, brush2],
    armYaw,
    armFore,
    cargo,
    head,
    rotor,
  }

  const [wx, wz] = toWorld(robot.x, robot.y, width, height)
  const targetVec = useMemo(() => new THREE.Vector3(wx, 0, wz), [wx, wz])
  const visuals = deriveRobotVisuals(robot)
  const nextCell = robot.target_cell ?? robot.path[0] ?? null
  const desiredYaw = useMemo(() => {
    if (!nextCell) return null
    const [nx, nz] = toWorld(nextCell[0], nextCell[1], width, height)
    if (Math.abs(nx - wx) < 1e-3 && Math.abs(nz - wz) < 1e-3) return null
    return Math.atan2(nx - wx, nz - wz)
  }, [nextCell, wx, wz, width, height])

  const cargoBaseY = robot.type === 'transport' ? 0.305 : 0.305
  const r = ringRadius(robot.type)
  const beaconPos = beaconPosition(robot.type)

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const t = state.clock.elapsedTime
    const g = group.current
    if (!g) return
    g.position.lerp(targetVec, Math.min(1, delta * 16))
    if (desiredYaw !== null && (visuals.moving || robot.status === 'WAITING')) {
      heading.current = lerpAngle(heading.current, desiredYaw, Math.min(1, delta * 8))
      g.rotation.y = heading.current
    }
    // ---- wheel rotation proportional to actual robot speed
    if (visuals.moving) spin.current += robot.speed * 6.4 * dt
    for (const w of refs.wheels) if (w.current) w.current.rotation.x = spin.current
    // ---- cleaning brushes
    refs.brushes.forEach((b, i) => {
      if (b.current && visuals.brushActive) b.current.rotation.y += dt * (i === 0 ? 9 : i === 1 ? -9 : 5)
    })
    // ---- picking arm pose targets
    if (armYaw.current && armFore.current) {
      let targetYaw = -0.5
      let targetFore = 1.15
      if (visuals.loading) {
        targetYaw = 0.12 + Math.sin(t * 5) * 0.3
        targetFore = -0.5 + Math.sin(t * 5 + 1) * 0.22
      } else if (visuals.unloading) {
        targetYaw = -0.32 + Math.sin(t * 4) * 0.28
        targetFore = -0.2 + Math.sin(t * 4) * 0.28
      } else if (visuals.carrying) {
        targetYaw = -0.5
        targetFore = 1.2
      }
      const k = Math.min(1, dt * 6)
      armYaw.current.rotation.y += (targetYaw - armYaw.current.rotation.y) * k
      armFore.current.rotation.x += (targetFore - armFore.current.rotation.x) * k
    }
    // ---- inspection head sweep + lidar rotor
    if (head.current) {
      const targetHead = visuals.scanActive ? Math.sin(t * 1.8) * 0.75 : 0
      head.current.rotation.y += (targetHead - head.current.rotation.y) * Math.min(1, dt * 5)
    }
    if (rotor.current) rotor.current.rotation.y += dt * (visuals.scanActive ? 7 : 2)
    // ---- cargo unloading bob
    if (cargo.current) {
      const bob = visuals.unloading ? Math.max(0, Math.sin(t * 5)) * 0.035 : 0
      cargo.current.position.y = cargoBaseY + bob
    }
    // ---- status ring & selection ring pulse
    if (ring.current) {
      const pulsing = robot.status === 'CHARGING' || robot.status === 'WAITING' || robot.status === 'FAILED'
      const scale = pulsing ? 1 + 0.16 * Math.sin(t * 6) : selected ? 1.06 + 0.05 * Math.sin(t * 4) : 1
      ring.current.scale.setScalar(scale)
    }
    // ---- warning / status beacon blink
    if (beacon.current) {
      const s = visuals.blink ? (Math.sin(t * 11) > 0 ? 1.35 : 0.35) : 0.85
      beacon.current.scale.setScalar(0.075 * s)
    }
  })

  const ringColor = STATUS_DOT[robot.status] ?? '#38bdf8'
  const tagY = TAG_Y[robot.type] ?? 1.0

  return (
    <group
      ref={group}
      position={[wx, 0, wz]}
      onClick={(e) => {
        e.stopPropagation()
        onSelect(robot.id)
      }}
      onPointerOver={(e) => {
        e.stopPropagation()
        document.body.style.cursor = 'pointer'
      }}
      onPointerOut={() => {
        document.body.style.cursor = 'auto'
      }}
    >
      {/* soft contact shadow blob */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.014, 0]}>
        <circleGeometry args={[r * 0.95, 28]} />
        <meshBasicMaterial color="#000000" transparent opacity={0.32} depthWrite={false} />
      </mesh>
      {/* status ring */}
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.03, 0]}>
        <ringGeometry args={[r - 0.055, r, 40]} />
        <meshBasicMaterial color={ringColor} transparent opacity={0.92} side={THREE.DoubleSide} />
      </mesh>
      {selected ? (
        <>
          <mesh rotation-x={-Math.PI / 2} position={[0, 0.036, 0]}>
            <ringGeometry args={[r + 0.09, r + 0.17, 48]} />
            <meshBasicMaterial color="#7dd3fc" transparent opacity={0.95} side={THREE.DoubleSide} />
          </mesh>
          <mesh position={[0, 0.95, 0]}>
            <cylinderGeometry args={[0.012, 0.02, 1.9, 8, 1, true]} />
            <meshBasicMaterial color="#7dd3fc" transparent opacity={0.28} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        </>
      ) : null}
      {visuals.charging ? <ChargingEffect /> : null}
      {robot.type === 'cleaning' && visuals.unloading ? <CleaningSpray color={robot.color} /> : null}

      {robot.type === 'cleaning' ? (
        <CleaningModel color={robot.color} visuals={visuals} refs={refs} />
      ) : robot.type === 'picking' ? (
        <PickingModel color={robot.color} visuals={visuals} refs={refs} />
      ) : robot.type === 'transport' ? (
        <TransportModel color={robot.color} visuals={visuals} refs={refs} />
      ) : (
        <InspectionModel color={robot.color} visuals={visuals} refs={refs} />
      )}

      {/* status / warning beacon */}
      <mesh ref={beacon} geometry={GEO.sphereLow} material={basic(visuals.beaconColor, { toneMapped: false })} position={beaconPos} scale={[0.075, 0.075, 0.075]} />
      <RobotTag robot={robot} selected={selected} y={tagY} />
    </group>
  )
})

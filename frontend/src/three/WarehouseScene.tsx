// Interactive 3D smart-warehouse digital twin rendered with React Three Fiber + Drei.
// The visualization layer only consumes backend state snapshots; all visual geometry
// (racks, obstacles, stations, markings) is derived from the backend warehouse grid.
import { Environment, Lightformer, Line, OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { Cell, Location, Robot, Warehouse } from '../types'
import { STATION_COLORS, STATUS_DOT } from '../ui'
import { GEO, MAT, std } from './assets'
import { EYE_HEIGHT, applyLook, defaultWalkState, stepFirstPerson } from './firstPerson'
import { RobotMesh } from './robotModels'
import {
  BUILDING,
  RACK,
  buildBuildingLayout,
  buildRackLayout,
  buildZoneLayout,
  obstacleCells,
  toWorld,
} from './warehouseLayout'
import type { BoxInstance, SignSpec } from './warehouseLayout'
import { arrowTexture, concreteTexture, floorTextTexture, hazardTexture, labelTexture, slatTexture } from './textures'

export type CameraMode = 'perspective' | 'top' | 'first'

interface SceneProps {
  warehouse: Warehouse
  robots: Robot[]
  obstacles: Cell[]
  selectedRobotId: string | null
  selectedZoneId: string | null
  onSelectRobot: (id: string | null) => void
  onSelectZone: (id: string | null) => void
  cameraMode: CameraMode
  cameraResetToken: number
}

// ------------------------------------------------------------------ instanced helper
interface InstancedBoxesProps {
  items: BoxInstance[]
  color?: string
  roughness?: number
  metalness?: number
  emissive?: string
  emissiveIntensity?: number
  castShadow?: boolean
  receiveShadow?: boolean
  transparent?: boolean
  opacity?: number
}

/** Renders any number of unit boxes as a single InstancedMesh (shared geometry/material). */
function InstancedBoxes({
  items,
  color = '#ffffff',
  roughness = 0.75,
  metalness = 0.2,
  emissive,
  emissiveIntensity = 0,
  castShadow = true,
  receiveShadow = false,
  transparent = false,
  opacity = 1,
}: InstancedBoxesProps) {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const hasInstanceColors = useMemo(() => items.some((i) => i.color), [items])
  useLayoutEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    const tmpColor = new THREE.Color()
    items.forEach((it, i) => {
      dummy.position.set(it.position[0], it.position[1], it.position[2])
      dummy.rotation.set(it.rotationX ?? 0, it.rotationY ?? 0, it.rotationZ ?? 0)
      dummy.scale.set(it.scale[0], it.scale[1], it.scale[2])
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
      if (it.color) mesh.setColorAt(i, tmpColor.set(it.color))
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [items])
  if (items.length === 0) return null
  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, items.length]} castShadow={castShadow} receiveShadow={receiveShadow} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        color={hasInstanceColors ? '#ffffff' : color}
        roughness={roughness}
        metalness={metalness}
        emissive={emissive ?? '#000000'}
        emissiveIntensity={emissiveIntensity}
        transparent={transparent}
        opacity={opacity}
      />
    </instancedMesh>
  )
}

// ------------------------------------------------------------------ building shell
const BuildingShell = memo(function BuildingShell({ warehouse, showOverhead }: { warehouse: Warehouse; showOverhead: boolean }) {
  const building = useMemo(() => buildBuildingLayout(warehouse), [warehouse])
  const textures = useMemo(() => {
    const base = concreteTexture()
    const floor = base.clone()
    floor.needsUpdate = true
    floor.repeat.set(warehouse.width / 4, warehouse.height / 4)
    const apron = base.clone()
    apron.needsUpdate = true
    apron.repeat.set((warehouse.width + 2.6) / 4, (warehouse.height + 2.6) / 4)
    return { floor, apron }
  }, [warehouse.width, warehouse.height])
  useEffect(() => () => {
    textures.floor.dispose()
    textures.apron.dispose()
  }, [textures])

  const gridGeometry = useMemo(() => {
    const pts: number[] = []
    const { width, height } = warehouse
    for (let x = 0; x <= width; x++) {
      const wx = x - width / 2
      pts.push(wx, 0.015, -height / 2, wx, 0.015, height / 2)
    }
    for (let y = 0; y <= height; y++) {
      const wz = y - height / 2
      pts.push(-width / 2, 0.015, wz, width / 2, 0.015, wz)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
    return g
  }, [warehouse])
  useEffect(() => () => gridGeometry.dispose(), [gridGeometry])

  const apronW = warehouse.width + 2 * BUILDING.wallOffset + 0.5
  const apronH = warehouse.height + 2 * BUILDING.wallOffset + 0.5

  return (
    <group>
      {/* dark concrete apron under the building */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.014, 0]} receiveShadow>
        <planeGeometry args={[apronW, apronH]} />
        <meshStandardMaterial map={textures.apron} color="#9aa0a8" roughness={0.95} metalness={0.04} />
      </mesh>
      {/* main concrete warehouse floor */}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[warehouse.width, warehouse.height]} />
        <meshStandardMaterial map={textures.floor} color="#d6dae0" roughness={0.9} metalness={0.05} />
      </mesh>
      {/* navigation grid lines */}
      <lineSegments geometry={gridGeometry}>
        <lineBasicMaterial color="#9db2cf" transparent opacity={0.14} depthWrite={false} />
      </lineSegments>

      {/* walls, wainscot, hazard band and trim */}
      <InstancedBoxes items={building.walls} roughness={0.82} metalness={0.18} castShadow={false} receiveShadow />
      {/* structural steel pillars */}
      <InstancedBoxes items={building.pillars} roughness={0.45} metalness={0.55} />

      {/* underside of the roof (visible only from inside; back-face culled from aerial views) */}
      <mesh rotation-x={Math.PI / 2} position={[0, building.bounds.roofY, 0]}>
        <planeGeometry args={[apronW, apronH]} />
        <meshStandardMaterial color="#1a222d" roughness={0.95} metalness={0.05} />
      </mesh>

      {showOverhead ? (
        <>
          <InstancedBoxes items={building.trusses} roughness={0.45} metalness={0.55} castShadow={false} />
          <InstancedBoxes items={building.purlins} roughness={0.5} metalness={0.5} castShadow={false} />
          <InstancedBoxes items={building.ceilingHousings} roughness={0.6} metalness={0.4} castShadow={false} />
          <InstancedBoxes items={building.ceilingLights} color="#fff7e0" emissive="#fff0cc" emissiveIntensity={2.4} roughness={0.4} metalness={0.0} castShadow={false} />
        </>
      ) : null}
    </group>
  )
})

// ------------------------------------------------------------------ storage racks
const StorageRacks = memo(function StorageRacks({ warehouse }: { warehouse: Warehouse }) {
  const racks = useMemo(() => buildRackLayout(warehouse), [warehouse])
  return (
    <group>
      <InstancedBoxes items={racks.uprights} color={RACK.uprightColor} roughness={0.5} metalness={0.45} />
      <InstancedBoxes items={racks.beams} color={RACK.beamColor} roughness={0.48} metalness={0.45} />
      <InstancedBoxes items={racks.decks} color={RACK.deckColor} roughness={0.72} metalness={0.35} receiveShadow />
      <InstancedBoxes items={racks.pallets} roughness={0.9} metalness={0.02} />
      <InstancedBoxes items={racks.packages} roughness={0.92} metalness={0.0} />
    </group>
  )
})

// ------------------------------------------------------------------ signage & decals
function SignBoard({ spec, onSelectZone }: { spec: SignSpec; onSelectZone: (id: string | null) => void }) {
  const texture = useMemo(
    () => labelTexture(spec.text, { style: spec.style, accent: spec.accent, subtitle: spec.subtitle }),
    [spec.text, spec.style, spec.accent, spec.subtitle],
  )
  const material = useMemo(() => new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, fog: true }), [texture])
  useEffect(() => () => material.dispose(), [material])
  const [x, y, z] = spec.position
  const nx = Math.sin(spec.rotationY)
  const nz = Math.cos(spec.rotationY)
  const dirX = Math.cos(spec.rotationY)
  const dirZ = -Math.sin(spec.rotationY)
  const clickable = Boolean(spec.zoneId)
  const handlers = clickable
    ? {
        onClick: (e: any) => {
          e.stopPropagation()
          onSelectZone(spec.zoneId ?? null)
        },
        onPointerOver: (e: any) => {
          e.stopPropagation()
          document.body.style.cursor = 'pointer'
        },
        onPointerOut: () => {
          document.body.style.cursor = 'auto'
        },
      }
    : {}
  const rodTop = BUILDING.trussTopY
  const rodBottom = y + spec.height / 2
  const rodLen = Math.max(0.05, rodTop - rodBottom)
  const rodOffset = spec.width / 2 - 0.16

  return (
    <group>
      {/* frame / backing */}
      <mesh position={[x, y, z]} rotation-y={spec.rotationY}>
        <boxGeometry args={[spec.width + 0.06, spec.height + 0.06, 0.05]} />
        <primitive object={std('#0a0f18', { roughness: 0.5, metalness: 0.5 })} attach="material" />
      </mesh>
      {/* front face */}
      <mesh position={[x + nx * 0.032, y, z + nz * 0.032]} rotation-y={spec.rotationY} {...handlers}>
        <planeGeometry args={[spec.width, spec.height]} />
        <primitive object={material} attach="material" />
      </mesh>
      {spec.doubleSided ? (
        <mesh position={[x - nx * 0.032, y, z - nz * 0.032]} rotation-y={spec.rotationY + Math.PI} {...handlers}>
          <planeGeometry args={[spec.width, spec.height]} />
          <primitive object={material} attach="material" />
        </mesh>
      ) : null}
      {spec.doubleSided ? (
        <>
          {[-1, 1].map((side) => (
            <mesh
              key={side}
              position={[x + side * rodOffset * dirX, rodBottom + rodLen / 2, z + side * rodOffset * dirZ]}
              geometry={GEO.cylLow}
              material={MAT.darkSteel}
              scale={[0.024, rodLen, 0.024]}
            />
          ))}
        </>
      ) : null}
    </group>
  )
}

// ------------------------------------------------------------------ stations, zones, markings, docks, exits
interface StationsProps {
  warehouse: Warehouse
  selectedZoneId: string | null
  onSelectZone: (id: string | null) => void
}

function ZoneSelectionRing({ position }: { position: [number, number] }) {
  const ring = useRef<THREE.Mesh>(null)
  useFrame((state) => {
    if (!ring.current) return
    const s = 1.08 + 0.08 * Math.sin(state.clock.elapsedTime * 4)
    ring.current.scale.set(s, s, s)
    ring.current.rotation.z = state.clock.elapsedTime * 0.5
  })
  return (
    <mesh ref={ring} rotation-x={-Math.PI / 2} position={[position[0], 0.048, position[1]]}>
      <ringGeometry args={[0.62, 0.72, 40, 1, 0, Math.PI * 1.65]} />
      <meshBasicMaterial color="#7dd3fc" transparent opacity={0.9} side={THREE.DoubleSide} />
    </mesh>
  )
}

const StationsAndZones = memo(function StationsAndZones({ warehouse, selectedZoneId, onSelectZone }: StationsProps) {
  const zones = useMemo(() => buildZoneLayout(warehouse), [warehouse])
  const stations = useMemo(() => warehouse.locations.filter((l) => l.kind !== 'obstacle'), [warehouse.locations])
  const stationByCell = useMemo(() => {
    const m = new Map<string, Location>()
    stations.forEach((l) => m.set(`${l.x},${l.y}`, l))
    return m
  }, [stations])
  const selectedLoc = selectedZoneId ? stations.find((l) => l.id === selectedZoneId) : undefined

  const arrowMat = useMemo(() => {
    const tex = arrowTexture('#eab308')
    const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, opacity: 0.78, roughness: 0.85, metalness: 0.05, depthWrite: false })
    return mat
  }, [])
  const hazardMat = useMemo(() => {
    const tex = hazardTexture()
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, metalness: 0.25 })
    return mat
  }, [])
  const slatMat = useMemo(() => {
    const tex = slatTexture()
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.4, color: '#ffffff' })
    return mat
  }, [])
  const decalMaterials = useMemo(() => {
    const m = new Map<string, THREE.MeshBasicMaterial>()
    for (const d of zones.floorDecals) {
      m.set(d.id, new THREE.MeshBasicMaterial({ map: floorTextTexture(d.text, d.color), transparent: true, opacity: 0.88, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 }))
    }
    return m
  }, [zones.floorDecals])
  useEffect(
    () => () => {
      arrowMat.dispose()
      hazardMat.dispose()
      slatMat.dispose()
      decalMaterials.forEach((m) => m.dispose())
    },
    [arrowMat, hazardMat, slatMat, decalMaterials],
  )

  return (
    <group>
      {/* station floor tiles + selection ring */}
      {stations.map((loc) => {
        const [wx, wz] = toWorld(loc.x, loc.y, warehouse.width, warehouse.height)
        const color = STATION_COLORS[loc.kind] ?? '#38bdf8'
        const selected = loc.id === selectedZoneId
        return (
          <group key={loc.id} position={[wx, 0, wz]}>
            <mesh
              rotation-x={-Math.PI / 2}
              position={[0, 0.024, 0]}
              onClick={(e) => {
                e.stopPropagation()
                onSelectZone(loc.id)
              }}
              onPointerOver={(e) => {
                e.stopPropagation()
                document.body.style.cursor = 'pointer'
              }}
              onPointerOut={() => {
                document.body.style.cursor = 'auto'
              }}
            >
              <planeGeometry args={[0.92, 0.92]} />
              <meshStandardMaterial color={color} emissive={color} emissiveIntensity={selected ? 0.85 : 0.38} transparent opacity={selected ? 0.55 : 0.36} roughness={0.8} metalness={0.1} />
            </mesh>
            {/* corner beacon post */}
            <mesh geometry={GEO.cylLow} material={std('#1f2937', { roughness: 0.5, metalness: 0.5 })} position={[-0.34, 0.08, -0.34]} scale={[0.06, 0.16, 0.06]} castShadow />
            <mesh geometry={GEO.sphereLow} material={std(color, { emissive: color, emissiveIntensity: 1.8, roughness: 0.4, metalness: 0.1 })} position={[-0.34, 0.2, -0.34]} scale={[0.085, 0.085, 0.085]} />
            {selected ? <ZoneSelectionRing position={[0, 0]} /> : null}
          </group>
        )
      })}

      {/* floor code decals */}
      {zones.floorDecals.map((d) => (
        <mesh
          key={d.id}
          position={[d.position[0], d.position[1], d.position[2]]}
          rotation-x={-Math.PI / 2}
          onClick={(e) => {
            e.stopPropagation()
            if (d.zoneId) onSelectZone(d.zoneId)
          }}
        >
          <planeGeometry args={[d.size[0], d.size[1]]} />
          <primitive object={decalMaterials.get(d.id)!} attach="material" />
        </mesh>
      ))}

      {/* painted floor arrows */}
      {zones.arrows.map((a, i) => (
        <mesh key={`arrow-${i}`} position={[a.position[0], a.position[1], a.position[2]]} rotation={[-Math.PI / 2, 0, a.rotationZ]}>
          <planeGeometry args={[0.56, 0.56]} />
          <primitive object={arrowMat} attach="material" />
        </mesh>
      ))}
      {/* painted safety lines + bollards */}
      <InstancedBoxes items={zones.safetyLines} roughness={0.85} metalness={0.05} castShadow={false} />
      <InstancedBoxes items={zones.bollards} roughness={0.5} metalness={0.3} />

      {/* hanging & wall signage */}
      {zones.signs.map((spec) => (
        <SignBoard key={spec.id} spec={spec} onSelectZone={onSelectZone} />
      ))}

      {/* loading / unloading dock doors */}
      {zones.dockDoors.map((door) => (
        <group key={door.zoneId} position={door.position} rotation-y={door.rotationY}>
          {/* roll-up slatted door */}
          <mesh position={[0, 0, 0]} castShadow receiveShadow>
            <boxGeometry args={[door.width, door.height, 0.06]} />
            <primitive object={slatMat} attach="material" />
          </mesh>
          {/* hazard frame posts + header */}
          {[-1, 1].map((side) => (
            <mesh key={side} position={[side * (door.width / 2 + 0.09), 0.08, 0.03]} castShadow>
              <boxGeometry args={[0.14, door.height + 0.28, 0.14]} />
              <primitive object={hazardMat} attach="material" />
            </mesh>
          ))}
          <mesh position={[0, door.height / 2 + 0.16, 0.03]} castShadow>
            <boxGeometry args={[door.width + 0.44, 0.2, 0.16]} />
            <primitive object={hazardMat} attach="material" />
          </mesh>
          {/* rubber dock bumpers */}
          {[-0.6, 0.6].map((x) => (
            <mesh key={x} position={[x, -door.height / 2 + 0.22, 0.07]} geometry={GEO.box} material={MAT.rubber} scale={[0.16, 0.34, 0.14]} />
          ))}
          {/* amber dock status lamp */}
          <mesh geometry={GEO.sphereLow} material={std('#fbbf24', { emissive: '#fbbf24', emissiveIntensity: 2.2 })} position={[door.width / 2 + 0.09, door.height / 2 + 0.34, 0.09]} scale={[0.1, 0.1, 0.1]} />
        </group>
      ))}

      {/* emergency exit doors */}
      {zones.exits.map((exit, i) => (
        <group key={`exit-${i}`} position={exit.position} rotation-y={exit.rotationY}>
          <mesh position={[0, 0, 0]} castShadow>
            <boxGeometry args={[1.0, 2.1, 0.07]} />
            <meshStandardMaterial color="#14532d" roughness={0.5} metalness={0.35} />
          </mesh>
          {[-1, 1].map((side) => (
            <mesh key={side} position={[side * 0.55, 0.1, 0.02]} geometry={GEO.box} material={MAT.midSteel} scale={[0.08, 2.24, 0.12]} />
          ))}
          <mesh position={[0, 2.22, 0.02]} geometry={GEO.box} material={MAT.midSteel} scale={[1.2, 0.1, 0.12]} />
          {/* push bar */}
          <mesh position={[0, 0.02, 0.07]} rotation-z={Math.PI / 2} geometry={GEO.cylLow} material={MAT.brushedSteel} scale={[0.07, 0.86, 0.07]} />
          {/* green exit lamp */}
          <mesh geometry={GEO.box} material={std('#22c55e', { emissive: '#22c55e', emissiveIntensity: 2.4 })} position={[0, 2.36, 0.06]} scale={[0.5, 0.09, 0.05]} />
        </group>
      ))}
    </group>
  )
})

// ------------------------------------------------------------------ static & dynamic obstacles
const StaticObstacles = memo(function StaticObstacles({ warehouse }: { warehouse: Warehouse }) {
  const cells = useMemo(() => obstacleCells(warehouse), [warehouse])
  return (
    <group>
      {cells.map(([cx, cy]) => {
        const [wx, wz] = toWorld(cx, cy, warehouse.width, warehouse.height)
        return (
          <group key={`static-${cx}-${cy}`} position={[wx, 0, wz]}>
            <mesh geometry={GEO.box} material={std('#2b333f', { roughness: 0.8, metalness: 0.25 })} position={[0, 0.04, 0]} scale={[0.84, 0.08, 0.84]} receiveShadow />
            {/* painted yellow/black hazard corners */}
            {[-1, 1].map((sx) =>
              [-1, 1].map((sz) => (
                <mesh key={`${sx}${sz}`} geometry={GEO.box} material={MAT.hazardYellow} position={[sx * 0.38, 0.085, sz * 0.38]} scale={[0.1, 0.012, 0.1]} />
              )),
            )}
            {/* stacked pallet & crates */}
            <mesh geometry={GEO.box} material={MAT.wood} position={[0, 0.13, 0]} scale={[0.68, 0.07, 0.68]} castShadow />
            <mesh geometry={GEO.box} material={MAT.cardboardA} position={[-0.03, 0.38, 0.02]} scale={[0.54, 0.44, 0.54]} castShadow />
            <mesh geometry={GEO.box} material={MAT.tape} position={[-0.03, 0.605, 0.02]} scale={[0.55, 0.012, 0.08]} />
            <mesh geometry={GEO.box} material={MAT.cardboardB} position={[0.04, 0.72, -0.03]} scale={[0.34, 0.22, 0.32]} castShadow />
            {/* traffic cones */}
            {[
              [-0.3, 0.28],
              [0.3, -0.3],
            ].map(([x, z], i) => (
              <group key={i} position={[x, 0, z]}>
                <mesh geometry={GEO.box} material={MAT.hazardBlack} position={[0, 0.025, 0]} scale={[0.2, 0.05, 0.2]} />
                <mesh geometry={GEO.cone} material={std('#f97316', { roughness: 0.6, metalness: 0.1, emissive: '#f97316', emissiveIntensity: 0.08 })} position={[0, 0.2, 0]} scale={[0.22, 0.32, 0.22]} castShadow />
                <mesh geometry={GEO.cyl} material={MAT.white} position={[0, 0.2, 0]} scale={[0.11, 0.05, 0.11]} />
              </group>
            ))}
          </group>
        )
      })}
    </group>
  )
})

function DynamicObstacleMarker({ wx, wz, hazardMat }: { wx: number; wz: number; hazardMat: THREE.MeshStandardMaterial }) {
  const lamp = useRef<THREE.Mesh>(null)
  useFrame((state) => {
    if (!lamp.current) return
    const s = 0.11 + 0.035 * Math.sin(state.clock.elapsedTime * 7)
    lamp.current.scale.set(s, s, s)
  })
  return (
    <group position={[wx, 0, wz]}>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.026, 0]}>
        <ringGeometry args={[0.44, 0.52, 32]} />
        <meshBasicMaterial color="#ef4444" transparent opacity={0.55} side={THREE.DoubleSide} />
      </mesh>
      {/* hazard-striped base plate */}
      <mesh position={[0, 0.035, 0]} receiveShadow>
        <boxGeometry args={[0.84, 0.07, 0.84]} />
        <primitive object={hazardMat} attach="material" />
      </mesh>
      {/* barrier board */}
      <group position={[0, 0.34, 0]} rotation-y={Math.PI / 4}>
        <mesh castShadow>
          <boxGeometry args={[0.76, 0.34, 0.07]} />
          <primitive object={hazardMat} attach="material" />
        </mesh>
        {[-0.31, 0.31].map((x) => (
          <mesh key={x} position={[x, -0.12, 0]} geometry={GEO.box} material={MAT.darkSteel} scale={[0.05, 0.4, 0.05]} castShadow />
        ))}
      </group>
      {/* flashing warning lamp */}
      <mesh ref={lamp} geometry={GEO.sphereLow} material={std('#f87171', { emissive: '#ef4444', emissiveIntensity: 2.4 })} position={[0, 0.56, 0]} scale={[0.11, 0.11, 0.11]} />
    </group>
  )
}

function DynamicObstacles({ warehouse, obstacles }: { warehouse: Warehouse; obstacles: Cell[] }) {
  const hazardMat = useMemo(() => new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.6, metalness: 0.25 }), [])
  useEffect(() => () => hazardMat.dispose(), [hazardMat])
  return (
    <group>
      {obstacles.map(([cx, cy]) => {
        const [wx, wz] = toWorld(cx, cy, warehouse.width, warehouse.height)
        return <DynamicObstacleMarker key={`dyn-${cx}-${cy}`} wx={wx} wz={wz} hazardMat={hazardMat} />
      })}
    </group>
  )
}

// ------------------------------------------------------------------ navigation path lines
function RobotPathLine({ robot, width, height, selected }: { robot: Robot; width: number; height: number; selected?: boolean }) {
  const points = useMemo(() => {
    const pts: [number, number, number][] = []
    const [sx, sz] = toWorld(robot.x, robot.y, width, height)
    pts.push([sx, 0.075, sz])
    if (robot.target_cell) {
      const [tx, tz] = toWorld(robot.target_cell[0], robot.target_cell[1], width, height)
      pts.push([tx, 0.075, tz])
    }
    for (const c of robot.path) {
      const [cx, cz] = toWorld(c[0], c[1], width, height)
      const last = pts[pts.length - 1]
      if (!last || Math.abs(last[0] - cx) > 1e-3 || Math.abs(last[2] - cz) > 1e-3) pts.push([cx, 0.075, cz])
    }
    return pts
  }, [robot.x, robot.y, robot.target_cell, robot.path, width, height])

  if (points.length < 2) return null
  const chargingTrip = robot.phase === 'charging' || robot.phase === 'leaving_charger'
  const color = chargingTrip ? '#facc15' : selected ? '#e0f2fe' : robot.color
  const waiting = robot.status === 'WAITING'
  const goal = points[points.length - 1]
  return (
    <>
      <Line
        points={points}
        color={color}
        lineWidth={selected ? 3.6 : waiting ? 2.5 : 2}
        dashed={waiting}
        dashSize={0.22}
        gapSize={0.14}
        transparent
        opacity={selected ? 1 : waiting ? 0.95 : 0.8}
      />
      {selected ? (
        <group position={[goal[0], 0, goal[2]]}>
          <mesh rotation-x={-Math.PI / 2} position={[0, 0.055, 0]}>
            <ringGeometry args={[0.28, 0.4, 32]} />
            <meshBasicMaterial color="#7dd3fc" transparent opacity={0.95} side={THREE.DoubleSide} />
          </mesh>
          <mesh rotation-x={-Math.PI / 2} position={[0, 0.05, 0]}>
            <circleGeometry args={[0.14, 24]} />
            <meshBasicMaterial color="#e0f2fe" transparent opacity={0.9} side={THREE.DoubleSide} />
          </mesh>
        </group>
      ) : null}
    </>
  )
}

// ------------------------------------------------------------------ first-person walkthrough camera
interface FirstPersonProps {
  width: number
  height: number
  warehouse: Warehouse
  obstacles: Cell[]
  resetToken: number
}

function FirstPersonRig({ width, height, warehouse, obstacles, resetToken }: FirstPersonProps) {
  const { camera, gl } = useThree()
  const walk = useRef(defaultWalkState(width, height))
  const keys = useRef<Set<string>>(new Set())
  const dragging = useRef(false)
  const lastPointer = useRef({ x: 0, y: 0 })
  const obstaclesRef = useRef(obstacles)
  obstaclesRef.current = obstacles

  const isBlocked = useCallback(
    (cx: number, cy: number): boolean => {
      if (cx < 0 || cy < 0 || cx >= width || cy >= height) return true
      const kind = warehouse.cells[cy]?.[cx]
      if (kind === 'shelf' || kind === 'obstacle') return true
      return obstaclesRef.current.some(([ox, oy]) => ox === cx && oy === cy)
    },
    [warehouse.cells, width, height],
  )

  useEffect(() => {
    walk.current = defaultWalkState(width, height)
    camera.position.set(walk.current.x, EYE_HEIGHT, walk.current.z)
    camera.rotation.order = 'YXZ'
    camera.rotation.set(walk.current.pitch, walk.current.yaw, 0)
  }, [resetToken, width, height, camera])

  useEffect(() => {
    const keySet = keys.current
    const onKeyDown = (e: KeyboardEvent) => {
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
        if (e.code.startsWith('Arrow')) e.preventDefault()
        keySet.add(e.code)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      keySet.delete(e.code)
    }
    const onBlur = () => keySet.clear()
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      keySet.clear()
    }
  }, [])

  useEffect(() => {
    const dom = gl.domElement
    const prevTouch = dom.style.touchAction
    dom.style.touchAction = 'none'
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      dragging.current = true
      lastPointer.current = { x: e.clientX, y: e.clientY }
      try {
        dom.setPointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
    }
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging.current) return
      const dx = e.clientX - lastPointer.current.x
      const dy = e.clientY - lastPointer.current.y
      lastPointer.current = { x: e.clientX, y: e.clientY }
      walk.current = applyLook(walk.current, dx, dy)
    }
    const onPointerUp = (e: PointerEvent) => {
      dragging.current = false
      try {
        dom.releasePointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
    }
    dom.addEventListener('pointerdown', onPointerDown)
    dom.addEventListener('pointermove', onPointerMove)
    dom.addEventListener('pointerup', onPointerUp)
    dom.addEventListener('pointercancel', onPointerUp)
    return () => {
      dom.removeEventListener('pointerdown', onPointerDown)
      dom.removeEventListener('pointermove', onPointerMove)
      dom.removeEventListener('pointerup', onPointerUp)
      dom.removeEventListener('pointercancel', onPointerUp)
      dom.style.touchAction = prevTouch
      dragging.current = false
    }
  }, [gl])

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1)
    const k = keys.current
    const forward = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0)
    const strafe = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0)
    const sprint = k.has('ShiftLeft') || k.has('ShiftRight')
    if (forward !== 0 || strafe !== 0) {
      walk.current = stepFirstPerson(walk.current, { forward, strafe }, dt, {
        speed: sprint ? 2.9 : 1.55,
        width,
        height,
        isBlocked,
      })
    }
    camera.position.set(walk.current.x, EYE_HEIGHT, walk.current.z)
    camera.rotation.order = 'YXZ'
    camera.rotation.set(walk.current.pitch, walk.current.yaw, 0)
  })

  return null
}

// ------------------------------------------------------------------ orbit camera
interface CameraRigProps {
  mode: CameraMode
  resetToken: number
  width: number
  height: number
  warehouse: Warehouse
  obstacles: Cell[]
}

function OrbitRig({ mode, resetToken }: { mode: 'perspective' | 'top'; resetToken: number }) {
  const controls = useRef<any>(null)
  const { camera } = useThree()
  useEffect(() => {
    if (mode === 'top') {
      camera.position.set(0, 26, 0.02)
    } else {
      camera.position.set(12.5, 10.5, 14.5)
    }
    const perspective = camera as THREE.PerspectiveCamera
    if ('fov' in perspective) {
      perspective.fov = 45
      perspective.updateProjectionMatrix()
    }
    camera.lookAt(0, 0.2, 0)
    camera.updateProjectionMatrix()
    if (controls.current) {
      controls.current.target.set(0, 0, 0)
      controls.current.update()
    }
  }, [mode, resetToken, camera])
  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      enablePan
      minDistance={3.5}
      maxDistance={mode === 'top' ? 58 : 48}
      maxPolarAngle={Math.PI / 2.02}
      target={[0, 0, 0]}
      mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }}
    />
  )
}

function CameraRig({ mode, resetToken, width, height, warehouse, obstacles }: CameraRigProps) {
  if (mode === 'first') {
    return <FirstPersonRig width={width} height={height} warehouse={warehouse} obstacles={obstacles} resetToken={resetToken} />
  }
  return <OrbitRig mode={mode} resetToken={resetToken} />
}

// ------------------------------------------------------------------ scene root
export default function WarehouseScene({
  warehouse,
  robots,
  obstacles,
  selectedRobotId,
  selectedZoneId,
  onSelectRobot,
  onSelectZone,
  cameraMode,
  cameraResetToken,
}: SceneProps) {
  const selectRobotRef = useRef(onSelectRobot)
  selectRobotRef.current = onSelectRobot
  const selectZoneRef = useRef(onSelectZone)
  selectZoneRef.current = onSelectZone
  const handleSelectRobot = useCallback((id: string | null) => {
    selectRobotRef.current(id)
    selectZoneRef.current(null)
  }, [])
  const handleSelectZone = useCallback((id: string | null) => {
    selectZoneRef.current(id)
    selectRobotRef.current(null)
  }, [])

  const showOverhead = cameraMode !== 'top'

  return (
    <Canvas
      shadows
      dpr={[1, 1.75]}
      camera={{ position: [12.5, 10.5, 14.5], fov: 45, near: 0.1, far: 180 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        gl.toneMappingExposure = 1.12
      }}
      onPointerMissed={() => handleSelectRobot(null)}
      className="rounded-xl"
    >
      <color attach="background" args={['#060b13']} />
      <fog attach="fog" args={['#060b13', 46, 100]} />

      {/* procedural environment reflections */}
      <Environment resolution={128} frames={1} background={false}>
        <Lightformer form="rect" intensity={1.3} position={[0, 10, 0]} rotation-x={Math.PI / 2} scale={[18, 13, 1]} color="#e8f0ff" />
        <Lightformer form="rect" intensity={0.5} position={[-14, 6, 0]} rotation-y={Math.PI / 2} scale={[13, 5, 1]} color="#9db8dc" />
        <Lightformer form="rect" intensity={0.5} position={[14, 6, 0]} rotation-y={-Math.PI / 2} scale={[13, 5, 1]} color="#cfd9e8" />
        <Lightformer form="rect" intensity={0.35} position={[0, 6, -12]} scale={[15, 5, 1]} color="#b9c9de" />
      </Environment>

      {/* industrial lighting */}
      <hemisphereLight args={['#d3e0f4', '#2a303a', 0.72]} />
      <directionalLight
        position={[11, 21, 10]}
        intensity={1.7}
        color="#fff4e2"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-17}
        shadow-camera-right={17}
        shadow-camera-top={13}
        shadow-camera-bottom={-13}
        shadow-camera-near={1}
        shadow-camera-far={50}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-13, 12, -11]} intensity={0.48} color="#8fb3e0" />
      <pointLight position={[0, 3.4, 0]} intensity={0.5} distance={30} decay={1.4} color="#fff1d6" />

      <CameraRig
        mode={cameraMode}
        resetToken={cameraResetToken}
        width={warehouse.width}
        height={warehouse.height}
        warehouse={warehouse}
        obstacles={obstacles}
      />
      <BuildingShell warehouse={warehouse} showOverhead={showOverhead} />
      <StorageRacks warehouse={warehouse} />
      <StationsAndZones warehouse={warehouse} selectedZoneId={selectedZoneId} onSelectZone={handleSelectZone} />
      <StaticObstacles warehouse={warehouse} />
      <DynamicObstacles warehouse={warehouse} obstacles={obstacles} />

      {robots.map((r) => (
        <RobotMesh
          key={r.id}
          robot={r}
          width={warehouse.width}
          height={warehouse.height}
          selected={r.id === selectedRobotId}
          onSelect={handleSelectRobot}
        />
      ))}
      {robots.map((r) => (
        <RobotPathLine key={`path-${r.id}`} robot={r} width={warehouse.width} height={warehouse.height} selected={r.id === selectedRobotId} />
      ))}
    </Canvas>
  )
}

// Pure layout builders that translate the backend warehouse grid into 3D scene specs.
// Everything is deterministic and derived from `warehouse.cells` / `warehouse.locations`,
// so visual obstacles always match the backend collision grid.
import type { Cell, Location, Warehouse } from '../types'

export type Vec3 = [number, number, number]

/** Map grid cell coordinates (x right, y down) to centred 3D world coordinates. */
export function toWorld(cx: number, cy: number, width: number, height: number): [number, number] {
  return [cx - (width - 1) / 2, cy - (height - 1) / 2]
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface BoxInstance {
  position: Vec3
  scale: Vec3
  color?: string
  rotationX?: number
  rotationY?: number
  rotationZ?: number
}

// ------------------------------------------------------------------ rack constants
export const RACK = {
  uprightHeight: 2.24,
  uprightSize: 0.055,
  cornerX: 0.43,
  cornerZ: 0.4,
  beamSizeX: 0.9,
  beamHeight: 0.06,
  beamDepth: 0.045,
  beamLevels: [0.295, 0.995, 1.695], // beam centre y (deck sits on top of the beam)
  deckLevels: [0.34, 1.04, 1.74],
  deckThickness: 0.03,
  deckSizeX: 0.86,
  deckSizeZ: 0.78,
  palletHeight: 0.06,
  slotOffsets: [-0.21, 0.21],
  uprightColor: '#f97316',
  beamColor: '#2563eb',
  deckColor: '#5b6675',
  palletColors: ['#8b5e34', '#9a6b3d', '#7f5630'],
  packageColors: ['#b07a45', '#c08a52', '#9c6b3b', '#a97b4f', '#c9a06a', '#b07a45', '#c08a52', '#3b6ea5', '#d4d4d8'],
} as const

export interface RackLayout {
  uprights: BoxInstance[]
  beams: BoxInstance[]
  decks: BoxInstance[]
  pallets: BoxInstance[]
  packages: BoxInstance[]
}

export function shelfCells(warehouse: Warehouse): Cell[] {
  const out: Cell[] = []
  warehouse.cells.forEach((row, y) =>
    row.forEach((kind, x) => {
      if (kind === 'shelf') out.push([x, y])
    }),
  )
  return out
}

export function obstacleCells(warehouse: Warehouse): Cell[] {
  const out: Cell[] = []
  warehouse.cells.forEach((row, y) =>
    row.forEach((kind, x) => {
      if (kind === 'obstacle') out.push([x, y])
    }),
  )
  return out
}

/** Build multi-level industrial racking, pallets and packages for every shelf cell. */
export function buildRackLayout(warehouse: Warehouse): RackLayout {
  const { width, height } = warehouse
  const layout: RackLayout = { uprights: [], beams: [], decks: [], pallets: [], packages: [] }

  for (const [cx, cy] of shelfCells(warehouse)) {
    const [wx, wz] = toWorld(cx, cy, width, height)
    const rng = mulberry32((cx * 73856093) ^ (cy * 19349663) ^ 0x51ed270b)

    // 1) uprights (four orange posts per bay)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        layout.uprights.push({
          position: [wx + sx * RACK.cornerX, RACK.uprightHeight / 2, wz + sz * RACK.cornerZ],
          scale: [RACK.uprightSize, RACK.uprightHeight, RACK.uprightSize],
          color: RACK.uprightColor,
        })
      }
    }

    for (let level = 0; level < RACK.deckLevels.length; level++) {
      const deckY = RACK.deckLevels[level]
      const beamY = RACK.beamLevels[level]
      // 2) blue beams across the front and back of the bay
      for (const sz of [-1, 1]) {
        layout.beams.push({
          position: [wx, beamY, wz + sz * RACK.cornerZ],
          scale: [RACK.beamSizeX, RACK.beamHeight, RACK.beamDepth],
          color: RACK.beamColor,
        })
      }
      // small side ties (blue) connecting front/back posts at each level
      for (const sx of [-1, 1]) {
        layout.beams.push({
          position: [wx + sx * RACK.cornerX, beamY, wz],
          scale: [RACK.beamDepth, RACK.beamHeight, RACK.deckSizeZ],
          color: RACK.beamColor,
        })
      }
      // 3) steel deck panel
      layout.decks.push({
        position: [wx, deckY, wz],
        scale: [RACK.deckSizeX, RACK.deckThickness, RACK.deckSizeZ],
        color: RACK.deckColor,
      })

      const deckTop = deckY + RACK.deckThickness / 2
      const maxBoxTop = RACK.uprightHeight - 0.06

      // 4) pallets & packages on each level (deterministic occupancy)
      const single = rng() < 0.38
      const offsets = single ? [rng() < 0.5 ? RACK.slotOffsets[0] : RACK.slotOffsets[1]] : [...RACK.slotOffsets]
      for (const dx of offsets) {
        if (rng() < 0.16) continue // empty slot
        const palletH = RACK.palletHeight
        layout.pallets.push({
          position: [wx + dx, deckTop + palletH / 2, wz],
          scale: [0.36, palletH, 0.56],
          color: RACK.palletColors[Math.floor(rng() * RACK.palletColors.length)],
        })
        const boxBottom = deckTop + palletH
        const boxW = 0.25 + rng() * 0.08
        const boxD = 0.3 + rng() * 0.18
        const boxH = Math.min(0.2 + rng() * 0.16, maxBoxTop - boxBottom - 0.02)
        const boxColor = RACK.packageColors[Math.floor(rng() * RACK.packageColors.length)]
        const bx = wx + dx + (rng() - 0.5) * 0.03
        const bz = wz + (rng() - 0.5) * 0.05
        layout.packages.push({
          position: [bx, boxBottom + boxH / 2, bz],
          scale: [boxW, boxH, boxD],
          color: boxColor,
        })
        // optional second smaller carton stacked on top
        if (rng() < 0.42) {
          const h2 = Math.min(0.13 + rng() * 0.1, maxBoxTop - (boxBottom + boxH) - 0.015)
          if (h2 > 0.08) {
            layout.packages.push({
              position: [bx + (rng() - 0.5) * 0.03, boxBottom + boxH + h2 / 2, bz + (rng() - 0.5) * 0.04],
              scale: [boxW * 0.72, h2, boxD * 0.74],
              color: RACK.packageColors[Math.floor(rng() * 6)],
            })
          }
        }
      }
    }
  }
  return layout
}

// ------------------------------------------------------------------ building shell constants
export const BUILDING = {
  wallOffset: 1.15, // distance outside the playable floor to the wall centre line
  wallHeight: 5.0,
  wallThickness: 0.16,
  wainscotHeight: 1.0,
  hazBandY: 1.06,
  trussBottomY: 4.35,
  trussTopY: 4.99,
  trussDepth: 0.64,
  fixtureY: 4.2,
  pillarSize: 0.24,
} as const

export interface BuildingLayout {
  walls: BoxInstance[]
  pillars: BoxInstance[]
  trusses: BoxInstance[]
  purlins: BoxInstance[]
  ceilingHousings: BoxInstance[]
  ceilingLights: BoxInstance[]
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; wallHeight: number; roofY: number }
}

export function buildBuildingLayout(warehouse: Warehouse): BuildingLayout {
  const fx = warehouse.width / 2
  const fz = warehouse.height / 2
  const off = BUILDING.wallOffset
  const t = BUILDING.wallThickness
  const H = BUILDING.wallHeight
  const lenX = 2 * (fx + off) + t
  const lenZ = 2 * (fz + off) + t
  const walls: BoxInstance[] = []
  const pillars: BoxInstance[] = []
  const trusses: BoxInstance[] = []
  const purlins: BoxInstance[] = []
  const ceilingHousings: BoxInstance[] = []
  const ceilingLights: BoxInstance[] = []

  const addWall = (center: Vec3, scale: Vec3, inward: Vec3) => {
    // main wall + lower concrete wainscot + hi-vis safety band on the interior face
    walls.push({ position: center, scale, color: '#303a47' })
    const horizontal = scale[0] > scale[2]
    const wallLen = horizontal ? scale[0] : scale[2]
    const wc: Vec3 = [center[0] + inward[0] * (t / 2 + 0.03), BUILDING.wainscotHeight / 2, center[2] + inward[2] * (t / 2 + 0.03)]
    walls.push({
      position: wc,
      scale: horizontal ? [wallLen - 0.08, BUILDING.wainscotHeight, 0.06] : [0.06, BUILDING.wainscotHeight, wallLen - 0.08],
      color: '#46556a',
    })
    const hc: Vec3 = [center[0] + inward[0] * (t / 2 + 0.045), BUILDING.hazBandY, center[2] + inward[2] * (t / 2 + 0.045)]
    walls.push({
      position: hc,
      scale: horizontal ? [wallLen, 0.08, 0.03] : [0.03, 0.08, wallLen],
      color: '#eab308',
    })
    // top trim
    walls.push({
      position: [center[0], H - 0.06, center[2]],
      scale: horizontal ? [wallLen, 0.12, t + 0.06] : [t + 0.06, 0.12, wallLen],
      color: '#202833',
    })
  }

  addWall([0, H / 2, -(fz + off)], [lenX, H, t], [0, 0, 1])
  addWall([0, H / 2, fz + off], [lenX, H, t], [0, 0, -1])
  addWall([-(fx + off), H / 2, 0], [t, H, lenZ], [1, 0, 0])
  addWall([fx + off, H / 2, 0], [t, H, lenZ], [-1, 0, 0])

  // structural steel pillars just inside the walls (outside the driveable grid)
  const pillarX = fx + off - t / 2 - 0.14
  const pillarZ = fz + off - t / 2 - 0.14
  const addPillar = (x: number, z: number) => {
    pillars.push({ position: [x, H / 2, z], scale: [BUILDING.pillarSize, H, BUILDING.pillarSize], color: '#556579' })
    pillars.push({ position: [x, 0.16, z], scale: [0.34, 0.32, 0.34], color: '#39465a' })
    pillars.push({ position: [x, 1.16, z], scale: [0.26, 0.09, 0.26], color: '#eab308' })
  }
  for (let x = -fx + 1; x <= fx - 1; x += 4) {
    addPillar(x, -pillarZ)
    addPillar(x, pillarZ)
  }
  for (let z = -fz + 1; z <= fz - 1; z += 4) {
    addPillar(-pillarX, z)
    addPillar(pillarX, z)
  }

  // roof trusses spanning the width of the building
  const bottomY = BUILDING.trussBottomY
  const topY = BUILDING.trussTopY
  const depth = BUILDING.trussDepth
  const spanX = warehouse.width + 2 * off - 0.12
  const trussXs: number[] = []
  for (let x = -fx; x <= fx + 1e-6; x += 3) trussXs.push(x)
  const zs: number[] = []
  for (let z = -fz + 0.5; z <= fz - 0.5 + 1e-6; z += 3) zs.push(Math.round(z * 100) / 100)
  const steel = '#4b5a6d'
  for (const z of zs) {
    trusses.push({ position: [0, bottomY, z], scale: [spanX, 0.09, 0.1], color: steel })
    trusses.push({ position: [0, topY, z], scale: [spanX, 0.08, 0.1], color: steel })
    for (const x of trussXs) {
      trusses.push({ position: [x, (bottomY + topY) / 2, z], scale: [0.055, depth, 0.07], color: steel })
    }
    for (let i = 0; i < trussXs.length - 1; i++) {
      const x0 = trussXs[i]
      const x1 = trussXs[i + 1]
      const step = x1 - x0
      const len = Math.hypot(step, depth)
      const angle = Math.atan2(depth, step)
      const up = i % 2 === 0
      trusses.push({
        position: [(x0 + x1) / 2, (bottomY + topY) / 2, z],
        scale: [len, 0.045, 0.055],
        rotationZ: up ? angle : -angle,
        color: '#435163',
      })
    }
  }
  for (const x of trussXs) {
    purlins.push({ position: [x, topY + 0.06, 0], scale: [0.055, 0.055, warehouse.height + 2 * off + 0.2], color: '#3c4858' })
  }

  // hanging LED high-bay light fixtures mounted along the trusses
  const fixtureXs: number[] = []
  for (let x = -fx + 2; x <= fx - 2 + 1e-6; x += 4) fixtureXs.push(x)
  for (const z of zs) {
    for (const x of fixtureXs) {
      ceilingHousings.push({ position: [x, BUILDING.fixtureY + 0.06, z], scale: [1.3, 0.075, 0.34], color: '#1c2530' })
      ceilingLights.push({ position: [x, BUILDING.fixtureY, z], scale: [1.18, 0.035, 0.22], color: '#fff3d6' })
    }
  }

  return {
    walls,
    pillars,
    trusses,
    purlins,
    ceilingHousings,
    ceilingLights,
    bounds: {
      minX: -(fx + off),
      maxX: fx + off,
      minZ: -(fz + off),
      maxZ: fz + off,
      wallHeight: H,
      roofY: H + 0.02,
    },
  }
}

// ------------------------------------------------------------------ zones, signs & markings
export type SignStyle = 'zone' | 'storage' | 'dock' | 'exit'

export interface SignSpec {
  id: string
  text: string
  subtitle?: string
  position: Vec3
  rotationY: number
  width: number
  height: number
  style: SignStyle
  accent: string
  zoneId?: string
  doubleSided?: boolean
}

export interface FloorDecalSpec {
  id: string
  text: string
  position: Vec3
  size: [number, number]
  color: string
  zoneId?: string
}

export interface ArrowSpec {
  position: Vec3
  rotationZ: number
}

export interface DockDoorSpec {
  position: Vec3
  rotationY: number
  width: number
  height: number
  label: string
  zoneId: string
}

export interface ExitSpec {
  position: Vec3
  rotationY: number
}

export interface ZoneLayout {
  signs: SignSpec[]
  floorDecals: FloorDecalSpec[]
  arrows: ArrowSpec[]
  safetyLines: BoxInstance[]
  bollards: BoxInstance[]
  dockDoors: DockDoorSpec[]
  exits: ExitSpec[]
}

export const ZONE_SIGN_TEXT: Record<string, string> = {
  charging: 'CHARGING STATION',
  pickup: 'PICKING ZONE',
  destination: 'DELIVERY ZONE',
  loading: 'LOADING DOCK',
  unloading: 'UNLOADING DOCK',
  inspection: 'INSPECTION ZONE',
  cleaning: 'CLEANING ZONE',
}

export const ZONE_ACCENTS: Record<string, string> = {
  charging: '#22c55e',
  pickup: '#22d3ee',
  destination: '#3b82f6',
  loading: '#f59e0b',
  unloading: '#a855f7',
  inspection: '#ec4899',
  cleaning: '#14b8a6',
  obstacle: '#f97316',
}

const FLOOR_CODE: Record<string, string> = {
  charging: 'CHG',
  pickup: 'PICK',
  destination: 'DELIV',
  loading: 'LOAD',
  unloading: 'UNLOAD',
  inspection: 'INSPECT',
  cleaning: 'CLEAN',
}

export interface ShelfBand {
  rows: number[]
  centerY: number
}

export function shelfBands(warehouse: Warehouse): ShelfBand[] {
  const rows: number[] = []
  warehouse.cells.forEach((row, y) => {
    if (row.some((k) => k === 'shelf')) rows.push(y)
  })
  const bands: ShelfBand[] = []
  for (const y of rows) {
    const last = bands[bands.length - 1]
    if (last && y - last.rows[last.rows.length - 1] === 1) {
      last.rows.push(y)
      last.centerY = last.rows.reduce((a, b) => a + b, 0) / last.rows.length
    } else {
      bands.push({ rows: [y], centerY: y })
    }
  }
  return bands
}

type WallSide = 'north' | 'south' | 'west' | 'east'

function nearestWall(loc: Location, width: number, height: number): WallSide {
  const candidates: [WallSide, number][] = [
    ['west', loc.x],
    ['east', width - 1 - loc.x],
    ['north', loc.y],
    ['south', height - 1 - loc.y],
  ]
  candidates.sort((a, b) => a[1] - b[1])
  return candidates[0][0]
}

function wallPoint(side: WallSide, wx: number, wz: number, y: number, width: number, height: number, inward = 0.045): { position: Vec3; rotationY: number } {
  const fx = width / 2
  const fz = height / 2
  const off = BUILDING.wallOffset
  const t = BUILDING.wallThickness
  const faceX = fx + off - t / 2
  const faceZ = fz + off - t / 2
  switch (side) {
    case 'west':
      return { position: [-(faceX + inward), y, wz], rotationY: Math.PI / 2 }
    case 'east':
      return { position: [faceX + inward, y, wz], rotationY: -Math.PI / 2 }
    case 'north':
      return { position: [wx, y, -(faceZ + inward)], rotationY: 0 }
    case 'south':
      return { position: [wx, y, faceZ + inward], rotationY: Math.PI }
  }
}

/** Build zone signs, floor decals, arrows, safety lines, bollards, dock doors and exits. */
export function buildZoneLayout(warehouse: Warehouse): ZoneLayout {
  const { width, height, locations, cells } = warehouse
  const signs: SignSpec[] = []
  const floorDecals: FloorDecalSpec[] = []
  const arrows: ArrowSpec[] = []
  const safetyLines: BoxInstance[] = []
  const bollards: BoxInstance[] = []
  const dockDoors: DockDoorSpec[] = []
  const exits: ExitSpec[] = []

  // ---- storage area hanging signs above each shelf band
  const bands = shelfBands(warehouse)
  bands.forEach((band, index) => {
    const letter = String.fromCharCode(65 + index)
    const [wx, wz] = toWorld(Math.round((width - 1) / 2), band.centerY, width, height)
    const x = index % 2 === 0 ? wx - 3 : wx + 3
    signs.push({
      id: `storage-sign-${letter}`,
      text: `STORAGE AREA ${letter}`,
      subtitle: `RACKS ${band.rows[0] + 1}–${band.rows[band.rows.length - 1] + 1} · PALLET STORAGE`,
      position: [x, 3.62, wz],
      rotationY: 0,
      width: 2.7,
      height: 0.5,
      style: 'storage',
      accent: '#38bdf8',
      doubleSided: true,
    })
  })

  // ---- stations / zones
  const kindCounters: Record<string, number> = {}
  const stations = locations.filter((l) => l.kind !== 'obstacle')
  for (const loc of stations) {
    const kindIdx = (kindCounters[loc.kind] = (kindCounters[loc.kind] ?? 0) + 1)
    const [wx, wz] = toWorld(loc.x, loc.y, width, height)
    const accent = ZONE_ACCENTS[loc.kind] ?? '#38bdf8'
    const title = ZONE_SIGN_TEXT[loc.kind] ?? loc.kind.toUpperCase()

    // hanging zone sign above the station (readable from the default south-facing view)
    signs.push({
      id: `zone-sign-${loc.id}`,
      text: title,
      subtitle: loc.id.toUpperCase(),
      position: [wx, 2.82, wz],
      rotationY: 0,
      width: 1.95,
      height: 0.4,
      style: 'zone',
      accent,
      zoneId: loc.id,
      doubleSided: true,
    })

    // painted floor decal on the station tile
    const code = FLOOR_CODE[loc.kind] ?? loc.kind.toUpperCase()
    floorDecals.push({
      id: `decal-${loc.id}`,
      text: `${code} ${kindIdx}`,
      position: [wx, 0.038, wz],
      size: [0.82, 0.26],
      color: '#f8fafc',
      zoneId: loc.id,
    })

    // painted yellow safety boundary around station cells
    const edge = 0.475
    safetyLines.push(
      { position: [wx, 0.019, wz - edge], scale: [1.02, 0.012, 0.045], color: '#facc15' },
      { position: [wx, 0.019, wz + edge], scale: [1.02, 0.012, 0.045], color: '#facc15' },
      { position: [wx - edge, 0.019, wz], scale: [0.045, 0.012, 1.02], color: '#facc15' },
      { position: [wx + edge, 0.019, wz], scale: [0.045, 0.012, 1.02], color: '#facc15' },
    )

    // bollards at corners of the loading-critical stations
    if (['charging', 'pickup', 'destination', 'loading', 'unloading'].includes(loc.kind)) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const bx = wx + sx * 0.445
          const bz = wz + sz * 0.445
          bollards.push({ position: [bx, 0.16, bz], scale: [0.05, 0.32, 0.05], color: '#facc15' })
          bollards.push({ position: [bx, 0.25, bz], scale: [0.056, 0.075, 0.056], color: '#111827' })
        }
      }
    }

    // dock doors for loading / unloading stations (on the nearest wall)
    if (loc.kind === 'loading' || loc.kind === 'unloading') {
      const side = nearestWall(loc, width, height)
      const label = `${loc.kind === 'loading' ? 'LOADING DOCK' : 'UNLOADING DOCK'} 1`
      const door = wallPoint(side, wx, wz, 1.18, width, height, 0.07)
      dockDoors.push({ position: door.position, rotationY: door.rotationY, width: 1.7, height: 2.3, label, zoneId: loc.id })
      const sign = wallPoint(side, wx, wz, 2.92, width, height, 0.03)
      signs.push({
        id: `dock-sign-${loc.id}`,
        text: label,
        subtitle: 'KEEP CLEAR · VEHICLE LOADING',
        position: sign.position,
        rotationY: sign.rotationY,
        width: 2.0,
        height: 0.42,
        style: 'dock',
        accent: '#f59e0b',
        zoneId: loc.id,
      })
    }
  }

  // ---- emergency exits (east wall + north wall)
  const exitSpecs: { side: WallSide; wx: number; wz: number }[] = [
    { side: 'east', wx: width / 2, wz: -3.5 + (height - 1) / 2 },
    { side: 'north', wx: 6 + (width - 1) / 2, wz: height / 2 },
  ]
  exitSpecs.forEach((spec, i) => {
    const door = wallPoint(spec.side, spec.wx, spec.wz, 1.05, width, height, 0.05)
    exits.push({ position: door.position, rotationY: door.rotationY })
    const sign = wallPoint(spec.side, spec.wx, spec.wz, 2.4, width, height, 0.02)
    signs.push({
      id: `exit-sign-${i}`,
      text: 'EXIT',
      subtitle: 'EMERGENCY EXIT',
      position: sign.position,
      rotationY: sign.rotationY,
      width: 1.05,
      height: 0.36,
      style: 'exit',
      accent: '#22c55e',
    })
  })

  // ---- painted direction arrows along the open cross aisles
  const arrowRows = [1, 4, 7, 10]
  arrowRows.forEach((cy) => {
    if (cy <= 0 || cy >= height - 1) return
    const plusX = cy === 1 || cy === 7
    for (const cx of [2, 5, 8, 11, 14, 17, 20]) {
      if (cx < 0 || cx >= width) continue
      if (cells[cy]?.[cx] !== 'floor') continue
      if (locations.some((l) => l.x === cx && l.y === cy)) continue
      const [wx, wz] = toWorld(cx, cy, width, height)
      arrows.push({ position: [wx, 0.025, wz], rotationZ: plusX ? -Math.PI / 2 : Math.PI / 2 })
    }
  })

  return { signs, floorDecals, arrows, safetyLines, bollards, dockDoors, exits }
}

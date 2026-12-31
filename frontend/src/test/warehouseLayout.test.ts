import { describe, expect, it } from 'vitest'
import {
  BUILDING,
  RACK,
  buildBuildingLayout,
  buildRackLayout,
  buildZoneLayout,
  obstacleCells,
  shelfBands,
  shelfCells,
  toWorld,
} from '../three/warehouseLayout'
import { makeWarehouse } from './fixtures'

describe('warehouse layout builders', () => {
  const warehouse = makeWarehouse()

  it('maps grid cells to centred world coordinates', () => {
    expect(toWorld(0, 0, 24, 14)).toEqual([-11.5, -6.5])
    expect(toWorld(23, 13, 24, 14)).toEqual([11.5, 6.5])
    expect(toWorld(11.5, 6.5, 24, 14)).toEqual([0, 0])
  })

  it('keeps rack geometry aligned exactly with the backend shelf cells', () => {
    const shelves = shelfCells(warehouse)
    expect(shelves).toHaveLength(96) // 6 shelf rows x 4 blocks x 4 cells
    const racks = buildRackLayout(warehouse)
    // 4 uprights per bay, 4 beams per level x 3 levels, 1 deck per level
    expect(racks.uprights).toHaveLength(shelves.length * 4)
    expect(racks.beams).toHaveLength(shelves.length * 12)
    expect(racks.decks).toHaveLength(shelves.length * 3)
    expect(racks.pallets.length).toBeGreaterThan(40)
    expect(racks.packages.length).toBeGreaterThan(racks.pallets.length)
    // every structural element stays inside the footprint of a shelf cell (never in an aisle)
    const shelfCellSet = new Set(shelves.map(([x, y]) => `${x},${y}`))
    const cellOf = (pos: [number, number, number]) => {
      const cx = Math.round(pos[0] + (warehouse.width - 1) / 2)
      const cy = Math.round(pos[2] + (warehouse.height - 1) / 2)
      return `${cx},${cy}`
    }
    for (const item of [...racks.uprights, ...racks.beams, ...racks.decks, ...racks.pallets, ...racks.packages]) {
      expect(shelfCellSet.has(cellOf(item.position))).toBe(true)
      expect(item.position[1]).toBeGreaterThan(0)
      expect(item.position[1]).toBeLessThan(RACK.uprightHeight + 0.12)
    }
  })

  it('builds multi-level racks with multiple shelf levels and mixed package sizes', () => {
    const racks = buildRackLayout(warehouse)
    const levels = new Set(racks.decks.map((d) => Math.round(d.position[1] * 100)))
    expect(levels.size).toBe(3)
    const heights = new Set(racks.packages.map((p) => Math.round(p.scale[1] * 100)))
    expect(heights.size).toBeGreaterThan(3)
    const colors = new Set(racks.packages.map((p) => p.color))
    expect(colors.size).toBeGreaterThan(3)
    // deterministic output for the same warehouse
    expect(buildRackLayout(makeWarehouse())).toEqual(racks)
  })

  it('places static obstacles exactly on backend obstacle cells', () => {
    const cells = obstacleCells(warehouse)
    expect(cells).toEqual([
      [6, 13],
      [12, 13],
    ])
  })

  it('builds the building shell with walls, perimeter pillars, trusses, purlins and lights', () => {
    const b = buildBuildingLayout(warehouse)
    expect(b.walls.length).toBeGreaterThanOrEqual(12)
    expect(b.pillars.length).toBeGreaterThanOrEqual(20)
    expect(b.trusses.length).toBeGreaterThan(80)
    expect(b.purlins.length).toBeGreaterThan(5)
    expect(b.ceilingLights.length).toBe(30)
    expect(b.ceilingHousings.length).toBe(30)
    expect(b.bounds.wallHeight).toBe(BUILDING.wallHeight)
    // structural pillars must sit outside the driveable grid so robots can never collide visually
    for (const pillar of b.pillars) {
      if (pillar.scale[1] < 2) continue // skip plinths/bands
      const [x, , z] = pillar.position
      expect(Math.abs(x) > warehouse.width / 2 || Math.abs(z) > warehouse.height / 2).toBe(true)
    }
    // trusses span overhead, above the tallest rack
    const lowestTruss = Math.min(...b.trusses.map((t) => t.position[1] - t.scale[1] / 2))
    expect(lowestTruss).toBeGreaterThan(RACK.uprightHeight + 1.5)
  })

  it('produces hanging signs for every required zone and storage area', () => {
    const zones = buildZoneLayout(warehouse)
    const texts = zones.signs.map((s) => s.text)
    for (const required of [
      'STORAGE AREA A',
      'STORAGE AREA B',
      'STORAGE AREA C',
      'PICKING ZONE',
      'DELIVERY ZONE',
      'CHARGING STATION',
      'LOADING DOCK',
      'UNLOADING DOCK',
      'INSPECTION ZONE',
      'CLEANING ZONE',
    ]) {
      expect(texts).toContain(required)
    }
    expect(texts.filter((t) => t === 'EXIT').length).toBe(2)
    // every station/zone has a floor decal and a hanging sign referencing a real location
    const stationLocs = warehouse.locations.filter((l) => l.kind !== 'obstacle')
    const signZoneIds = new Set(zones.signs.filter((s) => s.zoneId).map((s) => s.zoneId))
    const decalZoneIds = new Set(zones.floorDecals.map((d) => d.zoneId))
    for (const loc of stationLocs) {
      expect(signZoneIds.has(loc.id)).toBe(true)
      expect(decalZoneIds.has(loc.id)).toBe(true)
    }
    expect(shelfBands(warehouse)).toHaveLength(3)
    expect(zones.safetyLines).toHaveLength(stationLocs.length * 4)
    expect(zones.bollards.length).toBeGreaterThan(40)
  })

  it('places dock doors on the nearest wall for loading/unloading and two exits', () => {
    const zones = buildZoneLayout(warehouse)
    expect(zones.dockDoors).toHaveLength(2)
    const labels = zones.dockDoors.map((d) => d.label).sort()
    expect(labels).toEqual(['LOADING DOCK 1', 'UNLOADING DOCK 1'])
    const loading = zones.dockDoors.find((d) => d.label === 'LOADING DOCK 1')!
    const unloading = zones.dockDoors.find((d) => d.label === 'UNLOADING DOCK 1')!
    const [lx] = toWorld(0, 11, warehouse.width, warehouse.height)
    const [, uz] = toWorld(7, 11, warehouse.width, warehouse.height)
    // loading dock sits on the west wall (far left), unloading dock on the south wall (bottom)
    expect(loading.position[0]).toBeLessThan(lx)
    expect(Math.abs(loading.position[2] - toWorld(0, 11, warehouse.width, warehouse.height)[1])).toBeLessThan(0.01)
    expect(unloading.position[2]).toBeGreaterThan(uz)
    expect(zones.exits).toHaveLength(2)
    for (const door of zones.dockDoors) {
      expect(Math.abs(door.position[0]) > warehouse.width / 2 || Math.abs(door.position[2]) > warehouse.height / 2).toBe(true)
    }
  })

  it('paints direction arrows only on free floor cells along cross aisles', () => {
    const zones = buildZoneLayout(warehouse)
    expect(zones.arrows.length).toBe(28)
    for (const arrow of zones.arrows) {
      const cx = Math.round(arrow.position[0] + (warehouse.width - 1) / 2)
      const cy = Math.round(arrow.position[2] + (warehouse.height - 1) / 2)
      expect([1, 4, 7, 10]).toContain(cy)
      expect(warehouse.cells[cy][cx]).toBe('floor')
      expect(warehouse.locations.some((l) => l.x === cx && l.y === cy)).toBe(false)
    }
    // arrows in alternate aisles point in opposite directions
    const dirs = new Set(zones.arrows.map((a) => Math.sign(a.rotationZ)))
    expect(dirs.size).toBe(2)
  })
})

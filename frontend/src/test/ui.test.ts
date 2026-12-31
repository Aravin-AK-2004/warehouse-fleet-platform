import { describe, expect, it } from 'vitest'
import {
  STATUS_DOT,
  batteryTone,
  fmtDateTime,
  fmtNumber,
  fmtSim,
  humanizePhase,
  priorityInfo,
} from '../ui'

describe('formatting helpers', () => {
  it('formats simulated time as mm:ss', () => {
    expect(fmtSim(0)).toBe('00:00')
    expect(fmtSim(59.9)).toBe('00:59')
    expect(fmtSim(60)).toBe('01:00')
    expect(fmtSim(125)).toBe('02:05')
    expect(fmtSim(null)).toBe('00:00')
    expect(fmtSim(undefined)).toBe('00:00')
  })

  it('formats numbers and handles missing values', () => {
    expect(fmtNumber(1234.56, 1)).toBe('1,234.6')
    expect(fmtNumber(null)).toBe('—')
    expect(fmtNumber(undefined, 2)).toBe('—')
  })

  it('formats ISO timestamps defensively', () => {
    expect(fmtDateTime(null)).toBe('—')
    expect(fmtDateTime('not-a-date')).toBe('not-a-date')
    expect(fmtDateTime('2026-12-30T10:15:00')).not.toBe('—')
  })
})

describe('domain helpers', () => {
  it('maps battery levels to warning colours', () => {
    expect(batteryTone(5)).toBe('#ef4444')
    expect(batteryTone(20)).toBe('#f59e0b')
    expect(batteryTone(40)).toBe('#facc15')
    expect(batteryTone(90)).toBe('#34d399')
  })

  it('labels priorities with distinct severity classes', () => {
    expect(priorityInfo(5).label).toContain('Critical')
    expect(priorityInfo(5).cls).toContain('red')
    expect(priorityInfo(4).label).toContain('High')
    expect(priorityInfo(3).label).toContain('Normal')
    expect(priorityInfo(1).label).toContain('Minimal')
  })

  it('humanises robot phases', () => {
    expect(humanizePhase('to_pickup')).toBe('Driving to pickup')
    expect(humanizePhase('main_work')).toBe('Executing task work')
    expect(humanizePhase('charging')).toBe('Charging')
    expect(humanizePhase(null)).toBe('—')
  })

  it('defines a status dot colour for every robot state', () => {
    for (const status of ['IDLE', 'MOVING', 'EXECUTING', 'CHARGING', 'WAITING', 'OFFLINE', 'FAILED']) {
      expect(STATUS_DOT[status]).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })
})

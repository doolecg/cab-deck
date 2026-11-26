import { describe, expect, it } from 'vitest'
import { DEFAULT_WARNING, fuelGauge, fuelLevel, fuelRangeText } from './fuel'

const tank = { fuelCapacity: 600, fuelWarningFactor: 0.15 }

describe('the fuel gauge', () => {
  it('shows the share of the tank and the range', () => {
    expect(fuelGauge({ fuel: 384, fuelRange: 620 }, tank, '.', false)).toEqual({
      share: 0.64,
      percent: 64,
      level: 'ok',
      range: '620 km',
    })
  })

  it('gives the range in miles where the game is in miles', () => {
    expect(fuelGauge({ fuel: 384, fuelRange: 620 }, tank, '.', true)?.range).toBe('385 mi')
    expect(fuelRangeText(0, '.', false)).toBeNull()
  })

  it('turns amber near the low-fuel level and red below it', () => {
    expect(fuelLevel(0.26, 0.15)).toBe('ok')
    expect(fuelLevel(0.25, 0.15)).toBe('warn')
    expect(fuelLevel(0.16, 0.15)).toBe('warn')
    expect(fuelLevel(0.15, 0.15)).toBe('bad')
    expect(fuelLevel(0.02, 0.15)).toBe('bad')
    // The truck's own level when the game says it.
    expect(fuelLevel(0.2, 0.25)).toBe('bad')
  })

  it('takes the default level when the game says none', () => {
    expect(DEFAULT_WARNING).toBe(0.15)
    expect(fuelLevel(0.14, 0)).toBe('bad')
    expect(fuelGauge({ fuel: 120, fuelRange: 100 }, { fuelCapacity: 600 }, '.', false)?.level).toBe('warn')
  })

  it('has no gauge without the tank size (an older plugin): the range chip then', () => {
    expect(fuelGauge({ fuel: 300, fuelRange: 400 }, {}, '.', false)).toBeNull()
    expect(fuelGauge({ fuel: 300, fuelRange: 400 }, { fuelCapacity: 0, fuelWarningFactor: 0 }, '.', false)).toBeNull()
    expect(fuelGauge({ fuel: 300, fuelRange: 400 }, null, '.', false)).toBeNull()
    expect(fuelGauge(null, tank, '.', false)).toBeNull()
  })

  it('keeps the share in the tank, and never shows 0% with fuel in it', () => {
    expect(fuelGauge({ fuel: 700, fuelRange: 900 }, tank, '.', false)?.percent).toBe(100)
    expect(fuelGauge({ fuel: -1, fuelRange: 0 }, tank, '.', false)?.percent).toBe(0)
    expect(fuelGauge({ fuel: 1, fuelRange: 2 }, tank, '.', false)?.percent).toBe(1)
    expect(fuelGauge({ fuel: 599, fuelRange: 900 }, tank, '.', false)?.percent).toBe(99)
  })
})

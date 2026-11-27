import { describe, expect, it } from 'vitest'
import { activeLook, lookRules, ROUTE_KINDS } from './mapLooks'
import { PLACE_KINDS } from './placeIcons'

describe('the map looks', () => {
  it('is the overview whenever browsing, else the drive look', () => {
    expect(activeLook('clean', false)).toBe('clean')
    expect(activeLook('detailed', false)).toBe('detailed')
    expect(activeLook('clean', true)).toBe('overview')
    expect(activeLook('detailed', true)).toBe('overview')
  })

  it('keeps only kinds that exist as places', () => {
    for (const kind of ROUTE_KINDS) expect(PLACE_KINDS).toContain(kind)
  })

  it('has the design table', () => {
    const clean = lookRules('clean', true, 'dark')
    expect(clean).toEqual({
      buildings: 'off',
      quiet: true,
      routeGlow: true,
      turnArrow: false,
      trafficLights: false,
      laneArrows: false,
      placeKinds: ROUTE_KINDS,
    })
    // The same by day, and whatever the buildings setting.
    expect(lookRules('clean', false, 'light')).toEqual(clean)

    expect(lookRules('detailed', true, 'light')).toEqual({
      buildings: 'raised',
      quiet: false,
      routeGlow: false,
      turnArrow: true,
      trafficLights: true,
      laneArrows: false,
      placeKinds: null,
    })
    expect(lookRules('detailed', false, 'dark')).toMatchObject({ buildings: 'flat', routeGlow: true })

    expect(lookRules('overview', true, 'dark')).toEqual({
      buildings: 'raised',
      quiet: false,
      routeGlow: false,
      turnArrow: false,
      trafficLights: false,
      laneArrows: false,
      placeKinds: null,
    })
    expect(lookRules('overview', false, 'light').buildings).toBe('flat')
  })
})

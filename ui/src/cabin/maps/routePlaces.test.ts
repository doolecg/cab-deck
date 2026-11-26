import { describe, expect, it } from 'vitest'
import type { Ahead } from './alongRoute'
import type { DestinationKind } from './places'
import { nextStopsAhead, routePlaceFeatures } from './routePlaces'

const ahead = (kind: DestinationKind, along: number): Ahead => ({
  place: { kind, at: [along / 1000, 1], node: along.toString(16) },
  along,
  off: 10,
})

describe('route places', () => {
  it('shows fuel, rest and service stops only, nearest along the route first', () => {
    const features = routePlaceFeatures([
      ahead('parking', 3000),
      ahead('company', 500),
      ahead('fuel', 1000),
      ahead('weigh', 1500),
      ahead('hotel', 2000),
      ahead('service', 4000),
    ])
    expect(features.map((f) => f.properties.kind)).toEqual(['fuel', 'hotel', 'parking', 'service'])
    expect(features[0].geometry.coordinates).toEqual([1, 1])
  })

  it('keeps the nearest few of many', () => {
    const many = Array.from({ length: 100 }, (_, i) => ahead('fuel', (100 - i) * 100))
    const features = routePlaceFeatures(many, 5)
    expect(features.map((f) => f.properties.along)).toEqual([100, 200, 300, 400, 500])
    expect(routePlaceFeatures(many)).toHaveLength(60)
  })

  it('finds the next fuel and the next hotel or parking', () => {
    const next = nextStopsAhead([
      ahead('parking', 9000),
      ahead('hotel', 4000),
      ahead('fuel', 7000),
      ahead('fuel', 2000),
    ])
    expect(next.fuel?.along).toBe(2000)
    expect(next.rest?.place.kind).toBe('hotel')
  })

  it('is null where there is none of a sort', () => {
    expect(nextStopsAhead([])).toEqual({ fuel: null, rest: null })
    expect(nextStopsAhead([ahead('company', 1)])).toEqual({ fuel: null, rest: null })
    expect(nextStopsAhead([ahead('fuel', 1)]).rest).toBeNull()
  })
})

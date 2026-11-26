import { describe, expect, it } from 'vitest'
import type { Ahead } from '../cabin/maps/alongRoute'
import type { Destination, DestinationKind } from '../cabin/maps/places'
import { toLngLat } from '../cabin/maps/projection'
import { stringsFor } from '../cabin/state/strings'
import { nearestStops, stopChips } from './stopsAhead'

const text = stringsFor('en-GB')
const place = (kind: DestinationKind, x: number, name?: string): Destination => ({
  kind,
  name,
  at: toLngLat(x, 0),
  node: x.toString(16),
})
const ahead = (p: Destination, along: number): Ahead => ({ place: p, along, off: 5 })
const base = { fuelLevel: 'ok', restLevel: 'ok', scale: 19, mph: false, text } as const

describe('stop chips', () => {
  it('say how far along the route, in the game’s distances', () => {
    const fuel = place('fuel', 5000, 'Shell')
    const chips = stopChips({
      ...base,
      route: { fuel: ahead(fuel, 2000), rest: null },
      nearest: { fuel: null, rest: null, from: null },
    })
    expect(chips).toEqual([
      { kind: 'fuel', place: fuel, name: 'Shell', distance: '38 km', onRoute: true, urgent: false },
    ])
  })

  it('name the nearest in a straight line without a route', () => {
    const fuel = place('fuel', 1000)
    const hotel = place('hotel', 2000, 'Inn')
    const chips = stopChips({
      ...base,
      route: null,
      nearest: { fuel, rest: hotel, from: toLngLat(0, 0) },
    })
    expect(chips.map((c) => [c.kind, c.onRoute, c.name])).toEqual([
      ['fuel', false, text.destinations.kinds.fuel],
      ['rest', false, 'Inn'],
    ])
    expect(chips[0].distance).toBe('19 km')
  })

  it('never offers one behind the truck on a route that has none ahead', () => {
    expect(
      stopChips({
        ...base,
        route: { fuel: null, rest: null },
        nearest: { fuel: place('fuel', 1), rest: place('parking', 1), from: toLngLat(0, 0) },
      }),
    ).toEqual([])
  })

  it('are urgent as the rings warn', () => {
    const chips = stopChips({
      ...base,
      fuelLevel: 'bad',
      restLevel: 'warn',
      route: null,
      nearest: { fuel: place('fuel', 10), rest: place('parking', 10), from: toLngLat(0, 0) },
    })
    expect(chips.map((c) => c.urgent)).toEqual([true, true])
    expect(
      stopChips({
        ...base,
        restLevel: 'quiet',
        route: null,
        nearest: { fuel: place('fuel', 10), rest: null, from: toLngLat(0, 0) },
      })[0].urgent,
    ).toBe(false)
  })

  it('has none without a position', () => {
    expect(stopChips({ ...base, route: null, nearest: { fuel: place('fuel', 1), rest: null, from: null } })).toEqual([])
  })
})

describe('nearestStops', () => {
  it('finds the nearest fuel and the nearer of parking and hotel', () => {
    const found = nearestStops(
      [place('fuel', 9000), place('fuel', 3000), place('parking', 7000), place('hotel', 5000), place('company', 10)],
      toLngLat(0, 0),
    )
    expect(found.fuel?.node).toBe((3000).toString(16))
    expect(found.rest?.kind).toBe('hotel')
  })

  it('finds nothing without places or a position', () => {
    expect(nearestStops(null, toLngLat(0, 0))).toEqual({ fuel: null, rest: null })
    expect(nearestStops([place('fuel', 1)], null)).toEqual({ fuel: null, rest: null })
  })
})

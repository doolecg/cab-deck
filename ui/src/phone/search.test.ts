import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ahead } from '../cabin/maps/alongRoute'
import type { Destination, DestinationKind } from '../cabin/maps/places'
import { toLngLat } from '../cabin/maps/projection'
import { stringsFor } from '../cabin/state/strings'
import {
  closeSearch,
  homeKinds,
  kindResults,
  openSearch,
  phoneResults,
  sayRoute,
  useRouteToast,
  useSearchOpen,
} from './search'

const kinds = stringsFor('en-GB').destinations.kinds
const place = (kind: DestinationKind, name: string, x: number): Destination => ({
  kind,
  name,
  at: toLngLat(x, 0),
  node: name,
})
const truck = toLngLat(0, 0)

const near = place('fuel', 'Shell Near', 1000)
const far = place('fuel', 'Shell Far', 9000)
const city = place('city', 'Shelby', 500)

describe('phone search', () => {
  it('finds by name, nearest first, and by what a place is', () => {
    const places = [far, near, city, place('hotel', 'Inn', 100)]
    expect(phoneResults(places, 'shell', truck, kinds).map((p) => p.name)).toEqual(['Shell Near', 'Shell Far'])
    expect(phoneResults(places, 'fuel', truck, kinds).map((p) => p.name)).toEqual(['Shell Near', 'Shell Far'])
    expect(phoneResults(places, '', truck, kinds)).toEqual([])
  })

  it('finds only what is along the route on one, nearest along it first', () => {
    const ahead: Ahead[] = [
      { place: far, along: 100, off: 0 },
      { place: near, along: 5000, off: 0 },
    ]
    // Both match the query equally: along the route, not from the truck, decides.
    expect(phoneResults([far, near, city], 'shell', truck, kinds, ahead).map((p) => p.name)).toEqual([
      'Shell Far',
      'Shell Near',
    ])
    expect(phoneResults([far, near, city], 'shelby', truck, kinds, ahead)).toEqual([])
  })

  it('lists a kind from the truck, or along the route', () => {
    expect(kindResults([far, near, city], 'fuel', truck).map((p) => p.name)).toEqual(['Shell Near', 'Shell Far'])
    const ahead: Ahead[] = [
      { place: far, along: 100, off: 0 },
      { place: city, along: 200, off: 0 },
    ]
    expect(kindResults([far, near, city], 'fuel', truck, ahead)).toEqual([far])
  })

  it('starts with what a driver stops for', () => {
    expect(homeKinds).toEqual(['fuel', 'parking', 'service', 'hotel', 'city'])
  })
})

describe("the search's state", () => {
  beforeEach(() => {
    closeSearch()
    useRouteToast.setState({ message: null })
  })

  it('opens on a place or on its start, and closes', () => {
    openSearch(near)
    expect(useSearchOpen.getState()).toEqual({ open: true, place: near })
    openSearch()
    expect(useSearchOpen.getState()).toEqual({ open: true, place: null })
    closeSearch()
    expect(useSearchOpen.getState().open).toBe(false)
  })

  it('says the route change for a few seconds', () => {
    vi.useFakeTimers()
    sayRoute('Route set')
    expect(useRouteToast.getState().message).toBe('Route set')
    vi.advanceTimersByTime(6001)
    expect(useRouteToast.getState().message).toBeNull()
    vi.useRealTimers()
  })
})

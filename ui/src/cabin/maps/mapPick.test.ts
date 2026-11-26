import { describe, expect, it } from 'vitest'
import { placeAt } from './mapPick'
import type { Destination } from './places'

const place = (kind: Destination['kind'], at: [number, number], node: string): Destination => ({ kind, at, node })

// 0.0001 degrees of latitude is about 11 m.
const places = [
  place('fuel', [10, 50], 'a'),
  place('fuel', [10, 50.0002], 'b'),
  place('parking', [10, 50], 'c'),
  place('garage', [10, 50.001], 'd'),
]

describe('picking a place by its pin', () => {
  it('finds the place of the pin kind', () => {
    expect(placeAt(places, 'parking', [10, 50])?.node).toBe('c')
    expect(placeAt(places, 'fuel', [10, 50])?.node).toBe('a')
  })

  it('takes the nearest of the kind', () => {
    expect(placeAt(places, 'fuel', [10, 50.00018])?.node).toBe('b')
  })

  it('finds none beyond 30 m', () => {
    // 0.0006 degrees is about 44 m from the nearer fuel place.
    expect(placeAt(places, 'fuel', [10, 50.0006])).toBeNull()
    expect(placeAt(places, 'fuel', [10, 50.00028])?.node).toBe('b')
  })

  it('finds none of a kind that is not there', () => {
    expect(placeAt(places, 'hotel', [10, 50])).toBeNull()
  })

  it('takes a garage sale pin for a garage', () => {
    expect(placeAt(places, 'garage-sale', [10, 50.001])?.node).toBe('d')
  })
})

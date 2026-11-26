import { describe, expect, it } from 'vitest'
import { headersFor, mapBaseOf } from './addresses'

const ORIGIN = 'http://192.168.1.20:8765'
const TOKEN = '0123456789abcdef0123456789abcdef'

describe('mapBaseOf', () => {
  it('puts the server before the map folder its message names', () => {
    expect(mapBaseOf({ type: 'map', folder: 'europe 1', built: 7, url: '/maps/europe%201' }, ORIGIN)).toBe(
      `${ORIGIN}/maps/europe%201`,
    )
  })

  it('has no map without a folder or its address', () => {
    expect(mapBaseOf({ type: 'map', folder: null, built: null, url: null }, ORIGIN)).toBeNull()
    expect(mapBaseOf({ type: 'map', folder: 'europe-1', built: 7 }, ORIGIN)).toBeNull()
  })
})

describe('headersFor', () => {
  it('sends the token with the map files of the server itself', () => {
    expect(headersFor(`${ORIGIN}/maps/europe-1/map.json`, ORIGIN, TOKEN)).toEqual({ Authorization: `Bearer ${TOKEN}` })
    expect(headersFor('/maps/europe-1/tiles-3/1/2/3.pbf', ORIGIN, TOKEN)).toEqual({
      Authorization: `Bearer ${TOKEN}`,
    })
  })

  it('sends it nowhere else', () => {
    expect(headersFor(`${ORIGIN}/assets/index.js`, ORIGIN, TOKEN)).toBeUndefined()
    expect(headersFor('https://example.com/maps/x.json', ORIGIN, TOKEN)).toBeUndefined()
    expect(headersFor('cabdeck-sea://whatever', ORIGIN, TOKEN)).toBeUndefined()
    expect(headersFor(`${ORIGIN}/maps/a.json`, ORIGIN, null)).toBeUndefined()
  })
})

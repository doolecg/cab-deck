import { describe, expect, it } from 'vitest'
import { cacheable, MAP_LIMIT, mapKey, overflow, SHELL_LIMIT, strategyFor } from './swPolicy'

const at = (path: string) => new URL(path, 'https://192.168.1.9:8765')

describe('strategyFor', () => {
  it('answers each address the way the phone needs', () => {
    for (const [path, method, mode, wanted] of [
      ['/', 'GET', 'navigate', 'network-first'],
      ['/phone.html', 'GET', 'navigate', 'network-first'],
      ['/phone.html', 'GET', 'cors', 'pass'],
      ['/assets/phone-abc.js', 'GET', 'cors', 'shell'],
      ['/assets/keepAwake-1a2b.mp4', 'GET', 'no-cors', 'shell'],
      ['/maps/f/tiles-9/5/1/2.pbf', 'GET', 'cors', 'map'],
      ['/maps/europe%201/tiles-100/5/16/10.pbf', 'GET', 'cors', 'map'],
      ['/maps/f/map.json', 'GET', 'cors', 'pass'],
      ['/maps/f/tiles-9', 'GET', 'cors', 'pass'],
      ['/maps/tiles-9/5/1/2.pbf', 'GET', 'cors', 'pass'],
      ['/events', 'GET', 'cors', 'pass'],
      ['/pair', 'POST', 'cors', 'pass'],
      ['/route', 'POST', 'cors', 'pass'],
      ['/test', 'GET', 'navigate', 'pass'],
      ['/manifest.webmanifest', 'GET', 'cors', 'pass'],
      ['/assets/phone-abc.js', 'POST', 'cors', 'pass'],
      ['/maps/f/tiles-9/5/1/2.pbf', 'HEAD', 'cors', 'pass'],
    ] as const) {
      expect(strategyFor(at(path), method, mode), `${method} ${path}`).toBe(wanted)
    }
  })

  it('leaves another origin alone', () => {
    expect(strategyFor(new URL('https://example.com/assets/x.js'), 'GET', 'cors', 'https://192.168.1.9:8765')).toBe(
      'pass',
    )
    expect(strategyFor(at('/assets/x.js'), 'GET', 'cors', 'https://192.168.1.9:8765')).toBe('shell')
  })
})

describe('mapKey', () => {
  it('leaves the pairing token out of the address a tile is kept under', () => {
    expect(mapKey(at('/maps/f/tiles-9/5/1/2.pbf?token=abc'))).toBe('https://192.168.1.9:8765/maps/f/tiles-9/5/1/2.pbf')
  })
})

describe('cacheable', () => {
  it('keeps whole answers from this origin only', () => {
    expect(cacheable({ status: 200, type: 'basic' })).toBe(true)
    expect(cacheable({ status: 206, type: 'basic' })).toBe(false)
    expect(cacheable({ status: 401, type: 'basic' })).toBe(false)
    expect(cacheable({ status: 404, type: 'basic' })).toBe(false)
    expect(cacheable({ status: 0, type: 'opaque' })).toBe(false)
    expect(cacheable({ status: 200, type: 'cors' })).toBe(false)
  })
})

describe('overflow', () => {
  it('counts the oldest to drop', () => {
    expect(overflow(0, SHELL_LIMIT)).toBe(0)
    expect(overflow(SHELL_LIMIT, SHELL_LIMIT)).toBe(0)
    expect(overflow(SHELL_LIMIT + 1, SHELL_LIMIT)).toBe(1)
    expect(overflow(MAP_LIMIT + 20, MAP_LIMIT)).toBe(20)
  })
})

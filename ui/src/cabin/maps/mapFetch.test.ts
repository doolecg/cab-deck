import { afterEach, describe, expect, it, vi } from 'vitest'
import { mapFetch, setMapRequestHeaders, transformMapRequest } from './mapFetch'

afterEach(() => {
  setMapRequestHeaders(null)
  vi.unstubAllGlobals()
})

describe('mapFetch', () => {
  it('is fetch itself with no headers set (the cab)', async () => {
    const fetch = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetch)
    await mapFetch('https://haulnav.maps/europe/map.json')
    await mapFetch('https://haulnav.maps/europe/map.json', { cache: 'no-store' })
    expect(fetch).toHaveBeenNthCalledWith(1, 'https://haulnav.maps/europe/map.json')
    expect(fetch).toHaveBeenNthCalledWith(2, 'https://haulnav.maps/europe/map.json', { cache: 'no-store' })
    expect(transformMapRequest('https://haulnav.maps/europe/map.json')).toBeUndefined()
  })

  it('adds the headers set for a file, keeping the rest of the request', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}'))
    vi.stubGlobal('fetch', fetch)
    setMapRequestHeaders((url) => (url.includes('/maps/') ? { Authorization: 'Bearer abc' } : undefined))
    await mapFetch('/maps/europe/map.json', { cache: 'no-store' })
    const init = fetch.mock.calls[0][1]
    expect(init?.cache).toBe('no-store')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer abc')
    expect(transformMapRequest('/maps/europe/1/2/3.pbf')).toEqual({
      url: '/maps/europe/1/2/3.pbf',
      headers: { Authorization: 'Bearer abc' },
    })
    expect(transformMapRequest('/elsewhere')).toBeUndefined()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'

function storage(values: Record<string, string> = {}) {
  // The cab's store, which this puts the look in, reads the page around it.
  vi.stubGlobal('window', {})
  vi.stubGlobal('location', { search: '' })
  return {
    removeItem: (key: string) => void delete values[key],
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => {
      values[key] = value
    },
  }
}

describe('the phone map look', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('is road and detailed when nothing was kept, and puts that in the cab store', async () => {
    vi.stubGlobal('localStorage', storage())
    const { useCabin } = await import('../cabin/state/store')
    await import('./mapLook')
    expect(useCabin.getState().mapColours).toBe('road')
    expect(useCabin.getState().mapLook).toBe('detailed')
  })

  it('keeps what was chosen, and comes back as it was', async () => {
    const values: Record<string, string> = {}
    vi.stubGlobal('localStorage', storage(values))
    const first = await import('./mapLook')
    const { useCabin } = await import('../cabin/state/store')
    first.setMapColours('classic')
    first.setDriveLook('clean')
    expect(values).toMatchObject({ 'cabdeck.phone.mapColours': 'classic', 'cabdeck.phone.mapLook': 'clean' })
    expect(useCabin.getState().mapColours).toBe('classic')
    expect(useCabin.getState().mapLook).toBe('clean')

    vi.resetModules()
    const store = await import('../cabin/state/store')
    await import('./mapLook')
    expect(store.useCabin.getState().mapColours).toBe('classic')
    expect(store.useCabin.getState().mapLook).toBe('clean')
  })

  it('ignores what is not a choice', async () => {
    vi.stubGlobal('localStorage', storage({ 'cabdeck.phone.mapColours': 'neon', 'cabdeck.phone.mapLook': '3' }))
    const { loadMapLook } = await import('./mapLook')
    expect(loadMapLook()).toEqual({ colours: 'road', look: 'detailed' })
  })
})

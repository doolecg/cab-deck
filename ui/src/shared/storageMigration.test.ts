import { afterEach, describe, expect, it, vi } from 'vitest'
import { migrateStorage, RENAMED } from './storageMigration'

/** A browser's storage, as a Map. */
function storage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('migrateStorage', () => {
  it('copies a value to its new key and takes the old key out', () => {
    const s = storage({ 'haulnav.phone.token': 'abc', 'haulnav.recents': '{"state":1}' })
    expect(migrateStorage(s as unknown as Storage)).toBe(2)
    expect(s.items.get('cabdeck.phone.token')).toBe('abc')
    expect(s.items.get('cabdeck.recents')).toBe('{"state":1}')
    expect(s.items.has('haulnav.phone.token')).toBe(false)
    expect(s.items.has('haulnav.recents')).toBe(false)
  })

  it('never overwrites what the new key has, and still takes the old key out', () => {
    const s = storage({ 'haulnav.phone.voice': 'old', 'cabdeck.phone.voice': 'new' })
    migrateStorage(s as unknown as Storage)
    expect(s.items.get('cabdeck.phone.voice')).toBe('new')
    expect(s.items.has('haulnav.phone.voice')).toBe(false)
  })

  it('does nothing twice, and nothing when nothing is there', () => {
    const s = storage({ 'haulnav.phone.sheetOpen': '1', unrelated: 'kept' })
    expect(migrateStorage(s as unknown as Storage)).toBe(1)
    expect(migrateStorage(s as unknown as Storage)).toBe(0)
    expect(s.items.get('cabdeck.phone.sheetOpen')).toBe('1')
    expect(s.items.get('unrelated')).toBe('kept')
    expect(migrateStorage(storage() as unknown as Storage)).toBe(0)
  })

  it('leaves storage that is blocked as it is, without throwing', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    }
    expect(migrateStorage(blocked as unknown as Storage)).toBe(0)
  })

  it('goes on to the next key when one cannot be written (a full storage)', () => {
    const s = storage({ 'haulnav.recents': 'r', 'haulnav.phone.voice': 'v' })
    const real = s.setItem
    s.setItem = (key, value) => {
      if (key === 'cabdeck.recents') throw new Error('quota')
      real(key, value)
    }
    expect(migrateStorage(s as unknown as Storage)).toBe(1)
    expect(s.items.get('haulnav.recents')).toBe('r')
    expect(s.items.get('cabdeck.phone.voice')).toBe('v')
  })

  it('names every key under the new prefix, none under the old', () => {
    for (const [oldKey, newKey] of Object.entries(RENAMED)) {
      expect(oldKey).toMatch(/^haulnav[.-]/)
      expect(newKey).toMatch(/^cabdeck[.-]/)
    }
  })
})

describe('the pages, which run it first', () => {
  it('the cab store hydrates from the key Haulnav kept', async () => {
    const s = storage({
      'haulnav.cabin': JSON.stringify({ state: { hours24: false }, version: 3 }),
    })
    vi.stubGlobal('window', {})
    vi.stubGlobal('location', { search: '' })
    vi.stubGlobal('localStorage', s)
    await import('./runStorageMigration')
    const { useCabin } = await import('../cabin/state/store')
    expect(useCabin.getState().hours24).toBe(false)
    expect(s.items.has('haulnav.cabin')).toBe(false)
    expect(s.items.has('cabdeck.cabin')).toBe(true)
  })

  it('a phone paired before the rename is still paired', async () => {
    const s = storage({ 'haulnav.phone.token': 'the-token' })
    vi.stubGlobal('localStorage', s)
    await import('./runStorageMigration')
    const { keptToken } = await import('../phone/pairing')
    expect(keptToken()).toBe('the-token')
  })
})

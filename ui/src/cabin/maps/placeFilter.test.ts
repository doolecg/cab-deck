import { beforeEach, describe, expect, it, vi } from 'vitest'
import { lookRules } from './mapLooks'
import {
  FILTER_KINDS,
  showAllPlaces,
  showNoPlaces,
  toggleFilterKind,
  toggleKind,
  usePlaceFilter,
  validKinds,
} from './placeFilter'
import { PLACE_KINDS } from './placeIcons'

// Tests run in Node: a small localStorage, there before the store is made.
vi.hoisted(() => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    clear: () => kept.clear(),
  })
})

describe('the place filter', () => {
  beforeEach(() => {
    localStorage.clear()
    showAllPlaces()
  })

  it('offers only kinds that exist as places', () => {
    for (const kind of FILTER_KINDS) expect(PLACE_KINDS).toContain(kind)
  })

  it('starts as all, and toggles kinds on and off', () => {
    expect(usePlaceFilter.getState().kinds).toBeNull()
    toggleFilterKind('fuel')
    expect(usePlaceFilter.getState().kinds).toEqual(['fuel'])
    toggleFilterKind('hotel')
    expect(usePlaceFilter.getState().kinds).toEqual(['fuel', 'hotel'])
    toggleFilterKind('fuel')
    expect(usePlaceFilter.getState().kinds).toEqual(['hotel'])
    // Nothing left pressed: all again.
    toggleFilterKind('hotel')
    expect(usePlaceFilter.getState().kinds).toBeNull()
  })

  it('shows all or none', () => {
    showNoPlaces()
    expect(usePlaceFilter.getState().kinds).toEqual([])
    showAllPlaces()
    expect(usePlaceFilter.getState().kinds).toBeNull()
    expect(toggleKind([], 'fuel')).toEqual(['fuel'])
  })

  it('is kept', () => {
    toggleFilterKind('parking')
    expect(JSON.parse(localStorage.getItem('haulnav.placeFilter') ?? '{}').state.kinds).toEqual(['parking'])
  })

  it('drops what is not a kind', () => {
    expect(validKinds(['fuel', 'moon', 3])).toEqual(['fuel'])
    expect(validKinds('fuel')).toBeNull()
    expect(validKinds(undefined)).toBeNull()
  })

  it('is what the overview shows, and nothing else does', () => {
    expect(lookRules('overview', true, 'light', ['fuel']).placeKinds).toEqual(['fuel'])
    expect(lookRules('overview', true, 'light', null).placeKinds).toBeNull()
    expect(lookRules('overview', true, 'light', []).placeKinds).toEqual([])
    expect(lookRules('detailed', true, 'light', ['fuel']).placeKinds).toBeNull()
    expect(lookRules('clean', true, 'light', ['fuel']).placeKinds).not.toEqual(['fuel'])
  })
})

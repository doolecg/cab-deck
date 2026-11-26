import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { PLACE_KINDS, type PlaceKind } from './placeIcons'

/**
 * Which places the overview shows (browsing the map away from the truck; design 09 step 9). `null`: all of them; a list:
 * only those kinds (an empty list: none). Kept, so the choice is there the next time. Shared by the cab's chips
 * (PlaceFilter.tsx) and the phone's.
 */

/** The kinds the chips offer, in their order: what a driver looks for (each has a name in `text.destinations.kinds`). */
export const FILTER_KINDS: readonly PlaceKind[] = [
  'fuel',
  'parking',
  'service',
  'hotel',
  'weigh',
  'ferry',
  'train',
  'company',
  'dealer',
  'garage',
]

interface PlaceFilterState {
  kinds: PlaceKind[] | null
}

/** `value` as a list of place kinds, else `null`. */
export function validKinds(value: unknown): PlaceKind[] | null {
  if (!Array.isArray(value)) return null
  return value.filter((kind): kind is PlaceKind => PLACE_KINDS.includes(kind as PlaceKind))
}

export const usePlaceFilter = create<PlaceFilterState>()(
  persist((): PlaceFilterState => ({ kinds: null }), {
    name: 'haulnav.placeFilter',
    version: 1,
    storage: createJSONStorage(() => localStorage),
    partialize: (state) => ({ kinds: state.kinds }),
    // Whatever was kept that isn't a list of kinds is all of them.
    merge: (kept, current) => ({ ...current, kinds: validKinds((kept as Partial<PlaceFilterState> | null)?.kinds) }),
  }),
)

/** Tapping a chip: from all, shows only that kind; then adds or takes off kinds; with none left, it's all again. */
export function toggleKind(kinds: readonly PlaceKind[] | null, kind: PlaceKind): PlaceKind[] | null {
  if (!kinds) return [kind]
  const next = kinds.includes(kind) ? kinds.filter((one) => one !== kind) : [...kinds, kind]
  return next.length === 0 ? null : next
}

export const toggleFilterKind = (kind: PlaceKind) =>
  usePlaceFilter.setState({ kinds: toggleKind(usePlaceFilter.getState().kinds, kind) })

/** All the places, or none of them. */
export const showAllPlaces = () => usePlaceFilter.setState({ kinds: null })
export const showNoPlaces = () => usePlaceFilter.setState({ kinds: [] })

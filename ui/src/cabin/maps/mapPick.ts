import { create } from 'zustand'
import type { Destination } from './places'
import { metresBetween } from './projection'

/**
 * Tapping a place's pin on the map while browsing it (design 09 step 9): which place of the loaded list it is, and the
 * place picked for the screen to open its card on (the cab's search, the phone's search sheet).
 */

/** How far a pin may be from the place it stands for, metres. */
export const PICK_WITHIN = 30

/** The map's pin kinds that are a place of another kind in the list. */
const KIND_OF: Record<string, string> = { 'garage-sale': 'garage' }

/** The place of `kind` nearest `at` (lng, lat) within PICK_WITHIN, or `null`. */
export function placeAt(places: readonly Destination[], kind: string, at: [number, number]): Destination | null {
  const wanted = KIND_OF[kind] ?? kind
  let best: Destination | null = null
  let nearest = PICK_WITHIN
  for (const place of places) {
    if (place.kind !== wanted) continue
    const distance = metresBetween(place.at, at)
    if (distance <= nearest) {
      nearest = distance
      best = place
    }
  }
  return best
}

/** The place picked on the map and not opened yet (`null`: none). */
export const useMapPick = create<{ place: Destination | null }>()(() => ({ place: null }))

export const pickPlace = (place: Destination) => useMapPick.setState({ place })
export const clearPick = () => useMapPick.setState({ place: null })

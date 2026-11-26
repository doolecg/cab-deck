import { create } from 'zustand'
import type { Ahead } from '../cabin/maps/alongRoute'
import { type Destination, type DestinationKind, nearestOfKind, searchPlaces } from '../cabin/maps/places'

/**
 * The phone's place search: what it finds (the cab's own rule: on a route, only places along the rest of it), the kinds
 * its start offers, and whether it's open. Pure but for the two small stores.
 */

/** The kinds the search offers before anything is typed, in its order: what a driver stops for. */
export const homeKinds: DestinationKind[] = ['fuel', 'parking', 'service', 'hotel', 'city']

/** At most this many places along the route in a kind's list. */
export const AHEAD_RESULTS = 40

/** The places `query` finds, nearest first from the truck (`from`); on a route (`ahead`), only those beside the rest of
 * it, nearest along it first. None for an empty query. */
export function phoneResults(
  places: readonly Destination[],
  query: string,
  from: [number, number] | null,
  kinds: Record<DestinationKind, string>,
  ahead?: readonly Ahead[] | null,
): Destination[] {
  if (!ahead) return searchPlaces(places, query, from, kinds)
  const along = new Map(ahead.map(({ place, along }) => [place, along]))
  return searchPlaces([...along.keys()], query, from, kinds, (place) => along.get(place) ?? 0)
}

/** A kind's list: those along the route ahead (`ahead`), else the nearest to the truck. */
export function kindResults(
  places: readonly Destination[],
  kind: DestinationKind,
  from: [number, number] | null,
  ahead?: readonly Ahead[] | null,
): Destination[] {
  if (ahead) {
    return ahead
      .filter(({ place }) => place.kind === kind)
      .map(({ place }) => place)
      .slice(0, AHEAD_RESULTS)
  }
  return nearestOfKind(places, kind, from)
}

interface SearchState {
  open: boolean
  /** A place to open on its card (a stop chip), else the search's start. */
  place: Destination | null
}

export const useSearchOpen = create<SearchState>()(() => ({ open: false, place: null }))

/** Opens the search, on `place`'s card if given. */
export function openSearch(place: Destination | null = null): void {
  useSearchOpen.setState({ open: true, place })
}

export function closeSearch(): void {
  useSearchOpen.setState({ open: false, place: null })
}

/** What the last route change said (a toast over the map), until it's cleared. */
export const useRouteToast = create<{ message: string | null }>()(() => ({ message: null }))

let clearing: ReturnType<typeof setTimeout> | undefined

/** Says `message` for a few seconds. */
export function sayRoute(message: string, ms = 6000): void {
  clearTimeout(clearing)
  useRouteToast.setState({ message })
  clearing = setTimeout(() => useRouteToast.setState({ message: null }), ms)
}

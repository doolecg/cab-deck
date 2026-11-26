import { create } from 'zustand'

/**
 * A request for the Maps app's search panel to open, from a button elsewhere over the map (the trip card's add stop and
 * other routes): the panel (MapSearch.tsx) opens on each new count and has the number as it was when it mounted.
 */
export const useSearchRequest = create<{ count: number }>(() => ({ count: 0 }))

export function openMapSearch(): void {
  useSearchRequest.setState((state) => ({ count: state.count + 1 }))
}

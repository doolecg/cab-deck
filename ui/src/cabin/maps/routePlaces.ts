import type { Ahead } from './alongRoute'
import type { DestinationKind } from './places'

/**
 * The stops worth seeing along the route ahead, from far out: the map's own place icons only start at zoom 12,
 * so zoomed out for the whole route the fuel and rest stops would be gone just when the driver plans with them.
 * These few are drawn again from zoom 7 (style.ts routePlacesLayer), and the nearest of each sort of stop is
 * what the phone's chips say (phone/stopsAhead.ts).
 */

/** What is shown along the route: fuel, the places to rest the night or the break, and service stations. */
export const ROUTE_PLACE_KINDS: readonly DestinationKind[] = ['fuel', 'parking', 'hotel', 'service']
/** Where a driver stops to rest (the break and the night). */
export const REST_KINDS: readonly DestinationKind[] = ['parking', 'hotel']
/** At most this many pins: a route across Europe passes hundreds, which would cover the map it explains. */
export const ROUTE_PLACES_MOST = 60

/** A pin: a point with the kind of place it is and how far along the route. */
export interface RoutePlaceFeature {
  type: 'Feature'
  properties: { kind: string; along: number }
  geometry: { type: 'Point'; coordinates: [number, number] }
}

/** The pins of `ahead` (nearest along the route first): the first `most` of the kinds shown. */
export function routePlaceFeatures(ahead: readonly Ahead[], most = ROUTE_PLACES_MOST): RoutePlaceFeature[] {
  return ahead
    .filter(({ place }) => ROUTE_PLACE_KINDS.includes(place.kind))
    .sort((a, b) => a.along - b.along)
    .slice(0, most)
    .map(({ place, along }) => ({
      type: 'Feature' as const,
      properties: { kind: place.kind, along },
      geometry: { type: 'Point' as const, coordinates: place.at },
    }))
}

/** The next fuel stop and the next place to rest on the route ahead (`null`: none). */
export function nextStopsAhead(ahead: readonly Ahead[]): { fuel: Ahead | null; rest: Ahead | null } {
  const sorted = [...ahead].sort((a, b) => a.along - b.along)
  return {
    fuel: sorted.find(({ place }) => place.kind === 'fuel') ?? null,
    rest: sorted.find(({ place }) => REST_KINDS.includes(place.kind)) ?? null,
  }
}

import type { Ahead } from '../cabin/maps/alongRoute'
import { type Destination, distanceTo, nameOf, nearestOfKind } from '../cabin/maps/places'
import { REST_KINDS } from '../cabin/maps/routePlaces'
import type { Strings } from '../cabin/state/strings'
import { formatTripDistance } from '../shared/format'
import type { GaugeLevel } from '../shared/gauges'

/**
 * The next fuel stop and the next place to rest, as chips on the trip sheet: on a route, along it (the live map's
 * `useRouteAhead`, from the stops beside the rest of the route); with none, the nearest in a straight line. Pure: the
 * words are MapScreen's, from phone/strings.ts.
 */

export interface StopChip {
  kind: 'fuel' | 'rest'
  /** The place, to open its card (search.ts). */
  place: Destination
  name: string
  /** How far, as the cab writes distances. */
  distance: string
  /** Along the route (else the nearest in a straight line). */
  onRoute: boolean
  /** The fuel or rest ring says it's low or due: the chip stays on the compact sheet, then. */
  urgent: boolean
}

export interface StopChipsInput {
  route: { fuel: Ahead | null; rest: Ahead | null } | null
  nearest: { fuel: Destination | null; rest: Destination | null; from: [number, number] | null }
  fuelLevel: GaugeLevel
  restLevel: GaugeLevel
  /** The map's scale between cities (the game's distances are this much longer than its ground). */
  scale: number
  mph: boolean
  text: Strings
}

const low = (level: GaugeLevel) => level === 'warn' || level === 'bad'

/** The nearest fuel stop and the nearest place to rest to `from` (lng, lat), straight-line. */
export function nearestStops(
  places: readonly Destination[] | null | undefined,
  from: [number, number] | null,
): { fuel: Destination | null; rest: Destination | null } {
  if (!places || !from) return { fuel: null, rest: null }
  const rest = REST_KINDS.map((kind) => nearestOfKind(places, kind, from, 1)[0] ?? null)
    .filter((place): place is Destination => place !== null)
    .sort((a, b) => distanceTo(a, from) - distanceTo(b, from))[0]
  return { fuel: nearestOfKind(places, 'fuel', from, 1)[0] ?? null, rest: rest ?? null }
}

/** The chips to show: fuel first, then rest; a kind with no stop to name has none. */
export function stopChips({ route, nearest, fuelLevel, restLevel, scale, mph, text }: StopChipsInput): StopChip[] {
  const chips: StopChip[] = []
  const add = (kind: 'fuel' | 'rest', level: GaugeLevel) => {
    const ahead = route?.[kind] ?? null
    const near = nearest[kind]
    // On a route, only the stops along it: a chip for the nearest one behind the truck would send it back.
    const place = ahead?.place ?? (route ? null : near)
    if (!place) return
    const metres = ahead ? ahead.along : distanceTo(place, nearest.from)
    if (!Number.isFinite(metres)) return
    chips.push({
      kind,
      place,
      name: nameOf(place, text.destinations.kinds[place.kind]),
      distance: formatTripDistance(metres * scale, text.decimal, mph),
      onRoute: ahead !== null,
      urgent: low(level),
    })
  }
  add('fuel', fuelLevel)
  add('rest', restLevel)
  return chips
}

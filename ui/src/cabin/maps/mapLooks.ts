import type { Appearance } from '../state/appearance'
import type { DriveLook } from './mapLookTypes'
import type { PlaceKind } from './placeIcons'

/** What the map is showing: the player's drive look, or the overview (browsing the map away from the truck, the phone's
 * whole-route view, the routes offered before Go). */
export type MapLook = DriveLook | 'overview'

/** The places a clean map keeps: what a driver stops for along the way (design 09 section 1). */
export const ROUTE_KINDS: readonly PlaceKind[] = ['fuel', 'parking', 'service', 'toll', 'ferry', 'train', 'border']

/** How the map is drawn in a look. */
export interface LookRules {
  /** The buildings: none, flat, or raised (the player's own choice, `mapBuildings`, where the look shows any). */
  buildings: 'off' | 'flat' | 'raised'
  /** The quiet palette (palettes.ts `quieted`): the land and the small roads pulled back. */
  quiet: boolean
  /** A soft glow round the route. */
  routeGlow: boolean
  /** Step 8: the next turn drawn on the route, the traffic lights on it, and the lane arrows before it. */
  turnArrow: boolean
  trafficLights: boolean
  laneArrows: boolean
  /** The kinds of place shown (`null`: all, or the overview's filter, step 9). */
  placeKinds: readonly PlaceKind[] | null
}

/**
 * The look as the map shows it now. Browsing, whatever the look while driving, is the overview. The phone's whole-route
 * overview and the routes offered before Go are browsing too (the map is away from the truck), so they get it as well.
 */
export const activeLook = (drive: DriveLook, browsing: boolean): MapLook => (browsing ? 'overview' : drive)

/** What `look` draws, given the player's buildings setting (`raised`: 3D buildings on), the map's appearance and the
 * overview's place filter (placeFilter.ts; `null`: all). */
export function lookRules(
  look: MapLook,
  raised: boolean,
  appearance: Appearance,
  filter: readonly PlaceKind[] | null = null,
): LookRules {
  const buildings = raised ? 'raised' : 'flat'
  switch (look) {
    case 'clean':
      return {
        buildings: 'off',
        quiet: true,
        routeGlow: true,
        turnArrow: false,
        trafficLights: false,
        laneArrows: false,
        placeKinds: ROUTE_KINDS,
      }
    case 'detailed':
      return {
        buildings,
        quiet: false,
        routeGlow: appearance === 'dark',
        turnArrow: true,
        trafficLights: true,
        // The lanes show on the turn card only: painted on the road they were clutter (owner 2026-11-27).
        laneArrows: false,
        placeKinds: null,
      }
    case 'overview':
      return {
        buildings,
        quiet: false,
        routeGlow: false,
        turnArrow: false,
        trafficLights: false,
        laneArrows: false,
        placeKinds: filter,
      }
  }
}

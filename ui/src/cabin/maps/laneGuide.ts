import type { Maneuver } from './guidance'
import type { Point } from './route'

/**
 * The lanes before a turn, as the host sends them (crates/mapdata lane_guide.rs, in a `routePaths`
 * maneuver's fifth element): each lane's arrows as a bit mask, where it starts, and whether the route can
 * use it (lit). Lanes run left to right as the driver faces the way in. The cab and the phone draw them
 * as a strip under the turn (LaneStrip.tsx); the map draws them on the road later.
 *
 * Strict on purpose: the strip is a driving aid, so anything that doesn't look right shows no strip at
 * all, never a wrong one.
 */

export type LaneArrow = 'u-turn' | 'left' | 'slight-left' | 'straight' | 'slight-right' | 'right'

/** The arrows' bits, as the host sets them, in the order the strip draws them. */
const ARROW_BITS: readonly [bit: number, arrow: LaneArrow][] = [
  [1, 'u-turn'],
  [2, 'left'],
  [4, 'slight-left'],
  [8, 'straight'],
  [16, 'slight-right'],
  [32, 'right'],
]

const MAX_MASK = 63
/** A guide has this many lanes, at least and at most (a single lane says nothing; more is a junction
 * the host misread). */
const MIN_LANES = 2
const MAX_LANES = 8

export interface GuideLane {
  /** What the lane's arrows say, never empty. */
  arrows: LaneArrow[]
  /** The route can use this lane. */
  lit: boolean
  /** Where it starts, game metres. */
  at: Point
}

export interface LaneGuide {
  lanes: GuideLane[]
  /** The way in, a unit vector. */
  way: Point
}

/** The lanes' arrows named from a mask (bits outside the six are ignored). */
export function arrowsOf(mask: number): LaneArrow[] {
  return ARROW_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, arrow]) => arrow)
}

/** The mask of a lane's arrows (`arrowsOf` the other way). */
export function maskOf(arrows: readonly LaneArrow[]): number {
  return ARROW_BITS.reduce((mask, [bit, arrow]) => (arrows.includes(arrow) ? mask | bit : mask), 0)
}

function pointOf(raw: unknown): Point | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null
  const [x, z] = raw
  return Number.isFinite(x) && Number.isFinite(z) ? [x as number, z as number] : null
}

/** The guide in a maneuver's fifth element, or `null` for none or anything not quite right: a lane with no
 * arrows, lists of different lengths, fewer than 2 or more than 8 lanes, or a number that isn't one. */
export function laneGuideOf(raw: unknown): LaneGuide | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { arrows, at, lit, way } = raw as Record<string, unknown>
  if (!Array.isArray(arrows) || !Array.isArray(at) || !Array.isArray(lit)) return null
  const count = arrows.length
  if (count < MIN_LANES || count > MAX_LANES || at.length !== count || lit.length !== count) return null
  const direction = pointOf(way)
  if (!direction) return null
  const lanes: GuideLane[] = []
  for (let i = 0; i < count; i++) {
    const mask = arrows[i]
    const start = pointOf(at[i])
    if (typeof mask !== 'number' || !Number.isInteger(mask) || mask < 1 || mask > MAX_MASK) return null
    if (!start || typeof lit[i] !== 'boolean') return null
    lanes.push({ arrows: arrowsOf(mask), lit: lit[i] as boolean, at: start })
  }
  return { lanes, way: direction }
}

/** Show the lanes from this far before the turn, metres (as the game counts them). */
export const LANES_WITHIN = 2000

/** The lanes to show for a turn `distance` away: none without a guide, when it's further than
 * `LANES_WITHIN`, or when every lane will do (nothing to choose between). */
export function laneStripOf(maneuver: Maneuver, distance: number): GuideLane[] | null {
  const guide = maneuver.lanes
  if (!guide || distance > LANES_WITHIN) return null
  return guide.lanes.every((lane) => lane.lit) ? null : guide.lanes
}

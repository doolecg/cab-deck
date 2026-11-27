import { guidanceOf, type Maneuver } from './guidance'
import { maskOf } from './laneGuide'
import { changeStretch } from './laneShift'
import { laneArrowName, stopPinName } from './markIcons'
import type { LookRules } from './mapLooks'
import { toLngLat } from './projection'
import { cutRaised, type Point, type RaisedLine, type RouteNode, routeSpans, type Spans } from './route'
import { stopPins } from './routeLegs'

/**
 * The marks on the route (design 09, step 8): the next turn drawn as an arrow along the road, the lane arrows painted on
 * the road before it, and the traffic lights on the way. Which of them show is the look's say (mapLooks.ts); the
 * map's source (style.ts `ROUTE_MARKS_SOURCE`) takes the result as it is, and liveMap.ts `syncRouteMarks` redraws it when
 * the route, the node ahead, the look or one of the distances below changes.
 */

/** The turn arrow shows this close to the turn, metres (as the game counts them), and the lane arrows this close. */
export const TURN_ARROW_WITHIN = 800
export const LANE_ARROWS_WITHIN = 600
/** How far the turn arrow runs before and after the junction's own way through it, metres. */
export const TURN_ARROW_LEAD = 30
/** How far before the stop line the lane arrows are painted, metres. */
export const LANE_ARROWS_BEFORE = 12
/** Lane changes are marked this far ahead of the truck, metres. */
export const LANE_CHANGE_WITHIN = 500
/** The most traffic lights shown at once. */
export const MAX_SIGNALS = 10

/** The marks as GeoJSON (the map's source takes it as it is). */
export interface MarkFeature {
  type: 'Feature'
  properties: Record<string, string | number>
  geometry: { type: 'Point'; coordinates: [number, number] } | { type: 'LineString'; coordinates: [number, number][] }
}
export interface MarkCollection {
  type: 'FeatureCollection'
  features: MarkFeature[]
  /** The turn's line where it's on a raised road, with heights: drawn up there (raisedRoads.ts), not on the ground. */
  raised?: RaisedLine[]
}

/** The part of a route the marks need. */
export interface MarksRoute {
  id: number
  nodes: readonly RouteNode[]
  distances: readonly number[]
  paths: ReadonlyMap<number, Point[]>
  maneuvers: readonly Maneuver[]
  shifts: ReadonlyMap<number, number>
  signals: readonly { node: number; at: Point }[]
  /** The player's stops along the route (the host's `routeStops`: node indices, ascending); none if left out. */
  stops?: readonly number[]
}

/** The turn ahead and how far it is (as guidance does), or `null` when the route is done. */
export function nextTurn(
  route: Pick<MarksRoute, 'distances' | 'maneuvers'>,
  next: number,
  distanceLeft: number,
): { maneuver: Maneuver; distance: number } | null {
  const guidance = guidanceOf(route.distances, route.maneuvers, next, distanceLeft)
  return guidance?.step.kind === 'turn' ? { maneuver: guidance.step.maneuver, distance: guidance.distance } : null
}

/** Which marks are due at this distance to the turn: part of the key `syncRouteMarks` redraws on. */
export function marksBand(distance: number | null): string {
  if (distance === null) return '-'
  return `${distance < TURN_ARROW_WITHIN ? 't' : ''}${distance < LANE_ARROWS_WITHIN ? 'l' : ''}` || '-'
}

const length = (points: readonly Point[]) =>
  points.reduce(
    (sum, point, i) => (i === 0 ? 0 : sum + Math.hypot(point[0] - points[i - 1][0], point[1] - points[i - 1][1])),
    0,
  )

/** The last `metres` of `points` (all of them if they're shorter), cut exactly. */
export function tailOf(points: readonly Point[], metres: number): Point[] {
  const kept: Point[] = []
  let left = metres
  for (let i = points.length - 1; i > 0 && left > 0; i--) {
    const [a, b] = [points[i - 1], points[i]]
    const step = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (kept.length === 0) kept.push(b)
    if (step >= left) {
      const share = left / step
      kept.push([b[0] + (a[0] - b[0]) * share, b[1] + (a[1] - b[1]) * share])
      left = 0
    } else {
      kept.push(a)
      left -= step
    }
  }
  return kept.reverse()
}

/** The first `metres` of `points`, cut exactly. */
export function headOf(points: readonly Point[], metres: number): Point[] {
  return tailOf([...points].reverse(), metres).reverse()
}

/** Joins lines end to start, dropping a point repeated where they meet. */
function joined(lines: readonly (readonly Point[])[]): Point[] {
  const out: Point[] = []
  for (const line of lines) {
    for (const point of line) {
      const last = out.at(-1)
      if (!last || last[0] !== point[0] || last[1] !== point[1]) out.push(point)
    }
  }
  return out
}

/** A compass bearing in degrees (clockwise from north) of a way on the ground (x east, z south). */
export function bearingOfWay(way: Point): number {
  return (Math.atan2(way[0], -way[1]) * 180) / Math.PI
}

/** The way a line ends going (unit vector), or `null` for a line with no length. */
function endWay(line: readonly Point[]): Point | null {
  for (let i = line.length - 1; i > 0; i--) {
    const [dx, dz] = [line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]]
    const step = Math.hypot(dx, dz)
    if (step > 0.01) return [dx / step, dz / step]
  }
  return null
}

/** The turn's line: its way through the junction (the spans' own, smoothed), with `TURN_ARROW_LEAD` metres of the
 * road before and after it; none for a turn with no way through. */
function arrowLine(all: Spans, node: number): Point[] {
  const through = all[node]
  if (!through || through.length < 2) return []
  return joined([tailOf(all[node - 1] ?? [], TURN_ARROW_LEAD), through, headOf(all[node + 1] ?? [], TURN_ARROW_LEAD)])
}

/** Each point's height for `cutRaised`: a point made along the way (cut from a line) takes its neighbour's. */
function heightsAlong(
  line: readonly Point[],
  heightOf: (point: Point) => number | undefined,
): (point: Point) => number {
  const known = line.map(heightOf)
  const filled = known.map((height, i) => height ?? known[i + 1] ?? known[i - 1] ?? 0)
  const of = new Map(line.map((point, i) => [point, filled[i]]))
  return (point) => of.get(point) ?? 0
}

/** `line` from the point on it nearest `point` on: what's left of it ahead of a truck there. */
export function fromNearest(line: readonly Point[], point: Point): Point[] {
  let best = { distance: Infinity, index: 0, at: line[0] }
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]]
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]]
    const squared = dx * dx + dz * dz
    const t = squared > 0 ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / squared)) : 0
    const on: Point = [a[0] + dx * t, a[1] + dz * t]
    const distance = Math.hypot(point[0] - on[0], point[1] - on[1])
    if (distance < best.distance) best = { distance, index: i, at: on }
  }
  return line.length < 2 ? [...line] : [best.at, ...line.slice(best.index)]
}

const lngLats = (line: readonly Point[]) => line.map(([x, z]) => toLngLat(x, z))

/**
 * The marks as GeoJSON for a truck before node `next` with `distanceLeft` to go, as `rules` allow:
 * - `turn-arrow`: a line along the turn's way through its junction, with `TURN_ARROW_LEAD` metres of the road before
 *   and after it, when the turn is under `TURN_ARROW_WITHIN`; and `turn-arrow-head`, a point at its end with its `bearing`.
 * - `lane-arrow`: one point per lane of the next turn, `LANE_ARROWS_BEFORE` metres before the lane's start (the stop
 *   line) back along the way in, with the lane's `mask`, whether it's `lit` (the route can use it), the `bearing` of the
 *   way in and the image's name, when the turn is under `LANE_ARROWS_WITHIN`.
 * - `lane-change`: the stretch of each lane change (route shifts, laneShift.ts) within `LANE_CHANGE_WITHIN` ahead, drawn
 *   as a pale band under the route so the drift across lanes reads, when the look draws the turn arrow.
 *   Each has the `side` the lane moves to (1 right, -1 left, from the shifts at its two ends), for the chevrons drawn on it.
 * - `stop`: a pin per stop of the player's still ahead (`stops`), numbered from 1 along the whole route, with its `image`.
 * - `signal`: the traffic lights from the node behind the truck on, the first `MAX_SIGNALS`.
 *
 * `spans` are the route's, if the caller has them already; else drawn from `route`. The turn's way is the span that
 * starts at the turn's node (the junction's own path in `paths` where the host has found it, the road curve until then).
 */
export function routeMarks(
  route: MarksRoute,
  next: number,
  distanceLeft: number,
  rules: Pick<LookRules, 'turnArrow' | 'trafficLights' | 'laneArrows'>,
  spans?: Spans,
  at?: { span: number; at: Point },
  heightOf?: (point: Point) => number | undefined,
): MarkCollection {
  const features: MarkFeature[] = []
  const raised: RaisedLine[] = []
  const turn = nextTurn(route, next, distanceLeft)
  if (rules.turnArrow) {
    const all = spans ?? routeSpans(route.nodes, route.paths, route.shifts)
    // The turn just taken stays while the truck is still on its line, eaten from behind as the truck drives it
    // (owner 2026-11-27: it cut off all at once).
    const taken = at
      ? route.maneuvers.find((maneuver) => maneuver.node === at.span - 1 && maneuver !== turn?.maneuver)
      : undefined
    const arrows = [...(taken ? [taken] : []), ...(turn && turn.distance < TURN_ARROW_WITHIN ? [turn.maneuver] : [])]
    for (const maneuver of arrows) {
      const full = arrowLine(all, maneuver.node)
      const line = at && at.span >= maneuver.node - 1 ? fromNearest(full, at.at) : full
      const way = endWay(line)
      if (!way || length(line) <= 0) continue
      const cut = heightOf ? cutRaised(line, heightsAlong(line, heightOf)) : { flat: [line], raised: [] }
      raised.push(...cut.raised)
      for (const flat of cut.flat) {
        features.push({
          type: 'Feature',
          properties: { kind: 'turn-arrow' },
          geometry: { type: 'LineString', coordinates: lngLats(flat) },
        })
      }
      features.push({
        type: 'Feature',
        properties: { kind: 'turn-arrow-head', bearing: bearingOfWay(way) },
        geometry: { type: 'Point', coordinates: toLngLat(...line[line.length - 1]) },
      })
    }
  }
  if (rules.turnArrow) {
    const all = spans ?? routeSpans(route.nodes, route.paths, route.shifts)
    let ahead = 0
    for (let i = Math.max(0, next - 1); i < all.length && ahead < LANE_CHANGE_WITHIN; i++) {
      const span = all[i]
      if (!route.paths.has(i)) {
        const [from, to] = [route.shifts.get(i) ?? 0, route.shifts.get(i + 1) ?? 0]
        const stretch = changeStretch(span, from, to)
        if (stretch)
          features.push({
            type: 'Feature',
            properties: { kind: 'lane-change', side: to > from ? 1 : -1 },
            geometry: { type: 'LineString', coordinates: lngLats(stretch) },
          })
      }
      ahead += length(span)
    }
  }
  const guide = turn?.maneuver.lanes
  if (turn && guide && rules.laneArrows && turn.distance < LANE_ARROWS_WITHIN) {
    const bearing = bearingOfWay(guide.way)
    for (const lane of guide.lanes) {
      const at: Point = [lane.at[0] - guide.way[0] * LANE_ARROWS_BEFORE, lane.at[1] - guide.way[1] * LANE_ARROWS_BEFORE]
      const mask = maskOf(lane.arrows)
      features.push({
        type: 'Feature',
        properties: {
          kind: 'lane-arrow',
          mask,
          lit: lane.lit ? 'on' : 'off',
          bearing,
          image: laneArrowName(mask, lane.lit),
        },
        geometry: { type: 'Point', coordinates: toLngLat(...at) },
      })
    }
  }
  if (rules.trafficLights) {
    for (const signal of [...route.signals]
      .filter((s) => s.node >= next - 1)
      .sort((a, b) => a.node - b.node)
      .slice(0, MAX_SIGNALS)) {
      features.push({
        type: 'Feature',
        properties: { kind: 'signal' },
        geometry: { type: 'Point', coordinates: toLngLat(...signal.at) },
      })
    }
  }
  for (const pin of stopPins(route.nodes, route.stops ?? [])) {
    if (pin.index < next) continue
    features.push({
      type: 'Feature',
      properties: { kind: 'stop', number: pin.number, image: stopPinName(pin.number) },
      geometry: { type: 'Point', coordinates: toLngLat(...pin.at) },
    })
  }
  return raised.length > 0 ? { type: 'FeatureCollection', features, raised } : { type: 'FeatureCollection', features }
}

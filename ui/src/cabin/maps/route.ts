/**
 * The game's GPS route as a line on the map. The host reads the route the game plans (its map nodes in
 * order, every node of every road on the way: crates/host route.rs) and the page draws it along the
 * roads: between two nodes the game's own road curve (a cubic Hermite curve leaving and arriving along
 * the nodes' directions, tangents as long as the distance between them, as crates/mapdata geometry.rs
 * draws the roads), so the line lies on the road it follows. Through a junction (from one of its ends to
 * another) it takes the junction's own lanes, round a roundabout the way traffic goes, once the host has
 * found them in the game's files (crates/mapdata junctions.rs); until then the same curve stands in. The
 * game's route runs on its roads' lines, which on a road drawn as two carriageways (a motorway) is the
 * central reservation: the host says how far across each node to run (on the carriageway driven on), and
 * the line runs there, easing between nodes.
 *
 * The part already driven isn't drawn: the line starts where the truck is on the road, as on Apple's
 * (and, until the truck reaches the node the game plans from, from the truck to it: approachLine).
 * And on the route, the truck is shown on it (snapToRoute): in the middle of the road whatever lane it's
 * in, as real navigation does.
 */
import { shiftAt } from './laneShift'

/** A point on the game's ground, metres (x east, z south). */
export type Point = [x: number, z: number]

/** A map node of the route: where it is and its direction (either way along the road). */
export interface RouteNode {
  position: Point
  forward: Point
}

/** The route between consecutive nodes: `spans[i]` runs from node `i` to node `i + 1`, as points. */
export type Spans = Point[][]

/**
 * The route's spans: the ways through junctions where `paths` has them (by the node each starts at, already
 * ending where the route runs), the road curve elsewhere, moved `shifts` metres to the right of the way
 * the route goes at each of its nodes (easing between them over a smooth S-curve, laneShift.ts). A node's direction is the road's, which may
 * point either way: each is turned to face along the route (the way from the node before it to the node
 * after it).
 */
export function routeSpans(
  nodes: readonly RouteNode[],
  paths: ReadonlyMap<number, Point[]> = new Map(),
  shifts: ReadonlyMap<number, number> = new Map(),
): Spans {
  const along = nodes.map((node, i) => {
    const before = nodes[i - 1]?.position
    const after = nodes[i + 1]?.position
    const travel = add(
      before ? unit(sub(node.position, before)) : [0, 0],
      after ? unit(sub(after, node.position)) : [0, 0],
    )
    return dot(node.forward, travel) < 0 ? scale(node.forward, -1) : node.forward
  })
  const spans = nodes.slice(1).map((node, i) => {
    const path = paths.get(i)
    if (path) return smoothLine(path)
    const curve = roadCurve(nodes[i].position, along[i], node.position, along[i + 1])
    const [from, to] = [shifts.get(i) ?? 0, shifts.get(i + 1) ?? 0]
    return from === 0 && to === 0 ? curve : offsetLine(curve, from, to)
  })
  return roundJoins(spans)
}

/**
 * The spans with the corners where they meet rounded off the same way (`cornerCurve`): a junction's way and the road it
 * joins rarely leave in quite the same direction, which drew a kink at each junction (owner 2026-11-27). The two spans
 * still meet at one point, the curve's middle, which they share, so the line has no gap.
 */
export function roundJoins(spans: Spans): Spans {
  const out = spans.map((span) => [...span])
  for (let i = 0; i + 1 < out.length; i++) {
    const [before, after] = [out[i], out[i + 1]]
    if (before.length < 2 || after.length < 2) continue
    const curve = cornerCurve(before[before.length - 2], before[before.length - 1], after[1], CORNER_ROUND_M)
    if (!curve) continue
    const half = Math.floor(curve.length / 2)
    out[i] = [...before.slice(0, -1), ...curve.slice(0, half + 1)]
    out[i + 1] = [curve[half], ...curve.slice(half + 1), ...after.slice(1)]
  }
  return out
}

/** How far back from a corner its curve starts, metres at most (less on a short piece: never past half of it). */
export const CORNER_ROUND_M = 12
/** How many points each corner's curve is drawn with: enough that no facet shows close up. */
const CORNER_SAMPLES = 12
/** Corners gentler than this (the cosine of the turn: about 2 degrees) are left as they are. */
const STRAIGHT = Math.cos((2 * Math.PI) / 180)

/** The corner at `corner` between the way in from `a` and the way out to `b`, as a quadratic Bézier with the corner as
 * its control point, from up to `cut` metres before it to as far after it (`null`: no corner worth rounding). */
function cornerCurve(a: Point, corner: Point, b: Point, cut: number): Point[] | null {
  const [inLength, outLength] = [Math.hypot(...sub(corner, a)), Math.hypot(...sub(b, corner))]
  if (inLength < 0.01 || outLength < 0.01) return null
  if (dot(unit(sub(corner, a)), unit(sub(b, corner))) > STRAIGHT) return null
  const length = Math.min(cut, inLength / 2, outLength / 2)
  const start = add(corner, scale(unit(sub(a, corner)), length))
  const end = add(corner, scale(unit(sub(b, corner)), length))
  return Array.from({ length: CORNER_SAMPLES + 1 }, (_, i): Point => {
    const t = i / CORNER_SAMPLES
    const u = 1 - t
    return [
      u * u * start[0] + 2 * u * t * corner[0] + t * t * end[0],
      u * u * start[1] + 2 * u * t * corner[1] + t * t * end[1],
    ]
  })
}

/**
 * `points` with every corner turned into a smooth curve (a Bézier, `cornerCurve`), the ends where they were: a
 * junction's way from the game is a few straight pieces, whose corners drew facets at the town look's zoom (owner
 * 2026-11-27: "use béziers").
 */
export function smoothLine(points: readonly Point[], cut = CORNER_ROUND_M): Point[] {
  if (points.length < 3) return points.map(([x, z]): Point => [x, z])
  const out: Point[] = [[points[0][0], points[0][1]]]
  for (let i = 1; i < points.length - 1; i++) {
    const curve = cornerCurve(points[i - 1], points[i], points[i + 1], cut)
    if (curve) out.push(...curve)
    else out.push([points[i][0], points[i][1]])
  }
  out.push([points[points.length - 1][0], points[points.length - 1][1]])
  return out
}

/** `points` moved to the right of the way they run (x east, z south), `from` metres at the first, S-curved (laneShift.ts) to
 * `to` at the last along them, each across the line there (along the bisector of its two segments). */
export function offsetLine(points: Point[], from: number, to: number): Point[] {
  const lengths = [0]
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(...sub(points[i], points[i - 1])))
  const total = lengths[lengths.length - 1]
  return points.map((point, i) => {
    const before = i > 0 ? unit(sub(point, points[i - 1])) : null
    const after = i + 1 < points.length ? unit(sub(points[i + 1], point)) : null
    const way = unit(add(before ?? [0, 0], after ?? [0, 0]))
    const shift = shiftAt(from, to, lengths[i], total)
    return [point[0] - way[1] * shift, point[1] + way[0] * shift]
  })
}

/**
 * The game's road curve from `p0` (leaving along `f0`) to `p1` (arriving along `f1`): about a point
 * every 8 m, as the map's roads (crates/mapdata geometry.rs road_curve).
 */
export function roadCurve(p0: Point, f0: Point, p1: Point, f1: Point): Point[] {
  const length = Math.hypot(p1[0] - p0[0], p1[1] - p0[1])
  const [m0, m1] = [scale(f0, length), scale(f1, length)]
  const segments = Math.min(64, Math.max(1, Math.ceil(length / 8)))
  const points: Point[] = []
  for (let i = 0; i <= segments; i++) {
    const s = i / segments
    const [s2, s3] = [s * s, s * s * s]
    const [h00, h10, h01, h11] = [2 * s3 - 3 * s2 + 1, s3 - 2 * s2 + s, -2 * s3 + 3 * s2, s3 - s2]
    points.push([
      h00 * p0[0] + h10 * m0[0] + h01 * p1[0] + h11 * m1[0],
      h00 * p0[1] + h10 * m0[1] + h01 * p1[1] + h11 * m1[1],
    ])
  }
  return points
}

/** Where the truck is along the route: on span `span`, at `at`, before its point `index + 1`, `distance`
 * metres from the truck. */
export interface Progress {
  span: number
  index: number
  at: Point
  distance: number
}

/** How many spans past the host's next node the truck is looked for: it reports every half second, and
 * the truck may pass a few short spans meanwhile. */
const SPANS_AHEAD = 3

/** A part of the route heading more than this far from the way the truck faces (the cosine: about 120°)
 * runs the other way: where the route comes back along the same road (a U-turn round a roundabout), its
 * way back lies right on its way there, and only the way the truck faces tells them apart. */
const AGAINST = -0.5

/**
 * Where the truck at `truck`, facing `facing` (a unit direction), is along the route: the nearest point of
 * the spans around `next` (the node ahead of it, as the host last reported) running its way (any, if none
 * does: say it has turned round off the route).
 */
export function progressOf(spans: Spans, next: number, truck: Point, facing?: Point): Progress | null {
  if (spans.length === 0) return null
  const first = Math.min(Math.max(next - 1, 0), spans.length - 1)
  const last = Math.min(first + SPANS_AHEAD, spans.length - 1)
  let along: Progress | null = null
  let any: Progress | null = null
  for (let span = first; span <= last; span++) {
    const points = spans[span]
    for (let index = 0; index < points.length - 1; index++) {
      const [a, b] = [points[index], points[index + 1]]
      const at = closestOnSegment(a, b, truck)
      const distance = Math.hypot(at[0] - truck[0], at[1] - truck[1])
      const candidate = { span, index, at, distance }
      // A tie goes to the later point: the truck is past a node it stands on.
      if (!any || distance <= any.distance) any = candidate
      const against = facing !== undefined && dot(unit(sub(b, a)), facing) < AGAINST
      if (!against && (!along || distance <= along.distance)) along = candidate
    }
  }
  return along ?? any
}

/** Within this distance of the route (metres), the truck is shown on it; beyond `SNAP_NONE`, where it
 * is; easing between the two, so leaving the route (or joining it) never jumps. A lane of a wide road is
 * well within it. */
const SNAP_FULL = 10
const SNAP_NONE = 18

/**
 * Where to show the truck at `truck` while it's on the route: in the middle of the road. (Facing its own
 * way: the truck's heading is smooth where the drawn line bends at a junction or at its points.)
 */
export function snapToRoute(progress: Progress, truck: Point): Point {
  const weight = snapWeight(progress)
  return [truck[0] + (progress.at[0] - truck[0]) * weight, truck[1] + (progress.at[1] - truck[1]) * weight]
}

/** The route ahead of the truck to the end of the span it's on. */
export function headLine(spans: Spans, progress: Progress): Point[] {
  return [progress.at, ...spans[progress.span].slice(progress.index + 1)]
}

/** The box round the route still ahead of the truck: where it is now, the rest of its span and every span after it,
 * as `[x0, z0, x1, z1]` metres; `null` with none of it (nothing ahead, no size). A loop, not `Math.min(...points)`:
 * a long route has too many points to spread. */
export function routeBoundsAhead(spans: Spans, progress: Progress): [number, number, number, number] | null {
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity]
  const take = ([x, z]: Point) => {
    ;[x0, x1, z0, z1] = [Math.min(x0, x), Math.max(x1, x), Math.min(z0, z), Math.max(z1, z)]
  }
  take(progress.at)
  const own = spans[progress.span]
  if (own) for (let i = progress.index + 1; i < own.length; i++) take(own[i])
  for (let s = progress.span + 1; s < spans.length; s++) for (const point of spans[s]) take(point)
  return x0 < x1 || z0 < z1 ? [x0, z0, x1, z1] : null
}

/** How far short of the route's first node the truck must be for the line to run to it from the truck,
 * metres (closer, it's there). */
const APPROACH_MIN = 1

/**
 * The line from the truck at `truck`, facing `facing` (a unit direction), to the route's start, while it's
 * still short of it (`progress` at the very start): the game plans its route from the node ahead of the
 * truck, which may lie a long road away, off the screen, and Apple's line starts at the car. Along the
 * road the truck is on, as the game's road curve runs (leaving the way the truck faces, arriving along the
 * route). `null` once the truck is on the route, or where it isn't heading for its start (turned round).
 */
export function approachLine(spans: Spans, progress: Progress, truck: Point, facing: Point): Point[] | null {
  const first = spans[0]
  if (progress.span !== 0 || progress.index !== 0 || !first || first.length < 2) return null
  const start = first[0]
  const way = unit(sub(first[1], start))
  const ahead = sub(start, truck)
  if (dot(ahead, way) < APPROACH_MIN || dot(ahead, facing) <= 0 || dot(way, facing) <= 0) return null
  return roadCurve(truck, facing, start, way)
}

/** A point's height drawn over the flat map (raisedRoads.ts), metres: those of the route's on raised roads, as found. */
export type Heights = ReadonlyMap<Point, number>

/** The raised road at a point, of those within `reach` of the height `near` in the game. */
export type SurfaceAt = (x: number, z: number, near: number, reach: number) => { drawn: number; game: number } | null

/** How far off the height it's expected at the route can be on a raised road, m: less than a road under it is. */
const ON_SURFACE = 4
/** The most of the route between two points on raised roads that's raised with them, not being on one itself, m: a
 * point in the gap between two faces, off a road's edge in a tight curve. */
const SURFACE_GAP = 30

/**
 * How high the points of `spans` are drawn: on the raised road each is on. Nothing else says which of the roads at a
 * place that is, so each span goes from its first node's height (`game`: the nodes') keeping to the surface it's found,
 * and failing that along the way to the next node's.
 */
export function routeHeights(spans: Spans, game: readonly number[], surfaceAt: SurfaceAt): Heights {
  const heights = new Map<Point, number>()
  spans.forEach((points, span) => {
    const [from, to] = [game[span] ?? 0, game[span + 1] ?? game[span] ?? 0]
    let known: number | null = null
    points.forEach((point, index) => {
      const guess = known ?? from + ((to - from) * index) / Math.max(points.length - 1, 1)
      const found = surfaceAt(point[0], point[1], guess, ON_SURFACE)
      known = found?.game ?? null
      if (found) heights.set(point, found.drawn)
    })
  })
  const line = spans.flat()
  let last = -1
  let gap = 0
  line.forEach((point, index) => {
    if (index > 0) gap += Math.hypot(point[0] - line[index - 1][0], point[1] - line[index - 1][1])
    const height = heights.get(point)
    if (height === undefined) return
    if (last >= 0 && index > last + 1 && gap <= SURFACE_GAP) {
      const start = heights.get(line[last]) ?? 0
      for (let i = last + 1; i < index; i++) {
        heights.set(line[i], start + ((height - start) * (i - last)) / (index - last))
      }
    }
    last = index
    gap = 0
  })
  return heights
}

/** How high the truck's place on the route is drawn: between the points it's between. */
export function heightOnSpan(points: readonly Point[], progress: Progress, heights: Heights): number {
  const [a, b] = [points[progress.index], points[progress.index + 1]]
  const [from, to] = [heights.get(a) ?? 0, heights.get(b) ?? 0]
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const along = Math.hypot(progress.at[0] - a[0], progress.at[1] - a[1])
  return length > 0 ? from + ((to - from) * along) / length : from
}

/** A stretch of the line on raised roads: x, z and how high it's drawn. */
export type RaisedLine = [x: number, z: number, height: number][]

/** `line` cut into what lies on the flat map and what's over it, each ending at the point the next starts from. */
export function cutRaised(
  line: Point[],
  heightOf: (point: Point) => number,
): { flat: Point[][]; raised: RaisedLine[] } {
  const flat: Point[][] = []
  const raised: RaisedLine[] = []
  const high = (index: number) => heightOf(line[index]) > 0
  let index = 0
  while (index < line.length) {
    const start = index
    if (high(index)) {
      while (index < line.length && high(index)) index++
      const stretch = line.slice(Math.max(start - 1, 0), Math.min(index + 1, line.length))
      raised.push(stretch.map((point) => [point[0], point[1], heightOf(point)]))
    } else {
      while (index < line.length && !high(index)) index++
      if (index - start > 1) flat.push(line.slice(start, index))
    }
  }
  return { flat, raised }
}

/** The route after the span `span` to its end (the head is drawn on its own, as the truck moves). */
export function restLine(spans: Spans, span: number): Point[] {
  return spans.slice(span + 1).flatMap((points, i) => (i === 0 ? points : points.slice(1)))
}

/** A line's length, m. */
function lineLength(line: readonly Point[]): number {
  let length = 0
  for (let i = 1; i < line.length; i++) length += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1])
  return length
}

/**
 * The route behind the truck (drawn grey), in two parts as the route ahead is: `drivenDone`, the spans before the one
 * it's on (redrawn only as it reaches the next, as `restLine`), and `drivenTail`, that span from its start to the truck
 * at `progress` (redrawn with the head, which starts where it ends, at `progress.at`). Each `[]` where there's nothing to
 * draw: a line of no length would draw as a dot (its round ends) under the puck. A new route starts at the truck (the
 * game plans it from there), so it has none until the truck moves along it: nothing of an old route's is kept.
 */
export function drivenDone(spans: Spans, span: number): Point[] {
  const done = spans.slice(0, span).flatMap((line, i) => (i === 0 ? line : line.slice(1)))
  return lineLength(done) > 0 ? done : []
}

export function drivenTail(spans: Spans, progress: Progress): Point[] {
  const points = spans[progress.span]
  const tail = points ? [...points.slice(0, progress.index + 1), progress.at] : []
  return lineLength(tail) > 0 ? tail : []
}

/** The last `metres` of the route behind the truck, ending where it is: its own span's start to it, and the spans before
 * as far back as needed (never the whole route driven). Empty short of the route's start. */
export function drivenTrail(spans: Spans, progress: Progress, metres: number): Point[] {
  const points: Point[] = [progress.at]
  let left = metres
  let span = progress.span
  let index = progress.index
  while (left > 0 && span >= 0) {
    const line = spans[span]
    for (let i = index; i >= 0 && left > 0; i--) {
      const last = points[points.length - 1]
      const point = line[i]
      const step = Math.hypot(point[0] - last[0], point[1] - last[1])
      if (step === 0) continue
      if (step >= left) {
        const share = left / step
        points.push([last[0] + (point[0] - last[0]) * share, last[1] + (point[1] - last[1]) * share])
        left = 0
      } else {
        points.push(point)
        left -= step
      }
    }
    span--
    index = span >= 0 ? spans[span].length - 2 : 0
  }
  return points.length > 1 ? points.reverse() : []
}

/** The point `metres` ahead of the truck along the route (the route's end, if that's nearer). */
export function pointAhead(spans: Spans, progress: Progress, metres: number): Point {
  let last = progress.at
  let left = metres
  let span = progress.span
  let index = progress.index + 1
  while (span < spans.length) {
    const line = spans[span]
    for (let i = index; i < line.length; i++) {
      const point = line[i]
      const step = Math.hypot(point[0] - last[0], point[1] - last[1])
      if (step >= left && step > 0) {
        const share = left / step
        return [last[0] + (point[0] - last[0]) * share, last[1] + (point[1] - last[1]) * share]
      }
      left -= step
      last = point
    }
    span++
    index = 1
  }
  return last
}

/** How much the truck is shown on the route, 0..1 (`snapToRoute`'s weight): 1 on it, 0 off it. */
export function snapWeight(progress: Progress): number {
  return Math.min(1, Math.max(0, (SNAP_NONE - progress.distance) / (SNAP_NONE - SNAP_FULL)))
}

/**
 * The route's way at the truck, as a compass bearing (degrees): along a chord from `ROUTE_WAY_M` behind it to as far
 * ahead, so it turns smoothly through a bend and never steps at the line's points. `null` with no length there.
 */
export const ROUTE_WAY_M = 5
export function routeBearing(spans: Spans, progress: Progress): number | null {
  const back = drivenTrail(spans, progress, ROUTE_WAY_M)[0] ?? progress.at
  const ahead = pointAhead(spans, progress, ROUTE_WAY_M)
  const [dx, dz] = [ahead[0] - back[0], ahead[1] - back[1]]
  if (Math.hypot(dx, dz) < 0.5) return null
  return (Math.atan2(dx, -dz) * 180) / Math.PI
}

/** The route from the span `span` on, as far as `metres` along it (the route ahead of a truck on that span). */
export function routeAhead(spans: Spans, span: number, metres: number): Point[] {
  const line = spans.slice(span).flatMap((points, i) => (i === 0 ? points : points.slice(1)))
  if (line.length < 2) return line
  const ahead: Point[] = [line[0]]
  let left = metres
  for (let i = 1; i < line.length && left > 0; i++) {
    const [a, b] = [line[i - 1], line[i]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length <= left) {
      ahead.push(b)
    } else {
      const t = left / length
      ahead.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
    left -= length
  }
  return ahead
}

function closestOnSegment(a: Point, b: Point, p: Point): Point {
  const ab = sub(b, a)
  const length2 = dot(ab, ab)
  const t = length2 === 0 ? 0 : Math.min(1, Math.max(0, dot(sub(p, a), ab) / length2))
  return [a[0] + ab[0] * t, a[1] + ab[1] * t]
}

function add(a: Point, b: Point): Point {
  return [a[0] + b[0], a[1] + b[1]]
}

function sub(a: Point, b: Point): Point {
  return [a[0] - b[0], a[1] - b[1]]
}

function scale(a: Point, k: number): Point {
  return [a[0] * k, a[1] * k]
}

function dot(a: Point, b: Point): number {
  return a[0] * b[0] + a[1] * b[1]
}

function unit(a: Point): Point {
  const length = Math.hypot(a[0], a[1])
  return length === 0 ? [0, 0] : [a[0] / length, a[1] / length]
}

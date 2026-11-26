import type { Point, RouteNode, Spans } from './route'

/**
 * The route's legs: the stretches between the player's stops (the host's `routeStops`: the indices of the map nodes the
 * player added with Add stop, ascending, never the destination). Span `i` runs from node `i` to node `i + 1`, so a stop
 * at node `s` ends the leg of span `s - 1` and starts the next leg with span `s`. Every other leg is drawn in the route's
 * alternate shade (palettes.ts `routeAlt`), so the stops read as the places the route changes colour.
 *
 * The game offers nothing else to split a route by: a job's pickup isn't on the GPS route (it leads to the delivery
 * alone), and the bus DLC's stops aren't in the telemetry SDK (see docs on `bus_job`).
 */

/** Which leg (from 0) span `span` is in: the number of stops at or before its first node. */
export function legOfSpan(stops: readonly number[], span: number): number {
  let leg = 0
  for (const stop of stops) if (stop <= span) leg++
  return leg
}

/** Whether a leg is drawn in the alternate shade (every other one, the first in the route's own). */
export const isAltLeg = (leg: number): boolean => leg % 2 === 1

/** A stretch of the route in one leg, as one line. */
export interface LegLine {
  leg: number
  line: Point[]
}

/**
 * The route from span `from` on, as one line per leg (joined end to start, a point repeated where spans meet dropped).
 * With no stops, a single leg: the line as `restLine` (route.ts) would be, when `from` is the span after the head's.
 */
export function legLines(spans: Spans, from: number, stops: readonly number[]): LegLine[] {
  const legs: LegLine[] = []
  for (let span = Math.max(from, 0); span < spans.length; span++) {
    const leg = legOfSpan(stops, span)
    const points = spans[span]
    const last = legs.at(-1)
    if (last && last.leg === leg) last.line.push(...points.slice(1))
    else legs.push({ leg, line: [...points] })
  }
  return legs.filter(({ line }) => line.length > 1)
}

/** The stops that are on the route's nodes, with where each is: the index in the route and the place (not the last node,
 * which is the destination, nor an index past the route). Numbered from 1 in route order, as the pins show them. */
export function stopPins(
  nodes: readonly Pick<RouteNode, 'position'>[],
  stops: readonly number[],
): { index: number; number: number; at: Point }[] {
  const pins: { index: number; number: number; at: Point }[] = []
  for (const index of [...new Set(stops)].sort((a, b) => a - b)) {
    const node = nodes[index]
    if (!node || index + 1 >= nodes.length || index < 1) continue
    pins.push({ index, number: pins.length + 1, at: node.position })
  }
  return pins
}

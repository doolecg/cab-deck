import type { Point } from './route'

/**
 * The bends along a route line worth a warning: where the way it runs turns by `BEND_MIN_TURN` degrees or more within
 * `BEND_WINDOW` metres (a curve of about 130 m radius or tighter). Motorway sweeps and lane changes stay under it, so
 * the route's white chevrons (style.ts `bend-chevrons`) only show where the driver has to steer (owner 2026-11-27).
 */

/** How far along the line a turn is measured over, metres. */
export const BEND_WINDOW = 40
/** How much the way must turn over the window to be a bend, degrees. */
export const BEND_MIN_TURN = 18
/** Bends shorter than this (metres) are left out: a kink in the data, not a bend to steer. */
export const BEND_MIN_LENGTH = 20

/** The stretches of `points` (x east, z south) that are bends, each a line of its own points. */
export function bendStretches(points: readonly Point[]): Point[][] {
  if (points.length < 3) return []
  const lengths = [0]
  for (let i = 1; i < points.length; i++)
    lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  // The way each segment runs (radians), `null` for one with no length.
  const ways = points.slice(1).map((b, i) => {
    const [dx, dz] = [b[0] - points[i][0], b[1] - points[i][1]]
    return Math.hypot(dx, dz) > 0.01 ? Math.atan2(dz, dx) : null
  })
  const marked = new Array<boolean>(ways.length).fill(false)
  for (let k = 0; k < ways.length; k++) {
    const from = ways[k]
    if (from === null) continue
    // The last segment that starts within the window from this one's start.
    for (let m = k + 1; m < ways.length && lengths[m] - lengths[k] <= BEND_WINDOW; m++) {
      const to = ways[m]
      if (to === null) continue
      const turn = Math.abs(((((to - from) * 180) / Math.PI + 540) % 360) - 180)
      if (turn >= BEND_MIN_TURN) {
        for (let j = k; j <= m; j++) marked[j] = true
        break
      }
    }
  }
  const stretches: Point[][] = []
  let start = -1
  for (let k = 0; k <= marked.length; k++) {
    if (k < marked.length && marked[k]) {
      if (start < 0) start = k
    } else if (start >= 0) {
      // Segments start..k-1: points start..k.
      if (lengths[k] - lengths[start] >= BEND_MIN_LENGTH)
        stretches.push(points.slice(start, k + 1).map(([x, z]) => [x, z]))
      start = -1
    }
  }
  return stretches
}

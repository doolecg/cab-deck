/**
 * Lane changes on the route line. The host gives each route node a sideways `shift` (metres, to the right) where the
 * route changes lane; the line between two nodes moves from one shift to the other. Eased in a straight line over a
 * short span that is a sharp kink at each end, so the shift is blended along a smooth S-curve over a length of
 * its own instead (`LANE_CHANGE_MIN_M` to `LANE_CHANGE_MAX_M`), centred in the span, level before and after.
 */

/** The shortest and longest stretch a lane change is drawn over, metres. */
export const LANE_CHANGE_MIN_M = 40
export const LANE_CHANGE_MAX_M = 80
/** A lane change of this many metres or more is "a change" for marks and a wider route there. */
export const LANE_CHANGE_NOTICE_M = 1.5

/**
 * How long a lane change of `metres` sideways is drawn over, in a span of `span` metres: about twelve times the
 * sideways move (a gentle drift, as a truck changes lane), between 40 and 80 m, never more than the span.
 */
export function laneChangeLength(metres: number, span: number): number {
  const wanted = Math.min(LANE_CHANGE_MAX_M, Math.max(LANE_CHANGE_MIN_M, Math.abs(metres) * 12))
  return Math.min(span, wanted)
}

/** Quintic "smootherstep": 0 at 0, 1 at 1, flat (no slope or bend) at both. */
export function smootherstep(t: number): number {
  const u = Math.min(1, Math.max(0, t))
  return u * u * u * (u * (u * 6 - 15) + 10)
}

/**
 * The shift `at` metres along a span of `span` metres that starts at shift `from` and ends at `to`: held at `from`,
 * eased to `to` over `laneChangeLength` in the middle of the span, held at `to`.
 */
export function shiftAt(from: number, to: number, at: number, span: number): number {
  if (from === to || span <= 0) return from
  const length = laneChangeLength(to - from, span)
  const start = (span - length) / 2
  return from + (to - from) * smootherstep((at - start) / length)
}

/**
 * The stretch of a span's `points` (x east, z south) a lane change from `from` to `to` is drawn over, or `null` for no
 * change worth marking (under `LANE_CHANGE_NOTICE_M`): the points of the span between where it starts and ends.
 */
export function changeStretch(
  points: readonly (readonly [number, number])[],
  from: number,
  to: number,
): [number, number][] | null {
  if (Math.abs(to - from) < LANE_CHANGE_NOTICE_M || points.length < 2) return null
  const lengths = [0]
  for (let i = 1; i < points.length; i++)
    lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  const span = lengths[lengths.length - 1]
  const length = laneChangeLength(to - from, span)
  const start = (span - length) / 2
  const kept = points.filter((_, i) => lengths[i] >= start - 1e-9 && lengths[i] <= start + length + 1e-9)
  return kept.length >= 2 ? kept.map(([x, z]) => [x, z]) : null
}

/**
 * The host's lane shifts (by node, metres to the right; a node left out has none) held steady: a node's shift is kept
 * from the node before unless it moves by `LANE_CHANGE_NOTICE_M` or more, so the host's small node-to-node differences
 * (a lane's width read a little differently at each node) don't draw the route as a wavy line (owner 2026-11-27). Where a
 * junction's own way (`paths`, by the node it starts at) starts or ends, the host's shift is kept exactly, as the way
 * is drawn to it.
 */
export function steadyShifts(
  shifts: ReadonlyMap<number, number>,
  paths: ReadonlyMap<number, unknown> = new Map(),
): Map<number, number> {
  const steady = new Map<number, number>()
  if (shifts.size === 0) return steady
  const last = Math.max(...shifts.keys()) + 1
  let held = 0
  for (let node = 0; node <= last; node++) {
    const raw = shifts.get(node) ?? 0
    const fixed = paths.has(node) || paths.has(node - 1)
    if (fixed || Math.abs(raw - held) >= LANE_CHANGE_NOTICE_M) held = raw
    if (held !== 0) steady.set(node, held)
  }
  return steady
}

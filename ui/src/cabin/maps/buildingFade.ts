/**
 * The see-through circle of the 3D buildings (owner 2026-11-26, after a drive: "if there's a building in the way, like
 * over a hill, have a fading circle that cuts through buildings so you can still see yourself and the path"). The
 * shader (buildingMeshes.ts) fades what is between the camera and the truck, in a circle round the truck on the screen
 * and a band along the next stretch of the route; what is behind the truck stays solid. These are the same sums as
 * the shader's (`see` there), for the page to project the truck and the route for it, and for the tests.
 */

/** The circle's radius, of the screen's shorter side, and the band's half width. */
export const SEE_RADIUS = 0.34
export const SEE_BAND = 0.13
/** How far along the route ahead the band reaches, m, and the most points it is drawn through (the shader's array: the truck and these). */
export const SEE_AHEAD_METRES = 300
export const SEE_SPOTS = 8
/** How opaque what is faded is left. */
export const SEE_ALPHA = 0.15
/** A fragment is in front of a spot when its depth is under the spot's by this share: a building at the truck's own place fades. */
export const SEE_DEPTH_SLACK = 1.02
/** Where the soft edge starts, of the radius (the circle's) and of the half width (the band's): near the middle, so the
 * fade runs gently over almost the whole width (owner 2026-11-27: larger and way softer). */
export const CIRCLE_SOFT = 0.1
export const BAND_SOFT = 0.1

/** A place on the screen (device pixels, the origin at the foot) and how far it is from the camera (clip w). */
export type Spot = [x: number, y: number, w: number]

export function smoothstep(from: number, to: number, x: number): number {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1)
  return t * t * (3 - 2 * t)
}

/**
 * How much of the building's fragment at (`x`, `y`), `w` from the camera, is faded: 0 (solid) to 1 (faded in full).
 * `spots[0]` is the truck: a circle of `radius` round it. A band of half width `band` runs through every spot in turn
 * (the truck, then the route ahead). Only what is in front of the spot (or the point of the band) it is near fades.
 */
export function seeShare(
  x: number,
  y: number,
  w: number,
  spots: readonly Spot[],
  radius: number,
  band: number,
): number {
  if (spots.length === 0) return 0
  const [tx, ty, tw] = spots[0]
  let share = 0
  if (w < tw * SEE_DEPTH_SLACK) {
    share = 1 - smoothstep(CIRCLE_SOFT * radius, radius, Math.hypot(x - tx, y - ty))
  }
  for (let i = 0; i + 1 < spots.length; i++) {
    const [ax, ay, aw] = spots[i]
    const [bx, by, bw] = spots[i + 1]
    const [abx, aby] = [bx - ax, by - ay]
    const h = Math.min(Math.max(((x - ax) * abx + (y - ay) * aby) / Math.max(abx * abx + aby * aby, 1), 0), 1)
    if (w < (aw + (bw - aw) * h) * SEE_DEPTH_SLACK) {
      const d = Math.hypot(x - (ax + abx * h), y - (ay + aby * h))
      share = Math.max(share, 1 - smoothstep(BAND_SOFT * band, band, d))
    }
  }
  return share
}

/** What a fragment is drawn with, of what it is faded by. */
export const alphaOf = (share: number): number => 1 + (SEE_ALPHA - 1) * share

/**
 * Where (`lng`, `lat`) at the ground is on a screen `width` x `height` (device pixels), `main` being MapLibre's matrix
 * from the map's world (x and y 0 to 1); `null` behind the camera.
 */
export function spotOf(main: ArrayLike<number>, lng: number, lat: number, width: number, height: number): Spot | null {
  const x = (lng + 180) / 360
  const y = 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)
  const w = main[3] * x + main[7] * y + main[15]
  if (!(w > 0)) return null
  const clipX = main[0] * x + main[4] * y + main[12]
  const clipY = main[1] * x + main[5] * y + main[13]
  return [((clipX / w) * 0.5 + 0.5) * width, ((clipY / w) * 0.5 + 0.5) * height, w]
}

/** The points of `line` (x, z in metres) over the first `metres` of it, at most `most` of them (evenly, the last the end). */
export function stretchOf(
  line: readonly (readonly [number, number])[],
  metres: number,
  most: number,
): [number, number][] {
  if (line.length === 0 || most < 1) return []
  const out: [number, number][] = [[line[0][0], line[0][1]]]
  let along = 0
  for (let i = 1; i < line.length && along < metres; i++) {
    const length = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1])
    if (along + length > metres && length > 0) {
      const share = (metres - along) / length
      out.push([
        line[i - 1][0] + (line[i][0] - line[i - 1][0]) * share,
        line[i - 1][1] + (line[i][1] - line[i - 1][1]) * share,
      ])
      break
    }
    along += length
    out.push([line[i][0], line[i][1]])
  }
  if (out.length <= most) return out
  return Array.from({ length: most }, (_, k) => out[Math.round((k * (out.length - 1)) / (most - 1 || 1))])
}

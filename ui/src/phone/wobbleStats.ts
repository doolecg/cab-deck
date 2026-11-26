/**
 * The numbers behind the truck icon's wobble (wobble.ts takes them off the page each frame; pure here). Each is the
 * frame-to-frame unevenness left once the smooth part of the motion is taken away: a value minus the mean of the
 * frames round it, so a steady drive, a steady turn or a steady zoom count for nothing and only the shaking does.
 */

export interface Frame {
  /** ms (performance.now()). */
  t: number
  /** The puck as drawn (its element's place on the page), px. */
  puck: [number, number]
  /** Where the map canvas, as last drawn, has the puck's place: the same point, and so where the puck should be, px. */
  canvas: [number, number]
  /** The truck as drawn, in metres east and south of anywhere (steady). */
  world: [number, number]
  /** How many px a metre is on screen now. */
  pixelsPerMetre: number
  /** The puck's arrow turned from straight up the screen (its own rotation less the map's bearing), degrees. */
  arrow: number
  /** The map's bearing, degrees. */
  bearing: number
}

export interface Spread {
  rms: number
  max: number
}

export interface WobbleStats {
  frames: number
  /** Frame lengths, ms. */
  frameMs: { mean: number; p95: number; max: number; late: number }
  /** How far the puck is from where the canvas has it (a marker a frame ahead or behind the map), px. */
  sync: Spread
  /** The truck's drawn path, along its direction and across it, px a frame. */
  along: Spread
  across: Spread
  /** The puck's arrow on the screen, degrees; the map's bearing, degrees; the puck's own place on the screen, px. */
  arrow: Spread
  bearing: Spread
  puckOnScreen: Spread
  /** What moves most, as how many px it shakes the puck's look by (an arrow degree counting as the puck's radius,
   * 20 px, times the angle). */
  dominant: string
}

/** Frames either side of one that its smooth part is the mean of. */
const SIDE = 4

const spread = (values: number[]): Spread => ({
  rms: Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / (values.length || 1)),
  max: values.reduce((most, v) => Math.max(most, Math.abs(v)), 0),
})

/** `values` less the mean of the `SIDE` frames each side (the frames at the ends are left out). */
function highPass(values: number[]): number[] {
  const out: number[] = []
  for (let i = SIDE; i < values.length - SIDE; i++) {
    let sum = 0
    for (let k = -SIDE; k <= SIDE; k++) sum += values[i + k]
    out.push(values[i] - sum / (2 * SIDE + 1))
  }
  return out
}

/** Angles, degrees, with their wrap taken out. */
function unwrapped(angles: number[]): number[] {
  const out: number[] = []
  let offset = 0
  angles.forEach((angle, i) => {
    if (i > 0) {
      const step = angle + offset - out[i - 1]
      offset -= Math.round(step / 360) * 360
    }
    out.push(angle + offset)
  })
  return out
}

export function wobbleStats(frames: readonly Frame[]): WobbleStats {
  const gaps = frames.slice(1).map((frame, i) => frame.t - frames[i].t)
  const sorted = [...gaps].sort((a, b) => a - b)
  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / (gaps.length || 1)
  const frameMs = {
    mean,
    p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
    max: sorted.at(-1) ?? 0,
    late: gaps.filter((gap) => gap > 1.5 * mean).length,
  }

  const sync = spread(frames.map((f) => Math.hypot(f.puck[0] - f.canvas[0], f.puck[1] - f.canvas[1])))

  // The truck's drawn path: the high-passed speed, split along the way it goes and across it, in px a nominal frame.
  // A step is judged per its own frame length (a speed), so a late frame isn't counted as the truck lurching.
  const speeds = gaps.map((gap, i) => {
    const [a, b] = [frames[i], frames[i + 1]]
    return [(b.world[0] - a.world[0]) / (gap || 1), (b.world[1] - a.world[1]) / (gap || 1)] as const
  })
  const along: number[] = []
  const across: number[] = []
  const vx = highPass(speeds.map((s) => s[0]))
  const vz = highPass(speeds.map((s) => s[1]))
  const nominal = mean || 16.7
  for (let i = 0; i < vx.length; i++) {
    const mid = speeds[i + SIDE]
    const length = Math.hypot(mid[0], mid[1])
    if (length < 1e-6) continue
    const scale = frames[i + SIDE].pixelsPerMetre * nominal
    along.push(((vx[i] * mid[0] + vz[i] * mid[1]) / length) * scale)
    across.push(((-vx[i] * mid[1] + vz[i] * mid[0]) / length) * scale)
  }

  const arrow = spread(highPass(unwrapped(frames.map((f) => f.arrow))))
  const bearing = spread(highPass(unwrapped(frames.map((f) => f.bearing))))
  const puckOnScreen = spread([...highPass(frames.map((f) => f.puck[0])), ...highPass(frames.map((f) => f.puck[1]))])
  const alongS = spread(along)
  const acrossS = spread(across)
  const candidates: [string, number][] = [
    ['along the road (the truck surging)', alongS.rms],
    ['across the road (snapping / noise)', acrossS.rms],
    ['the arrow turning', arrow.rms * (Math.PI / 180) * 20],
    ['the map turning', bearing.rms * (Math.PI / 180) * 200],
    ['the puck against the map (not drawn in step)', sync.rms],
  ]
  candidates.sort((a, b) => b[1] - a[1])
  return {
    frames: frames.length,
    frameMs,
    sync,
    along: alongS,
    across: acrossS,
    arrow,
    bearing,
    puckOnScreen,
    dominant: candidates[0][0],
  }
}

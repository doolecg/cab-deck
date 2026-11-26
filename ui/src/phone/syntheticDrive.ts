import type { HostMessage } from '../shared/host'
import { demoJob, demoTelemetry, demoNodes } from './demoDrive'
import { seededRandom } from './jitter'

/**
 * A made-up recording of a drive, as `scripts/record-phone.mjs` would save a real one (`phone.html?replay=synthetic`,
 * replay.ts), for working on the truck's icon before there is a real drive to hand: the demo drive's route and
 * speeds, but driven the way a real truck is and delivered the way a real phone gets it. Pure and seeded.
 *
 * - the truck takes the corners on arcs (a real game's heading is never a step), in its lane (about 1.8 m beside the
 *   route's line) and wandering a little in it, with a little noise on its place and its heading;
 * - samples are made every 50 ms (20 a second), but reach the phone in reads of one to three, 40 to 120 ms apart.
 */

export interface Batch {
  /** ms since the first read. */
  t: number
  messages: HostMessage[]
}

export interface Recording {
  version: 1
  host: string
  startedAt: string
  batches: Batch[]
}

export interface SyntheticOptions {
  seed: number
  seconds: number
  /** Metres of noise (one sigma) on the truck's place, and degrees on its heading. */
  positionNoise: number
  headingNoise: number
  /** The drive's origin in the game's metres (the development map's centre, if there is one). */
  origin: [number, number]
}

export const SYNTHETIC_DEFAULTS: SyntheticOptions = {
  seed: 7,
  seconds: 120,
  positionNoise: 0.25,
  headingNoise: 0.4,
  origin: [0, 0],
}

/** The corner arcs' radius, m. */
const TURN_RADIUS = 22
/** How far into its lane the truck drives (to the right of the route's line), m. */
const LANE_OFFSET = 1.8
const SAMPLE_MS = 50

function gaussian(random: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
}

/** The truck's `samples` of one drive (a sample each 50 ms), one at a time. */
export function syntheticSamples(
  options: SyntheticOptions,
): { time: number; telemetry: ReturnType<typeof demoTelemetry> }[] {
  const random = seededRandom(options.seed)
  const nodes = demoNodes(options.origin)
  const samples = []
  let along = 0
  const steps = Math.floor((options.seconds * 1000) / SAMPLE_MS)
  let seconds = 0
  let wander = 0
  for (let i = 0; i < steps; i++) {
    seconds += SAMPLE_MS / 1000
    const speed = (51 + 8 * Math.sin(seconds / 7)) / 3.6
    along = (along + speed * (SAMPLE_MS / 1000)) % (nodes.at(-1)?.along ?? 1)
    // The route's line and its direction at `along`, the direction turned over `TURN_RADIUS` round the corners
    // (the heading ahead is blended in over the arc's length).
    const here = lineAt(nodes, along)
    const behind = lineAt(nodes, Math.max(0, along - TURN_RADIUS))
    const ahead = lineAt(nodes, Math.min(nodes.at(-1)?.along ?? along, along + TURN_RADIUS))
    const heading = Math.atan2(ahead.at[0] - behind.at[0], -(ahead.at[1] - behind.at[1]))
    const direction: [number, number] = [Math.sin(heading), -Math.cos(heading)]
    const right: [number, number] = [-direction[1], direction[0]]
    wander += gaussian(random) * 0.05 - wander * 0.02
    const lane = LANE_OFFSET + wander
    const x = here.at[0] + right[0] * lane + gaussian(random) * options.positionNoise
    const z = here.at[1] + right[1] * lane + gaussian(random) * options.positionNoise
    const noisy = heading + (gaussian(random) * options.headingNoise * Math.PI) / 180
    const bearing = ((noisy * 180) / Math.PI + 360) % 360
    const telemetry = demoTelemetry(nodes, 0, speed, 0, false)
    samples.push({
      time: i * SAMPLE_MS,
      telemetry: { ...telemetry, x, z, speed, heading: (((1 - bearing / 360) % 1) + 1) % 1 },
    })
  }
  return samples
}

function lineAt(nodes: ReturnType<typeof demoNodes>, along: number): { at: [number, number] } {
  const index = nodes.findIndex((node) => node.along > along)
  const ahead = index < 0 ? nodes.length - 1 : Math.max(1, index)
  const [a, b] = [nodes[ahead - 1], nodes[ahead]]
  const t = Math.min(1, Math.max(0, (along - a.along) / (b.along - a.along || 1)))
  return { at: [a.at[0] + (b.at[0] - a.at[0]) * t, a.at[1] + (b.at[1] - a.at[1]) * t] }
}

/** The whole recording: the messages a phone gets as it connects, then the drive's samples in uneven reads. */
export function syntheticRecording(partial: Partial<SyntheticOptions> = {}): Recording {
  const options = { ...SYNTHETIC_DEFAULTS, ...partial }
  const random = seededRandom(options.seed + 1)
  const nodes = demoNodes(options.origin)
  const length = nodes.at(-1)?.along ?? 0
  const start: HostMessage[] = [
    { type: 'game', running: true },
    { type: 'units', mph: false },
    { type: 'mapBlock', hvt: false, language: null },
    { type: 'job', data: demoJob(3 * 1440 + 14 * 60 + 14) },
    {
      type: 'route',
      id: 1,
      nodes: nodes.map((node) => [node.at[0], node.at[1], node.forward[0], node.forward[1], length - node.along, 0]),
    },
    { type: 'routePaths', id: 1, paths: [], maneuvers: [], shifts: [], signals: [] },
    { type: 'routeStops', id: 1, stops: [] },
  ]
  const batches: Batch[] = [{ t: 0, messages: start }]
  const samples = syntheticSamples(options)
  let next = -1
  let i = 0
  let t = 100
  while (i < samples.length) {
    const count = 1 + Math.floor(random() * 3)
    const messages: HostMessage[] = []
    for (let k = 0; k < count && i < samples.length; k++, i++) {
      const { x, z } = samples[i].telemetry
      // The route's next node: the first ahead of the truck along the drive, said as the truck passes one.
      const ahead = nodes.findIndex(
        (node, index) => index > next && (node.at[0] - x) * node.forward[0] + (node.at[1] - z) * node.forward[1] > 0,
      )
      if (ahead > next && ahead >= 0) {
        next = ahead
        messages.push({ type: 'routeNext', next })
      }
      messages.push({ type: 'telemetry', data: samples[i].telemetry })
    }
    // A read comes after the last sample in it was made, 40-120 ms after the one before.
    t = Math.max(t + 40 + random() * 80, samples[i - 1].time + 100)
    batches.push({ t: Math.round(t * 10) / 10, messages })
  }
  return { version: 1, host: 'synthetic', startedAt: new Date(0).toISOString(), batches }
}

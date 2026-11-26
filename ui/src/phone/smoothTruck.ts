import type { TruckSample } from '../cabin/maps/camera'

/**
 * Where the phone's map draws the truck each display frame, from telemetry that reaches it over Wi-Fi: about 20 a
 * second, but in bursts (a few samples in one network read, then nothing for a while). Pure: fed with each sample
 * and the time it arrived, asked for the truck at a frame's time; liveMap.ts draws the puck and moves the camera
 * from the one answer, so the two can never drift against each other.
 *
 * Why (a player's phone, 2026-11-26: "the current location jiggles too much"): the cab's map times each sample by
 * when it arrives and plays them 70 ms behind (camera.ts `truckAt`, `FOLLOW_DELAY_MS`). In the cab they come every
 * 50 ms, in-process, evenly. On the phone a burst puts two or three samples' worth of driving into a millisecond
 * (the map leaps), and a gap longer than 70 ms leaves it with nothing newer to move to (it stops dead): leap, stop,
 * leap, many times a second, puck and map together.
 *
 * Here instead each sample is put on a timeline of its own: as far after the one before as the truck took to drive
 * between them (distance over speed: the game's own clock, whatever the network did; samples the server skipped
 * just make a longer step), or, nearly stopped, as far as they arrived apart. The frame is drawn a little behind the
 * newest sample (`delayMs`), the play clock running a few percent fast or slow to keep it there; and should the
 * samples run dry, the truck goes on along its heading at its speed for a moment (`maxExtrapolateMs`), then waits.
 * A jump no truck could drive (a teleport, a ferry, a new game) is a jump: snapped to, never glided across.
 *
 * The heading drawn turns no faster than a truck could at the speed it goes (`minTurnRadiusM`): a parked truck's
 * heading noise doesn't rock a heading-up map, and a real turn is never held back.
 */

export interface SmoothOptions {
  /** How far behind the newest sample the frame is drawn, ms. */
  delayMs: number
  /** How long the truck goes on, past the newest sample, along its heading at its speed, ms. */
  maxExtrapolateMs: number
  /** The tightest circle a truck turns on, m: the heading drawn turns at most `speed / radius` (rad/s). */
  minTurnRadiusM: number
  /** How fast the play clock may run fast or slow to keep `delayMs` behind (0.08: 8%). */
  maxSlew: number
  /** Further than this from `delayMs` behind, the play clock is set straight there (after a stall), ms. */
  resyncMs: number
}

export const SMOOTH_DEFAULTS: SmoothOptions = {
  delayMs: 120,
  maxExtrapolateMs: 350,
  minTurnRadiusM: 4,
  maxSlew: 0.08,
  resyncMs: 800,
}

/** A sample as it comes (the telemetry's own fields). */
export interface TruckState {
  x: number
  y: number
  z: number
  /** Turns, counter-clockwise from north (0..1). */
  heading: number
  /** m/s, negative reversing. */
  speed: number
}

/** Below this (m/s, the mean of two samples) a step's time is as the samples arrived, not distance over speed. */
const MOVING = 0.3
/** A step on the timeline is at least / at most this long, ms. */
const MIN_STEP_MS = 10
const MAX_STEP_MS = 1000
/** Arrivals further apart than this start the timeline again, ms (the page was hidden, the link lost). */
const RESTART_GAP_MS = 3000
/** A jump further than a truck drives in the time (twice its speed, and this much more) is a teleport, m. */
const TELEPORT_SLACK_M = 30
/** The fill error's smoothing, ms: the slew follows the mean of it, not each sample's jitter. */
const FILL_TAU_MS = 1000
/** The slew per ms of fill error (0.001: 50 ms off runs the clock 5% fast or slow). */
const SLEW_GAIN = 0.001
/** A truck creeping still turns this fast at most, rad/s. */
const CREEP_TURN = 0.02
const SAMPLES_KEPT = 32

interface Timed extends TruckState {
  /** On the timeline, ms. */
  t: number
}

/** The signed short way from heading `a` to `b`, turns (-0.5..0.5). */
export function headingDelta(a: number, b: number): number {
  return ((((b - a) % 1) + 1.5) % 1) - 0.5
}

function wrap(heading: number): number {
  return ((heading % 1) + 1) % 1
}

/** The way a heading faces on the ground (x east, z south). */
function facing(heading: number): [number, number] {
  const radians = (1 - heading) * 2 * Math.PI
  return [Math.sin(radians), -Math.cos(radians)]
}

export interface TruckSmoother {
  /** A sample, arrived at `arrival` (ms, performance.now()). */
  push(sample: TruckState, arrival: number): void
  /** The truck to draw at `now` (ms); `null` before any sample. The same answer for the same `now`. */
  at(now: number): TruckSample | null
  /** The newest sample's place on the timeline (`null`: none yet), and where the frames are on it (`null`: no
   * frame yet): what's said about where the truck is (the route's next node) waits for the frames to get there. */
  newest(): number | null
  playhead(): number | null
  /** Forgets everything (a new link). */
  reset(): void
}

export function truckSmoother(options: Partial<SmoothOptions> = {}): TruckSmoother {
  const { delayMs, maxExtrapolateMs, minTurnRadiusM, maxSlew, resyncMs } = { ...SMOOTH_DEFAULTS, ...options }
  let buffer: Timed[] = []
  let lastArrival = -Infinity
  /** Where the frames are on the timeline (`null`: set at the next frame), and when it was last moved. */
  let playhead: number | null = null
  let lastNow = -Infinity
  let fillError = 0
  /** The heading drawn (`null`: straight to the next one). */
  let heading: number | null = null
  let shown: TruckSample | null = null

  const restart = (sample: TruckState, arrival: number) => {
    buffer = [{ ...sample, t: arrival }]
    playhead = null
    fillError = 0
    heading = null
    shown = null
  }

  const push = (sample: TruckState, arrival: number) => {
    const previous = buffer.at(-1)
    const gap = arrival - lastArrival
    lastArrival = arrival
    if (!previous || gap > RESTART_GAP_MS) return restart(sample, arrival)
    const distance = Math.hypot(sample.x - previous.x, sample.z - previous.z)
    const fastest = Math.max(Math.abs(previous.speed), Math.abs(sample.speed), 5)
    if (distance > TELEPORT_SLACK_M + 2 * fastest * (Math.max(gap, 250) / 1000)) return restart(sample, arrival)
    const mean = (Math.abs(previous.speed) + Math.abs(sample.speed)) / 2
    const step = mean > MOVING && distance > 0.01 ? (distance / mean) * 1000 : gap
    buffer.push({ ...sample, t: previous.t + Math.min(MAX_STEP_MS, Math.max(MIN_STEP_MS, step)) })
    if (buffer.length > SAMPLES_KEPT) buffer.shift()
  }

  /** The truck on the timeline at `time`: between the samples round it, or on from the newest. */
  const sampleAt = (time: number): TruckState => {
    const newest = buffer[buffer.length - 1]
    if (time >= newest.t) {
      const ahead = (Math.min(time - newest.t, maxExtrapolateMs) / 1000) * newest.speed
      const [dx, dz] = facing(newest.heading)
      return { ...newest, x: newest.x + dx * ahead, z: newest.z + dz * ahead }
    }
    for (let i = buffer.length - 1; i > 0; i--) {
      const a = buffer[i - 1]
      const b = buffer[i]
      if (time >= a.t) {
        const u = (time - a.t) / (b.t - a.t)
        const lerp = (p: number, q: number) => p + (q - p) * u
        return {
          x: lerp(a.x, b.x),
          y: lerp(a.y, b.y),
          z: lerp(a.z, b.z),
          heading: wrap(a.heading + headingDelta(a.heading, b.heading) * u),
          speed: lerp(a.speed, b.speed),
        }
      }
    }
    return buffer[0]
  }

  const at = (now: number): TruckSample | null => {
    if (buffer.length === 0) return null
    if (now <= lastNow && shown) return shown
    const newest = buffer[buffer.length - 1].t
    const elapsed = playhead === null ? 0 : Math.min(1000, now - lastNow)
    lastNow = now
    if (playhead === null) {
      playhead = newest - delayMs
    } else {
      const error = newest - playhead - delayMs
      fillError += (error - fillError) * (1 - Math.exp(-elapsed / FILL_TAU_MS))
      const rate = 1 + Math.min(maxSlew, Math.max(-maxSlew, fillError * SLEW_GAIN))
      playhead += elapsed * rate
      if (Math.abs(newest - playhead - delayMs) > resyncMs) {
        // Far behind (a stall, then a burst of the drive since): straight to where it should be.
        playhead = newest - delayMs
        fillError = 0
      }
      // Run dry: on from the newest only so far, then waiting for the next.
      playhead = Math.min(playhead, newest + maxExtrapolateMs)
    }
    const truck = sampleAt(playhead)
    if (heading === null) heading = truck.heading
    else {
      const most = ((Math.abs(truck.speed) / minTurnRadiusM + CREEP_TURN) * elapsed) / 1000 / (2 * Math.PI)
      const turn = headingDelta(heading, truck.heading)
      heading = wrap(heading + Math.max(-most, Math.min(most, turn)))
    }
    shown = { time: now, x: truck.x, y: truck.y, z: truck.z, heading, speed: truck.speed }
    return shown
  }

  return {
    push,
    at,
    newest: () => buffer.at(-1)?.t ?? null,
    playhead: () => playhead,
    reset() {
      buffer = []
      lastArrival = -Infinity
      playhead = null
      lastNow = -Infinity
      fillError = 0
      heading = null
      shown = null
    },
  }
}

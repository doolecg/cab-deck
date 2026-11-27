/**
 * The passengers' mood on a coach: Cab Deck's own estimate, since the telemetry SDK has no passenger happiness. A score
 * from 1 (happy) to 0 that starts full with each trip (a new job, a new vehicle) and drops for what passengers feel:
 * hard acceleration or braking, hard cornering and speeding. Smooth driving slowly wins it back.
 */

/** Acceleration (m/s², along or across the way) passengers take without minding. */
export const HARSH_ACCEL = 2.5
/** Score lost a second per m/s² over `HARSH_ACCEL`, along or across. */
export const ACCEL_COST = 0.02
/** km/h over the limit before speeding counts. */
export const SPEEDING_MARGIN_KMH = 5
/** Score lost a second per km/h over the limit and its margin. */
export const SPEEDING_COST = 0.001
/** Score won back a second while driving smoothly. */
export const RECOVERY = 0.0005
/** Samples further apart than this (ms) are a gap (a pause, a load): nothing is judged across it. */
export const GAP_MS = 2000
/** How quickly the measured accelerations settle (ms): the speed's samples are noisy step to step. */
export const ACCEL_TAU_MS = 300

export interface MoodSample {
  /** ms (performance.now()). */
  time: number
  /** m/s, negative reversing. */
  speed: number
  /** Turns (0..1), as the telemetry's. */
  heading: number
  /** m/s, 0 when not known. */
  limit: number
  paused: boolean
}

export interface MoodState {
  score: number
  /** What the trip is (a job, a vehicle): a new one starts a new score. */
  trip: string | null
  last: MoodSample | null
  /** Smoothed acceleration along the way and across it, m/s². */
  along: number
  across: number
}

export function newMood(trip: string | null): MoodState {
  return { score: 1, trip, last: null, along: 0, across: 0 }
}

/** The mood after `sample` on `trip`: a new trip starts afresh. */
export function moodStep(state: MoodState, sample: MoodSample, trip: string | null): MoodState {
  if (trip !== state.trip) state = newMood(trip)
  const last = state.last
  if (!last || sample.paused || last.paused) return { ...state, last: sample, along: 0, across: 0 }
  const dt = sample.time - last.time
  if (dt <= 0) return state
  if (dt > GAP_MS) return { ...state, last: sample, along: 0, across: 0 }
  const seconds = dt / 1000
  const turn = ((((sample.heading - last.heading) % 1) + 1.5) % 1) - 0.5
  const yawRate = (turn * 2 * Math.PI) / seconds
  const speed = (sample.speed + last.speed) / 2
  const k = 1 - Math.exp(-dt / ACCEL_TAU_MS)
  const along = state.along + ((sample.speed - last.speed) / seconds - state.along) * k
  const across = state.across + (Math.abs(speed * yawRate) - state.across) * k
  let cost = (Math.max(0, Math.abs(along) - HARSH_ACCEL) + Math.max(0, across - HARSH_ACCEL)) * ACCEL_COST
  if (sample.limit > 0) {
    const over = Math.abs(sample.speed) * 3.6 - (sample.limit * 3.6 + SPEEDING_MARGIN_KMH)
    if (over > 0) cost += over * SPEEDING_COST
  }
  const moving = Math.abs(sample.speed) > 0.5
  const score = cost > 0 ? state.score - cost * seconds : moving ? state.score + RECOVERY * seconds : state.score
  return { ...state, score: Math.min(1, Math.max(0, score)), last: sample, along, across }
}

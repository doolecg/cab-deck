import type { Strings } from '../state/strings'
import { instructionFor, type Step } from './guidance'

/**
 * When to say the next turn aloud, and what to say. Pure (the phone's voice adapter, phone/useVoiceGuidance.ts, does
 * the speaking; the cab could reuse it). Two calls for each turn, as a sat-nav gives them: `prepare` well ahead ("In
 * 800 metres, turn right") and `act` as it comes ("Turn right, then keep left").
 *
 * Timed in real seconds, not game distance: the game's distance left shrinks 3 to 19 times faster than the truck drives
 * (`localScale`, see guidance.ts), so a fixed distance would be said far too early on a motorway and about right in
 * town. Real seconds to a turn is `distance / (speed x localScale)`, with floors in metres for a truck that's slow or
 * stopped.
 */

export type Phase = 'prepare' | 'act'

export interface VoiceInput {
  /** What the next step is, to tell when it changes: `${routeId}:${node}`, or `${routeId}:arrive`; `null` with no route. */
  key: string | null
  /** To the step, game metres. */
  distance: number
  /** The truck's speed, m/s (the sign doesn't matter). */
  speed: number
  /** The game's distance scale (`local.scale`): game metres per metre driven. 0 or unknown counts as 1. */
  localScale: number
  paused: boolean
  /** ms, any clock that runs on. */
  now: number
}

export interface VoiceState {
  key: string | null
  /** What has been said for this step. */
  said: Phase[]
  /** How many real seconds away the step was when first seen (`null`: none yet). */
  firstSeconds: number | null
  /** When something was last said, ms. */
  lastSpoke: number
}

export const START: VoiceState = { key: null, said: [], firstSeconds: null, lastSpoke: -Infinity }

/** The prepare call comes this many seconds before the turn, the act call this many. */
export const PREPARE_S = 25
export const ACT_S = 6
/** Floors, metres, for a truck going slowly or stopped: the calls come at least this far out. */
export const PREPARE_MIN_M = 300
export const ACT_MIN_M = 60
/** A truck with no scale reported is taken to be at 1. */
export const FALLBACK_SCALE = 1
/** Nothing is said again sooner than this after something was, ms. */
export const MIN_GAP_MS = 2500
/** A step first seen this close to its act call (seconds past it) has no prepare call: it would only be a moment before. */
const PREPARE_SKIP_SLACK_S = 4

/** Seconds of real driving to `distance` (game metres) at `speed` m/s on a map scaled `scale`. */
export function realSecondsTo(distance: number, speed: number, scale: number): number {
  return distance / (Math.max(Math.abs(speed), 1) * (scale > 0 ? scale : FALLBACK_SCALE))
}

/** The next state, and what to say now (`null`: nothing). Each call is made once for each step. */
export function voiceStep(state: VoiceState, input: VoiceInput): { state: VoiceState; say: Phase | null } {
  if (input.key === null) {
    return { state: { ...START, lastSpoke: state.lastSpoke }, say: null }
  }
  const seconds = realSecondsTo(input.distance, input.speed, input.localScale)
  const current =
    input.key === state.key ? state : { key: input.key, said: [], firstSeconds: seconds, lastSpoke: state.lastSpoke }
  if (input.paused || input.now - current.lastSpoke < MIN_GAP_MS) return { state: current, say: null }

  const said = (phase: Phase) => current.said.includes(phase)
  const actDue = seconds <= ACT_S || input.distance < ACT_MIN_M
  const prepareDue = seconds <= PREPARE_S || input.distance < PREPARE_MIN_M
  const seenLate = (current.firstSeconds ?? Infinity) <= ACT_S + PREPARE_SKIP_SLACK_S
  let say: Phase | null = null
  if (actDue && !said('act')) say = 'act'
  else if (prepareDue && !said('prepare') && !said('act') && !seenLate) say = 'prepare'
  if (!say) return { state: current, say: null }
  return { state: { ...current, said: [...current.said, say], lastSpoke: input.now }, say }
}

/**
 * What to say. `prepare`: "In 300 m, turn right". `act`: the turn, with the one after it when it comes close behind
 * ("Turn right, then keep left"); arriving is just "Arrive at destination". `distance` is the distance as the screen
 * words it ("300 m"); the order of the words is each language's own (`text.spoken`).
 */
export function spokenWords(phase: Phase, step: Step, then: Step | null, distance: string, text: Strings): string {
  const instruction = instructionFor(step, text)
  if (phase === 'prepare') return text.spoken.inDistance(distance, instruction)
  return then ? text.spoken.andThen(instruction, instructionFor(then, text)) : instruction
}

import { OVER_BY } from './trip'

/**
 * The over-limit beep's decision (off unless the player turns it on): when to beep, from the speed and limit as the
 * screen shows them (`speedsOf`, so km/h or mph, and the same margin as the speed bubble turning red). Pure: audio.ts
 * makes the sound.
 *
 * An episode starts when the speed has been over the limit by more than OVER_BY for SUSTAIN_MS (an overtake or a
 * quick rise over a crest is not one), beeps once as it starts and again every REPEAT_MS while it lasts, and ends when
 * the speed is back at or under the limit itself (not limit plus the margin, or it would end and start again at the
 * edge). Nothing beeps just after the limit drops (LIMIT_GRACE_MS): the sign has only just come into view and the
 * driver is already braking.
 */

export interface OverspeedState {
  /** In an episode (its first beep has been). */
  over: boolean
  /** When the speed went over limit plus margin, ms; `null` while it isn't. */
  since: number | null
  /** When it last beeped, ms. */
  lastBeep: number
  /** The limit last seen, and when it last dropped (or first appeared), ms. */
  limit: number
  limitAt: number
}

export const SUSTAIN_MS = 2000
export const REPEAT_MS = 30_000
export const LIMIT_GRACE_MS = 6000

export const QUIET: OverspeedState = { over: false, since: null, lastBeep: -Infinity, limit: 0, limitAt: -Infinity }

/** The next state, and whether to beep now. `speed` may be negative (reversing: its size counts), `limit` 0 when unknown. */
export function overspeedStep(
  s: OverspeedState,
  speed: number,
  limit: number,
  now: number,
): { state: OverspeedState; beep: boolean } {
  // A new limit lower than the last (or the first one) starts the grace; a higher one needs none.
  const limitAt = limit !== s.limit && (limit < s.limit || s.limit === 0) ? now : s.limitAt
  const base = { ...s, limit, limitAt }
  const fast = Math.abs(speed)
  if (limit <= 0 || fast <= limit) return { state: { ...base, over: false, since: null }, beep: false }
  const graced = now - limitAt < LIMIT_GRACE_MS
  if (base.over) {
    const due = !graced && now - base.lastBeep >= REPEAT_MS
    return { state: due ? { ...base, lastBeep: now } : base, beep: due }
  }
  if (fast <= limit + OVER_BY) return { state: { ...base, since: null }, beep: false }
  const since = base.since ?? now
  if (now - since >= SUSTAIN_MS && !graced) {
    return { state: { ...base, over: true, since, lastBeep: now }, beep: true }
  }
  return { state: { ...base, since }, beep: false }
}

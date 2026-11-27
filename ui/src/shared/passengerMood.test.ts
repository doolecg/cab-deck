import { describe, expect, it } from 'vitest'
import { FINE_COST, GAP_MS, type MoodSample, type MoodState, moodStep, newMood } from './passengerMood'

const sample = (time: number, speed: number, more: Partial<MoodSample> = {}): MoodSample => ({
  time,
  speed,
  heading: 0,
  limit: 0,
  paused: false,
  ...more,
})

/** Drives `samples` through the mood, every 50 ms, from a fresh trip. */
function drive(samples: (t: number) => MoodSample, seconds: number, start: MoodState = newMood('trip')): MoodState {
  let state = start
  for (let t = 0; t <= seconds * 1000; t += 50) state = moodStep(state, samples(t), 'trip')
  return state
}

describe('moodStep', () => {
  it('stays happy at a steady speed', () => {
    expect(drive((t) => sample(t, 20), 30).score).toBe(1)
  })

  it('drops for hard braking, not for gentle braking', () => {
    const gentle = drive((t) => sample(t, Math.max(0, 25 - (t / 1000) * 1.5)), 10)
    const hard = drive((t) => sample(t, Math.max(0, 25 - (t / 1000) * 6)), 4)
    expect(gentle.score).toBe(1)
    expect(hard.score).toBeLessThan(0.75)
    expect(hard.score).toBeGreaterThan(0.4)
  })

  it('drops for hard cornering', () => {
    // 20 m/s round a quarter turn in 3 s: about 10 m/s² across.
    const state = drive((t) => sample(t, 20, { heading: Math.min(0.25, (t / 3000) * 0.25) }), 3)
    expect(state.score).toBeLessThan(0.7)
  })

  it('drops for speeding past the margin, not within it', () => {
    const limit = 80 / 3.6
    expect(drive((t) => sample(t, 82 / 3.6, { limit }), 20).score).toBe(1)
    expect(drive((t) => sample(t, 100 / 3.6, { limit }), 20).score).toBeCloseTo(1 - 17 * 0.002 * 20, 2)
  })

  it('recovers slowly while driving smoothly, not while parked', () => {
    const low = { ...newMood('trip'), score: 0.5 }
    expect(drive((t) => sample(t, 15), 60, low).score).toBeCloseTo(0.53, 2)
    expect(drive((t) => sample(t, 0), 60, low).score).toBe(0.5)
  })

  it('judges nothing across a gap or a pause', () => {
    let state = moodStep(newMood('trip'), sample(0, 25), 'trip')
    state = moodStep(state, sample(GAP_MS + 100, 0), 'trip')
    expect(state.score).toBe(1)
    state = moodStep(state, sample(GAP_MS + 150, 25, { paused: true }), 'trip')
    expect(state.score).toBe(1)
  })

  it('drops for a firm stop a coach driver should avoid', () => {
    // 3 m/s², a firm but ordinary truck stop: passengers feel it.
    expect(drive((t) => sample(t, Math.max(0, 20 - (t / 1000) * 3)), 7).score).toBeLessThan(0.95)
  })

  it('drops for each fine the game gives, even standing', () => {
    let state = moodStep(newMood('trip'), sample(0, 0, { fines: 2 }), 'trip')
    state = moodStep(state, sample(50, 0, { fines: 3 }), 'trip')
    expect(state.score).toBeCloseTo(1 - FINE_COST, 5)
  })

  it('drops for a knock, not for the slow wear of use', () => {
    let state = moodStep(newMood('trip'), sample(0, 20, { wear: 0.1 }), 'trip')
    state = moodStep(state, sample(50, 20, { wear: 0.1001 }), 'trip')
    expect(state.score).toBe(1)
    state = moodStep(state, sample(100, 20, { wear: 0.12 }), 'trip')
    expect(state.score).toBeLessThan(0.95)
  })

  it('starts afresh with a new trip', () => {
    const low = { ...newMood('a'), score: 0.4 }
    expect(moodStep(low, sample(0, 10), 'b')).toMatchObject({ score: 1, trip: 'b' })
  })
})

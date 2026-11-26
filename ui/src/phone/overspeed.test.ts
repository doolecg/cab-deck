import { describe, expect, it } from 'vitest'
import { LIMIT_GRACE_MS, type OverspeedState, overspeedStep, QUIET, REPEAT_MS, SUSTAIN_MS } from './overspeed'

type Series = number | ((t: number) => number)
const at = (series: Series, t: number) => (typeof series === 'function' ? series(t) : series)

/** Runs the speed and limit for `seconds`, a sample every 100 ms from `start`; the ms of each beep. */
function run(from: OverspeedState, start: number, seconds: number, speed: Series, limit: Series) {
  let state = from
  const beeps: number[] = []
  for (let t = start; t <= start + seconds * 1000; t += 100) {
    const step = overspeedStep(state, at(speed, t), at(limit, t), t)
    state = step.state
    if (step.beep) beeps.push(t)
  }
  return { state, beeps }
}

/** A state that has known the limit for a while (so no grace). */
const settled: OverspeedState = { ...QUIET, limit: 50, limitAt: -100_000 }

describe('overspeedStep', () => {
  it('stays quiet at the limit and within the margin', () => {
    expect(run(settled, 0, 60, 50, 50).beeps).toEqual([])
    expect(run(settled, 0, 60, 53, 50).beeps).toEqual([])
  })

  it('does not beep before the speed has been over for 2 s, then beeps once', () => {
    expect(run(settled, 0, 1.9, 60, 50).beeps).toEqual([])
    expect(run(settled, 0, 20, 60, 50).beeps).toEqual([SUSTAIN_MS])
  })

  it('beeps again every 30 s while it lasts', () => {
    const { beeps } = run(settled, 0, 95, 60, 50)
    expect(beeps).toEqual([SUSTAIN_MS, SUSTAIN_MS + REPEAT_MS, SUSTAIN_MS + 2 * REPEAT_MS, SUSTAIN_MS + 3 * REPEAT_MS])
  })

  it('a dip back inside the margin starts the 2 s again', () => {
    const speed = (t: number) => (t === 1500 ? 52 : 60)
    expect(run(settled, 0, 5, speed, 50).beeps).toEqual([1600 + SUSTAIN_MS])
  })

  it('ends at the limit, not at limit plus the margin', () => {
    const first = run(settled, 0, 3, 60, 50)
    expect(first.state.over).toBe(true)
    // Slowed to 52 (inside the margin) is still the same episode: speeding up again soon is not a new beep.
    const slower = run(first.state, 3100, 5, 52, 50)
    expect(slower.state.over).toBe(true)
    expect(run(slower.state, 8200, 5, 60, 50).beeps).toEqual([])
    // At the limit it ends; over again later is a new episode, its beep after 2 s.
    const done = run(slower.state, 8200, 1, 50, 50)
    expect(done.state.over).toBe(false)
    expect(run(done.state, 9300, 5, 60, 50).beeps).toEqual([9300 + SUSTAIN_MS])
  })

  it('is quiet for a while after the limit drops', () => {
    // 90 on a 90 road, then the limit drops to 50 at 10 s with the truck still at 90.
    const { beeps } = run({ ...QUIET, limit: 90, limitAt: -100_000 }, 0, 30, 90, (t) => (t < 10_000 ? 90 : 50))
    expect(beeps).toEqual([10_000 + LIMIT_GRACE_MS])
  })

  it('needs no grace when the limit rises', () => {
    const { beeps } = run(settled, 0, 30, 70, (t) => (t < 10_000 ? 50 : 90))
    expect(beeps).toEqual([SUSTAIN_MS])
  })

  it('never beeps with no limit known', () => {
    expect(run(QUIET, 0, 60, 130, 0).beeps).toEqual([])
  })

  it('counts a negative speed (reversing) by its size', () => {
    expect(run(settled, 0, 5, -60, 50).beeps).toEqual([SUSTAIN_MS])
  })
})

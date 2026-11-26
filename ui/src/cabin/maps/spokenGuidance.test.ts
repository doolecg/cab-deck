import { describe, expect, it } from 'vitest'
import { loadLanguage, stringsFor } from '../state/strings'
import type { Step } from './guidance'
import {
  ACT_MIN_M,
  FALLBACK_SCALE,
  MIN_GAP_MS,
  PREPARE_MIN_M,
  realSecondsTo,
  spokenWords,
  START,
  type VoiceInput,
  type VoiceState,
  voiceStep,
} from './spokenGuidance'

await Promise.all([loadLanguage('de_de'), loadLanguage('tr_tr')])
const text = stringsFor('en_us')

const input = (change: Partial<VoiceInput>): VoiceInput => ({
  key: '1:7',
  distance: 20_000,
  speed: 25,
  localScale: 19,
  paused: false,
  now: 100_000,
  ...change,
})

/** Drives toward a step from `from` to 0 game metres at a steady speed and scale, a sample a second; what is said
 * and the distance it was said at. */
function drive(
  from: number,
  speed: number,
  localScale: number,
  options: { key?: string; state?: VoiceState; start?: number } = {},
) {
  let state = options.state ?? START
  const said: { phase: string; distance: number }[] = []
  const rate = speed * localScale
  for (let t = 0; from - rate * t > 0; t++) {
    const distance = from - rate * t
    const step = voiceStep(
      state,
      input({ key: options.key ?? '1:7', distance, speed, localScale, now: (options.start ?? 0) + t * 1000 }),
    )
    state = step.state
    if (step.say) said.push({ phase: step.say, distance })
  }
  return { state, said }
}

describe('realSecondsTo', () => {
  it('is the distance over the speed and the scale', () => {
    expect(realSecondsTo(11_875, 25, 19)).toBeCloseTo(25)
    expect(realSecondsTo(750, 10, 3)).toBeCloseTo(25)
  })

  it('counts a negative speed by its size, and treats a stopped truck as 1 m/s', () => {
    expect(realSecondsTo(300, -10, 3)).toBeCloseTo(10)
    expect(realSecondsTo(300, 0, 3)).toBeCloseTo(100)
  })

  it('takes a scale of 0 (not reported) as 1', () => {
    expect(FALLBACK_SCALE).toBe(1)
    expect(realSecondsTo(300, 10, 0)).toBeCloseTo(30)
  })
})

describe('voiceStep', () => {
  it('on the motorway (scale 19, 25 m/s) prepares at about 11.9 km and acts at about 2.9 km', () => {
    const { said } = drive(20_000, 25, 19)
    expect(said.map((s) => s.phase)).toEqual(['prepare', 'act'])
    expect(said[0].distance).toBeGreaterThan(11_400)
    expect(said[0].distance).toBeLessThanOrEqual(11_875)
    expect(said[1].distance).toBeGreaterThan(2_375)
    expect(said[1].distance).toBeLessThanOrEqual(2_850)
  })

  it('in town (scale 3, 10 m/s) prepares at about 750 m and acts at about 180 m', () => {
    const { said } = drive(1500, 10, 3)
    expect(said.map((s) => s.phase)).toEqual(['prepare', 'act'])
    expect(said[0].distance).toBeGreaterThan(720)
    expect(said[0].distance).toBeLessThanOrEqual(750)
    expect(said[1].distance).toBeGreaterThan(150)
    expect(said[1].distance).toBeLessThanOrEqual(180)
  })

  it('says nothing while the turn is far off', () => {
    expect(voiceStep(START, input({ distance: 30_000 })).say).toBeNull()
  })

  it('stopped, uses only the floors', () => {
    const far = voiceStep(START, input({ speed: 0, localScale: 3, distance: 400 }))
    expect(far.say).toBeNull()
    const near = voiceStep(START, input({ speed: 0, localScale: 3, distance: PREPARE_MIN_M - 1 }))
    expect(near.say).toBe('prepare')
    const nearer = voiceStep(near.state, input({ speed: 0, localScale: 3, distance: ACT_MIN_M - 1, now: 200_000 }))
    expect(nearer.say).toBe('act')
  })

  it('never says a call twice for one step', () => {
    const first = drive(20_000, 25, 19)
    expect(first.said).toHaveLength(2)
    // Still the same step, closer, later: nothing more.
    const again = voiceStep(first.state, input({ distance: 100, now: 900_000 }))
    expect(again.say).toBeNull()
  })

  it('starts again for a new step', () => {
    const first = drive(20_000, 25, 19)
    const second = drive(20_000, 25, 19, { key: '1:9', state: first.state, start: 1_000_000 })
    expect(second.said.map((s) => s.phase)).toEqual(['prepare', 'act'])
  })

  it('has no prepare call for a step first seen close (inside the act window)', () => {
    const { said } = drive(2_000, 25, 19)
    expect(said.map((s) => s.phase)).toEqual(['act'])
  })

  it('says nothing for no route, and forgets the step', () => {
    const first = voiceStep(START, input({ distance: 10_000 }))
    expect(first.say).toBe('prepare')
    const none = voiceStep(first.state, input({ key: null }))
    expect(none.say).toBeNull()
    expect(none.state.key).toBeNull()
    expect(none.state.said).toEqual([])
  })

  it('is silent while the game is paused, and says it after', () => {
    const paused = voiceStep(START, input({ distance: 10_000, paused: true }))
    expect(paused.say).toBeNull()
    expect(voiceStep(paused.state, input({ distance: 10_000, paused: false })).say).toBe('prepare')
  })

  it('keeps a gap after anything said', () => {
    const first = voiceStep(START, input({ distance: 10_000, now: 50_000 }))
    expect(first.say).toBe('prepare')
    // The act call comes due a moment later (a short step): held until the gap is over.
    const early = voiceStep(first.state, input({ distance: 100, now: 50_000 + MIN_GAP_MS - 1 }))
    expect(early.say).toBeNull()
    expect(voiceStep(early.state, input({ distance: 100, now: 50_000 + MIN_GAP_MS })).say).toBe('act')
  })

  it('takes a scale of 0 as 1', () => {
    // 20 m/s at scale 1: 25 s is 500 m.
    expect(voiceStep(START, input({ distance: 520, speed: 20, localScale: 0 })).say).toBeNull()
    expect(voiceStep(START, input({ distance: 480, speed: 20, localScale: 0 })).say).toBe('prepare')
  })
})

describe('spokenWords', () => {
  const left: Step = { kind: 'turn', maneuver: { node: 3, turn: 'left', angle: -90, exit: null } }
  const right: Step = { kind: 'turn', maneuver: { node: 4, turn: 'right', angle: 90, exit: null } }
  const arrive: Step = { kind: 'arrive' }

  it('prepares with the distance first', () => {
    expect(spokenWords('prepare', left, null, '800 m', text)).toBe(`In 800 m, ${text.turns.left}`)
  })

  it('acts on the turn alone, or with the one right after it', () => {
    expect(spokenWords('act', left, null, '100 m', text)).toBe(text.turns.left)
    expect(spokenWords('act', left, right, '100 m', text)).toBe(`${text.turns.left}, then ${text.turns.right}`)
  })

  it('arrives with the arrival words', () => {
    expect(spokenWords('act', arrive, null, '50 m', text)).toBe(text.arrive)
  })

  it("puts the words in each language's own order", () => {
    const german = stringsFor('de_de')
    expect(spokenWords('prepare', left, null, '800 m', german)).toBe(`In 800 m ${german.turns.left}`)
    const turkish = stringsFor('tr_tr')
    expect(spokenWords('prepare', left, null, '800 m', turkish)).toBe(`800 m sonra ${turkish.turns.left}`)
  })
})

import { describe, expect, it } from 'vitest'
import { HOURS_24 } from '../shared/format'
import { gameClockText, msToNextMinute, realClockFormat, realMinutesLeft } from './clocks'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

describe('the game clock', () => {
  it('shows the day and the time', () => {
    expect(gameClockText(3 * 1440 + 14 * 60 + 14, DAYS, HOURS_24)).toBe('Thu 14:14')
    expect(gameClockText(0, DAYS, HOURS_24)).toBe('Mon 00:00')
    // A week on: the same day.
    expect(gameClockText(10 * 1440 + 61.7, DAYS, HOURS_24)).toBe('Thu 01:01')
  })
  it('in 12-hour time as the cab has it', () => {
    const twelve = { hours24: false, period: (time: string, pm: boolean) => `${time} ${pm ? 'PM' : 'AM'}` }
    expect(gameClockText(4 * 1440 + 22 * 60 + 41, DAYS, twelve)).toBe('Fri 10:41 PM')
  })
  it('the time alone without day names', () => {
    expect(gameClockText(60, [], HOURS_24)).toBe('01:00')
  })
})

describe('the real clock', () => {
  it('waits for the next minute', () => {
    expect(msToNextMinute(120_000)).toBe(60_020)
    expect(msToNextMinute(179_990)).toBe(30)
  })
  it('follows the locale', () => {
    const at = new Date(2026, 10, 26, 15, 7)
    expect(realClockFormat('en-GB').format(at)).toBe('15:07')
    expect(realClockFormat('en-US').format(at)).toMatch(/^3:07\sPM$/)
  })
})

describe('the real time left', () => {
  it('is the game time left at 19 game minutes to a real one', () => {
    expect(realMinutesLeft(19 * 60)).toBeCloseTo(1, 10)
    expect(realMinutesLeft(39 * 60)).toBeCloseTo(39 / 19, 10)
    expect(realMinutesLeft(0)).toBe(0)
  })
})

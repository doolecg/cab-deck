import { describe, expect, it } from 'vitest'
import { HOURS_24 } from '../shared/format'
import type { Telemetry } from '../shared/host'
import { loadLanguage, stringsFor } from '../cabin/state/strings'
import { OVER_BY, phoneAppearance, speedsOf, splitDistance, tripOf } from './trip'

await loadLanguage('en_gb')
const text = stringsFor('en_gb')
// Thursday 14:14.
const NOW = 3 * 1440 + 14 * 60 + 14
const telemetry = (fields: Partial<Telemetry>): Telemetry =>
  ({
    gameTime: NOW,
    multiplayerTimeOffset: 0,
    speed: 0,
    navigationSpeedLimit: 0,
    navigationDistance: 0,
    navigationTime: 0,
    lowBeam: false,
    ...fields,
  }) as Telemetry

describe('tripOf', () => {
  it('has no trip without a route', () => {
    expect(tripOf(null, null, [], 0, 0, false, text, HOURS_24)).toBeNull()
    expect(tripOf(telemetry({}), null, [], 0, 0, false, text, HOURS_24)).toBeNull()
  })

  it('says when the truck arrives, and the time and distance left', () => {
    const trip = tripOf(
      telemetry({ navigationDistance: 41_000, navigationTime: 38 * 60 }),
      null,
      [],
      0,
      0,
      false,
      text,
      HOURS_24,
    )
    expect(trip).toEqual({ arrival: '14:52', time: text.minutes(38), distance: '41 km', nextStop: null })
  })

  it('goes by the cab clock, in miles when the profile is', () => {
    const trip = tripOf(
      telemetry({ navigationDistance: 16_093, navigationTime: 60 * 60 }),
      null,
      [],
      0,
      60,
      true,
      text,
      HOURS_24,
    )
    expect(trip?.arrival).toBe('16:14')
    expect(trip?.distance).toBe('10 mi')
  })

  it('puts the time to the next stop of the player first', () => {
    const route = { distances: [41_000, 20_500, 0] }
    const trip = tripOf(
      telemetry({ navigationDistance: 41_000, navigationTime: 40 * 60 }),
      route,
      [1],
      0,
      0,
      false,
      text,
      HOURS_24,
    )
    expect(trip?.time).toBe(`${text.minutes(20)} | ${text.minutes(40)}`)
  })
})

describe('speedsOf', () => {
  it('is over only past the limit by more than a little', () => {
    const at = (kmh: number) => speedsOf(telemetry({ speed: kmh / 3.6, navigationSpeedLimit: 50 / 3.6 }), false)
    expect(at(50)).toEqual({ speed: 50, limit: 50, over: false })
    expect(at(50 + OVER_BY)?.over).toBe(false)
    expect(at(50 + OVER_BY + 1)?.over).toBe(true)
  })

  it('has no limit when none is known, and is never over then', () => {
    expect(speedsOf(telemetry({ speed: 30 }), false)).toEqual({ speed: 108, limit: 0, over: false })
  })

  it('shows mph in miles, and the speed reversing as positive', () => {
    expect(speedsOf(telemetry({ speed: -26.8224, navigationSpeedLimit: 26.8224 }), true)).toEqual({
      speed: 60,
      limit: 60,
      over: false,
    })
  })
})

describe('phoneAppearance', () => {
  it('goes by the clock of the game and the headlights, as the cab does', () => {
    expect(phoneAppearance(telemetry({}), 0, true)).toBe('light')
    expect(phoneAppearance(telemetry({ lowBeam: true }), 0, false)).toBe('dark')
    expect(phoneAppearance(telemetry({ gameTime: 3 * 1440 + 22 * 60 }), 0, false)).toBe('dark')
  })

  it('goes by the phone with no game', () => {
    expect(phoneAppearance(null, 0, true)).toBe('dark')
    expect(phoneAppearance(null, 0, false)).toBe('light')
  })
})

describe('splitDistance', () => {
  it('splits the figure from its unit', () => {
    expect(splitDistance('300 m')).toEqual({ figure: '300', unit: 'm' })
    expect(splitDistance('1,2 km')).toEqual({ figure: '1,2', unit: 'km' })
    expect(splitDistance('500 ft')).toEqual({ figure: '500', unit: 'ft' })
  })

  it('leaves a word as it is', () => {
    expect(splitDistance('Now')).toEqual({ figure: 'Now', unit: '' })
  })
})

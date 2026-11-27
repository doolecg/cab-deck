import { describe, expect, it } from 'vitest'
import { deadlineCheck, sameChecks, type TripCheck, type TripCheckInput, tripChecks } from './tripChecks'

type Job = NonNullable<TripCheckInput['job']>

/** A trip of 60 game minutes and 100 km, a job due in 120 minutes, plenty of rest and fuel. */
function input(change: Partial<TripCheckInput['telemetry']> = {}, job: Job | null = null): TripCheckInput {
  return {
    telemetry: {
      gameTime: 1000,
      navigationTime: 3600,
      navigationDistance: 100_000,
      fuelRange: 800,
      nextRestStop: 600,
      restKnown: true,
      ...change,
    },
    job,
    fuelLevel: 'ok',
  }
}

const due = (deliveryTime: number, cargoLoaded = true, active = true): Job => ({ active, cargoLoaded, deliveryTime })
const kinds = (checks: TripCheck[]) => checks.map((check) => `${check.kind}:${check.level}`)

describe('tripChecks', () => {
  it('has nothing without a route', () => {
    expect(tripChecks(input({ navigationDistance: 0 }, due(1000)), [])).toEqual([])
    expect(tripChecks(input({ navigationTime: 0 }, due(1000)), [])).toEqual([])
  })

  describe('deadline', () => {
    it('is absent without a job, before the cargo is loaded, with no deadline, or with no active job', () => {
      expect(tripChecks(input(), [])).toEqual([])
      expect(tripChecks(input({}, due(1120, false)), [])).toEqual([])
      expect(tripChecks(input({}, due(0)), [])).toEqual([])
      expect(tripChecks(input({}, due(1120, true, false)), [])).toEqual([])
    })

    it('is ok with half an hour or more to spare, amber under it, red when late', () => {
      const first = (deliveryTime: number) => tripChecks(input({}, due(deliveryTime)), [])[0]
      expect(first(1090)).toMatchObject({ level: 'ok', spare: 30 })
      expect(first(1089)).toMatchObject({ level: 'warn', spare: 29 })
      expect(first(1060)).toMatchObject({ level: 'warn', spare: 0 })
      expect(first(1059)).toMatchObject({ level: 'bad', spare: -1, past: false })
    })

    it('is red once the deadline has passed', () => {
      const [check] = tripChecks(input({ gameTime: 1200 }, due(1100)), [])
      expect(check).toMatchObject({ level: 'bad', past: true })
    })

    it("ignores a Convoy session's clock offset (lateness is by the player's own game time)", () => {
      const withOffset = input({}, due(1120))
      Object.assign(withOffset.telemetry, { multiplayerTimeOffset: 300 })
      expect(tripChecks(withOffset, [])).toEqual(tripChecks(input({}, due(1120)), []))
    })
  })

  describe('rest', () => {
    it('is absent when the game does not say, or when there is time enough', () => {
      expect(tripChecks(input({ restKnown: false, nextRestStop: 10 }), [])).toEqual([])
      expect(tripChecks(input({ restKnown: undefined, nextRestStop: 10 }), [])).toEqual([])
      expect(tripChecks(input({ nextRestStop: 600 }), [])).toEqual([])
    })

    it('shows when the rest comes due before the route ends', () => {
      // A short trip with the ring already amber (under two hours).
      expect(tripChecks(input({ nextRestStop: 90 }), [])).toEqual([
        { kind: 'rest', level: 'warn', left: 90, overdue: 0 },
      ])
      // A long trip, a rest that falls inside it, the ring still fine.
      const long = tripChecks(input({ navigationTime: 30_000, nextRestStop: 300 }), [])
      expect(long).toEqual([{ kind: 'rest', level: 'warn', left: 300, overdue: 0 }])
    })

    it('is red under an hour and when overdue', () => {
      expect(tripChecks(input({ nextRestStop: 40 }), [])[0]).toMatchObject({ level: 'bad', left: 40 })
      expect(tripChecks(input({ nextRestStop: -15 }), [])[0]).toMatchObject({ level: 'bad', left: 0, overdue: 15 })
    })

    it('stays a little past its edge once shown', () => {
      const trip = { navigationTime: 30_000 } // 500 minutes
      const shown = tripChecks(input({ ...trip, nextRestStop: 499 }), [])
      expect(shown).toHaveLength(1)
      expect(tripChecks(input({ ...trip, nextRestStop: 503 }), shown)).toHaveLength(1)
      expect(tripChecks(input({ ...trip, nextRestStop: 503 }), [])).toHaveLength(0)
      expect(tripChecks(input({ ...trip, nextRestStop: 506 }), shown)).toHaveLength(0)
    })
  })

  describe('fuel', () => {
    it('is absent without a range, or with enough', () => {
      expect(tripChecks(input({ fuelRange: 0 }), [])).toEqual([])
      expect(tripChecks(input({ fuelRange: 800 }), [])).toEqual([])
    })

    it('shows below the route plus margin and reserve, and clears only 30 km above it', () => {
      // 100 km x 1.1 + 30 = 140
      expect(tripChecks(input({ fuelRange: 140 }), [])).toEqual([])
      const shown = tripChecks(input({ fuelRange: 139 }), [])
      expect(shown).toEqual([{ kind: 'fuel', level: 'warn', rangeKm: 139, distanceKm: 100 }])
      expect(tripChecks(input({ fuelRange: 165 }), shown)).toHaveLength(1)
      expect(tripChecks(input({ fuelRange: 171 }), shown)).toHaveLength(0)
    })

    it('is red when the fuel ring is', () => {
      const bad: TripCheckInput = { ...input({ fuelRange: 50 }), fuelLevel: 'bad' }
      expect(tripChecks(bad, [])[0]).toMatchObject({ kind: 'fuel', level: 'bad' })
    })
  })

  it('puts the worst first, then deadline, rest, fuel', () => {
    const tight = tripChecks(input({ fuelRange: 50, nextRestStop: 90 }, due(1080)), [])
    expect(kinds(tight)).toEqual(['deadline:warn', 'rest:warn', 'fuel:warn'])
    const late = tripChecks(input({ fuelRange: 50, nextRestStop: 90 }, due(1000)), [])
    expect(kinds(late)).toEqual(['deadline:bad', 'rest:warn', 'fuel:warn'])
    const tired = tripChecks(input({ fuelRange: 50, nextRestStop: 30 }, due(1080)), [])
    expect(kinds(tired)).toEqual(['rest:bad', 'deadline:warn', 'fuel:warn'])
  })

  it('compares checks by what they show', () => {
    const a = tripChecks(input({ fuelRange: 100 }), [])
    expect(sameChecks(a, tripChecks(input({ fuelRange: 100.2 }), []))).toBe(true)
    expect(sameChecks(a, tripChecks(input({ fuelRange: 90 }), []))).toBe(false)
    expect(sameChecks(a, [])).toBe(false)
  })
})

describe('deadlineCheck', () => {
  const { telemetry } = input()
  it('is the deadline check alone, as tripChecks has it', () => {
    expect(deadlineCheck(telemetry, due(1180))).toEqual({
      kind: 'deadline',
      level: 'ok',
      due: 1180,
      spare: 120,
      past: false,
    })
    expect(deadlineCheck(telemetry, due(1085))).toMatchObject({ level: 'warn', spare: 25 })
    expect(deadlineCheck(telemetry, due(1050))).toMatchObject({ level: 'bad', spare: -10, past: false })
    expect(deadlineCheck(telemetry, due(900))).toMatchObject({ level: 'bad', past: true })
    expect(tripChecks(input({}, due(1050)), [])[0]).toEqual(deadlineCheck(telemetry, due(1050)))
  })

  it('is none without a route or a job to deliver', () => {
    expect(deadlineCheck({ ...telemetry, navigationDistance: 0 }, due(1180))).toBeNull()
    expect(deadlineCheck(telemetry, null)).toBeNull()
    expect(deadlineCheck(telemetry, due(1180, false))).toBeNull()
    expect(deadlineCheck(telemetry, due(1180, true, false))).toBeNull()
  })

  it('counts a coach’s deadline before anything is called loaded: its passengers are on from the start', () => {
    expect(deadlineCheck(telemetry, due(1180, false), true)).toMatchObject({ level: 'ok', spare: 120 })
    expect(deadlineCheck(telemetry, due(1180, false, false), true)).toBeNull()
  })
})

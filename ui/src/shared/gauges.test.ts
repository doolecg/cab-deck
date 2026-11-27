import { describe, expect, it } from 'vitest'
import {
  blocksOf,
  CARGO_BAD,
  CARGO_WARN,
  cargoRing,
  isCoach,
  passengersRing,
  FULL_DAY_MINUTES,
  formatHoursMinutes,
  fuelRing,
  healthRing,
  restRing,
} from './gauges'

describe('the fuel ring', () => {
  const truck = { fuelCapacity: 600, fuelWarningFactor: 0.15 }
  it('shows the share of the tank, by fuel.ts levels', () => {
    expect(fuelRing({ fuel: 384, fuelRange: 620 }, truck, '.', false)).toEqual({
      share: 0.64,
      level: 'ok',
      percent: 64,
      range: '620 km',
    })
    expect(fuelRing({ fuel: 120, fuelRange: 300 }, truck, '.', false).level).toBe('warn')
    expect(fuelRing({ fuel: 60, fuelRange: 100 }, truck, '.', false).level).toBe('bad')
  })
  it('is quiet, with the range, when the tank is not known', () => {
    expect(fuelRing({ fuel: 384, fuelRange: 620 }, null, '.', false)).toEqual({
      share: 0,
      level: 'quiet',
      percent: null,
      range: '620 km',
    })
  })
})

describe('the rest ring', () => {
  it('is quiet until the game says', () => {
    expect(restRing({}).level).toBe('quiet')
    expect(restRing({ nextRestStop: 300, restKnown: false }).level).toBe('quiet')
    expect(restRing({ nextRestStop: 300 }).level).toBe('quiet')
  })
  it('fills with the time left out of a full day', () => {
    const ring = restRing({ nextRestStop: 330, restKnown: true })
    expect(ring).toEqual({ share: 330 / FULL_DAY_MINUTES, level: 'ok', left: 330, overdue: 0 })
    expect(restRing({ nextRestStop: 2000, restKnown: true }).share).toBe(1)
  })
  it('turns amber under 2 hours and red under 1', () => {
    expect(restRing({ nextRestStop: 120, restKnown: true }).level).toBe('ok')
    expect(restRing({ nextRestStop: 119, restKnown: true }).level).toBe('warn')
    expect(restRing({ nextRestStop: 60, restKnown: true }).level).toBe('warn')
    expect(restRing({ nextRestStop: 59, restKnown: true }).level).toBe('bad')
  })
  it('says how long overdue, never a negative time left', () => {
    expect(restRing({ nextRestStop: -40, restKnown: true })).toEqual({ share: 1, level: 'bad', left: 0, overdue: 40 })
    expect(restRing({ nextRestStop: 0, restKnown: true })).toEqual({ share: 1, level: 'bad', left: 0, overdue: 0 })
  })
  it('shows h:mm', () => {
    expect(formatHoursMinutes(80)).toBe('1:20')
    expect(formatHoursMinutes(5)).toBe('0:05')
    expect(formatHoursMinutes(660)).toBe('11:00')
    expect(formatHoursMinutes(-3)).toBe('0:00')
  })
})

describe('the truck health ring', () => {
  it('is as healthy as the worst part', () => {
    const ring = healthRing({
      wearEngine: 0.04,
      wearTransmission: 0.02,
      wearCabin: 0,
      wearChassis: 0.01,
      wearWheels: 0.03,
    })
    expect(ring).toEqual({ share: 0.96, level: 'ok', percent: 96, worst: null })
  })
  it('names the worst part below 90%', () => {
    expect(healthRing({ wearEngine: 0.12, wearWheels: 0.05 })).toMatchObject({
      level: 'ok',
      percent: 88,
      worst: 'engine',
    })
  })
  it('turns amber below 85% and red below 70%', () => {
    expect(healthRing({ wearChassis: 0.15 }).level).toBe('ok')
    expect(healthRing({ wearChassis: 0.16 }).level).toBe('warn')
    expect(healthRing({ wearChassis: 0.3 }).level).toBe('warn')
    expect(healthRing({ wearChassis: 0.31 })).toMatchObject({ level: 'bad', worst: 'chassis' })
  })
  it('is quiet with no wear known', () => {
    expect(healthRing({})).toEqual({ share: 0, level: 'quiet', percent: null, worst: null })
  })
})

describe('the cargo ring', () => {
  const job = { active: true, cargoLoaded: true }
  it('is quiet with no cargo on', () => {
    expect(cargoRing({ trailerCargoDamage: 0 }, null).level).toBe('quiet')
    expect(cargoRing({ trailerCargoDamage: 0 }, { active: true, cargoLoaded: false }).level).toBe('quiet')
    expect(cargoRing({}, job).level).toBe('quiet')
  })
  it('shows the cargo undamaged, and the trailer', () => {
    expect(cargoRing({ trailerCargoDamage: 0, trailerWearChassis: 0.08, trailerWearWheels: 0.02 }, job)).toEqual({
      share: 1,
      level: 'ok',
      percent: 100,
      trailer: 92,
    })
    expect(cargoRing({ trailerCargoDamage: 0.01 }, job)).toMatchObject({ level: 'ok', percent: 99, trailer: null })
  })
  it('turns amber at 2% damage and red at 10%', () => {
    expect(cargoRing({ trailerCargoDamage: CARGO_WARN }, job).level).toBe('warn')
    expect(cargoRing({ trailerCargoDamage: 0.099 }, job).level).toBe('warn')
    expect(cargoRing({ trailerCargoDamage: CARGO_BAD }, job)).toMatchObject({ level: 'bad', percent: 90 })
  })
})

describe('the coach passengers ring', () => {
  it('knows the Coaches DLC buses and the mod coaches, not trucks', () => {
    expect(isCoach({ id: 'vehicle.scania.touring_23', name: 'Touring' })).toBe(true)
    expect(isCoach({ id: 'vehicle.man.lions_24', name: "Lion's Coach" })).toBe(true)
    expect(isCoach({ id: 'volvo.9700_23', name: '9700' })).toBe(true)
    expect(isCoach({ id: 'vehicle.setra.s516hd', name: 'Setra S 516 HD/2' })).toBe(true)
    expect(isCoach({ id: 'vehicle.daf.2021', name: 'XG+' })).toBe(false)
    expect(isCoach(null)).toBe(false)
  })

  it("shows Cab Deck's estimate of the passengers' mood, quiet without one", () => {
    expect(passengersRing(null)).toEqual({ share: 0, level: 'quiet', percent: null })
    expect(passengersRing(1)).toEqual({ share: 1, level: 'ok', percent: 100 })
    expect(passengersRing(0.8)).toMatchObject({ level: 'ok', percent: 80 })
    expect(passengersRing(0.6)).toMatchObject({ level: 'warn', percent: 60 })
    expect(passengersRing(0.3)).toMatchObject({ level: 'bad', percent: 30 })
    expect(passengersRing(1.4)).toMatchObject({ share: 1, percent: 100 })
  })
})

describe('blocksOf', () => {
  it('lights the share of ten blocks, at least one while there is any, none when quiet', () => {
    expect(blocksOf(1, 'ok')).toBe(10)
    expect(blocksOf(0.97, 'ok')).toBe(10)
    expect(blocksOf(0.5, 'ok')).toBe(5)
    expect(blocksOf(0.5, 'ok', 4)).toBe(2)
    expect(blocksOf(0.1, 'bad')).toBe(1)
    expect(blocksOf(0.01, 'bad')).toBe(1)
    expect(blocksOf(0, 'bad')).toBe(0)
    expect(blocksOf(0.9, 'quiet')).toBe(0)
    expect(blocksOf(7, 'ok')).toBe(10)
    expect(blocksOf(Number.NaN, 'ok')).toBe(0)
  })
})

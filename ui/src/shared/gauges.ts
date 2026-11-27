import type { JobInfo, Telemetry, TruckInfo } from './host'
import { type FuelLevel, fuelGauge, fuelRangeText } from './fuel'

/**
 * The trip sheet's four ring gauges, as small as a watch's complications: Fuel, Rest, Truck health and Cargo. Each
 * is a share of a ring (0..1), how it stands (fine, warn, bad; or `quiet`: nothing to say, the ring empty and grey),
 * and what it shows; the words round it are strings.ts's (MapScreen.tsx puts them together).
 *
 * The game's new fields (`nextRestStop`, `restKnown`, the wear and the cargo's damage) are absent from an older
 * plugin: that gauge is quiet then, so the row of four never changes shape.
 */

export type GaugeLevel = FuelLevel | 'quiet'

/** The ring's share, 0..1, and its level. */
interface Ring {
  share: number
  level: GaugeLevel
}

export interface FuelRing extends Ring {
  /** Whole percent of the tank, `null` when its size isn't known (quiet: the range alone). */
  percent: number | null
  /** The range as shown, `null` when the game gives none. */
  range: string | null
}

/** The fuel: the tank's share as fuel.ts has it (its thresholds: amber near the low-fuel light, red once it's on). */
export function fuelRing(
  telemetry: Pick<Telemetry, 'fuel' | 'fuelRange'>,
  truck: Pick<TruckInfo, 'fuelCapacity' | 'fuelWarningFactor'> | null,
  decimal: string,
  mph: boolean,
): FuelRing {
  const gauge = fuelGauge(telemetry, truck, decimal, mph)
  if (!gauge)
    return { share: 0, level: 'quiet', percent: null, range: fuelRangeText(telemetry.fuelRange, decimal, mph) }
  return { share: gauge.share, level: gauge.level, percent: gauge.percent, range: gauge.range }
}

/**
 * A full driving day, in-game minutes: the ring is full with this long to go. ETS2 and ATS have the driver sleep about
 * every 11 in-game hours (the game's usual limit, with its fatigue simulation on; nothing in the SDK says it, so this is
 * the scale, not a rule: a longer time left just shows a full ring).
 */
export const FULL_DAY_MINUTES = 11 * 60
/** Amber with less than this left, red with less than this (minutes), and red once overdue. */
export const REST_SOON = 120
export const REST_NOW = 60

export interface RestRing extends Ring {
  /** Minutes left (0 once overdue), `null` when the game doesn't say. */
  left: number | null
  /** Minutes overdue (0 while there's time left). */
  overdue: number
}

/**
 * The rest the driver needs: the ring the time left out of a full day. Quiet while the game hasn't said (`restKnown`
 * false or absent). With the game's fatigue simulation off it may send nothing, or a value that never changes: that
 * just shows as it is (nothing here can tell the two apart).
 */
export function restRing(telemetry: Pick<Telemetry, 'nextRestStop' | 'restKnown'>): RestRing {
  const minutes = telemetry.nextRestStop
  if (telemetry.restKnown !== true || typeof minutes !== 'number' || !Number.isFinite(minutes)) {
    return { share: 0, level: 'quiet', left: null, overdue: 0 }
  }
  const whole = Math.round(minutes)
  // Overdue: the ring full, in red (an empty red ring wouldn't show), and the words say "Rest now".
  if (whole <= 0) return { share: 1, level: 'bad', left: 0, overdue: Math.max(0, -whole) }
  return {
    share: Math.min(1, whole / FULL_DAY_MINUTES),
    level: whole < REST_NOW ? 'bad' : whole < REST_SOON ? 'warn' : 'ok',
    left: whole,
    overdue: 0,
  }
}

/** In-game minutes as the ring shows them, "h:mm" ("1:05", "0:40", "11:00"). */
export function formatHoursMinutes(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** The truck's parts the game wears, as the telemetry names them. */
export const PARTS = ['engine', 'transmission', 'cabin', 'chassis', 'wheels'] as const
export type Part = (typeof PARTS)[number]

const WEAR_FIELD = {
  engine: 'wearEngine',
  transmission: 'wearTransmission',
  cabin: 'wearCabin',
  chassis: 'wearChassis',
  wheels: 'wearWheels',
} as const satisfies Record<Part, keyof Telemetry>

/** Judgement calls (nothing in the game says when a truck wants the garage): amber below 85% health, red below 70%;
 * the worst part named below 90%. */
export const HEALTH_WARN = 0.85
export const HEALTH_BAD = 0.7
export const HEALTH_NAME_PART = 0.9

export interface HealthRing extends Ring {
  /** Whole percent, `null` with no wear known (an older plugin). */
  percent: number | null
  /** The worst part, named only below HEALTH_NAME_PART. */
  worst: Part | null
}

function share01(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null
}

/** Whole percent of a share, never 100% short of whole nor 0% above none. */
function percentOf(share: number): number {
  if (share > 0 && share < 0.01) return 1
  if (share < 1 && share > 0.99) return 99
  return Math.round(share * 100)
}

/** The truck's health: as healthy as its worst part (100% less the most worn of the five). */
export function healthRing(telemetry: Partial<Pick<Telemetry, (typeof WEAR_FIELD)[Part]>>): HealthRing {
  let worst: Part | null = null
  let most = -1
  for (const part of PARTS) {
    const wear = share01(telemetry[WEAR_FIELD[part]])
    if (wear !== null && wear > most) [worst, most] = [part, wear]
  }
  if (worst === null) return { share: 0, level: 'quiet', percent: null, worst: null }
  const health = 1 - most
  return {
    share: health,
    level: health < HEALTH_BAD ? 'bad' : health < HEALTH_WARN ? 'warn' : 'ok',
    percent: percentOf(health),
    worst: health < HEALTH_NAME_PART ? worst : null,
  }
}

/**
 * The Coaches DLC's buses, by the model ids the SDK gives (the host's speakers.rs lists the same three), and the
 * Oyuncuyusbis mod coaches by the words in their names. A bus has no trailer and so no cargo to damage.
 */
const COACH_MODELS = ['man.lions_24', 'scania.touring_23', 'volvo.9700_23']
const COACH_WORDS = ['travego', 'setra', 'lion', 'coach', 'touring', '9700']

/** Whether the truck being driven is a coach (a bus of the Coaches DLC or a mod's), from its id and name. */
export function isCoach(truck: Pick<TruckInfo, 'id' | 'name'> | null | undefined): boolean {
  if (!truck) return false
  const id = truck.id.replace(/^vehicle\./, '').toLowerCase()
  if (COACH_MODELS.includes(id)) return true
  const words = `${id} ${truck.name}`.toLowerCase().replace(/[_.-]/g, ' ')
  return COACH_WORDS.some((word) => words.includes(word))
}

/** The passengers' ring is amber below this share of their mood, red below `PASSENGERS_BAD`. */
export const PASSENGERS_WARN = 0.75
export const PASSENGERS_BAD = 0.5

export interface PassengersRing extends Ring {
  /** Whole percent of the passengers' mood, `null` when there is none yet (quiet). */
  percent: number | null
}

/**
 * The passengers' ring, in a coach's place of the cargo ring. The telemetry SDK has no passenger happiness, so this
 * is Cab Deck's own estimate of it (passengerMood.ts: how smoothly the coach is driven), `score` 0..1; quiet with
 * none (`null`: nothing driven yet).
 */
export function passengersRing(score: number | null): PassengersRing {
  if (score === null || !Number.isFinite(score)) return { share: 0, level: 'quiet', percent: null }
  const share = Math.min(1, Math.max(0, score))
  const percent = percentOf(share)
  // Against the percent shown, so the colour never disagrees with the figure.
  const level = percent < PASSENGERS_BAD * 100 ? 'bad' : percent < PASSENGERS_WARN * 100 ? 'warn' : 'ok'
  return { share, level, percent }
}

/** Amber at any cargo damage of 2% or more, red from 10%. */
export const CARGO_WARN = 0.02
export const CARGO_BAD = 0.1

export interface CargoRing extends Ring {
  /** Whole percent of the cargo undamaged, `null` with no cargo on (quiet: "No cargo"). */
  percent: number | null
  /** The trailer's own health (its worst part), whole percent, `null` when it isn't known. */
  trailer: number | null
}

/** The cargo: 100% less its damage, while a job has it on (else quiet); the trailer's health beside it. */
export function cargoRing(
  telemetry: Pick<Telemetry, 'trailerCargoDamage' | 'trailerWearChassis' | 'trailerWearWheels'>,
  job: Pick<JobInfo, 'active' | 'cargoLoaded'> | null,
): CargoRing {
  const damage = share01(telemetry.trailerCargoDamage)
  if (!job?.active || !job.cargoLoaded || damage === null) {
    return { share: 0, level: 'quiet', percent: null, trailer: null }
  }
  const wear = [share01(telemetry.trailerWearChassis), share01(telemetry.trailerWearWheels)].filter(
    (value): value is number => value !== null,
  )
  return {
    share: 1 - damage,
    // Against the percent shown, so the colour never disagrees with the figure ("98%" amber, "90%" red).
    level: damage >= CARGO_BAD - 1e-9 ? 'bad' : damage >= CARGO_WARN - 1e-9 ? 'warn' : 'ok',
    percent: percentOf(1 - damage),
    trailer: wear.length > 0 ? percentOf(1 - Math.max(...wear)) : null,
  }
}

/** How many blocks a gauge's bar has: thin ones, so its level reads finely (owner 2026-11-27: "more bars"). */
export const GAUGE_BLOCKS = 10

/** The blocks of a gauge's bar (strings: its length): of `of` in all, the share rounded, at least one while there is
 * any (a nearly empty tank still shows its one red block), none when the gauge has nothing to say. */
export function blocksOf(share: number, level: GaugeLevel, of = GAUGE_BLOCKS): number {
  if (level === 'quiet' || !(share > 0)) return 0
  return Math.min(of, Math.max(1, Math.round(share * of)))
}

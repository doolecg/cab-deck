import type { JobInfo, Telemetry } from './host'
import { type GaugeLevel, REST_NOW, restRing } from './gauges'

/**
 * What the trip sheet warns about before the truck gets there: a delivery that will be late, a rest that falls due
 * on the way, a tank that won't last. Pure, from the game's own numbers: the route's time and distance left, the
 * job's deadline, the rest and the fuel range. The words and the chips are MapScreen's.
 *
 * Units, as the rest of the phone has them: `navigationTime` in-game seconds, `navigationDistance` game metres,
 * `nextRestStop` and `gameTime` in-game minutes, `fuelRange` km.
 */

export type CheckLevel = 'ok' | 'warn' | 'bad'

export type TripCheck =
  | { kind: 'deadline'; level: CheckLevel; due: number; spare: number; past: boolean }
  | { kind: 'rest'; level: CheckLevel; left: number; overdue: number }
  | { kind: 'fuel'; level: CheckLevel; rangeKm: number; distanceKm: number }

export interface TripCheckInput {
  telemetry: Pick<Telemetry, 'gameTime' | 'navigationTime' | 'navigationDistance' | 'fuelRange'> &
    Partial<Pick<Telemetry, 'nextRestStop' | 'restKnown'>>
  job: Pick<JobInfo, 'active' | 'cargoLoaded' | 'deliveryTime'> | null
  /** The fuel ring's own level (gauges.ts), so a "bad" here is the ring's red too. */
  fuelLevel: GaugeLevel
}

/** A delivery with less than this many minutes to spare is amber (a judgement call: the game has no such level). */
export const DEADLINE_TIGHT = 30
/** Fuel for the rest of the route: its distance times this, plus the reserve, km (the game's range is a guess too). */
export const FUEL_MARGIN = 1.1
export const FUEL_RESERVE_KM = 30
/** Once shown, the fuel check goes only with this much more range than it needed, so it doesn't flicker at the edge. */
export const FUEL_CLEAR_KM = 30
/** Likewise for the rest: once shown, it stays until the time left is this many minutes past the trip's. */
export const REST_BAND = 5

const LEVEL_ORDER: Record<CheckLevel, number> = { bad: 0, warn: 1, ok: 2 }
const KIND_ORDER: Record<TripCheck['kind'], number> = { deadline: 0, rest: 1, fuel: 2 }

/** Late or not by the player's own time, as destinationView does it (the sheet's on-time box words it on the cab's
 * clock): `null` with no route, or no delivery with a deadline on. */
export function deadlineCheck(
  telemetry: Pick<TripCheckInput['telemetry'], 'gameTime' | 'navigationTime' | 'navigationDistance'>,
  job: TripCheckInput['job'],
  coach = false,
): Extract<TripCheck, { kind: 'deadline' }> | null {
  if (!(telemetry.navigationDistance > 0) || !(telemetry.navigationTime > 0)) return null
  // A coach's passengers are on from the start (the game may never call them "loaded"): its deadline counts throughout.
  if (!(job?.active && (job.cargoLoaded || coach) && job.deliveryTime > 0)) return null
  const eta = telemetry.gameTime + telemetry.navigationTime / 60
  const spare = Math.round(job.deliveryTime - eta)
  const past = telemetry.gameTime > job.deliveryTime
  const level: CheckLevel = past || spare < 0 ? 'bad' : spare < DEADLINE_TIGHT ? 'warn' : 'ok'
  return { kind: 'deadline', level, due: job.deliveryTime, spare, past }
}

/**
 * The checks that apply now, worst first. `previous` is what was showing a moment ago: a check already there is
 * kept past its threshold by a small band (rest, fuel), so a figure hovering at the edge doesn't blink.
 */
export function tripChecks(input: TripCheckInput, previous: readonly TripCheck[]): TripCheck[] {
  const { telemetry, job } = input
  if (!(telemetry.navigationDistance > 0) || !(telemetry.navigationTime > 0)) return []
  const tripMinutes = telemetry.navigationTime / 60
  const checks: TripCheck[] = []

  const deadline = deadlineCheck(telemetry, job)
  if (deadline) checks.push(deadline)

  // A rest that comes due before the route ends, or one already due.
  if (telemetry.restKnown === true) {
    const ring = restRing({ nextRestStop: telemetry.nextRestStop ?? Number.NaN, restKnown: true })
    if (ring.left !== null) {
      const held = previous.some((check) => check.kind === 'rest')
      const margin = held ? REST_BAND : 0
      const needed = ring.left < tripMinutes + margin || ring.level === 'warn' || ring.level === 'bad'
      if (needed) {
        const level: CheckLevel = ring.left < REST_NOW || ring.overdue > 0 ? 'bad' : 'warn'
        checks.push({ kind: 'rest', level, left: ring.left, overdue: ring.overdue })
      }
    }
  }

  // A tank that won't last to the end of the route, with a margin.
  if (telemetry.fuelRange > 0) {
    const distanceKm = telemetry.navigationDistance / 1000
    const need = distanceKm * FUEL_MARGIN + FUEL_RESERVE_KM
    const held = previous.some((check) => check.kind === 'fuel')
    const needed = held ? telemetry.fuelRange <= need + FUEL_CLEAR_KM : telemetry.fuelRange < need
    if (needed) {
      checks.push({
        kind: 'fuel',
        level: input.fuelLevel === 'bad' ? 'bad' : 'warn',
        rangeKm: Math.round(telemetry.fuelRange),
        distanceKm: Math.round(distanceKm),
      })
    }
  }

  return checks.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
}

/** The same checks, to the figure shown (so the screen is told of a change only when it would look different). */
export function sameChecks(a: readonly TripCheck[], b: readonly TripCheck[]): boolean {
  return a.length === b.length && a.every((check, index) => JSON.stringify(check) === JSON.stringify(b[index]))
}

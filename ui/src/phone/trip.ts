import { type ClockStyle, formatGameTime, formatTripDistance, formatTripTime, roadSpeed } from '../shared/format'
import { cabClock, type Telemetry } from '../shared/host'
import { type Appearance, type AppearanceMode, resolveAppearance } from '../cabin/state/appearance'
import { nextStop } from '../cabin/maps/nextStop'
import type { Strings } from '../cabin/state/strings'

/**
 * What the phone's drive screen shows, worked out from the cab's own data and in the cab's own words: the trip
 * (as the cab's trip pill, dashboard/MapView.tsx), the speed against the limit, and day or night.
 */

/** The trip while the game's GPS has a route: when the truck arrives (the cab's clock), the time left (to the
 * player's next stop first, as the cab shows it) and the distance left, as the game counts them. */
export interface Trip {
  arrival: string
  time: string
  distance: string
  /** "Next stop · 12 km" while one of the player's stops is still ahead, else `null`. */
  nextStop: string | null
}

export function tripOf(
  telemetry: Telemetry | null,
  route: { distances: readonly number[] } | null,
  stops: readonly number[],
  next: number,
  clockShift: number,
  mph: boolean,
  text: Strings,
  clock: ClockStyle,
): Trip | null {
  if (!telemetry || telemetry.navigationDistance <= 0) return null
  const minutes = telemetry.navigationTime / 60
  const stop = route
    ? nextStop(stops, route.distances, next, telemetry.navigationDistance, telemetry.navigationTime)
    : null
  const total = formatTripTime(minutes, text)
  return {
    arrival: formatGameTime(Math.round(cabClock(telemetry, clockShift) + minutes), clock),
    time: stop ? `${formatTripTime(stop.minutes, text)} | ${total}` : total,
    distance: formatTripDistance(telemetry.navigationDistance, text.decimal, mph),
    nextStop: stop ? `${text.trip.nextStop} · ${formatTripDistance(stop.distance, text.decimal, mph)}` : null,
  }
}

/** Over the limit by more than this (km/h or mph, whichever is shown), the speed bubble turns red: not at the
 * limit itself, so it doesn't flicker there (docs/cabdeck-map-look.html, the speed bubble). */
export const OVER_BY = 3

/** The speed and the limit as shown (whole km/h or mph; the limit 0 when none is known), and whether it's over. */
export function speedsOf(
  telemetry: Telemetry | null,
  mph: boolean,
): { speed: number; limit: number; over: boolean } | null {
  if (!telemetry) return null
  const speed = roadSpeed(telemetry.speed, mph)
  const limit = telemetry.navigationSpeedLimit > 0 ? roadSpeed(telemetry.navigationSpeedLimit, mph) : 0
  return { speed, limit, over: limit > 0 && speed > limit + OVER_BY }
}

/** Day or night, as the cab's own `auto` decides it (night by the game's clock, or the headlights on); with no
 * game to go by, as the phone itself is (`prefersDark`). */
export function phoneAppearance(
  telemetry: Telemetry | null,
  clockShift: number,
  prefersDark: boolean,
  mode: AppearanceMode = 'auto',
): Appearance {
  if (mode !== 'auto') return mode
  if (!telemetry) return prefersDark ? 'dark' : 'light'
  return resolveAppearance('auto', { gameTime: cabClock(telemetry, clockShift), lowBeam: telemetry.lowBeam })
}

/** A distance as the turn card shows it: the figure big, its unit small ("300" "m"); a word alone ("Now") as it is. */
export function splitDistance(distance: string): { figure: string; unit: string } {
  const match = /^(.*\d)\s+(\D+)$/.exec(distance)
  return match ? { figure: match[1], unit: match[2] } : { figure: distance, unit: '' }
}

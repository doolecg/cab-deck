import { type ClockStyle, formatGameTime } from '../shared/format'

/**
 * The trip sheet's two clocks, labelled so they can't be taken for each other: the game's ("Game", the day and the
 * time as the truck's own clock reads them: the cab's `cabClock`, its time zone shift and all) and the phone's own
 * ("Real", in the phone's own 12- or 24-hour style).
 */

/** The game's day and time, "Thu 14:14" (or "Thu 2:14 PM"), from minutes since day 0 (a Monday). */
export function gameClockText(minutes: number, days: readonly string[], clock: ClockStyle): string {
  const day = days[((Math.floor(minutes / 1440) % 7) + 7) % 7] ?? ''
  const time = formatGameTime(Math.floor(minutes), clock)
  return day ? `${day} ${time}` : time
}

/** The phone's own time as it shows its clock (its locale's 12- or 24-hour style), from `locale` (`undefined`: the
 * phone's own). */
export function realClockFormat(locale?: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' })
}

/** Milliseconds from `now` (ms since the epoch) to the next minute, and a little past it, so the clock that waits for
 * it reads the new minute. */
export function msToNextMinute(now: number): number {
  return 60_000 - (now % 60_000) + 20
}

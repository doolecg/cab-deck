import { formatTripDistance } from '../shared/format'
import type { Telemetry, TruckInfo } from '../shared/host'

/**
 * The trip sheet's fuel gauge (docs/cabdeck-map-look.html, "Fuel gauge"): the tank from 0 to 100%, in quarters as
 * the dashboard shows it, the range beside it; amber when the game's low-fuel light is near, red once it's on.
 *
 * From the truck's tank (`truck.fuelCapacity`, litres) and its low-fuel level (`truck.fuelWarningFactor`, the share
 * of the tank the game's light comes on below), and the telemetry's fuel (litres) and range (km). A plugin older
 * than those two fields, or a game that doesn't say the tank's size, has no gauge: the range alone, as a chip.
 */

/** The game's low-fuel level when it doesn't say one (the SDK's own default, `fuel.warning.factor`). */
export const DEFAULT_WARNING = 0.15
/** Amber from this far above the low-fuel level (0.10: amber from 25% with the default 15%). */
export const NEAR_WARNING = 0.1

export type FuelLevel = 'ok' | 'warn' | 'bad'

export interface FuelGauge {
  /** The share of the tank left, 0..1. */
  share: number
  /** As shown: whole percent. */
  percent: number
  level: FuelLevel
  /** The range as shown ("620 km", "385 mi"), `null` when the game gives none. */
  range: string | null
}

/** The range as shown, from the game's figure in km; `null` with none. */
export function fuelRangeText(rangeKm: number, decimal: string, mph: boolean): string | null {
  return rangeKm > 0 ? formatTripDistance(rangeKm * 1000, decimal, mph) : null
}

/** How low `share` is against the low-fuel level `warning` (0 or out of range: the default). */
export function fuelLevel(share: number, warning: number): FuelLevel {
  const light = warning > 0 && warning < 1 ? warning : DEFAULT_WARNING
  if (share <= light) return 'bad'
  if (share <= light + NEAR_WARNING) return 'warn'
  return 'ok'
}

/** The gauge, or `null` when the tank's size isn't known (the range chip then). */
export function fuelGauge(
  telemetry: Pick<Telemetry, 'fuel' | 'fuelRange'> | null,
  truck: Pick<TruckInfo, 'fuelCapacity' | 'fuelWarningFactor'> | null,
  decimal: string,
  mph: boolean,
): FuelGauge | null {
  const capacity = truck?.fuelCapacity ?? 0
  if (!telemetry || !(capacity > 0) || !Number.isFinite(telemetry.fuel)) return null
  const share = Math.min(1, Math.max(0, telemetry.fuel / capacity))
  return {
    share,
    // Never "0%" while there's fuel in the tank, nor "100%" short of full.
    percent: share > 0 && share < 0.01 ? 1 : share < 1 && share > 0.99 ? 99 : Math.round(share * 100),
    level: fuelLevel(share, truck?.fuelWarningFactor ?? 0),
    range: fuelRangeText(telemetry.fuelRange, decimal, mph),
  }
}

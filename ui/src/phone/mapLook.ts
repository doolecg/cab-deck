import { create } from 'zustand'
import { type DriveLook, type MapColours, toDriveLook, toMapColours } from '../cabin/maps/mapLookTypes'
import { useCabin } from '../cabin/state/store'

/**
 * The phone's map colours (road or classic) and drive look (clean or detailed): kept in this browser, as the phone never
 * gets the cab's settings message (blackNight.ts's way). The map reads them from `useCabin` (`mapColours`, `mapLook`),
 * so they are put there on load and on every change.
 */

export const COLOURS_KEY = 'cabdeck.phone.mapColours'
export const LOOK_KEY = 'cabdeck.phone.mapLook'

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function keep(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Not kept (private browsing): as chosen for this visit still.
  }
}

/** What was kept, road and detailed where nothing was (or it isn't a choice). */
export function loadMapLook(): { colours: MapColours; look: DriveLook } {
  return { colours: toMapColours(stored(COLOURS_KEY)), look: toDriveLook(stored(LOOK_KEY)) }
}

const initial = loadMapLook()
export const useMapLook = create<{ colours: MapColours; look: DriveLook }>()(() => initial)
useCabin.setState({ mapColours: initial.colours, mapLook: initial.look })

/** Chooses the colours, and keeps that. */
export function setMapColours(colours: MapColours): void {
  useMapLook.setState({ colours })
  useCabin.setState({ mapColours: colours })
  keep(COLOURS_KEY, colours)
}

/** Chooses the look while driving, and keeps that. */
export function setDriveLook(look: DriveLook): void {
  useMapLook.setState({ look })
  useCabin.setState({ mapLook: look })
  keep(LOOK_KEY, look)
}

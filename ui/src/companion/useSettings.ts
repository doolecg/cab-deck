import type { Controls } from '../shared/controls'
import type { IconStyle } from '../shared/customize'
import type { Equalizer } from '../shared/host'
import { call, on } from './bridge'
import { useCallback, useEffect, useState } from 'react'

/** The player's settings. Mirrors `cabdeck_host::settings::Settings`; the app owns and saves them. */
export interface Settings {
  interaction: {
    /** Cursor speed multiplier, `SENSITIVITY.min`..`SENSITIVITY.max`. */
    sensitivity: number
  }
  /** What Cab Deck does from the game: each action's bindings (`../shared/controls`). */
  controls: Controls
  screen: {
    truckStrip: TruckStrip
  }
  /** How the screen looks (Customize): a wallpaper's id and one of the player's icon sets, by name; `null`:
   * none chosen (the cab's default wallpaper, Cab Deck's own icons). */
  look: {
    wallpaper: string | null
    iconSet: string | null
    /** Light or dark icons, or as the screen is. */
    iconStyle: IconStyle
  }
  /** The graphics card the screen is drawn on: one the player chose (an `Adapter`'s id), or `null`:
   * Cab Deck picks (the game's). */
  graphics: {
    gpu: string | null
  }
  /** The cab's sound: its Equalizer (the cab's own Settings) and which of a coach's speakers play (here, never in
   * the cab). */
  sound: {
    equalizer: Equalizer
    custom: boolean
    coach: CoachSpeakers
  }
  /** The cab's map: whether its buildings rise from it, and its bridges and ramps; and whether the maps are
   * prepared faster (every processor thread, up to 80% of the memory). */
  map: {
    buildings: boolean
    roads: boolean
    fast: boolean
    colours: 'road' | 'classic'
    look: 'clean' | 'detailed'
  }
  /** The language Cab Deck speaks in the cab and here: one of the game's (`de_de`), or `null`: the game's. */
  language: string | null
  /** The phone GPS's server. */
  phone: {
    /** Also answer https, with a certificate authority the player installs on the phone, so Chrome can install the
     * page as an app (`cabdeck_host::phone_tls`). Off until turned on. */
    secure: boolean
    /** Let a paired phone show the truck screen itself and take its taps (`cabdeck_host::phone_screen`). Off until
     * turned on: it shows accounts and web pages too. */
    screen: boolean
  }
}

/** Mirrors `cabdeck_host::settings::CoachSpeakers`: a coach plays through its driver's pair, or through every
 * unit over the passengers' seats. */
export type CoachSpeakers = 'driver' | 'passengers'

/** Mirrors `cabdeck_host::settings::TruckStrip`: the truck's own strip beside Cab Deck, kept or not. */
export type TruckStrip = 'auto' | 'off'

/** Mirrors `cabdeck_host::settings::KeyCode`: a key of the keyboard or a button of the mouse, as Windows
 * numbers it (its virtual-key code: 0x05 the mouse's back button, 0x31 the 1 key, 0xA4 Left Alt). */
export type KeyCode = number

/** The keys the onboarding offers to hold (its keycaps), by the names their words have. */
export type KeyPreset = 'leftAlt' | 'rightCtrl' | 'mouseBack' | 'mouseForward'

export const KEY_PRESETS: Record<KeyPreset, KeyCode> = {
  leftAlt: 0xa4,
  rightCtrl: 0xa3,
  mouseBack: 0x05,
  mouseForward: 0x06,
}

/** The key Cab Deck starts with: Left Alt. */
export const DEFAULT_KEY = KEY_PRESETS.leftAlt

/** Use screen's key held while using the screen, or pressed once to start and again to stop. */
export type InteractionMode = 'hold' | 'toggle'

/** The actions the Controls page sets a key for (besides Use screen): the playing music's volume up and down,
 * play/pause, and the screen's brightness down and up. */
export type KeybindId =
  | 'volumeUp'
  | 'volumeDown'
  | 'playPause'
  | 'brightnessDown'
  | 'brightnessUp'
  | 'home'
  | 'back'
  | 'maps'
  | 'music'
  | 'search'
  | 'zoomIn'
  | 'zoomOut'
  | 'recentre'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'ok'
  | 'muteGuidance'

/** In a row as their default keys are (1 to 5), as on a stereo: volume down, play/pause, volume up; then
 * brightness down and up; then the screen's own, none bound at first. (Next song and the one before follow the
 * volume keys held.) */
export const KEYBIND_IDS: KeybindId[] = [
  'volumeDown',
  'playPause',
  'volumeUp',
  'brightnessDown',
  'brightnessUp',
  'home',
  'back',
  'maps',
  'music',
  'search',
  'zoomIn',
  'zoomOut',
  'recentre',
  'up',
  'down',
  'left',
  'right',
  'ok',
  'muteGuidance',
]

/** Mirrors `cabdeck_host::settings::Sensitivity` (the app corrects anything outside it). */
export const SENSITIVITY = { min: 0.5, max: 3, step: 0.1 }

export interface SettingsState {
  /** `null` until loaded. */
  settings: Settings | null
  /** Saves new settings; the app applies them at once. */
  update(settings: Settings): Promise<void>
  /** Why the last save failed, if it did. */
  error: string | null
}

/** The current settings, kept in step with every change (from this window or another). */
export function useSettings(): SettingsState {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    call<Settings>('get_settings').then((loaded) => active && setSettings(loaded))
    const stop = on<Settings>('settings-changed', setSettings)
    return () => {
      active = false
      stop()
    }
  }, [])

  const update = useCallback(async (next: Settings) => {
    setSettings(next)
    try {
      setSettings(await call<Settings>('update_settings', { settings: next }))
      setError(null)
    } catch (e) {
      setError(String(e))
      setSettings(await call<Settings>('get_settings'))
    }
  }, [])

  return { settings, update, error }
}

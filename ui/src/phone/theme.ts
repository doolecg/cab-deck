import { create } from 'zustand'
import type { AppearanceMode } from '../cabin/state/appearance'

/**
 * The phone's day or night theme, the player's choice (the trip sheet's Theme row): `auto` follows the truck as the
 * cab's Auto does (night, headlights; the phone's own setting with no game), `dark` and `light` are fixed (owner
 * 2026-11-27: "the dark mode"). Kept in this browser; the cab's own choice is its Settings app's Appearance.
 */

const KEY = 'cabdeck.phone.theme'

function stored(): AppearanceMode {
  try {
    const value = localStorage.getItem(KEY)
    return value === 'dark' || value === 'light' ? value : 'auto'
  } catch {
    return 'auto'
  }
}

export const useThemeChoice = create<{ mode: AppearanceMode }>()(() => ({ mode: stored() }))

/** Sets the theme, and keeps it. */
export function setThemeChoice(mode: AppearanceMode): void {
  useThemeChoice.setState({ mode })
  try {
    localStorage.setItem(KEY, mode)
  } catch {
    // Not kept (private browsing): this visit's still.
  }
}

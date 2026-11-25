import type { KeybindAction } from '../shared/host'

/** The actions that work the screen itself (screenActions.ts); the rest are the music's and the brightness's
 * (CabinApp.tsx). */
const SCREEN_ACTIONS = new Set<KeybindAction>([
  'home',
  'back',
  'maps',
  'music',
  'up',
  'down',
  'left',
  'right',
  'ok',
  'zoomIn',
  'zoomOut',
  'recentre',
  'search',
  'muteGuidance',
])

export function isScreenAction(action: KeybindAction): boolean {
  return SCREEN_ACTIONS.has(action)
}

/** The open app's back button the player would press: the last one shown and pressable (the innermost:
 * Destinations' over the search panel's close), if any. */
export function innermostBack(root: ParentNode): HTMLButtonElement | null {
  const shown = [...root.querySelectorAll<HTMLButtonElement>('[data-back]')].filter(
    (button) => !button.disabled && button.getClientRects().length > 0,
  )
  return shown.at(-1) ?? null
}

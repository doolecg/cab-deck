import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { KeybindAction } from '../shared/host'
import { panLiveMap, recentreLiveMap, zoomLiveMap } from './maps/liveMap'
import { innermostBack, isScreenAction } from './screenActionList'
import { musicAppOf } from './state/navigation'
import { go, useCabin } from './state/store'

/**
 * The player's controls that work the screen itself (the plan's phase 3), pressed in the game: Home, Back, Maps,
 * Music, the map's zoom, recentre, pan and search, and the route's spoken directions off or on. Each does what
 * the player's own press on the screen does. Up, Down, Left and Right pan the map where it can be moved; with OK,
 * they move round the rest of the screen once it has a focus ring (the plan's phase 4).
 */

/** How far a press of Up, Down, Left or Right moves the map, CSS pixels. */
export const PAN_STEP = 160

/** Whether the route's spoken directions are off (Mute guidance), kept between drives. */
export const useGuidanceVoice = create<{ muted: boolean }>()(
  persist((): { muted: boolean } => ({ muted: false }), {
    name: 'haulnav-guidance-voice',
    storage: createJSONStorage(() => localStorage),
  }),
)

/** Does `action` if it's one that works the screen; `false` if it isn't. */
export function doScreenAction(action: KeybindAction): boolean {
  if (!isScreenAction(action)) return false
  switch (action) {
    case 'home':
      go({ type: 'pressHome' })
      break
    case 'back':
      pressBack()
      break
    case 'maps':
      go({ type: 'openApp', app: 'maps' })
      break
    case 'music':
      go({ type: 'openApp', app: musicAppOf(useCabin.getState().navigation.recents) })
      break
    case 'up':
      panLiveMap(0, -PAN_STEP)
      break
    case 'down':
      panLiveMap(0, PAN_STEP)
      break
    case 'left':
      panLiveMap(-PAN_STEP, 0)
      break
    case 'right':
      panLiveMap(PAN_STEP, 0)
      break
    case 'zoomIn':
      zoomLiveMap(1)
      break
    case 'zoomOut':
      zoomLiveMap(-1)
      break
    case 'recentre':
      recentreLiveMap()
      break
    case 'search':
      openMapSearch()
      break
    case 'muteGuidance':
      useGuidanceVoice.setState((voice) => ({ muted: !voice.muted }))
      break
    case 'ok':
      // The focus ring's press (the plan's phase 4).
      break
  }
  return true
}

/** The open app's own back button pressed ([`innermostBack`]); with none, an app goes back Home as the sidebar's
 * Home button takes it. */
function pressBack(): void {
  const back = innermostBack(document)
  if (back) back.click()
  else if (useCabin.getState().navigation.route.kind === 'app') go({ type: 'pressHome' })
}

/** How long Maps has to come up before its search button is pressed, ms. */
const SEARCH_WAIT_MS = 1500

/** Opens Maps, then its search (its button pressed, as the player would), once it's there. */
function openMapSearch(): void {
  go({ type: 'openApp', app: 'maps' })
  const started = performance.now()
  const press = () => {
    const button = document.querySelector<HTMLButtonElement>('.map-search-button')
    if (button) button.click()
    else if (performance.now() - started < SEARCH_WAIT_MS) requestAnimationFrame(press)
  }
  requestAnimationFrame(press)
}

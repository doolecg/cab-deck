import { create } from 'zustand'
import keepAwakeMp4 from './keepAwake.mp4?no-inline'
import keepAwakeWebm from './keepAwake.webm?no-inline'
import { APP_NAME } from './strings'

/**
 * Keeps the phone's screen on while the drive screen shows (a player's phone, 2026-11-26: "the screen goes dark then
 * off"), unless the player turns it off in the trip sheet ("Keep screen on", kept in this browser).
 *
 * First choice, the Screen Wake Lock API. It only exists on secure pages (https, or localhost), and the phone server
 * is plain http on the home Wi-Fi today, so on a phone there it's the fallback: a tiny silent video playing, looped,
 * out of sight, as NoSleep.js does it today (its technique, not the package): `playsinline`, a title, NOT muted (a
 * muted video doesn't keep some iOS versions awake; the clip's own audio is silence), in the document (iOS 15 and
 * later), the mp4 kept going by jumping back within its first second rather than with `loop` (which iOS ignored for
 * this), the webm looped. A video only starts from a tap, so it's started by the pairing screen's Connect, by the
 * first touch on the map, or by the "Tap to keep screen on" chip the drive screen shows until one of those. It's
 * paused while the page is hidden and played again as it shows.
 *
 * The clips are files of the build (`/assets/`, the page's own origin): the server's Content-Security-Policy has no
 * `media-src`, so `default-src 'self'` applies and a `data:` or `blob:` video would be refused. If the clips can't be
 * played from there (iOS Safari plays media only from a server that answers byte ranges, which the phone server
 * doesn't yet), they're tried once more as `blob:` URLs, which a policy with `media-src 'self' blob:` would allow.
 */

/** Where the player's choice is kept. */
const KEY = 'haulnav.phone.keepScreenOn'

/** How the screen is being kept on: not (`null`), by the wake lock, or by the video. */
export type KeptBy = 'wakeLock' | 'video' | null

interface KeepAwakeState {
  /** The player wants the screen kept on (the trip sheet's switch). */
  wanted: boolean
  /** What keeps it on now. */
  keptBy: KeptBy
  /** It's wanted, and only a tap can start it now: the drive screen asks for one. */
  needsTap: boolean
}

function keptChoice(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

export const useKeepAwake = create<KeepAwakeState>()(() => ({ wanted: keptChoice(), keptBy: null, needsTap: false }))

/** Turns keeping the screen on on or off (from a tap: it may start the video there and then). */
export function setKeepScreenOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // Not kept (a private window): this page's choice still.
  }
  useKeepAwake.setState({ wanted: on })
  if (on) armKeepAwake()
  else letScreenSleep()
}

type WakeLockApi = { request(type: 'screen'): Promise<WakeLockSentinel> }

/** Leaves the wake lock out, to try the video where there is one (`phone.html?demo&nowakelock`). */
let wakeLockAllowed = true

export function forgoWakeLock(): void {
  wakeLockAllowed = false
}

function wakeLockApi(): WakeLockApi | null {
  if (!wakeLockAllowed) return null
  const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock
  return window.isSecureContext && api && typeof api.request === 'function' ? api : null
}

let started = false
let sentinel: WakeLockSentinel | null = null
let video: HTMLVideoElement | null = null
/** The clips tried as `blob:` URLs already (once only). */
let triedBlobs = false

const visible = () => document.visibilityState === 'visible'

function requestWakeLock(api: WakeLockApi): void {
  if (sentinel && !sentinel.released) return
  api.request('screen').then(
    (lock) => {
      sentinel = lock
      if (!useKeepAwake.getState().wanted || !visible()) {
        void lock.release().catch(() => {})
        return
      }
      useKeepAwake.setState({ keptBy: 'wakeLock', needsTap: false })
      lock.addEventListener('release', () => {
        if (useKeepAwake.getState().keptBy === 'wakeLock') useKeepAwake.setState({ keptBy: null })
      })
    },
    () => {
      // Refused (battery saver, or some browsers before a tap): the video then, from a tap.
      useKeepAwake.setState({ needsTap: video?.paused !== false })
    },
  )
}

function makeVideo(): HTMLVideoElement {
  const element = document.createElement('video')
  element.setAttribute('title', APP_NAME)
  element.setAttribute('playsinline', '')
  element.setAttribute('webkit-playsinline', '')
  element.setAttribute('aria-hidden', 'true')
  element.setAttribute('disableremoteplayback', '')
  element.tabIndex = -1
  element.preload = 'auto'
  Object.assign(element.style, {
    position: 'fixed',
    left: '-100%',
    top: '-100%',
    width: '1px',
    height: '1px',
    opacity: '0',
    pointerEvents: 'none',
  })
  addSources(element, keepAwakeMp4, keepAwakeWebm)
  element.addEventListener('loadedmetadata', () => {
    // The webm is a second long: looped. The mp4 is longer, and kept within its first second.
    if (element.duration <= 1) element.loop = true
  })
  element.addEventListener('timeupdate', () => {
    if (!element.loop && element.currentTime > 0.5) element.currentTime = Math.random() * 0.5
  })
  element.addEventListener('playing', () => {
    if (!wakeLockHeld()) useKeepAwake.setState({ keptBy: 'video', needsTap: false })
  })
  element.addEventListener('pause', () => {
    if (useKeepAwake.getState().keptBy === 'video') useKeepAwake.setState({ keptBy: null })
  })
  document.body.append(element)
  return element
}

function addSources(element: HTMLVideoElement, mp4: string, webm: string): void {
  element.replaceChildren()
  for (const [src, type] of [
    [mp4, 'video/mp4'],
    [webm, 'video/webm'],
  ]) {
    const source = document.createElement('source')
    source.src = src
    source.type = type
    element.append(source)
  }
  // The last source failing is the element failing: try the clips as blobs, once.
  element.lastElementChild?.addEventListener('error', () => void retryAsBlobs(element))
}

async function retryAsBlobs(element: HTMLVideoElement): Promise<void> {
  if (triedBlobs) return
  triedBlobs = true
  try {
    const [mp4, webm] = await Promise.all(
      [keepAwakeMp4, keepAwakeWebm].map(async (url, index) => {
        const bytes = await (await fetch(url)).arrayBuffer()
        return URL.createObjectURL(new Blob([bytes], { type: index === 0 ? 'video/mp4' : 'video/webm' }))
      }),
    )
    addSources(element, mp4, webm)
    element.load()
    // Played again from the next tap.
    if (useKeepAwake.getState().wanted && !wakeLockHeld()) useKeepAwake.setState({ needsTap: true })
  } catch {
    // Neither way: the phone's own screen timeout applies.
  }
}

function wakeLockHeld(): boolean {
  return sentinel !== null && !sentinel.released
}

function playVideo(): void {
  video ??= makeVideo()
  if (!video.paused) return
  video.play().then(
    () => useKeepAwake.setState({ keptBy: 'video', needsTap: false }),
    () => useKeepAwake.setState({ needsTap: true }),
  )
}

/**
 * Keeps the screen on now if it's wanted and the page shows: the wake lock where there is one, else the video. Call
 * it from a tap (Connect, the map, the chip) as well: only then may the video start.
 */
export function armKeepAwake(): void {
  if (!started || !useKeepAwake.getState().wanted || !visible()) return
  const api = wakeLockApi()
  if (api) requestWakeLock(api)
  if (!api || useKeepAwake.getState().needsTap) playVideo()
}

function letScreenSleep(): void {
  void sentinel?.release().catch(() => {})
  sentinel = null
  video?.pause()
  useKeepAwake.setState({ keptBy: null, needsTap: false })
}

/** The events a video may be started from: a tap or a key (the pairing code typed). */
const TAPS = ['pointerup', 'touchend', 'click', 'keydown'] as const

/** Starts keeping the screen on for the page (once, as it starts); returns the function that stops it. */
export function keepScreenOn(): () => void {
  if (started) return () => {}
  started = true
  const api = wakeLockApi()
  const onVisibility = () => {
    if (!visible()) {
      // The browser lets go of a wake lock itself; the video is paused, so it doesn't play on unseen.
      video?.pause()
      return
    }
    if (!useKeepAwake.getState().wanted) return
    if (api) requestWakeLock(api)
    // Once played from a tap, the same video may play again without one (it asks for a tap if not).
    else if (video) playVideo()
    else useKeepAwake.setState({ needsTap: true })
  }
  // Any touch on the page is a tap the video may start from (the map's first drag, above all). As the finger
  // lifts: a touch's `pointerdown` doesn't count as a tap for starting media, its `pointerup` and `touchend` do.
  const onTouch = () => {
    if (useKeepAwake.getState().keptBy === null) armKeepAwake()
  }
  document.addEventListener('visibilitychange', onVisibility)
  for (const type of TAPS) document.addEventListener(type, onTouch, { passive: true, capture: true })
  if (useKeepAwake.getState().wanted) {
    if (api) requestWakeLock(api)
    else useKeepAwake.setState({ needsTap: true })
  }
  return () => {
    started = false
    document.removeEventListener('visibilitychange', onVisibility)
    for (const type of TAPS) document.removeEventListener(type, onTouch, { capture: true })
    letScreenSleep()
  }
}

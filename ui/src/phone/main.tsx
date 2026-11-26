// First: the storage keys of the old name move to Cab Deck's names before any store reads them.
import '../shared/runStorageMigration'
import '@fontsource-variable/inter'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { showMapAt } from '../cabin/maps/mapData'
import { useCabin, useLive } from '../cabin/state/store'
import { followTimeZone } from '../cabin/state/timeZone'
import { useBlackNight } from './blackNight'
import { connectKept, smoothTruck, usePhone } from './connection'
import { codeFromFragment, offerCode } from './pairing'
import { PhoneApp } from './PhoneApp'
import { registerServiceWorker } from './serviceWorker'
import { APP_NAME } from './strings'
import { forgoWakeLock } from './wakeLock'
import './phone.css'

/**
 * The phone GPS (phone.html): served by the PC's phone server (crates/host phone.rs) to a phone's browser on the
 * home Wi-Fi, it shows the cab's map, turns and trip from the same messages the cab page gets.
 *
 * `?demo` plays a canned drive instead, with no PC (demo.ts says its options). In development the page also
 * reaches a real Cab Deck through Vite's proxy (vite.config.ts `PHONE_PROXY`).
 *
 * `&raw` draws the truck from the telemetry as it arrives, as the cab's map does, rather than smoothed
 * (smoothTruck.ts); `&nowakelock` keeps the screen on with the video even where the wake lock is (wakeLock.ts);
 * `&oled` the night theme in true black for this visit (blackNight.ts).
 */

const params = new URLSearchParams(location.search)
document.title = APP_NAME
if (params.has('oled')) useBlackNight.setState({ on: true })

smoothTruck(!params.has('raw'))
if (params.has('nowakelock')) forgoWakeLock()

// The map's place names a step smaller than the cab's default: a phone in the hand is read from much closer than a
// truck's screen through the game (cabin/state/textSize.ts). Kept in this browser alone.
useCabin.setState({ textSize: 0 })
document.documentElement.style.setProperty('--text-scale', '0.8')

if (import.meta.env.DEV) {
  Object.assign(window, { cabdeck: { live: useLive, phone: usePhone } })
}

// `?replay=<recording>`: a recorded drive played into the page, development builds only (replay.ts).
const replay = import.meta.env.DEV ? params.get('replay') : null

if (params.has('demo')) {
  usePhone.setState({ demo: true, link: params.has('pair') ? 'unpaired' : 'live' })
  void import('./demo').then(({ playDemo }) => playDemo(params))
} else if (replay) {
  // A recorded drive (replay.ts), from a development build only: the same path as a live stream, with no PC.
  usePhone.setState({ link: 'live' })
  void import('./replay').then(({ playReplay }) => playReplay(replay, params))
} else {
  // No map until the PC names one (its `map` message comes first): not the development map a browser starts on.
  showMapAt(null, null)
  // A scanned QR code's address ends in `#pair=<code>`: the pairing screen uses it once, and it's taken off the address
  // at once (a bookmark or history entry shouldn't keep it). Any other fragment goes too.
  const offered = codeFromFragment(location.hash)
  if (location.hash) history.replaceState(null, '', location.pathname + location.search)
  if (offered) offerCode(offered)
  connectKept()
}
// The game's clock where the truck is, as the cab's (its time zones, with the profile's on: the host's `timeZones`).
// After the map's chosen above: it reads the map's countries.
followTimeZone()

// The page opens from the phone's home screen without the PC's help, where the origin is secure (serviceWorker.ts).
void registerServiceWorker(params)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PhoneApp />
  </StrictMode>,
)

import { useEffect, useSyncExternalStore } from 'react'
import { useLive } from '../cabin/state/store'
import { useText } from '../cabin/state/text'
import { useBlackNight } from './blackNight'
import { connect, usePhone } from './connection'
import { MapScreen } from './MapScreen'
import { PairScreen } from './PairScreen'
import { useThemeChoice } from './theme'
import { phoneAppearance } from './trip'
import { keepScreenOn } from './wakeLock'

const DARK_QUERY = '(prefers-color-scheme: dark)'

function subscribeDark(listener: () => void): () => void {
  const query = matchMedia(DARK_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

function prefersDark(): boolean {
  return matchMedia(DARK_QUERY).matches
}

/** The bar colours the phone's browser draws round the page, day and night (the map look's turn card blue). */
const THEME_COLOURS = { light: '#1c4fa1', dark: '#16336b' } as const

/** The phone page: pairing until it has a token, then the drive screen. Day or night as the cab decides it. */
export function PhoneApp() {
  const link = usePhone((state) => state.link)
  const demo = usePhone((state) => state.demo)
  const dark = useSyncExternalStore(subscribeDark, prefersDark)
  const mode = useThemeChoice((state) => state.mode)
  const appearance = useLive((state) => phoneAppearance(state.telemetry, state.clockShift, dark, mode))
  const { locale } = useText()
  const blackNight = useBlackNight((state) => state.on)

  useEffect(() => keepScreenOn(), [])
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  useEffect(() => {
    const root = document.documentElement
    // `appearance-dark` / `-light`: the cab's own classes, which its map's names follow (cabin/maps/maps.css).
    root.classList.toggle('appearance-dark', appearance === 'dark')
    root.classList.toggle('appearance-light', appearance === 'light')
    // At night only (phone.css): the day theme is the same either way.
    root.classList.toggle('black-night', blackNight)
    root.style.colorScheme = appearance
    const black = blackNight && appearance === 'dark'
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', black ? '#000000' : THEME_COLOURS[appearance])
  }, [appearance, blackNight])

  if (link === 'unpaired') {
    return (
      <PairScreen
        demo={demo}
        onPaired={(token) => {
          if (demo) usePhone.setState({ link: 'live' })
          else connect(token)
        }}
      />
    )
  }
  return <MapScreen appearance={appearance} />
}

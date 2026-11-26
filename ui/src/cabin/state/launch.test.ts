import { describe, expect, it } from 'vitest'
import {
  carriesLaunch,
  chromiumMajor,
  type Launch,
  launchFor,
  noTransitionsRequested,
  transitionKind,
  transitionsSafeIn,
} from './launch'
import type { Route } from './navigation'

const home: Route = { kind: 'home' }
const dashboard: Route = { kind: 'dashboard' }
const music: Route = { kind: 'app', app: 'music' }
const maps: Route = { kind: 'app', app: 'maps' }

describe('launchFor', () => {
  it('opens an app out of the icon that was clicked', () => {
    expect(launchFor(home, music, 'home')).toEqual({ app: 'music', origin: 'home', direction: 'open' })
    expect(launchFor(dashboard, music, 'sidebar')).toEqual({ app: 'music', origin: 'sidebar', direction: 'open' })
    expect(launchFor(maps, music, 'sidebar')).toEqual({ app: 'music', origin: 'sidebar', direction: 'open' })
  })

  it('closes an app into its Home icon, or its sidebar icon when going to the Dashboard', () => {
    expect(launchFor(music, home, null)).toEqual({ app: 'music', origin: 'home', direction: 'close' })
    expect(launchFor(music, dashboard, null)).toEqual({ app: 'music', origin: 'sidebar', direction: 'close' })
  })

  it('crossfades everything else', () => {
    expect(launchFor(home, dashboard, null)).toBeNull()
    expect(launchFor(dashboard, home, null)).toBeNull()
    // An app opened without a clicked icon (no origin) has nothing to grow out of.
    expect(launchFor(home, music, null)).toBeNull()
    expect(launchFor(music, music, 'sidebar')).toBeNull()
  })
})

describe('carriesLaunch', () => {
  const open: Launch = { app: 'music', origin: 'home', direction: 'open' }
  const close: Launch = { app: 'music', origin: 'home', direction: 'close' }
  const homeIcon = { kind: 'icon', origin: 'home' } as const
  const sidebarIcon = { kind: 'icon', origin: 'sidebar' } as const
  const window = { kind: 'window' } as const

  it('opening: the icon before the navigation, the window after', () => {
    expect(carriesLaunch({ launch: open, phase: 'from' }, 'music', homeIcon)).toBe(true)
    expect(carriesLaunch({ launch: open, phase: 'from' }, 'music', window)).toBe(false)
    expect(carriesLaunch({ launch: open, phase: 'to' }, 'music', homeIcon)).toBe(false)
    expect(carriesLaunch({ launch: open, phase: 'to' }, 'music', window)).toBe(true)
  })

  it('closing: the window before, the Home icon after', () => {
    expect(carriesLaunch({ launch: close, phase: 'from' }, 'music', window)).toBe(true)
    expect(carriesLaunch({ launch: close, phase: 'to' }, 'music', homeIcon)).toBe(true)
    expect(carriesLaunch({ launch: close, phase: 'to' }, 'music', window)).toBe(false)
  })

  it('only the clicked icon of the launching app takes part', () => {
    expect(carriesLaunch({ launch: open, phase: 'from' }, 'music', sidebarIcon)).toBe(false)
    expect(carriesLaunch({ launch: open, phase: 'from' }, 'maps', homeIcon)).toBe(false)
    expect(carriesLaunch({ launch: null, phase: 'from' }, 'music', homeIcon)).toBe(false)
  })
})

describe('transitionKind', () => {
  it('opens and closes apps, and crossfades the rest', () => {
    expect(transitionKind({ app: 'music', origin: 'home', direction: 'open' })).toBe('open')
    expect(transitionKind({ app: 'music', origin: 'sidebar', direction: 'close' })).toBe('close')
    expect(transitionKind(null)).toBe('switch')
  })
})

describe('View Transitions guard (WebView2 158+ ends the page process)', () => {
  const ua = (major: number) =>
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`

  it('reads the Chromium major from Edg/ or Chrome/', () => {
    expect(chromiumMajor(ua(157))).toBe(157)
    expect(chromiumMajor('Mozilla/5.0 Chrome/120.0.1 Safari/537.36')).toBe(120)
    expect(chromiumMajor('Mozilla/5.0 Gecko/20100101 Firefox/130.0')).toBeNull()
  })

  it('animates on 157, not on 158 or 159', () => {
    expect(transitionsSafeIn(ua(157))).toBe(true)
    expect(transitionsSafeIn(ua(158))).toBe(false)
    expect(transitionsSafeIn(ua(159))).toBe(false)
  })

  it('animates when the browser is not recognised', () => {
    expect(transitionsSafeIn('Mozilla/5.0 Firefox/130.0')).toBe(true)
  })

  it('stops for ?noTransitions or an earlier latch', () => {
    expect(noTransitionsRequested('?noTransitions', null)).toBe(true)
    expect(noTransitionsRequested('', '1')).toBe(true)
    expect(noTransitionsRequested('?demo', null)).toBe(false)
  })
})

import { create } from 'zustand'
import type { HostMessage } from '../shared/host'
import { showMapAt } from '../cabin/maps/mapData'
import { setMapRequestHeaders } from '../cabin/maps/mapFetch'
import { receiveLiveMessage } from '../cabin/state/liveMessages'
import { setTruckSource } from '../cabin/maps/liveMap'
import { headersFor, mapBaseOf } from './addresses'
import { setNowPlaying } from './media'
import { keepToken, keptToken } from './pairing'
import { truckSmoother } from './smoothTruck'
import { sseParser } from './sse'

/**
 * The phone's link to the PC: the events stream of the host's phone server (crates/host phone.rs), each event one of
 * the cab page's own messages (shared/host.ts `HostMessage`), fed into the cab page's own stores
 * (cabin/state/liveMessages.ts `receiveLiveMessage`) so the map, the guidance and the trip read them as the cab does. The
 * only message handled here first is `map`: the phone's has the map's address on the server (`url`), where the cab
 * puts the map at `https://haulnav.maps/`.
 *
 * Every request for the map's files carries the token (cabin/maps/mapFetch.ts), as `Authorization: Bearer`.
 */

/** Where the link is: no token (pair first), opening the stream, open, lost (trying again), or refused for too
 * many phones (trying again, more slowly). */
export type Link = 'unpaired' | 'connecting' | 'live' | 'reconnecting' | 'full'

interface PhoneState {
  link: Link
  /** Whether the game runs, as the host last said (`null`: not said yet). */
  gameRunning: boolean | null
  /** Running on the canned drive (`?demo`): no PC at all. */
  demo: boolean
  /** The stream has been open since the page loaded (until then, a lost link has no map to keep showing). */
  everLive: boolean
}

export const usePhone = create<PhoneState>()(() => ({
  link: 'unpaired',
  gameRunning: null,
  demo: false,
  everLive: false,
}))

const toStores = (message: HostMessage) => void receiveLiveMessage(message, () => performance.now())

/** The truck as the map draws it, from every telemetry sample as it arrives (smoothTruck.ts). */
const smoother = truckSmoother()

let smoothing = false

/**
 * The route's next node (`routeNext`), held until the truck drawn gets to where the truck was when it was said: the
 * map draws the truck a little in the past (smoothTruck.ts), and a next node ahead of the truck drawn would pull it
 * forward onto that node and hold it there (cabin/maps/route.ts `progressOf` looks from the node before it). Each
 * with its place on the smoother's timeline (`null` until a sample after it arrives) and when it arrived.
 */
let heldNext: { message: HostMessage; at: number | null; arrived: number }[] = []
/** A next node held this long is let go however far the frames are (no map drawing them: no frames). */
const HOLD_NEXT_MS = 1000

function releaseNext(now: number): void {
  const playhead = smoother.playhead()
  while (heldNext.length > 0) {
    const { message, at, arrived } = heldNext[0]
    const due = (at !== null && playhead !== null && playhead >= at) || now - arrived > HOLD_NEXT_MS
    if (!due) break
    heldNext.shift()
    toStores(message)
  }
}

/** Has the map draw the truck from the smoother (`on`), or from the telemetry as the cab's map does (`?raw`, to
 * compare). */
export function smoothTruck(on: boolean): void {
  smoothing = on
  setTruckSource(
    on
      ? (now) => {
          const truck = smoother.at(now)
          releaseNext(performance.now())
          return truck
        }
      : null,
  )
}

/** Takes one message from the PC (or the demo) into the stores. */
export function receive(message: HostMessage): void {
  receiveAll([message])
}

/**
 * Takes the messages of one read of the stream (or one burst of the demo's) into the stores, as they arrived at
 * once: every telemetry sample to the smoother, but only the last of them to the stores (the page draws once for
 * the burst, not once for each sample in it).
 */
export function receiveAll(messages: readonly HostMessage[]): void {
  const arrived = performance.now()
  const lastTelemetry = messages.findLastIndex((message) => message.type === 'telemetry')
  messages.forEach((message, index) => {
    if (message.type === 'map') {
      showMapAt(mapBaseOf(message, location.origin), message.built)
      return
    }
    if (message.type === 'telemetry') {
      smoother.push(message.data, arrived)
      // The next nodes said before this sample are where the truck is at this sample.
      for (const held of heldNext) held.at ??= smoother.newest()
      if (index !== lastTelemetry) return
    }
    if (message.type === 'route') heldNext = []
    if (message.type === 'routeNext' && smoothing) {
      heldNext.push({ message, at: null, arrived })
      return
    }
    if (message.type === 'nowPlaying') {
      setNowPlaying(message)
      return
    }
    if (message.type === 'game') usePhone.setState({ gameRunning: message.running })
    toStores(message)
  })
  releaseNext(arrived)
}

/** How long the stream may say nothing before it's taken as lost (the server says something every 15 s). */
const SILENT_MS = 40_000
const RETRY_MS = [500, 1000, 2000, 3000, 5000]
const FULL_RETRY_MS = 10_000

let stopCurrent: (() => void) | null = null

/** Opens the link with `token` and keeps it open (again and again as it drops) until `disconnect`. */
export function connect(token: string): void {
  disconnect()
  keepToken(token)
  setMapRequestHeaders((url) => headersFor(url, location.origin, token))
  let stopped = false
  let abort: AbortController | null = null
  let wake: (() => void) | null = null
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms)
      wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
  // Back on the page (the phone unlocked): try again now rather than at the next retry.
  const onVisible = () => {
    if (document.visibilityState === 'visible' && usePhone.getState().link !== 'live') wake?.()
  }
  document.addEventListener('visibilitychange', onVisible)
  stopCurrent = () => {
    stopped = true
    abort?.abort()
    wake?.()
    document.removeEventListener('visibilitychange', onVisible)
  }

  void (async () => {
    let failures = 0
    while (!stopped) {
      usePhone.setState({ link: failures === 0 ? 'connecting' : 'reconnecting' })
      abort = new AbortController()
      const outcome = await readEvents(token, abort)
      if (stopped) return
      if (outcome === 'unauthorized') {
        forget()
        return
      }
      if (outcome === 'full') {
        usePhone.setState({ link: 'full' })
        await wait(FULL_RETRY_MS)
        continue
      }
      // Lost (or never reached): the map stays as it was, and the next stream sends the latest of everything.
      failures = outcome === 'ended' ? 1 : failures + 1
      usePhone.setState({ link: 'reconnecting' })
      await wait(RETRY_MS[Math.min(failures, RETRY_MS.length) - 1])
    }
  })()
}

/** Reads the stream until it ends: how it ended. */
async function readEvents(
  token: string,
  abort: AbortController,
): Promise<'unauthorized' | 'full' | 'ended' | 'unreachable'> {
  let response: Response
  try {
    response = await fetch('/events', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
      cache: 'no-store',
      signal: abort.signal,
    })
  } catch {
    return 'unreachable'
  }
  if (response.status === 401) return 'unauthorized'
  if (response.status === 503) return 'full'
  if (!response.ok || !response.body) return 'unreachable'
  usePhone.setState({ link: 'live', everLive: true })
  let read: HostMessage[] = []
  const parse = sseParser((data) => {
    try {
      read.push(JSON.parse(data) as HostMessage)
    } catch {
      // Not a message: skipped.
    }
  })
  let heard = performance.now()
  const watchdog = setInterval(() => {
    if (performance.now() - heard > SILENT_MS) abort.abort()
  }, 5000)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      heard = performance.now()
      parse(value)
      if (read.length > 0) {
        const messages = read
        read = []
        receiveAll(messages)
      }
    }
  } catch {
    // Dropped, or aborted as silent.
  } finally {
    clearInterval(watchdog)
  }
  return 'ended'
}

/** Stops the link (it stays as the last stream left the stores). */
export function disconnect(): void {
  stopCurrent?.()
  stopCurrent = null
}

/** Forgets the token: the pairing screen again (the PC app restarted, or the player disconnected the phone). */
export function forget(): void {
  disconnect()
  keepToken(null)
  setMapRequestHeaders(null)
  smoother.reset()
  heldNext = []
  usePhone.setState({ link: 'unpaired', gameRunning: null })
}

/** Connects with the token kept from before, if there is one. */
export function connectKept(): boolean {
  const token = keptToken()
  if (!token) return false
  connect(token)
  return true
}

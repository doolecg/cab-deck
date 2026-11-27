import { create } from 'zustand'
import type { HostMessage } from '../shared/host'
import { keptToken } from './pairing'

/**
 * The phone's music row: what the cab's Now Playing shows (the host's `nowPlaying` message, kept by the host for a phone
 * that connects later), and the three controls, sent to the PC as `POST /media` (crates/host phone_media.rs), where the
 * cab does what its own play/pause, next song and previous song keys do. Nothing here plays anything: the row follows
 * what the cab says comes of it.
 */

export type NowPlaying = Extract<HostMessage, { type: 'nowPlaying' }>
export type MediaAction = 'playPause' | 'next' | 'previous'
type Source = NonNullable<NowPlaying['source']>

/** What plays. `null`: nothing known (the cab says none, or has not said). */
export const useNowPlayingState = create<{ now: NowPlaying | null }>()(() => ({ now: null }))

/** Takes the host's message: nothing when it says no player. */
export function setNowPlaying(message: NowPlaying): void {
  useNowPlayingState.setState({ now: message.source ? message : null })
}

/** Whether the row is open while the sheet is compact (the music button's). */
export const useMusicRow = create<{ open: boolean }>()(() => ({ open: false }))

export function toggleMusicRow(): void {
  useMusicRow.setState((state) => ({ open: !state.open }))
}

/** The body of a `POST /media`. */
export function mediaBody(action: MediaAction): string {
  return JSON.stringify({ action })
}

/** What to call the player, in the row. */
export const SOURCE_NAMES: Record<Source, string> = {
  video: 'YouTube',
  spotify: 'Spotify',
  appleMusic: 'Apple Music',
  youtubeMusic: 'YouTube Music',
  player: 'Player',
  radio: 'Game radio',
}

/** Each player's colour for its little square (dark enough for a white symbol on it, 3:1 or better). */
export const SOURCE_COLOURS: Record<Source, string> = {
  video: '#c4161c',
  spotify: '#18803d',
  appleMusic: '#c9162b',
  youtubeMusic: '#cc0022',
  player: '#1c4fa1',
  radio: '#6b3fa0',
}

/** The demo (`?demo`) has no PC: a press only changes what the row shows. */
let demoPress: ((action: MediaAction) => void) | null = null

export function onDemoPress(handler: (action: MediaAction) => void): void {
  demoPress = handler
}

/** Asks the PC for `action`. Never throws; a refusal or no answer changes nothing (the row shows what the cab says). */
export async function sendMedia(action: MediaAction): Promise<void> {
  if (demoPress) return demoPress(action)
  const token = keptToken()
  if (!token) return
  try {
    await fetch('/media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: mediaBody(action),
      cache: 'no-store',
    })
  } catch {
    // The PC isn't there: the link's own banner says so.
  }
}

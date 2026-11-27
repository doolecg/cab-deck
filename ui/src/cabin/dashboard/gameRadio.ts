import { useMemo } from 'react'
import { create } from 'zustand'
import type { GameRadioPlaying } from '../../shared/host'
import type { MediaSource } from '../../shared/media'
import { gameRadioSource } from './gameRadioSource'
import { useLive } from '../state/store'

/**
 * The game's own radio in Now Playing: what the host says the game plays through its radio (`gameRadio`: the plugin
 * sees the game hand FMOD its streams, crates/plugin radio.rs). Cab Deck can't steer it (the game's own keys do), so
 * Now Playing shows it with no controls; paused while the game is.
 */
export const useGameRadio = create<{ radio: GameRadioPlaying | null }>()(() => ({ radio: null }))

export function receiveGameRadio(radio: GameRadioPlaying | null): void {
  useGameRadio.setState({ radio })
}

/** What the game's radio plays, as Now Playing takes music; `null` while nothing does. */
export function useGameRadioSource(): { source: MediaSource; artwork: null } | null {
  const radio = useGameRadio((state) => state.radio)
  const paused = useLive((state) => state.telemetry?.paused ?? false)
  return useMemo(() => {
    const source = gameRadioSource(radio, paused)
    return source ? { source, artwork: null } : null
  }, [radio, paused])
}

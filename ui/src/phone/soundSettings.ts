import { create } from 'zustand'
import { unlockAudio } from './audio'

/**
 * The phone's two sound choices, both off unless the player turns them on: spoken turn directions (`voice`) and the
 * beep when over the limit (`beep`). Kept in this browser. Turning either on unlocks the sound (audio.ts) right there,
 * as the tap it needs.
 */

const VOICE_KEY = 'cabdeck.phone.voice'
const BEEP_KEY = 'cabdeck.phone.overBeep'

function stored(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function keep(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {
    // Not kept (private browsing): on for this visit still.
  }
}

export const useSoundSettings = create<{ voice: boolean; beep: boolean }>()(() => ({
  voice: stored(VOICE_KEY),
  beep: stored(BEEP_KEY),
}))

/** Turns the spoken directions on or off, and keeps that. Call it from the tap. */
export function setVoice(on: boolean): void {
  if (on) unlockAudio()
  useSoundSettings.setState({ voice: on })
  keep(VOICE_KEY, on)
}

/** Turns the over-limit beep on or off, and keeps that. Call it from the tap. */
export function setBeep(on: boolean): void {
  if (on) unlockAudio()
  useSoundSettings.setState({ beep: on })
  keep(BEEP_KEY, on)
}

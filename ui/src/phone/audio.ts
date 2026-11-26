import { create } from 'zustand'

/**
 * The page's sound: one shared AudioContext for the over-limit beep, and the unlock a phone's browser asks for
 * (sound only starts from a tap; iOS wants the speech engine woken from one too). `unlocked` is whether sound can
 * play now; after a reload it is false again until the next tap, and the drive screen says so (SoundChip).
 */

export const useAudio = create<{ unlocked: boolean }>()(() => ({ unlocked: false }))

let context: AudioContext | null = null
let speechWoken = false

/** `navigator.audioSession` (iOS 16.4+): not in this project's DOM types yet. */
interface AudioSessionNavigator {
  audioSession?: { type: string }
}

/** Creates and starts the audio context, and wakes the speech engine once. Call it from a tap. */
export function unlockAudio(): void {
  try {
    const Context =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!context && Context) {
      context = new Context()
      context.addEventListener('statechange', () => useAudio.setState({ unlocked: context?.state === 'running' }))
      // A short beep should not stop the driver's music for good: duck it, where the browser can.
      const session = navigator as unknown as AudioSessionNavigator
      if (session.audioSession) session.audioSession.type = 'transient'
    }
    void context?.resume().then(() => useAudio.setState({ unlocked: context?.state === 'running' }))
  } catch {
    // No Web Audio here: the beep is silently unavailable.
  }
  if (!speechWoken && 'speechSynthesis' in window) {
    speechWoken = true
    // iOS only lets speech start from a tap: a silent utterance in this one lets the later ones through.
    const wake = new SpeechSynthesisUtterance(' ')
    wake.volume = 0
    speechSynthesis.speak(wake)
  }
}

/** The events a sound may be started from: a tap or a key. */
const TAPS = ['pointerup', 'touchend', 'click', 'keydown'] as const

/**
 * Unlocks the sound at the player's next tap on the page, while they have asked for any (`wanted`: the voice or the
 * beep on) and it isn't unlocked yet (as after a reload). Returns the function that stops listening.
 */
export function installAudioUnlock(wanted: () => boolean): () => void {
  const onTouch = () => {
    if (wanted() && !useAudio.getState().unlocked) unlockAudio()
  }
  for (const type of TAPS) document.addEventListener(type, onTouch, { passive: true, capture: true })
  return () => {
    for (const type of TAPS) document.removeEventListener(type, onTouch, { capture: true })
  }
}

/** One tone: `hz` for `seconds` from `at`, with a short fade in and out so it doesn't click. */
function tone(audio: AudioContext, hz: number, at: number, seconds: number): void {
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  oscillator.frequency.value = hz
  gain.gain.setValueAtTime(0, at)
  gain.gain.linearRampToValueAtTime(0.35, at + 0.015)
  gain.gain.setValueAtTime(0.35, at + seconds - 0.03)
  gain.gain.linearRampToValueAtTime(0, at + seconds)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start(at)
  oscillator.stop(at + seconds + 0.02)
}

/** The over-limit beep: two short tones. Nothing while the sound is locked or the page is hidden. */
export function playBeep(): void {
  if (!context || context.state !== 'running' || document.visibilityState === 'hidden') return
  const now = context.currentTime
  tone(context, 880, now, 0.12)
  tone(context, 880, now + 0.2, 0.12)
}

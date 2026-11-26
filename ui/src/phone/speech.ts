import { create } from 'zustand'

/**
 * The phone's speech: the browser's own voices (`speechSynthesis`: on the phone, so it works over plain http on the
 * home Wi-Fi and with no download). Which voice to use is `pickVoice`'s, pure and tested; `speak` is the thin part
 * that talks to the browser.
 */

type VoiceLike = Pick<SpeechSynthesisVoice, 'lang' | 'localService' | 'default' | 'name'>

/** A language tag as comparable text: `en_GB` (as Android reports it) and `en-gb` are the same. */
function normal(tag: string): string {
  return tag.replace(/_/g, '-').toLowerCase()
}

/** The language part of a tag: `zh-Hans-CN` is `zh`. */
function primary(tag: string): string {
  return normal(tag).split('-')[0]
}

/**
 * The best voice for `locale` (`de-DE`, `sr-Latn-RS`): one for exactly that language and region, else one for the
 * language, either way a voice on the phone itself first (it works with no network and starts at once), then the
 * browser's default, then by name so the pick doesn't wander. `null` when none speaks the language.
 */
export function pickVoice<T extends VoiceLike>(voices: readonly T[], locale: string): T | null {
  const wanted = normal(locale)
  const language = primary(locale)
  const best = (matches: readonly T[]): T | null => {
    const sorted = [...matches].sort((a, b) => +b.default - +a.default || a.name.localeCompare(b.name))
    return sorted[0] ?? null
  }
  const exact = voices.filter((voice) => normal(voice.lang) === wanted)
  const same = voices.filter((voice) => primary(voice.lang) === language)
  return (
    best(exact.filter((voice) => voice.localService)) ??
    best(exact) ??
    best(same.filter((voice) => voice.localService)) ??
    best(same)
  )
}

/** The page's speech state: the voices are there but none for the game's language (the sheet says so). */
export const useSpeech = create<{ noVoice: boolean }>()(() => ({ noVoice: false }))

/** Whether this browser can speak at all (it can over plain http; only some in-app browsers can't). */
export function speechAvailable(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

/** Kept alive until it has been said: some browsers drop an utterance that nothing refers to. */
let speaking: SpeechSynthesisUtterance | null = null
let lastLocale = ''
let watching = false

function voicesFor(locale: string): SpeechSynthesisVoice | null | 'none-loaded' {
  const voices = speechSynthesis.getVoices()
  return voices.length === 0 ? 'none-loaded' : pickVoice(voices, locale)
}

/** Voices load late on some phones (Android), and change when the player adds one: look again then. */
function watch(): void {
  if (watching) return
  watching = true
  speechSynthesis.addEventListener('voiceschanged', () => {
    if (lastLocale) useSpeech.setState({ noVoice: voicesFor(lastLocale) === null })
  })
  // A page put away stops talking: nobody is looking at the turn it is about.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') speechSynthesis.cancel()
  })
}

/**
 * Says `words` in `locale`, over whatever is being said (a newer turn replaces an older one). If the voices are
 * loaded and none speaks the language, nothing is said and `noVoice` is set: a voice in the wrong language reading
 * these words would be worse than none.
 */
export function speak(words: string, locale: string): void {
  if (!speechAvailable() || !words) return
  watch()
  lastLocale = locale
  const voice = voicesFor(locale)
  useSpeech.setState({ noVoice: voice === null })
  if (voice === null) return
  speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(words)
  utterance.lang = locale
  if (voice !== 'none-loaded') utterance.voice = voice
  utterance.onend = utterance.onerror = () => {
    if (speaking === utterance) speaking = null
  }
  speaking = utterance
  speechSynthesis.speak(utterance)
}

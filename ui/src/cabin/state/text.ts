import { useEffect, useSyncExternalStore } from 'react'
import { type Language, languageOf, loadLanguage, onStringsLoaded, type Strings, stringsFor } from './strings'
import { useLive } from './store'

export type { Language, Strings } from './strings'

/** The cabin's language: the one chosen in the companion, or the game's. */
export function useLanguage(): Language {
  return languageOf(useLive((state) => state.chosenLanguage ?? state.gameLanguage))
}

/**
 * The language's words are fetched as soon as the store names it, not when a screen first asks: the telemetry updates
 * the store twenty times a second, so only a change of language starts a load. (The words of a screen drawn before
 * they come are English for that moment, and `useText` draws it again when they are in.)
 */
let wanted: Language | null = null
function want(language: Language): void {
  if (language === wanted) return
  wanted = language
  void loadLanguage(language)
}
const languageIn = (state: { chosenLanguage: string | null; gameLanguage: string | null }) =>
  languageOf(state.chosenLanguage ?? state.gameLanguage)
want(languageIn(useLive.getState()))
useLive.subscribe((state) => want(languageIn(state)))

/** The cabin's words, in its language (English for the moment its language's words are on their way). */
export function useText(): Strings {
  const language = useLanguage()
  useEffect(() => {
    void loadLanguage(language)
  }, [language])
  return useSyncExternalStore(onStringsLoaded, () => stringsFor(language))
}

/** Google's own tags where they aren't a locale's language alone (YouTube's and YouTube Music's `hl`). */
const GOOGLE_LANGUAGES: Record<string, string> = {
  'en-GB': 'en-GB',
  'es-419': 'es-419',
  'fr-CA': 'fr-CA',
  'pt-PT': 'pt-PT',
  'zh-Hans-CN': 'zh-CN',
  'zh-Hant-TW': 'zh-TW',
  'sr-Latn-RS': 'sr-Latn',
  'nb-NO': 'no',
}

/** The language YouTube and YouTube Music are asked to answer in, for the cabin's locale (`de-DE`: `de`,
 * `pt-PT`: `pt-PT`, `zh-Hant-TW`: `zh-TW`). Apple Music is asked in the locale itself. */
export function googleLanguage(locale: string): string {
  return GOOGLE_LANGUAGES[locale] ?? locale.split('-')[0]
}

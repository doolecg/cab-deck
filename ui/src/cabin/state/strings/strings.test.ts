import { describe, expect, it } from 'vitest'
import { cabinLanguages, isLoaded, languageOf, loadLanguage, onStringsLoaded, stringsFor } from '.'

/** A value's shape: its keys all the way down (functions and arrays are leaves). */
function shape(value: unknown, path = ''): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [path]
  return Object.entries(value).flatMap(([key, inner]) => shape(inner, `${path}.${key}`))
}

describe('the cabin languages', () => {
  it('are the 43 files, English among them', () => {
    const languages = cabinLanguages()
    expect(languages).toHaveLength(43)
    expect(languages).toContain('en_us')
    expect(languages).toContain('es_la')
    expect(languages).toContain('en_gb')
  })

  it("name a language by the game's code, in any case, or English", () => {
    expect(languageOf('DE_DE')).toBe('de_de')
    expect(languageOf('tr_tr')).toBe('tr_tr')
    expect(languageOf('xx_xx')).toBe('en_us')
    expect(languageOf(null)).toBe('en_us')
  })

  it('give English until a language is loaded, then its own', async () => {
    expect(stringsFor('en_us').locale).toBe('en-US')
    expect(isLoaded('de_de')).toBe(false)
    expect(stringsFor('de_de').locale).toBe('en-US')
    const loaded = await loadLanguage('de_de')
    expect(loaded.locale).toBe('de-DE')
    expect(stringsFor('de_de')).toBe(loaded)
    expect(isLoaded('de_de')).toBe(true)
    expect(await loadLanguage('de_de')).toBe(loaded)
  })

  it('answer English and unknown languages at once, without a listener hearing of it', async () => {
    let heard = 0
    const stop = onStringsLoaded(() => heard++)
    expect((await loadLanguage('en_us')).locale).toBe('en-US')
    expect((await loadLanguage('xx_xx')).locale).toBe('en-US')
    stop()
    expect(heard).toBe(0)
  })

  it('tell a listener when a language has come, until it stops listening', async () => {
    let heard = 0
    let stopped = 0
    const stop = onStringsLoaded(() => heard++)
    const stopLater = onStringsLoaded(() => stopped++)
    stopLater()
    await loadLanguage('tr_tr')
    expect(heard).toBe(1)
    expect(stopped).toBe(0)
    stop()
    await loadLanguage('fr_fr')
    expect(heard).toBe(1)
  })

  it("all load, each with English's keys", async () => {
    const english = shape(stringsFor('en_us')).sort()
    for (const language of cabinLanguages()) {
      const strings = await loadLanguage(language)
      expect(shape(strings).sort(), language).toEqual(english)
    }
  })
})

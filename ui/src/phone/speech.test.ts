import { describe, expect, it } from 'vitest'
import { pickVoice } from './speech'

const voice = (name: string, lang: string, localService = true, isDefault = false) => ({
  name,
  lang,
  localService,
  default: isDefault,
})

describe('pickVoice', () => {
  it('takes a voice for exactly the language and region', () => {
    const voices = [voice('A', 'en-US'), voice('B', 'de-AT'), voice('C', 'de-DE')]
    expect(pickVoice(voices, 'de-DE')?.name).toBe('C')
  })

  it('falls back to the language when the region has none', () => {
    const voices = [voice('A', 'en-US'), voice('B', 'de-AT')]
    expect(pickVoice(voices, 'de-DE')?.name).toBe('B')
    expect(pickVoice([voice('Z', 'zh-CN')], 'zh-Hans-CN')?.name).toBe('Z')
  })

  it('prefers a voice on the phone, exact or not', () => {
    const voices = [voice('Online', 'de-DE', false), voice('Local', 'de-DE', true)]
    expect(pickVoice(voices, 'de-DE')?.name).toBe('Local')
    // But the exact region (online) still beats another region's on-device voice.
    expect(pickVoice([voice('Online', 'de-DE', false), voice('Austrian', 'de-AT', true)], 'de-DE')?.name).toBe('Online')
  })

  it('prefers the browser default, then the name', () => {
    expect(pickVoice([voice('B', 'fr-FR'), voice('A', 'fr-FR')], 'fr-FR')?.name).toBe('A')
    expect(pickVoice([voice('A', 'fr-FR'), voice('B', 'fr-FR', true, true)], 'fr-FR')?.name).toBe('B')
  })

  it('is null when no voice speaks the language', () => {
    expect(pickVoice([voice('A', 'en-US')], 'de-DE')).toBeNull()
    expect(pickVoice([], 'de-DE')).toBeNull()
  })

  it("reads Android's underscores and any case", () => {
    expect(pickVoice([voice('A', 'en_GB')], 'en-GB')?.name).toBe('A')
    expect(pickVoice([voice('A', 'EN-gb')], 'en-GB')?.name).toBe('A')
    expect(pickVoice([voice('A', 'pt_BR'), voice('B', 'pt_PT')], 'pt-PT')?.name).toBe('B')
  })
})

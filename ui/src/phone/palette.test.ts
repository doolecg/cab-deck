import { describe, expect, it } from 'vitest'
import { contrast, luminance, tokensOf } from './contrast'

/** The stylesheet as written, read from disk (Vitest hands CSS imports over empty; `node:fs` by a name the page's
 * own types don't know, so they stay a browser's). */
const fs = (await import('node:fs' as string)) as { readFileSync(path: URL, encoding: 'utf8'): string }
const css = fs.readFileSync(new URL('./phone.css', import.meta.url), 'utf8')

/**
 * The phone page's colours against WCAG 2.2 AA, day and night, from phone.css's own tokens: every text on what it's
 * drawn on (4.5:1; 3:1 for large text, 24px, or 18.66px bold), every meaningful icon and control edge on what's round
 * it (3:1). Text over the map is always on a solid card, so the map's own colours never come into it.
 */

const day = tokensOf(css, ':root')
const night = { ...day, ...tokensOf(css, ':root.appearance-dark') }
const black = { ...night, ...tokensOf(css, ':root.appearance-dark.black-night') }

const TEXT = 4.5
const LARGE = 3
const UI = 3

/** [what, foreground token, background token, the least ratio]. */
export const PAIRS: [string, string, string, number][] = [
  ['Page text on the ground (pairing)', '--fg', '--ground', TEXT],
  ['Secondary text on the ground (pairing lead, label, where)', '--muted', '--ground', TEXT],
  ['Pairing error on the ground', '--bad', '--ground', TEXT],
  ['Code digits in their slots', '--sheet-fg', '--sheet', TEXT],
  ['Code slot edge on the ground', '--slot-edge', '--ground', UI],
  ['Code slot edge in the slot', '--slot-edge', '--sheet', UI],
  ['Next code slot ring', '--accent', '--sheet', UI],
  ['Error ring on the slots', '--bad', '--sheet', UI],
  ['Connect button text', '--button-fg', '--button', TEXT],
  ['Connect button (disabled) text', '--button-off-fg', '--button-off', TEXT],
  ['Focus ring on the ground', '--focus', '--ground', UI],
  ['Focus ring on the sheet', '--focus', '--sheet', UI],
  ['Focus ring against its halo', '--focus', '--focus-halo', UI],
  ['Turn card text', '--card-fg', '--card', TEXT],
  ['"Then" strip text', '--then-fg', '--then', TEXT],
  ['Reconnecting banner text', '--banner-fg', '--banner', TEXT],
  ['Quiet banner / keep-awake chip text', '--sheet-fg', '--sheet', TEXT],
  ['Keep-awake chip icon', '--accent', '--sheet', UI],
  ['Speed figures', '--bubble-fg', '--bubble', TEXT],
  ['Speed unit', '--bubble-unit', '--bubble', TEXT],
  ['Over the limit: figures and unit', '--over-fg', '--over', TEXT],
  ['Over the limit: the ring against the white edge inside it', '--over-ring', '--over-fg', UI],
  ['Over the limit: the ring against the ground', '--over-ring', '--ground', UI],
  ['Limit sign figures', '--limit-fg', '--limit', TEXT],
  ['Limit sign ring on its white', '--limit-ring', '--limit', UI],
  ['Limit sign ring on the ground', '--limit-ring', '--ground', UI],
  ['Map button icon', '--fab-fg', '--fab', UI],
  ['Map button edge on the ground', '--fab-edge', '--ground', UI],
  ['Compass north', '--north', '--fab', UI],
  ['Back-to-truck icon', '--recentre-fg', '--recentre', UI],
  ['Sheet text', '--sheet-fg', '--sheet', TEXT],
  ['Sheet secondary text (time and distance left, detail)', '--sheet-muted', '--sheet', TEXT],
  ['Arrival time (large)', '--eta', '--sheet', TEXT],
  ['Destination kicker', '--accent', '--sheet', TEXT],
  ['Late delivery', '--late', '--sheet', TEXT],
  ['Chip text', '--chip-fg', '--chip', TEXT],
  ['Trip check chip, fine', '--chip-ok-fg', '--chip-ok', TEXT],
  ['Trip check chip, amber', '--chip-warn-fg', '--chip-warn', TEXT],
  ['Trip check chip, red', '--chip-bad-fg', '--chip-bad', TEXT],
  ['Search placeholder and icons on the field', '--sheet-muted', '--chip', TEXT],
  ['Search field text', '--chip-fg', '--chip', TEXT],
  ['Search field edge on the sheet', '--slot-edge', '--sheet', UI],
  ['Search link and back button on the sheet', '--accent', '--sheet', TEXT],
  ['Search error on the sheet', '--bad', '--sheet', TEXT],
  ['Search End route button text', '--chip-bad-fg', '--chip-bad', TEXT],
  ['Route toast text', '--card-fg', '--card', TEXT],
  ['Demo chip text', '--demo-fg', '--demo', TEXT],
  ['Ring figure on its disc', '--ring-fg', '--ring-disc', TEXT],
  ['Ring figure, nothing known, on its disc', '--ring-muted', '--ring-disc', TEXT],
  ['Ring arc, fine, on its disc', '--ring-ok', '--ring-disc', UI],
  ['Ring arc, warn, on its disc', '--ring-warn', '--ring-disc', UI],
  ['Ring arc, bad (and its warning sign), on its disc', '--ring-bad', '--ring-disc', UI],
  ['Ring arc, fine, against its track', '--ring-ok', '--ring-track', UI],
  ['Ring arc, warn, against its track', '--ring-warn', '--ring-track', UI],
  ['Ring arc, bad, against its track', '--ring-bad', '--ring-track', UI],
  ['Ring name, warn, on the sheet', '--late', '--sheet', TEXT],
  ['Ring name, bad, on the sheet', '--bad', '--sheet', TEXT],
  ['Clock label and ring detail on the sheet', '--sheet-muted', '--sheet', TEXT],
  ['Switch on against the sheet', '--switch-on', '--sheet', UI],
  ['Switch off against the sheet', '--switch-off', '--sheet', UI],
  ['Switch thumb on the switch on', '--switch-thumb', '--switch-on', UI],
  ['Switch thumb on the switch off', '--switch-thumb', '--switch-off', UI],
  ['Waiting card text', '--sheet-fg', '--sheet', TEXT],
  ['Disconnect link', '--accent', '--sheet', TEXT],
]

describe('the phone page palette', () => {
  it('reads the tokens from phone.css', () => {
    expect(Object.keys(day).length).toBeGreaterThan(40)
    expect(day['--ground']).toBe('#f2f2ee')
    expect(night['--ground']).toBe('#1b2332')
    expect(black['--ground']).toBe('#000000')
    expect(luminance('#ffffff')).toBeCloseTo(1, 10)
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 10)
  })

  for (const [name, palette] of [
    ['day', day],
    ['night', night],
    ['night in black', black],
  ] as const) {
    it(`meets WCAG 2.2 AA by ${name}`, () => {
      const failing = PAIRS.flatMap(([what, fg, bg, least]) => {
        expect(palette[fg], fg).toBeDefined()
        expect(palette[bg], bg).toBeDefined()
        const ratio = contrast(palette[fg], palette[bg])
        return ratio + 1e-9 < least ? [`${what}: ${fg} on ${bg} ${ratio.toFixed(2)} < ${least}`] : []
      })
      expect(failing).toEqual([])
    })
  }

  it('keeps the large-text minimum for large text only', () => {
    expect(LARGE).toBeLessThan(TEXT)
  })
})

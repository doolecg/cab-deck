import { describe, expect, it, vi } from 'vitest'
import { noteLines, updateRow } from './update'

// The app's line isn't there in a test (bridge.ts reads the page's address as it loads).
vi.mock('./bridge', () => ({ call: vi.fn(), on: vi.fn() }))

describe('noteLines', () => {
  it('takes the changelog’s list items, without their Markdown', () => {
    const notes = ['- Song lyrics on Now Playing.', '* **Fixed:** the map’s `zoom` on roundabouts.'].join('\n')
    expect(noteLines(notes)).toEqual(['Song lyrics on Now Playing.', 'Fixed: the map’s zoom on roundabouts.'])
  })

  it('leaves out what isn’t a list item: headings, blank lines, text between', () => {
    const notes = [
      '### Added',
      '',
      '- Song lyrics.',
      'Thanks to everyone who tried it.',
      '  - Indented, still one.',
    ].join('\r\n')
    expect(noteLines(notes)).toEqual(['Song lyrics.', 'Indented, still one.'])
  })

  it('joins an item the changelog wraps onto indented lines', () => {
    const notes = [
      '- With map mods, the route follows the mod’s own junctions and the',
      '  Maps app gives its turns there.',
      '- One line.',
    ].join('\r\n')
    expect(noteLines(notes)).toEqual([
      'With map mods, the route follows the mod’s own junctions and the Maps app gives its turns there.',
      'One line.',
    ])
  })

  it('has nothing for notes without a list', () => {
    expect(noteLines('')).toEqual([])
    expect(noteLines('First release.')).toEqual([])
  })
})

describe('updateRow', () => {
  const offer = { version: '2.5.0', notes: '', date: null }

  it('says up to date only when a feed was looked at and had nothing', () => {
    expect(updateRow(null, { feed: true, offer: null })).toBe('upToDate')
  })

  it('never says up to date without a feed: it offers the releases page to look at', () => {
    expect(updateRow(null, { feed: false, offer: null })).toBe('check')
  })

  it('waits for the look, and shows an update found whatever the look says', () => {
    expect(updateRow(null, null)).toBe('looking')
    expect(updateRow(offer, null)).toBe('available')
    expect(updateRow(offer, { feed: true, offer })).toBe('available')
  })
})

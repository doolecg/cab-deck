import { describe, expect, it } from 'vitest'
import { isTap, sheetCover, swipeOf } from './sheet'

describe('the sheet', () => {
  it('opens on a swipe up and closes on a swipe down', () => {
    expect(swipeOf(0, -60)).toBe('open')
    expect(swipeOf(5, 60)).toBe('close')
  })
  it('takes short or sideways moves for nothing', () => {
    expect(swipeOf(0, -20)).toBeNull()
    expect(swipeOf(80, -40)).toBeNull()
  })
  it('knows a tap', () => {
    expect(isTap(3, 4)).toBe(true)
    expect(isTap(0, 12)).toBe(false)
  })
  it('covers the map where it lies across its middle', () => {
    const map = { left: 0, right: 390, bottom: 844 }
    expect(sheetCover(map, { left: 0, right: 390, top: 740 })).toBe(104)
    // Landscape: beside the map.
    expect(sheetCover({ left: 380, right: 844, bottom: 390 }, { left: 8, right: 370, top: 200 })).toBe(0)
    // A tablet: at the map's left, clear of its middle.
    expect(sheetCover({ left: 0, right: 1200, bottom: 800 }, { left: 16, right: 432, top: 500 })).toBe(0)
  })
})

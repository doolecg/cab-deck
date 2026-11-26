import { describe, expect, it } from 'vitest'
import type { LaneArrow } from './laneGuide'
import { laneArrowPath } from './LaneStrip'

const ARROWS: LaneArrow[] = ['u-turn', 'left', 'slight-left', 'straight', 'slight-right', 'right']

describe('laneArrowPath', () => {
  it('draws each arrow its own way', () => {
    expect(new Set(ARROWS.map(laneArrowPath)).size).toBe(ARROWS.length)
  })

  it('keeps every point inside the 24-unit square', () => {
    for (const arrow of ARROWS) {
      const numbers = (laneArrowPath(arrow).match(/\d+(\.\d+)?/g) ?? []).map(Number)
      expect(numbers.length).toBeGreaterThan(4)
      // Arc radii and flags are small, coordinates are at most 22: nothing is outside the square.
      expect(Math.max(...numbers)).toBeLessThanOrEqual(24)
    }
  })

  it('starts every arrow at the bottom of the square', () => {
    for (const arrow of ARROWS) expect(laneArrowPath(arrow)).toMatch(/^M1[26] 22/)
  })

  it('mirrors slight left and slight right', () => {
    expect(laneArrowPath('slight-left')).toContain('L8 7')
    expect(laneArrowPath('slight-right')).toContain('L16 7')
  })
})

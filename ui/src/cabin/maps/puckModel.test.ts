import { describe, expect, it } from 'vitest'
import { chevronHalf, chevronPoints, PUCK_DEPTH, puckMarkup, wallHeights } from './puckModel'

describe('puck model', () => {
  it('shrinks the outline about its middle, keeping the tip forward', () => {
    const whole = chevronPoints(1)
      .split(' ')
      .map((p) => p.split(',').map(Number))
    const inner = chevronPoints(0.5)
      .split(' ')
      .map((p) => p.split(',').map(Number))
    expect(whole[0][0]).toBe(50)
    expect(whole[0][1]).toBeLessThan(whole[1][1])
    expect(inner[0][1]).toBeGreaterThan(whole[0][1])
    expect(inner[1][0]).toBeLessThan(whole[1][0])
    // Mirror symmetric: the wings are as far left as right of the centre line.
    expect(whole[1][0] - 50).toBeCloseTo(50 - whole[3][0])
  })

  it('lights the left half only', () => {
    const half = chevronHalf(0.72)
      .split(' ')
      .map((p) => Number(p.split(',')[0]))
    expect(Math.max(...half)).toBeLessThanOrEqual(50)
  })

  it('stacks its walls from the road up to under the top', () => {
    const heights = wallHeights()
    expect(heights[0]).toBe(0)
    expect(heights.at(-1)!).toBeLessThan(PUCK_DEPTH)
    expect([...heights].sort((a, b) => a - b)).toEqual(heights)
    expect(puckMarkup().match(/puck-layer/g)!.length).toBe(heights.length + 2)
  })
})

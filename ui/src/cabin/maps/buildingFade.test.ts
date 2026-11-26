import { describe, expect, it } from 'vitest'
import { SEE_ALPHA, SEE_SPOTS, type Spot, alphaOf, seeShare, spotOf, stretchOf } from './buildingFade'

const truck: Spot = [500, 400, 100]

describe('seeShare', () => {
  it('fades what is in front of the truck, in full at its middle', () => {
    expect(seeShare(500, 400, 60, [truck], 200, 50)).toBe(1)
    expect(alphaOf(1)).toBeCloseTo(SEE_ALPHA)
  })

  it('leaves what is behind the truck solid, however near it is on the screen', () => {
    expect(seeShare(500, 400, 140, [truck], 200, 50)).toBe(0)
  })

  it('leaves what is outside the circle solid and softens the edge', () => {
    expect(seeShare(800, 400, 60, [truck], 200, 50)).toBe(0)
    const edge = seeShare(500 + 160, 400, 60, [truck], 200, 50)
    expect(edge).toBeGreaterThan(0)
    expect(edge).toBeLessThan(1)
    expect(seeShare(500 + 100, 400, 60, [truck], 200, 50)).toBe(1)
  })

  it('fades a band along the route ahead, only in front of the road there', () => {
    const spots: Spot[] = [truck, [500, 900, 300]]
    // Far above the truck's circle, over the road: in front of it (w 200 < 300), faded.
    expect(seeShare(500, 800, 200, spots, 200, 50)).toBe(1)
    // Behind the road there (w 400), solid.
    expect(seeShare(500, 800, 400, spots, 200, 50)).toBe(0)
    // Beside the band.
    expect(seeShare(700, 800, 200, spots, 200, 50)).toBe(0)
  })

  it('fades nothing with no spots', () => {
    expect(seeShare(0, 0, 1, [], 200, 50)).toBe(0)
  })
})

describe('spotOf', () => {
  it('puts a point on the screen as the matrix does, none behind the camera', () => {
    // Identity but w = 1: the world's middle (lng 0, lat 0) is (0.5, 0.5): clip (0.5, 0.5) is the screen's 3/4 mark.
    const main = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    const [x, y, w] = spotOf(main, 0, 0, 800, 600)!
    expect([x, y, w]).toEqual([600, 450, 1])
    expect(spotOf([...main.slice(0, 15), -1], 0, 0, 800, 600)).toBeNull()
  })
})

describe('stretchOf', () => {
  const line: [number, number][] = [
    [0, 0],
    [100, 0],
    [200, 0],
    [200, 200],
  ]
  it('keeps the first metres of a line, cut where they end', () => {
    expect(stretchOf(line, 150, 8)).toEqual([
      [0, 0],
      [100, 0],
      [150, 0],
    ])
    expect(stretchOf(line, 1000, 8)).toEqual(line)
  })
  it('keeps no more points than asked, the first and the last among them', () => {
    const long: [number, number][] = Array.from({ length: 50 }, (_, i) => [i * 10, 0])
    const kept = stretchOf(long, 300, SEE_SPOTS - 1)
    expect(kept).toHaveLength(SEE_SPOTS - 1)
    expect(kept[0]).toEqual([0, 0])
    expect(kept.at(-1)).toEqual([300, 0])
  })
  it('keeps nothing of no line', () => {
    expect(stretchOf([], 300, 7)).toEqual([])
  })
})

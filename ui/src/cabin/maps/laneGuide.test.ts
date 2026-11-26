import { describe, expect, it } from 'vitest'
import type { Maneuver } from './guidance'
import { arrowsOf, LANES_WITHIN, laneGuideOf, laneStripOf } from './laneGuide'

const wire = {
  arrows: [8, 40],
  at: [
    [10, -20],
    [14.5, -20],
  ],
  lit: [false, true],
  way: [0.6, -0.8],
}

function maneuverWith(raw: unknown): Maneuver {
  return { node: 4, turn: 'right', angle: 88, exit: null, lanes: laneGuideOf(raw) }
}

describe('arrowsOf', () => {
  it('names the bits in drawing order', () => {
    expect(arrowsOf(1)).toEqual(['u-turn'])
    expect(arrowsOf(8)).toEqual(['straight'])
    expect(arrowsOf(40)).toEqual(['straight', 'right'])
    expect(arrowsOf(2 | 4 | 16)).toEqual(['left', 'slight-left', 'slight-right'])
    expect(arrowsOf(63)).toHaveLength(6)
  })
})

describe('laneGuideOf', () => {
  it('reads the host message', () => {
    expect(laneGuideOf(wire)).toEqual({
      lanes: [
        { arrows: ['straight'], lit: false, at: [10, -20] },
        { arrows: ['straight', 'right'], lit: true, at: [14.5, -20] },
      ],
      way: [0.6, -0.8],
    })
  })

  it('is null for none', () => {
    expect(laneGuideOf(null)).toBeNull()
    expect(laneGuideOf(undefined)).toBeNull()
    expect(laneGuideOf('lanes')).toBeNull()
    expect(laneGuideOf({})).toBeNull()
  })

  it('is null when anything is off', () => {
    expect(laneGuideOf({ ...wire, arrows: [8, 0] })).toBeNull()
    expect(laneGuideOf({ ...wire, arrows: [8, 64] })).toBeNull()
    expect(laneGuideOf({ ...wire, arrows: [8, 2.5] })).toBeNull()
    expect(laneGuideOf({ ...wire, lit: [false] })).toBeNull()
    expect(laneGuideOf({ ...wire, at: [[10, -20]] })).toBeNull()
    expect(laneGuideOf({ ...wire, lit: [0, 1] })).toBeNull()
    expect(laneGuideOf({ ...wire, way: [0.6] })).toBeNull()
    expect(laneGuideOf({ ...wire, way: [0.6, Number.NaN] })).toBeNull()
    expect(
      laneGuideOf({
        ...wire,
        at: [
          [10, -20],
          [Infinity, 0],
        ],
      }),
    ).toBeNull()
  })

  it('wants 2 to 8 lanes', () => {
    expect(laneGuideOf({ ...wire, arrows: [8], at: [[0, 0]], lit: [true] })).toBeNull()
    const many = (n: number) => ({
      arrows: Array<number>(n).fill(8),
      at: Array.from({ length: n }, (_, i) => [i * 3.5, 0]),
      lit: Array<boolean>(n).fill(false),
      way: [0, -1],
    })
    expect(laneGuideOf(many(8))?.lanes).toHaveLength(8)
    expect(laneGuideOf(many(9))).toBeNull()
  })
})

describe('laneStripOf', () => {
  it('gives the lanes within reach of the turn', () => {
    const maneuver = maneuverWith(wire)
    expect(laneStripOf(maneuver, 300)).toBe(maneuver.lanes?.lanes)
    expect(laneStripOf(maneuver, LANES_WITHIN)).not.toBeNull()
    expect(laneStripOf(maneuver, LANES_WITHIN + 1)).toBeNull()
  })

  it('gives none without a guide', () => {
    expect(laneStripOf({ node: 1, turn: 'left', angle: -90, exit: null }, 100)).toBeNull()
    expect(laneStripOf(maneuverWith(null), 100)).toBeNull()
  })

  it('hides when every lane is lit', () => {
    expect(laneStripOf(maneuverWith({ ...wire, lit: [true, true] }), 100)).toBeNull()
  })
})

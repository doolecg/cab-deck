import { describe, expect, it } from 'vitest'
import { isAltLeg, legLines, legOfSpan, stopPins } from './routeLegs'
import type { Point, Spans } from './route'

// Four spans along the x axis: node i at x = 10 i.
const spans: Spans = [0, 1, 2, 3].map((i): Point[] => [
  [i * 10, 0],
  [i * 10 + 5, 0],
  [i * 10 + 10, 0],
])

describe('legOfSpan', () => {
  it('is leg 0 with no stops', () => {
    expect([0, 1, 2, 3].map((span) => legOfSpan([], span))).toEqual([0, 0, 0, 0])
  })
  it('starts a leg at the span from a stop', () => {
    expect([0, 1, 2, 3].map((span) => legOfSpan([2], span))).toEqual([0, 0, 1, 1])
    expect([0, 1, 2, 3].map((span) => legOfSpan([1, 3], span))).toEqual([0, 1, 1, 2])
  })
  it('alternates the shade', () => {
    expect([0, 1, 2, 3].map(isAltLeg)).toEqual([false, true, false, true])
  })
})

describe('legLines', () => {
  it('is one line with no stops, as the spans joined', () => {
    const legs = legLines(spans, 0, [])
    expect(legs).toHaveLength(1)
    expect(legs[0].line).toHaveLength(9)
    expect(legs[0].line[0]).toEqual([0, 0])
    expect(legs[0].line.at(-1)).toEqual([40, 0])
  })
  it('splits where a stop is, each leg ending where the next starts', () => {
    const legs = legLines(spans, 0, [2])
    expect(legs.map((l) => l.leg)).toEqual([0, 1])
    expect(legs[0].line.at(-1)).toEqual([20, 0])
    expect(legs[1].line[0]).toEqual([20, 0])
    expect(legs[1].line.at(-1)).toEqual([40, 0])
  })
  it('starts at the span asked for, with the leg it is in', () => {
    const legs = legLines(spans, 2, [1, 3])
    expect(legs.map((l) => l.leg)).toEqual([1, 2])
    expect(legs[0].line[0]).toEqual([20, 0])
    expect(legLines(spans, 4, [1])).toEqual([])
  })
})

describe('stopPins', () => {
  const nodes = [0, 1, 2, 3, 4].map((i) => ({ position: [i * 10, 0] as Point }))
  it('numbers the stops from 1 in route order, at their nodes', () => {
    expect(stopPins(nodes, [3, 1])).toEqual([
      { index: 1, number: 1, at: [10, 0] },
      { index: 3, number: 2, at: [30, 0] },
    ])
  })
  it('leaves out the destination, the start and what is off the route', () => {
    expect(stopPins(nodes, [0, 4, 9, 2, 2]).map((p) => p.index)).toEqual([2])
  })
})

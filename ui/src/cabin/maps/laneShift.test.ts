import { describe, expect, it } from 'vitest'
import {
  changeStretch,
  LANE_CHANGE_MAX_M,
  LANE_CHANGE_MIN_M,
  laneChangeLength,
  shiftAt,
  smootherstep,
  steadyShifts,
} from './laneShift'
import { offsetLine, routeSpans, type RouteNode } from './route'

const node = (x: number, z: number): RouteNode => ({ position: [x, z], forward: [1, 0] })

/** The turn at each inner point of a line, degrees. */
function turns(line: readonly (readonly number[])[]): number[] {
  const out: number[] = []
  for (let i = 1; i < line.length - 1; i++) {
    const a = Math.atan2(line[i][1] - line[i - 1][1], line[i][0] - line[i - 1][0])
    const b = Math.atan2(line[i + 1][1] - line[i][1], line[i + 1][0] - line[i][0])
    out.push(Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180))
  }
  return out
}

describe('smootherstep', () => {
  it('runs 0 to 1, flat at both ends, rising', () => {
    expect(smootherstep(0)).toBe(0)
    expect(smootherstep(1)).toBe(1)
    expect(smootherstep(0.5)).toBeCloseTo(0.5)
    expect(smootherstep(0.01)).toBeLessThan(1e-4)
    expect(smootherstep(-3)).toBe(0)
    let last = 0
    for (let i = 1; i <= 50; i++) {
      const v = smootherstep(i / 50)
      expect(v).toBeGreaterThanOrEqual(last)
      last = v
    }
  })
})

describe('laneChangeLength', () => {
  it('is 40 to 80 m, longer for a bigger move, and never more than the span', () => {
    expect(laneChangeLength(3.5, 500)).toBe(LANE_CHANGE_MIN_M + 2)
    expect(laneChangeLength(1, 500)).toBe(LANE_CHANGE_MIN_M)
    expect(laneChangeLength(20, 500)).toBe(LANE_CHANGE_MAX_M)
    expect(laneChangeLength(-3.5, 500)).toBe(laneChangeLength(3.5, 500))
    expect(laneChangeLength(3.5, 25)).toBe(25)
  })
})

describe('shiftAt', () => {
  it('holds both ends, centres the change and is monotonic', () => {
    expect(shiftAt(0, 3.5, 0, 200)).toBe(0)
    expect(shiftAt(0, 3.5, 200, 200)).toBe(3.5)
    expect(shiftAt(0, 3.5, 100, 200)).toBeCloseTo(1.75)
    expect(shiftAt(0, 3.5, 50, 200)).toBe(0) // before the change starts
    expect(shiftAt(2, 2, 70, 200)).toBe(2)
    let last = 0
    for (let at = 0; at <= 200; at += 5) {
      const v = shiftAt(0, 3.5, at, 200)
      expect(v).toBeGreaterThanOrEqual(last)
      last = v
    }
  })
})

describe('offsetLine with a lane change', () => {
  const straight = Array.from({ length: 26 }, (_, i): [number, number] => [i * 8, 0])
  it('keeps its endpoints and has no kink', () => {
    const line = offsetLine(straight, 0, 3.5)
    expect(line[0]).toEqual([0, 0])
    expect(line[25][1]).toBeCloseTo(3.5)
    expect(line[25][0]).toBeCloseTo(200)
    // 3.5 m across ~50 m, points 8 m apart: gentle, with no turn of any size at a point.
    for (const turn of turns(line)) expect(turn).toBeLessThan(10)
    // Continuous: no segment jumps sideways by more than the slope allows.
    for (let i = 1; i < line.length; i++) expect(Math.abs(line[i][1] - line[i - 1][1])).toBeLessThan(1.3)
  })
  it('stays smooth where a lane change meets the next span', () => {
    const spans = routeSpans(
      [node(0, 0), node(200, 0), node(400, 0)],
      new Map(),
      new Map([
        [1, 3.5],
        [2, 3.5],
      ]),
    )
    const joined = [...spans[0], ...spans[1].slice(1)]
    for (const turn of turns(joined)) expect(turn).toBeLessThan(10)
    expect(joined[joined.length - 1][1]).toBeCloseTo(3.5)
  })
  it('works on a curve, a short span included, without jumps', () => {
    const arc = Array.from({ length: 12 }, (_, i): [number, number] => [
      50 * Math.sin(i / 8),
      50 - 50 * Math.cos(i / 8),
    ])
    const line = offsetLine(arc, 0, -3.5)
    for (let i = 1; i < line.length; i++)
      expect(Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1])).toBeLessThan(15)
  })
})

describe('changeStretch', () => {
  const straight = Array.from({ length: 26 }, (_, i): [number, number] => [i * 8, 0])
  it('is the middle of the span the change is drawn over', () => {
    const stretch = changeStretch(straight, 0, 3.5)!
    expect(stretch[0][0]).toBeGreaterThan(50)
    expect(stretch[stretch.length - 1][0]).toBeLessThan(150)
  })
  it('is nothing for no change, or a tiny one', () => {
    expect(changeStretch(straight, 2, 2)).toBeNull()
    expect(changeStretch(straight, 0, 1)).toBeNull()
  })
})

describe('steadyShifts', () => {
  it('holds a shift through small node-to-node differences', () => {
    const steady = steadyShifts(
      new Map([
        [1, 3.5],
        [2, 3.1],
        [3, 3.9],
        [4, 3.4],
      ]),
    )
    expect([1, 2, 3, 4].map((n) => steady.get(n))).toEqual([3.5, 3.5, 3.5, 3.5])
    // Back to none after the last.
    expect(steady.get(5)).toBeUndefined()
  })

  it('keeps a real lane change, and leaves tiny shifts out', () => {
    const steady = steadyShifts(
      new Map([
        [2, 0.6],
        [3, 3.5],
        [4, 7],
      ]),
    )
    expect(steady.get(2)).toBeUndefined()
    expect(steady.get(3)).toBe(3.5)
    expect(steady.get(4)).toBe(7)
  })

  it('keeps the host shift exactly at each end of a junction way', () => {
    const steady = steadyShifts(
      new Map([
        [1, 3.5],
        [2, 3.2],
        [3, 3.6],
      ]),
      new Map([[2, []]]),
    )
    expect(steady.get(2)).toBe(3.2)
    expect(steady.get(3)).toBe(3.6)
  })

  it('is empty with no shifts', () => {
    expect(steadyShifts(new Map()).size).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import type { Maneuver } from './guidance'
import { maskOf } from './laneGuide'
import { METRES_PER_DEGREE } from './projection'
import type { Point } from './route'
import { fromNearest, headOf, marksBand, type MarksRoute, routeMarks, tailOf } from './routeMarks'

const ALL = { turnArrow: true, trafficLights: true, laneArrows: true }
const NONE = { turnArrow: false, trafficLights: false, laneArrows: false }

/** A road along +x (east), nodes every 100 m, a turn at node 2. */
const nodes = [0, 100, 200, 300, 400].map((x) => ({ position: [x, 0] as Point, forward: [1, 0] as Point }))
const guide = {
  way: [1, 0] as Point,
  lanes: [
    { arrows: ['straight' as const], lit: false, at: [200, -2] as Point },
    { arrows: ['straight' as const, 'right' as const], lit: true, at: [200, 2] as Point },
  ],
}
const maneuver: Maneuver = { node: 2, turn: 'right', angle: 90, exit: null, lanes: guide }
const route: MarksRoute = {
  id: 1,
  nodes,
  distances: [1000, 900, 800, 700, 600],
  paths: new Map([
    [
      2,
      [
        [200, 0],
        [250, 0],
        [300, 0],
      ] as Point[],
    ],
  ]),
  maneuvers: [maneuver],
  shifts: new Map(),
  signals: [
    { node: 0, at: [0, 0] },
    { node: 1, at: [100, 0] },
    { node: 3, at: [300, 0] },
  ],
}
const kinds = (c: ReturnType<typeof routeMarks>, kind: string) => c.features.filter((f) => f.properties.kind === kind)
const metres = (c: number[]): [number, number] => [c[0] * METRES_PER_DEGREE, -c[1] * METRES_PER_DEGREE]

describe('route marks', () => {
  it('clips the first and last metres of a line exactly', () => {
    const line: Point[] = [
      [0, 0],
      [10, 0],
      [20, 0],
    ]
    expect(tailOf(line, 5)).toEqual([
      [15, 0],
      [20, 0],
    ])
    expect(tailOf(line, 15)).toEqual([
      [5, 0],
      [10, 0],
      [20, 0],
    ])
    expect(headOf(line, 12)).toEqual([
      [0, 0],
      [10, 0],
      [12, 0],
    ])
    expect(tailOf(line, 100)).toEqual(line)
  })

  it('draws the turn arrow with 30 m of road before and after the junction', () => {
    // 800 m left: the turn at node 2 (700 left there) is 100 m ahead.
    const marks = routeMarks(route, 2, 800, ALL)
    const [arrow] = kinds(marks, 'turn-arrow')
    if (arrow.geometry.type !== 'LineString') throw new Error('not a line')
    const points = arrow.geometry.coordinates.map(metres)
    expect(points[0][0]).toBeCloseTo(170)
    expect(points.at(-1)![0]).toBeCloseTo(330)
    const [head] = kinds(marks, 'turn-arrow-head')
    expect(head.properties.bearing).toBeCloseTo(90)
    expect(metres(head.geometry.coordinates as number[])[0]).toBeCloseTo(330)
  })

  it('shows the turn arrow only under 800 m and lane arrows only under 600 m', () => {
    // The distance to the turn is the distance left minus 700.
    expect(kinds(routeMarks(route, 2, 1600, ALL), 'turn-arrow')).toHaveLength(0)
    expect(kinds(routeMarks(route, 2, 1450, ALL), 'turn-arrow')).toHaveLength(1)
    expect(kinds(routeMarks(route, 2, 1450, ALL), 'lane-arrow')).toHaveLength(0)
    expect(kinds(routeMarks(route, 2, 1250, ALL), 'lane-arrow')).toHaveLength(2)
    expect(marksBand(750)).toBe('t')
    expect(marksBand(500)).toBe('tl')
    expect(marksBand(900)).toBe('-')
    expect(marksBand(null)).toBe('-')
  })

  it('draws nothing when the rules are off', () => {
    expect(routeMarks(route, 2, 800, NONE).features).toEqual([])
    const only = routeMarks(route, 2, 800, { ...NONE, trafficLights: true })
    expect(only.features.every((f) => f.properties.kind === 'signal')).toBe(true)
  })

  it('puts each lane arrow 12 m before its stop line along the way in', () => {
    const lanes = kinds(routeMarks(route, 2, 800, ALL), 'lane-arrow')
    const [x, z] = metres(lanes[1].geometry.coordinates as number[])
    expect(x).toBeCloseTo(188)
    expect(z).toBeCloseTo(2)
    expect(lanes[0].properties).toMatchObject({
      lit: 'off',
      bearing: 90,
      mask: maskOf(['straight']),
      image: 'lane-arrow:8:off',
    })
    expect(lanes[1].properties).toMatchObject({ lit: 'on', image: 'lane-arrow:40:on' })
  })

  it('has no lane arrows for a turn without a guide', () => {
    const plain = { ...route, maneuvers: [{ ...maneuver, lanes: null }] }
    expect(kinds(routeMarks(plain, 2, 800, ALL), 'lane-arrow')).toHaveLength(0)
  })

  it('shows no traffic lights behind the truck, and at most 10', () => {
    // Nodes 1 and 3: node 0 is behind the truck.
    expect(kinds(routeMarks(route, 2, 800, ALL), 'signal')).toHaveLength(2)
    const many = { ...route, signals: Array.from({ length: 15 }, (_, i) => ({ node: i + 1, at: [i, 0] as Point })) }
    expect(kinds(routeMarks(many, 1, 800, ALL), 'signal')).toHaveLength(10)
  })
})

describe('lane-change marks', () => {
  const shifted: MarksRoute = {
    ...route,
    paths: new Map(),
    shifts: new Map([
      [2, 0],
      [3, 3.5],
    ]),
  }
  it('marks the stretch of a lane change ahead, when the look draws the route marks', () => {
    expect(kinds(routeMarks(shifted, 1, 800, ALL), 'lane-change')).toHaveLength(2)
    expect(kinds(routeMarks(shifted, 1, 800, NONE), 'lane-change')).toHaveLength(0)
    expect(kinds(routeMarks(route, 1, 800, ALL), 'lane-change')).toHaveLength(0)
  })
  it('says which way each change moves: right when the shift grows, left when it falls', () => {
    const sides = kinds(routeMarks(shifted, 1, 800, ALL), 'lane-change').map((f) => f.properties.side)
    expect(sides).toEqual([1, -1])
  })
})

describe('stop pins', () => {
  const stopped: MarksRoute = { ...route, stops: [3, 1] }
  it('pins the stops ahead, numbered along the whole route', () => {
    const pins = kinds(routeMarks(stopped, 1, 800, NONE), 'stop')
    expect(pins.map((f) => f.properties.number)).toEqual([1, 2])
    expect(pins.map((f) => f.properties.image)).toEqual(['stop-pin:1', 'stop-pin:2'])
    expect(metres(pins[1].geometry.coordinates as number[])[0]).toBeCloseTo(300, 0)
  })
  it('leaves out the stops the truck has passed, and has none without stops', () => {
    expect(kinds(routeMarks(stopped, 2, 800, NONE), 'stop').map((f) => f.properties.number)).toEqual([2])
    expect(kinds(routeMarks(route, 1, 800, NONE), 'stop')).toHaveLength(0)
  })
})

describe('fromNearest', () => {
  it('keeps what is ahead of the point nearest on the line', () => {
    const line: Point[] = [
      [0, 0],
      [10, 0],
      [10, 10],
    ]
    expect(fromNearest(line, [4, 2])).toEqual([
      [4, 0],
      [10, 0],
      [10, 10],
    ])
    expect(fromNearest(line, [12, 6])).toEqual([
      [10, 6],
      [10, 10],
    ])
  })
})

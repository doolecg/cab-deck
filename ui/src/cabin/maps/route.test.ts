import { describe, expect, it } from 'vitest'
import {
  drivenTrail,
  routeBearing,
  approachLine,
  cutRaised,
  drivenDone,
  drivenTail,
  headLine,
  heightOnSpan,
  type Point,
  progressOf,
  restLine,
  routeBoundsAhead,
  routeAhead,
  roadCurve,
  roundJoins,
  routeHeights,
  type RouteNode,
  routeSpans,
  smoothLine,
  snapToRoute,
  type SurfaceAt,
} from './route'

const node = (x: number, z: number, fx: number, fz: number): RouteNode => ({ position: [x, z], forward: [fx, fz] })

describe('roadCurve', () => {
  it('runs straight between nodes facing each other along the road, a point every 8 m', () => {
    const points = roadCurve([0, 0], [1, 0], [80, 0], [1, 0])
    expect(points).toHaveLength(11)
    expect(points[0]).toEqual([0, 0])
    expect(points[10]).toEqual([80, 0])
    for (const [, z] of points) expect(z).toBeCloseTo(0)
  })

  it('bends out along the directions it leaves and arrives in (the game road curve)', () => {
    // A quarter turn: east, then south.
    const points = roadCurve([0, 0], [1, 0], [50, 50], [0, 1])
    const middle = points[Math.floor(points.length / 2)]
    // Bulging outwards (past the chord, towards the corner at [50, 0]).
    expect(middle[0]).toBeGreaterThan(middle[1])
  })
})

describe('routeSpans', () => {
  it('turns a direction pointing back down the route to face along it', () => {
    // The middle node's road was laid the other way.
    const spans = routeSpans([node(0, 0, 1, 0), node(100, 0, -1, 0), node(200, 0, 1, 0)])
    expect(spans).toHaveLength(2)
    // Facing along, the line stays on the straight road (facing back, it would loop).
    for (const span of spans)
      for (const [x, z] of span) {
        expect(z).toBeCloseTo(0)
        expect(x).toBeGreaterThanOrEqual(-1e-9)
        expect(x).toBeLessThanOrEqual(200)
      }
  })

  it('runs on the carriageway driven on: moved right of its way where the host says', () => {
    // A motorway heading east (right is +z), its line the central reservation; the route 6.5 m right.
    const shifts = new Map([
      [0, 6.5],
      [1, 6.5],
    ])
    const [span] = routeSpans([node(0, 0, 1, 0), node(100, 0, 1, 0)], new Map(), shifts)
    for (const [, z] of span) expect(z).toBeCloseTo(6.5)
    // Going the other way (west, right is -z): the node directions are turned along the route.
    const [back] = routeSpans([node(100, 0, 1, 0), node(0, 0, 1, 0)], new Map(), shifts)
    for (const [, z] of back) expect(z).toBeCloseTo(-6.5)
    // Easing from one node's to the next's.
    const [easing] = routeSpans([node(0, 0, 1, 0), node(80, 0, 1, 0)], new Map(), new Map([[1, 4]]))
    expect(easing[0][1]).toBeCloseTo(0)
    expect(easing[easing.length - 1][1]).toBeCloseTo(4)
    expect(easing[Math.floor(easing.length / 2)][1]).toBeCloseTo(2)
  })

  it('has nothing to draw without two nodes', () => {
    expect(routeSpans([])).toEqual([])
    expect(routeSpans([node(0, 0, 1, 0)])).toEqual([])
  })
})

describe('progress', () => {
  const spans = routeSpans([node(0, 0, 1, 0), node(80, 0, 1, 0), node(160, 0, 1, 0), node(240, 0, 1, 0)])

  it('finds the truck on the road, a little off its centre line', () => {
    const progress = progressOf(spans, 1, [30, 3])
    expect(progress?.span).toBe(0)
    expect(progress?.at[0]).toBeCloseTo(30)
    expect(progress?.at[1]).toBeCloseTo(0)
  })

  it('finds the truck past the node the host last reported ahead of it', () => {
    expect(progressOf(spans, 1, [100, 0])?.span).toBe(1)
  })

  it('starts the line where the truck is, and draws the rest after its span', () => {
    const progress = progressOf(spans, 1, [30, 2])!
    const head = headLine(spans, progress)
    expect(head[0][0]).toBeCloseTo(30)
    expect(head.at(-1)).toEqual([80, 0])
    const rest = restLine(spans, progress.span)
    expect(rest[0]).toEqual([80, 0])
    expect(rest.at(-1)).toEqual([240, 0])
    // Each node once: spans share their end points.
    expect(rest.filter(([x]) => x === 160)).toHaveLength(1)
  })

  it('tells the way back from the way there by the way the truck faces (a U-turn round a roundabout)', () => {
    // Out east along the road, round, and back west along the same road.
    const uTurn = routeSpans([
      node(0, 0, 1, 0),
      node(40, 0, 1, 0),
      node(60, -10, 0, -1),
      node(40, 0, -1, 0),
      node(0, 0, -1, 0),
    ])
    // Heading east, the truck is on the way out (span 0), not on the way back lying right on it (span 3).
    expect(progressOf(uTurn, 1, [20, 0], [1, 0])?.span).toBe(0)
    // Heading west, on the way back.
    expect(progressOf(uTurn, 1, [20, 0], [-1, 0])?.span).toBe(3)
  })

  it('has no progress without a route', () => {
    expect(progressOf([], 0, [0, 0])).toBeNull()
  })
})

describe('snapToRoute', () => {
  const spans = routeSpans([node(0, 0, 1, 0), node(80, 0, 1, 0), node(160, 0, 1, 0)])
  const shown = (x: number, z: number) => snapToRoute(progressOf(spans, 1, [x, z])!, [x, z])

  it('shows the truck in the middle of its road, whatever lane it is in', () => {
    // The road runs east; the truck is in a lane 4 m to its side.
    expect(shown(30, 4)[0]).toBeCloseTo(30)
    expect(shown(30, 4)[1]).toBeCloseTo(0)
  })

  it('lets go gradually as the truck leaves the route', () => {
    expect(shown(30, 14)[1]).toBeCloseTo(7)
    expect(shown(30, 30)[1]).toBeCloseTo(30)
  })
})

describe('ways through junctions', () => {
  it('takes the junction’s own way where the host found one, the road curve elsewhere', () => {
    const nodes = [node(0, 0, 1, 0), node(40, 0, 1, 0), node(80, 0, 1, 0)]
    // Round a roundabout between the second and third nodes.
    const round: [number, number][] = [
      [40, 0],
      [60, 20],
      [80, 0],
    ]
    const spans = routeSpans(nodes, new Map([[1, round]]))
    // Its own way, its corners rounded off (smoothLine), and the corner where it meets the road before rounded too
    // (roundJoins): the two spans share the point they meet at, and the route's far end stays.
    expect(spans[1].at(-1)).toEqual([80, 0])
    expect(spans[0].at(-1)).toBe(spans[1][0])
    expect(Math.hypot(spans[1][0][0] - 40, spans[1][0][1])).toBeLessThan(2)
    for (const [x, z] of spans[0]) if (x < 34) expect(z).toBeCloseTo(0)
  })
})

describe('approachLine', () => {
  // The game plans from the node ahead: the route starts 200 m up the road (east) from the truck.
  const spans = routeSpans([node(200, 0, 1, 0), node(300, 0, 1, 0), node(400, 50, 0, 1)])

  it('runs from the truck along its road to the route, while it is short of its start', () => {
    const truck: [number, number] = [0, 0]
    const progress = progressOf(spans, 0, truck, [1, 0])
    expect(progress && progress.at).toEqual([200, 0])
    const line = progress && approachLine(spans, progress, truck, [1, 0])
    expect(line?.[0]).toEqual([0, 0])
    expect(line?.at(-1)).toEqual([200, 0])
    for (const [, z] of line ?? []) expect(z).toBeCloseTo(0)
  })

  it('bends round from the way the truck faces', () => {
    // Coming up from the south (heading north, -z), onto the road east.
    const truck: [number, number] = [150, 60]
    const facing: [number, number] = [0.6, -0.8]
    const progress = progressOf(spans, 0, truck, facing)
    const line = progress && approachLine(spans, progress, truck, facing)
    expect(line).not.toBeNull()
    expect(line?.[0]).toEqual(truck)
    const second = line?.[1] ?? [0, 0]
    // Leaving the truck the way it faces.
    expect(second[0] - truck[0]).toBeGreaterThan(0)
    expect(second[1] - truck[1]).toBeLessThan(0)
  })

  it('is no more once the truck is on the route, or turned away from it', () => {
    const on: [number, number] = [250, 2]
    const progress = progressOf(spans, 1, on, [1, 0])
    expect(progress && approachLine(spans, progress, on, [1, 0])).toBeNull()
    const behind: [number, number] = [0, 0]
    const back = progressOf(spans, 0, behind, [-1, 0])
    expect(back && approachLine(spans, back, behind, [-1, 0])).toBeNull()
  })
})

describe('routeAhead', () => {
  // Three spans east along z = 0: 0-100, 100-300, 300-1000 m.
  const spans: [number, number][][] = [
    [
      [0, 0],
      [100, 0],
    ],
    [
      [100, 0],
      [300, 0],
    ],
    [
      [300, 0],
      [1000, 0],
    ],
  ]

  it("takes the route from the truck's span on, as far as asked, cut within a stretch", () => {
    expect(routeAhead(spans, 1, 400)).toEqual([
      [100, 0],
      [300, 0],
      [500, 0],
    ])
  })

  it("stops at the route's end when it's nearer", () => {
    expect(routeAhead(spans, 2, 5000)).toEqual([
      [300, 0],
      [1000, 0],
    ])
  })
})

describe('the route on raised roads', () => {
  // A road rising over x = 0..100 to 8 m drawn (its height in the game 100 m more), and nothing further on.
  const rising: SurfaceAt = (x, _z, near, reach) => {
    if (x < 0 || x > 100) return null
    const game = 100 + x * 0.08
    return Math.abs(game - near) <= reach ? { drawn: x * 0.08, game } : null
  }
  const points = (...xs: number[]): Point[] => xs.map((x) => [x, 0])

  it('finds each point its height, from the nodes the game gives', () => {
    const span = points(0, 25, 50, 75, 100, 125)
    const heights = routeHeights([span], [100, 110], rising)
    expect(span.map((point) => heights.get(point))).toEqual([0, 2, 4, 6, 8, undefined])
  })

  it('takes no road it passes under or over for the one it is on', () => {
    const span = points(0, 50, 100)
    expect(routeHeights([span], [102, 106], rising).size).toBe(3)
    expect(routeHeights([span], [120, 120], rising).size).toBe(0)
  })

  it('carries the height over a point in a gap between two surfaces, not over a stretch off them', () => {
    const gapped: SurfaceAt = (x, z, near, reach) => (x === 50 || x === 300 ? null : rising(x % 100, z, near, reach))
    const short = points(40, 50, 60)
    expect(routeHeights([short], [103, 105], gapped).get(short[1])).toBeCloseTo(4)
    const away: SurfaceAt = (x, z, near, reach) => (x > 20 && x < 80 ? null : rising(x, z, near, reach))
    const long = points(10, 30, 70, 90)
    const heights = routeHeights([long], [101, 107], away)
    expect(heights.get(long[1])).toBeUndefined()
    expect(heights.get(long[2])).toBeUndefined()
  })

  it('cuts the line where it leaves the flat map, each stretch ending where the next starts', () => {
    const line = points(0, 10, 20, 30, 40, 50)
    const high = new Map<Point, number>([
      [line[2], 3],
      [line[3], 4],
    ])
    const { flat, raised } = cutRaised(line, (point) => high.get(point) ?? 0)
    expect(flat).toEqual([
      [line[0], line[1]],
      [line[4], line[5]],
    ])
    expect(raised).toEqual([
      [
        [10, 0, 0],
        [20, 0, 3],
        [30, 0, 4],
        [40, 0, 0],
      ],
    ])
  })

  it('leaves a line with nothing raised whole', () => {
    const line = points(0, 10, 20)
    expect(cutRaised(line, () => 0)).toEqual({ flat: [line], raised: [] })
  })

  it('knows the height between two points', () => {
    const line = points(0, 10)
    const heights = new Map<Point, number>([
      [line[0], 2],
      [line[1], 4],
    ])
    expect(heightOnSpan(line, { span: 0, index: 0, at: [5, 0], distance: 0 }, heights)).toBeCloseTo(3)
  })
})

describe('drivenDone and drivenTail', () => {
  const spans: Point[][] = [
    [
      [0, 0],
      [0, -10],
      [0, -20],
    ],
    [
      [0, -20],
      [10, -20],
    ],
    [
      [10, -20],
      [20, -20],
      [30, -20],
    ],
  ]

  it('splits the route at the truck: the spans behind it, and its own span to it', () => {
    const progress = progressOf(spans, 3, [15, -21])!
    expect(progress).toMatchObject({ span: 2, index: 0 })
    const [done, tail] = [drivenDone(spans, progress.span), drivenTail(spans, progress)]
    expect(done).toEqual([
      [0, 0],
      [0, -10],
      [0, -20],
      [10, -20],
    ])
    expect(tail).toEqual([
      [10, -20],
      [15, -20],
    ])
    // The head starts where the tail ends: the line is whole, grey behind, blue ahead.
    expect(headLine(spans, progress)[0]).toEqual(tail.at(-1))
  })

  it('has nothing behind a truck at the start of a route (a new one: the game plans it from the truck)', () => {
    const progress = progressOf(spans, 1, [0, 0])!
    expect([drivenDone(spans, progress.span), drivenTail(spans, progress)]).toEqual([[], []])
  })

  it('has its own span alone behind it on the first span', () => {
    const progress = progressOf(spans, 1, [1, -15])!
    expect(drivenDone(spans, progress.span)).toEqual([])
    expect(drivenTail(spans, progress)).toEqual([
      [0, 0],
      [0, -10],
      [0, -15],
    ])
  })

  it('keeps every span behind at the end of a long route', () => {
    const long: Point[][] = Array.from({ length: 500 }, (_, i) => [
      [i * 10, 0],
      [i * 10 + 10, 0],
    ])
    const progress = progressOf(long, 500, [4995, 0])!
    const [done, tail] = [drivenDone(long, progress.span), drivenTail(long, progress)]
    expect(done).toHaveLength(500)
    expect(done.at(-1)).toEqual([4990, 0])
    expect(tail).toEqual([
      [4990, 0],
      [4995, 0],
    ])
  })
})

describe('routeBoundsAhead', () => {
  const spans: Point[][] = [
    [
      [-500, -500],
      [0, 0],
      [100, 0],
    ],
    [
      [100, 0],
      [300, 40],
    ],
    [
      [300, 40],
      [320, 900],
    ],
  ]

  it('covers only the route ahead: the rest of its span and the spans after it', () => {
    // Truck on span 0 past its first point: the -500 start is behind it.
    expect(routeBoundsAhead(spans, { span: 0, index: 1, at: [20, 0], distance: 0 })).toEqual([20, 0, 320, 900])
    // On the last span: only its own end.
    expect(routeBoundsAhead(spans, { span: 2, index: 0, at: [310, 400], distance: 0 })).toEqual([310, 400, 320, 900])
  })

  it('includes the truck itself', () => {
    const [x0, z0] = routeBoundsAhead(spans, { span: 1, index: 0, at: [-40, -30], distance: 0 }) ?? []
    expect([x0, z0]).toEqual([-40, -30])
  })

  it('is null with no size', () => {
    expect(routeBoundsAhead([[[5, 5]]], { span: 0, index: 0, at: [5, 5], distance: 0 })).toBeNull()
    expect(routeBoundsAhead([], { span: 0, index: 0, at: [5, 5], distance: 0 })).toBeNull()
  })
})

describe('smoothLine', () => {
  it('keeps the ends and rounds a corner off', () => {
    const corner: Point[] = [
      [0, 0],
      [10, 0],
      [10, 10],
    ]
    const smooth = smoothLine(corner)
    expect(smooth[0]).toEqual([0, 0])
    expect(smooth.at(-1)).toEqual([10, 10])
    expect(smooth.length).toBeGreaterThan(corner.length)
    // Nothing reaches the corner itself any more.
    expect(smooth.some(([x, z]) => x === 10 && z === 0)).toBe(false)
  })

  it('leaves a two-point line as it is', () => {
    expect(
      smoothLine([
        [0, 0],
        [5, 5],
      ]),
    ).toEqual([
      [0, 0],
      [5, 5],
    ])
  })
})

describe('roundJoins', () => {
  it('rounds the corner where two spans meet, with one shared point and the far ends kept', () => {
    const spans: Point[][] = [
      [
        [0, 0],
        [20, 0],
      ],
      [
        [20, 0],
        [20, 20],
      ],
    ]
    const [first, second] = roundJoins(spans)
    expect(first[0]).toEqual([0, 0])
    expect(second.at(-1)).toEqual([20, 20])
    expect(first.at(-1)).toBe(second[0])
    // The corner itself is cut.
    expect(first.at(-1)).not.toEqual([20, 0])
  })

  it('leaves a straight join alone', () => {
    const spans: Point[][] = [
      [
        [0, 0],
        [20, 0],
      ],
      [
        [20, 0],
        [40, 0],
      ],
    ]
    expect(roundJoins(spans)).toEqual(spans)
  })
})

describe('drivenTrail', () => {
  const spans: [number, number][][] = [
    [
      [0, 0],
      [50, 0],
    ],
    [
      [50, 0],
      [100, 0],
    ],
  ]
  it('keeps the last metres behind the truck, back over the span before, ending at the truck', () => {
    const trail = drivenTrail(spans, { span: 1, index: 0, at: [60, 0], distance: 0 }, 30)
    expect(trail).toEqual([
      [30, 0],
      [50, 0],
      [60, 0],
    ])
  })
  it('stops at the route start', () => {
    expect(drivenTrail(spans, { span: 0, index: 0, at: [10, 0], distance: 0 }, 30)).toEqual([
      [0, 0],
      [10, 0],
    ])
  })
})

describe('routeBearing', () => {
  it('faces along the route at the truck, smoothly through a bend', () => {
    const spans: [number, number][][] = [
      [
        [0, 0],
        [0, -50],
      ],
      [
        [0, -50],
        [50, -50],
      ],
    ]
    // Going north (z falls): bearing 0.
    expect(routeBearing(spans, { span: 0, index: 0, at: [0, -20], distance: 0 })).toBeCloseTo(0)
    // At the corner: half way round to east.
    expect(routeBearing(spans, { span: 0, index: 0, at: [0, -50], distance: 0 })).toBeCloseTo(45)
  })
})

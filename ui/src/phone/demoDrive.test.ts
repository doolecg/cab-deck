import { describe, expect, it } from 'vitest'
import { guidanceOf, type Maneuver, type TurnKind } from '../cabin/maps/guidance'
import { laneGuideOf } from '../cabin/maps/laneGuide'
import {
  DEMO_BUMP,
  demoBumpAt,
  demoCondition,
  demoLength,
  demoNodes,
  demoPlace,
  demoRouteMessages,
  demoSpeed,
  demoTelemetry,
} from './demoDrive'

const nodes = demoNodes([1000, 2000])

describe('the demo drive', () => {
  it('runs from its origin, a node every 25 m or so', () => {
    expect(nodes[0].at).toEqual([1000, 2000])
    expect(demoLength(nodes)).toBeCloseTo(1800, 0)
    for (let i = 1; i < nodes.length; i++) {
      const gap = nodes[i].along - nodes[i - 1].along
      expect(gap).toBeGreaterThan(20)
      expect(gap).toBeLessThan(30)
    }
  })

  it('heads north first, then east after the first corner', () => {
    expect(demoPlace(nodes, 100).bearing).toBeCloseTo(0, 5)
    expect(demoPlace(nodes, 600).bearing).toBeCloseTo(90, 5)
    // The heading of the telemetry: turns, 0 north, counting the other way round (camera.ts bearingOf).
    expect(demoTelemetry(nodes, 600, 10, 0, false).heading).toBeCloseTo(0.75, 5)
  })

  it('says the node ahead of the truck', () => {
    const { next } = demoPlace(nodes, 30)
    expect(nodes[next].along).toBeGreaterThan(30)
    expect(nodes[next - 1].along).toBeLessThanOrEqual(30)
    expect(demoPlace(nodes, 0).next).toBe(1)
    expect(demoPlace(nodes, 99_999).next).toBe(nodes.length - 1)
  })

  it('gives the guidance the cab works out: the first turn right, 500 m in', () => {
    const [route, paths] = demoRouteMessages(1, nodes)
    if (route.type !== 'route' || paths.type !== 'routePaths' || !route.nodes) throw new Error('route first')
    const distances = route.nodes.map((node) => node[4])
    const maneuvers: Maneuver[] = paths.maneuvers.map(([node, turn, angle, exit]) => ({
      node,
      turn: turn as TurnKind,
      angle,
      exit,
    }))
    const along = 200
    const { next } = demoPlace(nodes, along)
    const telemetry = demoTelemetry(nodes, along, 10, 0, false)
    const guidance = guidanceOf(distances, maneuvers, next, telemetry.navigationDistance)
    expect(guidance?.step).toEqual({ kind: 'turn', maneuver: maneuvers[0] })
    expect(maneuvers[0].turn).toBe('right')
    expect(guidance?.distance).toBeCloseTo(300, 0)
  })

  it('gives the first two turns a lane guide the cab accepts, the third none', () => {
    const [, paths] = demoRouteMessages(1, nodes)
    if (paths.type !== 'routePaths') throw new Error('paths second')
    const [right, left, slight] = paths.maneuvers.map(([, , , , raw]) => laneGuideOf(raw))
    expect(right?.lanes.map((lane) => lane.lit)).toEqual([false, true, true])
    expect(right?.way).toEqual([0, -1])
    // Lanes run left to right facing north: x grows to the right.
    expect(right?.lanes.map((lane) => lane.at[0] - 1000)).toEqual([-3.5, 0, 3.5])
    expect(left?.way).toEqual([1, 0])
    // Facing east, the right is south (z grows).
    expect(left?.lanes[0].at[1]).toBeLessThan(left?.lanes[2].at[1] ?? 0)
    expect(slight).toBeNull()
  })

  it('slows for the corners and sways round the limit elsewhere', () => {
    expect(demoSpeed(500, 0) * 3.6).toBeCloseTo(26, 0)
    const cruising = [0, 10, 20, 30].map((seconds) => demoSpeed(250, seconds) * 3.6)
    expect(Math.min(...cruising)).toBeGreaterThan(40)
    expect(Math.max(...cruising)).toBeGreaterThan(54)
  })
})

describe('the demo truck and driver', () => {
  it('counts the rest down, overdue with &tired', () => {
    expect(demoCondition(0, 0, { tired: false, damaged: false }).nextRestStop).toBe(320)
    expect(demoCondition(30, 0, { tired: false, damaged: false }).nextRestStop).toBe(290)
    expect(demoCondition(70, 0, { tired: true, damaged: false }).nextRestStop).toBe(-20)
  })
  it('wears a little, and damages the cargo at each bump', () => {
    const start = demoCondition(0, 0, { tired: false, damaged: false })
    const later = demoCondition(120, 1, { tired: false, damaged: false })
    expect(later.wearEngine!).toBeGreaterThan(start.wearEngine!)
    expect(start.trailerCargoDamage).toBe(0)
    expect(later.trailerCargoDamage).toBeCloseTo(DEMO_BUMP)
    expect(demoCondition(0, 0, { tired: false, damaged: true }).wearEngine).toBeGreaterThan(0.3)
  })
  it('bumps at a corner of the drive', () => {
    expect(demoBumpAt()).toBeGreaterThan(0)
    expect(demoBumpAt()).toBeLessThan(demoLength(demoNodes()))
  })
})

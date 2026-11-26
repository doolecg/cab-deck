import type { HostMessage, JobInfo, Telemetry } from '../shared/host'

/**
 * The phone page's demo drive (`phone.html?demo`): a short drive through a few turns, as the host would send it, to
 * look at the page without a PC or a game. Pure: where the truck is `along` metres into the drive, and the messages
 * that say so; demo.ts plays it.
 *
 * The drive is in the game's metres (x east, z south) from `origin`: the development map's centre when there is one,
 * so it runs on that map's ground (not on its roads), else the world's middle.
 */

type Point = [x: number, z: number]

/** The drive's corners, from where it starts (north is -z). */
const CORNERS: Point[] = [
  [0, 0],
  [0, -500],
  [400, -500],
  [400, -800],
  [612, -1012],
  [612, -1312],
]

/** The turns at the corners between (by corner), as the host's `routePaths` says them. */
const TURNS: Record<number, [turn: string, angle: number]> = {
  1: ['right', 90],
  2: ['left', -90],
  3: ['slight-right', 45],
}

/**
 * The lanes before the first two turns (by corner), as the host sends a lane guide: the arrows' bits, left to
 * right as the driver faces the way in, and which lanes the route can use. Neither turn has every lane lit, so
 * the lane strip shows on the demo's card.
 */
const LANES: Record<number, { arrows: number[]; lit: boolean[] }> = {
  1: { arrows: [8, 40, 32], lit: [false, true, true] },
  2: { arrows: [2, 10, 8], lit: [true, true, false] },
}

/** Lane spacing across the road, m. */
const LANE_WIDTH = 3.5

/** A node every this many metres along the drive, as the game's route has them along a road. */
const NODE_EVERY = 25

/** The limit along the drive, m/s (50 km/h), and the speeds driven, km/h. */
const LIMIT = 50 / 3.6
const CRUISE_KMH = 51
const SWAY_KMH = 8
const CORNER_KMH = 26
/** How far either side of a corner the truck slows for it, m. */
const CORNER_SLOW = 45

export interface DemoNode {
  at: Point
  forward: Point
  /** Metres into the drive. */
  along: number
}

function unit([x, z]: Point): Point {
  const length = Math.hypot(x, z) || 1
  return [x / length, z / length]
}

/** The drive's map nodes: one at each corner and every `NODE_EVERY` metres between. */
export function demoNodes(origin: Point = [0, 0]): DemoNode[] {
  const nodes: DemoNode[] = []
  let along = 0
  for (let i = 0; i < CORNERS.length - 1; i++) {
    const [from, to] = [CORNERS[i], CORNERS[i + 1]]
    const length = Math.hypot(to[0] - from[0], to[1] - from[1])
    const direction = unit([to[0] - from[0], to[1] - from[1]])
    const steps = Math.max(1, Math.round(length / NODE_EVERY))
    for (let step = 0; step < steps; step++) {
      const t = step / steps
      let forward = direction
      if (step === 0 && i > 0) {
        // At a corner, the road's direction halfway round it.
        const before = unit([from[0] - CORNERS[i - 1][0], from[1] - CORNERS[i - 1][1]])
        forward = unit([before[0] + direction[0], before[1] + direction[1]])
      }
      nodes.push({
        at: [origin[0] + from[0] + (to[0] - from[0]) * t, origin[1] + from[1] + (to[1] - from[1]) * t],
        forward,
        along: along + length * t,
      })
    }
    along += length
  }
  const last = CORNERS.length - 1
  const end = CORNERS[last]
  nodes.push({
    at: [origin[0] + end[0], origin[1] + end[1]],
    forward: unit([end[0] - CORNERS[last - 1][0], end[1] - CORNERS[last - 1][1]]),
    along,
  })
  return nodes
}

/** The drive's length, m. */
export function demoLength(nodes: readonly DemoNode[]): number {
  return nodes.at(-1)?.along ?? 0
}

/** Where the truck is `along` metres into the drive, and which way it faces (a compass bearing, degrees). */
export function demoPlace(nodes: readonly DemoNode[], along: number): { at: Point; bearing: number; next: number } {
  const index = nodes.findIndex((node) => node.along > along)
  // The node ahead of the truck (the last one once it's there), never the first: the truck starts on it.
  const ahead = index < 0 ? nodes.length - 1 : Math.max(1, index)
  const [a, b] = [nodes[ahead - 1], nodes[ahead]]
  const span = b.along - a.along || 1
  const t = Math.min(1, Math.max(0, (along - a.along) / span))
  const at: Point = [a.at[0] + (b.at[0] - a.at[0]) * t, a.at[1] + (b.at[1] - a.at[1]) * t]
  const [dx, dz] = unit([b.at[0] - a.at[0], b.at[1] - a.at[1]])
  const bearing = ((((Math.atan2(dx, -dz) * 180) / Math.PI) % 360) + 360) % 360
  return { at, bearing, next: ahead }
}

/** The corners' distances into the drive. */
function cornerAlongs(): number[] {
  const alongs = [0]
  for (let i = 1; i < CORNERS.length; i++) {
    const [from, to] = [CORNERS[i - 1], CORNERS[i]]
    alongs.push(alongs[i - 1] + Math.hypot(to[0] - from[0], to[1] - from[1]))
  }
  return alongs
}

/** The speed the truck drives at `along` metres in, `seconds` into the drive, m/s: slower round the corners, and
 * swaying round the limit elsewhere (over it by more than a little now and then: the bubble turns red). */
export function demoSpeed(along: number, seconds: number): number {
  const corners = cornerAlongs().slice(1, -1)
  const near = Math.min(...corners.map((corner) => Math.abs(corner - along)))
  const cruise = CRUISE_KMH + SWAY_KMH * Math.sin(seconds / 7)
  const kmh = near < CORNER_SLOW ? CORNER_KMH + ((cruise - CORNER_KMH) * near) / CORNER_SLOW : cruise
  return kmh / 3.6
}

/** The day's time the drive starts at, game minutes (a Thursday): 14:14, or 22:41 at night. */
export function demoStartTime(night: boolean): number {
  return 3 * 1440 + (night ? 22 * 60 + 41 : 14 * 60 + 14)
}

/** The lane guide at a corner, as the host's wire format says it (null where the corner has none): the lanes
 * start across the road at the corner, the way in being the drive's direction there. */
function demoLaneGuide(corner: number, nodes: readonly DemoNode[], cornerNodes: readonly number[]): unknown {
  const lanes = LANES[corner]
  if (!lanes) return null
  const [from, to] = [CORNERS[corner - 1], CORNERS[corner]]
  const way = unit([to[0] - from[0], to[1] - from[1]])
  const right: Point = [-way[1], way[0]]
  const { at } = nodes[cornerNodes[corner]]
  const count = lanes.arrows.length
  const round = (value: number) => Math.round(value * 100) / 100
  return {
    arrows: lanes.arrows,
    at: lanes.arrows.map((_, i) => {
      const across = (i - (count - 1) / 2) * LANE_WIDTH
      return [round(at[0] + right[0] * across), round(at[1] + right[1] * across)]
    }),
    lit: lanes.lit,
    way: [round(way[0]), round(way[1])],
  }
}

/** The route the host would send for the drive (`route`, then `routePaths` with its turns). */
export function demoRouteMessages(id: number, nodes: readonly DemoNode[]): HostMessage[] {
  const length = demoLength(nodes)
  const cornerNodes = cornerAlongs().map((along) => nodes.findIndex((node) => Math.abs(node.along - along) < 0.01))
  const maneuvers: [number, string, number, number | null, unknown][] = Object.entries(TURNS).map(
    ([corner, [turn, angle]]) => [
      cornerNodes[Number(corner)],
      turn,
      angle,
      null,
      demoLaneGuide(Number(corner), nodes, cornerNodes),
    ],
  )
  return [
    {
      type: 'route',
      id,
      nodes: nodes.map((node) => [node.at[0], node.at[1], node.forward[0], node.forward[1], length - node.along, 0]),
    },
    { type: 'routePaths', id, paths: [], maneuvers, shifts: [], signals: [] },
    { type: 'routeStops', id, stops: [] },
  ]
}

/** The job on the demo drive. */
export function demoJob(startTime: number, late = false): JobInfo {
  return {
    active: true,
    cargoLoaded: true,
    special: false,
    cargo: 'Cheese',
    cargoMass: 18_000,
    sourceCity: 'Liège',
    sourceCompany: 'Fattoria Felice',
    destinationCity: 'Bruxelles',
    destinationCompany: 'Tradeaux',
    // `&late`: due before the truck can get there.
    deliveryTime: startTime + (late ? 20 : 116),
    plannedDistanceKm: 2,
    income: 4210,
  }
}

/** The demo truck's tank, litres, and the share of it the game's low-fuel light comes on below. */
export const DEMO_TANK = 600
export const DEMO_FUEL_WARNING = 0.15
/** How the tank runs down across one drive (shares of it, start to end): sped up, so the gauge is seen to move;
 * `&lowfuel` from amber into red. */
const FUEL_RUN: Record<'normal' | 'low', [number, number]> = { normal: [0.64, 0.3], low: [0.24, 0.06] }
/** Litres a km, for the range. */
const USE_PER_KM = 0.37

/** The fuel `share` (0..1) of the way through the drive: litres in the tank, and the range it gives, km. */
export function demoFuel(share: number, low: boolean): { fuel: number; fuelRange: number } {
  const [from, to] = FUEL_RUN[low ? 'low' : 'normal']
  const fuel = DEMO_TANK * (from + (to - from) * Math.min(1, Math.max(0, share)))
  return { fuel, fuelRange: fuel / USE_PER_KM }
}

/** The telemetry `along` metres into the drive, at `speed` m/s, at game time `gameTime`. */
export function demoTelemetry(
  nodes: readonly DemoNode[],
  along: number,
  speed: number,
  gameTime: number,
  night: boolean,
  low = false,
): Telemetry {
  const { at, bearing } = demoPlace(nodes, along)
  const left = Math.max(0, demoLength(nodes) - along)
  return {
    x: at[0],
    y: 0,
    z: at[1],
    heading: (((1 - bearing / 360) % 1) + 1) % 1,
    pitch: 0,
    roll: 0,
    speed,
    engineRpm: 1200,
    gear: 8,
    displayedGear: 8,
    cruiseControlSpeed: 0,
    ...demoFuel(along / (demoLength(nodes) || 1), low),
    navigationDistance: left,
    // The game's clock runs faster than the drive: a few game minutes for the whole of it.
    navigationTime: left * 1.4,
    navigationSpeedLimit: LIMIT,
    gameTime: Math.floor(gameTime),
    multiplayerTimeOffset: 0,
    localScale: 19,
    dashboardBacklight: night ? 1 : 0,
    electricEnabled: true,
    engineEnabled: true,
    parkingBrake: false,
    lowBeam: night,
    highBeam: false,
    leftBlinker: false,
    rightBlinker: false,
    paused: false,
  }
}

/** How the demo truck and its driver stand (`&tired`: little rest left, then overdue; `&damaged`: a worn truck and
 * a knocked-about load). */
export interface DemoCondition {
  tired: boolean
  damaged: boolean
}

/** Rest left as the drive starts, in-game minutes: most of a day, or (`&tired`) under the hour, overdue soon after. */
const REST_START = { normal: 5 * 60 + 20, tired: 50 }
/** The truck's wear as the drive starts (`&damaged`: the engine worn into the red), and how much a game hour adds. */
const WEAR_START = {
  normal: { wearEngine: 0.04, wearTransmission: 0.03, wearCabin: 0.01, wearChassis: 0.02, wearWheels: 0.05 },
  damaged: { wearEngine: 0.31, wearTransmission: 0.12, wearCabin: 0.05, wearChassis: 0.18, wearWheels: 0.22 },
}
const WEAR_PER_HOUR = 0.01
/** The cargo's damage as the drive starts, and what each bump adds (a corner taken too fast). */
const DAMAGE_START = { normal: 0, damaged: 0.09 }
export const DEMO_BUMP = 0.025

/** The rest, wear and damage telemetry `minutes` in-game minutes into the demo, after `bumps` bumps. */
export function demoCondition(
  minutes: number,
  bumps: number,
  condition: DemoCondition,
): Pick<
  Telemetry,
  | 'nextRestStop'
  | 'restKnown'
  | 'wearEngine'
  | 'wearTransmission'
  | 'wearCabin'
  | 'wearChassis'
  | 'wearWheels'
  | 'trailerWearChassis'
  | 'trailerWearWheels'
  | 'trailerCargoDamage'
> {
  const worn = (minutes / 60) * WEAR_PER_HOUR
  const wear = WEAR_START[condition.damaged ? 'damaged' : 'normal']
  const add = (start: number) => Math.min(1, start + worn)
  return {
    nextRestStop: Math.round(REST_START[condition.tired ? 'tired' : 'normal'] - minutes),
    restKnown: true,
    wearEngine: add(wear.wearEngine),
    wearTransmission: add(wear.wearTransmission),
    wearCabin: add(wear.wearCabin),
    wearChassis: add(wear.wearChassis),
    wearWheels: add(wear.wearWheels),
    trailerWearChassis: add(condition.damaged ? 0.14 : 0.06),
    trailerWearWheels: add(condition.damaged ? 0.1 : 0.03),
    trailerCargoDamage: Math.min(1, DAMAGE_START[condition.damaged ? 'damaged' : 'normal'] + bumps * DEMO_BUMP),
  }
}

/** The corner the truck bumps its load at, each time round (the second turn), metres into the drive. */
export function demoBumpAt(): number {
  return cornerAlongs()[2]
}

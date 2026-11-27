import type { Appearance } from '../state/appearance'
import type { MapColours } from './mapLookTypes'
import type { RoadClass } from './style'

/** What the map is painted in: the colours, the appearance (day or night), and whether the drive look quiets the
 * ground (the clean look: less to read between the route and the edge). */
export interface MapPaint {
  appearance: Appearance
  colours: MapColours
  quiet: boolean
}

/** One key per distinct paint, to tell a map that needs restyling. */
export const paintKey = (p: MapPaint): string => `${p.colours}-${p.appearance}${p.quiet ? '-quiet' : ''}`

/** A bare appearance is the road colours, not quiet: what callers without a choice have. */
export const toPaint = (x: Appearance | MapPaint): MapPaint =>
  typeof x === 'string' ? { appearance: x, colours: 'road', quiet: false } : x

export interface Palette {
  ground: string
  /** Sea, lakes and rivers: ground the game paints with water. */
  water: string
  /** Map area colours by the game's index. */
  areas: [string, string, string, string]
  /** A service area's ground, so the place reads against the land from the driving zooms. */
  service: string
  /** The raised buildings' colour, set under the flat ones' (`areas[2]`) so that, lit by BUILDING_LIGHT, their
   * roofs show as the flat ones are (measured in the cab: lit roofs come out about 7 steps brighter). */
  buildings: string
  roads: Record<RoadClass, { fill: string; casing: string }>
  /** The roads further out, if they differ (Apple's dark map: light lines out to ROAD_NEAR_ZOOMS, dark bands
   * closer in), eased into `roads` between those zooms. */
  roadsFar?: Record<RoadClass, { fill: string; casing: string }>
  /** A soft shadow under the roads, lifting them off the ground (white roads on pale ground vanish on the
   * truck's screen without it). */
  roadShadow: string
  /** The edge of a road passing over another: what tells a bridge from the road under it, which has its colour. */
  bridgeEdge: string
  /** Roads in a tunnel (the tiles' `tunnel`): a faint band a shade off the ground, as Apple's, with no edge or
   * shadow (sampled from the owner's screenshot of Apple Maps, 2026-10-22). */
  tunnel: string
  /** A tunnel further out, if it differs, eased in with `roadsFar`: the far roads are lines lighter than the ground, and
   * one going to a shade off the ground would look cut. */
  tunnelFar?: string
  /** The GPS route over the roads, and its edge. */
  route: { fill: string; casing: string }
  /** The route's every other leg (between the player's stops), a step off the route's own colour: an indigo of about its
   * lightness, so the two keep the same contrast with the ground, and the edge. */
  routeAlt: { fill: string; casing: string }
  /** The route already driven, behind the truck, and its edge (docs/cabdeck-map-look.html: "The part you've already
   * driven turns grey behind the truck"): a quiet grey, under the route ahead. */
  driven: { fill: string; casing: string }
  /** A route offered but not picked (Directions), and its edge. */
  offered: { fill: string; casing: string }
}

const CLASSIC: Record<Appearance, Palette> = {
  // Apple's light map (sampled from the owner's screenshots of it, 2026-10-22): cream ground, its buildings a
  // little greyer, sky-blue water, green parks; the streets white at every zoom, with no edge (a
  // sokak, a cadde, in Ankara's suburbs and its old town alike); motorways and national roads (Ankara Cd., the
  // D.750) grey. The game's paved and light map areas (a service area's car park, a filling station's
  // forecourt, a company's yard) Apple's grey for such ground (#eae9e3, by Ankara's lake), darker than the
  // white roads through them: near white, they hid those roads (a service area's slip roads, which showed
  // when paved was #d6d1c6 on #e6e2d9).
  light: {
    ground: '#f4f1eb',
    water: '#8fdaf8',
    areas: ['#eae9e3', '#eae9e3', '#e9e9e2', '#bee89c'],
    service: '#e0ded6',
    buildings: '#e2e2db',
    roads: {
      rail: { fill: '#c4c2bb', casing: '#c4c2bb' },
      minor: { fill: '#ffffff', casing: '#ebe8e2' },
      local: { fill: '#ffffff', casing: '#ebe8e2' },
      trunk: { fill: '#b3b5b9', casing: '#aeb0b4' },
      motorway: { fill: '#b3b5b9', casing: '#aeb0b4' },
    },
    // The soft shadow under the roads kept (owner 2026-10-22: white roads on the pale ground hard to see
    // without it), as it was before Apple's colours.
    roadShadow: 'rgb(50 42 25 / 0.42)',
    bridgeEdge: '#aeb0b4',
    tunnel: '#e0dbcd',
    route: { fill: '#1fc9a6', casing: '#0f9479' },
    routeAlt: { fill: '#1ba6d6', casing: '#0e76a0' },
    // The map look's grey (#b9bec8 / #9aa0ab) a step darker: that one all but vanished on the grey motorways
    // (#b3b5b9) here, where the edge alone told it from them.
    driven: { fill: '#a4abb8', casing: '#7d8594' },
    offered: { fill: '#a6e6d8', casing: '#79c4b4' },
  },
  // Apple's dark map (sampled from the owner's screenshots of it, 2026-10-22): slate-blue ground, its
  // buildings a lighter slate, deep blue water, teal parks; the roads light lines further out and dark
  // bands closer in, darker than the ground, with no shadow.
  dark: {
    ground: '#374d64',
    water: '#1b3479',
    areas: ['#33465c', '#3b5169', '#4d6785', '#005d5b'],
    service: '#2f3e52',
    buildings: '#455f7d',
    roads: {
      rail: { fill: '#56667e', casing: '#56667e' },
      minor: { fill: '#2e343f', casing: '#29303a' },
      local: { fill: '#2e343f', casing: '#29303a' },
      trunk: { fill: '#2e343f', casing: '#29303a' },
      motorway: { fill: '#2e343f', casing: '#29303a' },
    },
    roadsFar: {
      rail: { fill: '#56667e', casing: '#56667e' },
      minor: { fill: '#56667e', casing: '#334459' },
      local: { fill: '#63738b', casing: '#334459' },
      trunk: { fill: '#6d7e97', casing: '#334459' },
      motorway: { fill: '#7888a2', casing: '#334459' },
    },
    roadShadow: 'rgb(0 0 0 / 0)',
    bridgeEdge: '#56667e',
    tunnel: '#334457',
    tunnelFar: '#56667e',
    route: { fill: '#3fe0bf', casing: '#0b3f36' },
    routeAlt: { fill: '#3cbff0', casing: '#16607f' },
    // The map look's night grey (#56627a / #3c465a), its edge a step darker to stand off the slate ground.
    driven: { fill: '#5d6980', casing: '#2f3848' },
    // Lighter than the ground (the old dark grey-blue vanished into the slate).
    offered: { fill: '#6fb8a9', casing: '#3b7a6d' },
  },
}

// Road: a plain road map: the class of a road tells by its colour (white streets, yellow trunks, orange motorways by
// day; lit lines on a dark blue night map), the route in a strong teal (owner 2026-11-27).
const ROAD: Record<Appearance, Palette> = {
  light: {
    ground: '#f2f2ee',
    water: '#a7d3f0',
    areas: ['#e8e8e2', '#e8e8e2', '#e3e3dc', '#c8e6bc'],
    service: '#e4e4dd',
    buildings: '#dcdcd5',
    roads: {
      rail: { fill: '#c4c2bb', casing: '#c4c2bb' },
      minor: { fill: '#ffffff', casing: '#d9d9d2' },
      local: { fill: '#ffffff', casing: '#cfcfc7' },
      trunk: { fill: '#ffe6a1', casing: '#e6c266' },
      motorway: { fill: '#ffc65c', casing: '#dc9a2a' },
    },
    roadShadow: 'rgb(50 42 25 / 0.42)',
    bridgeEdge: '#b9b9b1',
    tunnel: '#e4e2d8',
    route: { fill: '#14b896', casing: '#0b8269' },
    routeAlt: { fill: '#0e96c8', casing: '#0a6a8f' },
    driven: { fill: '#b9bec8', casing: '#9aa0ab' },
    offered: { fill: '#9fe0d2', casing: '#79c4b4' },
  },
  dark: {
    ground: '#1b2332',
    water: '#0e2849',
    areas: ['#202a3b', '#222c3e', '#253049', '#1b3833'],
    service: '#202a3a',
    buildings: '#212b42',
    roads: {
      rail: { fill: '#3a465c', casing: '#3a465c' },
      minor: { fill: '#2c3649', casing: '#222b3b' },
      local: { fill: '#334058', casing: '#222b3b' },
      trunk: { fill: '#6b5a2f', casing: '#4a3e20' },
      motorway: { fill: '#9a7430', casing: '#5e4720' },
    },
    roadShadow: 'rgb(0 0 0 / 0.35)',
    bridgeEdge: '#141b27',
    tunnel: '#232c3d',
    // The edge lighter than the fill: it reads as the route's glow on the dark ground.
    route: { fill: '#3fe0bf', casing: '#a9f3e3' },
    routeAlt: { fill: '#45c6f2', casing: '#b4e9fb' },
    driven: { fill: '#56627a', casing: '#3c465a' },
    offered: { fill: '#3f7d72', casing: '#2b5850' },
  },
}

const PALETTES: Record<MapColours, Record<Appearance, Palette>> = { road: ROAD, classic: CLASSIC }

const hex = (colour: string): [number, number, number] =>
  [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)) as [number, number, number]

/** `colour` 60% of the way to `ground`. */
function towardsGround(colour: string, ground: string): string {
  const [from, to] = [hex(colour), hex(ground)]
  const part = (i: number) =>
    Math.round(from[i] + (to[i] - from[i]) * 0.6)
      .toString(16)
      .padStart(2, '0')
  return `#${part(0)}${part(1)}${part(2)}`
}

/** The clean look: the first three area colours (not the green) and the service ground drawn most of the way to the
 * ground, and the minor and local roads' casings as their fills. Nothing else changes. */
export function quieted(palette: Palette): Palette {
  const flat = (road: { fill: string; casing: string }) => ({ fill: road.fill, casing: road.fill })
  return {
    ...palette,
    areas: [
      towardsGround(palette.areas[0], palette.ground),
      towardsGround(palette.areas[1], palette.ground),
      towardsGround(palette.areas[2], palette.ground),
      palette.areas[3],
    ],
    service: towardsGround(palette.service, palette.ground),
    roads: { ...palette.roads, minor: flat(palette.roads.minor), local: flat(palette.roads.local) },
    ...(palette.roadsFar
      ? { roadsFar: { ...palette.roadsFar, minor: flat(palette.roadsFar.minor), local: flat(palette.roadsFar.local) } }
      : {}),
  }
}

export function paletteOf(paint: MapPaint): Palette {
  const palette = PALETTES[paint.colours][paint.appearance]
  return paint.quiet ? quieted(palette) : palette
}

import type {
  DataDrivenPropertyValueSpecification,
  ExpressionSpecification,
  GeoJSONSourceSpecification,
  LayerSpecification,
  LightSpecification,
  StyleSpecification,
} from 'maplibre-gl'
import type { Appearance } from '../state/appearance'
import type { MapData } from './mapData'
import { type MapPaint, paletteOf, type Palette, toPaint } from './palettes'
import { CHEVRON_ICON, LANE_ARROW_PREFIX, SIGNAL_ICON, TURN_HEAD_ICON } from './markIcons'
import { NO_ENTRY_ICON, PLACE_ICON_PREFIX, PLACE_ICON_SIZE, type PlaceKind, SHADOW_ROOM } from './placeIcons'
import { pixelsPerMetre } from './projection'

/**
 * The map's look, in the spirit of Apple Maps: calm ground, white streets with faint casings, fast roads in
 * a heavier grey (Apple's own, sampled from its light and dark maps: neutral grey by day, lavender-grey by
 * night), green only where the game says green. No yellow: ETS2 players read yellow roads as explored ones.
 * Blue is kept for the route and the puck: the route (the game's GPS route, route.ts) over the roads.
 *
 * Data (vector tiles from crates/mapdata, area.rs), in five layers: `sea`, the whole area under
 * everything (the page draws the sea on beyond it, as the game's world lies in the sea: `beyond`; or, where the
 * map has the game's picture of its world, the sea beyond the picture and the picture's own sea: `world-sea`); `land`
 * polygons over it (everything the sea doesn't cover); `water` polygons, painted by the game; `area` polygons with `color` (0 paved, 1 light, 2 dark, 3 green)
 * and `over`; `road` lines with `class` and `width` in metres. Labels are drawn by the page (MapLabels), in
 * Cab Deck's own type.
 */

export const MAP_SOURCE = 'cabdeck-map'
/** The surfaces' tiles (crates/mapdata surface): the roads as they are, from where they're wide enough to see. */
export const SURFACE_SOURCE = 'cabdeck-surface'
/** The zooms the surfaces' tiles have: further in they're overzoomed. Further out than the last only water in models
 * goes on: the road lines take over from SURFACE_ROADS_ZOOM. */
const SURFACE_MIN_ZOOM = 13
const SURFACE_MAX_ZOOM = 15
/** The zoom the roads' surfaces take over: further out their lines, by class as Apple's, read better than true widths. */
const SURFACE_ROADS_ZOOM = SURFACE_MAX_ZOOM
/** Over how many zooms the lines, a little wider, fade out over the surfaces. */
const LINES_FADE = 0.5
/** The zoom the flat buildings come in. */
const NEAR_ZOOM = 17.75
/** Over how many zooms they come in. */
const NEAR_FADE = 0.3
/** The raised buildings' layer (`building` in the tiles: crates/mapdata buildings.rs). */
export const BUILDING_LAYER = 'building'
/** The same outlines flat, those standing on the ground, while 3D buildings are off. */
export const BUILDING_FLAT_LAYER = 'building-flat'
/**
 * The light on the raised buildings: MapLibre's own direction, at 0.15 of full strength. At its default (0.5)
 * the walls came out near black (#656563 under #e9eae3 roofs, measured in the cab); at 0.15 they're a few steps
 * darker than the roofs (#cdcdc7 and #babab5 under #e9e9e2), as Apple's are.
 */
export const BUILDING_LIGHT_STRENGTH = 0.15
/** Where the light comes from: distance, azimuth and polar angle, degrees (MapLibre's `position`). */
export const BUILDING_LIGHT_SPHERE: [number, number, number] = [1.15, 210, 30]
const BUILDING_LIGHT: LightSpecification = {
  anchor: 'viewport',
  color: '#ffffff',
  intensity: BUILDING_LIGHT_STRENGTH,
  position: BUILDING_LIGHT_SPHERE,
}
/** The zoom the buildings rise from, fully there a zoom later. */
const BUILDING_ZOOM = 15
export const BUILDING_RISE_ZOOMS = [BUILDING_ZOOM, BUILDING_ZOOM + 1] as const
/** The sea beyond the exported area, drawn by the page (no tiles needed for open sea all round). */
const BEYOND_SOURCE = 'cabdeck-beyond'
/** The game's picture of its world (`MapData.world`): its sea, over the page's ground and the sea beyond the picture,
 * under the tiles. */
const WORLD_SOURCE = 'cabdeck-world'
/** How far the sea beyond reaches, degrees: well past what the map shows from its widest zoom. */
const BEYOND_REACH = 20

/**
 * The sea beyond the area: a frame from `BEYOND_REACH` out to the area's `bounds` (or the game's picture of its
 * world's, which draws its own sea), overlapping the tiles' own sea (which reaches half a grid cell further), so
 * the two meet without a seam. What hasn't loaded yet within it shows as the page's ground: land, not sea.
 */
function beyondArea([west, south, east, north]: [number, number, number, number]): GeoJSONSourceSpecification['data'] {
  const [w, s, e, n] = [west - BEYOND_REACH, south - BEYOND_REACH, east + BEYOND_REACH, north + BEYOND_REACH]
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      // The outer ring counter-clockwise and the hole clockwise (GeoJSON's rule, which MapLibre follows).
      coordinates: [
        [
          [w, s],
          [e, s],
          [e, n],
          [w, n],
          [w, s],
        ],
        [
          [west, south],
          [west, north],
          [east, north],
          [east, south],
          [west, south],
        ],
      ],
    },
  }
}

/** Road classes, quietest first: later ones draw on top. */
export const ROAD_CLASSES = ['rail', 'minor', 'local', 'trunk', 'motorway'] as const
export type RoadClass = (typeof ROAD_CLASSES)[number]

export function groundColor(paint: Appearance | MapPaint): string {
  return paletteOf(toPaint(paint)).ground
}

/** The route's lowest layer and the one over it: the roads drawn at their real heights (raisedRoads.ts) go under the
 * route, the route on them over it. */
export const ROUTE_LOWEST_LAYER = 'route-driven-casing'
export const OVER_ROUTE_LAYER = 'offered-casing'

type Rgb = [number, number, number]

function rgb(hex: string): Rgb {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as Rgb
}

/** The route's width at `zoom`, pixels, as its layers have it. */
export function routeWidth(zoom: number): number {
  const after = ROUTE_WIDTHS.findIndex(([from]) => from > zoom)
  if (after <= 0) return (after === 0 ? ROUTE_WIDTHS[0] : ROUTE_WIDTHS[ROUTE_WIDTHS.length - 1])[1]
  const [[z0, w0], [z1, w1]] = [ROUTE_WIDTHS[after - 1], ROUTE_WIDTHS[after]]
  return w0 + ((w1 - w0) * (2 ** (zoom - z0) - 1)) / (2 ** (z1 - z0) - 1)
}

/** The route's colours, as `routeWidth`; with `driven`, the part behind the truck's. */
export function routeColours(paint: Appearance | MapPaint, driven = false): { fill: Rgb; casing: Rgb } {
  const { route, driven: behind } = paletteOf(toPaint(paint))
  const colours = driven ? behind : route
  return { fill: rgb(colours.fill), casing: rgb(colours.casing) }
}

/** The colours of the roads at their real heights at `zoom`, as the flat map's: by their kinds in the files (crates/mapdata
 * surface/raised.rs), the water back under them, how far past them that goes (pixels: over the edge and the shadow the flat map
 * gives a road), and their sides. */
/** The raised buildings' colour (buildingMeshes.ts: in their real shapes). */
export function buildingColour(paint: Appearance | MapPaint): Rgb {
  return rgb(paletteOf(toPaint(paint)).buildings)
}

/** The flat buildings' colour (the game's dark map areas, as the flat buildings close by: `surface-building`), for the
 * real shapes lying flat while 3D buildings are off (buildingMeshes.ts). */
export function flatBuildingColour(paint: Appearance | MapPaint): Rgb {
  return rgb(paletteOf(toPaint(paint)).areas[2])
}

export function raisedColours(
  paint: Appearance | MapPaint,
  zoom: number,
): { kinds: Rgb[]; water: Rgb; past: number; side: Rgb } {
  const { appearance } = toPaint(paint)
  const palette = paletteOf(toPaint(paint))
  const t = Math.min(Math.max((zoom - ROAD_NEAR_ZOOMS[0]) / (ROAD_NEAR_ZOOMS[1] - ROAD_NEAR_ZOOMS[0]), 0), 1)
  const road = (roadClass: DrawnClass): Rgb => {
    const near = rgb(palette.roads[roadClass].fill)
    const far = palette.roadsFar ? rgb(palette.roadsFar[roadClass].fill) : near
    return near.map((part, i) => far[i] + (part - far[i]) * t) as Rgb
  }
  return {
    kinds: [road('minor'), road('local'), road('trunk'), road('motorway'), rgb(palette.roads.rail.fill)],
    water: rgb(palette.water),
    past: appearance === 'light' ? 7 : 2.5,
    side: rgb(palette.bridgeEdge),
  }
}

type DrawnClass = Exclude<RoadClass, 'rail'>

/** Where a palette's far roads (`roadsFar`) turn into its near ones: Apple's dark map has light lines at
 * zoom 14.8 and dark bands from 16.4 (measured on the owner's screenshots by their spans). */
const ROAD_NEAR_ZOOMS = [15, 16] as const

/** A road class's fill or edge colour: the near one, eased in from the far one where the palette has it; with
 * `tunnels`, the palette's tunnel colour in a tunnel instead (a far line's edge stays). The tunnel's choice goes inside
 * the zoom's: a zoom curve may only be an expression's outermost (wrapped in the tunnel's `case`, the dark palette's
 * style failed whole, and the cab drew no map). */
function roadColor(
  palette: Palette,
  roadClass: RoadClass,
  part: 'fill' | 'casing',
  tunnels = false,
): string | ExpressionSpecification {
  const near = palette.roads[roadClass][part]
  const far = palette.roadsFar?.[roadClass][part]
  const open = (color: string, tunnel: string): string | ExpressionSpecification =>
    tunnels ? ['case', IN_TUNNEL, tunnel, color] : color
  if (!far || far === near) return open(near, palette.tunnel)
  const farTunnel = part === 'casing' ? far : (palette.tunnelFar ?? palette.tunnel)
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    ROAD_NEAR_ZOOMS[0],
    open(far, farTunnel),
    ROAD_NEAR_ZOOMS[1],
    open(near, palette.tunnel),
  ]
}

/**
 * Road widths on screen, in pixels at each zoom, for a typical road of each class: like Apple's, by what
 * the road is rather than its true size, so the network reads at a glance (MapLibre interpolates between
 * zooms, exponentially like the scale).
 */
const CLASS_WIDTHS: Record<DrawnClass, [zoom: number, pixels: number][]> = {
  motorway: [
    [10, 2],
    [13, 3.5],
    [15, 7],
    [16, 10],
    [17, 14],
    [18, 20],
    [20, 48],
  ],
  trunk: [
    [10, 1.5],
    [13, 3],
    [15, 6],
    [16, 8.5],
    [17, 12],
    [18, 17],
    [20, 40],
  ],
  local: [
    [10, 0.5],
    [13, 1.5],
    [15, 4.5],
    [16, 7],
    [17, 10],
    [18, 14],
    [20, 34],
  ],
  minor: [
    [10, 0.25],
    [13, 0.75],
    [15, 3],
    [16, 5],
    [17, 7.5],
    [18, 11],
    [20, 26],
  ],
}

/** The true width (m) of the typical road each class's widths are for (crates/mapdata: RoadClass::typical_width,
 * the width roads drawn far out are given). */
const TYPICAL_WIDTH: Record<DrawnClass, number> = { motorway: 16, trunk: 12, local: 8, minor: 6 }

/**
 * A road's width on screen: its class's width, made wider or narrower for its lanes (a one-lane slip
 * road is slimmer than the motorway it leaves, gently: by the square root, and junctions' many-lane
 * middles only a little wider), but never thinner than its
 * true width once zoomed right in. Plus `extra` pixels (the casing's edge).
 */
function roadWidth(
  roadClass: DrawnClass,
  extra: number | ((zoom: number) => number),
): DataDrivenPropertyValueSpecification<number> {
  const extraAt = typeof extra === 'number' ? () => extra : extra
  const lanes: ExpressionSpecification = [
    'min',
    1.2,
    ['max', 0.55, ['sqrt', ['/', ['get', 'width'], TYPICAL_WIDTH[roadClass]]]],
  ]
  const stops = CLASS_WIDTHS[roadClass].flatMap(([zoom, pixels]) => [
    zoom,
    [
      '+',
      ['max', ['*', pixels, lanes], ['*', ['get', 'width'], pixelsPerMetre(zoom)]],
      extraAt(zoom),
    ] as ExpressionSpecification,
  ])
  return ['interpolate', ['exponential', 2], ['zoom'], ...stops] as ExpressionSpecification
}

/**
 * The buildings, raised to their height (a canopy as a roof over its lanes), in the colour the flat ones
 * already have, as Apple Maps does (owner 2026-10-22): the game's dark map areas. From BUILDING_ZOOM, faded
 * in over a zoom; their sides shaded by MapLibre's light. Under the route and everything above it.
 */
function buildingLayer(palette: Palette): LayerSpecification {
  return {
    layout: { visibility: 'visible' },
    id: BUILDING_LAYER,
    type: 'fill-extrusion',
    source: MAP_SOURCE,
    'source-layer': 'building',
    minzoom: BUILDING_ZOOM,
    paint: {
      'fill-extrusion-color': palette.buildings,
      'fill-extrusion-height': ['get', 'height'],
      'fill-extrusion-base': ['get', 'base'],
      'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], BUILDING_ZOOM, 0, BUILDING_ZOOM + 1, 1],
      'fill-extrusion-vertical-gradient': true,
    },
  }
}

/**
 * The raised outlines that stand on the ground (a structure set's hall), flat, while 3D buildings are off (liveMap.ts
 * showBuildings): in the flat buildings' colour, from where they'd rise. What's lifted off the ground (a filling
 * station's roof over its forecourt) isn't drawn flat, as the road under it is.
 */
function buildingFlatLayer(palette: Palette): LayerSpecification {
  return {
    id: BUILDING_FLAT_LAYER,
    type: 'fill',
    source: MAP_SOURCE,
    'source-layer': 'building',
    minzoom: BUILDING_ZOOM,
    filter: ['<=', ['get', 'base'], 0],
    layout: { visibility: 'none' },
    paint: {
      'fill-color': palette.areas[2],
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], BUILDING_ZOOM, 0, BUILDING_ZOOM + 1, 1],
    },
  }
}

/** A surface's road colour by its class (the tiles' `class`), as `roadColor` by zoom where the palette has far colours. */
function surfaceRoadColor(palette: Palette, part: 'fill' | 'casing'): string | ExpressionSpecification {
  const by = (roads: Palette['roads']): ExpressionSpecification => [
    'match',
    ['get', 'class'],
    'motorway',
    roads.motorway[part],
    'trunk',
    roads.trunk[part],
    'local',
    roads.local[part],
    roads.minor[part],
  ]
  if (!palette.roadsFar) return by(palette.roads)
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    ROAD_NEAR_ZOOMS[0],
    by(palette.roadsFar),
    ROAD_NEAR_ZOOMS[1],
    by(palette.roads),
  ]
}

/** Nothing of a road on the flat map once the road itself is drawn at its height (raisedRoads.ts). */
const GONE_WHEN_RAISED: ExpressionSpecification = ['case', ['boolean', ['feature-state', 'raised'], false], 0, 1]

/**
 * One level's surfaces: quiet ground; the roads' edges, then their fills over them, so roads and junction pieces join
 * with no seam. Above the ground a level has only what passes over something, and its edges are the tiles' own: a raised
 * stretch goes on as the same road where it's cut.
 */
function surfaceLayers(palette: Palette, level: number): LayerSpecification[] {
  const near: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'], NEAR_ZOOM - NEAR_FADE, 0, NEAR_ZOOM, 1]
  const here: ExpressionSpecification = ['==', ['coalesce', ['get', 'level'], 0], level]
  const kind = (name: string): ExpressionSpecification => ['all', here, ['==', ['get', 'kind'], name]]
  const suffix = level === 0 ? '' : `-${level}`
  const fill = (id: string, filter: ExpressionSpecification, paint: Record<string, unknown>, minzoom?: number) =>
    ({
      id: `${id}${suffix}`,
      type: 'fill',
      source: SURFACE_SOURCE,
      'source-layer': 'surface',
      filter,
      ...(minzoom === undefined ? {} : { minzoom }),
      paint,
    }) as LayerSpecification
  const road = kind('road')
  if (level > 0) {
    return [
      fill('surface-quiet', kind('quiet'), { 'fill-color': palette.areas[0], 'fill-opacity': GONE_WHEN_RAISED }),
      {
        id: `surface-edge${suffix}`,
        type: 'line',
        source: SURFACE_SOURCE,
        'source-layer': 'surface_edge',
        filter: here,
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: {
          'line-color': palette.bridgeEdge,
          'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 18, 4],
          'line-opacity': GONE_WHEN_RAISED,
        },
      },
      fill('surface-road', road, { 'fill-color': surfaceRoadColor(palette, 'fill'), 'fill-opacity': GONE_WHEN_RAISED }),
    ]
  }
  return [
    fill('surface-water', kind('water'), { 'fill-color': palette.water, 'fill-antialias': true }),
    fill('surface-quiet', kind('quiet'), { 'fill-color': palette.areas[0], 'fill-opacity': GONE_WHEN_RAISED }),
    {
      id: 'surface-service',
      type: 'fill',
      source: SURFACE_SOURCE,
      'source-layer': 'service',
      paint: { 'fill-color': palette.service },
    },
    fill(
      'surface-building',
      kind('building'),
      { 'fill-color': palette.areas[2], 'fill-opacity': near },
      NEAR_ZOOM - NEAR_FADE,
    ),
    fill('surface-rail', kind('rail'), { 'fill-color': palette.roads.rail.fill, 'fill-opacity': GONE_WHEN_RAISED }),
    fill('surface-tunnel', kind('tunnel'), {
      'fill-color': palette.tunnelFar
        ? [
            'interpolate',
            ['linear'],
            ['zoom'],
            ROAD_NEAR_ZOOMS[0],
            palette.tunnelFar,
            ROAD_NEAR_ZOOMS[1],
            palette.tunnel,
          ]
        : palette.tunnel,
    }),
    {
      id: 'surface-road-shadow',
      type: 'line',
      source: SURFACE_SOURCE,
      'source-layer': 'surface',
      filter: road,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': palette.roadShadow,
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 15, 3, 17, 7],
        'line-blur': ['interpolate', ['linear'], ['zoom'], 13, 0.5, 15, 2, 17, 5],
        'line-translate': [0, 2],
        'line-translate-anchor': 'viewport',
        'line-opacity': GONE_WHEN_RAISED,
      },
    },
    {
      id: 'surface-road-casing',
      type: 'line',
      source: SURFACE_SOURCE,
      'source-layer': 'surface',
      filter: road,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': surfaceRoadColor(palette, 'casing'), 'line-width': 2, 'line-opacity': GONE_WHEN_RAISED },
    },
    fill('surface-road', road, { 'fill-color': surfaceRoadColor(palette, 'fill'), 'fill-opacity': GONE_WHEN_RAISED }),
  ]
}

/** The game's map areas. Its paved and light ones are rough outlines of a yard or a service area, lawns and all: with
 * `surfaces` they go where the exact ones take over. */
function areaLayers(palette: Palette, over: boolean, surfaces: boolean): LayerSpecification[] {
  return palette.areas.map((color, index) => ({
    id: `area-${index}${over ? '-over' : ''}`,
    type: 'fill',
    source: MAP_SOURCE,
    'source-layer': 'area',
    filter: ['all', ['==', ['get', 'color'], index], ['==', ['get', 'over'], over]],
    ...(surfaces && index < 2 ? { maxzoom: SURFACE_ROADS_ZOOM + LINES_FADE } : {}),
    paint: {
      'fill-color': color,
      'fill-antialias': true,
      ...(surfaces && index < 2
        ? {
            'fill-opacity': [
              'interpolate',
              ['linear'],
              ['zoom'],
              SURFACE_ROADS_ZOOM,
              1,
              SURFACE_ROADS_ZOOM + LINES_FADE,
              0,
            ],
          }
        : {}),
    },
  })) as LayerSpecification[]
}

/**
 * The levels roads are drawn on, the ground first: a stretch of road over another (a bridge) is drawn a
 * level above it, shadow, edge and all (crates/mapdata area.rs road_levels: the tiles' `level`, none on the
 * ground).
 */
export const ROAD_LEVELS = 4

/** The roads: rail lines (under every road), and each level's roads (levelLayers), the ground's first. `surfaces`: on
 * a map with surfaces, which take over from them. */
function roadLayers(palette: Palette, surfaces: boolean): { rail: LayerSpecification; levels: LayerSpecification[][] } {
  const roads = ROAD_CLASSES.filter((c): c is DrawnClass => c !== 'rail')
  const rail: LayerSpecification = {
    id: 'road-rail',
    type: 'line',
    source: MAP_SOURCE,
    'source-layer': 'road',
    filter: ['==', ['get', 'class'], 'rail'],
    paint: { 'line-color': palette.roads.rail.fill, 'line-width': 1.5, 'line-dasharray': [3, 2] },
  }
  const levels = Array.from({ length: ROAD_LEVELS }, (_, level) => levelLayers(palette, roads, level, surfaces))
  return { rail, levels }
}

/** A road stretch in a tunnel (crates/mapdata area.rs mark_tunnels: the tiles' `tunnel`). */
const IN_TUNNEL: ExpressionSpecification = ['==', ['coalesce', ['get', 'tunnel'], false], true]

/** One level's roads: shadows, then edges (casings), then fills, each by class, quietest first. Its tunnels in
 * the palette's tunnel colour, edge and all, with no shadow, under the roads they run on from. With `surfaces`, faded out
 * over those from SURFACE_ROADS_ZOOM. */
function levelLayers(palette: Palette, roads: DrawnClass[], level: number, surfaces: boolean): LayerSpecification[] {
  const filter = (roadClass: RoadClass): ExpressionSpecification => [
    'all',
    ['==', ['get', 'class'], roadClass],
    ['==', ['coalesce', ['get', 'level'], 0], level],
  ]
  const color = (roadClass: RoadClass, part: 'fill' | 'casing') => roadColor(palette, roadClass, part, true)
  const fadeOut = surfaces ? [SURFACE_ROADS_ZOOM, 1, SURFACE_ROADS_ZOOM + LINES_FADE, 0] : []
  const faded = surfaces
    ? { 'line-opacity': ['interpolate', ['linear'], ['zoom'], ...fadeOut] as ExpressionSpecification }
    : {}
  const lines = surfaces ? { maxzoom: SURFACE_ROADS_ZOOM + LINES_FADE } : {}
  const suffix = level === 0 ? '' : `-${level}`
  // A raised stretch goes on as the same road on the ground below (or the level below): its edges and
  // shadow end square where it does, under its round end, rather than ringing round across that road.
  const cap = level === 0 ? 'round' : 'butt'
  // A soft shadow under each road, a touch below it (screen down), like the lift on Apple's roads.
  const shadows: LayerSpecification[] = roads.map((roadClass) => ({
    id: `road-${roadClass}-shadow${suffix}`,
    type: 'line',
    source: MAP_SOURCE,
    'source-layer': 'road',
    ...lines,
    filter: ['all', filter(roadClass), ['!', IN_TUNNEL]],
    layout: { 'line-cap': cap, 'line-join': 'round' },
    paint: {
      'line-color': palette.roadShadow,
      // Barely there zoomed out (a whole network of shadows turns to smudge), full from street level.
      'line-width': roadWidth(roadClass, (zoom) => Math.min(7, Math.max(0, (zoom - 11) * 1.75))),
      'line-blur': ['interpolate', ['linear'], ['zoom'], 11, 0.5, 15, 5],
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0, 12, 1, ...fadeOut],
      'line-translate': [0, 2],
      'line-translate-anchor': 'viewport',
    },
  }))
  // All of a level's casings below all its fills, so road pieces (and junction segments) join without seams.
  const casings: LayerSpecification[] = roads.map((roadClass) => ({
    id: `road-${roadClass}-casing${suffix}`,
    type: 'line',
    source: MAP_SOURCE,
    'source-layer': 'road',
    ...lines,
    filter: filter(roadClass),
    layout: { 'line-cap': cap, 'line-join': 'round', 'line-sort-key': ['case', IN_TUNNEL, 0, 1] },
    paint: {
      'line-color': color(roadClass, 'casing'),
      'line-width': roadWidth(roadClass, (zoom) => (zoom >= 18 ? 2 + (zoom - 17) * 0.75 : 2)),
      ...faded,
    },
  }))
  const fills: LayerSpecification[] = roads.map((roadClass) => ({
    id: `road-${roadClass}${suffix}`,
    type: 'line',
    source: MAP_SOURCE,
    'source-layer': 'road',
    ...lines,
    filter: filter(roadClass),
    layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['case', IN_TUNNEL, 0, 1] },
    paint: { 'line-color': color(roadClass, 'fill'), 'line-width': roadWidth(roadClass, 0), ...faded },
  }))
  return [...shadows, ...casings, ...fills]
}

/**
 * Places (placeIcons.ts), from street level, companies a step closer (there are many), ferry ports, train
 * terminals and border crossings from much further out (few, and routes run through them): upright to the screen whatever
 * the tilt, the badge on the place and its name beside it, none over another (ports and terminals win, then
 * garages, dealers, services, recruitment agencies, hotels, border crossings and toll gates, weigh
 * stations, companies, fuel, resting places), their size
 * easing in as the map comes closer. Where a name has no room, the place keeps its badge, as on Apple's
 * map: the named places are placed first (the upper layer), then the bare badges of the rest where they
 * fit (a place already shown named has its own badge in the way).
 */
function placeLayers(): LayerSpecification[] {
  return [placeLayer('places-badges', placeImage([], false)), placeLayer('places', placeImage([], true))]
}

/**
 * A place's image name (placeIcons.ts placeIconName), named or bare: a garage in one of `ownedGarages`'s
 * cities is the player's, any other is for sale (its tiles' `sale_name`: what one for sale is called).
 */
function placeImage(ownedGarages: string[], named: boolean): ExpressionSpecification {
  const owned: ExpressionSpecification = [
    'all',
    ['==', ['get', 'kind'], 'garage'],
    ['in', ['coalesce', ['get', 'city'], ''], ['literal', ownedGarages]],
  ]
  const forSale: ExpressionSpecification = ['all', ['==', ['get', 'kind'], 'garage'], ['!', owned]]
  const kind: ExpressionSpecification = ['case', forSale, 'garage-sale', ['get', 'kind']]
  const name: ExpressionSpecification = ['case', forSale, ['get', 'sale_name'], ['get', 'name']]
  return ['concat', PLACE_ICON_PREFIX, kind, named ? ['case', ['to-boolean', name], ['concat', '|', name], ''] : '']
}

/** The place layers' images for the garages the player owns, to apply to a live map as they change. */
export function placeImagesFor(ownedGarages: string[]): { layer: string; value: ExpressionSpecification }[] {
  return [
    { layer: 'places-badges', value: placeImage(ownedGarages, false) },
    { layer: 'places', value: placeImage(ownedGarages, true) },
  ]
}

/**
 * Which places a place layer shows: by zoom (ports, terminals and border crossings from far out, companies a step
 * closer than the rest) and, given `kinds`, only those kinds (the clean look keeps what a driver stops for; `null`: all).
 */
export function placeFilter(kinds: readonly PlaceKind[] | null): ExpressionSpecification {
  const zoomFilter: ExpressionSpecification = [
    'match',
    ['get', 'kind'],
    ['ferry', 'train', 'border'],
    true,
    'company',
    ['>=', ['zoom'], COMPANY_MIN_ZOOM],
    ['>=', ['zoom'], PLACE_MIN_ZOOM],
  ]
  return kinds ? ['all', zoomFilter, ['in', ['get', 'kind'], ['literal', [...kinds]]]] : zoomFilter
}

/** A layer of place icons: `image`, their images' names (placeIcons.ts placeIconName). */
function placeLayer(id: string, image: ExpressionSpecification): LayerSpecification {
  return {
    id,
    type: 'symbol',
    source: MAP_SOURCE,
    'source-layer': 'place',
    minzoom: TRANSIT_MIN_ZOOM,
    filter: placeFilter(null),
    layout: {
      'icon-image': image,
      // The badge on the place, its name to the right.
      'icon-anchor': 'left',
      'icon-offset': [-(SHADOW_ROOM + PLACE_ICON_SIZE / 2), 0],
      'icon-size': ['interpolate', ['linear'], ['zoom'], TRANSIT_MIN_ZOOM, 0.7, PLACE_MIN_ZOOM, 0.8, 15, 1],
      'icon-padding': 6,
      'icon-pitch-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
      'symbol-sort-key': [
        'match',
        ['get', 'kind'],
        ['ferry', 'train'],
        0,
        'garage',
        1,
        'dealer',
        2,
        'service',
        3,
        ['recruitment', 'hotel', 'border', 'toll'],
        4,
        'weigh',
        5,
        'company',
        6,
        'parking',
        8,
        7,
      ],
    },
  }
}

/** The GPS route (route.ts): the part of it on the span the truck is on (`head`, redrawn as the truck
 * moves) and the rest, as GeoJSON lines the live map fills in. */
export const ROUTE_SOURCE = 'cabdeck-route'
export const ROUTE_HEAD_SOURCE = 'cabdeck-route-head'
/** The route behind the truck: the spans it has driven (redrawn as it reaches the next) and, on its own, the span it's
 * on from its start to the truck (redrawn as it moves, with the head). */
export const ROUTE_DRIVEN_SOURCE = 'cabdeck-route-driven'
export const ROUTE_DRIVEN_TAIL_SOURCE = 'cabdeck-route-driven-tail'
/** The marks on the route (routeMarks.ts): the next turn's arrow, the lane arrows before it, the traffic lights. */
export const ROUTE_MARKS_SOURCE = 'cabdeck-route-marks'
/** The routes offered before Go (Directions): lines with `picked` true for the one picked. */
export const OFFERED_SOURCE = 'cabdeck-offered'

/** The traffic on the route previewed (traffic.ts, TruckersMP): lines with `level` 'slow' or 'jammed'. */
export const TRAFFIC_SOURCE = 'cabdeck-traffic'
/** TruckersMP's other players (truckersmp.ts): points. */
export const PLAYERS_SOURCE = 'cabdeck-players'
/** The fuel and rest stops along the route ahead (routePlaces.ts): points with `kind` and `along`. */
export const ROUTE_PLACES_SOURCE = 'cabdeck-route-places'

/** The traffic over the route previewed: yellow where it's slow, red where it's jammed, as Apple's. The
 * same colours in light and dark. */
function trafficLayers(): LayerSpecification[] {
  return [
    {
      id: 'traffic',
      type: 'line',
      source: TRAFFIC_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['match', ['get', 'level'], 'jammed', '#ff3b30', '#ffcc00'],
        'line-width': [
          'interpolate',
          ['exponential', 2],
          ['zoom'],
          ...ROUTE_WIDTHS.flatMap(([zoom, pixels]) => [zoom, pixels]),
        ] as ExpressionSpecification,
      },
    },
  ]
}

/** The other players' trucks: small dots in Apple's blue with a white edge, see-through so they hide nothing
 * under them (owner 2026-10-21), the same on either appearance, under the road numbers and places. */
function playerLayers(): LayerSpecification[] {
  return [
    {
      id: 'players',
      type: 'circle',
      source: PLAYERS_SOURCE,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2.5, 13, 4, 16, 6, 18, 9],
        'circle-color': '#0a84ff',
        'circle-opacity': 0.7,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-opacity': 0.7,
        'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 1, 16, 2],
      },
    },
  ]
}

/** The zoom the route's own stop pins show from, and stop at: the map's places take over from PLACE_MIN_ZOOM. */
export const ROUTE_PLACE_MIN_ZOOM = 7

/**
 * The fuel and rest stops along the route ahead, as the same bare badges the places have, for the zoomed-out
 * view of the whole route where the map's own places aren't drawn yet (they start at PLACE_MIN_ZOOM, and take
 * these over there). Nearest along the route first when they crowd.
 */
export function routePlacesLayer(): LayerSpecification {
  return {
    id: 'route-places',
    type: 'symbol',
    source: ROUTE_PLACES_SOURCE,
    minzoom: ROUTE_PLACE_MIN_ZOOM,
    maxzoom: PLACE_MIN_ZOOM,
    layout: {
      'icon-image': ['concat', PLACE_ICON_PREFIX, ['get', 'kind']],
      'icon-size': ['interpolate', ['linear'], ['zoom'], ROUTE_PLACE_MIN_ZOOM, 0.5, PLACE_MIN_ZOOM, 0.8],
      'icon-padding': 4,
      'symbol-sort-key': ['get', 'along'],
      'icon-pitch-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
    },
  }
}

/** The routes offered, as Apple's: the others pale, the one picked in the route's blue over them. */
function offeredLayers(palette: Palette): LayerSpecification[] {
  const width = (extra: number): ExpressionSpecification =>
    [
      'interpolate',
      ['exponential', 2],
      ['zoom'],
      ...ROUTE_WIDTHS.flatMap(([zoom, pixels]) => [zoom, pixels + extra]),
    ] as ExpressionSpecification
  const layer = (id: string, picked: boolean, color: string, extra: number): LayerSpecification => ({
    id,
    type: 'line',
    source: OFFERED_SOURCE,
    filter: ['==', ['get', 'picked'], picked],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': width(extra) },
  })
  return [
    layer('offered-casing', false, palette.offered.casing, 4),
    layer('offered', false, palette.offered.fill, 0),
    layer('offered-picked-casing', true, palette.route.casing, 4),
    layer('offered-picked', true, palette.route.fill, 0),
  ]
}

/** The route's width on screen, pixels at each zoom: a little wider than a motorway, so it reads at a
 * glance over whatever road it follows. */
/** The zoom the route's glow has faded out by. */
export const GLOW_GONE_ZOOM = 17.5
const ROUTE_WIDTHS: [zoom: number, pixels: number][] = [
  [9, 4],
  [13, 6],
  [15, 9],
  [16, 12],
  [17, 16],
  [18, 22],
  [19, 36],
  [20, 68],
]

/**
 * The route in Apple's blue, with a darker edge, over every road and bridge whichever way it passes them (owner
 * 2026-10-31: the line is never cut), under the road numbers and the places. Both edges below both fills, so the
 * head and the rest join without a seam.
 */
function routeLayers(palette: Palette): LayerSpecification[] {
  const width = (extra: number): ExpressionSpecification =>
    [
      'interpolate',
      ['exponential', 2],
      ['zoom'],
      ...ROUTE_WIDTHS.flatMap(([zoom, pixels]) => [zoom, pixels + extra]),
    ] as ExpressionSpecification
  const glowWidth = [
    'interpolate',
    ['exponential', 2],
    ['zoom'],
    ...ROUTE_WIDTHS.flatMap(([zoom, pixels]) => [zoom, pixels * 4]),
  ] as ExpressionSpecification
  // Soft, and gone close up (Google's driving view has no halo there): fades out by this zoom.
  const glowBlur = ['interpolate', ['linear'], ['zoom'], 10, 8, 15, 14, 17, 20] as ExpressionSpecification
  const glowOpacity = [
    'interpolate',
    ['linear'],
    ['zoom'],
    10,
    0.2,
    15,
    0.16,
    GLOW_GONE_ZOOM,
    0,
  ] as ExpressionSpecification
  const layer = (id: string, source: string, color: string, extra: number, alt?: string): LayerSpecification => ({
    id,
    type: 'line',
    source,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    // The route's every other leg (routeLegs.ts) is drawn in its alternate shade: its lines have `alt` 1.
    paint: { 'line-color': alt ? ['case', ['==', ['get', 'alt'], 1], alt, color] : color, 'line-width': width(extra) },
  })
  // Small chevrons along the route, ETS2's GPS style (our own drawing): pale and subtle, map-aligned so they point the way it runs.
  const chevrons = (id: string, source: string): LayerSpecification => ({
    id,
    type: 'symbol',
    source,
    minzoom: CHEVRON_MIN_ZOOM,
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': CHEVRON_SPACING,
      'icon-image': CHEVRON_ICON,
      'icon-size': chevronSize(1),
      'icon-rotation-alignment': 'map',
      'icon-pitch-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-opacity': CHEVRON_OPACITY },
  })
  return [
    // A soft glow round the route, in the casing's colour; hidden until a look shows it.
    {
      id: 'route-glow',
      type: 'line',
      source: ROUTE_SOURCE,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: {
        'line-color': palette.route.casing,
        'line-width': glowWidth,
        'line-blur': glowBlur,
        'line-opacity': glowOpacity,
      },
    },
    // Behind the truck, in grey, under the route ahead: where the two meet (at the truck) the blue's round end is on top.
    layer('route-driven-casing', ROUTE_DRIVEN_SOURCE, palette.driven.casing, 4),
    layer('route-driven-tail-casing', ROUTE_DRIVEN_TAIL_SOURCE, palette.driven.casing, 4),
    layer('route-driven', ROUTE_DRIVEN_SOURCE, palette.driven.fill, 0),
    layer('route-driven-tail', ROUTE_DRIVEN_TAIL_SOURCE, palette.driven.fill, 0),
    layer('route-casing', ROUTE_SOURCE, palette.route.casing, 4, palette.routeAlt.casing),
    layer('route-head-casing', ROUTE_HEAD_SOURCE, palette.route.casing, 4, palette.routeAlt.casing),
    layer('route', ROUTE_SOURCE, palette.route.fill, 0, palette.routeAlt.fill),
    layer('route-head', ROUTE_HEAD_SOURCE, palette.route.fill, 0, palette.routeAlt.fill),
    chevrons('route-chevrons', ROUTE_SOURCE),
    chevrons('route-head-chevrons', ROUTE_HEAD_SOURCE),
  ]
}

/** The route's chevrons show from this zoom (below it the line is too thin to hold one), spaced this far apart along it,
 * pixels, at this opacity. */
export const CHEVRON_MIN_ZOOM = 14
export const CHEVRON_SPACING = 72
export const CHEVRON_OPACITY = 0.7
/** Through a lane change they're closer and brighter. */
export const LANE_CHEVRON_SPACING = 26
export const LANE_CHEVRON_OPACITY = 0.95
/** How far a lane-change chevron turns from the way the route runs, towards the lane it moves to, degrees. */
export const LANE_CHEVRON_TURN = 38

/** The chevron's size at each zoom, as a fraction of the route's width there (`scale` 1: the 20 px image's chevron is
 * about 12 px tall at size 1, so about half the line's width). */
export function chevronSize(scale: number): ExpressionSpecification {
  return [
    'interpolate',
    ['exponential', 2],
    ['zoom'],
    ...ROUTE_WIDTHS.flatMap(([zoom, pixels]) => [zoom, pixels * 0.05 * scale]),
  ] as ExpressionSpecification
}

const TURN_ARROW_MIN_ZOOM = 15.5
const LANE_ARROWS_MIN_ZOOM = 16.5
const SIGNALS_MIN_ZOOM = 15
const STOP_PIN_MIN_ZOOM = 9
const isMark = (kind: string): ExpressionSpecification => ['==', ['get', 'kind'], kind]

/**
 * The marks on the route (routeMarks.ts), over the route: the next turn as a white arrow in the route's own edge (a line,
 * and a head at its end turned the way it goes), the lane arrows lying on the road turned to it, and the traffic lights
 * upright to the screen. Off until a look shows them (the source has nothing in it until then).
 */
function routeMarksLayers(palette: Palette): LayerSpecification[] {
  const turnWidth = (extra: number): ExpressionSpecification =>
    [
      'interpolate',
      ['exponential', 2],
      ['zoom'],
      ...ROUTE_WIDTHS.flatMap(([zoom, pixels]) => [zoom, pixels * 0.55 + extra]),
    ] as ExpressionSpecification
  const size = (from: number, to: number): ExpressionSpecification => [
    'interpolate',
    ['linear'],
    ['zoom'],
    LANE_ARROWS_MIN_ZOOM,
    from,
    19,
    to,
    20,
    to * 1.5,
  ]
  return [
    {
      // A lane change: a pale band wider than the route under it, so the drift across lanes reads.
      id: 'lane-change',
      type: 'line',
      source: ROUTE_MARKS_SOURCE,
      minzoom: TURN_ARROW_MIN_ZOOM,
      filter: isMark('lane-change'),
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.3, 'line-width': turnWidth(8) },
    },
    {
      // Through a lane change the chevrons come closer and brighter, turned to the lane the route moves to.
      id: 'lane-change-chevrons',
      type: 'symbol',
      source: ROUTE_MARKS_SOURCE,
      minzoom: CHEVRON_MIN_ZOOM,
      filter: isMark('lane-change'),
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': LANE_CHEVRON_SPACING,
        'icon-image': CHEVRON_ICON,
        'icon-size': chevronSize(1.25),
        'icon-rotate': ['*', ['get', 'side'], LANE_CHEVRON_TURN],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
      paint: { 'icon-opacity': LANE_CHEVRON_OPACITY },
    },
    {
      id: 'stop-pins',
      type: 'symbol',
      source: ROUTE_MARKS_SOURCE,
      minzoom: STOP_PIN_MIN_ZOOM,
      filter: isMark('stop'),
      layout: {
        'icon-image': ['get', 'image'],
        'icon-size': ['interpolate', ['linear'], ['zoom'], STOP_PIN_MIN_ZOOM, 0.6, 15, 0.8, 18, 1.1],
        'icon-rotation-alignment': 'viewport',
        'icon-pitch-alignment': 'viewport',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
    {
      id: 'turn-arrow-casing',
      type: 'line',
      source: ROUTE_MARKS_SOURCE,
      minzoom: TURN_ARROW_MIN_ZOOM,
      filter: isMark('turn-arrow'),
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': palette.route.casing, 'line-width': turnWidth(4) },
    },
    {
      id: 'turn-arrow',
      type: 'line',
      source: ROUTE_MARKS_SOURCE,
      minzoom: TURN_ARROW_MIN_ZOOM,
      filter: isMark('turn-arrow'),
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': turnWidth(0) },
    },
    {
      id: 'turn-arrow-head',
      type: 'symbol',
      source: ROUTE_MARKS_SOURCE,
      minzoom: TURN_ARROW_MIN_ZOOM,
      filter: isMark('turn-arrow-head'),
      layout: {
        'icon-image': TURN_HEAD_ICON,
        'icon-size': ['interpolate', ['linear'], ['zoom'], TURN_ARROW_MIN_ZOOM, 0.5, 18, 0.9, 19, 1.5, 20, 2.1],
        'icon-rotate': ['get', 'bearing'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
    {
      id: 'lane-arrows',
      type: 'symbol',
      source: ROUTE_MARKS_SOURCE,
      minzoom: LANE_ARROWS_MIN_ZOOM,
      filter: isMark('lane-arrow'),
      layout: {
        'icon-image': ['concat', LANE_ARROW_PREFIX, ['to-string', ['get', 'mask']], ':', ['get', 'lit']],
        'icon-size': size(0.4, 1),
        'icon-rotate': ['get', 'bearing'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
    {
      id: 'signals',
      type: 'symbol',
      source: ROUTE_MARKS_SOURCE,
      minzoom: SIGNALS_MIN_ZOOM,
      filter: isMark('signal'),
      layout: {
        'icon-image': SIGNAL_ICON,
        'icon-size': ['interpolate', ['linear'], ['zoom'], SIGNALS_MIN_ZOOM, 0.4, 18, 0.75, 19.5, 1.3],
        'icon-rotation-alignment': 'viewport',
        'icon-pitch-alignment': 'viewport',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
  ]
}

/** No route yet. */
const NO_LINE: GeoJSONSourceSpecification['data'] = { type: 'FeatureCollection', features: [] }

/** The sprite of road number signs, and the zoom they show from (the tiles have them a step earlier,
 * crates/mapdata area.rs SIGN_ZOOM). */
const SIGN_SPRITE = 'signs'
const SIGN_MIN_ZOOM = 10

/**
 * Road numbers where the game shows them, as the game's own signs (each country's own: Germany's blue A,
 * France's red, the green E roads): upright to the screen whatever the tilt, growing a little as the map
 * comes closer, under the places (which win where they'd meet) and never over one another.
 */
function signLayer(): LayerSpecification {
  return {
    id: 'road-signs',
    type: 'symbol',
    source: MAP_SOURCE,
    'source-layer': 'sign',
    minzoom: SIGN_MIN_ZOOM,
    layout: {
      'icon-image': ['concat', `${SIGN_SPRITE}:`, ['get', 'sign']],
      'icon-size': ['interpolate', ['linear'], ['zoom'], SIGN_MIN_ZOOM, 0.9, 15, 1.25],
      'icon-padding': 3,
      'icon-pitch-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
    },
  }
}

/** The zoom no-entry signs show from (the tiles have them a step earlier, crates/mapdata area.rs NO_ENTRY_ZOOM). */
const NO_ENTRY_MIN_ZOOM = 15

/**
 * A no-entry sign at the entrance of each road the game leaves off its own map (crates/mapdata no_entry.rs; owner
 * 2026-11-01): upright to the screen whatever the tilt, under the places and road numbers, none over another.
 */
function noEntryLayer(): LayerSpecification {
  return {
    id: 'no-entry',
    type: 'symbol',
    source: MAP_SOURCE,
    'source-layer': 'no_entry',
    minzoom: NO_ENTRY_MIN_ZOOM,
    layout: {
      'icon-image': NO_ENTRY_ICON,
      'icon-size': ['interpolate', ['linear'], ['zoom'], NO_ENTRY_MIN_ZOOM, 0.6, 18, 0.85],
      'icon-padding': 2,
      'icon-pitch-alignment': 'viewport',
      'icon-rotation-alignment': 'viewport',
    },
  }
}

/** The zoom places show from (the tiles have them a little earlier, crates/mapdata area.rs PLACE_ZOOM and
 * TRANSIT_ZOOM). */
const PLACE_MIN_ZOOM = 12
const COMPANY_MIN_ZOOM = 13
const TRANSIT_MIN_ZOOM = 10

/** The map's style, drawing `data`'s tiles (`null`: no source, for reading paint properties alone, of a map with
 * `surfaces` or not). */
export function mapStyle(
  paint: Appearance | MapPaint,
  data: MapData | null,
  surfaces = Boolean(data?.surfaces),
): StyleSpecification {
  const palette = paletteOf(toPaint(paint))
  const roads = roadLayers(palette, surfaces)
  const [ground, ...raised] = roads.levels
  return {
    version: 8,
    transition: TRANSITION,
    light: BUILDING_LIGHT,
    // The game's own road number signs (crates/mapdata signs.rs), as `signs:<name>` images.
    ...(data?.signs ? { sprite: [{ id: SIGN_SPRITE, url: data.signs }] } : {}),
    sources: data
      ? {
          [MAP_SOURCE]: {
            type: 'vector',
            tiles: [data.tiles],
            minzoom: data.minzoom,
            maxzoom: data.maxzoom,
            bounds: data.bounds,
          },
          ...(data.surfaces
            ? {
                [SURFACE_SOURCE]: {
                  type: 'vector',
                  tiles: [data.surfaces],
                  minzoom: SURFACE_MIN_ZOOM,
                  maxzoom: SURFACE_MAX_ZOOM,
                  bounds: data.bounds,
                },
              }
            : {}),
          [BEYOND_SOURCE]: { type: 'geojson', data: beyondArea(data.world?.bounds ?? data.bounds) },
          ...(data.world ? { [WORLD_SOURCE]: { type: 'geojson' as const, data: data.world.url } } : {}),
          [ROUTE_SOURCE]: { type: 'geojson', data: NO_LINE },
          [ROUTE_HEAD_SOURCE]: { type: 'geojson', data: NO_LINE },
          [ROUTE_DRIVEN_SOURCE]: { type: 'geojson', data: NO_LINE },
          [ROUTE_DRIVEN_TAIL_SOURCE]: { type: 'geojson', data: NO_LINE },
          [ROUTE_MARKS_SOURCE]: { type: 'geojson', data: NO_LINE },
          [OFFERED_SOURCE]: { type: 'geojson', data: NO_LINE },
          [TRAFFIC_SOURCE]: { type: 'geojson', data: NO_LINE },
          [PLAYERS_SOURCE]: { type: 'geojson', data: NO_LINE },
          [ROUTE_PLACES_SOURCE]: { type: 'geojson', data: NO_LINE },
        }
      : {},
    layers: [
      // Plain ground where nothing has loaded yet (not sea: a tile still on its way isn't open water).
      { id: 'ground', type: 'background', paint: { 'background-color': palette.ground } },
      { id: 'beyond', type: 'fill', source: BEYOND_SOURCE, paint: { 'fill-color': palette.water } },
      ...(data?.world
        ? [{ id: 'world-sea', type: 'fill' as const, source: WORLD_SOURCE, paint: { 'fill-color': palette.water } }]
        : []),
      {
        id: 'sea',
        type: 'fill',
        source: MAP_SOURCE,
        'source-layer': 'sea',
        paint: { 'fill-color': palette.water, 'fill-antialias': false },
      },
      {
        id: 'land',
        type: 'fill',
        source: MAP_SOURCE,
        'source-layer': 'land',
        paint: { 'fill-color': palette.ground, 'fill-antialias': true },
      },
      {
        id: 'water',
        type: 'fill',
        source: MAP_SOURCE,
        'source-layer': 'water',
        paint: { 'fill-color': palette.water, 'fill-antialias': true },
      },
      ...areaLayers(palette, false, surfaces),
      roads.rail,
      ...ground,
      ...(data?.surfaces ? surfaceLayers(palette, 0) : []),
      ...areaLayers(palette, true, surfaces),
      // Each raised level's roads over everything on the levels below.
      ...raised.flatMap((level, index) => [...level, ...(data?.surfaces ? surfaceLayers(palette, index + 1) : [])]),
      // Over those: a flat road goes under what stands over it, and what stands under a road stops under it (raised.rs).
      buildingFlatLayer(palette),
      buildingLayer(palette),
      ...routeLayers(palette),
      ...(data ? routeMarksLayers(palette) : []),
      ...(data ? [...offeredLayers(palette), ...trafficLayers(), ...playerLayers()] : []),
      noEntryLayer(),
      signLayer(),
      ...(data ? [routePlacesLayer()] : []),
      ...placeLayers(),
    ],
  }
}

/** Every paint property of the style for `paint`, to restyle a live map (at once, see TRANSITION). */
export function paintFor(
  paint: Appearance | MapPaint,
  surfaces = true,
): { layer: string; property: string; value: unknown }[] {
  // With the layers only a map with its data has (the routes offered, traffic, players), too: they'd keep
  // the appearance the map was made in otherwise (owner 2026-10-21: the other routes offered stayed dark
  // in light mode).
  const palette = paletteOf(toPaint(paint))
  const layers = [
    ...mapStyle(paint, null, surfaces).layers,
    ...(surfaces ? Array.from({ length: ROAD_LEVELS }, (_, level) => surfaceLayers(palette, level)).flat() : []),
    ...offeredLayers(palette),
    ...trafficLayers(),
    ...playerLayers(),
  ]
  return layers.flatMap((layer) =>
    Object.entries(('paint' in layer ? layer.paint : undefined) ?? {}).map(([property, value]) => ({
      layer: layer.id,
      property,
      value,
    })),
  )
}

/** Paint changes (light ↔ dark) are instant: the whole screen crossfades as the appearance changes, the map
 * with it (state/launch.ts). */
export const TRANSITION = { duration: 0, delay: 0 }

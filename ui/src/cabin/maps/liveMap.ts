import { languageOf, stringsFor } from '../state/strings'
import type { GeoJSONSource } from 'maplibre-gl'
import { displayClock, mapFrameDue } from './frameCap'
import { PuckMarker } from './puckMarker'
import { SEE_AHEAD_METRES, SEE_SPOTS, stretchOf } from './buildingFade'
import { puckMarkup } from './puckModel'
import { create as createStore } from 'zustand'
import type { Telemetry } from '../../shared/host'
import type { Appearance } from '../state/appearance'
import { type LiveState, useCabin, useLive } from '../state/store'
import { textScale } from '../state/textSize'
import {
  AUTO_RECENTRE_MS,
  OVERVIEW_MS,
  bearingOf,
  blendPose,
  type CameraPose,
  clampZoomOffset,
  damp,
  dampBearing,
  leadBearing,
  turnRate,
  easeInOut,
  FOLLOW_DELAY_MS,
  GLIDE_MS,
  samePose,
  type TruckSample,
  truckAt,
  zoomForSpeed,
  inCity,
  cityLook,
  leftCover,
  townLookFor,
  CITY_TAU_MS,
  zoomOffsetFor,
  roomFor,
} from './camera'
import { buildingFilter, type Canopy, canopiesOver } from './buildings'
import { labelLines, placeLabels } from './labels'
import {
  CHEVRON_ICON,
  drawChevron,
  drawLaneArrow,
  drawSignal,
  drawStopPin,
  drawTurnHead,
  parseLaneArrow,
  parseStopPin,
  SIGNAL_ICON,
  STOP_PIN_FILL,
  TURN_HEAD_ICON,
} from './markIcons'
import { isAltLeg, legLines, legOfSpan } from './routeLegs'
import { NO_ENTRY_ICON, drawNoEntry, drawPlaceIcon, parsePlaceIcon } from './placeIcons'
import { type BuildingMeshes, buildingMeshes } from './buildingMeshes'
import { type RaisedRoads, raisedRoads } from './raisedRoads'
import { cameraBounds, type MapData } from './mapData'
import { type MapPaint, paintKey } from './palettes'
import { pickPlace, placeAt } from './mapPick'
import { activeLook, type LookRules, lookRules } from './mapLooks'
import { usePlaceFilter } from './placeFilter'
import { marksBand, nextTurn, routeMarks } from './routeMarks'
import { transformMapRequest } from './mapFetch'
import maplibregl from './maplibre'
import { type Ahead, placesAhead } from './alongRoute'
import { type Destination, loadPlaces } from './places'
import { nextStopsAhead, ROUTE_PLACE_KINDS, routePlaceFeatures } from './routePlaces'
import { loadView, type SavedView, saveView } from './mapView'
import { fromLngLat, labelRange, metresBetween, toLngLat } from './projection'
import {
  approachLine,
  cutRaised,
  drivenDone,
  drivenTail,
  headLine,
  heightOnSpan,
  type Heights,
  type Point,
  routeAhead,
  routeBoundsAhead,
  type Progress,
  progressOf,
  type RaisedLine,
  routeHeights,
  routeSpans,
  routeBearing,
  snapToRoute,
  snapWeight,
  type Spans,
} from './route'
import {
  BUILDING_FLAT_LAYER,
  BUILDING_LAYER,
  MAP_SOURCE,
  SURFACE_SOURCE,
  mapStyle,
  OFFERED_SOURCE,
  PLAYERS_SOURCE,
  paintFor,
  placeFilter,
  placeImagesFor,
  ROUTE_DRIVEN_SOURCE,
  ROUTE_DRIVEN_TAIL_SOURCE,
  ROUTE_HEAD_SOURCE,
  ROUTE_MARKS_SOURCE,
  ROUTE_PLACES_SOURCE,
  ROUTE_SOURCE,
  TRAFFIC_SOURCE,
} from './style'
import { corridorOf, type TrafficStretch, trafficAlong } from './traffic'
import { setMapView, setRouteAhead, useTruckersMp } from './truckersmp'
import { type Area, type OtherPlayer, trackAt } from './truckersmpFeed'
import { addSeaProtocol } from './seaTiles'

/**
 * The one live map of the page. It's made once and moved between the screens that show it (the
 * Dashboard's map tile, the Maps app), so opening either is instant: no new WebGL context, no parsing
 * the map again, and the camera carries on where it was.
 *
 * It follows the truck. In the Maps app the player can also move it (holding the interaction key): drag
 * to pan, right-drag to turn, the wheel or the zoom buttons to zoom. Moving it leaves the truck behind
 * (browsing) until the recentre button, or a while without touching it, glides it back; zooming while
 * following only brings the following camera closer or further.
 */

/** The driving view's tilt, degrees. */
const PITCH = 12
/** How quickly the map turns after the truck (ms): slow enough to feel calm, quick enough to keep up. */
const BEARING_TAU_MS = 450
const ZOOM_TAU_MS = 1500
const SAMPLES_KEPT = 8
/** Place names' type size (a second line smaller: labelLines; both times the player's text size,
 * `nameScale`), and halo (maps.css), and the space kept between two names, pixels. */
const LABEL_SIZE = 26
const LABEL_SECOND_SIZE = 20
const LABEL_HALO = 4
const LABEL_GAP = 16
/** How much the player's text size scales the map's names (state/textSize.ts). */
const nameScale = () => textScale(useCabin.getState().textSize)
/** How long the text size stays put before the map's names follow it, ms. */
const TEXT_SIZE_SETTLE_MS = 350
/** Stops the map following the text size (the map's own, let go of when this module is replaced in
 * development: the store outlives it). */
let stopTextSize: (() => void) | undefined
/** Zoom levels per wheel notch (120 units). */
const WHEEL_ZOOM = 0.5
const MIN_ZOOM = 9
const MAX_ZOOM = 20
/** How far the truck moves along the route before the route's head is drawn again from it, metres. */
const ROUTE_HEAD_STEP = 0.5

type Mode = 'follow' | 'browse' | 'return'

interface LiveMap {
  /** In a town (camera.ts `inCity`), and how far the camera has eased to its town look, 0..1. */
  city: { is: boolean; amount: number }
  data: MapData
  map: maplibregl.Map
  /** The map's own container, moved into whichever screen shows it. */
  element: HTMLDivElement
  puck: PuckMarker
  /** The roads at their real heights, on a map with them, and how high over the map the puck is drawn, m. */
  raised: RaisedRoads | null
  /** The buildings in their real shapes, on a map with them. */
  meshes: BuildingMeshes | null
  puckHeight: number
  /** The end of the route. */
  destination: maplibregl.Marker
  /** What the flag's label says (`syncDestinationLabel`), as its key. */
  destinationLabel: string
  /** The route drawn (`route`, as the store has it), as spans, with the span the rest of it is drawn after
   * and where its head was last drawn from (`null`: not drawn yet). */
  routeShown: {
    route: LiveState['route']
    spans: Spans
    restAfter: number | null
    /** The player's stops it was last split into legs by (`routeStops`, joined). */
    stopsKey: string
    headFrom: Point | null
    /** How high its points are drawn, as of which of `raised`'s tiles, and its stretches over the flat map. */
    heights: Heights
    heightsFor: number | null
    restRaised: RaisedLine[]
    headRaised: RaisedLine[]
    /** The same, of the route behind the truck (drawn grey): the spans driven, and its own span to the truck. */
    doneRaised: RaisedLine[]
    tailRaised: RaisedLine[]
    /** The turn's line where it's on raised roads (routeMarks.ts). */
    arrowRaised: RaisedLine[]
  } | null
  /** Where the truck is along the route this frame (`null`: no route). */
  progress: Progress | null
  /** The canopies the truck is under, left out of the raised buildings (their ids, joined), and when they
   * were last looked for. */
  canopies: { hidden: string; at: number }
  /** Place names, most important first, with their size on screen. */
  labels: { marker: maplibregl.Marker; at: [number, number]; width: number; height: number }[]
  /** The appearance the page wants, and the one the map is painted in (they differ until it's restyled). */
  wanted: MapPaint
  painted: MapPaint
  /** The owned garages' cities the place icons show as the player's (`null`: not applied yet). */
  garagesShown: string | null
  /** The look as last drawn (syncLook; `null`: draw it again). */
  lookShown: string | null
  /** The rules of that look, and the marks last drawn on the route (syncRouteMarks; `null`: draw them again). */
  rules: LookRules | null
  marksShown: { key: string; route: object | null } | null
  /** TruckersMP's other players: how many were last drawn, when, and when the part of the map shown was last
   * told the reader. */
  playersShown: number
  playersDrawn: number
  viewTold: number
  /** Under TruckersMP, driving a route: the route ahead (its traffic shown on it), when it was last worked
   * out, and the read of the trucks along it last shown (`null`: to show anew). */
  ahead: Point[] | null
  aheadTold: number
  aheadShown: readonly OtherPlayer[] | null
  /** The fuel and rest stops along the route ahead (syncRoutePlaces): the map's places (`undefined`: not asked for
   * yet, `null`: it has none), when the stops were last worked out, and for which route (`null`: none shown). */
  routePlaces: { places: Destination[] | null | undefined; told: number; route: LiveState['route'] | null }
  /** The following camera's damped bearing and zoom. */
  camera: { bearing: number; zoom: number } | null
  /** The truck's bearing last frame and how fast it is turning (degrees a second), for the camera to lean into curves. */
  turning: { bearing: number; rate: number } | null
  /** The way the puck faces, degrees (`puckBearing`); `null` before the first frame. */
  puckBearing: number | null
  mode: Mode
  /** Whether the screen showing it lets the player move it (the Maps app). */
  interactive: boolean
  /** A mouse button is held on the map: a drag may be starting, which moving the camera would cancel. */
  pressed: boolean
  /** When the player last moved the map, ms. */
  touched: number
  /** Showing the routes offered before Go (Directions): the map stays on them, not back on the truck. */
  overview: boolean
  /** Showing the whole route ahead, asked for by the phone's button: the map stays on it for OVERVIEW_MS (`overviewAt`
   * is when it began), then goes back to the truck. A touch on the map makes it ordinary browsing. */
  routeOverview: boolean
  overviewAt: number
  /** Picks one of the routes offered, by its index, as its line on the map is tapped (`null`: none offered). */
  offeredPick: ((index: number) => void) | null
  /** How far the player zoomed the following camera from its speed zoom. */
  zoomOffset: number
  /** The zoom when browsing began: a different zoom when it ends is one the player chose, and kept. */
  browsedFrom: number
  /** The glide back onto the truck: where it set off from, and when. */
  glide: { from: CameraPose; fromTop: number; fromLeft: number; started: number } | null
  /** Following north up, from above (the compass tapped), rather than behind the truck; the arrow brings the
   * chase view back. */
  northUp: boolean
  /** The view the place names were last placed for (`null`: place them again). */
  labelsPlacedFor: string | null
  /** The view as last kept (mapView.ts), and when it was last looked at. */
  kept: string
  keptAt: number
}

/** Whether the map is browsing (moved away from the truck): the Maps app shows its recentre button. `overview`: it is
 * showing the whole route ahead (overviewLiveMap), which the phone's button shows as pressed. */
export const useMapBrowsing = createStore<{ browsing: boolean; overview: boolean }>()(() => ({
  browsing: false,
  overview: false,
}))

/** Those following the map's bearing (the compass), told each time it turns. */
const bearingListeners = new Set<(bearing: number) => void>()

function tellBearing(bearing: number) {
  for (const listener of bearingListeners) listener(bearing)
}

/** Follows the map's bearing (degrees clockwise from north): told it now, and each time the map turns.
 * Returns the function that stops it. */
export function followBearing(listener: (bearing: number) => void): () => void {
  bearingListeners.add(listener)
  listener(live?.map.getBearing() ?? 0)
  return () => bearingListeners.delete(listener)
}

let live: LiveMap | null = null

/** The truck's recent positions, kept from the first map onwards so the camera never starts cold. */
const samples: TruckSample[] = []
let collecting = false

/** Where the truck is at a frame's time when the page says so itself (`setTruckSource`), else `null`. */
let truckSource: ((now: number) => TruckSample | null) | null = null

/**
 * Has the map draw the truck (the puck, and the camera following it) where `source` says at each frame's time,
 * rather than from the telemetry as it arrives: the phone page, whose telemetry comes over Wi-Fi in bursts
 * (phone/smoothTruck.ts). `null` goes back to the telemetry. The cab page never calls it.
 */
export function setTruckSource(source: ((now: number) => TruckSample | null) | null): void {
  truckSource = source
}

/** How much of the map's foot something over it hides (px, the map's own): the phone's trip sheet. The following camera
 * keeps the truck in the part above it. 0 on the cab page, which never sets it. */
let bottomInset = 0

/** Keeps the truck clear of what covers the map's foot, `pixels` high (the phone page's sheet, as it changes). */
export function setLiveMapInset(pixels: number): void {
  bottomInset = Math.max(0, pixels)
}

/** The truck at the frame's time `now`: the page's own source if it has one, else the samples 70 ms behind. */
function truckNow(now: number): TruckSample | null {
  return truckSource ? truckSource(now) : truckAt(samples, now - FOLLOW_DELAY_MS)
}

function collectSamples() {
  if (collecting) return
  collecting = true
  const add = (telemetry: Telemetry) => {
    samples.push({
      time: performance.now(),
      x: telemetry.x,
      y: telemetry.y,
      z: telemetry.z,
      heading: telemetry.heading,
      speed: telemetry.speed,
    })
    if (samples.length > SAMPLES_KEPT) samples.shift()
  }
  // Where the truck is now: the host only sends telemetry when it changes, so a parked truck may send
  // nothing more for a long while.
  const current = useLive.getState().telemetry
  if (current) add(current)
  useLive.subscribe((state, previous) => {
    if (state.telemetry && state.telemetry !== previous.telemetry) add(state.telemetry)
  })
}

/** The paint for `appearance`: the colours the cab or the phone has chosen, the whole ground (the look's quieting
 * is applied by the look rules, not here). */
function paintOf(appearance: Appearance, quiet = false): MapPaint {
  return { appearance, colours: useCabin.getState().mapColours, quiet }
}

function create(data: MapData, paint: MapPaint): LiveMap {
  const element = document.createElement('div')
  element.className = 'road-map'
  addSeaProtocol(maplibregl)
  const map = new maplibregl.Map({
    container: element,
    style: mapStyle(paint, data),
    center: data.centre,
    zoom: 15,
    pitch: PITCH,
    maxPitch: 80,
    // Tilted that far the map reaches the horizon: keep the tiles it holds in check (the phone).
    maxTileCacheSize: 48,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    maxBounds: cameraBounds(data),
    // Gestures are switched on only where the map can be moved (setInteractive).
    interactive: false,
    // Turning (right-drag) keeps the tilt.
    pitchWithRotate: false,
    attributionControl: false,
    fadeDuration: 0,
    canvasContextAttributes: { antialias: true },
    // The map's files with the headers their server wants (mapFetch.ts: the phone page's token; none on the cab).
    transformRequest: transformMapRequest,
  })

  // Added to the map when in range and clear of more important names (showLabels). Each says what
  // labelLines gives: the name in the player's language, under the place's own where that's in another
  // script.
  const measure = document.createElement('canvas').getContext('2d')
  const fontFamily = getComputedStyle(document.body).fontFamily
  const font = (size: number) => `600 ${size}px ${fontFamily}`
  const textWidth = (text: string, size: number) => {
    if (!measure) return text.length * size * 0.6
    measure.font = font(size)
    return measure.measureText(text).width
  }
  const lines = [...data.labels]
    .sort((a, b) => b.population - a.population)
    .map((label) => ({ label, ...labelLines(label.name, label.localized) }))
  const measured = ({ first, second }: { first: string; second: string | null }) => {
    const [size, secondSize] = [LABEL_SIZE * nameScale(), LABEL_SECOND_SIZE * nameScale()]
    return {
      width: Math.max(textWidth(first, size), second ? textWidth(second, secondSize) : 0) + LABEL_HALO * 2,
      height: (size + (second ? secondSize : 0)) * 1.2 + LABEL_HALO * 2,
    }
  }
  const labels = lines.map(({ label, first, second }) => {
    const element = document.createElement('div')
    element.className = `map-label map-label-${label.kind}`
    const line = (text: string, className: string) => {
      const span = document.createElement('span')
      span.className = className
      span.textContent = text
      element.append(span)
    }
    line(first, 'map-label-first')
    if (second) line(second, 'map-label-second')
    const marker = new maplibregl.Marker({ element, pitchAlignment: 'viewport', rotationAlignment: 'viewport' })
    return { marker: marker.setLngLat(label.at), at: label.at, ...measured({ first, second }) }
  })
  // Measured again once the type for every name is in: the fonts for other scripts load only when a page
  // first needs them, and until then the sizes are a fallback font's.
  const allText = lines.map(({ first, second }) => `${first} ${second ?? ''}`).join(' ')
  Promise.all([document.fonts.load(font(LABEL_SIZE), allText), document.fonts.load(font(LABEL_SECOND_SIZE), allText)])
    .then(() => {
      lines.forEach((line, index) => Object.assign(labels[index], measured(line)))
      created.labelsPlacedFor = null
    })
    .catch(() => {})

  const puckElement = document.createElement('div')
  puckElement.className = 'map-puck'
  puckElement.innerHTML = puckMarkup()
  const puck = new PuckMarker(puckElement)
  const destinationElement = document.createElement('div')
  destinationElement.className = 'map-destination'
  destinationElement.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 21V4.2c3.6-1.9 6.6 1.6 11 0v8.6c-4.4 1.6-7.4-1.9-11 0" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>'
  const destination = new maplibregl.Marker({
    element: destinationElement,
    pitchAlignment: 'viewport',
    rotationAlignment: 'viewport',
  })

  const raised = data.raised ? raisedRoads(map, data.raised, () => created.painted) : null
  raised?.setShown(useCabin.getState().mapRoads)
  const meshes = data.meshes ? buildingMeshes(map, data.meshes, () => created.painted) : null
  meshes?.setShown(useCabin.getState().mapBuildings)
  const created: LiveMap = {
    data,
    map,
    element,
    raised,
    meshes,
    puckHeight: 0,
    puck,
    destination,
    routeShown: null,
    progress: null,
    canopies: { hidden: '', at: -Infinity },
    labels,
    wanted: paint,
    painted: paint,
    garagesShown: null,
    lookShown: null,
    rules: null,
    marksShown: null,
    playersShown: 0,
    playersDrawn: 0,
    viewTold: 0,
    ahead: null,
    aheadTold: 0,
    aheadShown: null,
    routePlaces: { places: undefined, told: -Infinity, route: null },
    city: { is: false, amount: 0 },
    camera: null,
    turning: null,
    puckBearing: null,
    destinationLabel: '',
    mode: 'follow',
    interactive: false,
    pressed: false,
    touched: 0,
    overview: false,
    routeOverview: false,
    overviewAt: 0,
    offeredPick: null,
    zoomOffset: 0,
    browsedFrom: 0,
    glide: null,
    northUp: false,
    labelsPlacedFor: null,
    kept: '',
    keptAt: 0,
  }
  // Place icons are drawn when the map first needs each (placeIcons.ts), and again once the type for their
  // names is in.
  map.on('styleimagemissing', ({ id }: { id: string }) => {
    const pixelRatio = window.devicePixelRatio || 1
    if (id === NO_ENTRY_ICON && !map.hasImage(id)) {
      map.addImage(id, drawNoEntry(pixelRatio), { pixelRatio })
      return
    }
    if (!map.hasImage(id)) {
      const lane = parseLaneArrow(id)
      if (lane) return map.addImage(id, drawLaneArrow(lane.mask, lane.lit, pixelRatio), { pixelRatio })
      if (id === SIGNAL_ICON) return map.addImage(id, drawSignal(pixelRatio), { pixelRatio })
      if (id === TURN_HEAD_ICON) return map.addImage(id, drawTurnHead(pixelRatio), { pixelRatio })
      if (id === CHEVRON_ICON) return map.addImage(id, drawChevron(pixelRatio), { pixelRatio })
      const stop = parseStopPin(id)
      if (stop) return map.addImage(id, drawStopPin(stop, STOP_PIN_FILL, pixelRatio), { pixelRatio })
    }
    const icon = parsePlaceIcon(id)
    if (!icon || map.hasImage(id)) return
    map.addImage(
      id,
      drawPlaceIcon(icon.kind, icon.name, created.painted.appearance, pixelRatio, fontFamily, nameScale()),
      {
        pixelRatio,
      },
    )
  })
  document.fonts.ready.then(() => redrawPlaceIcons(created)).catch(() => {})
  // The player's text size changed: once it has settled (a drag along the slider passes several), the names
  // measured again for where they fit, and the places' images let go of. Drawn anew at the new size only as the
  // tiles laid out again ask for them (styleimagemissing, above): the map keeps every place it has shown, and
  // drawing them all again (some 2 ms each) held the cab up for a second at each step.
  let resized: ReturnType<typeof setTimeout> | undefined
  stopTextSize?.()
  stopTextSize = useCabin.subscribe((state, before) => {
    if (state.mapBuildings !== before.mapBuildings) {
      created.lookShown = null
    }
    if (state.mapRoads !== before.mapRoads) raised?.setShown(state.mapRoads)
    if (state.textSize === before.textSize) return
    clearTimeout(resized)
    resized = setTimeout(() => {
      lines.forEach((line, index) => Object.assign(labels[index], measured(line)))
      created.labelsPlacedFor = null
      for (const id of map.listImages()) {
        if (parsePlaceIcon(id)?.name) map.removeImage(id)
      }
    }, TEXT_SIZE_SETTLE_MS)
  })
  map.once('style.load', () => {
    created.lookShown = null
    created.marksShown = null
  })
  listen(created)
  if (touchGestures) listenToTouch(created)
  restoreView(created)
  // The measurement (phone/wobble.ts) reaches the map and its puck here, in development builds only.
  if (import.meta.env.DEV) Object.assign(window, { __liveMap: { map, puck } })
  return created
}

/** How often the view is looked at to be kept, ms. */
const KEEP_EVERY_MS = 500

/** The view the player left the map in, kept from before (a hot reload, a reload, a restart): their
 * follow zoom, and where they'd browsed to (with the full while to look again before it glides back). */
function restoreView(target: LiveMap) {
  const saved = loadView()
  if (!saved) return
  target.zoomOffset = clampZoomOffset(saved.zoomOffset)
  if (saved.browse) {
    const { center, zoom, bearing, pitch, from } = saved.browse
    target.map.jumpTo({ center, zoom, bearing, pitch })
    browse(target)
    target.browsedFrom = from
  }
  target.kept = JSON.stringify(viewOf(target))
}

/** Keeps the view, now and then, when it has changed. */
function keepView(target: LiveMap, now: number) {
  if (now - target.keptAt < KEEP_EVERY_MS) return
  target.keptAt = now
  const view = JSON.stringify(viewOf(target))
  if (view === target.kept) return
  target.kept = view
  saveView(JSON.parse(view) as SavedView)
}

function viewOf({ map, mode, zoomOffset, browsedFrom }: LiveMap): SavedView {
  const browse =
    mode === 'browse'
      ? {
          center: map.getCenter().toArray() as [number, number],
          zoom: map.getZoom(),
          bearing: map.getBearing(),
          pitch: map.getPitch(),
          from: browsedFrom,
        }
      : null
  return { zoomOffset, browse }
}

/** The player's hands on the map. */
function listen(target: LiveMap) {
  const { map } = target
  const canvas = map.getCanvasContainer()
  canvas.addEventListener('mousedown', () => {
    if (!target.interactive) return
    target.pressed = true
    target.touched = performance.now()
  })
  window.addEventListener('mouseup', () => {
    target.pressed = false
  })
  // Dragging or turning it leaves the truck behind.
  const leave = (event: { originalEvent?: unknown }) => {
    if (event.originalEvent && target.interactive) browse(target)
  }
  map.on('dragstart', leave)
  map.on('rotatestart', leave)
  // The compass (MapControls.tsx) turns with the map.
  map.on('rotate', () => tellBearing(map.getBearing()))
  // A route offered tapped (Directions): picked, as its row on the card is.
  map.on('click', (event) => {
    if (target.interactive && target.offeredPick) pickOffered(target, event.point, target.offeredPick)
    else if (target.interactive && useMapBrowsing.getState().browsing) pickPlaceAt(target, event.point)
  })
  map.on('move', (event) => {
    if (event.originalEvent) {
      target.touched = performance.now()
      // A hand on the overview makes it a browse like any other (and its own 15 s).
      if (target.routeOverview) endOverview(target)
    }
  })
  // The wheel, while following: closer or further, still following. (Browsing, MapLibre zooms.)
  canvas.addEventListener(
    'wheel',
    (event) => {
      if (!target.interactive) return
      target.touched = performance.now()
      if (target.mode !== 'browse') {
        target.zoomOffset = clampZoomOffset(target.zoomOffset - (event.deltaY / 120) * WHEEL_ZOOM)
      }
    },
    { passive: true },
  )
}

/** The map takes a touch screen's own gestures too (the phone page: `enableTouchGestures`). */
let touchGestures = false

/**
 * For a touch screen (the phone page; the cab has a mouse): pinching zooms and turns the map, which leaves the truck
 * behind as a drag does, and a finger held on it holds the following camera still so a drag can start, as a mouse
 * button does. From now on, for this map and any made after it.
 */
export function enableTouchGestures(): void {
  if (touchGestures) return
  touchGestures = true
  if (live) listenToTouch(live)
}

function listenToTouch(target: LiveMap) {
  const { map } = target
  const canvas = map.getCanvasContainer()
  canvas.addEventListener(
    'touchstart',
    () => {
      if (!target.interactive) return
      target.pressed = true
      target.touched = performance.now()
    },
    { passive: true },
  )
  const lifted = (event: TouchEvent) => {
    if (event.touches.length === 0) target.pressed = false
  }
  window.addEventListener('touchend', lifted, { passive: true })
  window.addEventListener('touchcancel', lifted, { passive: true })
  map.touchZoomRotate.enable()
  map.on('zoomstart', (event: { originalEvent?: unknown }) => {
    if (event.originalEvent && target.interactive && target.mode !== 'browse') browse(target)
  })
}

function browse(target: LiveMap) {
  // Measured from here (a glide back cut short may have moved the zoom already: that's no choice).
  target.browsedFrom = target.map.getZoom()
  target.mode = 'browse'
  target.glide = null
  target.touched = performance.now()
  // Browsing, the wheel zooms around the cursor, like any desktop map.
  target.map.scrollZoom.enable()
  target.routeOverview = false
  useMapBrowsing.setState({ browsing: true, overview: false })
}

/** The overview becomes an ordinary browse (a drag or a pinch on it): the map stays where it is. */
function endOverview(target: LiveMap) {
  target.routeOverview = false
  useMapBrowsing.setState({ overview: false })
}

function follow(target: LiveMap) {
  target.mode = 'follow'
  target.glide = null
  target.map.scrollZoom.disable()
  // North up, the arrow stays: it brings the chase view back.
  useMapBrowsing.setState({ browsing: target.northUp, overview: false })
}

/** Switches the gestures for the screen showing the map: the Maps app moves it, the Dashboard doesn't. */
function setInteractive(target: LiveMap, interactive: boolean) {
  target.interactive = interactive
  const { map } = target
  for (const handler of [map.dragPan, map.dragRotate]) {
    if (interactive) handler.enable()
    else handler.disable()
  }
  if (!interactive) {
    target.pressed = false
    follow(target)
    // Straight onto the truck.
    target.camera = null
  }
}

/**
 * Restyles the map to the wanted appearance, if it isn't already. Called every frame: until the style
 * itself has loaded, MapLibre refuses paint changes, and the next frame tries again. (Its "is the style
 * loaded" check also waits for every tile, which never settles while driving: a switch made then was lost.)
 */
function syncAppearance(target: LiveMap) {
  // The colours may change under the page (the settings), with no call here.
  const colours = useCabin.getState().mapColours
  if (target.wanted.colours !== colours) target.wanted = { ...target.wanted, colours }
  if (paintKey(target.painted) === paintKey(target.wanted)) return
  try {
    for (const { layer, property, value } of paintFor(target.wanted, Boolean(target.map.getSource(SURFACE_SOURCE)))) {
      target.map.setPaintProperty(layer, property, value)
    }
    target.painted = target.wanted
    // Names' colours follow the appearance.
    redrawPlaceIcons(target)
  } catch {
    // The style is still loading.
  }
}

/**
 * The look the map is drawn in (mapLooks.ts): its buildings (flat, raised or none), the route's glow, the places shown
 * and the quiet palette (`wanted.quiet`, which syncAppearance paints). Called every frame; it redraws when the look, the
 * buildings setting or the appearance change, and retries each frame until the style has loaded. Browsing the map away
 * from the truck, the phone's whole-route view and the routes offered before Go are all the overview.
 */
function syncLook(target: LiveMap) {
  const state = useCabin.getState()
  const look = activeLook(state.mapLook, useMapBrowsing.getState().browsing || target.overview)
  const appearance = target.wanted.appearance
  const filter = usePlaceFilter.getState().kinds
  const key = `${look}|${state.mapBuildings}|${appearance}|${filter?.join(',') ?? '*'}`
  if (target.lookShown === key) return
  const rules = lookRules(look, state.mapBuildings, appearance, filter)
  try {
    if (!target.map.getLayer(BUILDING_LAYER) || !target.map.getLayer(BUILDING_FLAT_LAYER)) return
    const visibility = (shown: boolean) => (shown ? 'visible' : 'none')
    target.map.setLayoutProperty(BUILDING_LAYER, 'visibility', visibility(rules.buildings === 'raised'))
    target.map.setLayoutProperty(BUILDING_FLAT_LAYER, 'visibility', visibility(rules.buildings === 'flat'))
    target.map.setLayoutProperty('route-glow', 'visibility', visibility(rules.routeGlow))
    for (const layer of ['places', 'places-badges']) target.map.setFilter(layer, placeFilter(rules.placeKinds))
    target.meshes?.setShown(rules.buildings === 'raised')
    target.wanted = { ...target.wanted, quiet: rules.quiet }
    target.rules = rules
    target.marksShown = null
    target.lookShown = key
  } catch {
    // The style is still loading.
  }
}

/**
 * The marks on the route (routeMarks.ts): the next turn's arrow, the lane arrows before it and the traffic lights, as the
 * look's rules allow. Redrawn only when the route (or what the host has found for it), the node ahead, the look or which
 * marks are due at this distance changes: not each frame.
 */
function syncRouteMarks(target: LiveMap) {
  const { rules } = target
  const source = target.map.getSource<GeoJSONSource>(ROUTE_MARKS_SOURCE)
  if (!rules || !source) return
  const { route, routeNext, routeStops, telemetry } = useLive.getState()
  const distanceLeft = telemetry?.navigationDistance ?? 0
  const turn = route ? nextTurn(route, routeNext, distanceLeft) : null
  const on = (flag: boolean) => (flag ? '1' : '0')
  // On a turn's line, the truck eats it from behind: redrawn each metre or so there (routeMarks.ts `fromNearest`).
  const progress = target.progress
  const onArrow =
    rules.turnArrow && progress && route?.maneuvers.some((maneuver) => Math.abs(maneuver.node - progress.span) <= 1)
  const key = [
    route?.id,
    routeNext,
    target.lookShown,
    marksBand(turn?.distance ?? null),
    routeStops.join('.'),
    on(rules.turnArrow) + on(rules.trafficLights) + on(rules.laneArrows),
    onArrow ? `${progress.span}.${Math.round(progress.at[0])}.${Math.round(progress.at[1])}` : '',
  ].join(':')
  if (target.marksShown?.key === key && target.marksShown.route === route) return
  target.marksShown = { key, route }
  const heights = target.routeShown?.heights
  const marks =
    route && distanceLeft > 0
      ? routeMarks(
          { ...route, stops: routeStops },
          routeNext,
          distanceLeft,
          rules,
          target.routeShown?.spans,
          progress ?? undefined,
          heights && ((point) => heights.get(point)),
        )
      : null
  source.setData(marks ?? NO_LINE)
  const shown = target.routeShown
  if (shown) {
    shown.arrowRaised = marks?.raised ?? []
    showRaisedRoute(target)
  }
}

/** Shows the player's own garages as theirs (the host reads them from their save), once they change.
 * Like the appearance, retried each frame until the style has loaded. */
function syncGarages(target: LiveMap) {
  const owned = useLive.getState().ownedGarages
  const key = owned.join(',')
  if (target.garagesShown === key) return
  try {
    for (const { layer, value } of placeImagesFor(owned)) target.map.setLayoutProperty(layer, 'icon-image', value)
    target.garagesShown = key
  } catch {
    // The style is still loading.
  }
}

/** How often (ms) the part of the map shown is told TruckersMP's reader, and the other players drawn. */
const VIEW_TOLD_EVERY = 500
const PLAYERS_DRAWN_EVERY = 33
/** How far behind the feed's clock (s) the further trucks are drawn: between places it has given, never
 * guessing ahead (guessing ahead went back and forth: owner 2026-10-21). Read every 3 s (truckersmp.ts), each
 * truck's newest place is up to 3 s older than the read, and the feed lags a second or two: 5 s keeps one
 * place ahead to slide to. */
const PLAYERS_BEHIND = 5
/** How far (m) round its centre the part of the map shown reaches at most (tilted, it sees to the horizon). */
const VIEW_REACH = 20000

/** The part of the map shown (the game's x and z), at most [`VIEW_REACH`] round its centre. */
function viewArea(map: maplibregl.Map): Area {
  const bounds = map.getBounds()
  const [x0, z0] = fromLngLat(bounds.getWest(), bounds.getNorth())
  const [x1, z1] = fromLngLat(bounds.getEast(), bounds.getSouth())
  const [cx, cz] = fromLngLat(map.getCenter().lng, map.getCenter().lat)
  return [
    Math.max(Math.min(x0, x1), cx - VIEW_REACH),
    Math.max(Math.min(z0, z1), cz - VIEW_REACH),
    Math.min(Math.max(x0, x1), cx + VIEW_REACH),
    Math.min(Math.max(z0, z1), cz + VIEW_REACH),
  ]
}

/** Draws TruckersMP's other players smoothly (owner 2026-10-21): those around the player where TruckersMP's
 * SDK has them now (the plugin's, as the game draws them); the rest each where it was [`PLAYERS_BEHIND`]
 * seconds ago on the feed's clock, between the places the feed gave it (truckersmp.ts). Tells the reader the
 * part of the map shown (none: nothing is read for it). */
function syncPlayers(target: LiveMap, now: number) {
  if (now - target.viewTold >= VIEW_TOLD_EVERY) {
    target.viewTold = now
    setMapView(hosts.length > 0 ? viewArea(target.map) : null)
  }
  const { tracks, clock } = useTruckersMp.getState()
  const around = useLive.getState().nearby?.players ?? []
  if (hosts.length === 0 || now - target.playersDrawn < PLAYERS_DRAWN_EVERY) return
  // None to draw, and none drawn: nothing to do.
  if (tracks.size === 0 && around.length === 0 && target.playersShown === 0) return
  const source = target.map.getSource<GeoJSONSource>(PLAYERS_SOURCE)
  // The style still loading: next frame.
  if (!source) return
  target.playersDrawn = now
  const point = (x: number, z: number) => ({
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'Point' as const, coordinates: toLngLat(x, z) },
  })
  // Around the player, as the SDK has them; the feed's own place for them left out.
  const close = new Set(around.map(([id]) => id))
  const t = now / 1000 + (clock ?? 0) - PLAYERS_BEHIND
  const features = [
    ...around.map(([, x, z]) => point(x, z)),
    ...[...tracks].filter(([id]) => !close.has(id)).map(([, samples]) => point(...trackAt(samples, t))),
  ]
  target.playersShown = features.length
  source.setData({ type: 'FeatureCollection', features })
}

/** How far ahead along the route driven (m, the world's own: about 20 minutes' drive) its traffic is shown. */
const TRAFFIC_AHEAD = 25000
/** How often (ms) the route ahead is worked out again, for its traffic. */
const AHEAD_EVERY = 2000
/** How far off a raised road's height the truck can be and still be on it, m: less than a road under it is. */
const TRUCK_ON_SURFACE = 3
/** How quickly the puck goes up to and down from a raised road, ms. */
const PUCK_RISE_MS = 200

/** Under TruckersMP, driving a route: the traffic on the route ahead, over its blue line (owner 2026-10-21),
 * from the trucks along it (truckersmp.ts reads its corridor). While routes are offered, theirs is shown
 * instead (Destinations.tsx). */
function syncRouteTraffic(target: LiveMap, now: number) {
  if (target.overview) return
  const shown = target.routeShown
  const progress = target.progress
  if (!useLive.getState().truckersmp || !shown?.route || !progress) {
    if (target.ahead) {
      target.ahead = null
      target.aheadShown = null
      setRouteAhead(null)
      showTraffic([])
    }
    return
  }
  if (!target.ahead || now - target.aheadTold >= AHEAD_EVERY) {
    target.aheadTold = now
    target.ahead = routeAhead(shown.spans, progress.span, TRAFFIC_AHEAD)
    target.aheadShown = null
    setRouteAhead(corridorOf(target.ahead))
  }
  const { aheadAlong } = useTruckersMp.getState()
  if (aheadAlong !== target.aheadShown) {
    target.aheadShown = aheadAlong
    showTraffic(trafficAlong(target.ahead, aheadAlong))
  }
}

/**
 * The label under the flag at the route's end: where the job's cargo is picked up, or dropped off, and the company and
 * the city (owner 2026-11-27: the drop-off point to be seen on the map). None without a job.
 */
function syncDestinationLabel(target: LiveMap) {
  const { job, chosenLanguage, gameLanguage } = useLive.getState()
  const text = stringsFor(languageOf(chosenLanguage ?? gameLanguage))
  const place = job?.active
    ? job.cargoLoaded
      ? { kicker: text.delivery, company: job.destinationCompany, city: job.destinationCity }
      : { kicker: text.pickup, company: job.sourceCompany, city: job.sourceCity }
    : null
  const title = place ? [place.company, place.city].filter(Boolean).join(' · ') : ''
  const key = place && title ? `${place.kicker}|${title}` : ''
  if (key === target.destinationLabel) return
  target.destinationLabel = key
  const element = target.destination.getElement()
  element.querySelector('.map-destination-label')?.remove()
  if (!place || !title) return
  const label = document.createElement('div')
  label.className = 'map-destination-label'
  const kicker = document.createElement('span')
  kicker.className = 'map-destination-kicker'
  kicker.textContent = place.kicker
  const name = document.createElement('span')
  name.textContent = title
  label.append(kicker, name)
  element.append(label)
}

/** The next fuel stop and the next place to rest on the route ahead (routePlaces.ts), for the phone's chips; none off
 * a route. */
export const useRouteAhead = createStore<{ fuel: Ahead | null; rest: Ahead | null }>()(() => ({
  fuel: null,
  rest: null,
}))

/** How often (ms) the stops along the route are worked out again: the truck moves, the stops pass behind it. */
const ROUTE_PLACES_EVERY = 5000

/**
 * Pins for the fuel and rest stops along the route ahead (they stay on the map zoomed out, where its own places
 * aren't drawn yet, style.ts routePlacesLayer) and the next of each for the phone's chips. Worked out from the
 * route and the truck's place on it every few seconds, or at once for a new route; none while routes are offered
 * (Directions shows its own), none off a route. The route overview keeps them: zoomed out for the whole route is
 * where they help.
 */
function syncRoutePlaces(target: LiveMap, now: number) {
  const state = target.routePlaces
  const shown = target.routeShown
  const progress = target.progress
  const route = shown?.route ?? null
  if (!shown || !route || !progress || target.overview) {
    if (state.route || useRouteAhead.getState().fuel || useRouteAhead.getState().rest) {
      state.route = null
      target.map.getSource<GeoJSONSource>(ROUTE_PLACES_SOURCE)?.setData(NO_LINE)
      useRouteAhead.setState({ fuel: null, rest: null })
    }
    return
  }
  if (state.route === route && now - state.told < ROUTE_PLACES_EVERY) return
  if (state.places === undefined) {
    // Asked for once: the answer sets `places`, and the next frame works the stops out.
    state.places = null
    if (target.data.places) {
      loadPlaces(target.data.places).then((places) => {
        state.places = places
        state.told = -Infinity
      })
    }
    return
  }
  const source = target.map.getSource<GeoJSONSource>(ROUTE_PLACES_SOURCE)
  if (!source || !state.places) return
  state.told = now
  state.route = route
  const ahead = placesAhead(
    state.places.filter((place) => ROUTE_PLACE_KINDS.includes(place.kind)),
    shown.spans,
    progress,
  )
  source.setData({ type: 'FeatureCollection', features: routePlaceFeatures(ahead) })
  useRouteAhead.setState(nextStopsAhead(ahead))
}

/** Shows the traffic on the route previewed (traffic.ts: TruckersMP's), over it; none to clear it. */
export function showTraffic(stretches: readonly TrafficStretch[]) {
  const source = live?.map.getSource<GeoJSONSource>(TRAFFIC_SOURCE)
  if (!source) return
  source.setData({
    type: 'FeatureCollection',
    features: stretches
      .filter(({ line }) => line.length > 1)
      .map(({ line, level }) => ({
        type: 'Feature',
        properties: { level },
        geometry: { type: 'LineString', coordinates: line.map(([x, z]) => toLngLat(x, z)) },
      })),
  })
}

/** Draws the place icons the map has again, for its appearance (names' colours) and type. */
function redrawPlaceIcons({ map, painted }: LiveMap) {
  const pixelRatio = window.devicePixelRatio || 1
  const fontFamily = getComputedStyle(document.body).fontFamily
  for (const id of map.listImages()) {
    const icon = parsePlaceIcon(id)
    if (icon?.name) {
      map.updateImage(id, drawPlaceIcon(icon.kind, icon.name, painted.appearance, pixelRatio, fontFamily, nameScale()))
    }
  }
}

/** The screens showing the map, latest last: it's in the latest, and goes back when that one closes. */
const hosts: { element: HTMLElement; interactive: boolean }[] = []
let frame: number | null = null

/**
 * Shows the live map in `host` and follows the truck there (letting the player move it if `interactive`),
 * until the returned function is called (the map then stays alive, ready for the next screen).
 */
export function showLiveMap(
  host: HTMLElement,
  data: MapData,
  appearance: Appearance,
  interactive: boolean,
): () => void {
  collectSamples()
  if (live?.data !== data) {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    live?.map.remove()
    live = create(data, paintOf(appearance))
    // Development: the map, for inspecting it from the browser's console.
    if (import.meta.env.DEV)
      Object.assign(window, { cabdeckMap: live.map, cabdeckRaised: live.raised, cabdeckMeshes: live.meshes })
  }
  live.wanted = paintOf(appearance, live.wanted.quiet)
  syncAppearance(live)
  const entry = { element: host, interactive }
  hosts.push(entry)
  place()
  return () => {
    hosts.splice(hosts.lastIndexOf(entry), 1)
    place()
  }
}

/** Puts the map in the latest screen showing it, following the truck while any does. */
function place() {
  if (!live) return
  const current = live
  const host = hosts.at(-1)
  if (!host) {
    current.element.remove()
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    return
  }
  if (current.element.parentElement !== host.element) {
    host.element.appendChild(current.element)
    current.map.resize()
    // Straight onto the truck, without easing in from wherever the camera was.
    current.camera = null
  }
  if (current.interactive !== host.interactive) setInteractive(current, host.interactive)
  if (frame === null) {
    let lastFrame = performance.now()
    const display = displayClock()
    frame = requestAnimationFrame(function step(now) {
      frame = requestAnimationFrame(step)
      // On every display frame, or evenly every few on a fast one (frameCap.ts): each frame drawn here redraws every
      // 3D building in view (a player's log, 2026-10-27: the cab page's share up to 4x in towns), and the host hands
      // the game a new one in each of its 60 a second only if they come evenly and more often than that.
      const frameMs = display.tick(now)
      if (!mapFrameDue(now, lastFrame, frameMs)) return
      const dt = Math.min(now - lastFrame, 100)
      lastFrame = now
      syncLook(current)
      syncAppearance(current)
      syncGarages(current)
      syncPlayers(current, now)
      syncRouteTraffic(current, now)
      syncDestinationLabel(current)
      syncRoute(current, now)
      syncRouteMarks(current)
      syncRoutePlaces(current, now)
      syncCanopies(current, now)
      current.raised?.update(now)
      syncSeeThrough(current, now)
      current.meshes?.update(now)
      updateCamera(current, now, dt)
      showLabels(current)
      keepView(current, now)
    })
  }
}

/** How near a tap (px) picks a route offered: a finger's width either side of its line. */
const OFFERED_TAP = 16
/** The layers a place's pin is drawn in (style.ts). */
const PLACE_LAYERS = ['places', 'places-badges', 'route-places']
/** How far from a tap a pin still counts as tapped (CSS px). */
const PIN_TAP = 12

/**
 * Browsing, a tap on a place's pin picks that place (design 09 step 9): the pin's kind and position find it in the
 * map's loaded places (mapPick.ts placeAt), and the screen opens its card (useMapPick).
 */
function pickPlaceAt(target: LiveMap, point: { x: number; y: number }) {
  const { map } = target
  const layers = PLACE_LAYERS.filter((id) => map.getLayer(id))
  if (layers.length === 0 || !target.data?.places) return
  const hits = map.queryRenderedFeatures(
    [
      [point.x - PIN_TAP, point.y - PIN_TAP],
      [point.x + PIN_TAP, point.y + PIN_TAP],
    ],
    { layers },
  )
  const pins = hits.flatMap((hit) => {
    const kind = hit.properties?.kind
    const at = hit.geometry.type === 'Point' ? hit.geometry.coordinates : null
    return typeof kind === 'string' && at ? [{ kind, at: [at[0], at[1]] as [number, number] }] : []
  })
  if (pins.length === 0) return
  void loadPlaces(target.data.places).then((places) => {
    if (!places) return
    for (const pin of pins) {
      const place = placeAt(places, pin.kind, pin.at)
      if (place) return pickPlace(place)
    }
  })
}

/** The layers the routes offered are drawn in (style.ts). */
const OFFERED_LAYERS = ['offered-picked', 'offered-picked-casing', 'offered', 'offered-casing']

/** Picks the route offered whose line is under `point`: where the one picked runs too (a road they share), it
 * stays picked. */
function pickOffered(target: LiveMap, point: { x: number; y: number }, pick: (index: number) => void) {
  const { map } = target
  const layers = OFFERED_LAYERS.filter((id) => map.getLayer(id))
  if (layers.length === 0) return
  const hits = map.queryRenderedFeatures(
    [
      [point.x - OFFERED_TAP, point.y - OFFERED_TAP],
      [point.x + OFFERED_TAP, point.y + OFFERED_TAP],
    ],
    { layers },
  )
  const indices = hits.map((hit) => hit.properties?.index).filter((index): index is number => typeof index === 'number')
  if (indices.length === 0 || hits.some((hit) => hit.properties?.picked === true)) return
  pick(indices[0])
}

/** How far the map's left edge is covered by the search panel (px, in the map's own units): the routes
 * offered are framed beside it. */
function panelCover(map: maplibregl.Map): number {
  const container = map.getContainer()
  const box = container.getBoundingClientRect()
  const panel = document.querySelector('.map-tile .map-search')?.getBoundingClientRect()
  if (!panel || box.width === 0) return 0
  // The screen may be scaled: the map's padding is in its own pixels.
  return Math.max(0, (panel.right - box.left) * (container.clientWidth / box.width))
}

/** Shows the routes offered before Go (`lines`, `[x, z]` metres each), `picked` in the route's blue over the
 * others, `onPick` called with a route's index as its line is tapped; none to clear them. */
export function showOfferedRoutes(lines: Point[][], picked: number | null, onPick?: (index: number) => void) {
  const source = live?.map.getSource<GeoJSONSource>(OFFERED_SOURCE)
  if (!live || !source) return
  live.offeredPick = lines.length > 0 ? (onPick ?? null) : null
  // Offered, the map shows them all, from above (as Apple Maps' Directions), in the part the search panel
  // leaves free; gone, it's back on the truck.
  if (lines.length > 0 && !live.overview) {
    browse(live)
    live.overview = true
    // (A loop: a long route has too many points to spread into Math.min.)
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity]
    for (const [x, z] of lines.flat()) {
      ;[x0, x1, z0, z1] = [Math.min(x0, x), Math.max(x1, x), Math.min(z0, z), Math.max(z1, z)]
    }
    if (x0 < x1 || z0 < z1) {
      const [lng0, lat0] = toLngLat(x0, z1)
      const [lng1, lat1] = toLngLat(x1, z0)
      live.map.fitBounds(
        [
          [lng0, lat0],
          [lng1, lat1],
        ],
        {
          padding: { top: 60, right: 60, bottom: 60, left: panelCover(live.map) + 40 },
          pitch: 0,
          bearing: 0,
          duration: 900,
        },
      )
    }
  } else if (lines.length === 0 && live.overview) {
    live.overview = false
    // Back on the truck at the zoom the player had before the routes were offered: zooming out to show them
    // all was the map's doing, not a zoom they chose (owner 2026-10-21).
    live.browsedFrom = live.map.getZoom()
    recentreLiveMap()
  }
  // The picked one last: drawn over the others where they share roads.
  const order = lines
    .map((line, index) => ({ line, index, picked: index === picked }))
    .sort((a, b) => +a.picked - +b.picked)
  source.setData({
    type: 'FeatureCollection',
    features: order
      .filter(({ line }) => line.length > 1)
      .map(({ line, index, picked }) => ({
        type: 'Feature',
        properties: { picked, index },
        geometry: { type: 'LineString', coordinates: line.map(([x, z]) => toLngLat(x, z)) },
      })),
  })
}

/** The route as the map draws it, and where the truck is along it this frame (`null`: no route, or the
 * truck not placed on it yet). */
export function liveRouteProgress(): { spans: Spans; progress: Progress } | null {
  const spans = live?.routeShown?.spans
  const progress = live?.progress
  return spans && spans.length > 0 && progress ? { spans, progress } : null
}

export function setLiveMapAppearance(appearance: Appearance) {
  if (!live) return
  live.wanted = paintOf(appearance, live.wanted.quiet)
  syncAppearance(live)
}

/** Glides the map back onto the truck, behind it (the arrow): from a map moved away, or from north up. */
export function recentreLiveMap() {
  if (!live || (live.mode !== 'browse' && !live.northUp)) return
  if (live.routeOverview) {
    // The overview's zoom was the map's choice, not the player's: back at the zoom they follow at.
    live.browsedFrom = live.map.getZoom()
    live.routeOverview = false
  }
  live.northUp = false
  glideToTruck(live)
  useMapBrowsing.setState({ browsing: false, overview: false })
}

/** What `fitBounds` is given for `padding` round the route: MapLibre adds the map's own padding (the following camera's,
 * that puts the truck low) to it, so that is taken off again. */
function overviewInsets(map: maplibregl.Map, padding: { top: number; bottom: number; left: number; right: number }) {
  const wanted = roomFor(padding, map.getContainer())
  const own = map.getPadding()
  return {
    top: wanted.top - (own.top ?? 0),
    bottom: wanted.bottom - (own.bottom ?? 0),
    left: wanted.left - (own.left ?? 0),
    right: wanted.right - (own.right ?? 0),
  }
}

/**
 * Shows the whole route still ahead of the truck, from above, north up, in the part of the map the page's cards leave
 * free (`padding`, CSS px: the phone measures them, overview.ts). It stays OVERVIEW_MS, or until the player touches the
 * map, then goes back to the truck as it was following. Nothing without a route placed under the truck.
 */
export function overviewLiveMap(padding: { top: number; bottom: number; left: number; right: number }) {
  const spans = live?.routeShown?.spans
  const progress = live?.progress
  if (!live || !spans || !progress) return
  const bounds = routeBoundsAhead(spans, progress)
  if (!bounds) return
  browse(live)
  live.routeOverview = true
  live.overviewAt = performance.now()
  const [x0, z0, x1, z1] = bounds
  const [lng0, lat0] = toLngLat(x0, z1)
  const [lng1, lat1] = toLngLat(x1, z0)
  live.map.fitBounds(
    [
      [lng0, lat0],
      [lng1, lat1],
    ],
    { padding: overviewInsets(live.map, padding), pitch: 0, bearing: 0, duration: 900, maxZoom: 14 },
  )
  useMapBrowsing.setState({ browsing: true, overview: true })
}

/** Turns the map north up and looks down from above, following the truck still (the compass tapped, as
 * CarPlay's Maps does); the arrow appears, and brings the chase view back (owner 2026-10-21). */
export function northUpLiveMap() {
  if (!live || live.northUp) return
  live.northUp = true
  glideToTruck(live)
  useMapBrowsing.setState({ browsing: true })
}

/** Glides from where the map is to the following camera ([`updateCamera`]): behind the truck, or north up. */
function glideToTruck(target: LiveMap) {
  const { map } = target
  // A zoom the player chose while browsing (the wheel, the buttons) stays: the camera follows at it.
  if (target.mode === 'browse' && Math.abs(map.getZoom() - target.browsedFrom) > 0.01) {
    const speed = truckNow(performance.now())?.speed ?? 0
    target.zoomOffset = zoomOffsetFor(map.getZoom(), speed)
  }
  target.glide = {
    from: {
      center: map.getCenter().toArray() as [number, number],
      zoom: map.getZoom(),
      bearing: map.getBearing(),
      pitch: map.getPitch(),
    },
    fromTop: map.getPadding().top ?? 0,
    fromLeft: map.getPadding().left ?? 0,
    started: performance.now(),
  }
  target.mode = 'return'
  map.scrollZoom.disable()
}

/** Moves the map by `dx`, `dy` CSS pixels (the D-pad), as a drag would: browsing it, away from the truck. Only
 * where it can be moved (the Maps app, not the Dashboard). */
export function panLiveMap(dx: number, dy: number) {
  if (!live || !live.interactive) return
  browse(live)
  live.map.panBy([dx, dy], { duration: 250 })
}

/** Zooms in (1) or out (-1) a step: the following camera closer or further, or the browsed map. */
export function zoomLiveMap(direction: 1 | -1) {
  if (!live) return
  live.touched = performance.now()
  // Browsing, or with no truck to follow (none yet: the camera only follows one), the map itself zooms.
  const following = truckNow(performance.now()) !== null
  if (live.mode === 'browse' || !following) {
    live.map.easeTo({ zoom: live.map.getZoom() + direction, duration: 300 })
  } else {
    live.zoomOffset = clampZoomOffset(live.zoomOffset + direction)
  }
}

/**
 * Shows the place names that fit: only places near enough to matter at this zoom (the tilted view reaches
 * to the horizon, where everything far away would pile up, and the game's distances between cities are
 * short), and of those, none overlapping a more important one.
 */
function showLabels(target: LiveMap) {
  const { map, labels } = target
  const centre = map.getCenter().toArray() as [number, number]
  const { clientWidth: width, clientHeight: height } = map.getContainer()
  // Only when the view has changed: placing them projects every name.
  const view = `${centre} ${map.getZoom()} ${map.getBearing()} ${map.getPitch()} ${width}x${height}`
  if (view === target.labelsPlacedFor) return
  target.labelsPlacedFor = view
  const range = labelRange(map.getZoom(), width)
  const boxes = labels.map((label) => {
    if (metresBetween(centre, label.at) > range) return null
    const { x, y } = map.project(label.at)
    if (x < -label.width || x > width + label.width || y < -label.height || y > height + label.height) return null
    return { x, y, width: label.width, height: label.height }
  })
  const shown = placeLabels(boxes, LABEL_GAP)
  labels.forEach(({ marker }, index) => {
    const visible = marker.getElement().isConnected
    if (shown.has(index) && !visible) marker.addTo(map)
    else if (!shown.has(index) && visible) marker.remove()
  })
}

/** A unit direction on the ground (x east, z south) for a compass bearing (degrees). */
function along(bearing: number): Point {
  const radians = (bearing * Math.PI) / 180
  return [Math.sin(radians), -Math.cos(radians)]
}

/** A route source's data. */
type LineData = Parameters<GeoJSONSource['setData']>[0]

const NO_LINE: LineData = { type: 'FeatureCollection', features: [] }

/** The route's legs as lines, each `alt` (drawn in the alternate shade, routeLegs.ts) or not: a feature per leg. */
function legsData(legs: { alt: boolean; lines: Point[][] }[]): LineData {
  const features = legs
    .filter(({ lines }) => lines.length > 0)
    .map(({ alt, lines }) => ({
      type: 'Feature' as const,
      properties: { alt: alt ? 1 : 0 },
      geometry: {
        type: 'MultiLineString' as const,
        coordinates: lines.map((line) => line.map(([x, z]) => toLngLat(x, z))),
      },
    }))
  return features.length === 0 ? NO_LINE : { type: 'FeatureCollection', features }
}

/** The route line, in its stretches `lines`. */
function linesOf(lines: Point[][]): LineData {
  if (lines.length === 0) return NO_LINE
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'MultiLineString', coordinates: lines.map((line) => line.map(([x, z]) => toLngLat(x, z))) },
  }
}

/** How often the canopies over the truck are looked for, ms. */
const CANOPIES_EVERY_MS = 400

/**
 * Leaves the canopies the truck is under out of the raised buildings, and every other one in (owner
 * 2026-10-22: a filling station's or a border crossing's roof would cover the truck). From the tiles loaded;
 * the layer's filter changed only when they change.
 */
function syncCanopies(target: LiveMap, now: number) {
  const { canopies, map } = target
  if (now - canopies.at < CANOPIES_EVERY_MS || !map.getLayer(BUILDING_LAYER)) return
  canopies.at = now
  const truck = samples.at(-1)
  if (!truck) return
  const found = map.querySourceFeatures(MAP_SOURCE, {
    sourceLayer: 'building',
    filter: ['==', ['get', 'kind'], 'canopy'],
  })
  const shapes: Canopy[] = found.flatMap((feature) => {
    const id = feature.properties?.id
    const geometry = feature.geometry
    if (typeof id !== 'number') return []
    if (geometry.type === 'Polygon') return [{ id, rings: geometry.coordinates as [number, number][][] }]
    if (geometry.type === 'MultiPolygon') {
      return geometry.coordinates.map((rings: number[][][]) => ({ id, rings: rings as [number, number][][] }))
    }
    return []
  })
  const hidden = canopiesOver(shapes, toLngLat(truck.x, truck.z))
  const key = hidden.join(',')
  if (key === canopies.hidden) return
  canopies.hidden = key
  map.setFilter(BUILDING_LAYER, buildingFilter(hidden))
}

/**
 * Draws the game's GPS route (route.ts) as it changes, and the part ahead of the truck as it moves: the
 * rest of the route only when the truck reaches its next span, the head (to the end of the truck's span)
 * every half metre, so a parked truck leaves the map idle. Until the style has loaded, its sources aren't
 * there, and the next frame tries again.
 *
 * Behind the truck the route stays, in grey (docs/cabdeck-map-look.html): split as the blue is, the spans driven
 * drawn again with the rest (as the truck reaches the next span) and its own span's start to the truck with the head,
 * so each half metre sends the map two short lines, never the whole route. Split where the head starts, at the
 * truck's place on the route this frame (the phone's smoothed truck, there: the puck's), so it sits under the puck.
 */
function syncRoute(target: LiveMap, now: number) {
  const { map, destination } = target
  const rest = map.getSource<GeoJSONSource>(ROUTE_SOURCE)
  const head = map.getSource<GeoJSONSource>(ROUTE_HEAD_SOURCE)
  const done = map.getSource<GeoJSONSource>(ROUTE_DRIVEN_SOURCE)
  const tail = map.getSource<GeoJSONSource>(ROUTE_DRIVEN_TAIL_SOURCE)
  target.progress = null
  if (!rest || !head || !done || !tail) return
  const { route, routeNext, routeStops } = useLive.getState()
  if (target.routeShown?.route !== route) {
    target.routeShown = {
      route,
      spans: route ? routeSpans(route.nodes, route.paths, route.shifts) : [],
      restAfter: null,
      stopsKey: '',
      headFrom: null,
      heights: new Map(),
      heightsFor: null,
      restRaised: [],
      headRaised: [],
      doneRaised: [],
      tailRaised: [],
      arrowRaised: [],
    }
    // A new route (recalculated, or another): nothing driven of it yet, whatever was of the last.
    done.setData(NO_LINE)
    tail.setData(NO_LINE)
    const end = route?.nodes.at(-1)
    if (end) {
      destination.setLngLat(toLngLat(...end.position))
      if (!destination.getElement().isConnected) destination.addTo(map)
    } else {
      rest.setData(NO_LINE)
      head.setData(NO_LINE)
      target.raised?.showRoute([], [])
      destination.remove()
    }
  }
  const shown = target.routeShown
  // The raised roads the route is on come and go with the tiles round the view.
  if (route && target.raised && shown.heightsFor !== target.raised.tilesChanged()) {
    shown.heightsFor = target.raised.tilesChanged()
    shown.heights = routeHeights(shown.spans, route.heights, target.raised.surfaceAt)
    shown.restAfter = null
    shown.headFrom = null
  }
  const truck = truckNow(now)
  // The way the truck faces, on the ground (x east, z south), from its compass bearing.
  const facing = truck && along(bearingOf(truck.heading))
  const found = route && truck ? progressOf(shown.spans, routeNext, [truck.x, truck.z], facing ?? undefined) : null
  // Short of the route's start, the line runs from the truck to it, and the truck is shown where it is.
  const approach = found && truck && facing ? approachLine(shown.spans, found, [truck.x, truck.z], facing) : null
  target.progress = found && truck && approach ? { ...found, at: [truck.x, truck.z], distance: 0 } : found
  const progress = target.progress
  if (!progress) return
  const { heights } = shown
  const stopsKey = routeStops.join(',')
  if (progress.span !== shown.restAfter || shown.stopsKey !== stopsKey) {
    // The rest of the route in its legs (between the player's stops), each in its own shade.
    const legs = legLines(shown.spans, progress.span + 1, routeStops).map(({ leg, line }) => ({
      alt: isAltLeg(leg),
      ...cutRaised(line, (point) => heights.get(point) ?? 0),
    }))
    rest.setData(legsData(legs.map(({ alt, flat }) => ({ alt, lines: flat }))))
    shown.restRaised = legs.flatMap(({ raised }) => raised)
    shown.stopsKey = stopsKey
    const driven = cutRaised(drivenDone(shown.spans, progress.span), (point) => heights.get(point) ?? 0)
    done.setData(linesOf(driven.flat))
    shown.doneRaised = driven.raised
    shown.restAfter = progress.span
    shown.headFrom = null
  }
  const moved = shown.headFrom
    ? Math.hypot(progress.at[0] - shown.headFrom[0], progress.at[1] - shown.headFrom[1])
    : Infinity
  if (moved >= ROUTE_HEAD_STEP) {
    const line = approach ? [...approach, ...shown.spans[0].slice(1)] : headLine(shown.spans, progress)
    const atHeight = heightOnSpan(shown.spans[progress.span], progress, heights)
    const { flat, raised } = cutRaised(line, (point) => (point === progress.at ? atHeight : (heights.get(point) ?? 0)))
    head.setData(legsData([{ alt: isAltLeg(legOfSpan(routeStops, progress.span)), lines: flat }]))
    shown.headRaised = raised
    // Short of the route's start (the line runs from the truck to it), nothing of it is behind the truck yet.
    const behind = approach ? [] : drivenTail(shown.spans, progress)
    const driven = cutRaised(behind, (point) => (point === progress.at ? atHeight : (heights.get(point) ?? 0)))
    tail.setData(linesOf(driven.flat))
    shown.tailRaised = driven.raised
    shown.headFrom = progress.at
    showRaisedRoute(target)
  }
}

/** The route's stretches on raised roads, and the turn's line on them, to the raised roads' layer. */
function showRaisedRoute(target: LiveMap) {
  const shown = target.routeShown
  if (shown)
    target.raised?.showRoute(
      [...shown.headRaised, ...shown.restRaised],
      [...shown.doneRaised, ...shown.tailRaised],
      shown.arrowRaised,
    )
}

/** Has the 3D buildings fade where they hide the truck and the route ahead (buildingFade.ts): none in the overview. */
function syncSeeThrough(target: LiveMap, now: number) {
  const truck = target.overview ? null : truckNow(now)
  const shown = target.routeShown
  const progress = target.progress
  const line = shown && progress ? headLine(shown.spans, progress) : []
  target.meshes?.setSeeThrough(
    truck ? toLngLat(truck.x, truck.z) : null,
    stretchOf(line, SEE_AHEAD_METRES, SEE_SPOTS - 1).map(([x, z]) => toLngLat(x, z)),
  )
}

/** Further off the route's way than this (degrees), the truck goes its own way: reversing, turning round. */
const OFF_ROUTE_WAY = 50
/** How quickly the puck's way follows the route's, ms. */
const PUCK_TURN_TAU_MS = 140

/**
 * The way the puck faces (and the camera with it): on the route, the route's own way there (route.ts `routeBearing`),
 * as Apple Maps and Waze lock the arrow to the line (owner 2026-11-27: the truck's own heading, a few degrees off the
 * line's, made it look to slide across it); off it, or going against it, the truck's. Eased, so a bend never steps.
 */
function puckBearing(target: LiveMap, truck: number, dt: number): number {
  const { progress, routeShown } = target
  const route = progress && routeShown ? routeBearing(routeShown.spans, progress) : null
  const off = route === null ? 180 : Math.abs(((route - truck + 540) % 360) - 180)
  const weight = progress && off < OFF_ROUTE_WAY ? snapWeight(progress) : 0
  const wanted = route === null ? truck : truck + (((route - truck + 540) % 360) - 180) * weight
  const last = target.puckBearing ?? wanted
  const turned = last + (((wanted - last + 540) % 360) - 180) * Math.min(dt / PUCK_TURN_TAU_MS, 1)
  target.puckBearing = ((turned % 360) + 360) % 360
  return target.puckBearing
}

function updateCamera(target: LiveMap, now: number, dt: number) {
  const truck = truckNow(now)
  const { map, puck } = target
  if (!truck) return

  // The puck goes with the truck whatever the camera does: on the route, in the middle of its road.
  const shown: Point = target.progress ? snapToRoute(target.progress, [truck.x, truck.z]) : [truck.x, truck.z]
  const position = toLngLat(...shown)
  const bearing = puckBearing(target, bearingOf(truck.heading), dt)
  const rate = target.turning ? turnRate(target.turning.rate, target.turning.bearing, bearing, dt) : 0
  target.turning = { bearing, rate }
  puck.setLngLat(position).setRotation(bearing)
  if (target.raised) {
    // On a raised road, up there with it. Eased: a point off a road's edge isn't a drop.
    const surface = target.raised.surfaceAt(shown[0], shown[1], truck.y, TRUCK_ON_SURFACE)
    target.puckHeight += ((surface?.drawn ?? 0) - target.puckHeight) * Math.min(dt / PUCK_RISE_MS, 1)
    puck.setOffset(target.raised.screenLift(shown[0], shown[1], target.puckHeight))
    // The flag at the end of the route too, on the road the route ends on.
    const end = target.routeShown?.spans.at(-1)?.at(-1)
    if (end)
      target.destination.setOffset(target.raised.screenLift(end[0], end[1], target.routeShown?.heights.get(end) ?? 0))
  }
  if (!puck.getElement().isConnected) puck.addTo(map)

  if (target.mode === 'browse') {
    if (target.routeOverview) {
      if (now - target.overviewAt > OVERVIEW_MS) recentreLiveMap()
    } else if (!target.pressed && !target.overview && now - target.touched > AUTO_RECENTRE_MS) recentreLiveMap()
    return
  }

  // In a town the camera eases closer, higher-pitched and with the truck lower (camera.ts `cityLook`).
  target.city.is = inCity(target.city.is, useLive.getState().telemetry?.localScale ?? 0, truck.speed)
  target.city.amount = damp(target.city.amount, target.city.is ? 1 : 0, dt, CITY_TAU_MS)
  const container = map.getContainer().clientHeight
  const look = cityLook(target.city.amount, townLookFor(map.getContainer().clientWidth, container))
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoomForSpeed(truck.speed) + look.zoomBoost + target.zoomOffset))
  // What the page covers at the map's foot (the phone's sheet) is left out: the truck goes in the part above it.
  const bottom = Math.min(bottomInset, container * 0.8)
  const height = container - bottom
  // Behind the truck: facing its way, tilted, the truck low on the screen. North up: from above, the truck in
  // the middle.
  const wanted = target.northUp
    ? { bearing: 0, pitch: 0, top: 0 }
    : { bearing: leadBearing(bearing, rate), pitch: look.pitch, top: height * (look.puckFromTop - 0.5) * 2 }
  // The Maps app's column of cards at the left: the truck goes in what shows to its right.
  const left = target.interactive && !target.northUp ? leftCover(map.getContainer().clientWidth, container) : 0
  const padding = { top: wanted.top, bottom, left, right: 0 }

  if (target.mode === 'return' && target.glide) {
    // Towards where the following camera is now (the truck moves on while it glides).
    const t = (now - target.glide.started) / GLIDE_MS
    const eased = easeInOut(t)
    const towards = { center: position, zoom, bearing: wanted.bearing, pitch: wanted.pitch }
    const top = target.glide.fromTop + (wanted.top - target.glide.fromTop) * eased
    const glideLeft = target.glide.fromLeft + (padding.left - target.glide.fromLeft) * eased
    moveCamera(map, blendPose(target.glide.from, towards, eased), { ...padding, top, left: glideLeft })
    if (t >= 1) {
      follow(target)
      target.camera = { bearing: wanted.bearing, zoom }
    }
    return
  }

  target.camera = target.camera
    ? {
        bearing: dampBearing(target.camera.bearing, wanted.bearing, dt, BEARING_TAU_MS),
        zoom: damp(target.camera.zoom, zoom, dt, ZOOM_TAU_MS),
      }
    : { bearing: wanted.bearing, zoom }
  // Held still while a button is down, so a drag can start (moving the camera cancels it).
  if (target.pressed) return
  const pose = { center: position, bearing: target.camera.bearing, zoom: target.camera.zoom, pitch: wanted.pitch }
  moveCamera(map, pose, padding)
}

/**
 * Moves the map to `pose`, unless it's there already: every move draws the whole map again, so a parked
 * truck (and a camera that has settled) leaves the map, and the GPU the game shares, idle.
 */
function moveCamera(
  map: maplibregl.Map,
  pose: CameraPose,
  padding: { top: number; bottom: number; left: number; right: number },
) {
  const current = {
    center: map.getCenter().toArray() as [number, number],
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch(),
  }
  const now = map.getPadding()
  if (
    samePose(current, pose) &&
    Math.abs((now.top ?? 0) - padding.top) < 0.01 &&
    Math.abs((now.bottom ?? 0) - padding.bottom) < 0.01 &&
    Math.abs((now.left ?? 0) - padding.left) < 0.01
  )
    return
  map.jumpTo({ ...pose, padding })
}

// Development: when this module is replaced (Vite hot reload), the old map goes with it, so a new one
// doesn't land on top.
import.meta.hot?.dispose(() => {
  if (frame !== null) cancelAnimationFrame(frame)
  stopTextSize?.()
  live?.element.remove()
  live?.map.remove()
})

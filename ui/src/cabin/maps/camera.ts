/**
 * The driving camera: follows the truck smoothly between telemetry updates (~20 a second), heading up,
 * with the map's rotation damped so it never twitches, and zoomed out as the truck speeds up.
 */

export interface TruckSample {
  /** When it arrived, ms (performance.now()). */
  time: number
  x: number
  /** How high it is in the game, metres. */
  y: number
  z: number
  /** Turns, counter-clockwise from north (the game's telemetry). */
  heading: number
  /** m/s */
  speed: number
}

/** How far behind the latest sample the camera runs, so it always has two samples to move between. */
export const FOLLOW_DELAY_MS = 70

/** The truck's compass bearing in degrees (clockwise from north, as MapLibre's), from its heading. */
export function bearingOf(heading: number): number {
  return ((((1 - heading) * 360) % 360) + 360) % 360
}

/** The signed difference `to - from` between two bearings, -180..180. */
export function bearingDelta(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180
}

/** The truck at `time`, between the samples around it (the last one if `time` is past it). */
export function truckAt(samples: readonly TruckSample[], time: number): TruckSample | null {
  if (samples.length === 0) return null
  const last = samples[samples.length - 1]
  if (time >= last.time) return last
  for (let i = samples.length - 1; i > 0; i--) {
    const a = samples[i - 1]
    const b = samples[i]
    if (time >= a.time) {
      const t = b.time === a.time ? 1 : (time - a.time) / (b.time - a.time)
      const lerp = (u: number, v: number) => u + (v - u) * t
      // Turn the short way round.
      const turn = ((((b.heading - a.heading) % 1) + 1.5) % 1) - 0.5
      return {
        time,
        x: lerp(a.x, b.x),
        y: lerp(a.y, b.y),
        z: lerp(a.z, b.z),
        heading: (((a.heading + turn * t) % 1) + 1) % 1,
        speed: lerp(a.speed, b.speed),
      }
    }
  }
  return samples[0]
}

/** Zoom for a speed: close in town, further out on the motorway, so the road ahead keeps the same time. Past the
 * town's speeds it goes on easing out (to `FAST_EXTRA` levels more, from 65 to 100 km/h) so the open road shows
 * further ahead at motorway speed, as Google Maps' driving view does. */
export const FAST_EXTRA = 1.4
export function zoomForSpeed(speed: number): number {
  const kmh = Math.abs(speed) * 3.6
  const t = Math.min(1, Math.max(0, (kmh - 20) / 70))
  const eased = t * t * (3 - 2 * t)
  const f = Math.min(1, Math.max(0, (kmh - 65) / 35))
  return 17.2 - eased * 1.3 - f * f * (3 - 2 * f) * FAST_EXTRA
}

/** The truck's heading's turn rate (degrees a second) after `dt` ms, from its last `rate`, as a damped estimate. */
export function turnRate(rate: number, from: number, to: number, dt: number, tau = 600): number {
  if (dt <= 0) return rate
  const now = (bearingDelta(from, to) / dt) * 1000
  return damp(rate, now, dt, tau)
}

/** How far ahead the camera's bearing looks into a curve (s of the turn rate) and the most it leads (degrees). */
export const BEARING_LEAD_S = 0.3
export const BEARING_LEAD_MAX = 10
/** Turn rates under this (degrees a second) lean nothing: a straight road's steering wobble and the heading's noise
 * would sway the whole map side to side. Above it the lean grows in smoothly from zero. */
export const BEARING_LEAD_DEADBAND = 4

/** The bearing the camera aims at: the truck's, leaned into the turn it is making (the damping lags a turn). */
export function leadBearing(bearing: number, rate: number): number {
  const beyond = Math.sign(rate) * Math.max(0, Math.abs(rate) - BEARING_LEAD_DEADBAND)
  const lead = Math.min(BEARING_LEAD_MAX, Math.max(-BEARING_LEAD_MAX, beyond * BEARING_LEAD_S))
  return (((bearing + lead) % 360) + 360) % 360
}

/** Exponential smoothing towards `target` with time constant `tau` (ms): frame-rate independent. */
export function damp(current: number, target: number, dt: number, tau: number): number {
  return target + (current - target) * Math.exp(-dt / tau)
}

/** `damp` for bearings, the short way round. */
export function dampBearing(current: number, target: number, dt: number, tau: number): number {
  const next = current + bearingDelta(current, target) * (1 - Math.exp(-dt / tau))
  return ((next % 360) + 360) % 360
}

/** Where the map looks from: its centre (lng, lat), zoom, bearing (degrees) and tilt (degrees). */
export interface CameraPose {
  center: [number, number]
  zoom: number
  bearing: number
  pitch: number
}

/** How long recentring glides back onto the truck, ms. */
export const GLIDE_MS = 900

/** How long the map is left where it was moved before it recentres itself, ms (like CarPlay's). */
export const AUTO_RECENTRE_MS = 15_000

/** How long the phone's whole-route overview stays before the map goes back to the truck by itself, ms: longer than a
 * browse, since the player asked to look at the whole route and is reading it, not just having moved the map. */
export const OVERVIEW_MS = 20_000

/**
 * How far the player may zoom the following camera in or out from its speed-based zoom (zoom levels):
 * pulled out over a region, or in to a junction, without losing the camera's feel for speed.
 */
export const ZOOM_OFFSET_LIMITS: readonly [number, number] = [-4, 2]

export function clampZoomOffset(offset: number): number {
  return Math.min(ZOOM_OFFSET_LIMITS[1], Math.max(ZOOM_OFFSET_LIMITS[0], offset))
}

/**
 * The zoom offset that puts the following camera at `zoom` at this speed: a zoom the player chose while
 * browsing, kept when the map goes back to following (and still varying with speed from there).
 */
export function zoomOffsetFor(zoom: number, speed: number): number {
  return clampZoomOffset(zoom - zoomForSpeed(speed))
}

/** Eases a glide's progress (0..1): gentle out, gentle in. */
export function easeInOut(t: number): number {
  const u = Math.min(1, Math.max(0, t))
  return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2
}

/**
 * Whether two poses look the same on screen: nearer than about a tenth of a pixel at the closest zoom
 * (1e-7 degrees is a centimetre here). Moving the map to the same pose still makes it draw a whole frame.
 */
export function samePose(a: CameraPose, b: CameraPose): boolean {
  return (
    Math.abs(a.center[0] - b.center[0]) < 1e-7 &&
    Math.abs(a.center[1] - b.center[1]) < 1e-7 &&
    Math.abs(a.zoom - b.zoom) < 1e-4 &&
    Math.abs(bearingDelta(a.bearing, b.bearing)) < 1e-3 &&
    Math.abs(a.pitch - b.pitch) < 1e-3
  )
}

/** The pose `t` of the way (0..1) from `from` to `to`, turning the short way round. */
export function blendPose(from: CameraPose, to: CameraPose, t: number): CameraPose {
  const lerp = (a: number, b: number) => a + (b - a) * t
  return {
    center: [lerp(from.center[0], to.center[0]), lerp(from.center[1], to.center[1])],
    zoom: lerp(from.zoom, to.zoom),
    bearing: (((from.bearing + bearingDelta(from.bearing, to.bearing) * t) % 360) + 360) % 360,
    pitch: lerp(from.pitch, to.pitch),
  }
}

/**
 * Town driving, like Google Maps': the telemetry's `localScale` (the game's local time scale) is about 3 in a
 * town and 19 between them. In town the camera goes much closer, tilts to 72 degrees and puts the truck low, so the
 * buildings stand up and the road ahead fills the screen; outside, it is tilted to about 52 degrees with the truck
 * low, looking well down the road (the first version's open-road look, owner 2026-11-27).
 */
export const CITY_ENTER_SCALE = 8
/** Back to the open road from this scale on: apart from `CITY_ENTER_SCALE` so the edge of a town doesn't flip it. */
export const CITY_LEAVE_SCALE = 13
/** Faster than this (km/h) is never town, whatever the scale says (a ring road, a motorway through a city). */
export const CITY_MAX_KMH = 70
/** Back into the town look only below this (km/h), once over `CITY_MAX_KMH`: a truck at the limit on a town's edge
 * doesn't flip the camera in and out (a zoom jump each way). */
export const CITY_REENTER_KMH = 55
/** The camera's open-road look and its town look: tilt (degrees), how far down the screen the truck sits (share of
 * the height above it) and how many zoom levels closer in than the speed gives. */
export const OPEN_LOOK = { pitch: 58, puckFromTop: 0.7, zoomBoost: 0 }
export const CITY_LOOK = { pitch: 72, puckFromTop: 0.84, zoomBoost: 2.2 }
/** What a screen takes of the town look: a portrait phone needs less tilt and a touch less zoom to keep the road
 * ahead in view; a small landscape screen (the truck's) less zoom, or the road ahead is too little to read. */
export interface TownLook {
  pitch: number
  zoomBoost: number
}
export const SMALL_SCREEN_PX = 600
export const PORTRAIT_TOWN: TownLook = { pitch: 68, zoomBoost: 1.9 }
export const SMALL_TOWN: TownLook = { pitch: CITY_LOOK.pitch, zoomBoost: CITY_LOOK.zoomBoost - 0.4 }
/** The truck's own screen, a wide landscape one (the page is 1280 across, as Google Maps' car view): a lower tilt, about
 * 64 degrees (owner 2026-11-27: tilted up, less looking down), shows the road ahead wide and far, with the zoom a touch closer in than the phone's steeper one so the
 * road ahead still reads on a soft screen. */
export const TRUCK_SCREEN_PX = 1300
export const TRUCK_TOWN: TownLook = { pitch: 64, zoomBoost: 1.7 }

/** The town look for a map `width` by `height` pixels. */
export function townLookFor(width: number, height: number): TownLook {
  if (height > width) return PORTRAIT_TOWN
  if (width <= TRUCK_SCREEN_PX && width >= 1000) return TRUCK_TOWN
  return height < SMALL_SCREEN_PX ? SMALL_TOWN : { pitch: CITY_LOOK.pitch, zoomBoost: CITY_LOOK.zoomBoost }
}
/** How quickly the camera eases between the two looks (ms): a few seconds, so town edges never jump. */
export const CITY_TAU_MS = 1800

/**
 * Whether the truck is in a town: from the telemetry's `localScale` and speed (m/s), with hysteresis
 * (`wasCity`, the answer before). An unknown scale (0, or not a number) is the open road.
 */
export function inCity(wasCity: boolean, localScale: number, speed: number): boolean {
  if (!(localScale > 0)) return false
  const kmh = Math.abs(speed) * 3.6
  if (kmh > CITY_MAX_KMH || (!wasCity && kmh > CITY_REENTER_KMH)) return false
  return wasCity ? localScale < CITY_LEAVE_SCALE : localScale <= CITY_ENTER_SCALE
}

/** The camera's look `amount` (0 open road .. 1 town) of the way between the two, eased. */
export function cityLook(
  amount: number,
  town: TownLook = CITY_LOOK,
): { pitch: number; puckFromTop: number; zoomBoost: number } {
  const t = Math.min(1, Math.max(0, amount))
  const e = t * t * (3 - 2 * t)
  const mix = (a: number, b: number) => a + (b - a) * e
  return {
    pitch: mix(OPEN_LOOK.pitch, town.pitch),
    puckFromTop: mix(OPEN_LOOK.puckFromTop, CITY_LOOK.puckFromTop),
    zoomBoost: mix(OPEN_LOOK.zoomBoost, town.zoomBoost),
  }
}

/**
 * How much of a map's left edge the Maps app's cards and buttons cover (CSS px), which the camera leaves out of the
 * truck's place: on the truck's wide screen the turn card, trip card and buttons stand in a column there, so the truck
 * sits low in the centre-right and the road ahead fills the right two-thirds. None on the phone or a small screen.
 */
export function leftCover(width: number, height: number): number {
  if (height > width || width < 1000 || width > TRUCK_SCREEN_PX) return 0
  return Math.round(width * 0.3)
}

/** The least of the map (CSS px each way) an overview keeps for the route between the cards. */
const OVERVIEW_ROOM = 120

/**
 * `padding` shrunk, each side by the same share, so at least `OVERVIEW_ROOM` of `element` is left between them: a tall
 * phone's cards (the turn card, the chips, the sheet) can cover more than the map is tall, and MapLibre then fits
 * nothing (owner 2026-11-27: "Whole route" did nothing).
 */
export function roomFor(
  padding: { top: number; bottom: number; left: number; right: number },
  element: { clientWidth: number; clientHeight: number },
): { top: number; bottom: number; left: number; right: number } {
  const share = (a: number, b: number, size: number) => {
    const most = Math.max(0, size - OVERVIEW_ROOM)
    return a + b > most && a + b > 0 ? most / (a + b) : 1
  }
  const tall = share(padding.top, padding.bottom, element.clientHeight)
  const wide = share(padding.left, padding.right, element.clientWidth)
  return {
    top: padding.top * tall,
    bottom: padding.bottom * tall,
    left: padding.left * wide,
    right: padding.right * wide,
  }
}

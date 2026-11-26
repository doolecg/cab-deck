import maplibregl from 'maplibre-gl'
import { wobbleStats, type Frame, type WobbleStats } from './wobbleStats'

/**
 * Measures the truck icon's wobble on the live page (`phone.html?replay=...&wobble`, development builds; replay.ts
 * starts it). Every frame the map has drawn, after it has, it takes: where the puck's element is on the page; where
 * the map canvas, as it was last drawn, has the puck's place; the truck's place on the ground; the arrow's turn on
 * the screen; the map's bearing. `window.__wobble.stats()` says what shakes (wobbleStats.ts); `.frames` is the raw
 * frames (the last 3000); `.reset()` starts again. It logs the stats every 5 s too.
 *
 * The map and its puck come from `window.__liveMap`, which liveMap.ts sets in development builds.
 */

interface LiveMapHandle {
  map: maplibregl.Map
  puck: {
    getElement(): HTMLElement
    getLngLat(): maplibregl.LngLat
    getOffset(): { x: number; y: number }
    /** Where the element was last put, if its owner says (the puck placed at the map's render). */
    shown?(): { lngLat: maplibregl.LngLat | null; offset: [number, number] }
  }
}

const KEPT = 3000

export function startWobble(): void {
  const frames: Frame[] = []
  // The map as last drawn: its view, a copy (the map moves on before the page shows it).
  let drawn: ReturnType<maplibregl.Map['transform']['clone']> | null = null
  let hooked: maplibregl.Map | null = null
  // How many times the map has drawn, and as of the last frame kept: only a frame the canvas changed in is one the
  // screen shows anything new in (a phone's map can draw at half the display's rate, and the puck with it).
  let draws = 0
  let kept = 0

  const frame = (now: number) => {
    requestAnimationFrame(frame)
    const handle = (window as unknown as { __liveMap?: LiveMapHandle }).__liveMap
    if (!handle) return
    const { map, puck } = handle
    if (hooked !== map) {
      hooked = map
      map.on('render', () => {
        drawn = map.transform.clone()
        draws++
      })
    }
    if (!drawn || draws === kept || !puck.getElement().isConnected) return
    kept = draws
    const element = puck.getElement()
    const match = /translate\(([-\d.e]+)px, ([-\d.e]+)px\).*rotateZ\(([-\d.e]+)deg\)/.exec(element.style.transform)
    if (!match) return
    const rotation = Number(match[3])
    // What the element stands for: where it was last put (the puck placed at render), else its place now (a Marker
    // moves the moment the camera does).
    const shown = puck.shown?.()
    const lngLat = shown?.lngLat ?? puck.getLngLat()
    const offset = shown ? { x: shown.offset[0], y: shown.offset[1] } : puck.getOffset()
    const onCanvas = drawn.locationToScreenPoint(lngLat)
    const mercator = maplibregl.MercatorCoordinate.fromLngLat(lngLat)
    const unit = mercator.meterInMercatorCoordinateUnits()
    frames.push({
      t: now,
      puck: [Number(match[1]), Number(match[2])],
      canvas: [onCanvas.x + offset.x, onCanvas.y + offset.y],
      world: [mercator.x / unit, mercator.y / unit],
      pixelsPerMetre: 512 * 2 ** map.getZoom() * unit,
      // The puck's rotation is `truck bearing - map bearing`: the arrow's turn on the screen.
      arrow: rotation,
      bearing: map.getBearing(),
    })
    if (frames.length > KEPT) frames.shift()
  }
  requestAnimationFrame(frame)

  const wobble = {
    frames,
    stats: (last = 600): WobbleStats => wobbleStats(frames.slice(-last)),
    reset: () => frames.splice(0),
  }
  Object.assign(window, { __wobble: wobble })
  setInterval(() => {
    if (frames.length > 100) console.log('[wobble]', JSON.stringify(wobble.stats()))
  }, 5000)
}

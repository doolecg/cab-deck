import maplibregl from 'maplibre-gl'

/**
 * The truck's puck on the map: an element placed over the map like MapLibre's `Marker`, with the part of its
 * interface the map code uses, but placed when the map DRAWS (its `render` event), from the view the canvas was just
 * drawn with.
 *
 * Why (measured, phone/wobble.ts, 2026-11-26): a `Marker` moves on the map's `move` event, the moment the camera is
 * set, in our animation frame; the canvas is drawn in the next frame's map callback. So the puck is shown a frame
 * ahead of the roads it sits on: by the distance the camera moved in a frame, at 50 km/h a metre or so, and by as
 * much more as the frames are uneven. The puck rocks against the map as the frame times waver; it was the truck icon
 * "wiggling" while the camera held it still. Placed at `render`, the element and the canvas it sits on are in the
 * same frame, whatever the camera did before it.
 */
export class PuckMarker {
  private map: maplibregl.Map | null = null
  private lngLat: maplibregl.LngLat | null = null
  private rotation = 0
  private offset: [number, number] = [0, 0]
  private placedAt: maplibregl.LngLat | null = null
  private placedOffset: [number, number] = [0, 0]

  private readonly element: HTMLElement

  constructor(element: HTMLElement) {
    this.element = element
    element.classList.add('maplibregl-marker')
    element.style.position = 'absolute'
    element.style.top = '0'
    element.style.left = '0'
    element.style.willChange = 'transform'
    element.style.transformStyle = 'preserve-3d'
  }

  private readonly place = () => {
    const { map, lngLat, element } = this
    if (!map || !lngLat) return
    const at = map.project(lngLat)
    this.placedAt = lngLat
    this.placedOffset = this.offset
    // Not rounded to whole pixels: the canvas isn't either, and a puck that steps by a pixel is a wobble.
    // `rotation` is the truck's compass bearing: turned on the screen by the map's own. The element lies on the road
    // plane (tipped back by the map's pitch, so it tilts with the map; it is a 3D arrow, puckModel.ts).
    element.style.transform = `translate(-50%, -50%) translate(${at.x + this.offset[0]}px, ${at.y + this.offset[1]}px) rotateX(${map.getPitch()}deg) rotateZ(${this.rotation - map.getBearing()}deg)`
  }

  getElement(): HTMLElement {
    return this.element
  }

  getLngLat(): maplibregl.LngLat {
    return this.lngLat as maplibregl.LngLat
  }

  /** The place (and offset) the element was last put at: what the canvas, drawn in the same frame, shows it at. */
  shown(): { lngLat: maplibregl.LngLat | null; offset: [number, number] } {
    return { lngLat: this.placedAt, offset: this.placedOffset }
  }

  getOffset(): { x: number; y: number } {
    return { x: this.offset[0], y: this.offset[1] }
  }

  setLngLat(lngLat: maplibregl.LngLatLike): this {
    this.lngLat = maplibregl.LngLat.convert(lngLat)
    this.changed()
    return this
  }

  setRotation(degrees: number): this {
    if (degrees !== this.rotation) {
      this.rotation = degrees
      this.changed()
    }
    return this
  }

  setOffset(offset: [number, number] | { x: number; y: number }): this {
    this.offset = Array.isArray(offset) ? [offset[0], offset[1]] : [offset.x, offset.y]
    this.changed()
    return this
  }

  /** Draws the map again, so the puck is placed with it (a map that is still doesn't draw otherwise). */
  private changed(): void {
    this.map?.triggerRepaint()
  }

  addTo(map: maplibregl.Map): this {
    this.map?.off('render', this.place)
    this.map = map
    map.getCanvasContainer().appendChild(this.element)
    map.on('render', this.place)
    this.place()
    map.triggerRepaint()
    return this
  }

  remove(): this {
    this.map?.off('render', this.place)
    this.element.remove()
    this.map = null
    return this
  }
}

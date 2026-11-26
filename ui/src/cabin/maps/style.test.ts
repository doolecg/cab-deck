import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { cameraBounds, type MapData } from './mapData'
import type { MapPaint } from './palettes'
import { ROUTE_KINDS } from './mapLooks'
import { chevronSize, mapStyle, placeFilter, ROUTE_PLACES_SOURCE, routePlacesLayer } from './style'
import { paletteOf } from './palettes'

const data: MapData = {
  tiles: 'http://localhost/map/tiles-1/{z}/{x}/{y}.pbf',
  surfaces: 'http://localhost/map/tiles-1/surface/{z}/{x}/{y}.pbf',
  raised: 'http://localhost/map/tiles-1/surface/raised',
  meshes: null,
  signs: 'http://localhost/map/signs',
  minzoom: 6,
  maxzoom: 14,
  bounds: [-1, -1, 1, 1],
  world: null,
  centre: [0, 0],
  labels: [],
  places: null,
  countries: null,
  scale: 19,
}

describe('the map style', () => {
  // A style MapLibre refuses draws no map at all: the tunnels' colour wrapped round the dark map's zoom curve
  // did (a zoom curve may only be an expression's outermost), and the cab showed none (owner 2026-10-22).
  const paints: MapPaint[] = (['road', 'classic'] as const).flatMap((colours) =>
    (['light', 'dark'] as const).flatMap((appearance) =>
      [false, true].map((quiet) => ({ colours, appearance, quiet })),
    ),
  )
  it.each(paints)('is one MapLibre takes, in $colours $appearance (quiet: $quiet)', (paint) => {
    expect(validateStyleMin(mapStyle(paint, data)).map((error) => error.message)).toEqual([])
  })

  it('takes a place filter by kind in a whole style', () => {
    for (const kinds of [null, ROUTE_KINDS, []]) {
      const style = mapStyle('light', data)
      for (const layer of style.layers) {
        if (layer.type === 'symbol' && (layer.id === 'places' || layer.id === 'places-badges'))
          layer.filter = placeFilter(kinds)
      }
      expect(validateStyleMin(style).map((error) => error.message)).toEqual([])
    }
    expect(JSON.stringify(placeFilter(ROUTE_KINDS))).toContain('"fuel"')
    expect(JSON.stringify(placeFilter(null))).not.toContain('"in"')
  })

  it('has the route glow, hidden until a look shows it', () => {
    const glow = mapStyle('dark', data).layers.find((layer) => layer.id === 'route-glow')
    expect(glow?.layout?.visibility).toBe('none')
    // Soft, and gone by close zoom.
    const opacity = JSON.stringify((glow?.paint as Record<string, unknown>)['line-opacity'])
    expect(opacity).toContain('17.5,0')
  })

  // ATS's: the game's picture of North America, its sea over the page's ground and the sea beyond the picture; the
  // tiles over all of it. What hasn't loaded shows as ground, not sea.
  it('draws the game world beyond the map when it has one, else the sea all round', () => {
    const world = {
      url: 'http://localhost/map/tiles-1/world.json',
      bounds: [-9, -9, 9, 9] as [number, number, number, number],
      cut: [null, -8, 8, 8] as [number | null, number | null, number | null, number | null],
    }
    const ats = { ...data, world }
    const style = mapStyle('light', ats)
    expect(validateStyleMin(style).map((error) => error.message)).toEqual([])
    const ids = style.layers.map((layer) => layer.id)
    expect(ids.slice(ids.indexOf('beyond'), ids.indexOf('beyond') + 2)).toEqual(['beyond', 'world-sea'])
    expect(ids.indexOf('world-sea')).toBeLessThan(ids.indexOf('sea'))
    const beyond = (map: MapData) => (mapStyle('light', map).sources['cabdeck-beyond'] as { data: unknown }).data
    // The frame's hole: the picture's bounds, else the map's.
    expect(beyond(ats)).toMatchObject({ geometry: { coordinates: { 1: { 0: [-9, -9] } } } })
    expect(beyond(data)).toMatchObject({ geometry: { coordinates: { 1: { 0: [-1, -1] } } } })
    expect(mapStyle('light', data).layers.some((layer) => layer.id.startsWith('world'))).toBe(false)
  })

  // The camera goes a degree past the map's edges, but never past where the game's picture cuts its land off.
  it('keeps the camera within the game picture where its land is cut off', () => {
    expect(cameraBounds(data)).toEqual([
      [-2, -2],
      [2, 2],
    ])
    const world = { url: 'world.json', bounds: [-9, -9, 9, 9] as [number, number, number, number] }
    const cut = {
      ...data,
      world: { ...world, cut: [null, -1.5, 1.2, 1.7] as [number | null, number | null, number | null, number | null] },
    }
    expect(cameraBounds(cut)).toEqual([
      [-2, -1.5],
      [1.2, 1.7],
    ])
  })
})

describe("the route's stop pins", () => {
  // They fill the zoomed-out gap the places leave (the tiles' places start at zoom 12) and hand over there.
  it("show where the map's own places are not yet, from a source the style declares", () => {
    const style = mapStyle('light', data)
    const layer = style.layers.find((l) => l.id === 'route-places')
    expect(layer).toBeDefined()
    expect(layer).toEqual(routePlacesLayer())
    const places = style.layers.find((l) => l.id === 'places')
    expect(layer?.maxzoom).toBe(12)
    expect(places && 'filter' in places ? JSON.stringify(places.filter) : '').toContain('["zoom"],12')
    expect(style.sources[ROUTE_PLACES_SOURCE]).toBeDefined()
    expect(style.layers.findIndex((l) => l.id === 'route-places')).toBeLessThan(
      style.layers.findIndex((l) => l.id === 'places-badges'),
    )
  })
})

describe('the route legs and chevrons', () => {
  const style = mapStyle({ colours: 'road', appearance: 'light', quiet: false }, data)
  const layer = (id: string) => style.layers.find((l) => l.id === id)

  it('draws the alternate legs in the palette alternate shade, the others in the route colour', () => {
    const palette = paletteOf({ colours: 'road', appearance: 'light', quiet: false })
    for (const id of ['route', 'route-head']) {
      const colour = (layer(id) as { paint: { 'line-color': unknown } }).paint['line-color']
      expect(colour).toEqual(['case', ['==', ['get', 'alt'], 1], palette.routeAlt.fill, palette.route.fill])
    }
    const casing = (layer('route-casing') as { paint: { 'line-color': unknown } }).paint['line-color']
    expect(casing).toEqual(['case', ['==', ['get', 'alt'], 1], palette.routeAlt.casing, palette.route.casing])
  })

  it('puts subtle chevrons along the route and head, and brighter, closer ones on lane changes', () => {
    for (const id of ['route-chevrons', 'route-head-chevrons']) {
      const chevrons = layer(id) as { layout: Record<string, unknown>; paint: Record<string, unknown> }
      expect(chevrons.layout['symbol-placement']).toBe('line')
      expect(chevrons.layout['icon-rotation-alignment']).toBe('map')
      expect(chevrons.paint['icon-opacity']).toBe(0.7)
    }
    const lane = layer('lane-change-chevrons') as unknown as {
      layout: Record<string, number>
      paint: Record<string, number>
    }
    const base = layer('route-chevrons') as unknown as { layout: Record<string, number>; paint: Record<string, number> }
    expect(lane.layout['symbol-spacing']).toBeLessThan(base.layout['symbol-spacing'])
    expect(lane.paint['icon-opacity']).toBeGreaterThan(base.paint['icon-opacity'])
  })

  it('sizes chevrons to the route line, bigger with the scale', () => {
    const [small, big] = [chevronSize(1), chevronSize(2)].map((size) => size.slice(3) as unknown[])
    expect(big[1]).toBeCloseTo((small[1] as number) * 2)
  })

  it('has stop pins', () => {
    expect(layer('stop-pins')).toBeDefined()
  })
})

import { describe, expect, it } from 'vitest'
import { type MapPaint, paintKey, paletteOf, quieted } from './palettes'
import { routeColours } from './style'

const all: MapPaint[] = (['road', 'classic'] as const).flatMap((colours) =>
  (['light', 'dark'] as const).flatMap((appearance) => [false, true].map((quiet) => ({ colours, appearance, quiet }))),
)

const luminance = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

describe('the map palettes', () => {
  it('has a distinct key for every paint', () => {
    expect(new Set(all.map(paintKey)).size).toBe(all.length)
  })

  it('has the road night route edge lighter than its fill (the glow)', () => {
    const { fill, casing } = routeColours({ colours: 'road', appearance: 'dark', quiet: false })
    expect(luminance(casing)).toBeGreaterThan(luminance(fill))
  })

  it('has no far roads in the road palette', () => {
    expect(paletteOf({ colours: 'road', appearance: 'dark', quiet: false }).roadsFar).toBeUndefined()
  })

  it('treats a bare appearance as the road colours', () => {
    expect(routeColours('light')).toEqual(routeColours({ colours: 'road', appearance: 'light', quiet: false }))
  })

  it.each(all)('quiets only the areas, the service ground and the casings: $colours $appearance', (paint) => {
    const loud = paletteOf({ ...paint, quiet: false })
    const quiet = paletteOf({ ...paint, quiet: true })
    expect(quiet).toEqual(quieted(loud))
    const { areas: loudAreas, service, roads, roadsFar, ...loudRest } = loud
    const { areas: quietAreas, service: quietService, roads: quietRoads, roadsFar: quietFar, ...quietRest } = quiet
    expect(quietRest).toEqual(loudRest)
    expect(quietAreas[3]).toBe(loudAreas[3])
    expect(quietAreas.slice(0, 3)).not.toEqual(loudAreas.slice(0, 3))
    expect(quietService).not.toBe(service)
    expect(quietRoads.trunk).toEqual(roads.trunk)
    expect(quietRoads.motorway).toEqual(roads.motorway)
    expect(quietRoads.rail).toEqual(roads.rail)
    for (const kind of ['minor', 'local'] as const) {
      expect(quietRoads[kind].casing).toBe(roads[kind].fill)
      expect(quietRoads[kind].fill).toBe(roads[kind].fill)
    }
    expect(Boolean(quietFar)).toBe(Boolean(roadsFar))
  })
})

/**
 * The truck's puck as a small 3D arrow lying on the road, like Google Maps' car view: a chevron prism built from
 * stacked flat layers, which the browser's own 3D transforms lay on the map's plane (`PuckMarker` tilts the element
 * with the map's pitch) so it tilts with the map. Vector, so it is crisp at any pixel density, and a handful of
 * elements, so it is cheap to place every frame.
 */

/** The element's side, CSS px: the arrow fills it, the contact shadow has room round it. */
export const PUCK_SIZE = 56
/** How high the arrow stands above the road, CSS px, and how many layers make its walls. */
export const PUCK_DEPTH = 7
export const PUCK_WALL_LAYERS = 6

/** The arrow's outline in a 100 x 100 box, centred on its middle: tip forward (up), the notch at the tail. */
const OUTLINE: readonly (readonly [number, number])[] = [
  [50, 6],
  [86, 90],
  [50, 70],
  [14, 90],
]
/** The middle of the arrow, which the outline is shrunk towards (so the route runs from under the arrow's middle). */
const MIDDLE: readonly [number, number] = [50, 56]

/** The outline shrunk to `scale` (1 whole, 0.7 a rim's width in) about the arrow's middle, as an SVG point list. */
export function chevronPoints(scale = 1): string {
  return OUTLINE.map(([x, y]) => {
    const px = MIDDLE[0] + (x - MIDDLE[0]) * scale
    const py = MIDDLE[1] + (y - MIDDLE[1]) * scale
    return `${round(px)},${round(py)}`
  }).join(' ')
}

/** The left half of the shrunk arrow, split on its centre line: the lit facet of the bevel. */
export function chevronHalf(scale: number): string {
  const [tip, , notch] = OUTLINE.map(([x, y]) => [
    MIDDLE[0] + (x - MIDDLE[0]) * scale,
    MIDDLE[1] + (y - MIDDLE[1]) * scale,
  ])
  const left = OUTLINE[3]
  const lx = MIDDLE[0] + (left[0] - MIDDLE[0]) * scale
  const ly = MIDDLE[1] + (left[1] - MIDDLE[1]) * scale
  return [tip, [lx, ly], notch].map(([x, y]) => `${round(x)},${round(y)}`).join(' ')
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/** The z (CSS px above the road) of each wall layer, from the road up to just under the top. */
export function wallHeights(depth = PUCK_DEPTH, layers = PUCK_WALL_LAYERS): number[] {
  return Array.from({ length: layers }, (_, i) => round((depth * i) / layers))
}

const layer = (z: number, body: string) =>
  `<svg class="puck-layer" viewBox="0 0 100 100" aria-hidden="true" style="transform:translateZ(${z}px)">${body}</svg>`

/**
 * The puck's contents. The colour comes from the CSS custom property `--puck` on the element. Order is height: the
 * soft shadow on the road, the walls, the white rim, the teal top with a lit left half.
 */
export function puckMarkup(): string {
  const base = 'var(--puck,#2fd8b6)'
  const wall = `color-mix(in srgb, ${base} 55%, #000)`
  const shadow =
    `<svg class="puck-shadow" viewBox="0 0 100 100" aria-hidden="true">` +
    `<polygon points="${chevronPoints(1.08)}" fill="#000" fill-opacity="0.5" transform="translate(5 7)"/></svg>`
  const walls = wallHeights()
    .map((z) =>
      layer(
        z,
        `<polygon points="${chevronPoints(1)}" fill="${wall}" stroke="${wall}" stroke-width="1" stroke-linejoin="round"/>`,
      ),
    )
    .join('')
  const rim = layer(
    PUCK_DEPTH,
    `<polygon points="${chevronPoints(1)}" fill="#fff" stroke="#fff" stroke-width="1" stroke-linejoin="round"/>`,
  )
  const top = layer(
    PUCK_DEPTH + 0.3,
    `<polygon points="${chevronPoints(0.72)}" fill="${base}" stroke="${base}" stroke-width="1" stroke-linejoin="round"/>` +
      `<polygon points="${chevronHalf(0.72)}" fill="#fff" fill-opacity="0.28"/>`,
  )
  return shadow + walls + rim + top
}

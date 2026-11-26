/**
 * Where the whole-route overview may draw: the map less what the page's cards cover. The map is full bleed behind them,
 * so the padding for `fitBounds` is how far each card reaches into the map from the edge it sits on: the turn card
 * and the banners on top, the trip sheet at the bottom, or in landscape the column at the side. Pure: the rectangles
 * are measured by MapScreen.
 */

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface Padding {
  top: number
  bottom: number
  left: number
  right: number
}

/** A card this share of the map's width or more is a band across it (top or bottom); a narrower one is a column. */
const BAND = 0.6
/** Of the map's size, the most the cards may take together: past it the route would have no room to be seen. */
const MOST = 0.8

function overlaps(a: Rect, b: Rect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/**
 * The padding (CSS px, as MapLibre's `fitBounds` takes it): `margin` all round, and for each of `covers` that lies
 * over `map`, the depth it reaches in from the edge it hugs, on top of it. A wide card in the upper half hugs the top,
 * in the lower half the bottom; a narrow one hugs the side it is nearer.
 */
export function overviewPadding(map: Rect, covers: readonly Rect[], margin = 24): Padding {
  const width = map.right - map.left
  const height = map.bottom - map.top
  const depth = { top: 0, bottom: 0, left: 0, right: 0 }
  for (const cover of covers) {
    if (!overlaps(map, cover)) continue
    const clipped = {
      left: Math.max(cover.left, map.left),
      top: Math.max(cover.top, map.top),
      right: Math.min(cover.right, map.right),
      bottom: Math.min(cover.bottom, map.bottom),
    }
    const band = (clipped.right - clipped.left) / width >= BAND
    if (band) {
      const upper = (clipped.top + clipped.bottom) / 2 < (map.top + map.bottom) / 2
      if (upper) depth.top = Math.max(depth.top, clipped.bottom - map.top)
      else depth.bottom = Math.max(depth.bottom, map.bottom - clipped.top)
    } else {
      const left = (clipped.left + clipped.right) / 2 < (map.left + map.right) / 2
      if (left) depth.left = Math.max(depth.left, clipped.right - map.left)
      else depth.right = Math.max(depth.right, map.right - clipped.left)
    }
  }
  const padding = {
    top: Math.round(depth.top + margin),
    bottom: Math.round(depth.bottom + margin),
    left: Math.round(depth.left + margin),
    right: Math.round(depth.right + margin),
  }
  // Never so much that the route has nowhere to go (MapLibre refuses a fit that has no room).
  const squeeze = (a: number, b: number, size: number): [number, number] => {
    const most = size * MOST
    return a + b > most ? [Math.floor((a / (a + b)) * most), Math.floor((b / (a + b)) * most)] : [a, b]
  }
  ;[padding.top, padding.bottom] = squeeze(padding.top, padding.bottom, height)
  ;[padding.left, padding.right] = squeeze(padding.left, padding.right, width)
  return padding
}

import { arrowsOf } from './laneGuide'
import { laneArrowPath } from './LaneStrip'

/**
 * The images of the marks on the route (routeMarks.ts; style.ts `lane-arrows`, `signals`, `turn-arrow-head`): the lane
 * arrows painted on the road before a turn, a traffic light, and the turn arrow's head. Drawn here, like the place icons
 * (placeIcons.ts), when the map first asks for them. Their colours don't follow the palette: a white arrow with a dark
 * edge reads on the Road and the Classic maps, day and night.
 */

export const LANE_ARROW_PREFIX = 'lane-arrow:'
export const SIGNAL_ICON = 'signal'
export const TURN_HEAD_ICON = 'turn-head'

/** The image name of a lane's arrows (`mask`: laneGuide.ts), lit (the route can use the lane) or not. */
export function laneArrowName(mask: number, lit: boolean): string {
  return `${LANE_ARROW_PREFIX}${mask}:${lit ? 'on' : 'off'}`
}

/** What a map image name is, if it's a lane arrow image. */
export function parseLaneArrow(imageId: string): { mask: number; lit: boolean } | null {
  const match = /^lane-arrow:(\d+):(on|off)$/.exec(imageId)
  if (!match) return null
  const mask = Number(match[1])
  return mask >= 1 && mask <= 63 ? { mask, lit: match[2] === 'on' } : null
}

/** Whether a map image name is one of the marks' (lane arrow, signal, turn head). */
export const isMarkImage = (imageId: string): boolean =>
  imageId === SIGNAL_ICON || imageId === TURN_HEAD_ICON || parseLaneArrow(imageId) !== null

type Pixels = { width: number; height: number; data: Uint8Array }

function pixelsOf(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D | null): Pixels {
  const { width, height } = canvas
  if (!context) return { width, height, data: new Uint8Array(width * height * 4) }
  return { width, height, data: new Uint8Array(context.getImageData(0, 0, width, height).data.buffer) }
}

/** A canvas `width` by `height` CSS pixels at `pixelRatio`, its context scaled to CSS pixels. */
function surface(width: number, height: number, pixelRatio: number) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * pixelRatio)
  canvas.height = Math.ceil(height * pixelRatio)
  const context = canvas.getContext('2d')
  context?.scale(pixelRatio, pixelRatio)
  return { canvas, context }
}

/** Lane arrows' side, CSS pixels (twice the 24-unit square of LaneStrip's strokes). */
const LANE_SIZE = 48
const LANE_SCALE = LANE_SIZE / 24

/** A lane's arrows as pixels, for `map.addImage(…, { pixelRatio })`: the card's own strokes (LaneStrip.tsx), pointing up
 * the image, white with a dark edge, dimmed when the route can't use the lane. The style turns them to the road. */
export function drawLaneArrow(mask: number, lit: boolean, pixelRatio: number): Pixels {
  const { canvas, context } = surface(LANE_SIZE, LANE_SIZE, pixelRatio)
  if (!context) return pixelsOf(canvas, context)
  context.scale(LANE_SCALE, LANE_SCALE)
  context.lineCap = context.lineJoin = 'round'
  const paths = arrowsOf(mask).map((arrow) => new Path2D(laneArrowPath(arrow)))
  context.globalAlpha = lit ? 1 : 0.5
  context.strokeStyle = 'rgb(20 28 44 / 0.85)'
  context.lineWidth = 5
  for (const path of paths) context.stroke(path)
  context.strokeStyle = '#ffffff'
  context.lineWidth = 2.6
  for (const path of paths) context.stroke(path)
  return pixelsOf(canvas, context)
}

const SIGNAL_WIDTH = 16
const SIGNAL_HEIGHT = 36
const SIGNAL_ROOM = 3

/** A traffic light as pixels: a dark housing with red, amber and green lamps. */
export function drawSignal(pixelRatio: number): Pixels {
  const { canvas, context } = surface(SIGNAL_WIDTH + SIGNAL_ROOM * 2, SIGNAL_HEIGHT + SIGNAL_ROOM * 2, pixelRatio)
  if (!context) return pixelsOf(canvas, context)
  const housing = () => {
    context.beginPath()
    context.roundRect(SIGNAL_ROOM, SIGNAL_ROOM, SIGNAL_WIDTH, SIGNAL_HEIGHT, 5)
  }
  context.save()
  context.shadowColor = 'rgb(0 0 0 / 0.4)'
  context.shadowBlur = 3
  context.shadowOffsetY = 1
  context.fillStyle = '#1d2230'
  housing()
  context.fill()
  context.restore()
  context.strokeStyle = 'rgb(255 255 255 / 0.85)'
  context.lineWidth = 1.2
  housing()
  context.stroke()
  ;['#ff453a', '#ffd60a', '#32d74b'].forEach((colour, index) => {
    context.fillStyle = colour
    context.globalAlpha = index === 1 ? 0.45 : 1
    context.beginPath()
    context.arc(SIGNAL_ROOM + SIGNAL_WIDTH / 2, SIGNAL_ROOM + 7 + index * 11, 3.6, 0, Math.PI * 2)
    context.fill()
  })
  return pixelsOf(canvas, context)
}

const HEAD_SIZE = 40

/** The turn arrow's head as pixels, pointing up the image: white with the route's dark edge round it (the line behind it
 * has its own casing). The style turns it to the way the arrow ends. */
export function drawTurnHead(pixelRatio: number): Pixels {
  const { canvas, context } = surface(HEAD_SIZE, HEAD_SIZE, pixelRatio)
  if (!context) return pixelsOf(canvas, context)
  const head = new Path2D('M20 6 32 28H8Z')
  context.lineJoin = 'round'
  context.strokeStyle = '#1743b0'
  context.lineWidth = 6
  context.stroke(head)
  context.fillStyle = '#ffffff'
  context.fill(head)
  return pixelsOf(canvas, context)
}

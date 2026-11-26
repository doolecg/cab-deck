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
/** The fill of a stop's pin: an indigo that holds on the Road and the Classic maps, day and night. */
export const STOP_PIN_FILL = '#4f46e5'
export const CHEVRON_ICON = 'route-chevron'
export const STOP_PIN_PREFIX = 'stop-pin:'

/** The image name of the pin for stop `number` (from 1) of the route. */
export function stopPinName(number: number): string {
  return `${STOP_PIN_PREFIX}${number}`
}

/** What stop a map image name is the pin of, if it is one. */
export function parseStopPin(imageId: string): number | null {
  const match = /^stop-pin:(\d{1,2})$/.exec(imageId)
  const number = match ? Number(match[1]) : 0
  return number >= 1 ? number : null
}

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
  imageId === SIGNAL_ICON ||
  imageId === TURN_HEAD_ICON ||
  imageId === CHEVRON_ICON ||
  parseLaneArrow(imageId) !== null ||
  parseStopPin(imageId) !== null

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

const CHEVRON_SIZE = 20

/** A route chevron as pixels, pointing right (east): a line symbol's icon runs along the line the way its image points
 * right. White; the layer sets how much of it shows. Our own drawing: two strokes meeting at a point, round ended. */
export function drawChevron(pixelRatio: number): Pixels {
  const { canvas, context } = surface(CHEVRON_SIZE, CHEVRON_SIZE, pixelRatio)
  if (!context) return pixelsOf(canvas, context)
  context.lineCap = context.lineJoin = 'round'
  context.strokeStyle = '#ffffff'
  context.lineWidth = 3.4
  context.beginPath()
  context.moveTo(6.5, 4)
  context.lineTo(13.5, 10)
  context.lineTo(6.5, 16)
  context.stroke()
  return pixelsOf(canvas, context)
}

const PIN_SIZE = 34

/** The pin of stop `number`: a disc in the route's alternate colour with its number in white, a white ring round it. */
export function drawStopPin(number: number, fill: string, pixelRatio: number): Pixels {
  const { canvas, context } = surface(PIN_SIZE, PIN_SIZE, pixelRatio)
  if (!context) return pixelsOf(canvas, context)
  const centre = PIN_SIZE / 2
  context.save()
  context.shadowColor = 'rgb(0 0 0 / 0.4)'
  context.shadowBlur = 3
  context.shadowOffsetY = 1
  context.fillStyle = fill
  context.beginPath()
  context.arc(centre, centre, 13, 0, Math.PI * 2)
  context.fill()
  context.restore()
  context.strokeStyle = '#ffffff'
  context.lineWidth = 2.4
  context.beginPath()
  context.arc(centre, centre, 13, 0, Math.PI * 2)
  context.stroke()
  context.fillStyle = '#ffffff'
  context.font = '700 15px system-ui, sans-serif'
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(String(number), centre, centre + 1)
  return pixelsOf(canvas, context)
}

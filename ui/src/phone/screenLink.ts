import { create } from 'zustand'
import { keptToken } from './pairing'

/**
 * The truck screen itself on the phone (owner 2026-11-27: "allow option for the west play screen in browser too"): the
 * PC's frame of the cab's screen as `GET /screen` streams it (crates/host phone_screen.rs, JPEGs one after another, an
 * `<img>`'s), and the phone's taps and drags sent back as `POST /screen/input`, which the PC does as the screen's
 * pointer. Only while the player lets phones see it (the PC window's switch): `GET /screen/state` says.
 *
 * This file holds the parts without a page: whether it's open, where a touch lands on the frame, and the sending (a
 * drag's moves coalesced to one in flight, its press and let-go never dropped).
 */

export const useTruckScreen = create<{ open: boolean }>()(() => ({ open: false }))

export function openTruckScreen(): void {
  useTruckScreen.setState({ open: true })
}

export function closeTruckScreen(): void {
  useTruckScreen.setState({ open: false })
}

export type ScreenInputKind = 'down' | 'move' | 'up' | 'wheel'

export interface ScreenInput {
  kind: ScreenInputKind
  /** 0 to 1 across and down the frame. */
  x: number
  y: number
  /** The wheel's: CSS pixels down the page. */
  dy?: number
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Where the frame is drawn in a box `object-fit: contain` puts a `frameWidth` x `frameHeight` picture in: as big as fits,
 * centred, the rest of the box bars.
 */
export function drawnArea(box: Box, frameWidth: number, frameHeight: number): Box {
  if (!(frameWidth > 0 && frameHeight > 0 && box.width > 0 && box.height > 0)) return box
  const scale = Math.min(box.width / frameWidth, box.height / frameHeight)
  const width = frameWidth * scale
  const height = frameHeight * scale
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height }
}

/**
 * The point of the frame (0 to 1 across and down) under a touch at `(clientX, clientY)` on the box the frame is drawn
 * in; `null` on the bars beside it. `clamp`: kept on the frame instead (a drag that runs past its edge).
 */
export function framePoint(
  clientX: number,
  clientY: number,
  box: Box,
  frameWidth: number,
  frameHeight: number,
  clamp = false,
): { x: number; y: number } | null {
  if (!(frameWidth > 0 && frameHeight > 0)) return null
  const area = drawnArea(box, frameWidth, frameHeight)
  if (!(area.width > 0 && area.height > 0)) return null
  const x = (clientX - area.left) / area.width
  const y = (clientY - area.top) / area.height
  if (clamp) return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null
}

/** The stream's address: the token rides in the URL, as an `<img>` sends no headers (it only reads). */
export function screenUrl(token: string): string {
  return `/screen?token=${encodeURIComponent(token)}`
}

/** Whether the PC lets phones see the truck screen now: `null` when it can't be asked (not paired, no answer). */
export async function screenAllowed(): Promise<boolean | null> {
  const token = keptToken()
  if (!token) return null
  try {
    const response = await fetch('/screen/state', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
    if (!response.ok) return null
    const body = (await response.json()) as { allowed?: unknown }
    return body.allowed === true
  } catch {
    return null
  }
}

type Post = (input: ScreenInput) => Promise<unknown>

/**
 * Sends a touch's inputs in order, one request at a time: a move waiting while one is on its way is replaced by the
 * next (only the latest place matters), a press, a let-go or a scroll always goes.
 */
export function inputSender(post: Post): (input: ScreenInput) => void {
  const queue: ScreenInput[] = []
  let busy = false
  const pump = async () => {
    if (busy) return
    busy = true
    while (queue.length > 0) {
      const next = queue.shift() as ScreenInput
      try {
        await post(next)
      } catch {
        // The PC isn't there: the link's banner says so; the touch is lost.
      }
    }
    busy = false
  }
  return (input) => {
    const last = queue[queue.length - 1]
    if (input.kind === 'move' && last?.kind === 'move') queue[queue.length - 1] = input
    else queue.push(input)
    void pump()
  }
}

/** `POST /screen/input` with the paired phone's token. */
export async function postScreenInput(input: ScreenInput): Promise<void> {
  const token = keptToken()
  if (!token) return
  await fetch('/screen/input', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
    cache: 'no-store',
  })
}

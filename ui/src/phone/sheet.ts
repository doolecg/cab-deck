import { create } from 'zustand'

/**
 * The trip sheet's two states (owner 2026-11-26: the full sheet hid half the map): compact while driving (the arrival
 * and the four rings, small), or open (the clocks, the delivery, the rings in full, the switches). Its handle opens and
 * closes it (a button), a swipe up or down too, and a tap on the map closes it. The last state is kept in this browser;
 * compact the first time.
 */

const KEY = 'cabdeck.phone.sheetOpen'

function stored(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export const useSheet = create<{ open: boolean }>()(() => ({ open: stored() }))

/** Opens or closes the sheet, and keeps that. */
export function setSheetOpen(open: boolean): void {
  if (useSheet.getState().open === open) return
  useSheet.setState({ open })
  try {
    localStorage.setItem(KEY, open ? '1' : '0')
  } catch {
    // Not kept (private browsing): as it is for this visit still.
  }
}

/** How far a finger moves (px) before it's a swipe, and no further for a tap. */
export const SWIPE = 32
export const TAP = 8

/** What a finger's move of `dx`, `dy` px on the sheet means: up opens it, down closes it (mostly up or down, and far
 * enough), else nothing. */
export function swipeOf(dx: number, dy: number): 'open' | 'close' | null {
  if (Math.abs(dy) < SWIPE || Math.abs(dy) < Math.abs(dx) * 1.5) return null
  return dy < 0 ? 'open' : 'close'
}

/** Whether a finger's move of `dx`, `dy` px is a tap. */
export function isTap(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) <= TAP
}

/** How much of the map (its box, `map`) the sheet (`sheet`) covers at its foot, px: only where it lies across the
 * map's middle, where the truck is (in landscape it's beside the map, on a tablet to its left). */
export function sheetCover(
  map: { left: number; right: number; bottom: number },
  sheet: { left: number; right: number; top: number },
): number {
  const middle = (map.left + map.right) / 2
  if (sheet.left > middle || sheet.right < middle) return 0
  return Math.max(0, map.bottom - sheet.top)
}

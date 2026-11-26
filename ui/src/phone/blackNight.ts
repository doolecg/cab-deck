import { create } from 'zustand'

/**
 * The night theme in true black (`:root.appearance-dark.black-night`, phone.css): the sheet and the page's ground
 * black, for an OLED screen at night. Off unless the player turns it on (the trip sheet's switch), kept in this
 * browser; `&oled` turns it on for one visit without keeping it (the demo).
 */

const KEY = 'haulnav.phone.blackNight'

function stored(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export const useBlackNight = create<{ on: boolean }>()(() => ({ on: stored() }))

/** Turns it on or off, and keeps that. */
export function setBlackNight(on: boolean): void {
  useBlackNight.setState({ on })
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    // Not kept (private browsing): on for this visit still.
  }
}

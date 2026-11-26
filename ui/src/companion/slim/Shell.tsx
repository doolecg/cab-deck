import { useState } from 'react'
import { Companion } from '../Companion'
import { SlimApp } from './SlimApp'
import { SLIM_WORDS as W } from './words'

/** The room's sections the checklist opens: its first (Screen), or About (the credits). */
type Opened = 'screen' | 'about'

/**
 * The PC window's two halves: the checklist (slim/SlimApp.tsx) and, behind its Settings button and its About &
 * credits link, the old room (Companion.tsx: Screen, Controls, Customize, Accounts, Map, Setup, About) for what
 * the truck's screen needs. In memory only: the window opens on the checklist each time.
 *
 * The checklist stays mounted (hidden) while the room is up, so an install under way, and what it has checked,
 * aren't lost. The room is opened with a way back and so never shows the onboarding or its tutorial, installed
 * or not: the checklist is where Cab Deck is installed.
 */
export function Shell() {
  const [room, setRoom] = useState<Opened | null>(null)
  return (
    <>
      <div className="sl-shell" hidden={room !== null}>
        <SlimApp openRoom={setRoom} />
      </div>
      {room && <Companion key={room} section={room} back={{ label: W.backToChecklist, go: () => setRoom(null) }} />}
    </>
  )
}

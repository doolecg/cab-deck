import { useEffect, useMemo, useRef, useState } from 'react'
import { usePhone } from './connection'
import { keptToken } from './pairing'
import { phoneStrings } from './strings'
import {
  closeTruckScreen,
  framePoint,
  inputSender,
  postScreenInput,
  type ScreenInputKind,
  screenAllowed,
  screenUrl,
} from './screenLink'

/** How often the PC is asked again whether phones may see the screen, while it says no. */
const ASK_AGAIN_MS = 4000

/**
 * The truck screen over the whole phone (screenLink.ts): the PC's live frame of it, letterboxed, and every touch on it
 * sent back as the screen's pointer (a tap is a click, a drag drags: the cab scrolls its lists by dragging). The "Map"
 * button goes back. Loaded only when opened, so the drive screen's first load carries none of it.
 */
export default function TruckScreen() {
  const phone = phoneStrings()
  const demo = usePhone((state) => state.demo)
  const [allowed, setAllowed] = useState<boolean | null>(demo ? false : null)
  const [shown, setShown] = useState(false)
  const image = useRef<HTMLImageElement>(null)
  const pressed = useRef<number | null>(null)
  const send = useMemo(() => inputSender(postScreenInput), [])
  const token = keptToken()

  useEffect(() => {
    if (demo) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      const answer = await screenAllowed()
      if (stopped) return
      setAllowed(answer)
      if (answer !== true) timer = setTimeout(() => void ask(), ASK_AGAIN_MS)
    }
    void ask()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [demo])

  // A stream of frames may not say it loaded (browsers differ on `load` for one): its first frame's size says so.
  useEffect(() => {
    if (shown || allowed !== true) return
    const timer = setInterval(() => {
      if ((image.current?.naturalWidth ?? 0) > 0) setShown(true)
    }, 300)
    return () => clearInterval(timer)
  }, [shown, allowed])

  const at = (event: { clientX: number; clientY: number }, clamp: boolean) => {
    const img = image.current
    if (!img) return null
    return framePoint(
      event.clientX,
      event.clientY,
      img.getBoundingClientRect(),
      img.naturalWidth,
      img.naturalHeight,
      clamp,
    )
  }
  const input = (kind: ScreenInputKind, point: { x: number; y: number } | null) => {
    if (point) send({ kind, ...point })
  }

  const streaming = allowed === true && token !== null && !demo
  return (
    <div className="truck-screen" role="dialog" aria-label={phone.truckScreen}>
      {streaming && (
        <img
          ref={image}
          className="truck-screen-frame"
          src={screenUrl(token)}
          alt={phone.truckScreen}
          draggable={false}
          data-shown={shown || undefined}
          onLoad={() => setShown(true)}
          onError={() => {
            setShown(false)
            setAllowed(null)
          }}
          onPointerDown={(event) => {
            if (pressed.current !== null) return
            const point = at(event, false)
            if (!point) return
            pressed.current = event.pointerId
            event.currentTarget.setPointerCapture(event.pointerId)
            input('down', point)
          }}
          onPointerMove={(event) => {
            if (pressed.current === event.pointerId) input('move', at(event, true))
          }}
          onPointerUp={(event) => {
            if (pressed.current !== event.pointerId) return
            pressed.current = null
            input('up', at(event, true))
          }}
          onPointerCancel={(event) => {
            if (pressed.current !== event.pointerId) return
            pressed.current = null
            input('up', at(event, true))
          }}
          onWheel={(event) => {
            const point = at(event, false)
            if (point) send({ kind: 'wheel', ...point, dy: event.deltaY })
          }}
        />
      )}
      {!streaming || !shown ? (
        <p className="truck-screen-note">
          {demo ? phone.truckScreenDemo : allowed === false ? phone.truckScreenOff : phone.truckScreenWaiting}
        </p>
      ) : null}
      <button type="button" className="truck-screen-back" onClick={closeTruckScreen}>
        {phone.backToMap}
      </button>
    </div>
  )
}

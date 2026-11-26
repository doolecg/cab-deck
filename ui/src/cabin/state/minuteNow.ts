import { useEffect, useState } from 'react'
import { msToNextMinute } from '../../shared/clocks'

/** The PC's (or phone's) own time (ms since the epoch), as of the last minute turning over: for a clock that shows
 * the real time and only needs to change on the minute. */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      setNow(Date.now())
      clearTimeout(timer)
      timer = setTimeout(tick, msToNextMinute(Date.now()))
    }
    timer = setTimeout(tick, msToNextMinute(Date.now()))
    // A screen asleep holds timers back: the right minute as soon as it's looked at again.
    const woken = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('visibilitychange', woken)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', woken)
    }
  }, [])
  return now
}

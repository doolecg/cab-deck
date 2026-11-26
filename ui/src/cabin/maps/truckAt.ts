import { useShallow } from 'zustand/react/shallow'
import { useLive } from '../state/store'
import { toLngLat } from './projection'

/** How far the truck may move before the lists' distances are worked out again, metres. */
const WHERE_STEP = 250

/** Where the truck is (lng, lat), to the nearest `WHERE_STEP` (the lists don't redraw with every metre). */
export function useTruckAt(): [number, number] | null {
  const at = useLive(
    useShallow((state) => {
      const t = state.telemetry
      return t ? [Math.round(t.x / WHERE_STEP) * WHERE_STEP, Math.round(t.z / WHERE_STEP) * WHERE_STEP] : null
    }),
  )
  return at ? toLngLat(at[0], at[1]) : null
}

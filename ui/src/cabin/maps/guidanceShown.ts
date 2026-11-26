import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { formatTripDistance } from '../../shared/format'
import { useLive } from '../state/store'
import { type Strings, useText } from '../state/text'
import { guidanceOf, type Maneuver, NOW_WITHIN, type Step } from './guidance'
import { type GuideLane, laneStripOf } from './laneGuide'

/** The route's next step as the screens show it (GuidanceCard.tsx on the cab, the phone page's turn card). */

/** A step as the store can compare it: the maneuver itself (the route's own object, the same from one
 * read to the next) or `'arrive'`. */
type StepRef = Maneuver | 'arrive'

function refOf(step: Step | null): StepRef | null {
  return step && (step.kind === 'arrive' ? 'arrive' : step.maneuver)
}

function stepOf(ref: StepRef): Step {
  return ref === 'arrive' ? { kind: 'arrive' } : { kind: 'turn', maneuver: ref }
}

/** The route's next step as shown: what, how far (already worded, so the card redraws only when the words
 * change), and what follows right after. `step` is `null` without a route. Read as values that stay the
 * same while nothing changes (a new object on every read would redraw the card forever). */
export function useGuidance(): {
  step: Step | null
  distance: string
  lanes: GuideLane[] | null
  then: Step | null
} {
  const text = useText()
  const { step, distance, lanes, then } = useLive(
    useShallow((state) => {
      const { route, routeNext, telemetry } = state
      const guidance = route
        ? guidanceOf(route.distances, route.maneuvers, routeNext, telemetry?.navigationDistance ?? 0)
        : null
      if (!guidance) return { step: null, distance: '', lanes: null, then: null }
      const distance =
        guidance.distance < NOW_WITHIN ? text.now : formatTripDistance(guidance.distance, text.decimal, state.mph)
      // Compared by the metres, not the words: the strip is due from 2000 m, whatever units are shown. The
      // lanes are the guide's own list, so they're the same object from one read to the next.
      const lanes = guidance.step.kind === 'turn' ? laneStripOf(guidance.step.maneuver, guidance.distance) : null
      return { step: refOf(guidance.step), distance, lanes, then: refOf(guidance.then) }
    }),
  )
  return useMemo(
    () => ({ step: step && stepOf(step), distance, lanes, then: then && stepOf(then) }),
    [step, distance, lanes, then],
  )
}

/** What a step says: "Turn right", "At the roundabout, take the second exit". */
export function instructionFor(step: Step, text: Strings): string {
  if (step.kind === 'arrive') return text.arrive
  const { turn, exit } = step.maneuver
  return turn === 'roundabout' ? text.roundabout(exit ?? 1) : text.turns[turn]
}

import { useEffect, useMemo, useState } from 'react'
import { type Strings, useText } from '../state/text'
import type { Step } from './guidance'
import { instructionFor, useGuidance } from './guidanceShown'
import type { GuideLane } from './laneGuide'
import { LaneStrip } from './LaneStrip'
import { ManeuverGlyph } from './ManeuverGlyph'

/** How long a change of step, the card's coming and the "then" row's opening take, ms (the spring the UI
 * opens apps with: `--motion-spring-duration`, shell/transitions.css), and its going. */
const STEP_CHANGE_MS = 560
const CLOSE_MS = 320

/** A step as shown: what, how far, and the step after it. */
interface Shown {
  key: string
  step: Step
  distance: string
  /** The lanes before it, when they're due. */
  lanes: GuideLane[] | null
  then: Step | null
}

function keyOf(step: Step): string {
  return step.kind === 'arrive' ? 'arrive' : `${step.maneuver.node}:${step.maneuver.turn}`
}

/**
 * The steps on show as the route goes on: the current one (its distance live), the one it replaced while
 * that slides away, and whether the card is closing (the route ended: the last step stays while it goes).
 */
function useStepChange(current: Shown | null): { shown: Shown | null; leaving: Shown | null; closing: boolean } {
  const [shown, setShown] = useState(current)
  const [leaving, setLeaving] = useState<Shown | null>(null)
  // Adjusted while rendering (React's way for state that follows a prop): no frame shows the old state.
  if (current && current !== shown) {
    if (shown && shown.key !== current.key) setLeaving(shown)
    setShown(current)
  }
  const closing = current === null && shown !== null
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(null), STEP_CHANGE_MS)
    return () => clearTimeout(timer)
  }, [leaving])
  useEffect(() => {
    if (!closing) return
    const timer = setTimeout(() => {
      setShown(null)
      setLeaving(null)
    }, CLOSE_MS)
    return () => clearTimeout(timer)
  }, [closing])
  return { shown, leaving, closing }
}

/** `value`, or while it's `null` the last value it had (to show a row while it closes). */
function useKept<T>(value: T | null): T | null {
  const [kept, setKept] = useState(value)
  if (value !== null && value !== kept) setKept(value)
  return value ?? kept
}

/**
 * Turn-by-turn, CarPlay's way: the next step's arrow, how far it is and what to do, and the step right
 * after it when it's close behind. On the Dashboard it's the top widget; in the Maps app, a banner over
 * the map. Nothing without a route.
 *
 * In motion with Apple's curves: the card springs in when a route starts and fades away when it ends; a
 * step done slides up and away as the next rises in its place; the "then" row opens and closes; and on
 * the Dashboard the widgets below make room for the card, and take it back, as it comes and goes.
 */
export function GuidanceCard({ variant }: { variant: 'widget' | 'banner' }) {
  const text = useText()
  const { step, distance, lanes, then } = useGuidance()
  const current = useMemo(
    () => (step ? { key: keyOf(step), step, distance, lanes, then } : null),
    [step, distance, lanes, then],
  )
  const { shown, leaving, closing } = useStepChange(current)
  const thenShown = useKept(shown?.then ?? null)
  const glyphSize = variant === 'widget' ? 62 : 64

  const card = shown && (
    <article
      className={`guidance guidance-${variant} ${variant === 'widget' ? 'glass lg-system widget' : 'glass'}${closing ? ' closing' : ''}`}
      aria-label={`${shown.distance} ${instructionFor(shown.step, text)}`}
    >
      <div className="guidance-steps">
        {leaving && (
          <div key={`out:${leaving.key}`} className="guidance-step leaving" aria-hidden>
            <StepLines shown={leaving} size={glyphSize} text={text} variant={variant} />
          </div>
        )}
        <div key={shown.key} className={`guidance-step${leaving ? ' entering' : ''}`}>
          <StepLines shown={shown} size={glyphSize} text={text} variant={variant} />
        </div>
      </div>
      <div className={`guidance-then-slot${shown.then && !closing ? ' open' : ''}`}>
        <div className="guidance-then-clip">
          <div className="guidance-then">
            <span>{text.then}</span>
            {thenShown && <ManeuverGlyph step={thenShown} size={30} />}
          </div>
        </div>
      </div>
    </article>
  )
  // On the Dashboard the card sits in a slot that grows into the column as it comes and shrinks as it goes.
  if (variant === 'widget') {
    return <div className={`widget-slot${shown && !closing ? ' open' : ''}`}>{card}</div>
  }
  return card
}

function StepLines({
  shown,
  size,
  text,
  variant,
}: {
  shown: Shown
  size: number
  text: Strings
  variant: 'widget' | 'banner'
}) {
  // The banner (the truck's screen), as Google Maps' car view has it: the lanes on top, the turn under them.
  if (variant === 'banner') {
    return (
      <>
        {shown.lanes && <LaneStrip lanes={shown.lanes} size={34} />}
        <div className="guidance-turn">
          <ManeuverGlyph step={shown.step} size={size} />
          <div>
            <div className="guidance-distance">{shown.distance}</div>
            <div className="guidance-instruction">{instructionFor(shown.step, text)}</div>
          </div>
        </div>
      </>
    )
  }
  return (
    <>
      <ManeuverGlyph step={shown.step} size={size} />
      <div>
        <div className="guidance-distance">{shown.distance}</div>
        <div className="guidance-instruction">{instructionFor(shown.step, text)}</div>
        {shown.lanes && <LaneStrip lanes={shown.lanes} />}
      </div>
    </>
  )
}

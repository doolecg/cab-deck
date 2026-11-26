import { useEffect } from 'react'
import { formatTripDistance } from '../shared/format'
import { guidanceOf, NOW_WITHIN } from '../cabin/maps/guidance'
import { realSecondsTo, spokenWords, START, type VoiceState, voiceStep } from '../cabin/maps/spokenGuidance'
import { type LiveState, useLive } from '../cabin/state/store'
import { isLoaded, languageOf, loadLanguage, stringsFor } from '../cabin/state/strings'
import { speak } from './speech'
import { useSoundSettings } from './soundSettings'

/**
 * Says the route's turns aloud on the phone, while the player has the voice on (soundSettings.ts): the cab's own turn
 * words (in the game's language, or the one chosen in the companion), when spokenGuidance.ts says each is due. It
 * listens to the live store directly, so the telemetry's 20 a second never re-render the screen.
 */

/** What has been said for the step in view. Kept here (not in the effect) so a confirmation spoken at the tap that
 * turned the voice on is not said again a moment after. Reset when the voice goes off. */
let state: VoiceState = START

/** The next step now, as the voice sees it: its key, and the words and numbers to say it with. */
function nextStep(live: LiveState) {
  const { route, telemetry } = live
  if (!route || !telemetry) return null
  const guidance = guidanceOf(route.distances, route.maneuvers, live.routeNext, telemetry.navigationDistance)
  if (!guidance) return null
  const key = `${route.id}:${guidance.step.kind === 'arrive' ? 'arrive' : guidance.step.maneuver.node}`
  // Its own words or none: a turn said in English to a German driver is worse than one said a moment later.
  const language = languageOf(live.chosenLanguage ?? live.gameLanguage)
  if (!isLoaded(language)) {
    void loadLanguage(language)
    return null
  }
  const text = stringsFor(language)
  const distance =
    guidance.distance < NOW_WITHIN ? text.now : formatTripDistance(guidance.distance, text.decimal, live.mph)
  return { key, guidance, telemetry, text, distance }
}

function onUpdate(live: LiveState): void {
  const next = nextStep(live)
  const now = performance.now()
  const result = voiceStep(state, {
    key: next?.key ?? null,
    distance: next?.guidance.distance ?? 0,
    speed: next?.telemetry.speed ?? 0,
    localScale: next?.telemetry.localScale ?? 0,
    paused: next?.telemetry.paused ?? false,
    now,
  })
  state = result.state
  if (next && result.say) {
    speak(spokenWords(result.say, next.guidance.step, next.guidance.then, next.distance, next.text), next.text.locale)
  }
}

/**
 * The confirmation when the player turns the voice on, from the tap itself (a phone's browser only lets speech start
 * from one, and this makes sure it works there and then): the next turn's first call, said now, and counted as said.
 * Nothing without a route.
 */
export function speakNow(): void {
  const live = useLive.getState()
  const next = nextStep(live)
  if (!next) return
  const seconds = realSecondsTo(next.guidance.distance, next.telemetry.speed, next.telemetry.localScale)
  state = { key: next.key, said: ['prepare'], firstSeconds: seconds, lastSpoke: performance.now() }
  speak(spokenWords('prepare', next.guidance.step, next.guidance.then, next.distance, next.text), next.text.locale)
}

/** Runs the voice while it is on. */
export function useVoiceGuidance(): void {
  const on = useSoundSettings((settings) => settings.voice)
  useEffect(() => {
    if (!on) return
    const stop = useLive.subscribe(onUpdate)
    return () => {
      stop()
      state = START
      if ('speechSynthesis' in window) speechSynthesis.cancel()
    }
  }, [on])
}

import { create } from 'zustand'
import { isCoach } from '../../shared/gauges'
import { type MoodState, moodStep, newMood } from '../../shared/passengerMood'
import type { Telemetry } from '../../shared/host'
import { type LiveState, useLive } from './store'

/**
 * The passengers' mood on a coach (shared/passengerMood.ts), fed from each telemetry sample the cab or the phone gets:
 * `score` 0..1, or `null` while the vehicle isn't a coach or hasn't moved yet. A new job or a new vehicle starts it
 * afresh. Only whole-percent changes are set, so the gauges redraw seldom.
 */
export const usePassengerMood = create<{ score: number | null }>()(() => ({ score: null }))

let mood: MoodState = newMood(null)

/** What the trip is: the job (a coach's own jobs aren't told, so then the vehicle). */
function tripOf(state: Pick<LiveState, 'job' | 'truck'>): string | null {
  const { job, truck } = state
  if (job?.active) return `job ${job.sourceCity}>${job.destinationCity} ${job.cargo} ${job.income}`
  return truck ? `truck ${truck.id}` : null
}

/** The coach's wear, its parts' sum: a knock makes it jump. */
function wearOf(telemetry: Telemetry): number | undefined {
  const parts = [telemetry.wearEngine, telemetry.wearTransmission, telemetry.wearCabin, telemetry.wearChassis]
  if (parts.every((part) => part === undefined)) return undefined
  return parts.reduce<number>((sum, part) => sum + (Number.isFinite(part) ? (part as number) : 0), 0)
}

function onLive(state: LiveState, before: LiveState) {
  if (state.telemetry === before.telemetry) return
  const telemetry = state.telemetry
  if (!telemetry || !isCoach(state.truck)) {
    mood = newMood(null)
    if (usePassengerMood.getState().score !== null) usePassengerMood.setState({ score: null })
    return
  }
  mood = moodStep(
    mood,
    {
      time: performance.now(),
      speed: telemetry.speed,
      heading: telemetry.heading,
      limit: telemetry.navigationSpeedLimit,
      paused: telemetry.paused,
      fines: telemetry.fines,
      wear: wearOf(telemetry),
    },
    tripOf(state),
  )
  const score = Math.round(mood.score * 100) / 100
  if (usePassengerMood.getState().score !== score) usePassengerMood.setState({ score })
}

useLive.subscribe(onLive)

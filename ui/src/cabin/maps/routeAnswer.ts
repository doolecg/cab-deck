import type { RouteAnswer } from '../../shared/host'
import type { Strings } from '../state/strings'

/**
 * What the game's answer to a route change means for the player (the cab's place card and the phone's search share
 * these), and which changes a place can be sent to the game with.
 */

/** What the game's answer means for the player, when it wasn't done. */
export function answerText(answer: RouteAnswer, text: Strings): string {
  switch (answer) {
    case 'alreadyThere':
      return text.destinations.alreadyThere
    case 'full':
      return text.destinations.full
    case 'onJob':
      return text.destinations.onJob
    case 'unsupported':
      return text.destinations.unsupported
    case 'noAnswer':
      return text.destinations.noAnswer
    case 'elevated':
      return text.destinations.elevated
    case 'noSuchNode':
    case 'unexpected':
    case 'done':
      return text.destinations.failed
  }
}

/** What a place's card offers, from what the game's route is: on a job only stops (the destination is the job's); on a
 * route, a new destination or a stop; else Go. */
export function routeActions(job: boolean, route: boolean): ('go' | 'addStop')[] {
  return job ? ['addStop'] : route ? ['go', 'addStop'] : ['go']
}

import type { Destination } from '../cabin/maps/places'
import { answerText } from '../cabin/maps/routeAnswer'
import type { Strings } from '../cabin/state/strings'
import type { RouteAnswer } from '../shared/host'
import { keptToken } from './pairing'
import type { PhoneStrings } from './strings'

/**
 * Setting the game's route from the phone: `POST /route` on the PC's phone server (crates/host phone_route.rs), which
 * does what the cab's own place card does (plans the routes, follows the first, or the game's own Go) and answers once
 * the game has: up to 40 s. The token goes in an `Authorization` header only; the server takes none in the URL.
 */

export type RouteChange = 'go' | 'addStop' | 'end'

/** How long the phone waits: the server's own limit and a little more. */
const WAIT_MS = 45_000

/** The request's JSON: the place's map node (and, in a service area, the other end of its lane, which a route goes to
 * if it comes to that last), none for ending the route. */
export function routeBody(action: RouteChange, place?: Pick<Destination, 'node' | 'also'>): string {
  if (action === 'end' || !place) return JSON.stringify({ action: 'end' })
  const also = action === 'go' && place.also ? { also: place.also } : {}
  return JSON.stringify({ action, node: place.node, ...also })
}

/** What came of it: the game's answer (`ownWay`: it took another way than the one handed to it, which still sets the
 * route), or why the request didn't get so far. */
export type RouteOutcome =
  | { ok: boolean; answer: RouteAnswer | 'ownWay' }
  | { ok: false; answer: 'notPaired' | 'busy' | 'tooMany' | 'unreachable' }

const GAME_ANSWERS = new Set<string>([
  'done',
  'ownWay',
  'alreadyThere',
  'onJob',
  'full',
  'noSuchNode',
  'unsupported',
  'unexpected',
  'noAnswer',
  'elevated',
])

/** What the server's answer (`status`, its JSON body or `null`) means. */
export function routeResult(status: number, body: unknown): RouteOutcome {
  if (status === 200) {
    const answer = (body as { answer?: unknown } | null)?.answer
    if (typeof answer !== 'string') return { ok: false, answer: 'unreachable' }
    if (!GAME_ANSWERS.has(answer)) return { ok: false, answer: 'unexpected' }
    return { ok: answer === 'done' || answer === 'ownWay', answer: answer as RouteAnswer | 'ownWay' }
  }
  if (status === 401) return { ok: false, answer: 'notPaired' }
  if (status === 409) return { ok: false, answer: 'busy' }
  if (status === 429) return { ok: false, answer: 'tooMany' }
  return { ok: false, answer: 'unreachable' }
}

/** What an outcome that wasn't done says, in the cab's words (the game's answers) or the phone's (the link's). */
export function outcomeText(outcome: RouteOutcome, text: Strings, phone: PhoneStrings): string {
  switch (outcome.answer) {
    case 'notPaired':
      return phone.routeNotPaired
    case 'busy':
      return phone.routeBusy
    case 'tooMany':
      return phone.routeTooMany
    case 'unreachable':
      return phone.routeUnreachable
    case 'ownWay':
      return text.destinations.ownWay
    default:
      return answerText(outcome.answer, text)
  }
}

/** What a change that went through says: the cab's own words for it (the game took another way there, for `ownWay`). */
export function doneText(action: RouteChange, outcome: RouteOutcome, text: Strings): string {
  return outcome.answer === 'ownWay' ? text.destinations.ownWay : text.destinations.done[action]
}

/** Sets the game's route: go to `place`, add it as a stop, or end the route. Never throws. */
export async function setGameRoute(action: RouteChange, place?: Destination): Promise<RouteOutcome> {
  const token = keptToken()
  if (!token) return { ok: false, answer: 'notPaired' }
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), WAIT_MS)
  try {
    const response = await fetch('/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: routeBody(action, place),
      cache: 'no-store',
      signal: abort.signal,
    })
    const body: unknown = await response.json().catch(() => null)
    return routeResult(response.status, body)
  } catch {
    return { ok: false, answer: 'unreachable' }
  } finally {
    clearTimeout(timer)
  }
}

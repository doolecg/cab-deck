import { describe, expect, it } from 'vitest'
import { stringsFor } from '../state/strings'
import { answerText, routeActions } from './routeAnswer'

const text = stringsFor('en-GB')

describe('route answers', () => {
  it('says why the game did not take it', () => {
    expect(answerText('onJob', text)).toBe(text.destinations.onJob)
    expect(answerText('full', text)).toBe(text.destinations.full)
    expect(answerText('noAnswer', text)).toBe(text.destinations.noAnswer)
    expect(answerText('elevated', text)).toBe(text.destinations.elevated)
    expect(answerText('alreadyThere', text)).toBe(text.destinations.alreadyThere)
    expect(answerText('unsupported', text)).toBe(text.destinations.unsupported)
  })

  it('is the plain failure for the answers that only mean it did not work', () => {
    for (const answer of ['noSuchNode', 'unexpected', 'done'] as const) {
      expect(answerText(answer, text)).toBe(text.destinations.failed)
    }
  })

  it('offers stops only on a job, Go and a stop on a route, Go alone without one', () => {
    expect(routeActions(true, true)).toEqual(['addStop'])
    expect(routeActions(true, false)).toEqual(['addStop'])
    expect(routeActions(false, true)).toEqual(['go', 'addStop'])
    expect(routeActions(false, false)).toEqual(['go'])
  })
})

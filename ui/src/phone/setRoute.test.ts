import { describe, expect, it } from 'vitest'
import { stringsFor } from '../cabin/state/strings'
import { phoneStrings } from './strings'
import { doneText, outcomeText, routeBody, routeResult } from './setRoute'

const place = { node: '478ef4c4cd160002' }

describe('the route request', () => {
  it('names the action and the map node', () => {
    expect(JSON.parse(routeBody('go', place))).toEqual({ action: 'go', node: '478ef4c4cd160002' })
    expect(JSON.parse(routeBody('addStop', place))).toEqual({ action: 'addStop', node: '478ef4c4cd160002' })
  })

  it("carries the other end of a service area's lane for Go only", () => {
    const lane = { node: 'a', also: 'b' }
    expect(JSON.parse(routeBody('go', lane))).toEqual({ action: 'go', node: 'a', also: 'b' })
    expect(JSON.parse(routeBody('addStop', lane))).toEqual({ action: 'addStop', node: 'a' })
  })

  it('has no node to end the route', () => {
    expect(JSON.parse(routeBody('end'))).toEqual({ action: 'end' })
    expect(JSON.parse(routeBody('end', place))).toEqual({ action: 'end' })
  })
})

describe('the route answer', () => {
  it("is done, or the game's reason", () => {
    expect(routeResult(200, { answer: 'done' })).toEqual({ ok: true, answer: 'done' })
    expect(routeResult(200, { answer: 'ownWay' })).toEqual({ ok: true, answer: 'ownWay' })
    expect(routeResult(200, { answer: 'onJob' })).toEqual({ ok: false, answer: 'onJob' })
    expect(routeResult(200, { answer: 'noAnswer' })).toEqual({ ok: false, answer: 'noAnswer' })
    expect(routeResult(200, { answer: 'elevated' })).toEqual({ ok: false, answer: 'elevated' })
  })

  it('says why it did not get as far as the game', () => {
    expect(routeResult(401, { error: 'not paired' })).toEqual({ ok: false, answer: 'notPaired' })
    expect(routeResult(409, null)).toEqual({ ok: false, answer: 'busy' })
    expect(routeResult(429, null)).toEqual({ ok: false, answer: 'tooMany' })
    for (const status of [400, 403, 415, 500, 503]) {
      expect(routeResult(status, null)).toEqual({ ok: false, answer: 'unreachable' })
    }
  })

  it('does not trust an answer it does not know', () => {
    expect(routeResult(200, { answer: 'banana' })).toEqual({ ok: false, answer: 'unexpected' })
    expect(routeResult(200, {})).toEqual({ ok: false, answer: 'unreachable' })
    expect(routeResult(200, null)).toEqual({ ok: false, answer: 'unreachable' })
  })
})

describe('what a route change says', () => {
  const text = stringsFor('en-GB')
  const phone = phoneStrings()

  it('says what was done in the cab’s words', () => {
    expect(doneText('go', { ok: true, answer: 'done' }, text)).toBe(text.destinations.done.go)
    expect(doneText('addStop', { ok: true, answer: 'done' }, text)).toBe(text.destinations.done.addStop)
    expect(doneText('end', { ok: true, answer: 'done' }, text)).toBe(text.destinations.done.end)
    expect(doneText('go', { ok: true, answer: 'ownWay' }, text)).toBe(text.destinations.ownWay)
  })

  it('says why not, the game’s reasons in the cab’s words and the link’s in the phone’s', () => {
    expect(outcomeText({ ok: false, answer: 'onJob' }, text, phone)).toBe(text.destinations.onJob)
    expect(outcomeText({ ok: false, answer: 'noAnswer' }, text, phone)).toBe(text.destinations.noAnswer)
    expect(outcomeText({ ok: false, answer: 'notPaired' }, text, phone)).toBe(phone.routeNotPaired)
    expect(outcomeText({ ok: false, answer: 'busy' }, text, phone)).toBe(phone.routeBusy)
    expect(outcomeText({ ok: false, answer: 'tooMany' }, text, phone)).toBe(phone.routeTooMany)
    expect(outcomeText({ ok: false, answer: 'unreachable' }, text, phone)).toBe(phone.routeUnreachable)
  })
})

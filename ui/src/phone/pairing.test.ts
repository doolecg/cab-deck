import { describe, expect, it } from 'vitest'
import { codeFromFragment, codeOf, offerCode, pairResult, takeOfferedCode } from './pairing'

describe('codeOf', () => {
  it('keeps only the digits, at most six', () => {
    expect(codeOf('123 456')).toBe('123456')
    expect(codeOf('12-34-56-78')).toBe('123456')
    expect(codeOf('ab1')).toBe('1')
    expect(codeOf('')).toBe('')
  })
})

describe('codeFromFragment', () => {
  it('takes exactly #pair= and six digits', () => {
    expect(codeFromFragment('#pair=123456')).toBe('123456')
  })

  it('refuses anything else', () => {
    for (const hash of [
      '',
      '#pair=12345',
      '#pair=1234567',
      '#x=123456',
      '#pair=12a456',
      'pair=123456',
      '#pair=123456&x=1',
    ]) {
      expect(codeFromFragment(hash), hash).toBeNull()
    }
  })
})

describe('takeOfferedCode', () => {
  it('gives an offered code once', () => {
    expect(takeOfferedCode()).toBeNull()
    offerCode('123456')
    expect(takeOfferedCode()).toBe('123456')
    expect(takeOfferedCode()).toBeNull()
  })
})

describe('pairResult', () => {
  it('takes the token from a 200', () => {
    const token = '0123456789abcdef0123456789abcdef'
    expect(pairResult(200, { token })).toEqual({ ok: true, token })
  })

  it('says why a pairing failed', () => {
    expect(pairResult(403, { error: 'wrong code' })).toEqual({ ok: false, reason: 'wrong' })
    expect(pairResult(429, { error: 'too many tries' })).toEqual({ ok: false, reason: 'tooMany' })
    expect(pairResult(400, null)).toEqual({ ok: false, reason: 'badAnswer' })
    expect(pairResult(500, null)).toEqual({ ok: false, reason: 'badAnswer' })
  })

  it('refuses a 200 without a token it can use', () => {
    expect(pairResult(200, null)).toEqual({ ok: false, reason: 'badAnswer' })
    expect(pairResult(200, { token: 42 })).toEqual({ ok: false, reason: 'badAnswer' })
    expect(pairResult(200, { token: 'not hex at all!' })).toEqual({ ok: false, reason: 'badAnswer' })
  })
})

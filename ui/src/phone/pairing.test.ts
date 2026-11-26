import { describe, expect, it } from 'vitest'
import { codeOf, pairResult } from './pairing'

describe('codeOf', () => {
  it('keeps only the digits, at most six', () => {
    expect(codeOf('123 456')).toBe('123456')
    expect(codeOf('12-34-56-78')).toBe('123456')
    expect(codeOf('ab1')).toBe('1')
    expect(codeOf('')).toBe('')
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

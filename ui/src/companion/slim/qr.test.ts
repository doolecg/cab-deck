import { describe, expect, it } from 'vitest'
import { qrModules, qrPath } from './qr'

describe('qrModules', () => {
  it('makes a square code of the right version', () => {
    // 52 bytes at level M: version 4, 33 squares a side.
    const modules = qrModules('http://192.168.0.113:8765/#pair=482913&and=more-text')
    expect(modules).toHaveLength(33)
    expect(modules.every((row) => row.length === 33)).toBe(true)
  })

  it('has its finder squares in three corners: a dark corner, a light ring inside it, a dark centre', () => {
    const modules = qrModules('http://192.168.0.113:8765/#pair=482913')
    const n = modules.length
    expect([modules[0][0], modules[0][n - 1], modules[n - 1][0]]).toEqual([true, true, true])
    expect(modules[1][1]).toBe(false)
    expect(modules[3][3]).toBe(true)
  })

  it('is the same every time for the same text', () => {
    expect(qrModules('abc')).toEqual(qrModules('abc'))
  })

  it('doesn’t throw on nothing, a long link, or text too long for any code', () => {
    expect(() => qrModules('')).not.toThrow()
    expect(qrModules('x'.repeat(2000)).length).toBeGreaterThan(0)
    expect(qrModules('x'.repeat(5000))).toEqual([])
  })
})

describe('qrPath', () => {
  it('adds the quiet zone to the size', () => {
    const modules = qrModules('hello')
    expect(qrPath(modules).size).toBe(modules.length + 8)
    expect(qrPath(modules, 2).size).toBe(modules.length + 4)
  })

  it('joins a run of dark squares in a row into one rectangle, shifted by the quiet zone', () => {
    const { size, d } = qrPath([[true, true, false, true]], 1)
    expect(size).toBe(3)
    expect(d).toBe('M1 1h2v1h-2zM4 1h1v1h-1z')
  })

  it('draws nothing for no squares', () => {
    expect(qrPath([])).toEqual({ size: 8, d: '' })
    expect(qrPath([[false, false]]).d).toBe('')
  })
})

import { describe, expect, it } from 'vitest'
import { overviewPadding } from './overview'

const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })

describe('overviewPadding', () => {
  it('is only the margin with nothing over the map', () => {
    expect(overviewPadding(rect(0, 0, 400, 800), [])).toEqual({ top: 24, bottom: 24, left: 24, right: 24 })
    expect(overviewPadding(rect(0, 0, 400, 800), [], 10)).toEqual({ top: 10, bottom: 10, left: 10, right: 10 })
  })

  it('leaves out of a portrait map the turn card on top and the sheet at the foot', () => {
    const padding = overviewPadding(rect(0, 0, 400, 800), [rect(8, 8, 392, 120), rect(0, 600, 400, 800)])
    expect(padding).toEqual({ top: 144, bottom: 224, left: 24, right: 24 })
  })

  it('leaves out of a landscape map the column at the side', () => {
    const padding = overviewPadding(rect(0, 0, 800, 380), [rect(0, 0, 330, 380)])
    expect(padding).toEqual({ top: 24, bottom: 24, left: 354, right: 24 })
    const right = overviewPadding(rect(0, 0, 800, 380), [rect(500, 0, 800, 380)])
    expect(right).toEqual({ top: 24, bottom: 24, left: 24, right: 324 })
  })

  it('ignores a card that is not over the map', () => {
    expect(overviewPadding(rect(0, 0, 400, 400), [rect(0, 500, 400, 600)])).toEqual({
      top: 24,
      bottom: 24,
      left: 24,
      right: 24,
    })
  })

  it('never takes more than 80% of the map between its edges', () => {
    const padding = overviewPadding(rect(0, 0, 400, 500), [rect(0, 0, 400, 300), rect(0, 300, 400, 500)])
    expect(padding.top + padding.bottom).toBeLessThanOrEqual(400)
    expect(padding.top).toBeGreaterThan(0)
    expect(padding.bottom).toBeGreaterThan(0)
  })
})

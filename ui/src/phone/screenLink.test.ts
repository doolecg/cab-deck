import { describe, expect, it } from 'vitest'
import { drawnArea, framePoint, inputSender, type ScreenInput, screenUrl } from './screenLink'

describe('drawnArea', () => {
  it('fits a wide frame across a tall phone, centred, with bars above and below', () => {
    expect(drawnArea({ left: 0, top: 0, width: 400, height: 800 }, 1280, 720)).toEqual({
      left: 0,
      top: 287.5,
      width: 400,
      height: 225,
    })
  })

  it('fits a tall box by its height, with bars at the sides', () => {
    const area = drawnArea({ left: 10, top: 20, width: 1000, height: 360 }, 1280, 720)
    expect(area).toEqual({ left: 190, top: 20, width: 640, height: 360 })
  })
})

describe('framePoint', () => {
  const box = { left: 0, top: 0, width: 400, height: 800 }

  it('is the share across and down the drawn frame', () => {
    expect(framePoint(200, 400, box, 1280, 720)).toEqual({ x: 0.5, y: 0.5 })
    expect(framePoint(0, 287.5, box, 1280, 720)).toEqual({ x: 0, y: 0 })
    expect(framePoint(400, 512.5, box, 1280, 720)).toEqual({ x: 1, y: 1 })
  })

  it('is nothing on the bars, unless kept on the frame for a drag', () => {
    expect(framePoint(200, 100, box, 1280, 720)).toBeNull()
    expect(framePoint(200, 100, box, 1280, 720, true)).toEqual({ x: 0.5, y: 0 })
  })

  it('is nothing before the frame has a size', () => {
    expect(framePoint(10, 10, box, 0, 0)).toBeNull()
  })
})

describe('inputSender', () => {
  it('sends in order, one at a time, a waiting move replaced by the next and presses never dropped', async () => {
    const sent: ScreenInput[] = []
    const releases: (() => void)[] = []
    const send = inputSender(
      (input) =>
        new Promise<void>((resolve) => {
          sent.push(input)
          releases.push(resolve)
        }),
    )
    send({ kind: 'down', x: 0.1, y: 0.1 })
    send({ kind: 'move', x: 0.2, y: 0.2 })
    send({ kind: 'move', x: 0.3, y: 0.3 })
    send({ kind: 'up', x: 0.3, y: 0.3 })
    expect(sent.map((input) => input.kind)).toEqual(['down'])
    while (releases.length > 0) {
      releases.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(sent).toEqual([
      { kind: 'down', x: 0.1, y: 0.1 },
      { kind: 'move', x: 0.3, y: 0.3 },
      { kind: 'up', x: 0.3, y: 0.3 },
    ])
  })
})

describe('screenUrl', () => {
  it('carries the token in the query', () => {
    expect(screenUrl('ab cd')).toBe('/screen?token=ab%20cd')
  })
})

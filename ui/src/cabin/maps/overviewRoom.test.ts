import { describe, expect, it } from 'vitest'
import { roomFor } from './camera'

describe('roomFor', () => {
  it('shrinks cards that cover more than a tall phone has, leaving room for the route', () => {
    const room = roomFor({ top: 300, bottom: 600, left: 10, right: 70 }, { clientWidth: 420, clientHeight: 860 })
    expect(room.top + room.bottom).toBeCloseTo(860 - 120)
    expect(room.top / room.bottom).toBeCloseTo(0.5)
    expect(room).toMatchObject({ left: 10, right: 70 })
  })
  it('leaves padding that fits alone', () => {
    const padding = { top: 100, bottom: 200, left: 0, right: 60 }
    expect(roomFor(padding, { clientWidth: 420, clientHeight: 860 })).toEqual(padding)
  })
})

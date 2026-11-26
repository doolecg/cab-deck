import { describe, expect, it } from 'vitest'
import { isMarkImage, laneArrowName, parseLaneArrow, SIGNAL_ICON, TURN_HEAD_ICON } from './markIcons'

describe('mark icons', () => {
  it('names lane arrow images and reads them back', () => {
    expect(laneArrowName(8, true)).toBe('lane-arrow:8:on')
    expect(laneArrowName(40, false)).toBe('lane-arrow:40:off')
    expect(parseLaneArrow('lane-arrow:40:off')).toEqual({ mask: 40, lit: false })
    expect(parseLaneArrow('lane-arrow:8:on')).toEqual({ mask: 8, lit: true })
  })

  it('refuses names that are not lane arrows', () => {
    for (const id of [
      'lane-arrow:0:on',
      'lane-arrow:64:on',
      'lane-arrow:8',
      'lane-arrow:8:maybe',
      'place-fuel',
      'signal',
    ])
      expect(parseLaneArrow(id)).toBeNull()
  })

  it('knows the marks images', () => {
    expect(isMarkImage(SIGNAL_ICON)).toBe(true)
    expect(isMarkImage(TURN_HEAD_ICON)).toBe(true)
    expect(isMarkImage('lane-arrow:3:on')).toBe(true)
    expect(isMarkImage('place-fuel')).toBe(false)
  })
})

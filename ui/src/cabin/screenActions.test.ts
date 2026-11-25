import { describe, expect, it } from 'vitest'
import { musicAppOf } from './state/navigation'
import { innermostBack, isScreenAction } from './screenActionList'

/** A stand-in for a back button: shown or not, pressable or not, counting its presses. */
function button(shown: boolean, disabled = false) {
  const it = { disabled, presses: 0, getClientRects: () => (shown ? [{}] : []), click: () => (it.presses += 1) }
  return it
}

describe('the screen’s own actions', () => {
  it('Back presses the innermost back button shown and pressable', () => {
    const hidden = button(false)
    const outer = button(true)
    const greyed = button(true, true)
    const inner = button(true)
    const root = { querySelectorAll: () => [hidden, outer, inner, greyed] } as unknown as ParentNode
    expect(innermostBack(root)).toBe(inner)
    expect(innermostBack({ querySelectorAll: () => [hidden, greyed] } as unknown as ParentNode)).toBeNull()
  })

  it('opens the music app last used', () => {
    expect(musicAppOf(['maps', 'spotify', 'music'])).toBe('spotify')
    expect(musicAppOf(['maps', 'youtube'])).toBe('music')
  })

  it('leaves the music’s and the brightness’s actions to them', () => {
    expect(isScreenAction('home') && isScreenAction('muteGuidance')).toBe(true)
    for (const action of ['volumeUp', 'playPause', 'nextTrack', 'brightnessDown'] as const) {
      expect(isScreenAction(action)).toBe(false)
    }
  })
})

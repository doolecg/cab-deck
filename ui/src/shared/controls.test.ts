import { describe, expect, it } from 'vitest'
import {
  ACTIONS,
  type Controls,
  DEFAULT_CONTROLS,
  keyBindingOf,
  ofVirtualKey,
  screenKeyOf,
  virtualKeyOf,
  withKeyBinding,
  withScreenKey,
} from './controls'
import sharedDefaults from './default-controls.json?raw'

describe('controls', () => {
  it('has the defaults the app has', () => {
    // The app's own test reads the same file (`haulnav_host::settings`).
    const shared = JSON.parse(sharedDefaults)
    expect(DEFAULT_CONTROLS).toEqual(shared)
    expect(Object.keys(DEFAULT_CONTROLS).sort()).toEqual([...ACTIONS].sort())
  })

  it('tells mouse buttons from keys by their virtual-key codes', () => {
    expect(ofVirtualKey(0x05, undefined, 'hold')).toEqual({ device: 'mouse', input: { button: 4 }, trigger: 'hold' })
    expect(ofVirtualKey(0xa4, 'useScreen', 'press')).toEqual({
      device: 'keyboard',
      input: { key: 0xa4 },
      modifier: 'useScreen',
      trigger: 'press',
    })
    expect(virtualKeyOf(ofVirtualKey(0x06, undefined, 'press'))).toBe(0x06)
    expect(virtualKeyOf({ device: { controller: '{pad}' }, input: { button: 3 } })).toBeNull()
  })

  it('reads and sets the screen key, held or pressed on and off', () => {
    expect(screenKeyOf(DEFAULT_CONTROLS)).toEqual({ key: 0xa4, mode: 'hold' })
    const toggled = withScreenKey(DEFAULT_CONTROLS, 0x05, 'toggle')
    expect(toggled.useScreen).toEqual([{ device: 'mouse', input: { button: 4 }, trigger: 'press' }])
    expect(screenKeyOf(toggled)).toEqual({ key: 0x05, mode: 'toggle' })
    // A wheel button bound first stays; the key is the first that's a key's.
    const wheel = { device: { controller: '{g29}' }, input: { button: 7 }, trigger: 'press' } as const
    const both: Controls = { ...DEFAULT_CONTROLS, useScreen: [wheel, ...DEFAULT_CONTROLS.useScreen] }
    expect(screenKeyOf(both)).toEqual({ key: 0xa4, mode: 'hold' })
    expect(withScreenKey(both, 0xa3, 'hold').useScreen).toEqual([wheel, ofVirtualKey(0xa3, undefined, 'hold')])
    // None at all: Left Alt, held.
    expect(screenKeyOf({ ...DEFAULT_CONTROLS, useScreen: [] })).toEqual({ key: 0xa4, mode: 'hold' })
  })

  it("sets an action's key, a volume key's hold moving with it", () => {
    expect(keyBindingOf(DEFAULT_CONTROLS, 'volumeUp')).toEqual({ key: 0x33, withInteractionKey: true })
    const moved = withKeyBinding(DEFAULT_CONTROLS, 'volumeUp', { key: 0x6b, withInteractionKey: false })
    expect(moved.volumeUp).toEqual([ofVirtualKey(0x6b, undefined, 'press')])
    expect(moved.nextTrack).toEqual([ofVirtualKey(0x6b, undefined, 'hold')])
    // The other actions as they were.
    expect(moved.previousTrack).toEqual(DEFAULT_CONTROLS.previousTrack)
    expect(moved.playPause).toEqual(DEFAULT_CONTROLS.playPause)
    // A hold on another key than the volume's stays where it is.
    const own: Controls = { ...DEFAULT_CONTROLS, nextTrack: [ofVirtualKey(0x39, undefined, 'hold')] }
    expect(withKeyBinding(own, 'volumeUp', { key: 0x6b, withInteractionKey: false }).nextTrack).toEqual(own.nextTrack)
    // None set: none read, and one set is added.
    const none: Controls = { ...DEFAULT_CONTROLS, playPause: [] }
    expect(keyBindingOf(none, 'playPause')).toBeNull()
    expect(withKeyBinding(none, 'playPause', { key: 0x32, withInteractionKey: true }).playPause).toEqual(
      DEFAULT_CONTROLS.playPause,
    )
  })
})

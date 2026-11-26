/**
 * Cab Deck's controls: one list of actions, each with any number of bindings, from any device. Mirrors
 * `cabdeck_shared::controls` (the types) and `cabdeck_host::settings::Controls` (the defaults), as the settings
 * file and the app's `get_settings` carry them.
 */

/** What a binding does. Mirrors `cabdeck_shared::controls::Action`. */
export type Action =
  | 'useScreen'
  | 'volumeUp'
  | 'volumeDown'
  | 'playPause'
  | 'nextTrack'
  | 'previousTrack'
  | 'brightnessDown'
  | 'brightnessUp'
  | 'home'
  | 'back'
  | 'maps'
  | 'music'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'ok'
  | 'zoomIn'
  | 'zoomOut'
  | 'recentre'
  | 'search'
  | 'muteGuidance'

export const ACTIONS: Action[] = [
  'useScreen',
  'volumeUp',
  'volumeDown',
  'playPause',
  'nextTrack',
  'previousTrack',
  'brightnessDown',
  'brightnessUp',
  'home',
  'back',
  'maps',
  'music',
  'up',
  'down',
  'left',
  'right',
  'ok',
  'zoomIn',
  'zoomOut',
  'recentre',
  'search',
  'muteGuidance',
]

/** Where an input comes from: the keyboard, the mouse, or a game controller by its id (its DirectInput instance
 * GUID). */
export type Device = 'keyboard' | 'mouse' | { controller: string }

export type Direction = 'up' | 'right' | 'down' | 'left'
export type Toward = 'plus' | 'minus'

/** What's pressed on a device: a keyboard key (its Windows virtual-key code), a button (the mouse's: 1 left,
 * 2 right, 3 middle, 4 back, 5 forward; a controller's from 1), a D-pad pushed one way, or an axis pushed past
 * a point (0 to 1 of the way from its middle). */
export type Input =
  | { key: number }
  | { button: number }
  | { pov: { hat: number; direction: Direction } }
  | { axis: { axis: number; toward: Toward; past: number } }

/** Only while the screen is in use, or only while another input is held first. */
export type Modifier = 'useScreen' | { held: { device: Device; input: Input } }

/** Pressed, held a second (Use screen: while held), or pressed twice quickly. */
export type Trigger = 'press' | 'hold' | 'doubleTap'

export interface Binding {
  device: Device
  input: Input
  modifier?: Modifier
  trigger: Trigger
}

export type Controls = Record<Action, Binding[]>

/** The mouse buttons' virtual-key codes, by their number (1 left … 5 forward). */
const MOUSE_VKS = [0x01, 0x02, 0x04, 0x05, 0x06]

/** A key of the keyboard or a button of the mouse by its Windows virtual-key code (0x05 the mouse's back
 * button), as a binding. */
export function ofVirtualKey(code: number, modifier: Modifier | undefined, trigger: Trigger): Binding {
  const button = MOUSE_VKS.indexOf(code)
  const binding: Binding =
    button >= 0
      ? { device: 'mouse', input: { button: button + 1 }, trigger }
      : { device: 'keyboard', input: { key: code }, trigger }
  return modifier ? { ...binding, modifier } : binding
}

/** A keyboard key's or mouse button's virtual-key code; `null` for a controller's input. */
export function virtualKeyOf(binding: Pick<Binding, 'device' | 'input'>): number | null {
  if (binding.device === 'keyboard' && 'key' in binding.input) return binding.input.key
  if (binding.device === 'mouse' && 'button' in binding.input) return MOUSE_VKS[binding.input.button - 1] ?? null
  return null
}

/** Two bindings on the same input with the same modifier (their triggers aside). */
export function sameInput(a: Binding, b: Binding): boolean {
  return (
    JSON.stringify([a.device, a.input, a.modifier ?? null]) === JSON.stringify([b.device, b.input, b.modifier ?? null])
  )
}

/** Mirrors `Controls::default`: Left Alt held uses the screen; with it, 1 volume down (held: the song before),
 * 2 play/pause, 3 volume up (held: the next), 4 and 5 the screen's brightness down and up; the rest none. */
export const DEFAULT_CONTROLS: Controls = {
  useScreen: [ofVirtualKey(0xa4, undefined, 'hold')],
  volumeUp: [ofVirtualKey(0x33, 'useScreen', 'press')],
  volumeDown: [ofVirtualKey(0x31, 'useScreen', 'press')],
  playPause: [ofVirtualKey(0x32, 'useScreen', 'press')],
  nextTrack: [ofVirtualKey(0x33, 'useScreen', 'hold')],
  previousTrack: [ofVirtualKey(0x31, 'useScreen', 'hold')],
  brightnessDown: [ofVirtualKey(0x34, 'useScreen', 'press')],
  brightnessUp: [ofVirtualKey(0x35, 'useScreen', 'press')],
  // The rest none, till the player binds them.
  home: [],
  back: [],
  maps: [],
  music: [],
  up: [],
  down: [],
  left: [],
  right: [],
  ok: [],
  zoomIn: [],
  zoomOut: [],
  recentre: [],
  search: [],
  muteGuidance: [],
}

// --- As the companion's Controls page shows them (until it shows every binding) -------------------------------

/** A key of the keyboard or a button of the mouse (its virtual-key code), pressed alone or while using the
 * screen: one binding, as the Controls page and the onboarding set it. */
export interface KeyBinding {
  key: number
  withInteractionKey: boolean
}

/** The key that uses the screen (Left Alt if none is a key's), and whether it's held or pressed on and off. */
export function screenKeyOf(controls: Controls): { key: number; mode: 'hold' | 'toggle' } {
  const binding = controls.useScreen.find((b) => virtualKeyOf(b) !== null)
  if (!binding) return { key: 0xa4, mode: 'hold' }
  return { key: virtualKeyOf(binding) as number, mode: binding.trigger === 'hold' ? 'hold' : 'toggle' }
}

/** The controls with the screen's key (the first that's a key's) `key`, held or pressed on and off. */
export function withScreenKey(controls: Controls, key: number, mode: 'hold' | 'toggle'): Controls {
  const binding = ofVirtualKey(key, undefined, mode === 'hold' ? 'hold' : 'press')
  return { ...controls, useScreen: replaceFirst(controls.useScreen, (b) => virtualKeyOf(b) !== null, binding) }
}

/** An action's key: its first binding pressed on a key or mouse button, alone or with the screen in use;
 * `null` if it has none. */
export function keyBindingOf(controls: Controls, action: Action): KeyBinding | null {
  const binding = controls[action].find(isKeyPress)
  return binding ? { key: virtualKeyOf(binding) as number, withInteractionKey: binding.modifier === 'useScreen' } : null
}

/** The actions a volume key held does: the song after and before. */
const HELD_TOO: Partial<Record<Action, Action>> = { volumeUp: 'nextTrack', volumeDown: 'previousTrack' }

/** The controls with `action`'s key `key`. A volume key's hold (the next song, the one before) moves with it,
 * if it was on the same key. */
export function withKeyBinding(controls: Controls, action: Action, key: KeyBinding): Controls {
  const modifier = key.withInteractionKey ? 'useScreen' : undefined
  const old = controls[action].find(isKeyPress)
  const next = {
    ...controls,
    [action]: replaceFirst(controls[action], isKeyPress, ofVirtualKey(key.key, modifier, 'press')),
  }
  const held = HELD_TOO[action]
  if (held && old) {
    const onOld = (b: Binding) => b.trigger === 'hold' && sameInput(b, old)
    if (controls[held].some(onOld)) {
      next[held] = replaceFirst(controls[held], onOld, ofVirtualKey(key.key, modifier, 'hold'))
    }
  }
  return next
}

function isKeyPress(binding: Binding): boolean {
  return (
    binding.trigger === 'press' &&
    virtualKeyOf(binding) !== null &&
    (binding.modifier === undefined || binding.modifier === 'useScreen')
  )
}

/** `list` with its first binding that `is` replaced by `binding` (or, none, `binding` first). */
function replaceFirst(list: Binding[], is: (binding: Binding) => boolean, binding: Binding): Binding[] {
  const at = list.findIndex(is)
  return at < 0 ? [binding, ...list] : list.map((b, i) => (i === at ? binding : b))
}

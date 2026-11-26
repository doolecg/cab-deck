//! The player's controls (the app's settings, through the bridge's [`ControlTable`]): what each binding's input
//! does, frame by frame.
//!
//! Each input bound (with its modifier) is one [`Gesture`], told apart into a press, a hold or a double tap by the
//! triggers bound on it: Volume up pressed and Next song held on one key. Each one made, in the game with Cab Deck
//! on its screen, is counted for the app, which acts on it; Use screen pressed turns using the screen on or off
//! (`input::toggle_use`), and Use screen bound as a hold uses it while held ([`use_screen_held`]).
//!
//! A binding with the Use screen modifier counts only while the player uses the screen; one with another input
//! held first only while that's held; one with neither whenever, but not while the player types into Cab Deck. A
//! bound keyboard key pressed while its binding counts is kept from the game, the whole press to its release (the
//! `keyboard` module asks [`take_message`] and [`taken`]), so the game never acts on it too. A mouse button bound
//! is left to the game: it reads the mouse through DirectInput, and leaves its side buttons unbound. A game
//! controller's inputs are read by `controllers`; bound, they're hidden from the game while the screen is in use
//! (`input`, [`hidden_on`]), and the game has them the rest of the time.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use cabdeck_shared::controls::{Action, BridgeBinding, BridgeInput, ControlTable, Gesture, Gestured, Trigger};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VIRTUAL_KEY, VK_CONTROL, VK_LCONTROL, VK_LMENU, VK_LSHIFT, VK_MENU, VK_RCONTROL, VK_RMENU,
    VK_RSHIFT, VK_SHIFT,
};

use crate::{bridge, input, log, typing};

/// The controls as the app last handed them over (read once a frame), and each input's gesture.
static CONTROLS: Mutex<Controls> = Mutex::new(Controls { table: None, gestures: Vec::new() });

struct Controls {
    table: Option<ControlTable>,
    /// Each input bound (with its modifier), but Use screen's held: the first binding on it, and its gesture.
    gestures: Vec<(BridgeBinding, Gesture)>,
}

impl Controls {
    /// The bindings now; none before the app has handed any over.
    fn bindings(&self) -> &[BridgeBinding] {
        self.table.as_ref().map_or(&[], ControlTable::bindings)
    }

    /// Takes `table`, keeping the gestures of the inputs still bound the same way (a key held as another
    /// binding changes is still held).
    fn take(&mut self, table: ControlTable) {
        if self.table.as_ref().is_some_and(|old| old.bindings() == table.bindings()) {
            return;
        }
        let mut gestures = Vec::new();
        for binding in table.bindings() {
            if is_held_use(binding) || gestures.iter().any(|(first, _): &(BridgeBinding, _)| first.same_input(binding))
            {
                continue;
            }
            let on_it = || table.bindings().iter().filter(|other| other.same_input(binding) && !is_held_use(other));
            let (hold, double_tap) = (
                on_it().any(|other| other.trigger() == Trigger::Hold),
                on_it().any(|other| other.trigger() == Trigger::DoubleTap),
            );
            let kept = self
                .gestures
                .iter()
                .find(|(first, gesture)| first.same_input(binding) && gesture.is_for(hold, double_tap))
                .map(|(_, gesture)| *gesture);
            gestures.push((*binding, kept.unwrap_or(Gesture::new(hold, double_tap))));
        }
        self.gestures = gestures;
        self.table = Some(table);
    }
}

/// Whether it's a Use screen binding as a hold: the screen used while it's held, not a gesture.
fn is_held_use(binding: &BridgeBinding) -> bool {
    binding.action() == Some(Action::UseScreen) && binding.trigger() == Trigger::Hold
}

fn controls() -> std::sync::MutexGuard<'static, Controls> {
    CONTROLS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Once a frame: the app's controls taken, and each press, hold and double tap of an input whose binding counts
/// counted for the app (or, Use screen's, done).
pub fn on_frame() {
    let Some(bridge) = bridge::get() else { return };
    let in_game = crate::d3d::game_shown();
    let now = Instant::now();
    // A press of Cab Deck's whose release never came as a message (the window lost the keyboard): over once
    // the key is up.
    for (key, ours) in PRESSED_FOR_CABDECK.iter().enumerate() {
        // SAFETY: a plain query, no pointers.
        if ours.load(Ordering::Acquire) && unsafe { GetAsyncKeyState(key as i32) } as u16 & 0x8000 == 0 {
            ours.store(false, Ordering::Release);
        }
    }
    // Taken out of the lock while they're stepped: whether a binding counts asks the controls again (whether the
    // screen is in use).
    let (bindings, mut gestures) = {
        let mut controls = controls();
        if let Some(table) = bridge.host.controls.read() {
            controls.take(table);
        }
        (controls.bindings().to_vec(), std::mem::take(&mut controls.gestures))
    };
    let mut made = Vec::new();
    for (first, gesture) in gestures.iter_mut() {
        let on_it = || bindings.iter().filter(|other| other.same_input(first) && !is_held_use(other));
        let use_screen = on_it().any(|binding| binding.action() == Some(Action::UseScreen));
        let counts = || in_game && if use_screen { input::toggle_counts() && held_ok(first) } else { counts(first) };
        let Some(gestured) = gesture.step(down(&first.input), counts, now) else { continue };
        let trigger = match gestured {
            Gestured::Press => Trigger::Press,
            Gestured::Hold => Trigger::Hold,
            Gestured::DoubleTap => Trigger::DoubleTap,
        };
        made.extend(on_it().filter(|binding| binding.trigger() == trigger).filter_map(BridgeBinding::action));
    }
    // Only this frame's call changes them: put back as they are now.
    controls().gestures = gestures;
    for action in made {
        if action == Action::UseScreen {
            input::toggle_use();
        } else {
            bridge.plugin.action_presses[action as usize].fetch_add(1, Ordering::AcqRel);
            log!("{action:?} pressed");
        }
    }
}

/// Whether a Use screen binding as a hold is held now (with its modifier, if it has one).
pub fn use_screen_held() -> bool {
    // Copied out: the lock isn't held while inputs are asked.
    let held: Vec<BridgeBinding> = controls().bindings().iter().filter(|b| is_held_use(b)).copied().collect();
    held.iter().any(|binding| down(&binding.input) && held_ok(binding))
}

/// Whether any binding presses Use screen on and off (as a press or a double tap).
pub fn use_screen_toggles() -> bool {
    controls().bindings().iter().any(|binding| binding.action() == Some(Action::UseScreen) && !is_held_use(binding))
}

/// Whether an input is down now: a keyboard key or a mouse button, as Windows has it; a controller's as last read.
fn down(input: &BridgeInput) -> bool {
    if input.device == BridgeInput::CONTROLLER {
        return crate::controllers::down(input);
    }
    // SAFETY: a plain query, no pointers.
    input.virtual_key().is_some_and(|key| unsafe { GetAsyncKeyState(i32::from(key)) } as u16 & 0x8000 != 0)
}

/// The inputs of the controller `controller` (its id hashed) that anything is bound to, as the game is kept from
/// them while the screen is in use: its buttons (bit `n - 1` for button `n`) and its D-pads (bit `n` for D-pad
/// `n`, all its ways). An input held first as a modifier is bound too. Axes stay the game's.
pub fn hidden_on(controller: u64) -> (u128, u8) {
    let (mut buttons, mut povs) = (0u128, 0u8);
    for binding in controls().bindings() {
        let held = (binding.modifier == BridgeBinding::HELD).then_some(&binding.held);
        for input in std::iter::once(&binding.input).chain(held) {
            if input.device != BridgeInput::CONTROLLER || input.controller != controller {
                continue;
            }
            match input.kind {
                BridgeInput::BUTTON if (1..=128).contains(&input.code) => buttons |= 1 << (input.code - 1),
                BridgeInput::POV if input.code < 8 => povs |= 1 << input.code,
                _ => {}
            }
        }
    }
    (buttons, povs)
}

/// Whether a binding's modifier's input held first is (none to hold: it is).
fn held_ok(binding: &BridgeBinding) -> bool {
    binding.modifier != BridgeBinding::HELD || down(&binding.held)
}

/// Whether a binding counts now: with Cab Deck on the screen, and the screen in use (with the Use screen
/// modifier), or the player not typing into Cab Deck (and holding its modifier's input, if it has one).
fn counts(binding: &BridgeBinding) -> bool {
    bridge::screen_on()
        && if binding.modifier == BridgeBinding::USE_SCREEN {
            input::interaction_active()
        } else {
            !typing::typing() && held_ok(binding)
        }
}

/// The bound keys whose press is Cab Deck's, by virtual-key code: down while their binding counted, until let
/// go. The game is kept from all of that press, not only its going down: its release and its state as it's
/// held too, however the binding counts meanwhile (the interaction key let go first). In ATS 1.62 Alt+1 left the
/// cab's camera: the 1's release, or its state once Alt was up, still reached the game.
static PRESSED_FOR_CABDECK: [AtomicBool; 256] = [const { AtomicBool::new(false) }; 256];

/// A key message's verdict (`key` its side's virtual-key code, `down` whether it's a key going down): whether
/// the game is kept from it. Going down while its binding counts, the press becomes Cab Deck's
/// ([`PRESSED_FOR_CABDECK`]) and every message of it after is kept too; going up, it's Cab Deck's no more.
pub fn take_message(key: u32, down: bool) -> bool {
    let Some(ours) = PRESSED_FOR_CABDECK.get(key as usize) else { return false };
    if !down {
        return ours.swap(false, Ordering::AcqRel);
    }
    if counts_now(key) {
        ours.store(true, Ordering::Release);
    }
    ours.load(Ordering::Acquire)
}

/// Whether the game is kept from `key` (a virtual-key code; the generic Shift, Ctrl and Alt stand for both
/// sides) now, as its polling asks: a keyboard key bound whose binding counts, or whose press is Cab Deck's.
pub fn taken(key: u32) -> bool {
    let ours = sides(key)
        .iter()
        .any(|side| PRESSED_FOR_CABDECK.get(*side as usize).is_some_and(|k| k.load(Ordering::Acquire)));
    ours || counts_now(key)
}

/// Whether `key` (as [`taken`] takes it) is a keyboard key bound whose binding counts now.
fn counts_now(key: u32) -> bool {
    let sides = sides(key);
    let keyboard = |binding: &&BridgeBinding| {
        binding.input.device == BridgeInput::KEYBOARD
            && binding.action().is_some_and(|action| action != Action::UseScreen)
            && sides.iter().any(|side| binding.input.virtual_key() == Some(*side as u16))
    };
    // Copied out: whether one counts asks the controls again.
    let bound: Vec<BridgeBinding> = controls().bindings().iter().filter(keyboard).copied().collect();
    bound.iter().any(counts)
}

/// The keys `key` stands for: both sides for the generic Shift, Ctrl and Alt, else itself.
fn sides(key: u32) -> [u32; 2] {
    match key {
        k if k == vk(VK_SHIFT) => [vk(VK_LSHIFT), vk(VK_RSHIFT)],
        k if k == vk(VK_CONTROL) => [vk(VK_LCONTROL), vk(VK_RCONTROL)],
        k if k == vk(VK_MENU) => [vk(VK_LMENU), vk(VK_RMENU)],
        k => [k, k],
    }
}

/// The side of a key message's Shift, Ctrl or Alt (its `wParam` is the generic one), from its `lParam`:
/// right Ctrl and Alt are extended keys, right Shift has its own scan code. Any other key as it is.
pub fn sided(key: u32, lparam: isize) -> u32 {
    let extended = (lparam >> 24) & 1 != 0;
    let scancode = (lparam >> 16) & 0xff;
    match key {
        k if k == vk(VK_SHIFT) => vk(if scancode == 0x36 { VK_RSHIFT } else { VK_LSHIFT }),
        k if k == vk(VK_CONTROL) => vk(if extended { VK_RCONTROL } else { VK_LCONTROL }),
        k if k == vk(VK_MENU) => vk(if extended { VK_RMENU } else { VK_LMENU }),
        k => k,
    }
}

fn vk(key: VIRTUAL_KEY) -> u32 {
    u32::from(key.0)
}

#[cfg(test)]
mod tests {
    use cabdeck_shared::controls::{Binding, Device, Direction, Input, Modifier, controller_hash};

    use super::*;

    #[test]
    fn a_controllers_bound_buttons_and_dpads_are_the_ones_hidden() {
        let wheel = Device::Controller("{g29}".into());
        let on_wheel = |input| Binding { device: wheel.clone(), input, modifier: None, trigger: Trigger::Press };
        let next = Binding {
            modifier: Some(Modifier::Held { device: wheel.clone(), input: Input::Button(7) }),
            ..on_wheel(Input::Pov { hat: 0, direction: Direction::Right })
        };
        let use_screen = Binding { trigger: Trigger::Hold, ..on_wheel(Input::Button(7)) };
        let volume = on_wheel(Input::Button(20));
        let pad = Binding { device: Device::Controller("xinput:0".into()), ..on_wheel(Input::Button(1)) };
        let alt = Binding::of_virtual_key(0xa4, None, Trigger::Hold);
        let table = ControlTable::new([
            (Action::UseScreen, &use_screen),
            (Action::UseScreen, &alt),
            (Action::NextTrack, &next),
            (Action::VolumeUp, &volume),
            (Action::PlayPause, &pad),
        ]);
        let before = controls().table;
        controls().take(table);
        let (buttons, povs) = hidden_on(controller_hash("{G29}"));
        assert_eq!(buttons, 1 << 6 | 1 << 19, "buttons 7 and 20");
        assert_eq!(povs, 1, "its first D-pad");
        assert_eq!(hidden_on(controller_hash("xinput:0")), (1, 0));
        assert_eq!(hidden_on(controller_hash("{other}")), (0, 0));
        // The keyboard's Alt is no controller's.
        if let Some(before) = before {
            controls().take(before);
        } else {
            controls().take(ControlTable::default());
        }
    }

    #[test]
    fn a_messages_shift_ctrl_and_alt_get_their_side() {
        // Right Alt (AltGr) and right Ctrl are extended keys.
        assert_eq!(sided(0x12, 1 << 24 | 0x38 << 16), 0xa5);
        assert_eq!(sided(0x12, 0x38 << 16), 0xa4);
        assert_eq!(sided(0x11, 1 << 24 | 0x1d << 16), 0xa3);
        assert_eq!(sided(0x10, 0x36 << 16), 0xa1);
        assert_eq!(sided(0x10, 0x2a << 16), 0xa0);
        // Any other key as it is.
        assert_eq!(sided(0x31, 0x02 << 16), 0x31);
    }

    #[test]
    fn the_generic_modifiers_stand_for_both_sides() {
        assert_eq!(sides(0x11), [0xa2, 0xa3]);
        assert_eq!(sides(0x31), [0x31, 0x31]);
    }

    #[test]
    fn a_press_of_cabdecks_is_kept_from_the_game_to_its_release() {
        // No bridge here, so no binding counts: a press of 2 isn't Cab Deck's, the game gets it.
        assert!(!take_message(0x32, true) && !take_message(0x32, false));
        // A press of 1 that went down as Cab Deck's: its repeats, its state and its release are kept too, the
        // binding counting or not by then; after its release, nothing.
        PRESSED_FOR_CABDECK[0x31].store(true, Ordering::Release);
        assert!(take_message(0x31, true));
        assert!(taken(0x31));
        assert!(take_message(0x31, false));
        assert!(!taken(0x31) && !take_message(0x31, false) && !take_message(0x31, true));
    }
}

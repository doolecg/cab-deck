//! Cab Deck's controls: one list of actions, each with any number of bindings, from any device.
//!
//! A [`Binding`] is a device (the keyboard, the mouse, or a game controller by its id), an input on it (a key,
//! a button, a D-pad direction, or an axis past a point), an optional [`Modifier`] (the screen in use, or
//! another input held first), and how it's pressed: a press, a hold or a double tap ([`Trigger`]).
//!
//! The app keeps them in its settings (`cabdeck_host::settings::Controls`, with a TypeScript copy in
//! `ui/src/shared/controls.ts`) and hands them to the plugin through the bridge as a [`ControlTable`], plain data;
//! the plugin turns the inputs' ups and downs into the actions' presses ([`Gesture`]).

use std::time::{Duration, Instant};

#[cfg(feature = "serde")]
use serde::{Deserialize, Serialize};

/// What a binding does.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "serde", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
#[repr(u8)]
pub enum Action {
    /// Using the screen: the mouse and keys go to it. Held, while held; pressed (or double-tapped), on until
    /// pressed again.
    UseScreen = 0,
    /// The playing app's volume up and down a step.
    VolumeUp = 1,
    VolumeDown = 2,
    PlayPause = 3,
    /// The next song, and the one before (or the song's start, past its first seconds).
    NextTrack = 4,
    PreviousTrack = 5,
    /// The screen's brightness a step down and up.
    BrightnessDown = 6,
    BrightnessUp = 7,
    /// The sidebar's Home button.
    Home = 8,
    /// The open app's own back button (out of a list, a page, a search), or Home from an app with none.
    Back = 9,
    /// Opens Maps, and the music app last used.
    Maps = 10,
    Music = 11,
    /// Moves round the screen (the plan's phase 4: a focus ring); on the map, it pans.
    Up = 12,
    Down = 13,
    Left = 14,
    Right = 15,
    /// Presses what's chosen (the plan's phase 4).
    Ok = 16,
    /// The map a step closer and further, and back onto the truck.
    ZoomIn = 17,
    ZoomOut = 18,
    Recentre = 19,
    /// Maps' search.
    Search = 20,
    /// The route's spoken directions off, or on again.
    MuteGuidance = 21,
}

pub const ACTION_COUNT: usize = 22;

impl Action {
    pub const ALL: [Action; ACTION_COUNT] = [
        Action::UseScreen,
        Action::VolumeUp,
        Action::VolumeDown,
        Action::PlayPause,
        Action::NextTrack,
        Action::PreviousTrack,
        Action::BrightnessDown,
        Action::BrightnessUp,
        Action::Home,
        Action::Back,
        Action::Maps,
        Action::Music,
        Action::Up,
        Action::Down,
        Action::Left,
        Action::Right,
        Action::Ok,
        Action::ZoomIn,
        Action::ZoomOut,
        Action::Recentre,
        Action::Search,
        Action::MuteGuidance,
    ];

    /// The action numbered `code` (its place in [`Action::ALL`]), as the bridge carries it.
    pub fn from_code(code: u8) -> Option<Self> {
        Self::ALL.get(usize::from(code)).copied()
    }
}

/// Where an input comes from. All keyboards are one keyboard and all mice one mouse, as Windows sees them; each
/// game controller (a wheel, a button box, a gamepad) is its own, by the id DirectInput gives it.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "serde", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub enum Device {
    Keyboard,
    Mouse,
    /// A controller, by its id: its instance GUID, as DirectInput gives it (`{6f1d2b60-…}`).
    Controller(String),
}

/// What's pressed on a device.
#[derive(Clone, Copy, Debug, PartialEq)]
#[cfg_attr(feature = "serde", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub enum Input {
    /// A keyboard key, by its Windows virtual-key code (0x31 the 1 key, 0xA4 Left Alt).
    Key(u16),
    /// A button: the mouse's (1 left, 2 right, 3 middle, 4 back, 5 forward) or a controller's (from 1, as Windows'
    /// game controller settings number them).
    Button(u16),
    /// A D-pad (point-of-view hat) pushed one way: the controller's hat `hat` (from 0).
    Pov { hat: u8, direction: Direction },
    /// An axis pushed past a point: the controller's axis `axis` (from 0: X, Y, Z, Rx, Ry, Rz, then its sliders),
    /// toward its plus or minus end, past `past` of the way from its middle (0 to 1).
    Axis { axis: u8, toward: Toward, past: f32 },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "serde", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
#[repr(u8)]
pub enum Direction {
    Up = 0,
    Right = 1,
    Down = 2,
    Left = 3,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "serde", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
#[repr(u8)]
pub enum Toward {
    Plus = 0,
    Minus = 1,
}

/// What must be so for a binding to count, besides its own input.
#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "serde", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub enum Modifier {
    /// Only while the screen is in use (Use screen held, or pressed on): Alt+1 for volume down, Alt being Use
    /// screen's key. Without it, a binding counts whenever Cab Deck is on the screen and the player isn't typing
    /// into it.
    UseScreen,
    /// Only while another input is held: Button 7 + D-pad right.
    Held { device: Device, input: Input },
}

/// How a binding's input is pressed. An input with a press and a hold (or a double tap) bound counts its press
/// as it's let go (or once no second tap came): Volume up pressed and Next song held on one key.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "serde", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
#[repr(u8)]
pub enum Trigger {
    #[default]
    Press = 0,
    /// Held [`HOLD_MS`] (Use screen: while held).
    Hold = 1,
    /// Pressed twice within [`DOUBLE_TAP_MS`].
    DoubleTap = 2,
}

impl Trigger {
    pub fn from_code(code: u8) -> Option<Self> {
        [Self::Press, Self::Hold, Self::DoubleTap].into_iter().find(|trigger| *trigger as u8 == code)
    }
}

/// One way to do an action.
#[derive(Clone, Debug, PartialEq)]
#[cfg_attr(feature = "serde", derive(Serialize, Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct Binding {
    pub device: Device,
    pub input: Input,
    #[cfg_attr(feature = "serde", serde(default, skip_serializing_if = "Option::is_none"))]
    pub modifier: Option<Modifier>,
    #[cfg_attr(feature = "serde", serde(default))]
    pub trigger: Trigger,
}

/// The mouse buttons' Windows virtual-key codes, by their number in [`Input::Button`] (1 left, 2 right, 3 middle,
/// 4 back, 5 forward).
const MOUSE_VKS: [u16; 5] = [0x01, 0x02, 0x04, 0x05, 0x06];

impl Binding {
    /// A key of the keyboard or a button of the mouse, by its Windows virtual-key code (as the settings kept them
    /// before: 0x05 the mouse's back button), pressed as `trigger`.
    pub fn of_virtual_key(code: u16, modifier: Option<Modifier>, trigger: Trigger) -> Self {
        let (device, input) = match MOUSE_VKS.iter().position(|vk| *vk == code) {
            Some(button) => (Device::Mouse, Input::Button(button as u16 + 1)),
            None => (Device::Keyboard, Input::Key(code)),
        };
        Self { device, input, modifier, trigger }
    }

    /// Whether it makes sense: a key or button that exists, an axis's point within its travel, a modifier other
    /// than its own input. A binding that doesn't (written by hand, or by a newer Cab Deck) is left out.
    pub fn is_valid(&self) -> bool {
        valid_input(&self.device, &self.input)
            && match &self.modifier {
                None | Some(Modifier::UseScreen) => true,
                Some(Modifier::Held { device, input }) => {
                    valid_input(device, input) && (device, input) != (&self.device, &self.input)
                }
            }
    }
}

fn valid_input(device: &Device, input: &Input) -> bool {
    match (device, input) {
        (Device::Keyboard, Input::Key(code)) => (1..=0xfe).contains(code),
        (Device::Mouse, Input::Button(button)) => (1..=MOUSE_VKS.len() as u16).contains(button),
        (Device::Controller(id), input) => {
            !id.is_empty()
                && match *input {
                    Input::Key(_) => false,
                    Input::Button(button) => (1..=128).contains(&button),
                    Input::Pov { hat, .. } => hat < 4,
                    Input::Axis { axis, past, .. } => axis < 8 && past.is_finite() && (0.05..=1.0).contains(&past),
                }
        }
        _ => false,
    }
}

// --- Through the bridge ------------------------------------------------------------------------------------------

/// The most bindings the bridge carries, all actions together.
pub const MAX_BINDINGS: usize = 64;

/// How long (ms) an input held is a hold (owner 2026-11-13: one second): Volume up held is the next song.
pub const HOLD_MS: u64 = 1000;
/// How soon (ms) a second tap must follow the first to be a double tap.
pub const DOUBLE_TAP_MS: u64 = 300;

/// An input as the bridge carries it. Plain data: numbers only.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BridgeInput {
    /// A controller's id hashed ([`controller_hash`]); 0 for the keyboard and mouse.
    pub controller: u64,
    /// [`BridgeInput::KEYBOARD`], [`BridgeInput::MOUSE`] or [`BridgeInput::CONTROLLER`]; 0: none.
    pub device: u8,
    /// [`BridgeInput::KEY`], [`BridgeInput::BUTTON`], [`BridgeInput::POV`] or [`BridgeInput::AXIS`].
    pub kind: u8,
    /// A D-pad's [`Direction`], or an axis's [`Toward`].
    pub detail: u8,
    pub reserved: u8,
    /// The key's virtual-key code, the button's number, the hat's or the axis's.
    pub code: u16,
    pub reserved2: u16,
    /// An axis's point (0 to 1).
    pub past: f32,
}

impl BridgeInput {
    pub const KEYBOARD: u8 = 1;
    pub const MOUSE: u8 = 2;
    pub const CONTROLLER: u8 = 3;

    pub const KEY: u8 = 1;
    pub const BUTTON: u8 = 2;
    pub const POV: u8 = 3;
    pub const AXIS: u8 = 4;

    pub fn new(device: &Device, input: &Input) -> Self {
        let (device, controller) = match device {
            Device::Keyboard => (Self::KEYBOARD, 0),
            Device::Mouse => (Self::MOUSE, 0),
            Device::Controller(id) => (Self::CONTROLLER, controller_hash(id)),
        };
        let (kind, code, detail, past) = match *input {
            Input::Key(code) => (Self::KEY, code, 0, 0.0),
            Input::Button(button) => (Self::BUTTON, button, 0, 0.0),
            Input::Pov { hat, direction } => (Self::POV, u16::from(hat), direction as u8, 0.0),
            Input::Axis { axis, toward, past } => (Self::AXIS, u16::from(axis), toward as u8, past),
        };
        Self { controller, device, kind, detail, reserved: 0, code, reserved2: 0, past }
    }

    /// The Windows virtual-key code that tells whether it's down, for a keyboard key or a mouse button: the
    /// plugin asks Windows (`GetAsyncKeyState`). `None` for a controller's.
    pub fn virtual_key(&self) -> Option<u16> {
        match (self.device, self.kind) {
            (Self::KEYBOARD, Self::KEY) => Some(self.code),
            (Self::MOUSE, Self::BUTTON) => MOUSE_VKS.get(usize::from(self.code).checked_sub(1)?).copied(),
            _ => None,
        }
    }
}

/// A controller's id as the bridge carries it: hashed, the same whatever its letters' case.
pub fn controller_hash(id: &str) -> u64 {
    crate::cityhash::city_hash64(id.to_ascii_lowercase().as_bytes())
}

/// A binding as the bridge carries it.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BridgeBinding {
    pub input: BridgeInput,
    /// The input held first, for [`BridgeBinding::HELD`].
    pub held: BridgeInput,
    /// Its [`Action`], by number.
    pub action: u8,
    /// Its [`Trigger`], by number.
    pub trigger: u8,
    /// [`BridgeBinding::NONE`], [`BridgeBinding::USE_SCREEN`] or [`BridgeBinding::HELD`].
    pub modifier: u8,
    pub reserved: u8,
}

impl BridgeBinding {
    pub const NONE: u8 = 0;
    pub const USE_SCREEN: u8 = 1;
    pub const HELD: u8 = 2;

    pub fn new(action: Action, binding: &Binding) -> Self {
        let (modifier, held) = match &binding.modifier {
            None => (Self::NONE, BridgeInput::default()),
            Some(Modifier::UseScreen) => (Self::USE_SCREEN, BridgeInput::default()),
            Some(Modifier::Held { device, input }) => (Self::HELD, BridgeInput::new(device, input)),
        };
        Self {
            input: BridgeInput::new(&binding.device, &binding.input),
            held,
            action: action as u8,
            trigger: binding.trigger as u8,
            modifier,
            reserved: 0,
        }
    }

    pub fn action(&self) -> Option<Action> {
        Action::from_code(self.action)
    }

    pub fn trigger(&self) -> Trigger {
        Trigger::from_code(self.trigger).unwrap_or_default()
    }

    /// Whether it's pressed the same way as `other`: its input, its modifier, its trigger.
    pub fn same_press(&self, other: &Self) -> bool {
        self.input == other.input
            && self.modifier == other.modifier
            && self.held == other.held
            && self.trigger == other.trigger
    }

    /// Whether it's on the same input with the same modifier as `other`, whatever their triggers: one
    /// [`Gesture`] tells them apart.
    pub fn same_input(&self, other: &Self) -> bool {
        self.input == other.input && self.modifier == other.modifier && self.held == other.held
    }
}

/// Every binding, as the app last handed them over.
#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct ControlTable {
    /// How many of `bindings` there are (at most [`MAX_BINDINGS`]: more, read torn, is read as that).
    pub count: u32,
    pub bindings: [BridgeBinding; MAX_BINDINGS],
}

impl Default for ControlTable {
    fn default() -> Self {
        Self { count: 0, bindings: [BridgeBinding::default(); MAX_BINDINGS] }
    }
}

impl ControlTable {
    /// The bindings of each action in turn, as [`Action::ALL`] orders them. One pressed the same way as one
    /// before it is left out (a player's own Alt+4 for a volume key, from before the brightness keys took 4 and
    /// 5 by default): the first keeps it, and one press never does two things. Past [`MAX_BINDINGS`], the rest
    /// too.
    pub fn new<'a>(bindings: impl IntoIterator<Item = (Action, &'a Binding)>) -> Self {
        let mut table = Self::default();
        let mut count = 0;
        for (action, binding) in bindings {
            let packed = BridgeBinding::new(action, binding);
            if count == MAX_BINDINGS {
                break;
            }
            if table.bindings[..count].iter().any(|earlier| earlier.same_press(&packed)) {
                continue;
            }
            table.bindings[count] = packed;
            count += 1;
        }
        table.count = count as u32;
        table
    }

    pub fn bindings(&self) -> &[BridgeBinding] {
        &self.bindings[..(self.count as usize).min(MAX_BINDINGS)]
    }
}

// SAFETY: integers and floats only (see `Plain`); a count read torn is bounded by `ControlTable::bindings`, and
// an action or trigger number that fits none is passed over.
unsafe impl crate::Plain for ControlTable {}

// --- Game controllers' inputs -----------------------------------------------------------------------------------

/// The most buttons, D-pads and axes of a controller Cab Deck reads (as DirectInput's `DIJOYSTATE2` has them).
pub const CONTROLLER_BUTTONS: usize = 128;
pub const CONTROLLER_POVS: usize = 4;
/// X, Y, Z, Rx, Ry, Rz, then two sliders.
pub const CONTROLLER_AXES: usize = 8;

/// A controller's id for an Xbox pad, read through XInput (`xinput:0` to `xinput:3`, by the slot Windows gives
/// it).
pub fn xinput_id(slot: u32) -> String {
    format!("xinput:{slot}")
}

/// A controller's inputs as last read: what its bindings ask ([`ControllerState::down`]).
#[derive(Clone, Debug, PartialEq)]
pub struct ControllerState {
    /// Its id hashed ([`controller_hash`]).
    pub controller: u64,
    pub buttons: [bool; CONTROLLER_BUTTONS],
    /// Each D-pad's direction, in hundredths of a degree clockwise from up; `None` when it's centred (or the
    /// controller has no such D-pad).
    pub povs: [Option<u32>; CONTROLLER_POVS],
    /// Each axis from -1 to 1, 0 its middle.
    pub axes: [f32; CONTROLLER_AXES],
}

impl ControllerState {
    pub fn new(id: &str) -> Self {
        Self {
            controller: controller_hash(id),
            buttons: [false; CONTROLLER_BUTTONS],
            povs: [None; CONTROLLER_POVS],
            axes: [0.0; CONTROLLER_AXES],
        }
    }

    /// As DirectInput reads a controller: each axis from `-range` to `range`, each D-pad in hundredths of a degree
    /// (its low word 0xFFFF when centred), each button down with its top bit set.
    pub fn from_direct_input(
        id: &str,
        axes: &[i32; CONTROLLER_AXES],
        range: i32,
        povs: &[u32; CONTROLLER_POVS],
        buttons: &[u8; CONTROLLER_BUTTONS],
    ) -> Self {
        let mut state = Self::new(id);
        for (axis, value) in state.axes.iter_mut().zip(axes) {
            *axis = (*value as f32 / range.max(1) as f32).clamp(-1.0, 1.0);
        }
        for (pov, value) in state.povs.iter_mut().zip(povs) {
            *pov = (value & 0xffff != 0xffff).then_some(value % 36000);
        }
        for (button, value) in state.buttons.iter_mut().zip(buttons) {
            *button = value & 0x80 != 0;
        }
        state
    }

    /// As XInput reads an Xbox pad (its `XINPUT_GAMEPAD`), numbered as Windows' game controller settings number
    /// the same pad: buttons 1 A, 2 B, 3 X, 4 Y, 5 LB, 6 RB, 7 Back, 8 Start, 9 and 10 the sticks pressed; its
    /// D-pad hat 0; axes 0 and 1 the left stick, 3 and 4 the right (up is minus, as DirectInput has them), 2 the
    /// left trigger and 5 the right (0 let go, 1 pulled all the way).
    pub fn from_xinput(id: &str, buttons: u16, triggers: [u8; 2], left: [i16; 2], right: [i16; 2]) -> Self {
        const MAPPED: [u16; 10] = [0x1000, 0x2000, 0x4000, 0x8000, 0x0100, 0x0200, 0x0020, 0x0010, 0x0040, 0x0080];
        let mut state = Self::new(id);
        for (button, bit) in state.buttons.iter_mut().zip(MAPPED) {
            *button = buttons & bit != 0;
        }
        let (up, down, left_bit, right_bit) =
            (buttons & 0x0001 != 0, buttons & 0x0002 != 0, buttons & 0x0004 != 0, buttons & 0x0008 != 0);
        state.povs[0] = match (up, right_bit, down, left_bit) {
            (true, false, _, true) => Some(31500),
            (true, true, _, _) => Some(4500),
            (true, false, _, false) => Some(0),
            (false, true, true, _) => Some(13500),
            (false, true, false, _) => Some(9000),
            (false, false, true, true) => Some(22500),
            (false, false, true, false) => Some(18000),
            (false, false, false, true) => Some(27000),
            (false, false, false, false) => None,
        };
        let stick = |value: i16| (f32::from(value) / 32767.0).clamp(-1.0, 1.0);
        state.axes[0] = stick(left[0]);
        state.axes[1] = -stick(left[1]);
        state.axes[3] = stick(right[0]);
        state.axes[4] = -stick(right[1]);
        state.axes[2] = f32::from(triggers[0]) / 255.0;
        state.axes[5] = f32::from(triggers[1]) / 255.0;
        state
    }

    /// Whether `input`, one of this controller's, is down: a button held, a D-pad pushed its way (a diagonal is
    /// both its ways), an axis past its point toward its end.
    pub fn down(&self, input: &BridgeInput) -> bool {
        if input.device != BridgeInput::CONTROLLER || input.controller != self.controller {
            return false;
        }
        match input.kind {
            BridgeInput::BUTTON => {
                usize::from(input.code).checked_sub(1).and_then(|i| self.buttons.get(i)).copied().unwrap_or(false)
            }
            BridgeInput::POV => self.povs.get(usize::from(input.code)).copied().flatten().is_some_and(|angle| {
                // A quarter turn each way, the diagonals shared: up from 315° through 45°.
                let middle = u32::from(input.detail) * 9000;
                let off = (angle + 36000 - middle) % 36000;
                off <= 4500 || off >= 31500
            }),
            BridgeInput::AXIS => self.axes.get(usize::from(input.code)).is_some_and(|value| {
                if input.detail == Toward::Minus as u8 { *value <= -input.past } else { *value >= input.past }
            }),
            _ => false,
        }
    }
}

// --- From ups and downs to presses -------------------------------------------------------------------------------

/// What an input's [`Gesture`] says happened.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gestured {
    Press,
    Hold,
    DoubleTap,
}

/// One input (with its modifier), from one frame to the next, told apart into presses, holds and double taps by
/// the triggers bound on it ([`Gesture::new`]).
///
/// - A press alone counts as the input goes down.
/// - With a hold bound too, a press counts as it's let go before [`HOLD_MS`], and the hold once it's been held
///   that long (as a car stereo's button: a press counted as it went down would step the volume on every hold).
/// - With a double tap bound too, a press counts once no second tap came within [`DOUBLE_TAP_MS`], and the
///   double tap as the second goes down.
///
/// Whether it counts at all is asked as it goes down, and kept until it's let go.
#[derive(Clone, Copy, Debug)]
pub struct Gesture {
    hold: bool,
    double_tap: bool,
    /// Since when it's down, if it is.
    down_since: Option<Instant>,
    /// Whether this press counts (as it went down).
    counts: bool,
    /// Whether this press has been counted already (as a hold, or as a double tap's second).
    done: bool,
    /// A first tap waiting for a second ([`Gesture::double_tap`]): when it went down.
    tapped: Option<Instant>,
}

impl Gesture {
    /// For an input with a hold bound (`hold`) and a double tap (`double_tap`), or neither: a press alone.
    pub const fn new(hold: bool, double_tap: bool) -> Self {
        Self { hold, double_tap, down_since: None, counts: false, done: false, tapped: None }
    }

    /// Whether it's set for these triggers.
    pub fn is_for(&self, hold: bool, double_tap: bool) -> bool {
        (self.hold, self.double_tap) == (hold, double_tap)
    }

    /// The input `down` or not at `now` (once a frame): what that makes. `counts` is asked as it goes down.
    pub fn step(&mut self, down: bool, counts: impl FnOnce() -> bool, now: Instant) -> Option<Gestured> {
        let since = |at: Instant, ms: u64| now.duration_since(at) >= Duration::from_millis(ms);
        // A first tap no second followed in time: its press (and a tap going down now is a first one).
        let mut expired = None;
        if let Some(tapped) = self.tapped
            && since(tapped, DOUBLE_TAP_MS)
            && self.down_since.is_none()
        {
            self.tapped = None;
            expired = Some(Gestured::Press);
        }
        let now_made = match (down, self.down_since) {
            (true, None) => {
                self.down_since = Some(now);
                self.counts = counts();
                self.done = false;
                if !self.counts {
                    self.tapped = None;
                    return expired;
                }
                if self.double_tap
                    && let Some(tapped) = self.tapped.take()
                    && !since(tapped, DOUBLE_TAP_MS)
                {
                    self.done = true;
                    return Some(Gestured::DoubleTap);
                }
                if !self.hold && !self.double_tap {
                    self.done = true;
                    return Some(Gestured::Press);
                }
                None
            }
            (true, Some(at)) => (self.counts && !self.done && self.hold && since(at, HOLD_MS)).then(|| {
                self.done = true;
                self.tapped = None;
                Gestured::Hold
            }),
            (false, Some(at)) => {
                self.down_since = None;
                if !self.counts || self.done {
                    return None;
                }
                if self.double_tap {
                    // Waits for a second tap (or, a hold bound too and no tap after, the press later).
                    self.tapped = Some(at);
                    return None;
                }
                Some(Gestured::Press)
            }
            (false, None) => None,
        };
        // Both at once can't be: a tap going down just after one expired is a first tap, which makes nothing yet.
        expired.or(now_made)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(code: u16) -> Binding {
        Binding { device: Device::Keyboard, input: Input::Key(code), modifier: None, trigger: Trigger::Press }
    }

    #[test]
    fn mouse_buttons_and_keys_by_their_virtual_key() {
        let back = Binding::of_virtual_key(0x05, None, Trigger::Hold);
        assert_eq!((back.device.clone(), back.input), (Device::Mouse, Input::Button(4)));
        assert_eq!(BridgeInput::new(&back.device, &back.input).virtual_key(), Some(0x05));
        let alt = Binding::of_virtual_key(0xa4, None, Trigger::Press);
        assert_eq!((alt.device.clone(), alt.input), (Device::Keyboard, Input::Key(0xa4)));
        assert_eq!(BridgeInput::new(&alt.device, &alt.input).virtual_key(), Some(0xa4));
        let pad = BridgeInput::new(&Device::Controller("{pad}".into()), &Input::Button(3));
        assert_eq!(pad.virtual_key(), None);
        assert_eq!(pad.controller, controller_hash("{PAD}"));
        assert_ne!(pad.controller, 0);
    }

    #[test]
    fn a_binding_that_makes_no_sense_is_not_valid() {
        assert!(key(0x31).is_valid());
        assert!(!key(0).is_valid() && !key(0x1ff).is_valid());
        let mouse = |button| Binding { device: Device::Mouse, input: Input::Button(button), ..key(1) };
        assert!(mouse(5).is_valid() && !mouse(6).is_valid() && !mouse(0).is_valid());
        let wheel = |input| Binding { device: Device::Controller("{g29}".into()), input, ..key(1) };
        assert!(wheel(Input::Button(7)).is_valid() && !wheel(Input::Key(0x31)).is_valid());
        assert!(wheel(Input::Pov { hat: 0, direction: Direction::Right }).is_valid());
        assert!(wheel(Input::Axis { axis: 2, toward: Toward::Minus, past: 0.5 }).is_valid());
        assert!(!wheel(Input::Axis { axis: 2, toward: Toward::Minus, past: f32::NAN }).is_valid());
        assert!(!Binding { device: Device::Controller(String::new()), ..wheel(Input::Button(1)) }.is_valid());
        // The keyboard has no buttons, the mouse no keys.
        assert!(!Binding { device: Device::Keyboard, input: Input::Button(1), ..key(1) }.is_valid());
        // Held with itself.
        let itself = Modifier::Held { device: Device::Keyboard, input: Input::Key(0x31) };
        assert!(!Binding { modifier: Some(itself), ..key(0x31) }.is_valid());
        let ctrl = Modifier::Held { device: Device::Keyboard, input: Input::Key(0xa2) };
        assert!(Binding { modifier: Some(ctrl), ..key(0x31) }.is_valid());
    }

    #[test]
    fn the_table_keeps_the_first_of_two_pressed_the_same_way() {
        let alt4 = Binding { modifier: Some(Modifier::UseScreen), ..key(0x34) };
        let held = Binding { trigger: Trigger::Hold, ..alt4.clone() };
        let alone = key(0x34);
        let table = ControlTable::new([
            (Action::VolumeUp, &alt4),
            (Action::NextTrack, &held),
            (Action::BrightnessDown, &alt4),
            (Action::BrightnessUp, &alone),
        ]);
        let actions: Vec<_> = table.bindings().iter().map(|binding| binding.action()).collect();
        assert_eq!(actions, [Some(Action::VolumeUp), Some(Action::NextTrack), Some(Action::BrightnessUp)]);
        assert!(table.bindings()[0].same_input(&table.bindings()[1]));
        assert!(!table.bindings()[0].same_input(&table.bindings()[2]));
        assert_eq!(table.bindings()[1].trigger(), Trigger::Hold);
        // Past the most the bridge carries: the rest left out.
        let many: Vec<_> = (1..=100).map(key).collect();
        let table = ControlTable::new(many.iter().map(|binding| (Action::PlayPause, binding)));
        assert_eq!(table.bindings().len(), MAX_BINDINGS);
    }

    fn at(start: Instant, ms: u64) -> Instant {
        start + Duration::from_millis(ms)
    }

    #[test]
    fn a_press_alone_counts_as_it_goes_down() {
        let start = Instant::now();
        let mut press = Gesture::new(false, false);
        assert_eq!(press.step(true, || true, at(start, 0)), Some(Gestured::Press));
        assert_eq!(press.step(true, || true, at(start, 5000)), None);
        assert_eq!(press.step(false, || true, at(start, 5100)), None);
        // Down where it doesn't count: nothing, even let go where it would.
        assert_eq!(press.step(true, || false, at(start, 6000)), None);
        assert_eq!(press.step(false, || true, at(start, 6100)), None);
    }

    #[test]
    fn with_a_hold_a_press_counts_as_its_let_go_and_a_hold_at_a_second() {
        let start = Instant::now();
        let mut key = Gesture::new(true, false);
        assert_eq!(key.step(true, || true, at(start, 0)), None);
        assert_eq!(key.step(true, || true, at(start, 300)), None);
        assert_eq!(key.step(false, || true, at(start, 320)), Some(Gestured::Press));
        // Held: a hold at a second, once; let go after, no press.
        assert_eq!(key.step(true, || true, at(start, 1000)), None);
        assert_eq!(key.step(true, || true, at(start, 1990)), None);
        assert_eq!(key.step(true, || true, at(start, 2000)), Some(Gestured::Hold));
        assert_eq!(key.step(true, || true, at(start, 6000)), None);
        assert_eq!(key.step(false, || true, at(start, 6100)), None);
        // Down where it doesn't count (Cab Deck off its screen): neither.
        assert_eq!(key.step(true, || false, at(start, 7000)), None);
        assert_eq!(key.step(true, || true, at(start, 9500)), None);
        assert_eq!(key.step(false, || true, at(start, 9600)), None);
        assert_eq!(key.step(false, || true, at(start, 9700)), None);
    }

    #[test]
    fn with_a_double_tap_a_press_waits_for_no_second() {
        let start = Instant::now();
        let mut key = Gesture::new(false, true);
        // Two taps close together: a double tap as the second goes down, no press.
        assert_eq!(key.step(true, || true, at(start, 0)), None);
        assert_eq!(key.step(false, || true, at(start, 80)), None);
        assert_eq!(key.step(true, || true, at(start, 200)), Some(Gestured::DoubleTap));
        assert_eq!(key.step(false, || true, at(start, 260)), None);
        assert_eq!(key.step(false, || true, at(start, 2000)), None);
        // One tap: its press once the time for a second is over.
        assert_eq!(key.step(true, || true, at(start, 3000)), None);
        assert_eq!(key.step(false, || true, at(start, 3050)), None);
        assert_eq!(key.step(false, || true, at(start, 3200)), None);
        assert_eq!(key.step(false, || true, at(start, 3300)), Some(Gestured::Press));
        assert_eq!(key.step(false, || true, at(start, 3400)), None);
        // A second tap too late: two presses.
        assert_eq!(key.step(true, || true, at(start, 5000)), None);
        assert_eq!(key.step(false, || true, at(start, 5050)), None);
        assert_eq!(key.step(true, || true, at(start, 5400)), Some(Gestured::Press));
        assert_eq!(key.step(false, || true, at(start, 5450)), None);
        assert_eq!(key.step(false, || true, at(start, 5800)), Some(Gestured::Press));
    }

    #[test]
    fn with_all_three_each_is_told_apart() {
        let start = Instant::now();
        let mut key = Gesture::new(true, true);
        // Held: the hold, nothing after.
        assert_eq!(key.step(true, || true, at(start, 0)), None);
        assert_eq!(key.step(true, || true, at(start, 1000)), Some(Gestured::Hold));
        assert_eq!(key.step(false, || true, at(start, 1500)), None);
        assert_eq!(key.step(false, || true, at(start, 2500)), None);
        // Tapped twice: the double tap.
        assert_eq!(key.step(true, || true, at(start, 3000)), None);
        assert_eq!(key.step(false, || true, at(start, 3050)), None);
        assert_eq!(key.step(true, || true, at(start, 3150)), Some(Gestured::DoubleTap));
        assert_eq!(key.step(false, || true, at(start, 3200)), None);
        // Tapped once: the press.
        assert_eq!(key.step(true, || true, at(start, 5000)), None);
        assert_eq!(key.step(false, || true, at(start, 5050)), None);
        assert_eq!(key.step(false, || true, at(start, 5400)), Some(Gestured::Press));
    }

    fn wheel_input(input: Input) -> BridgeInput {
        BridgeInput::new(&Device::Controller("{g29}".into()), &input)
    }

    #[test]
    fn a_controller_read_through_directinput() {
        let mut axes = [0; CONTROLLER_AXES];
        axes[2] = -800;
        let mut povs = [0xffff_ffff; CONTROLLER_POVS];
        povs[0] = 4500;
        let mut buttons = [0u8; CONTROLLER_BUTTONS];
        buttons[6] = 0x80;
        let state = ControllerState::from_direct_input("{G29}", &axes, 1000, &povs, &buttons);
        // Button 7 is the seventh (Windows numbers them from 1).
        assert!(state.down(&wheel_input(Input::Button(7))));
        assert!(!state.down(&wheel_input(Input::Button(6))) && !state.down(&wheel_input(Input::Button(0))));
        // The D-pad up and right at once: both up and right.
        let pov = |direction| wheel_input(Input::Pov { hat: 0, direction });
        assert!(state.down(&pov(Direction::Up)) && state.down(&pov(Direction::Right)));
        assert!(!state.down(&pov(Direction::Down)) && !state.down(&pov(Direction::Left)));
        assert!(!state.down(&wheel_input(Input::Pov { hat: 1, direction: Direction::Up })), "centred");
        // Z at -0.8: past half toward minus, not past 0.9, nothing toward plus.
        let axis = |toward, past| wheel_input(Input::Axis { axis: 2, toward, past });
        assert!(state.down(&axis(Toward::Minus, 0.5)) && !state.down(&axis(Toward::Minus, 0.9)));
        assert!(!state.down(&axis(Toward::Plus, 0.5)));
        // Another controller's button 7, the keyboard's: not this one's.
        let other = BridgeInput::new(&Device::Controller("{pad}".into()), &Input::Button(7));
        assert!(!state.down(&other));
        assert!(!state.down(&BridgeInput::new(&Device::Keyboard, &Input::Key(7))));
    }

    #[test]
    fn a_pad_read_through_xinput() {
        // A and RB held, the D-pad down and left, the right trigger pulled most of the way, the left stick up.
        let state = ControllerState::from_xinput(
            &xinput_id(1),
            0x1000 | 0x0200 | 0x0002 | 0x0004,
            [0, 230],
            [0, 32767],
            [0, 0],
        );
        let pad = |input| BridgeInput::new(&Device::Controller("xinput:1".into()), &input);
        assert!(state.down(&pad(Input::Button(1))) && state.down(&pad(Input::Button(6))));
        assert!(!state.down(&pad(Input::Button(2))));
        let pov = |direction| pad(Input::Pov { hat: 0, direction });
        assert!(state.down(&pov(Direction::Down)) && state.down(&pov(Direction::Left)));
        assert!(!state.down(&pov(Direction::Up)));
        assert!(state.down(&pad(Input::Axis { axis: 5, toward: Toward::Plus, past: 0.8 })));
        assert!(state.down(&pad(Input::Axis { axis: 1, toward: Toward::Minus, past: 0.9 })), "up is minus");
        // Nothing held: nothing down, the D-pad centred.
        let idle = ControllerState::from_xinput(&xinput_id(1), 0, [0, 0], [0, 0], [0, 0]);
        assert_eq!(idle.povs[0], None);
        assert!(!idle.down(&pad(Input::Button(1))));
    }
}

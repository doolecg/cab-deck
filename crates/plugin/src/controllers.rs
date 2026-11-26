//! Game controllers (a wheel, a button box, a gamepad): read by Cab Deck itself, for the player's bindings on them
//! (the plan's phase 2).
//!
//! A thread of its own opens every controller through DirectInput, shared and in the background (non-exclusive:
//! the game keeps its own, force feedback and all, and never waits for this), and reads each a few hundred times
//! a second. Xbox pads are read through XInput instead (DirectInput sees their triggers as one axis), as
//! `xinput:0` to `xinput:3`. Every couple of seconds it looks for controllers plugged in since, and one that's
//! unplugged is let go of: its inputs are up.
//!
//! DirectInput's reads are hooked (`input`): this thread's own run as Cab Deck's ([`hooks::guarded`]), so the
//! hooks leave them as they are.

use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, RwLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use cabdeck_shared::controls::{
    BridgeInput, CONTROLLER_AXES, CONTROLLER_BUTTONS, CONTROLLER_POVS, ControllerState, xinput_id,
};
use windows::Win32::Devices::HumanInterfaceDevice::{
    DI8DEVCLASS_GAMECTRL, DIDATAFORMAT, DIDEVCAPS, DIDEVICEINSTANCEW, DIDF_ABSAXIS, DIEDFL_ATTACHEDONLY,
    DIERR_INPUTLOST, DIERR_NOTACQUIRED, DIOBJECTDATAFORMAT, DIPH_DEVICE, DIPROPGUIDANDPATH, DIPROPHEADER, DIPROPRANGE,
    DIRECTINPUT_VERSION, DISCL_BACKGROUND, DISCL_NONEXCLUSIVE, DirectInput8Create, GUID_POV, GUID_RxAxis, GUID_RyAxis,
    GUID_RzAxis, GUID_Slider, GUID_XAxis, GUID_YAxis, GUID_ZAxis, IDirectInput8W, IDirectInputDevice8W,
};
use windows::Win32::Foundation::HWND;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Input::XboxController::{XINPUT_STATE, XInputGetState};
use windows::core::{BOOL, GUID, Interface};

use crate::{hooks, log};

/// How often the controllers are read.
const READ_EVERY: Duration = Duration::from_millis(4);
/// How often controllers plugged in (and Xbox pads connected) are looked for.
const LOOK_EVERY: Duration = Duration::from_secs(2);
/// Each axis's range, as DirectInput is asked to give it.
const AXIS_RANGE: i32 = 1000;

/// Every controller's inputs as last read.
static STATES: RwLock<Vec<ControllerState>> = RwLock::new(Vec::new());
static STOP: AtomicBool = AtomicBool::new(false);
static THREAD: Mutex<Option<JoinHandle<()>>> = Mutex::new(None);

/// Whether `input` (a controller's) is down, as last read. A controller not plugged in has nothing down.
pub fn down(input: &BridgeInput) -> bool {
    let states = STATES.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    states.iter().any(|state| state.down(input))
}

/// Starts reading the controllers, once the game's window is known (DirectInput wants it). Again after
/// [`shutdown`]; while reading, nothing more.
pub fn start() {
    let mut thread = THREAD.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if thread.is_some() {
        return;
    }
    STOP.store(false, Ordering::Release);
    match std::thread::Builder::new().name("cabdeck-controllers".into()).spawn(run) {
        Ok(started) => *thread = Some(started),
        Err(e) => log!("couldn't start reading the controllers: {e}"),
    }
}

/// Stops reading them, the thread gone before this returns: before the plugin can be unloaded.
pub fn shutdown() {
    STOP.store(true, Ordering::Release);
    let thread = THREAD.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).take();
    if let Some(thread) = thread {
        let _ = thread.join();
    }
    STATES.write().unwrap_or_else(|poisoned| poisoned.into_inner()).clear();
}

fn stopping() -> bool {
    STOP.load(Ordering::Acquire)
}

/// The thread: waits for the game's window, then reads until stopped.
fn run() {
    let window = loop {
        if stopping() {
            return;
        }
        if let Some(window) = crate::d3d::game_window() {
            break window;
        }
        std::thread::sleep(Duration::from_millis(250));
    };
    // Its DirectInput calls are Cab Deck's own: the hooks leave them be.
    hooks::guarded(|| {
        // SAFETY: the game's live top-level window, of this process, for DirectInput's cooperative level.
        let mut reader = match unsafe { Reader::new(window) } {
            Ok(reader) => reader,
            Err(e) => {
                log!("controllers not read: {e}");
                return;
            }
        };
        let mut looked: Option<Instant> = None;
        while !stopping() {
            let now = Instant::now();
            if looked.is_none_or(|at| now.duration_since(at) >= LOOK_EVERY) {
                looked = Some(now);
                // SAFETY: the reader's own DirectInput, on this thread.
                unsafe { reader.look() };
            }
            // SAFETY: as above.
            let states = unsafe { reader.read() };
            *STATES.write().unwrap_or_else(|poisoned| poisoned.into_inner()) = states;
            std::thread::sleep(READ_EVERY);
        }
    });
}

/// A controller opened through DirectInput.
struct Opened {
    instance: GUID,
    id: String,
    name: String,
    device: IDirectInputDevice8W,
}

struct Reader {
    window: HWND,
    direct_input: IDirectInput8W,
    opened: Vec<Opened>,
    /// The Xbox pads connected, by slot.
    pads: [bool; 4],
}

/// A controller's state, as Cab Deck's data format lays it out ([`data_format`]).
#[repr(C)]
#[derive(Clone, Copy)]
struct JoyState {
    axes: [i32; CONTROLLER_AXES],
    povs: [u32; CONTROLLER_POVS],
    buttons: [u8; CONTROLLER_BUTTONS],
}

/// `DIDFT_AXIS`, `DIDFT_POV`, `DIDFT_BUTTON`, `DIDFT_ANYINSTANCE` and `DIDFT_OPTIONAL`.
const DIDFT_AXIS: u32 = 0x03;
const DIDFT_POV: u32 = 0x10;
const DIDFT_BUTTON: u32 = 0x0c;
const DIDFT_ANYINSTANCE: u32 = 0x00ff_ff00;
const DIDFT_OPTIONAL: u32 = 0x8000_0000;

/// Cab Deck's data format for a controller ([`JoyState`]): eight axes, four D-pads and 128 buttons, each there if
/// the controller has it. The objects are leaked, once: DirectInput keeps pointing at them.
fn data_format() -> DIDATAFORMAT {
    static OBJECTS: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    let objects = *OBJECTS.get_or_init(|| {
        static AXES: [GUID; CONTROLLER_AXES] =
            [GUID_XAxis, GUID_YAxis, GUID_ZAxis, GUID_RxAxis, GUID_RyAxis, GUID_RzAxis, GUID_Slider, GUID_Slider];
        let mut objects = Vec::new();
        for (i, guid) in AXES.iter().enumerate() {
            objects.push(DIOBJECTDATAFORMAT {
                pguid: guid,
                dwOfs: (i * 4) as u32,
                dwType: DIDFT_AXIS | DIDFT_ANYINSTANCE | DIDFT_OPTIONAL,
                dwFlags: 0,
            });
        }
        for i in 0..CONTROLLER_POVS {
            objects.push(DIOBJECTDATAFORMAT {
                pguid: &GUID_POV,
                dwOfs: (CONTROLLER_AXES * 4 + i * 4) as u32,
                dwType: DIDFT_POV | DIDFT_ANYINSTANCE | DIDFT_OPTIONAL,
                dwFlags: 0,
            });
        }
        for i in 0..CONTROLLER_BUTTONS {
            objects.push(DIOBJECTDATAFORMAT {
                pguid: std::ptr::null(),
                dwOfs: (CONTROLLER_AXES * 4 + CONTROLLER_POVS * 4 + i) as u32,
                dwType: DIDFT_BUTTON | DIDFT_ANYINSTANCE | DIDFT_OPTIONAL,
                dwFlags: 0,
            });
        }
        Box::leak(objects.into_boxed_slice()).as_mut_ptr() as usize
    });
    DIDATAFORMAT {
        dwSize: size_of::<DIDATAFORMAT>() as u32,
        dwObjSize: size_of::<DIOBJECTDATAFORMAT>() as u32,
        dwFlags: DIDF_ABSAXIS,
        dwDataSize: size_of::<JoyState>() as u32,
        dwNumObjs: (CONTROLLER_AXES + CONTROLLER_POVS + CONTROLLER_BUTTONS) as u32,
        rgodf: objects as *mut DIOBJECTDATAFORMAT,
    }
}

/// A GUID as text, as Cab Deck names a controller by it: `{6f1d2b60-d5a0-11cf-bfc7-444553540000}`.
pub fn guid_text(guid: &GUID) -> String {
    format!(
        "{{{:08x}-{:04x}-{:04x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}}}",
        guid.data1,
        guid.data2,
        guid.data3,
        guid.data4[0],
        guid.data4[1],
        guid.data4[2],
        guid.data4[3],
        guid.data4[4],
        guid.data4[5],
        guid.data4[6],
        guid.data4[7]
    )
}

/// One of DirectInput's own properties, `MAKEDIPROP(n)`: the number in the GUID pointer's place, never read
/// through.
fn property(n: usize) -> *const GUID {
    std::ptr::without_provenance(n)
}

fn text(wide: &[u16]) -> String {
    let end = wide.iter().position(|c| *c == 0).unwrap_or(wide.len());
    String::from_utf16_lossy(&wide[..end])
}

impl Reader {
    /// # Safety
    /// `window` is the game's live top-level window.
    unsafe fn new(window: HWND) -> Result<Self, String> {
        // SAFETY: DirectInput made for this process (its module), the out pointer a local `Option`.
        unsafe {
            let instance = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
            let mut direct_input: Option<IDirectInput8W> = None;
            DirectInput8Create(
                instance.into(),
                DIRECTINPUT_VERSION,
                &IDirectInput8W::IID,
                &mut direct_input as *mut _ as _,
                None,
            )
            .map_err(|e| format!("DirectInput8Create: {e}"))?;
            let direct_input = direct_input.ok_or("DirectInput8Create returned null")?;
            Ok(Self { window, direct_input, opened: Vec::new(), pads: [false; 4] })
        }
    }

    /// Opens the controllers plugged in since the last look, lets go of those gone, and notes the Xbox pads
    /// connected.
    ///
    /// # Safety
    /// On the reader's own thread.
    unsafe fn look(&mut self) {
        // SAFETY: the enumeration's callback gets a `Vec` of this frame as its context, alive through the call.
        unsafe {
            let mut found: Vec<DIDEVICEINSTANCEW> = Vec::new();
            unsafe extern "system" fn each(device: *mut DIDEVICEINSTANCEW, found: *mut c_void) -> BOOL {
                // SAFETY: DirectInput's device, and the `Vec` passed as the context (above).
                unsafe {
                    if let (Some(device), Some(found)) =
                        (device.as_ref(), (found as *mut Vec<DIDEVICEINSTANCEW>).as_mut())
                    {
                        found.push(*device);
                    }
                }
                BOOL(1)
            }
            let enumerated = self.direct_input.EnumDevices(
                DI8DEVCLASS_GAMECTRL,
                Some(each),
                &mut found as *mut _ as *mut c_void,
                DIEDFL_ATTACHEDONLY,
            );
            if let Err(e) = enumerated {
                log!("couldn't look for controllers: {e}");
                return;
            }
            // Gone: let go of.
            self.opened.retain(|opened| {
                let there = found.iter().any(|device| device.guidInstance == opened.instance);
                if !there {
                    log!("controller unplugged: {} {}", opened.name, opened.id);
                }
                there
            });
            for device in &found {
                if self.opened.iter().any(|opened| opened.instance == device.guidInstance) {
                    continue;
                }
                match self.open(device) {
                    Ok(Some(opened)) => self.opened.push(opened),
                    Ok(None) => {}
                    Err(e) => log!("couldn't open controller {}: {e}", text(&device.tszProductName)),
                }
            }
            for slot in 0..4 {
                let mut state = XINPUT_STATE::default();
                let connected = XInputGetState(slot as u32, &mut state) == 0;
                if connected != self.pads[slot] {
                    log!(
                        "Xbox pad {} {}",
                        xinput_id(slot as u32),
                        if connected { "connected" } else { "disconnected" }
                    );
                }
                self.pads[slot] = connected;
            }
        }
    }

    /// Opens one controller, shared and in the background; `None` for an Xbox pad (read through XInput).
    ///
    /// # Safety
    /// On the reader's own thread; `device` as DirectInput's enumeration gave it.
    unsafe fn open(&self, device: &DIDEVICEINSTANCEW) -> Result<Option<Opened>, String> {
        // SAFETY: DirectInput's own calls on a device made here, each with locals of the sizes it asks.
        unsafe {
            let name = text(&device.tszProductName);
            let mut opened: Option<IDirectInputDevice8W> = None;
            self.direct_input.CreateDevice(&device.guidInstance, &mut opened, None).map_err(|e| e.to_string())?;
            let opened = opened.ok_or("CreateDevice returned null")?;
            // An Xbox pad's path names it (`IG_`): XInput reads it.
            let mut path = DIPROPGUIDANDPATH {
                diph: DIPROPHEADER {
                    dwSize: size_of::<DIPROPGUIDANDPATH>() as u32,
                    dwHeaderSize: size_of::<DIPROPHEADER>() as u32,
                    dwObj: 0,
                    dwHow: DIPH_DEVICE,
                },
                ..Default::default()
            };
            // `DIPROP_GUIDANDPATH` is MAKEDIPROP(12): the number itself, not a GUID's address.
            if opened.GetProperty(property(12), &mut path.diph).is_ok()
                && text(&path.wszPath).to_ascii_lowercase().contains("ig_")
            {
                log!("controller {name}: an Xbox pad, read through XInput");
                return Ok(None);
            }
            let mut format = data_format();
            opened.SetDataFormat(&mut format).map_err(|e| format!("SetDataFormat: {e}"))?;
            opened
                .SetCooperativeLevel(self.window, DISCL_BACKGROUND | DISCL_NONEXCLUSIVE)
                .map_err(|e| format!("SetCooperativeLevel: {e}"))?;
            // Every axis from -AXIS_RANGE to AXIS_RANGE (`DIPROP_RANGE`, MAKEDIPROP(4)); a controller that won't
            // is read as it gives them.
            let mut range = DIPROPRANGE {
                diph: DIPROPHEADER {
                    dwSize: size_of::<DIPROPRANGE>() as u32,
                    dwHeaderSize: size_of::<DIPROPHEADER>() as u32,
                    dwObj: 0,
                    dwHow: DIPH_DEVICE,
                },
                lMin: -AXIS_RANGE,
                lMax: AXIS_RANGE,
            };
            let _ = opened.SetProperty(property(4), &mut range.diph);
            let _ = opened.Acquire();
            let mut caps = DIDEVCAPS { dwSize: size_of::<DIDEVCAPS>() as u32, ..Default::default() };
            let _ = opened.GetCapabilities(&mut caps);
            let id = guid_text(&device.guidInstance);
            log!(
                "controller plugged in: {name} {id} ({} buttons, {} D-pads, {} axes)",
                caps.dwButtons,
                caps.dwPOVs,
                caps.dwAxes
            );
            Ok(Some(Opened { instance: device.guidInstance, id, name, device: opened }))
        }
    }

    /// Every controller's inputs now. One that can't be read (lost to another program a moment, or unplugged) is
    /// acquired again and left out this time: its inputs up.
    ///
    /// # Safety
    /// On the reader's own thread.
    unsafe fn read(&mut self) -> Vec<ControllerState> {
        // SAFETY: devices made and acquired here; the state a local of the data format's size.
        unsafe {
            let mut states = Vec::new();
            for opened in &self.opened {
                let _ = opened.device.Poll();
                let mut state = JoyState {
                    axes: [0; CONTROLLER_AXES],
                    povs: [0xffff_ffff; CONTROLLER_POVS],
                    buttons: [0; CONTROLLER_BUTTONS],
                };
                match opened.device.GetDeviceState(size_of::<JoyState>() as u32, &mut state as *mut _ as *mut c_void) {
                    Ok(()) => states.push(ControllerState::from_direct_input(
                        &opened.id,
                        &state.axes,
                        AXIS_RANGE,
                        &state.povs,
                        &state.buttons,
                    )),
                    Err(e) if e.code() == DIERR_INPUTLOST || e.code() == DIERR_NOTACQUIRED => {
                        let _ = opened.device.Acquire();
                    }
                    // Unplugged: let go of at the next look.
                    Err(_) => {}
                }
            }
            for slot in 0..4 {
                if !self.pads[slot] {
                    continue;
                }
                let mut state = XINPUT_STATE::default();
                if XInputGetState(slot as u32, &mut state) != 0 {
                    self.pads[slot] = false;
                    log!("Xbox pad {} disconnected", xinput_id(slot as u32));
                    continue;
                }
                let pad = state.Gamepad;
                states.push(ControllerState::from_xinput(
                    &xinput_id(slot as u32),
                    pad.wButtons.0,
                    [pad.bLeftTrigger, pad.bRightTrigger],
                    [pad.sThumbLX, pad.sThumbLY],
                    [pad.sThumbRX, pad.sThumbRY],
                ));
            }
            states
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_guid_reads_as_windows_writes_it() {
        let guid = GUID::from_u128(0x6f1d2b60_d5a0_11cf_bfc7_444553540000);
        assert_eq!(guid_text(&guid), "{6f1d2b60-d5a0-11cf-bfc7-444553540000}");
    }

    #[test]
    fn the_data_format_lays_out_the_state() {
        let format = data_format();
        assert_eq!(format.dwDataSize, 176);
        assert_eq!(format.dwDataSize % 4, 0);
        // SAFETY: the format's own objects, as many as it says.
        let objects = unsafe { std::slice::from_raw_parts(format.rgodf, format.dwNumObjs as usize) };
        assert_eq!(objects[8].dwOfs, 32, "the first D-pad after the axes");
        assert_eq!(objects[12].dwOfs, 48, "the first button after the D-pads");
        assert_eq!(objects.last().unwrap().dwOfs, 175);
    }
}

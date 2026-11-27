//! Cab Deck's settings: one store the app keeps on disk, read and changed by the companion window (and, later,
//! the in-cabin Settings app), applied live by the host.
//!
//! Saved as JSON with a version number (`settings.json` in the app's config folder). Loading is forgiving, so
//! the app always starts: unknown fields are ignored, a missing or invalid value takes its default, and an
//! unreadable file is set aside as `settings.json.bad`. Files from older versions are migrated in [`migrate`].

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::sync::atomic::{AtomicU64, Ordering};

use cabdeck_shared::controls::{Action, Binding, ControlTable, Modifier, Trigger};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer, Serialize};

/// Version of the settings file format. Bump it, and teach [`migrate`] the step, when a setting's meaning
/// or shape changes (adding a setting needs neither: it takes its default).
pub const SETTINGS_VERSION: u32 = 3;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    #[serde(deserialize_with = "lenient")]
    pub interaction: InteractionSettings,
    #[serde(deserialize_with = "lenient")]
    pub controls: Controls,
    #[serde(deserialize_with = "lenient")]
    pub screen: ScreenSettings,
    #[serde(deserialize_with = "lenient")]
    pub look: LookSettings,
    #[serde(deserialize_with = "lenient")]
    pub graphics: GraphicsSettings,
    #[serde(deserialize_with = "lenient")]
    pub sound: SoundSettings,
    #[serde(deserialize_with = "lenient")]
    pub map: MapSettings,
    /// The language Cab Deck speaks, in the cab and the companion (the companion's Setup page): one of the
    /// game's, by its code (`tr_tr`), or `None`: the game's own (owner 2026-11-03).
    #[serde(deserialize_with = "lenient")]
    pub language: Option<LanguageCode>,
    /// The phone GPS's server (the companion's Phone step, "Make it an app").
    #[serde(deserialize_with = "lenient")]
    pub phone: PhoneSettings,
}

/// The phone server's own settings.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PhoneSettings {
    /// Whether the phone server also answers https, with a certificate authority of its own that the player installs
    /// on the phone (phone_tls.rs): what lets Chrome install the page as an app. Off until the player turns it on; the
    /// server is then as it always was.
    pub secure: bool,
    /// Whether a paired phone may show the truck screen itself (phone_screen.rs): what it shows, accounts and pages
    /// too. Off until the player turns it on.
    pub screen: bool,
}

/// One of the game's language codes, as its `config.cfg` writes them (`tr_tr`, `pt_br`): two letters, `_`, two.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct LanguageCode(String);

impl LanguageCode {
    pub fn new(code: &str) -> Option<Self> {
        let bytes = code.as_bytes();
        let letters = |part: &[u8]| part.iter().all(u8::is_ascii_lowercase);
        (bytes.len() == 5 && bytes[2] == b'_' && letters(&bytes[..2]) && letters(&bytes[3..]))
            .then(|| Self(code.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl<'de> Deserialize<'de> for LanguageCode {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let code = String::deserialize(deserializer)?;
        Self::new(&code).ok_or_else(|| serde::de::Error::custom(format!("not a language: {code}")))
    }
}

/// The cab's map (the companion's Map page): whether its buildings rise from it, and its bridges and ramps; and
/// how the maps are prepared.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MapSettings {
    pub buildings: bool,
    pub roads: bool,
    /// Prepare Maps Faster: a build on every processor thread, drawing more at once while it has taken less than
    /// four fifths of the PC's memory (`cabdeck_mapdata::threads::FULL_SHARE`), for PCs with plenty of both
    /// (owner 2026-11-06). Off: half the processor, the memory kept low.
    pub fast: bool,
    /// The map's colours: Road (amber main roads, a bold blue route), or Classic, the original look.
    pub colours: MapColours,
    /// What the map shows while driving: Clean, or Detailed (buildings, turn arrows, lights, lane arrows).
    pub look: DriveLook,
}

impl Default for MapSettings {
    fn default() -> Self {
        Self { buildings: true, roads: true, fast: false, colours: MapColours::default(), look: DriveLook::default() }
    }
}

/// The map's colours (the companion's Map page).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MapColours {
    #[default]
    Road,
    Classic,
}

/// What the map shows while driving (the companion's Map page).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DriveLook {
    Clean,
    #[default]
    Detailed,
}

/// The sound the players play: its tone (the cab's Settings › Equalizer), the same in every truck. As iOS's
/// AirPods have it (owner 2026-10-22): Recommended, the speakers as tuned, or Custom, the player's own curve
/// (kept while Recommended plays).
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SoundSettings {
    /// The player's own curve.
    #[serde(deserialize_with = "lenient")]
    pub equalizer: crate::speakers::Equalizer,
    /// Custom chosen: the curve plays (otherwise flat).
    #[serde(deserialize_with = "lenient")]
    pub custom: bool,
    /// Which of a coach's speakers play (the companion's Truck Screen page).
    #[serde(deserialize_with = "lenient")]
    pub coach: CoachSpeakers,
}

/// Which of a coach's speakers play (owner 2026-11-13: a setting of the companion's, not the cab's, as real coaches
/// have a cockpit system and a passengers' one): the driver's, round the seat, or the passengers', every overhead unit
/// along the aisle heard from the seat (up to 28 at once: a weak processor feels it, the companion says so).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoachSpeakers {
    #[default]
    Driver,
    Passengers,
}

impl SoundSettings {
    /// The tone the players play: the curve if Custom is chosen, flat if Recommended.
    pub fn playing(&self) -> crate::speakers::Equalizer {
        if self.custom { self.equalizer.clamped() } else { crate::speakers::Equalizer::default() }
    }
}

/// Which GPU the cab is drawn on (the companion's Truck Screen): one the player chose, by its id
/// (`graphics::Adapter::id`), or (`None`) the one Cab Deck picks. A chosen GPU that's gone (an external one
/// unplugged) leaves Cab Deck picking.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GraphicsSettings {
    #[serde(deserialize_with = "lenient")]
    pub gpu: Option<String>,
}

/// How the screen looks: its wallpaper (chosen in the cab's Settings or the companion's Customize) and its
/// icons (the companion's Customize).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LookSettings {
    /// A wallpaper's id: one of Cab Deck's (`plain`) or the player's (`custom:…`, `customize`). None:
    /// the cabin page's own default.
    #[serde(deserialize_with = "lenient")]
    pub wallpaper: Option<String>,
    /// One of the player's icon sets, by name. None: Cab Deck's own icons.
    #[serde(deserialize_with = "lenient")]
    pub icon_set: Option<String>,
    /// Light or dark icons, or (`auto`) as the screen is.
    #[serde(deserialize_with = "lenient")]
    pub icon_style: IconStyle,
}

/// Which of an icon's looks the screen shows: as the screen is (light or dark), or always one.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IconStyle {
    #[default]
    Auto,
    Light,
    Dark,
}

/// Using the truck screen: while it's in use (the controls' Use screen), the mouse moves a cursor on it, this fast.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct InteractionSettings {
    #[serde(deserialize_with = "lenient")]
    pub sensitivity: Sensitivity,
}

/// A key of the keyboard or a button of the mouse, as Windows numbers it (its virtual-key code: 0x05 the
/// mouse's back button, 0x31 the 1 key, 0xA4 Left Alt). Every keybind is any of them (owner 2026-10-21); the
/// first versions offered four, by name, which still read.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(into = "u32")]
pub struct KeyCode(u32);

impl KeyCode {
    /// Left Alt: free in the game's default controls and comfortable to hold while driving. (Not Right Alt:
    /// on many layouts, Turkish among them, it is AltGr, which also sends a Ctrl press, a gearbox key for
    /// many players.)
    pub const LEFT_ALT: Self = Self(0xa4);

    /// A virtual-key code, if it's one (1 to 254).
    pub fn new(code: u32) -> Option<Self> {
        (1..=0xfe).contains(&code).then_some(Self(code))
    }

    /// The Windows virtual-key code the plugin checks.
    pub fn virtual_key(self) -> u32 {
        self.0
    }

    /// A keyboard key's name as Windows gives it for the player's keyboard ("Right Ctrl", "Num 4", "Q"):
    /// the companion's keybinds. `None` for a mouse button, or a key Windows has no name for.
    pub fn name(code: u32) -> Option<String> {
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyNameTextW, MAPVK_VK_TO_VSC_EX, MapVirtualKeyW};
        // SAFETY: plain queries; the buffer is a local the call writes within its length.
        unsafe {
            // The scan code, 0xE0xx for an extended key (right Ctrl and Alt, the arrows, Insert...).
            let scancode = MapVirtualKeyW(code, MAPVK_VK_TO_VSC_EX);
            if scancode == 0 {
                return None;
            }
            let extended = i32::from(scancode & 0xff00 == 0xe000);
            let lparam = ((scancode & 0xff) as i32) << 16 | extended << 24;
            let mut name = [0u16; 64];
            let length = usize::try_from(GetKeyNameTextW(lparam, &mut name)).ok().filter(|&n| n > 0)?;
            Some(String::from_utf16_lossy(&name[..length]))
        }
    }

    /// The four keys the first versions offered, by the names they saved.
    fn named(name: &str) -> Option<Self> {
        Some(Self(match name {
            "leftAlt" => 0xa4,
            "rightCtrl" => 0xa3,
            "mouseBack" => 0x05,
            "mouseForward" => 0x06,
            _ => return None,
        }))
    }
}

impl Default for KeyCode {
    fn default() -> Self {
        Self::LEFT_ALT
    }
}

impl From<KeyCode> for u32 {
    fn from(key: KeyCode) -> Self {
        key.0
    }
}

impl<'de> Deserialize<'de> for KeyCode {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        let key = match &value {
            serde_json::Value::Number(code) => code.as_u64().and_then(|code| Self::new(u32::try_from(code).ok()?)),
            serde_json::Value::String(name) => Self::named(name),
            _ => None,
        };
        key.ok_or_else(|| serde::de::Error::custom(format!("not a key: {value}")))
    }
}

/// Cab Deck's controls (owner 2026-11-25, the plan's phase 1): each action's bindings, any number of them, from
/// any device ([`cabdeck_shared::controls`]). An action the file doesn't name takes its defaults (one added since
/// it was written); one it names keeps what it lists, none at all if the player removed them all. A binding that
/// doesn't fit or make sense is left out, the others kept.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(transparent)]
pub struct Controls(BTreeMap<Action, Vec<Binding>>);

impl Controls {
    /// Every action with no bindings, then these.
    pub fn new(bindings: impl IntoIterator<Item = (Action, Vec<Binding>)>) -> Self {
        let mut controls = Self(Action::ALL.into_iter().map(|action| (action, Vec::new())).collect());
        for (action, list) in bindings {
            controls.0.insert(action, list);
        }
        controls
    }

    /// An action's bindings, in the player's order.
    pub fn bindings(&self, action: Action) -> &[Binding] {
        self.0.get(&action).map_or(&[], Vec::as_slice)
    }

    pub fn set(&mut self, action: Action, bindings: Vec<Binding>) {
        self.0.insert(action, bindings);
    }

    /// Every binding, as the bridge carries them ([`ControlTable::new`]: one pressed as one before it is left
    /// out).
    pub fn table(&self) -> ControlTable {
        ControlTable::new(
            Action::ALL
                .into_iter()
                .flat_map(|action| self.bindings(action).iter().map(move |binding| (action, binding))),
        )
    }

    /// An action's defaults.
    fn defaults_of(action: Action) -> Vec<Binding> {
        Self::default().0.remove(&action).unwrap_or_default()
    }

    /// The keys of the keybinds before (each alone, or with the interaction key) and the interaction key, held
    /// or toggled, as bindings ([`migrate`]).
    fn from_keys(key: KeyCode, toggle: bool, keybinds: [(Action, KeyCode, bool); 5]) -> Self {
        let binding = |code: KeyCode, with_screen: bool, trigger| {
            Binding::of_virtual_key(code.0 as u16, with_screen.then_some(Modifier::UseScreen), trigger)
        };
        let use_screen = binding(key, false, if toggle { Trigger::Press } else { Trigger::Hold });
        let mut controls = Self::new([(Action::UseScreen, vec![use_screen])]);
        for (action, code, with_screen) in keybinds {
            controls.set(action, vec![binding(code, with_screen, Trigger::Press)]);
            // The volume keys held changed the song: now bindings of their own, on the same keys.
            let held = match action {
                Action::VolumeUp => Some(Action::NextTrack),
                Action::VolumeDown => Some(Action::PreviousTrack),
                _ => None,
            };
            if let Some(held) = held {
                controls.set(held, vec![binding(code, with_screen, Trigger::Hold)]);
            }
        }
        controls
    }
}

impl Default for Controls {
    /// Left Alt held uses the screen; with it, 1, 2 and 3 (as promised to the players who asked: Alt+1, Alt+2,
    /// Alt+3), in a row as on a stereo (owner 2026-10-21): volume down, play/pause between, volume up, held the
    /// song before and the next (owner 2026-11-13); then the screen's brightness down and up with 4 and 5.
    fn default() -> Self {
        let with_alt = |action, code| (action, KeyCode(code), true);
        Self::from_keys(
            KeyCode::LEFT_ALT,
            false,
            [
                with_alt(Action::VolumeUp, 0x33),
                with_alt(Action::VolumeDown, 0x31),
                with_alt(Action::PlayPause, 0x32),
                with_alt(Action::BrightnessDown, 0x34),
                with_alt(Action::BrightnessUp, 0x35),
            ],
        )
    }
}

impl<'de> Deserialize<'de> for Controls {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let file = serde_json::Value::deserialize(deserializer)?;
        let Some(file) = file.as_object() else { return Ok(Self::default()) };
        Ok(Self::new(Action::ALL.map(|action| {
            let name = serde_json::to_value(action).ok().and_then(|name| name.as_str().map(str::to_owned));
            let bindings = match name.and_then(|name| file.get(&name)) {
                Some(serde_json::Value::Array(list)) => list
                    .iter()
                    .filter_map(|binding| Binding::deserialize(binding).ok())
                    .filter(Binding::is_valid)
                    .collect(),
                _ => Self::defaults_of(action),
            };
            (action, bindings)
        })))
    }
}

/// How Cab Deck sits on the truck's screen.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ScreenSettings {
    #[serde(deserialize_with = "lenient")]
    pub truck_strip: TruckStrip,
}

/// The truck's own strip beside Cab Deck (the Scania Smart Dash's, the DAF's status bar): kept where the
/// truck has one, or Cab Deck takes the whole screen. The cabin page applies it (`oemMode` there), and its
/// Settings can change it (Appearance › Vehicle Bar), as the companion's Controls can.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TruckStrip {
    #[default]
    Auto,
    Off,
}

/// How fast the cursor moves: a multiplier on its whole speed curve. Always within [`Self::MIN`] and
/// [`Self::MAX`]: values from a file or the companion window are corrected on the way in.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(from = "f32", into = "f32")]
pub struct Sensitivity(f32);

impl Sensitivity {
    pub const MIN: f32 = 0.5;
    pub const MAX: f32 = 3.0;

    /// Out-of-range values are clamped; anything that isn't a number is the default.
    pub fn new(value: f32) -> Self {
        if value.is_finite() { Self(value.clamp(Self::MIN, Self::MAX)) } else { Self::default() }
    }

    pub fn get(self) -> f32 {
        self.0
    }
}

impl From<f32> for Sensitivity {
    fn from(value: f32) -> Self {
        Self::new(value)
    }
}

impl From<Sensitivity> for f32 {
    fn from(sensitivity: Sensitivity) -> Self {
        sensitivity.0
    }
}

impl Default for Sensitivity {
    fn default() -> Self {
        Self(1.0)
    }
}

/// Deserializes a field, falling back to its default when the stored value doesn't fit (a typo, or a value
/// a newer version of Cab Deck wrote), instead of failing the whole file.
fn lenient<'de, D: Deserializer<'de>, T: DeserializeOwned + Default>(deserializer: D) -> Result<T, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(T::deserialize(value).unwrap_or_default())
}

/// The file's content: the version, then the settings.
#[derive(Serialize)]
struct FileContent<'a> {
    version: u32,
    #[serde(flatten)]
    settings: &'a Settings,
}

/// Brings settings written by an older version up to [`SETTINGS_VERSION`].
fn migrate(mut file: serde_json::Value, version: u32) -> serde_json::Value {
    // 2: the interaction key a virtual-key code (any key), not one of four names.
    if version < 2
        && let Some(key) = file.pointer_mut("/interaction/key")
        && let Some(named) = key.as_str().and_then(KeyCode::named)
    {
        *key = serde_json::Value::from(named.virtual_key());
    }
    // 3: the interaction key, its mode and the five keybinds become the controls' bindings.
    if version < 3 {
        let controls = legacy_controls(&file);
        if let Some(settings) = file.as_object_mut() {
            settings.remove("keybinds");
            if let Some(interaction) = settings.get_mut("interaction").and_then(serde_json::Value::as_object_mut) {
                interaction.remove("key");
                interaction.remove("mode");
            }
            settings.insert("controls".into(), serde_json::to_value(controls).expect("controls always serialize"));
        }
    }
    file
}

/// The controls of a file from before them (version 2): its interaction key (Left Alt if it has none, or one that
/// doesn't fit), held or toggled, and its five keybinds, each one that doesn't fit its default.
fn legacy_controls(file: &serde_json::Value) -> Controls {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Keybind {
        key: KeyCode,
        with_interaction_key: bool,
    }
    let key = file.pointer("/interaction/key").and_then(|key| KeyCode::deserialize(key).ok()).unwrap_or_default();
    let toggle = file.pointer("/interaction/mode").and_then(serde_json::Value::as_str) == Some("toggle");
    let keybind = |name: &str, action, default| {
        let found = file.pointer(&format!("/keybinds/{name}")).and_then(|value| Keybind::deserialize(value).ok());
        let found = found.unwrap_or(Keybind { key: KeyCode(default), with_interaction_key: true });
        (action, found.key, found.with_interaction_key)
    };
    Controls::from_keys(
        key,
        toggle,
        [
            keybind("volumeUp", Action::VolumeUp, 0x33),
            keybind("volumeDown", Action::VolumeDown, 0x31),
            keybind("playPause", Action::PlayPause, 0x32),
            keybind("brightnessDown", Action::BrightnessDown, 0x34),
            keybind("brightnessUp", Action::BrightnessUp, 0x35),
        ],
    )
}

/// Reads settings from the JSON of a settings file.
pub fn parse(json: &str) -> Result<Settings, serde_json::Error> {
    let file: serde_json::Value = serde_json::from_str(json)?;
    let version = file.get("version").and_then(serde_json::Value::as_u64).unwrap_or(0) as u32;
    serde_json::from_value(migrate(file, version))
}

pub fn to_json(settings: &Settings) -> String {
    let content = FileContent { version: SETTINGS_VERSION, settings };
    serde_json::to_string_pretty(&content).expect("settings always serialize")
}

/// The settings file on disk.
pub struct SettingsFile {
    path: PathBuf,
}

impl SettingsFile {
    pub fn in_dir(dir: &Path) -> Self {
        Self { path: dir.join("settings.json") }
    }

    /// The saved settings, or the defaults when there are none. A file that can't be read is set aside.
    pub fn load(&self) -> Settings {
        let json = match std::fs::read_to_string(&self.path) {
            Ok(json) => json,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Settings::default(),
            Err(e) => {
                log!("cannot read {}: {e}", self.path.display());
                return Settings::default();
            }
        };
        parse(&json).unwrap_or_else(|e| {
            let aside = self.path.with_extension("json.bad");
            log!("{} is not valid ({e}); moved to {}", self.path.display(), aside.display());
            let _ = std::fs::rename(&self.path, aside);
            Settings::default()
        })
    }

    /// Writes the settings; a crash midway leaves the previous file intact.
    pub fn save(&self, settings: &Settings) -> io::Result<()> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let partial = self.path.with_extension("json.partial");
        std::fs::write(&partial, to_json(settings))?;
        std::fs::rename(partial, &self.path)
    }
}

/// The current settings, shared between the app (which changes them) and the host thread (which applies
/// them). The generation tells the host something changed.
#[derive(Default)]
pub struct SharedSettings {
    current: RwLock<Settings>,
    generation: AtomicU64,
}

impl SharedSettings {
    pub fn new(settings: Settings) -> Self {
        Self { current: RwLock::new(settings), generation: AtomicU64::new(1) }
    }

    pub fn get(&self) -> Settings {
        self.current.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn set(&self, settings: Settings) {
        *self.current.write().unwrap_or_else(|e| e.into_inner()) = settings;
        self.generation.fetch_add(1, Ordering::AcqRel);
    }

    /// Changes whenever the settings do.
    pub fn generation(&self) -> u64 {
        self.generation.load(Ordering::Acquire)
    }
}

#[cfg(test)]
mod tests {
    use cabdeck_shared::controls::{Device, Input, Toward};

    use super::*;

    /// A keyboard key or mouse button by its virtual-key code, with the screen in use or alone.
    fn key(code: u16, with_screen: bool, trigger: Trigger) -> Binding {
        Binding::of_virtual_key(code, with_screen.then_some(Modifier::UseScreen), trigger)
    }

    fn press(code: u16) -> Binding {
        key(code, true, Trigger::Press)
    }

    fn held(code: u16) -> Binding {
        key(code, true, Trigger::Hold)
    }

    #[test]
    fn keys_have_windows_names_and_mouse_buttons_none() {
        // The names are the keyboard layout's, so only that there's one.
        assert!(KeyCode::name(0x31).is_some_and(|name| !name.is_empty()));
        assert!(KeyCode::name(0xa3).is_some());
        assert_eq!(KeyCode::name(0x05), None);
    }

    #[test]
    fn the_default_controls_are_alt_held_with_1_to_5() {
        let controls = Controls::default();
        assert_eq!(controls.bindings(Action::UseScreen), [key(0xa4, false, Trigger::Hold)]);
        assert_eq!(controls.bindings(Action::VolumeDown), [press(0x31)]);
        assert_eq!(controls.bindings(Action::PlayPause), [press(0x32)]);
        assert_eq!(controls.bindings(Action::VolumeUp), [press(0x33)]);
        assert_eq!(controls.bindings(Action::BrightnessDown), [press(0x34)]);
        assert_eq!(controls.bindings(Action::BrightnessUp), [press(0x35)]);
        // The volume keys held: the song before and the next.
        assert_eq!(controls.bindings(Action::PreviousTrack), [held(0x31)]);
        assert_eq!(controls.bindings(Action::NextTrack), [held(0x33)]);
        // As the companion has them too (`ui/src/shared/controls.ts`, its test reads the same file).
        let shared = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/src/shared/default-controls.json"),
        )
        .unwrap();
        let shared: serde_json::Value = serde_json::from_str(&shared).unwrap();
        assert_eq!(serde_json::to_value(&controls).unwrap(), shared);
    }

    #[test]
    fn round_trips_through_the_file_format() {
        let mut controls = Controls::default();
        let wheel = Device::Controller("{6f1d2b60-d5a0-11cf-bfc7-444553540000}".into());
        controls.set(
            Action::UseScreen,
            vec![
                key(0x05, false, Trigger::Press),
                Binding { device: wheel.clone(), input: Input::Button(7), modifier: None, trigger: Trigger::DoubleTap },
            ],
        );
        controls.set(
            Action::NextTrack,
            vec![Binding {
                device: wheel.clone(),
                input: Input::Pov { hat: 0, direction: cabdeck_shared::controls::Direction::Right },
                modifier: Some(Modifier::Held { device: wheel.clone(), input: Input::Button(7) }),
                trigger: Trigger::Press,
            }],
        );
        controls.set(
            Action::VolumeUp,
            vec![Binding {
                device: wheel,
                input: Input::Axis { axis: 2, toward: Toward::Minus, past: 0.5 },
                modifier: None,
                trigger: Trigger::Hold,
            }],
        );
        controls.set(Action::PlayPause, Vec::new());
        let settings = Settings {
            interaction: InteractionSettings { sensitivity: Sensitivity::new(1.6) },
            controls,
            screen: ScreenSettings { truck_strip: TruckStrip::Off },
            look: LookSettings {
                wallpaper: Some("custom:Dusk".into()),
                icon_set: Some("Retro".into()),
                icon_style: IconStyle::Dark,
            },
            graphics: GraphicsSettings { gpu: Some("10de:2702:00000000:161".into()) },
            sound: SoundSettings {
                equalizer: crate::speakers::Equalizer { bass: -3, mid: 1, treble: 2 },
                custom: true,
                coach: CoachSpeakers::Passengers,
            },
            map: MapSettings {
                buildings: false,
                roads: false,
                fast: true,
                colours: MapColours::Classic,
                look: DriveLook::Clean,
            },
            language: LanguageCode::new("pt_br"),
            phone: PhoneSettings { secure: true, screen: true },
        };
        let json = to_json(&settings);
        assert!(json.contains("\"coach\": \"passengers\""), "{json}");
        assert!(json.contains("\"version\": 3"), "{json}");
        assert!(json.contains("\"truckStrip\": \"off\""), "{json}");
        assert!(json.contains("\"language\": \"pt_br\""), "{json}");
        assert!(json.contains("\"secure\": true"), "{json}");
        assert!(json.contains("\"screen\": true"), "{json}");
        assert!(json.contains("\"playPause\": []"), "{json}");
        assert!(json.contains("\"trigger\": \"doubleTap\""), "{json}");
        assert!(json.contains("\"modifier\": \"useScreen\""), "{json}");
        assert_eq!(parse(&json).unwrap(), settings);
    }

    #[test]
    fn missing_settings_take_their_defaults() {
        assert_eq!(parse(r#"{"version": 1}"#).unwrap(), Settings::default());
        // https for the phones is off in a file from before it, and in one with a value that is not a setting.
        assert!(!Settings::default().phone.secure);
        assert!(!parse(r#"{"version": 3, "phone": {"secure": "yes"}}"#).unwrap().phone.secure);
        assert!(parse(r#"{"version": 3, "phone": {"secure": true}}"#).unwrap().phone.secure);
        assert!(!Settings::default().phone.screen);
        assert!(!parse(r#"{"version": 3, "phone": {"secure": true}}"#).unwrap().phone.screen);
        let partial = parse(r#"{"version": 1, "interaction": {"sensitivity": 2.0}}"#).unwrap();
        assert_eq!(partial.interaction.sensitivity.get(), 2.0);
        // From before the keybinds (and before the brightness keys): Alt held, with 1 to 5.
        assert_eq!(partial.controls, Controls::default());
        // Files from before the truck strip was a setting keep it on Auto.
        assert_eq!(partial.screen.truck_strip, TruckStrip::Auto);
        // And from before the GPU was: Cab Deck picks it.
        assert_eq!(partial.graphics.gpu, None);
        // And from before the map's buildings and roads could be switched: they stay on.
        assert!(partial.map.buildings && partial.map.roads);
        // And from before the map's colours and drive look: Road, Detailed.
        assert_eq!((partial.map.colours, partial.map.look), (MapColours::Road, DriveLook::Detailed));
        // And from before the language could be chosen: the game's.
        assert_eq!(partial.language, None);
        // An action a file of today doesn't name (one added since): its defaults; one it names empty: none.
        let controls = parse(r#"{"version": 3, "controls": {"playPause": []}}"#).unwrap().controls;
        assert_eq!(controls.bindings(Action::PlayPause), []);
        assert_eq!(controls.bindings(Action::VolumeUp), Controls::default().bindings(Action::VolumeUp));
    }

    #[test]
    fn a_language_is_one_of_the_games_codes_or_the_games_own() {
        assert_eq!(parse(r#"{"language": "de_de"}"#).unwrap().language, LanguageCode::new("de_de"));
        for bad in [r#""de""#, r#""DE_DE""#, r#""de-de""#, r#""de_de&x""#, "7", "null"] {
            let settings = parse(&format!(r#"{{"language": {bad}, "map": {{"roads": false}}}}"#)).unwrap();
            assert_eq!(settings.language, None, "{bad}");
            assert!(!settings.map.roads, "{bad}");
        }
    }

    #[test]
    fn the_keys_of_before_become_the_same_bindings() {
        // A version 2 file: Mouse back toggled, Numpad + alone for volume up, the rest as they were.
        let old = r#"{"version": 2, "interaction": {"key": 5, "mode": "toggle", "sensitivity": 1.5},
            "keybinds": {"volumeUp": {"key": 107, "withInteractionKey": false},
                         "volumeDown": {"key": 49, "withInteractionKey": true},
                         "playPause": {"key": 50, "withInteractionKey": true},
                         "brightnessDown": {"key": 52, "withInteractionKey": true},
                         "brightnessUp": {"key": 53, "withInteractionKey": true}}}"#;
        let settings = parse(old).unwrap();
        let controls = &settings.controls;
        assert_eq!(settings.interaction.sensitivity.get(), 1.5);
        // Mouse back pressed once to use the screen, and again to stop.
        assert_eq!(
            controls.bindings(Action::UseScreen),
            [Binding { device: Device::Mouse, input: Input::Button(4), modifier: None, trigger: Trigger::Press }]
        );
        assert_eq!(controls.bindings(Action::VolumeUp), [key(0x6b, false, Trigger::Press)]);
        // Held, it's still the next song.
        assert_eq!(controls.bindings(Action::NextTrack), [key(0x6b, false, Trigger::Hold)]);
        assert_eq!(controls.bindings(Action::VolumeDown), [press(0x31)]);
        assert_eq!(controls.bindings(Action::PreviousTrack), [held(0x31)]);
        assert_eq!(controls.bindings(Action::PlayPause), [press(0x32)]);
        assert_eq!(controls.bindings(Action::BrightnessDown), [press(0x34)]);
        assert_eq!(controls.bindings(Action::BrightnessUp), [press(0x35)]);
        // Saved again, as today's file, the old fields gone.
        let json = to_json(&settings);
        assert!(
            !json.contains("keybinds") && !json.contains("\"mode\"") && !json.contains("withInteractionKey"),
            "{json}"
        );
        assert_eq!(parse(&json).unwrap(), settings);
    }

    #[test]
    fn the_first_versions_keys_by_name_become_their_bindings() {
        for (name, code) in [("leftAlt", 0xa4), ("rightCtrl", 0xa3), ("mouseBack", 0x05), ("mouseForward", 0x06)] {
            let json = format!(r#"{{"version": 1, "interaction": {{"key": "{name}"}}}}"#);
            let controls = parse(&json).unwrap().controls;
            assert_eq!(controls.bindings(Action::UseScreen), [key(code, false, Trigger::Hold)], "{name}");
        }
        // Any key in version 2, by its code.
        let settings = parse(r#"{"version": 2, "interaction": {"key": 192, "mode": "toggle"}}"#).unwrap();
        assert_eq!(settings.controls.bindings(Action::UseScreen), [key(192, false, Trigger::Press)]);
    }

    #[test]
    fn a_bad_value_of_before_falls_back_to_its_default_without_losing_the_others() {
        let use_screen = |json: &str| parse(json).unwrap().controls.bindings(Action::UseScreen)[0].clone();
        let settings = parse(r#"{"version": 1, "interaction": {"key": "capsLock", "sensitivity": 2.0}}"#).unwrap();
        assert_eq!(settings.controls.bindings(Action::UseScreen), [key(0xa4, false, Trigger::Hold)]);
        assert_eq!(settings.interaction.sensitivity.get(), 2.0);
        let settings = parse(r#"{"interaction": {"key": "rightCtrl", "sensitivity": "fast"}}"#).unwrap();
        assert_eq!(settings.controls.bindings(Action::UseScreen), [key(0xa3, false, Trigger::Hold)]);
        assert_eq!(settings.interaction.sensitivity, Sensitivity::default());
        let settings = parse(r#"{"screen": {"truckStrip": "sideways"}, "interaction": {"key": "rightCtrl"}}"#).unwrap();
        assert_eq!(settings.screen.truck_strip, TruckStrip::Auto);
        // A key no keyboard has: Left Alt.
        assert_eq!(use_screen(r#"{"version": 2, "interaction": {"key": 999}}"#), key(0xa4, false, Trigger::Hold));
        // Each broken keybind its own default, never another keybind's key.
        let controls = parse(
            r#"{"version": 2, "keybinds": {"volumeDown": {"key": 300}, "playPause": "f9", "volumeUp": {"key": 107, "withInteractionKey": false}}}"#,
        )
        .unwrap()
        .controls;
        assert_eq!(controls.bindings(Action::VolumeDown), [press(0x31)]);
        assert_eq!(controls.bindings(Action::PlayPause), [press(0x32)]);
        assert_eq!(controls.bindings(Action::VolumeUp), [key(107, false, Trigger::Press)]);
        // Not an object at all: every default.
        assert_eq!(parse(r#"{"version": 2, "keybinds": 4}"#).unwrap().controls, Controls::default());
    }

    #[test]
    fn a_binding_that_doesnt_fit_is_left_out_and_the_others_kept() {
        let controls = parse(
            r#"{"version": 3, "controls": {
                "volumeUp": [{"device": "keyboard", "input": {"key": 300}}, {"device": "keyboard", "input": {"key": 107}},
                             {"device": "toaster", "input": {"key": 1}}, "f9",
                             {"device": {"controller": "{pad}"}, "input": {"button": 3}, "trigger": "sideways"}],
                "playPause": 7}}"#,
        )
        .unwrap()
        .controls;
        assert_eq!(controls.bindings(Action::VolumeUp), [key(107, false, Trigger::Press)]);
        // Not a list: its defaults.
        assert_eq!(controls.bindings(Action::PlayPause), [press(0x32)]);
        // Not an object at all: every default.
        assert_eq!(parse(r#"{"version": 3, "controls": "lots"}"#).unwrap().controls, Controls::default());
    }

    #[test]
    fn a_binding_pressed_as_one_before_it_is_left_out_of_the_bridge() {
        let actions = |controls: &Controls| controls.table().bindings().iter().map(|b| b.action()).collect::<Vec<_>>();
        let defaults = Controls::default();
        assert_eq!(defaults.table().bindings().len(), 8);
        // A player's own Alt+4 for Volume up (from before the brightness keys): theirs keeps it, Brightness down's
        // is left out.
        let mut controls = Controls::default();
        controls.set(Action::VolumeUp, vec![press(0x34)]);
        let table = actions(&controls);
        assert!(table.contains(&Some(Action::VolumeUp)) && !table.contains(&Some(Action::BrightnessDown)));
        // 4 alone is another binding than Alt+4.
        controls.set(Action::VolumeUp, vec![key(0x34, false, Trigger::Press)]);
        assert!(actions(&controls).contains(&Some(Action::BrightnessDown)));
    }

    #[test]
    fn sensitivity_stays_in_range() {
        assert_eq!(Sensitivity::new(10.0).get(), Sensitivity::MAX);
        assert_eq!(Sensitivity::new(0.0).get(), Sensitivity::MIN);
        assert_eq!(Sensitivity::new(f32::NAN), Sensitivity::default());
        let stored = parse(r#"{"interaction": {"sensitivity": 99}}"#).unwrap();
        assert_eq!(stored.interaction.sensitivity.get(), Sensitivity::MAX);
    }

    #[test]
    fn unknown_fields_are_ignored() {
        assert_eq!(parse(r#"{"version": 9, "futureThing": [1, 2]}"#).unwrap(), Settings::default());
    }

    #[test]
    fn an_unreadable_file_is_set_aside() {
        let dir = std::env::temp_dir().join(format!("cabdeck-settings-test-{}", std::process::id()));
        let file = SettingsFile::in_dir(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("settings.json"), "{ not json").unwrap();
        assert_eq!(file.load(), Settings::default());
        assert!(dir.join("settings.json.bad").exists());

        let mut settings =
            Settings { interaction: InteractionSettings { sensitivity: Sensitivity::new(2.0) }, ..Settings::default() };
        settings.controls.set(Action::UseScreen, vec![key(0xa3, false, Trigger::Press)]);
        file.save(&settings).unwrap();
        assert_eq!(file.load(), settings);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn shared_settings_count_changes() {
        let shared = SharedSettings::new(Settings::default());
        let before = shared.generation();
        let mut changed = Settings::default();
        changed.controls.set(Action::UseScreen, vec![key(0x06, false, Trigger::Hold)]);
        shared.set(changed.clone());
        assert_ne!(shared.generation(), before);
        assert_eq!(shared.get(), changed);
    }
}

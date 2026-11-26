//! The names Haulnav (Cab Deck's earlier name) left on a player's PC, which Cab Deck moves away from or cleans up:
//! the only place in the code that spells them, so the rename's leftovers are all here (and in the allowlist of
//! `scripts/check-names.ps1`). What stays Haulnav's on purpose (the mod's own file names, which are in players'
//! saves, and the WebView2 virtual hosts the sign-ins live under) is not here: it is not a leftover.

/// The plugin's file in a game's `plugins` folder (now `cabdeck.dll`), and the probe beside it (now
/// `cabdeck-probe.exe`): a game that finds both loads the plugin twice.
pub const PLUGIN: &str = "haulnav.dll";
pub const PROBE: &str = "haulnav-probe.exe";

/// The map builder's file beside the app (now `cabdeck-maps.exe`).
pub const MAP_BUILDER: &str = "haulnav-maps.exe";

/// The app's own file (now `cabdeck.exe`), which a new install finds in the folder an old one used.
pub const APP: &str = "haulnav.exe";

/// Haulnav's folder in Documents (now `CabDeck`): its logs, and the screens mod it built.
pub const DOCUMENTS: &str = "Haulnav";

/// Tauri's identifier, so the names of Haulnav's data folders in `%APPDATA%` and `%LOCALAPPDATA%` (now
/// `app.cabdeck`): the settings, the sign-ins' WebView2 profile, the maps.
pub const IDENTIFIER: &str = "app.haulnav";

/// The name of the mutex a running Haulnav holds: if it is there, an earlier Haulnav is still open, and its
/// folders are not moved from under it.
pub const INSTANCE: &str = r"Local\Haulnav.Instance";

/// The product name, as the installer, the Start Menu and the uninstall list had it.
pub const PRODUCT: &str = "Haulnav";

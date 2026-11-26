//! Cab Deck's game plugin (`cabdeck.dll`), in the game's `bin/win_x64/plugins` folder, where the game loads
//! SDK plugins from (and TruckersMP's client too).
//!
//! Installing writes the new plugin beside the one there, then moves it over it, so the game never finds
//! half a file. Cab Deck's probe (`cabdeck-probe.exe`, `cabdeck_shared::probe`) goes with it, beside it: the
//! plugin runs it to find the DirectX functions it hooks outside the game. Two things can stand in the way, and each is told apart: the game running (it holds the
//! plugin it loaded: close it first), and a folder that needs administrator rights (Steam installed under
//! Program Files). For the latter Cab Deck starts itself again with them, for that one copy only
//! ([`install_as_administrator`]): Windows asks the player once, and nothing else runs with those rights.

use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use windows::Win32::Foundation::{CloseHandle, ERROR_CANCELLED, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{GetExitCodeProcess, INFINITE, WaitForSingleObject};
use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
use windows::core::{HSTRING, PCWSTR, w};

use cabdeck_shared::legacy;

use crate::game::Game;

/// The plugin's file, in the game's plugins folder.
pub const FILE_NAME: &str = "cabdeck.dll";
/// The argument Cab Deck is started with, as administrator, to copy the plugin and nothing else.
const COPY_ARGUMENT: &str = "--cabdeck-install-plugin";
/// The same, to remove it and nothing else (uninstalling).
const REMOVE_ARGUMENT: &str = "--cabdeck-remove-plugin";

/// Windows' errors for a file another program holds open (the game, its plugin loaded).
const ERROR_SHARING_VIOLATION: i32 = 32;
const ERROR_LOCK_VIOLATION: i32 = 33;
/// Exit codes of the copy run as administrator.
const EXIT_COPIED: u32 = 0;
const EXIT_IN_USE: u32 = 2;
const EXIT_FAILED: u32 = 1;
const EXIT_HELD: u32 = 3;

/// The plugin in a game, against Cab Deck's own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Missing,
    /// The same as Cab Deck's.
    Current,
    /// Another version (an older Cab Deck's, or a newer one's).
    Different,
}

/// Why the plugin couldn't be installed (or removed).
#[derive(Debug)]
pub enum InstallError {
    /// The game is running, holding the plugin it loaded: it can be replaced once the game is closed.
    InUse,
    /// The game is closed, but these programs hold the plugin's file (antivirus, an overlay, a launcher): the
    /// names Windows gives them, empty when it couldn't say.
    HeldBy(Vec<String>),
    /// The plugins folder needs administrator rights.
    NeedsAdministrator,
    /// The player said no to Windows' administrator prompt.
    Declined,
    Io(io::Error),
}

impl std::fmt::Display for InstallError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InUse => write!(f, "the game is running: close it to install the plugin"),
            Self::HeldBy(names) => write!(f, "{} is using the plugin file", names.join(", ")),
            Self::NeedsAdministrator => write!(f, "the game's folder needs administrator rights"),
            Self::Declined => write!(f, "administrator rights weren't given"),
            Self::Io(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for InstallError {}

impl From<io::Error> for InstallError {
    fn from(error: io::Error) -> Self {
        match error.raw_os_error() {
            Some(ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION) => Self::InUse,
            _ if error.kind() == io::ErrorKind::PermissionDenied => Self::NeedsAdministrator,
            _ => Self::Io(error),
        }
    }
}

/// The plugin installed in `game`, against Cab Deck's own (`ours`, the file Cab Deck ships), with the probe beside
/// it against the one beside ours (when Cab Deck ships one: a development build may not have built it).
pub fn state(game: &Game, ours: &Path) -> io::Result<State> {
    // A plugin or probe of Haulnav's (the earlier name) there is not Cab Deck's: installing takes it out.
    if has_legacy(game) {
        return Ok(State::Different);
    }
    let installed = match std::fs::read(game.plugins_dir().join(FILE_NAME)) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(State::Missing),
        Err(error) => return Err(error),
    };
    if installed != std::fs::read(ours)? {
        return Ok(State::Different);
    }
    let our_probe = probe_beside(ours);
    if our_probe.is_file() && std::fs::read(game.plugins_dir().join(PROBE)).ok() != Some(std::fs::read(&our_probe)?) {
        return Ok(State::Different);
    }
    Ok(State::Current)
}

/// The probe's file (`cabdeck_shared::probe::FILE_NAME`), beside the plugin's.
const PROBE: &str = cabdeck_shared::probe::FILE_NAME;

/// The files an earlier Haulnav put in the plugins folder, under the names it had then (`cabdeck_shared::legacy`).
/// Both loaded would hook the game twice, so installing (and uninstalling) takes them out, and the plugin itself
/// refuses to start beside one that is loaded.
const LEGACY: [&str; 2] = [legacy::PLUGIN, legacy::PROBE];

/// Whether `game`'s plugins folder still has a file of Haulnav's ([`LEGACY`]).
pub fn has_legacy(game: &Game) -> bool {
    has_legacy_in(&game.plugins_dir())
}

fn has_legacy_in(plugins: &Path) -> bool {
    LEGACY.iter().any(|file| plugins.join(file).exists())
}

/// The probe Cab Deck ships beside its plugin (`ours`).
fn probe_beside(ours: &Path) -> PathBuf {
    ours.with_file_name(PROBE)
}

/// Other CarPlay apps Cab Deck can't share the trucks' screens with, by their plugin's file in the game's
/// plugins folder (lower case), and the name the companion says.
const OTHER_APPS: &[(&str, &str)] = &[
    // YMN One: its plugin takes the trucks' GPS screens for its own texture, pink while its app isn't running,
    // Cab Deck's screen never seen (a player's game.log, 2026-10-27: "[mem server] Failed to init update for
    // object '/home/YamanDrive/gps.tobj'").
    ("yamandrivebridge.dll", "ymnOne"),
];

/// The other CarPlay apps installed in `game` ([`OTHER_APPS`]), each once.
pub fn other_apps(game: &Game) -> Vec<&'static str> {
    other_apps_in(&game.plugins_dir())
}

fn other_apps_in(plugins: &Path) -> Vec<&'static str> {
    let Ok(entries) = std::fs::read_dir(plugins) else { return Vec::new() };
    let names: Vec<String> = entries.flatten().map(|entry| entry.file_name().to_string_lossy().to_lowercase()).collect();
    let mut found: Vec<&'static str> = OTHER_APPS
        .iter()
        .filter(|(file, _)| names.iter().any(|name| name == file))
        .map(|(_, app)| *app)
        .collect();
    found.dedup();
    found
}

/// Installs Cab Deck's plugin (`ours`) in `game`: written beside the one there, then moved over it.
pub fn install(game: &Game, ours: &Path) -> Result<PathBuf, InstallError> {
    copy_into(ours, &game.plugins_dir())
}

/// Takes the plugin out of `game` (only Cab Deck's own file, and a copy left half-written).
pub fn uninstall(game: &Game) -> Result<(), InstallError> {
    remove_from(&game.plugins_dir())
}

/// How setup deals with a file something holds: what is told apart, and how long it waits.
struct Patience {
    /// Whether the game runs (the one holder that's the player's to close).
    game_running: fn() -> bool,
    /// How many times a held file is tried again, for an antivirus scanning it.
    tries: u32,
    /// How long between those.
    wait: Duration,
}

/// The patience setup has when installing for real.
const PATIENCE: Patience = Patience { game_running: crate::game::running, tries: 5, wait: Duration::from_millis(400) };

/// Whether an error is another program holding the file (not a folder that needs rights).
fn is_held(error: &io::Error) -> bool {
    matches!(error.raw_os_error(), Some(ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION))
}

/// The files (by name) an earlier install moved out of the way while something held them.
fn is_leftover(name: &str) -> bool {
    [FILE_NAME, PROBE, legacy::PLUGIN, legacy::PROBE].iter().any(|file| {
        name.strip_prefix(file)
            .and_then(|rest| rest.strip_prefix(".old"))
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('-'))
    })
}

/// Deletes the leftovers of earlier installs in `plugins` (best effort: one a loaded plugin still holds stays
/// for the next time).
fn remove_leftovers(plugins: &Path) {
    let Ok(entries) = std::fs::read_dir(plugins) else { return };
    for entry in entries.flatten() {
        if is_leftover(&entry.file_name().to_string_lossy()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// A name for `target` moved out of the way: `cabdeck.dll.old-1`, or the first number not taken.
fn leftover_name(target: &Path) -> PathBuf {
    (1..)
        .map(|n| {
            let mut name = target.as_os_str().to_owned();
            name.push(format!(".old-{n}"));
            PathBuf::from(name)
        })
        .find(|path| !path.exists())
        .expect("a number is free")
}

/// A file [`make_free`] moved out of the way: where it was (`target`) and where it is (`old`). The caller puts it
/// back ([`restore`]) if the change it was freed for fails, and deletes it ([`discard`]) when it succeeds.
struct Aside {
    target: PathBuf,
    old: PathBuf,
}

/// Puts back what was moved aside, over whatever has taken its place (a new file moved in, or nothing).
fn restore(asides: &[Aside]) {
    for aside in asides.iter().rev() {
        let _ = std::fs::remove_file(&aside.target);
        let _ = std::fs::rename(&aside.old, &aside.target);
    }
}

/// Deletes what was moved aside (best effort: one a loaded plugin still holds is a leftover, deleted by
/// [`remove_leftovers`] at the next install, or when Cab Deck starts).
fn discard(asides: Vec<Aside>) {
    for aside in asides {
        let _ = std::fs::remove_file(&aside.old);
    }
}

/// [`make_free`] for each of `targets` that exists, all or none: if one can't be freed, those moved aside before it
/// are put back, so a refusal leaves every file as it was.
fn free_all(targets: &[&Path], patience: &Patience) -> Result<Vec<Aside>, InstallError> {
    let mut asides = Vec::new();
    for target in targets.iter().filter(|target| target.exists()) {
        match make_free(target, patience) {
            Ok(Some(old)) => asides.push(Aside { target: target.to_path_buf(), old }),
            Ok(None) => {}
            Err(error) => {
                restore(&asides);
                return Err(error);
            }
        }
    }
    Ok(asides)
}

/// Makes sure `target` can be replaced or removed, when something holds it open. Windows lets a held file be
/// renamed (not written or deleted), so after some patience the held file is moved aside (its new name is
/// returned: not deleted here, so the caller can put it back if the change fails) and the new one goes in its
/// place. `None`: nothing was in the way.
///
/// The game running is its own answer (`InUse`: close it); with the game closed, whatever holds the file is
/// named (`HeldBy`), where it used to say "close the game" for any program (WestPlay #71).
fn make_free(target: &Path, patience: &Patience) -> Result<Option<PathBuf>, InstallError> {
    // Opening it to write, as nobody may while it's loaded (append alone isn't enough: Windows lets a loaded DLL
    // be opened for that), says "in use"; it's closed again untouched.
    let open = || std::fs::OpenOptions::new().write(true).open(target).map(drop);
    match open() {
        Ok(()) => return Ok(None),
        Err(error) if is_held(&error) => {}
        Err(error) => return Err(error.into()),
    }
    if (patience.game_running)() {
        return Err(InstallError::InUse);
    }
    for _ in 0..patience.tries {
        std::thread::sleep(patience.wait);
        if open().is_ok() {
            return Ok(None);
        }
    }
    let old = leftover_name(target);
    match std::fs::rename(target, &old) {
        Ok(()) => Ok(Some(old)),
        Err(_) => Err(InstallError::HeldBy(crate::holders::names(&crate::holders::holders(target)))),
    }
}

fn remove_from(plugins: &Path) -> Result<(), InstallError> {
    remove_from_with(plugins, &PATIENCE)
}

fn remove_from_with(plugins: &Path, patience: &Patience) -> Result<(), InstallError> {
    let target = plugins.join(FILE_NAME);
    let probe = plugins.join(PROBE);
    remove_leftovers(plugins);
    // The game holding the plugin (running) told apart from a folder needing rights, as when installing, and the
    // probe the same: both freed before either goes, so a refusal takes nothing out.
    // Haulnav's too, if it is there ([`LEGACY`]): taken out with Cab Deck's.
    let old: Vec<PathBuf> = LEGACY.iter().map(|file| plugins.join(file)).collect();
    let asides = free_all(&[&target, &probe, &old[0], &old[1]], patience)?;
    let files = [target, plugins.join(format!("{FILE_NAME}.partial")), probe, plugins.join(format!("{PROBE}.partial"))];
    for file in files.into_iter().chain(old) {
        match std::fs::remove_file(&file) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => {
                restore(&asides);
                return Err(error.into());
            }
        }
    }
    discard(asides);
    Ok(())
}

fn copy_into(ours: &Path, plugins: &Path) -> Result<PathBuf, InstallError> {
    copy_into_with(ours, plugins, &PATIENCE)
}

fn copy_into_with(ours: &Path, plugins: &Path, patience: &Patience) -> Result<PathBuf, InstallError> {
    let target = plugins.join(FILE_NAME);
    remove_leftovers(plugins);
    // The game holds the plugin it loaded: tell that apart from a folder needing rights (moving over a
    // loaded file is refused as "access denied" too), and from another program holding it (`make_free`).
    //
    // The order is what keeps a refusal from leaving the install half done: both new files are written beside
    // the old (a full disk or a missing source stops here, touching nothing), then both old ones freed (all or
    // none: [`free_all`]), and only then moved in, the probe first, so a plugin that runs it finds it there. A
    // file that was moved aside is put back if a later step fails. (One that wasn't in the way is replaced in one
    // move and can't be: the plugin's move failing after the probe's is then a new probe with the old plugin,
    // which the next install sets right.)
    let our_probe = probe_beside(ours);
    std::fs::create_dir_all(plugins)?;
    let mut wanted = Vec::new();
    if our_probe.is_file() {
        wanted.push((our_probe, plugins.join(PROBE)));
    }
    wanted.push((ours.to_path_buf(), target.clone()));
    let mut partials: Vec<(PathBuf, &Path)> = Vec::new();
    for (from, to) in &wanted {
        match write_beside(from, to) {
            Ok(partial) => partials.push((partial, to)),
            Err(error) => {
                remove_partials(&partials);
                return Err(error.into());
            }
        }
    }
    // Haulnav's plugin and probe (the earlier names, [`LEGACY`]) are freed with them: one still loaded by the game
    // is `InUse` here, before anything of Cab Deck's goes in, so there is never one of each loaded.
    let old: Vec<PathBuf> = LEGACY.iter().map(|file| plugins.join(file)).collect();
    let targets: Vec<&Path> = wanted.iter().map(|(_, to)| to.as_path()).chain(old.iter().map(PathBuf::as_path)).collect();
    let asides = match free_all(&targets, patience) {
        Ok(asides) => asides,
        Err(error) => {
            remove_partials(&partials);
            return Err(error);
        }
    };
    for (index, (partial, to)) in partials.iter().enumerate() {
        if let Err(error) = std::fs::rename(partial, to) {
            remove_partials(&partials[index..]);
            // What was moved in before is taken out again (where one was moved aside, the old is back).
            for (_, moved) in &partials[..index] {
                let _ = std::fs::remove_file(moved);
            }
            restore(&asides);
            return Err(error.into());
        }
    }
    // Cab Deck's are in: Haulnav's go (the ones that were held were moved aside, and are deleted with `asides`).
    for file in &old {
        let _ = std::fs::remove_file(file);
    }
    discard(asides);
    Ok(target)
}

/// `from` copied beside `target`, as `target.partial`.
fn write_beside(from: &Path, target: &Path) -> io::Result<PathBuf> {
    let mut partial = target.as_os_str().to_owned();
    partial.push(".partial");
    let partial = PathBuf::from(partial);
    if let Err(error) = std::fs::copy(from, &partial) {
        let _ = std::fs::remove_file(&partial);
        return Err(error);
    }
    Ok(partial)
}

/// Deletes the half-written copies (best effort).
fn remove_partials(partials: &[(PathBuf, &Path)]) {
    for (partial, _) in partials {
        let _ = std::fs::remove_file(partial);
    }
}

/// Installs the plugin with administrator rights: Cab Deck starts itself again with them (Windows asks the
/// player), copies the plugin, and ends; this waits for it.
pub fn install_as_administrator(game: &Game, ours: &Path) -> Result<(), InstallError> {
    as_administrator(format!("{COPY_ARGUMENT} {} {}", quoted(ours), quoted(&game.plugins_dir())))
}

/// Removes the plugin with administrator rights, as [`install_as_administrator`] copies it.
pub fn uninstall_as_administrator(game: &Game) -> Result<(), InstallError> {
    as_administrator(format!("{REMOVE_ARGUMENT} {}", quoted(&game.plugins_dir())))
}

/// Cab Deck started again with administrator rights and `arguments` (Windows asks the player), waited for.
fn as_administrator(arguments: String) -> Result<(), InstallError> {
    let exe = std::env::current_exe()?;
    let (exe, arguments) = (HSTRING::from(exe.as_os_str()), HSTRING::from(arguments));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(exe.as_ptr()),
        lpParameters: PCWSTR(arguments.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    // SAFETY: `info` is complete and its strings live through the call.
    if let Err(error) = unsafe { ShellExecuteExW(&mut info) } {
        return Err(if error.code() == ERROR_CANCELLED.to_hresult() {
            InstallError::Declined
        } else {
            InstallError::Io(io::Error::other(error))
        });
    }
    let mut code = EXIT_FAILED;
    // SAFETY: the process handle came from the call above (`SEE_MASK_NOCLOSEPROCESS`) and is closed once.
    unsafe {
        if WaitForSingleObject(info.hProcess, INFINITE) == WAIT_OBJECT_0 {
            let _ = GetExitCodeProcess(info.hProcess, &mut code);
        }
        let _ = CloseHandle(info.hProcess);
    }
    match code {
        EXIT_COPIED => Ok(()),
        EXIT_IN_USE => Err(InstallError::InUse),
        // The names don't come back across the process: setup's log has them from the elevated run's own.
        EXIT_HELD => Err(InstallError::HeldBy(Vec::new())),
        _ => Err(InstallError::Io(io::Error::other("the plugin couldn't be copied or removed"))),
    }
}

/// For Cab Deck's `main`, first thing: when it was started to copy (or remove) the plugin as administrator,
/// does that and returns the exit code (Cab Deck then ends); otherwise `None`, and it starts as usual.
pub fn run_as_administrator_copy(args: &[String]) -> Option<i32> {
    let done = match args {
        [_, argument, ours, plugins] if argument == COPY_ARGUMENT => {
            copy_into(Path::new(ours), Path::new(plugins)).map(|_| ())
        }
        [_, argument, plugins] if argument == REMOVE_ARGUMENT => remove_from(Path::new(plugins)),
        _ => return None,
    };
    let code = match done {
        Ok(()) => EXIT_COPIED,
        Err(InstallError::InUse) => EXIT_IN_USE,
        Err(InstallError::HeldBy(_)) => EXIT_HELD,
        Err(_) => EXIT_FAILED,
    };
    Some(code as i32)
}

/// A path as one command-line argument.
fn quoted(path: &Path) -> String {
    format!("\"{}\"", path.display())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::game::{FoundBy, Kind};

    #[test]
    fn finds_other_carplay_apps_by_their_plugin() {
        let (game, _, root) = setup("others");
        let plugins = game.plugins_dir();
        std::fs::create_dir_all(&plugins).unwrap();
        std::fs::write(plugins.join(FILE_NAME), b"ours").unwrap();
        assert!(other_apps(&game).is_empty());
        // As its installer names it, whatever the case.
        std::fs::write(plugins.join("YamanDriveBridge.dll"), b"theirs").unwrap();
        assert_eq!(other_apps(&game), ["ymnOne"]);
        // No plugins folder at all: none.
        std::fs::remove_dir_all(&plugins).unwrap();
        assert!(other_apps(&game).is_empty());
        let _ = std::fs::remove_dir_all(root);
    }

    /// A game folder (temporary) and Cab Deck's plugin beside it.
    fn setup(name: &str) -> (Game, PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!("cabdeck-plugin-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let ours = root.join("ours.dll");
        std::fs::write(&ours, b"the plugin, version 2").unwrap();
        std::fs::write(probe_beside(&ours), b"the probe, version 2").unwrap();
        let game =
            Game { kind: Kind::Ets2, dir: root.join("game"), found_by: FoundBy::Chosen, version: None, dlcs: vec![] };
        (game, ours, root)
    }

    #[test]
    fn installs_replaces_and_takes_out_the_plugin() {
        let (game, ours, root) = setup("cycle");
        assert_eq!(state(&game, &ours).unwrap(), State::Missing);
        let installed = install(&game, &ours).unwrap();
        assert_eq!(installed, game.plugins_dir().join(FILE_NAME));
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        // An older one there: replaced whole.
        std::fs::write(&installed, b"the plugin, version 1").unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        install(&game, &ours).unwrap();
        assert_eq!(std::fs::read(&installed).unwrap(), b"the plugin, version 2");
        assert!(!game.plugins_dir().join(format!("{FILE_NAME}.partial")).exists());
        // The probe beside it; an older or missing one makes the plugin not current.
        let probe = game.plugins_dir().join(PROBE);
        assert_eq!(std::fs::read(&probe).unwrap(), b"the probe, version 2");
        std::fs::write(&probe, b"the probe, version 1").unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        std::fs::remove_file(&probe).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        install(&game, &ours).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        uninstall(&game).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Missing);
        assert!(!probe.exists(), "taken out with the plugin");
        uninstall(&game).unwrap();
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn says_so_while_the_game_holds_the_plugin() {
        use windows::Win32::Foundation::FreeLibrary;
        use windows::Win32::System::LibraryLoader::LoadLibraryW;
        let (game, ours, root) = setup("in-use");
        // Loaded as the game loads a plugin (a real DLL: Windows' own small version.dll, copied in under the
        // plugin's name), which no file lock stands in for: Windows lets a loaded DLL be opened to append.
        let installed = game.plugins_dir().join(FILE_NAME);
        std::fs::create_dir_all(game.plugins_dir()).unwrap();
        std::fs::copy(r"C:\Windows\System32\version.dll", &installed).unwrap();
        // SAFETY: a copy of a system DLL, loaded only to hold the file open, and freed below.
        let module = unsafe { LoadLibraryW(&HSTRING::from(installed.as_os_str())) }.unwrap();
        let running = Patience { game_running: || true, ..QUICK };
        assert!(matches!(copy_into_with(&ours, &game.plugins_dir(), &running), Err(InstallError::InUse)));
        assert!(matches!(remove_from_with(&game.plugins_dir(), &running), Err(InstallError::InUse)));
        // The game closed, something else holding the file: the new plugin goes in beside the held one, which
        // is moved aside (Windows allows that), and is deleted at the next install, once nothing holds it.
        copy_into_with(&ours, &game.plugins_dir(), &QUICK).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        let leftover = |plugins: &Path| {
            std::fs::read_dir(plugins)
                .unwrap()
                .flatten()
                .filter(|entry| is_leftover(&entry.file_name().to_string_lossy()))
                .count()
        };
        assert_eq!(leftover(&game.plugins_dir()), 1);
        // SAFETY: the module was loaded above and is freed once.
        unsafe { FreeLibrary(module) }.unwrap();
        copy_into_with(&ours, &game.plugins_dir(), &QUICK).unwrap();
        assert_eq!(leftover(&game.plugins_dir()), 0);
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        let _ = std::fs::remove_dir_all(root);
    }

    /// `path` held open as another program may: `share` is what it lets others do (1 read, 2 write, 4 delete). Without
    /// write, nobody else may open it to write (so it reads as held); with delete, it can still be moved aside.
    fn held(path: &Path, share: u32) -> std::fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new().read(true).write(true).share_mode(share).open(path).unwrap()
    }

    #[test]
    fn a_refusal_leaves_the_probe_and_the_plugin_as_they_were() {
        let (game, ours, root) = setup("refused");
        let plugins = game.plugins_dir();
        std::fs::create_dir_all(&plugins).unwrap();
        let (plugin, probe) = (plugins.join(FILE_NAME), plugins.join(PROBE));
        std::fs::write(&plugin, b"the plugin, version 1").unwrap();
        std::fs::write(&probe, b"the probe, version 1").unwrap();
        // The probe can be moved aside (read and delete shared), the plugin can't be (read only).
        let holding_probe = held(&probe, 1 | 4);
        let holding_plugin = held(&plugin, 1);
        let error = copy_into_with(&ours, &plugins, &QUICK).unwrap_err();
        assert!(matches!(error, InstallError::HeldBy(_)), "{error:?}");
        drop((holding_probe, holding_plugin));
        assert_eq!(std::fs::read(&plugin).unwrap(), b"the plugin, version 1");
        assert_eq!(std::fs::read(&probe).unwrap(), b"the probe, version 1");
        let names: Vec<String> =
            std::fs::read_dir(&plugins).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into()).collect();
        assert_eq!(names.len(), 2, "no aside, no partial left: {names:?}");
        // Free again: it goes in.
        copy_into_with(&ours, &plugins, &QUICK).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn haulnavs_plugin_and_probe_make_it_different_and_install_takes_them_out() {
        let (game, ours, root) = setup("legacy");
        let plugins = game.plugins_dir();
        std::fs::create_dir_all(&plugins).unwrap();
        // Another program's plugin, which Cab Deck never touches.
        std::fs::write(plugins.join("westplay.dll"), b"WestPlay's").unwrap();
        install(&game, &ours).unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        // An earlier Haulnav's plugin beside Cab Deck's current one: not current.
        std::fs::write(plugins.join(legacy::PLUGIN), b"the plugin, Haulnav's").unwrap();
        assert!(has_legacy(&game));
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        // Only its probe left, or only its plugin and nothing of Cab Deck's yet: the same.
        std::fs::remove_file(plugins.join(legacy::PLUGIN)).unwrap();
        std::fs::write(plugins.join(legacy::PROBE), b"the probe, Haulnav's").unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        std::fs::remove_file(plugins.join(FILE_NAME)).unwrap();
        std::fs::write(plugins.join(legacy::PLUGIN), b"the plugin, Haulnav's").unwrap();
        assert_eq!(state(&game, &ours).unwrap(), State::Different);
        // Installing puts Cab Deck's in and takes Haulnav's out.
        install(&game, &ours).unwrap();
        assert!(!has_legacy(&game));
        assert!(!plugins.join(legacy::PLUGIN).exists() && !plugins.join(legacy::PROBE).exists());
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        assert_eq!(std::fs::read(plugins.join("westplay.dll")).unwrap(), b"WestPlay's", "not Cab Deck's to touch");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn haulnavs_plugin_loaded_stops_the_install_before_anything_is_written() {
        use windows::Win32::Foundation::FreeLibrary;
        use windows::Win32::System::LibraryLoader::LoadLibraryW;
        let (game, ours, root) = setup("legacy-loaded");
        let plugins = game.plugins_dir();
        std::fs::create_dir_all(&plugins).unwrap();
        std::fs::write(plugins.join("westplay.dll"), b"WestPlay's").unwrap();
        // Haulnav's plugin loaded by the game, as in the test of the plugin itself.
        let old = plugins.join(legacy::PLUGIN);
        std::fs::copy(r"C:\Windows\System32\version.dll", &old).unwrap();
        // SAFETY: a copy of a system DLL, loaded only to hold the file open, and freed below.
        let module = unsafe { LoadLibraryW(&HSTRING::from(old.as_os_str())) }.unwrap();
        let running = Patience { game_running: || true, ..QUICK };
        assert!(matches!(copy_into_with(&ours, &plugins, &running), Err(InstallError::InUse)));
        assert!(!plugins.join(FILE_NAME).exists() && !plugins.join(PROBE).exists(), "nothing of Cab Deck's written");
        assert!(!plugins.join(format!("{FILE_NAME}.partial")).exists());
        assert!(old.exists());
        assert!(matches!(remove_from_with(&plugins, &running), Err(InstallError::InUse)));
        assert!(old.exists() && plugins.join("westplay.dll").exists());
        // SAFETY: the module was loaded above and is freed once.
        unsafe { FreeLibrary(module) }.unwrap();
        copy_into_with(&ours, &plugins, &QUICK).unwrap();
        assert!(!old.exists());
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn uninstalling_takes_out_both_names_and_not_westplays() {
        let (game, ours, root) = setup("legacy-uninstall");
        let plugins = game.plugins_dir();
        install(&game, &ours).unwrap();
        std::fs::write(plugins.join("westplay.dll"), b"WestPlay's").unwrap();
        std::fs::write(plugins.join(legacy::PLUGIN), b"the plugin, Haulnav's").unwrap();
        std::fs::write(plugins.join(legacy::PROBE), b"the probe, Haulnav's").unwrap();
        uninstall(&game).unwrap();
        let mut names: Vec<String> =
            std::fs::read_dir(&plugins).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into()).collect();
        names.sort();
        assert_eq!(names, ["westplay.dll"]);
        assert_eq!(std::fs::read(plugins.join("westplay.dll")).unwrap(), b"WestPlay's");
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_missing_source_touches_nothing() {
        let (game, ours, root) = setup("no-source");
        let plugins = game.plugins_dir();
        install(&game, &ours).unwrap();
        std::fs::remove_file(&ours).unwrap();
        std::fs::write(plugins.join(PROBE), b"the probe, version 1").unwrap();
        assert!(copy_into_with(&ours, &plugins, &QUICK).is_err());
        assert_eq!(std::fs::read(plugins.join(PROBE)).unwrap(), b"the probe, version 1");
        assert_eq!(std::fs::read(plugins.join(FILE_NAME)).unwrap(), b"the plugin, version 2");
        assert!(!plugins.join(format!("{PROBE}.partial")).exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn taking_out_waits_for_the_probe_too_and_takes_nothing_out_when_refused() {
        let (game, ours, root) = setup("uninstall-held");
        let plugins = game.plugins_dir();
        install(&game, &ours).unwrap();
        let holding = held(&plugins.join(PROBE), 1);
        let error = remove_from_with(&plugins, &QUICK).unwrap_err();
        assert!(matches!(error, InstallError::HeldBy(_)), "{error:?}");
        assert!(plugins.join(FILE_NAME).exists(), "the plugin stays while the probe is held");
        drop(holding);
        // Held but movable: moved aside, and gone from the plugins' names.
        let holding = held(&plugins.join(PROBE), 1 | 4);
        remove_from_with(&plugins, &QUICK).unwrap();
        assert!(!plugins.join(FILE_NAME).exists() && !plugins.join(PROBE).exists());
        drop(holding);
        let _ = std::fs::remove_dir_all(root);
    }

    /// No waiting, and the game isn't running (whatever this PC runs).
    const QUICK: Patience = Patience { game_running: || false, tries: 2, wait: Duration::ZERO };

    #[test]
    fn says_which_programs_hold_the_file() {
        let error = InstallError::HeldBy(vec!["AMD External Events".into(), "Defender".into()]);
        assert_eq!(error.to_string(), "AMD External Events, Defender is using the plugin file");
    }

    #[test]
    fn tells_a_leftover_from_the_plugin() {
        assert!(is_leftover("cabdeck.dll.old"));
        assert!(is_leftover("cabdeck.dll.old-12"));
        assert!(is_leftover("cabdeck-probe.exe.old-1"));
        // Haulnav's names too: an earlier install may have moved them aside.
        assert!(is_leftover("haulnav.dll.old-3") && is_leftover("haulnav-probe.exe.old"));
        assert!(!is_leftover("cabdeck.dll"));
        assert!(!is_leftover("cabdeck.dll.partial"));
        assert!(!is_leftover("cabdeck.dll.older"));
    }

    #[test]
    fn a_held_file_is_moved_aside_to_the_first_free_name() {
        let (_, _, root) = setup("aside");
        let target = root.join(FILE_NAME);
        std::fs::write(root.join(format!("{FILE_NAME}.old-1")), b"x").unwrap();
        assert_eq!(leftover_name(&target), root.join(format!("{FILE_NAME}.old-2")));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn copies_as_administrator_only_when_started_for_it() {
        let (game, ours, root) = setup("admin");
        let plugins = game.plugins_dir();
        let args = |argument: &str| {
            vec!["cabdeck.exe".into(), argument.into(), ours.display().to_string(), plugins.display().to_string()]
        };
        assert_eq!(run_as_administrator_copy(&["cabdeck.exe".into()]), None);
        assert_eq!(run_as_administrator_copy(&args("--something-else")), None);
        assert_eq!(run_as_administrator_copy(&args(COPY_ARGUMENT)), Some(0));
        assert_eq!(state(&game, &ours).unwrap(), State::Current);
        let _ = std::fs::remove_dir_all(root);
    }
}

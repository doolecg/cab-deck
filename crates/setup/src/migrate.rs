//! Moves what an earlier Haulnav kept to Cab Deck's own names: its data folders in `%APPDATA%` and
//! `%LOCALAPPDATA%` (Tauri's identifier names them) and its folder in Documents. Run first thing, before Tauri
//! creates the new data folders (the companion's WebView2 profile is made when its window is), so a player's
//! settings, sign-ins, maps and logs come with them. The names it moves from are `cabdeck_shared::legacy`'s.

use std::io;
use std::path::{Path, PathBuf};

use cabdeck_shared::{DOCUMENTS_FOLDER, legacy};

/// Cab Deck's data folders' name, which the app checks Tauri chose the same (a debug build).
pub use cabdeck_shared::IDENTIFIER;

/// What moving one folder did.
#[derive(Debug, PartialEq, Eq)]
pub enum Moved {
    /// There was no old folder.
    Nothing,
    /// The old folder was renamed to the new one, whole (the new one did not exist).
    Renamed,
    /// Both folders were there, or the folder would not rename as a whole (a file in it held): each thing the new
    /// folder lacked was moved into it. `left` is what stayed in the old folder: what the new folder had already
    /// (the new folder wins), and what a program held.
    Merged { left: Vec<PathBuf> },
}

/// Moves the folder `old` to `new`. The folder is renamed whole when `new` is not there: a rename within a
/// parent folder is atomic, so it is moved all or not at all. Otherwise (`new` exists, or the rename failed
/// because a program holds a file in it) what `new` lacks is moved into it, folder by folder, and the old folder
/// is removed once empty. What `new` has already is kept as it is, never overwritten: Cab Deck may have started,
/// and written, before the old folder could be moved.
pub fn move_folder(old: &Path, new: &Path) -> io::Result<Moved> {
    if !old.exists() {
        return Ok(Moved::Nothing);
    }
    if !new.exists() && std::fs::rename(old, new).is_ok() {
        return Ok(Moved::Renamed);
    }
    let mut left = Vec::new();
    merge_into(old, new, &mut left)?;
    Ok(Moved::Merged { left })
}

/// Moves what `new` lacks out of `old` into it, listing what stays in `left`; removes `old` if nothing does.
fn merge_into(old: &Path, new: &Path, left: &mut Vec<PathBuf>) -> io::Result<()> {
    std::fs::create_dir_all(new)?;
    for entry in std::fs::read_dir(old)?.flatten() {
        let (from, to) = (entry.path(), new.join(entry.file_name()));
        if !to.exists() {
            if std::fs::rename(&from, &to).is_ok() || (from.is_dir() && merge_into(&from, &to, left).is_ok()) {
                continue;
            }
        } else if from.is_dir() && to.is_dir() && merge_into(&from, &to, left).is_ok() {
            continue;
        }
        left.push(from);
    }
    // Empty now, unless something stayed: a folder with something left in it is not removed (it would not be).
    let _ = std::fs::remove_dir(old);
    Ok(())
}

/// Where the parent folders are: each `None` if Windows would not say.
pub struct Roots {
    pub roaming: Option<PathBuf>,
    pub local: Option<PathBuf>,
    pub documents: Option<PathBuf>,
}

impl Roots {
    /// This player's own.
    pub fn known() -> Self {
        Self {
            roaming: crate::places::roaming(),
            local: crate::places::local(),
            documents: crate::places::documents(),
        }
    }

    /// Haulnav's folders, which [`migrate_all`] moves: the old one first of each pair, then its new place.
    fn pairs(&self) -> Vec<(PathBuf, PathBuf)> {
        let pair = |root: &Option<PathBuf>, old: &str, new: &str| {
            root.as_ref().map(|root| (root.join(old), root.join(new)))
        };
        [
            pair(&self.roaming, legacy::IDENTIFIER, IDENTIFIER),
            pair(&self.local, legacy::IDENTIFIER, IDENTIFIER),
            pair(&self.documents, legacy::DOCUMENTS, DOCUMENTS_FOLDER),
        ]
        .into_iter()
        .flatten()
        .collect()
    }

    /// Haulnav's folders as they were named, wherever they might still be.
    pub fn legacy_folders(&self) -> Vec<PathBuf> {
        self.pairs().into_iter().map(|(old, _)| old).collect()
    }
}

/// One folder moved: where from, where to, and how it went (the error as text, for the log).
#[derive(Debug, PartialEq, Eq)]
pub struct Step {
    pub old: PathBuf,
    pub new: PathBuf,
    pub moved: Result<Moved, String>,
}

/// What [`migrate_all`] did, for the log.
#[derive(Debug, PartialEq, Eq)]
pub struct Report(pub Vec<Step>);

/// Moves each of Haulnav's folders in `roots` to its Cab Deck name ([`move_folder`]). A step that fails does not stop
/// the others, and is not tried again until the next start.
pub fn migrate_all(roots: &Roots) -> Report {
    Report(
        roots
            .pairs()
            .into_iter()
            .map(|(old, new)| {
                let moved = move_folder(&old, &new).map_err(|error| error.to_string());
                Step { old, new, moved }
            })
            .collect(),
    )
}

/// What [`run`] found.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// An earlier Haulnav is still open (it holds its own folders): nothing moved, it is tried again at the next
    /// start.
    OldAppRunning,
    /// The folders moved, and the old mod files [`sweep_documents`] then removed from what stayed in Documents.
    Moved { report: Report, swept: Vec<PathBuf> },
}

/// The move at start-up: [`migrate_all`] on this player's folders, unless an earlier Haulnav is running. Called
/// before anything else in the app writes to a folder of its own, and before the log starts (it writes in the new
/// Documents folder, which would then not be the one to rename into).
///
/// What stayed in Haulnav's Documents folder is swept right after: the mod there is the old build's, the new folder
/// has the one Cab Deck's setup keeps made again (the moved one, or what it made since), and two of the same name
/// would stop the game.
pub fn run() -> Outcome {
    if mutex_exists(legacy::INSTANCE) {
        return Outcome::OldAppRunning;
    }
    let roots = Roots::known();
    let report = migrate_all(&roots);
    let swept = roots.documents.map(|documents| sweep_documents(&documents.join(legacy::DOCUMENTS))).unwrap_or_default();
    Outcome::Moved { report, swept }
}

/// Whether a mutex named `name` exists: a process holds it.
pub fn mutex_exists(name: &str) -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenMutexW, SYNCHRONIZATION_SYNCHRONIZE};
    use windows::core::HSTRING;
    // SAFETY: a plain open of a named mutex for waiting, by a name that is a valid string; the handle, if there is
    // one, is closed straight away.
    unsafe {
        match OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, false, &HSTRING::from(name)) {
            Ok(handle) => {
                let _ = CloseHandle(handle);
                true
            }
            Err(_) => false,
        }
    }
}

/// Removes what an earlier Haulnav's folder in Documents still holds of the mod: its `.scs` files (and one half
/// written), and the list of vehicles the tablet shows nothing in. Cab Deck made them again in its own folder, and
/// two mods of the one name would stop the game. Then the folder, if it is empty; its logs and anything else of the
/// player's stay. Returns what was removed.
pub fn sweep_documents(old: &Path) -> Vec<PathBuf> {
    let mut removed = Vec::new();
    for entry in std::fs::read_dir(old).into_iter().flatten().flatten() {
        let (path, name) = (entry.path(), entry.file_name().to_string_lossy().to_lowercase());
        let mod_file = name.starts_with("haulnav") && (name.ends_with(".scs") || name.ends_with(".scs.partial"));
        let apart = ["ets2", "ats"].iter().any(|game| name == cabdeck_shared::tablet_apart_file(game));
        if (mod_file || apart) && path.is_file() && std::fs::remove_file(&path).is_ok() {
            removed.push(path);
        }
    }
    let _ = std::fs::remove_dir(old);
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cabdeck-migrate-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn read(path: &Path) -> String {
        std::fs::read_to_string(path).unwrap()
    }

    #[test]
    fn only_the_old_folder_is_renamed_whole() {
        let root = temp("renamed");
        write(&root.join("old/settings.json"), "mine");
        write(&root.join("old/EBWebView/Default/Cookies"), "signed in");
        let moved = move_folder(&root.join("old"), &root.join("new")).unwrap();
        assert_eq!(moved, Moved::Renamed);
        assert!(!root.join("old").exists());
        assert_eq!(read(&root.join("new/settings.json")), "mine");
        assert_eq!(read(&root.join("new/EBWebView/Default/Cookies")), "signed in");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn neither_folder_is_nothing_to_do() {
        let root = temp("neither");
        assert_eq!(move_folder(&root.join("old"), &root.join("new")).unwrap(), Moved::Nothing);
        assert!(!root.join("new").exists(), "nothing made");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn both_folders_merge_and_the_new_one_wins() {
        let root = temp("both");
        write(&root.join("old/settings.json"), "old settings");
        write(&root.join("old/maps/ets2/tile"), "old map");
        write(&root.join("old/logs/plugin.log"), "old log");
        write(&root.join("new/settings.json"), "new settings");
        write(&root.join("new/maps/ats/tile"), "new map");
        let moved = move_folder(&root.join("old"), &root.join("new")).unwrap();
        assert_eq!(moved, Moved::Merged { left: vec![root.join("old/settings.json")] });
        assert_eq!(read(&root.join("new/settings.json")), "new settings", "the new one wins");
        assert_eq!(read(&root.join("new/maps/ets2/tile")), "old map", "what it lacked came over, inside a folder it has");
        assert_eq!(read(&root.join("new/maps/ats/tile")), "new map");
        assert_eq!(read(&root.join("new/logs/plugin.log")), "old log");
        assert_eq!(read(&root.join("old/settings.json")), "old settings", "what stayed is untouched");
        assert!(!root.join("old/maps").exists() && !root.join("old/logs").exists(), "the emptied folders are gone");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_folder_with_a_held_file_still_moves_the_rest() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = temp("held");
        write(&root.join("old/settings.json"), "mine");
        write(&root.join("old/EBWebView/lock"), "held by a browser");
        write(&root.join("old/maps/tile"), "map");
        // Opened for reading with no sharing at all: it can be neither renamed nor moved.
        let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(root.join("old/EBWebView/lock")).unwrap();
        let moved = move_folder(&root.join("old"), &root.join("new")).unwrap();
        assert_eq!(moved, Moved::Merged { left: vec![root.join("old/EBWebView/lock")] });
        assert_eq!(read(&root.join("new/settings.json")), "mine");
        assert_eq!(read(&root.join("new/maps/tile")), "map");
        assert!(root.join("old/EBWebView/lock").exists(), "the held file stayed where it was");
        drop(held);
        // Once it is let go, the next start moves it too.
        let again = move_folder(&root.join("old"), &root.join("new")).unwrap();
        assert_eq!(again, Moved::Merged { left: vec![] });
        assert_eq!(read(&root.join("new/EBWebView/lock")), "held by a browser");
        assert!(!root.join("old").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn moving_again_is_nothing() {
        let root = temp("again");
        write(&root.join("old/settings.json"), "mine");
        assert_eq!(move_folder(&root.join("old"), &root.join("new")).unwrap(), Moved::Renamed);
        assert_eq!(move_folder(&root.join("old"), &root.join("new")).unwrap(), Moved::Nothing);
        assert_eq!(read(&root.join("new/settings.json")), "mine");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn migrate_all_moves_each_of_the_three_folders_to_its_new_name() {
        let root = temp("all");
        let roots = Roots {
            roaming: Some(root.join("Roaming")),
            local: Some(root.join("Local")),
            documents: Some(root.join("Documents")),
        };
        write(&root.join("Roaming/app.haulnav/settings.json"), "settings");
        write(&root.join("Local/app.haulnav/EBWebView/Default/Cookies"), "cookies");
        write(&root.join("Documents/Haulnav/logs/app.log"), "log");
        write(&root.join("Documents/Other/keep.txt"), "not ours");
        let report = migrate_all(&roots);
        assert!(report.0.iter().all(|step| step.moved == Ok(Moved::Renamed)), "{report:?}");
        assert_eq!(read(&root.join("Roaming/app.cabdeck/settings.json")), "settings");
        assert_eq!(read(&root.join("Local/app.cabdeck/EBWebView/Default/Cookies")), "cookies");
        assert_eq!(read(&root.join("Documents/CabDeck/logs/app.log")), "log");
        assert_eq!(read(&root.join("Documents/Other/keep.txt")), "not ours");
        // A second start finds nothing to do.
        assert!(migrate_all(&roots).0.iter().all(|step| step.moved == Ok(Moved::Nothing)));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn folders_windows_would_not_name_are_left_out() {
        let roots = Roots { roaming: None, local: None, documents: None };
        assert_eq!(migrate_all(&roots), Report(vec![]));
        assert!(roots.legacy_folders().is_empty());
    }

    #[test]
    fn a_mutex_is_found_while_it_is_held() {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::CreateMutexW;
        use windows::core::HSTRING;
        let name = format!(r"Local\CabDeck.MigrateTest.{}", std::process::id());
        assert!(!mutex_exists(&name));
        // SAFETY: a plain create of a named mutex of this test's own, closed below.
        let handle = unsafe { CreateMutexW(None, false, &HSTRING::from(name.as_str())) }.unwrap();
        assert!(mutex_exists(&name));
        // SAFETY: the handle was just made here, and is closed once.
        unsafe {
            let _ = CloseHandle(handle);
        }
        assert!(!mutex_exists(&name));
    }

    #[test]
    fn the_sweep_removes_the_old_mod_and_not_the_players_things() {
        let root = temp("sweep");
        let old = root.join("Haulnav");
        write(&old.join("haulnav.scs"), "mod");
        write(&old.join("haulnav_ats.scs"), "mod");
        write(&old.join("haulnav.scs.partial"), "half");
        write(&old.join("tablet_apart.txt"), "vehicles");
        write(&old.join("tablet_apart_ats.txt"), "vehicles");
        write(&old.join("logs/app.log"), "log");
        write(&old.join("notes.txt"), "the player's");
        write(&root.join("CabDeck/haulnav.scs"), "the new one");
        let removed = sweep_documents(&old);
        assert_eq!(removed.len(), 5);
        assert!(old.join("logs/app.log").exists() && old.join("notes.txt").exists(), "not ours to remove");
        assert!(!old.join("haulnav.scs").exists() && !old.join("tablet_apart.txt").exists());
        assert_eq!(read(&root.join("CabDeck/haulnav.scs")), "the new one", "the new folder is not touched");
        // With nothing else in it, the folder goes too; with nothing there, it is nothing.
        let empty = root.join("Empty");
        write(&empty.join("haulnav.scs"), "mod");
        assert_eq!(sweep_documents(&empty).len(), 1);
        assert!(!empty.exists());
        assert!(sweep_documents(&root.join("Nowhere")).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }
}

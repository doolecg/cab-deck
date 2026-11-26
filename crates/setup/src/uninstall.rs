//! Taking Cab Deck out of the game, for the companion's uninstall: its screens mod (from Cab Deck's own folder,
//! and from the game's `mod` folder, where Haulnav up to 1.2 put it), and its entry from each profile's
//! active mods (so no profile asks for a mod that's gone). Installing does the last two as well, for a game
//! Haulnav 1.2 set up: the mod is the plugin's to mount now. The plugin is `plugin::uninstall`'s; Cab Deck's
//! own data is the app's to remove.
//!
//! A profile is changed in its list of active mods only (`save::without_mods`: a binary profile byte for
//! byte but that list), checked before it's written (the profile without Cab Deck reads back as the same
//! profile but for its entry), and written beside the old one and moved over it, so a profile is never left
//! half-written. It's written as the game reads it, decrypted; the game encrypts it again when it next saves.

use std::io;
use std::path::{Path, PathBuf};

use cabdeck_mapdata::save;
use cabdeck_mapdata::sii::Unit;

use crate::game::Kind;
use crate::game_mod;
use crate::profiles;

/// Removes Cab Deck's screens mod (and a copy left half-written) from the game's `mod` folder in Documents,
/// where Haulnav up to 1.2 put it (its own folder now: `game_mod`; 1.2 was ETS2's only, its file named as ETS2's
/// is).
pub fn remove_mod(game_documents: &Path) -> io::Result<()> {
    remove_mod_from(&game_documents.join("mod"), Kind::Ets2)
}

/// Removes Cab Deck's screens mod for the game `kind` (and a copy left half-written) from `dir`.
pub fn remove_mod_from(dir: &Path, kind: Kind) -> io::Result<()> {
    let name = game_mod::file_name(kind);
    for file in [dir.join(name), dir.join(format!("{name}.partial"))] {
        match std::fs::remove_file(&file) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

/// Removes the file of the vehicles Cab Deck's tablet is kept blank in for the game `kind` (`tablet::write_apart`,
/// written beside the screens mod, and a copy left half-written) from Cab Deck's own folder `dir`.
pub fn remove_apart_from(dir: &Path, kind: Kind) -> io::Result<()> {
    let name = cabdeck_shared::tablet_apart_file(kind.sdk_id());
    for file in [dir.join(name), dir.join(format!("{name}.partial"))] {
        match std::fs::remove_file(&file) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

/// How a profile lists Cab Deck's mod, from 1.2 (its last in a profile, and ETS2's only): its package is the
/// mod's file without `.scs` (`haulnav|Haulnav`).
pub fn is_haulnav(entry: &str) -> bool {
    entry.split('|').next() == Some(game_mod::file_name(Kind::Ets2).trim_end_matches(".scs"))
}

/// What taking Cab Deck out of the profiles did.
#[derive(Debug, Default, PartialEq)]
pub struct ProfilesReport {
    /// Profiles that listed it, and no longer do.
    pub changed: usize,
    /// Those it couldn't be taken out of, and why.
    pub failed: Vec<(PathBuf, String)>,
}

/// Takes Cab Deck's mod out of every profile's active mods of the game `kind`, in its Documents folder and Steam
/// Cloud's for every Steam account on the PC (`steam_users`: `places::steam_users`), not only the one signed in: no
/// profile is left asking for a mod that's gone.
pub fn remove_from_profiles(kind: Kind, game_documents: &Path, steam_users: &[PathBuf]) -> ProfilesReport {
    let mut report = ProfilesReport::default();
    // Each account's (the Documents folder's with each, so once).
    let mut dirs = std::collections::BTreeSet::new();
    for user in std::iter::once(None).chain(steam_users.iter().map(|user| Some(user.as_path()))) {
        dirs.extend(profiles::find(kind, game_documents, user, None).into_iter().map(|profile| profile.dir));
    }
    for dir in dirs {
        let file = dir.join("profile.sii");
        match remove_from_profile(&file) {
            Ok(true) => report.changed += 1,
            Ok(false) => {}
            Err(error) => report.failed.push((file, error)),
        }
    }
    report
}

/// Takes Cab Deck out of one profile file: `true` if it was listed.
pub fn remove_from_profile(file: &Path) -> Result<bool, String> {
    let data = std::fs::read(file).map_err(|e| e.to_string())?;
    let Some(changed) = save::without_mods(&data, is_haulnav).map_err(|e| e.to_string())? else {
        return Ok(false);
    };
    check(&data, &changed)?;
    let partial = file.with_extension("sii.cabdeck-partial");
    std::fs::write(&partial, &changed).map_err(|e| e.to_string())?;
    if let Err(error) = std::fs::rename(&partial, file) {
        let _ = std::fs::remove_file(&partial);
        return Err(error.to_string());
    }
    Ok(true)
}

/// That the profile without Cab Deck is the same profile in everything but its active mods, and those are
/// the same but for Cab Deck's.
fn check(before: &[u8], after: &[u8]) -> Result<(), String> {
    let before = save::read(before).map_err(|e| e.to_string())?;
    let after = save::read(after).map_err(|e| e.to_string())?;
    let expected: Vec<String> = save::active_mods(&before).into_iter().filter(|m| !is_haulnav(m)).collect();
    if save::active_mods(&after) != expected || without_mods(&before) != without_mods(&after) {
        return Err("the profile wouldn't read back the same: left as it was".into());
    }
    Ok(())
}

/// A unit's class, name and attributes, as compared.
type Compared<'a> = (&'a str, &'a str, Vec<&'a (String, String)>);

/// Every unit's class, name and attributes but its active mods (their entries, and a text profile's count).
fn without_mods(units: &[Unit]) -> Vec<Compared<'_>> {
    units
        .iter()
        .map(|unit| {
            let attributes = unit
                .attributes
                .iter()
                .filter(|(key, value)| !(key == "active_mods" && (value.contains('|') || value.parse::<u32>().is_ok())))
                .collect();
            (unit.class.as_str(), unit.name.as_str(), attributes)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cabdeck-uninstall-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn knows_cabdeck_by_its_package() {
        assert!(is_haulnav("haulnav|Haulnav"));
        assert!(!is_haulnav("haulnav_extras|Something"));
        assert!(!is_haulnav("promods|ProMods"));
    }

    /// A text profile listing Cab Deck loses that entry (and nothing else); one that doesn't is left alone,
    /// not even written.
    #[test]
    fn takes_cabdeck_out_of_a_profile() {
        let dir = folder("profile");
        let file = dir.join("profile.sii");
        std::fs::write(
            &file,
            "SiiNunit\n{\nuser_profile : _nameless.1 {\n profile_name: Western\n active_mods: 2\n \
             active_mods[0]: \"haulnav|Haulnav\"\n active_mods[1]: \"promods|ProMods\"\n}\n}\n",
        )
        .unwrap();
        assert_eq!(remove_from_profile(&file), Ok(true));
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.contains(" active_mods: 1\n active_mods[0]: \"promods|ProMods\"\n"));
        assert!(text.contains("profile_name: Western"));
        let written = std::fs::metadata(&file).unwrap().modified().unwrap();
        assert_eq!(remove_from_profile(&file), Ok(false));
        assert_eq!(std::fs::metadata(&file).unwrap().modified().unwrap(), written);
        assert!(!dir.join("profile.sii.cabdeck-partial").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn removes_the_tablet_apart_file_of_its_game_only() {
        let ours = folder("apart");
        let (ets2, ats) = (cabdeck_shared::tablet_apart_file("eut2"), cabdeck_shared::tablet_apart_file("ats"));
        std::fs::write(ours.join(ets2), b"1").unwrap();
        std::fs::write(ours.join(format!("{ets2}.partial")), b"half").unwrap();
        std::fs::write(ours.join(ats), b"2").unwrap();
        std::fs::write(ours.join("settings.json"), b"{}").unwrap();
        remove_apart_from(&ours, Kind::Ets2).unwrap();
        remove_apart_from(&ours, Kind::Ets2).unwrap();
        assert!(!ours.join(ets2).exists());
        assert!(!ours.join(format!("{ets2}.partial")).exists());
        assert!(ours.join(ats).exists());
        assert!(ours.join("settings.json").exists());
        let _ = std::fs::remove_dir_all(&ours);
    }

    #[test]
    fn removes_the_mod_and_only_it() {
        let docs = folder("mod");
        let mods = docs.join("mod");
        std::fs::create_dir_all(&mods).unwrap();
        std::fs::write(mods.join(game_mod::file_name(Kind::Ets2)), b"mod").unwrap();
        std::fs::write(mods.join("promods.scs"), b"theirs").unwrap();
        remove_mod(&docs).unwrap();
        remove_mod(&docs).unwrap();
        assert!(!mods.join(game_mod::file_name(Kind::Ets2)).exists());
        assert!(mods.join("promods.scs").exists());
        // Cab Deck's own folder, its half-written copy too.
        let ours = docs.join("CabDeck");
        std::fs::create_dir_all(&ours).unwrap();
        std::fs::write(ours.join(game_mod::file_name(Kind::Ets2)), b"mod").unwrap();
        std::fs::write(ours.join(format!("{}.partial", game_mod::file_name(Kind::Ets2))), b"half").unwrap();
        std::fs::write(ours.join("settings.json"), b"{}").unwrap();
        std::fs::write(ours.join(game_mod::file_name(Kind::Ats)), b"ats mod").unwrap();
        remove_mod_from(&ours, Kind::Ets2).unwrap();
        assert!(!ours.join(game_mod::file_name(Kind::Ets2)).exists());
        assert!(!ours.join(format!("{}.partial", game_mod::file_name(Kind::Ets2))).exists());
        assert!(ours.join("settings.json").exists());
        // The other game's mod stays, until it's taken out of that game.
        assert!(ours.join(game_mod::file_name(Kind::Ats)).exists());
        remove_mod_from(&ours, Kind::Ats).unwrap();
        assert!(!ours.join(game_mod::file_name(Kind::Ats)).exists());
        let _ = std::fs::remove_dir_all(&docs);
    }
}

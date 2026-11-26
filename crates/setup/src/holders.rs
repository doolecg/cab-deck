//! Which programs hold a file open, asked of Windows' Restart Manager (the same service installers use to say
//! "close these programs").
//!
//! The plugin's file can be held by more than the game: antivirus scanning it, an overlay hooking the game's
//! folder, a launcher. Saying "close the game" while it is closed (WestPlay #71) sent the player looking for
//! the wrong program, so setup names what really holds the file.

use std::path::Path;

use windows::Win32::Foundation::{ERROR_MORE_DATA, ERROR_SUCCESS};
use windows::Win32::System::RestartManager::{
    CCH_RM_SESSION_KEY, RM_PROCESS_INFO, RmEndSession, RmGetList, RmRegisterResources, RmStartSession,
};
use windows::core::{HSTRING, PCWSTR, PWSTR};

/// A program holding a file: its process id and the name Windows gives it (its description, or its file).
pub type Holder = (u32, String);

/// The programs that hold `path` open or loaded now. Empty when none does, or when Windows can't say (the
/// answer only improves a message, so a failure here is no error).
pub fn holders(path: &Path) -> Vec<Holder> {
    let mut session = 0;
    let mut key = [0u16; CCH_RM_SESSION_KEY as usize + 1];
    // SAFETY: `session` and `key` are locals the call writes; `key` has the room the call documents.
    if unsafe { RmStartSession(&mut session, None, PWSTR(key.as_mut_ptr())) } != ERROR_SUCCESS {
        return Vec::new();
    }
    let found = list(session, path);
    // SAFETY: the session was started above and is ended once.
    let _ = unsafe { RmEndSession(session) };
    found
}

/// The processes of the session that hold `path`.
fn list(session: u32, path: &Path) -> Vec<Holder> {
    let file = HSTRING::from(path.as_os_str());
    // SAFETY: the session is open; `file` lives through the call.
    if unsafe { RmRegisterResources(session, Some(&[PCWSTR(file.as_ptr())]), None, None) } != ERROR_SUCCESS {
        return Vec::new();
    }
    let mut infos = vec![RM_PROCESS_INFO::default(); 8];
    // The list can grow between asking its size and getting it: ask again with the room it said.
    for _ in 0..4 {
        let (mut needed, mut count, mut reasons) = (0u32, infos.len() as u32, 0u32);
        // SAFETY: `infos` has `count` entries for the call to fill; the other arguments are locals it writes.
        let result = unsafe { RmGetList(session, &mut needed, &mut count, Some(infos.as_mut_ptr()), &mut reasons) };
        if result == ERROR_SUCCESS {
            return infos[..count as usize]
                .iter()
                .map(|info| (info.Process.dwProcessId, from_wide(&info.strAppName)))
                .collect();
        }
        if result != ERROR_MORE_DATA {
            return Vec::new();
        }
        infos.resize(needed as usize, RM_PROCESS_INFO::default());
    }
    Vec::new()
}

/// A name from Windows' fixed-size, zero-ended buffer.
fn from_wide(name: &[u16]) -> String {
    let length = name.iter().position(|&c| c == 0).unwrap_or(name.len());
    String::from_utf16_lossy(&name[..length])
}

/// The names of `holders`, each once, in order.
pub fn names(holders: &[Holder]) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for (_, name) in holders {
        if !name.is_empty() && !names.contains(name) {
            names.push(name.clone());
        }
    }
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_each_program_once() {
        let found = vec![(1, "AMD".to_string()), (2, "AMD".to_string()), (3, String::new()), (4, "Defender".into())];
        assert_eq!(names(&found), ["AMD", "Defender"]);
    }

    #[test]
    fn reads_a_zero_ended_name() {
        let mut buffer = [0u16; 8];
        for (slot, c) in buffer.iter_mut().zip("abc".encode_utf16()) {
            *slot = c;
        }
        assert_eq!(from_wide(&buffer), "abc");
    }

    #[test]
    fn finds_this_process_holding_a_loaded_dll() {
        use windows::Win32::Foundation::FreeLibrary;
        use windows::Win32::System::LibraryLoader::LoadLibraryW;
        let dir = std::env::temp_dir().join(format!("cabdeck-holders-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let held = dir.join("held.dll");
        std::fs::copy(r"C:\Windows\System32\version.dll", &held).unwrap();
        assert!(holders(&held).is_empty(), "nobody holds it yet");
        // SAFETY: a copy of a system DLL, loaded only to hold the file, and freed below.
        let module = unsafe { LoadLibraryW(&HSTRING::from(held.as_os_str())) }.unwrap();
        let found = holders(&held);
        // SAFETY: the module was loaded above and is freed once.
        unsafe { FreeLibrary(module) }.unwrap();
        let _ = std::fs::remove_dir_all(dir);
        assert!(found.iter().any(|(pid, name)| *pid == std::process::id() && !name.is_empty()), "{found:?}");
    }
}

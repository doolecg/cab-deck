//! Cab Deck's updates, from its releases on GitHub: each release's `latest.json` (the updater's endpoint in
//! tauri.conf.json) names its installer and the installer's signature, made with Cab Deck's private key and
//! checked here against its public key. An update is looked for a little after Cab Deck starts, every few
//! hours after, and when the companion asks (its About page). One found is offered in the companion
//! (`update-found`), with its notes (the changelog's), and installed only when the player says so
//! ([`install_update`]), with the game closed: downloaded (`update-progress`), checked, and then Windows'
//! installer runs on its own, without questions, and starts Cab Deck again.
//!
//! The plugin and the mod in the game are the new Cab Deck's once it's started again: the companion puts
//! them in (setup's `updated`).
//!
//! A development build is never updated: it looks for nothing.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use cabdeck_host::log;

/// The first look, once Cab Deck has started (not to slow its start).
const FIRST_LOOK: Duration = Duration::from_secs(30);
/// Then this often.
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// After a look that couldn't be made (no network, GitHub not answering, no release yet): again this soon.
const RETRY: Duration = Duration::from_secs(30 * 60);
/// Whether Cab Deck has a release feed and signing key of its own. Not yet: the feed it inherited was WestPlay's,
/// whose builds would replace this one, so until then nothing is looked for and nothing can be installed. When
/// it has one: its URL in tauri.conf.json's `endpoints`, its public key in `pubkey`, `createUpdaterArtifacts`
/// on in tauri.release.conf.json, and this `true`.
const HAS_FEED: bool = false;

/// The update found, if one was.
#[derive(Default)]
pub struct Updates(Mutex<Option<Update>>);

/// An update, as the companion offers it.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    version: String,
    /// What's new: the changelog's notes for it (Markdown, a list).
    notes: String,
    /// When it was released, `YYYY-MM-DD`.
    date: Option<String>,
}

impl From<&Update> for Offer {
    fn from(update: &Update) -> Self {
        Self {
            version: update.version.clone(),
            notes: update.body.clone().unwrap_or_default(),
            date: update.date.map(|date| date.date().to_string()),
        }
    }
}

/// How far the download is, for the companion.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    done: u64,
    total: Option<u64>,
}

/// Looks for updates in the background, from now on: a little after the start, then every few hours.
pub fn watch(app: &AppHandle) {
    if cfg!(debug_assertions) || !HAS_FEED {
        return;
    }
    let app = app.clone();
    let looking = std::thread::Builder::new().name("cabdeck-updates".into()).spawn(move || {
        std::thread::sleep(FIRST_LOOK);
        loop {
            let looked = tauri::async_runtime::block_on(look(&app));
            std::thread::sleep(if looked.is_ok() { EVERY } else { RETRY });
        }
    });
    if let Err(error) = looking {
        log!("[update] couldn't start looking for updates: {error}");
    }
}

/// Looks for an update: one found is kept for [`install_update`] and told to the companion (`update-found`).
/// `Err` when the look couldn't be made.
async fn look(app: &AppHandle) -> Result<Option<Offer>, ()> {
    if !HAS_FEED {
        return Ok(None);
    }
    // The host stopped before the installer runs, as when Cab Deck quits: the installer replaces its files.
    let handle = app.clone();
    let updater = match app.updater_builder().on_before_exit(move || crate::stop_host(&handle)).build() {
        Ok(updater) => updater,
        Err(error) => {
            log!("[update] the updater isn't set up: {error}");
            return Err(());
        }
    };
    let found = match updater.check().await {
        Ok(found) => found,
        Err(error) => {
            log!("[update] couldn't look for an update: {error}");
            return Err(());
        }
    };
    let offer = found.as_ref().map(Offer::from);
    // Kept before the companion's told, so an Update straight away finds it.
    *app.state::<Updates>().0.lock().unwrap_or_else(|e| e.into_inner()) = found;
    if let Some(offer) = &offer {
        log!("[update] Cab Deck {} is available", offer.version);
        let _ = app.emit("update-found", offer);
    }
    Ok(offer)
}

/// The update found so far, if there's one (the companion asks when it opens: `update-found` may have come
/// before it was listening).
#[tauri::command]
pub fn update_offer(updates: State<Updates>) -> Option<Offer> {
    updates.0.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(Offer::from)
}

/// What looking for an update came to, for the companion: whether there's a feed to look at (without one, "no
/// update found" says nothing, and the companion must not say "up to date"), and the update found.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Looked {
    feed: bool,
    offer: Option<Offer>,
}

/// Looks for an update now (the companion, as it opens, and its About page). A development build has none.
#[tauri::command]
pub async fn look_for_update(app: AppHandle) -> Looked {
    let offer = if cfg!(debug_assertions) { None } else { look(&app).await.ok().flatten() };
    Looked { feed: HAS_FEED, offer }
}

/// Where Cab Deck's releases are, for the player to look by hand while there's no feed to look at.
const RELEASES_URL: &str = "https://github.com/doolecg/cab-deck/releases";

/// Opens Cab Deck's releases page in the player's browser (only this one address: the page can't ask for another).
#[tauri::command]
pub fn open_releases() {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{HSTRING, w};
    // SAFETY: the strings live through the call; no window owns it, no file or directory is given.
    let result = unsafe { ShellExecuteW(None, w!("open"), &HSTRING::from(RELEASES_URL), None, None, SW_SHOWNORMAL) };
    // ShellExecute answers a value over 32 when it worked.
    if result.0 as isize <= 32 {
        log!("[update] the releases page couldn't be opened (code {})", result.0 as isize);
    }
}

/// Installs the update found: downloaded, its signature checked, then Windows' installer runs, and Cab Deck
/// quits for it (the installer starts it again). Only with the game closed: the plugin the game loaded is
/// the old Cab Deck's. Comes back only if it couldn't be installed.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    if cabdeck_setup::game::running() {
        return Err("gameRunning".into());
    }
    let update = app.state::<Updates>().0.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let update = update.ok_or("noUpdate")?;
    log!("[update] installing Cab Deck {}", update.version);
    let mut done = 0u64;
    let mut shown = None;
    let bytes = update
        .download(
            |chunk, total| {
                done += chunk as u64;
                // Told in whole percents, not for every chunk.
                let percent = total.map(|total| done * 100 / total.max(1));
                if percent != shown || total.is_none() {
                    shown = percent;
                    let _ = app.emit("update-progress", Progress { done, total });
                }
            },
            || {},
        )
        .await
        .map_err(|error| {
            log!("[update] couldn't download it: {error}");
            error.to_string()
        })?;
    update.install(bytes).map_err(|error| {
        log!("[update] couldn't install it: {error}");
        error.to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn without_a_feed_no_update_is_not_up_to_date() {
        // The companion says "up to date" only for `feed: true` with no offer.
        let json = serde_json::to_value(Looked { feed: false, offer: None }).unwrap();
        assert_eq!(json, serde_json::json!({ "feed": false, "offer": null }));
        const { assert!(!HAS_FEED, "this test describes the build without a feed") };
    }

    #[test]
    fn the_releases_page_is_the_forks() {
        assert_eq!(RELEASES_URL, "https://github.com/doolecg/cab-deck/releases");
    }
}

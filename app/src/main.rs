//! Cab Deck app: the companion window (Tauri) plus the in-cabin UI host on its own thread.

// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod customize;
mod maps;
mod setup;
mod update;
mod webview_guard;

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use setup::SetupStore;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewWindow};
use cabdeck_host::maps::SetUpGame;
use cabdeck_host::settings::{Settings, SettingsFile, SharedSettings};
use cabdeck_host::{
    AccountAction, AccountRequests, BrowserGone, Config, Content, OpenRequest, SCREEN_HEIGHT, SCREEN_WIDTH, Status,
};

struct Host {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

/// Requests from the companion window to open or close Cab Deck on the truck's screen (the cabin page owns
/// that state, which it also changes itself: its sidebar's truck button, its Cab Deck button, the interaction
/// key and W; the host reports it back in its status).
struct CabDeckOpen(Arc<OpenRequest>);

/// The companion's sign-ins and sign-outs (YouTube, Spotify, Apple Music), for the host.
struct Accounts(Arc<AccountRequests>);

/// The player's settings: kept on disk, applied live by the host thread, changed from the companion window.
struct SettingsStore {
    file: SettingsFile,
    shared: Arc<SharedSettings>,
}

/// The companion window starts hidden and shows once its page has drawn its first screen
/// (`companion_ready`), so it never shows blank while the page loads; after this long it shows anyway.
const SHOW_ANYWAY: Duration = Duration::from_secs(8);

/// How far the page's width may differ from the window's before it counts as zoomed (rounding, a scroll bar).
const ZOOM_TOLERANCE: f64 = 0.05;

/// The zoom the page is at if it's visibly not at 100%, else `None`. The window is `logical_width` wide in
/// layout pixels (900); the page's `innerWidth` is that divided by the zoom it shows at, so 450 means 200%
/// (WestPlay's #93: the whole UI at twice the size). `None` too for numbers that can't be right.
fn zoom_to_cancel(inner_width: f64, logical_width: f64) -> Option<f64> {
    if !(inner_width.is_finite() && logical_width.is_finite() && inner_width > 0.0 && logical_width > 0.0) {
        return None;
    }
    ((inner_width / logical_width - 1.0).abs() > ZOOM_TOLERANCE).then(|| logical_width / inner_width)
}

/// Checks the page's zoom once per start (the page says its width and the screen's pixel ratio), logging what it
/// saw: there is no reporter's machine to learn the cause from, so a wrong zoom is put right and written down.
fn correct_zoom(window: &WebviewWindow, inner_width: f64, dpr: Option<f64>) {
    static CHECKED: AtomicBool = AtomicBool::new(false);
    if CHECKED.swap(true, Ordering::Relaxed) {
        return;
    }
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return;
    };
    let logical = f64::from(size.width) / scale;
    let zoom = zoom_to_cancel(inner_width, logical);
    cabdeck_host::log!(
        "window: page {inner_width} wide, window {logical} wide ({} px at scale {scale}), page's pixel ratio {}: {}",
        size.width,
        dpr.map_or("unknown".into(), |dpr| dpr.to_string()),
        zoom.map_or("zoom as it should be".into(), |zoom| format!("zoomed to {zoom}, set back to 1"))
    );
    if zoom.is_some()
        && let Err(error) = window.set_zoom(1.0)
    {
        cabdeck_host::log!("window: couldn't set the zoom back: {error}");
    }
}

/// The companion's page has drawn its first screen: the window shows. It also says how wide it is
/// (`innerWidth`) and its pixel ratio (`dpr`), for the zoom check; a page that sends neither isn't checked.
#[tauri::command]
fn companion_ready(window: WebviewWindow, inner_width: Option<f64>, dpr: Option<f64>) {
    if let Some(inner_width) = inner_width {
        correct_zoom(&window, inner_width, dpr);
    }
    if !window.is_visible().unwrap_or(false) {
        cabdeck_host::startup::mark("app: window shown");
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Makes Windows Firewall's rule for phones on the home network (one Windows admin prompt), and removes the block
/// rules Windows made for this program. `false`: the player said no to the prompt. Run off the main thread, as it
/// waits for the player.
#[tauri::command]
async fn allow_phones_firewall() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(cabdeck_host::firewall::allow)
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

/// Whether the companion's window is the one in front. Windows' word: the page's own `document.hasFocus()` says
/// yes while the window comes up behind another.
#[tauri::command]
fn window_in_front(window: WebviewWindow) -> bool {
    window.hwnd().is_ok_and(|window| cabdeck_host::in_front(window.0 as isize))
}

/// The companion's page held its room still, or set it going again: for a log to tell what the room cost.
#[tauri::command]
fn room_held(held: bool) {
    cabdeck_host::log!("companion: {}", if held { "behind, its room held still" } else { "in front, its room going" });
}

#[tauri::command]
fn set_cabdeck_open(open: bool, request: State<CabDeckOpen>) {
    request.0.request(open);
}

/// Opens Google's sign-in for YouTube in a window on the desktop (the status then says when it's done).
#[tauri::command]
fn youtube_sign_in(accounts: State<Accounts>) {
    accounts.0.youtube.request(AccountAction::SignIn);
}

/// Signs YouTube out.
#[tauri::command]
fn youtube_sign_out(accounts: State<Accounts>) {
    accounts.0.youtube.request(AccountAction::SignOut);
}

/// Runs YouTube (hidden), so the status says whether it's signed in.
#[tauri::command]
fn youtube_check(accounts: State<Accounts>) {
    accounts.0.youtube.request(AccountAction::Check);
}

/// Opens Spotify's sign-in in a window on the desktop (the status then says when it's done).
#[tauri::command]
fn spotify_sign_in(accounts: State<Accounts>) {
    accounts.0.spotify.request(AccountAction::SignIn);
}

/// Signs Spotify out.
#[tauri::command]
fn spotify_sign_out(accounts: State<Accounts>) {
    accounts.0.spotify.request(AccountAction::SignOut);
}

/// Runs Spotify's web player (hidden), so the status says whether it's signed in.
#[tauri::command]
fn spotify_check(accounts: State<Accounts>) {
    accounts.0.spotify.request(AccountAction::Check);
}

/// Opens Apple's sign-in for Apple Music in a window on the desktop (the status then says when it's done).
#[tauri::command]
fn apple_music_sign_in(accounts: State<Accounts>) {
    accounts.0.apple_music.request(AccountAction::SignIn);
}

/// Signs Apple Music out.
#[tauri::command]
fn apple_music_sign_out(accounts: State<Accounts>) {
    accounts.0.apple_music.request(AccountAction::SignOut);
}

/// Runs Apple Music's web player (hidden), so the status says whether it's signed in.
#[tauri::command]
fn apple_music_check(accounts: State<Accounts>) {
    accounts.0.apple_music.request(AccountAction::Check);
}

/// Where this run's `app.log` is (the About page): Documents\CabDeck\logs, or Cab Deck's own data folder where
/// Documents refused it; `None` if it couldn't be made.
#[tauri::command]
fn app_log_place() -> Option<String> {
    cabdeck_host::log::place().map(|path| path.display().to_string())
}

/// A keyboard key's name for the player's keyboard, by its virtual-key code (the keybinds' labels); `None`
/// for a mouse button or a key without one.
#[tauri::command]
fn key_name(key: u32) -> Option<String> {
    cabdeck_host::settings::KeyCode::name(key)
}

#[tauri::command]
fn get_settings(store: State<SettingsStore>) -> Settings {
    store.shared.get()
}

/// Saves new settings and applies them. Values are corrected on the way in (see `cabdeck_host::settings`);
/// the settings as saved are returned and announced to every window (`settings-changed`).
#[tauri::command]
fn update_settings(settings: Settings, store: State<SettingsStore>, app: AppHandle) -> Result<Settings, String> {
    store.file.save(&settings).map_err(|e| format!("Couldn't save the settings: {e}"))?;
    store.shared.set(settings.clone());
    let _ = app.emit("settings-changed", &settings);
    Ok(settings)
}

fn main() {
    // Started as administrator only to copy the plugin into the game (setup asked for it): that, and done.
    let args: Vec<String> = std::env::args().collect();
    if let Some(code) = cabdeck_setup::plugin::run_as_administrator_copy(&args) {
        std::process::exit(code);
    }
    // Or only to make the firewall rule for phones (the PC window's button): that, and done.
    if let Some(code) = cabdeck_host::firewall::run_elevated(&args) {
        std::process::exit(code);
    }
    // One Cab Deck at a time: a second only says so (held until the app ends). Before the log starts: a second
    // making the log anew would empty the running one's.
    let Some(_instance) = cabdeck_host::Instance::claim() else {
        cabdeck_host::tell_already_running();
        return;
    };
    // An earlier Haulnav's folders (its settings, sign-ins, maps and logs) come over to Cab Deck's names before
    // anything writes to a folder of its own, and before the log starts: it writes in Documents, whose new folder
    // would then be there already.
    let moved = cabdeck_setup::migrate::run();
    cabdeck_host::log::init();
    cabdeck_host::log!("app: earlier folders: {moved:?}");
    remove_install_leftovers();
    cabdeck_host::startup::mark("app: started");
    let open_request = Arc::new(OpenRequest::default());
    let accounts = Arc::new(AccountRequests::default());
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Updates::default())
        .manage(CabDeckOpen(open_request.clone()))
        .manage(Accounts(accounts.clone()))
        .register_asynchronous_uri_scheme_protocol(maps::SCHEME, maps::serve)
        .register_asynchronous_uri_scheme_protocol(maps::CUSTOMIZE_SCHEME, maps::serve_customize)
        .invoke_handler(tauri::generate_handler![
            companion_ready,
            window_in_front,
            allow_phones_firewall,
            room_held,
            set_cabdeck_open,
            youtube_sign_in,
            youtube_sign_out,
            youtube_check,
            spotify_sign_in,
            spotify_sign_out,
            spotify_check,
            apple_music_sign_in,
            apple_music_sign_out,
            apple_music_check,
            app_log_place,
            customize::customize_list,
            customize::add_wallpapers,
            customize::add_icon_set,
            customize::remove_wallpaper,
            customize::remove_icon_set,
            update::update_offer,
            update::look_for_update,
            update::open_releases,
            update::install_update,
            get_settings,
            update_settings,
            key_name,
            setup::setup_state,
            setup::game_running,
            setup::prepare_maps_again,
            setup::choose_game_folder,
            setup::check_game,
            setup::install_into_game,
            setup::install_plugin_only,
            setup::finish_setup,
            setup::uninstall_from_game,
            setup::remove_data,
            setup::leave_pc
        ])
        .setup(move |app| {
            cabdeck_host::startup::mark("app: window set up");
            // A page that never says it's ready (it failed to load) still shows, rather than nothing at all.
            if let Some(window) = app.get_webview_window("main") {
                webview_guard::watch(&window);
                std::thread::spawn(move || {
                    std::thread::sleep(SHOW_ANYWAY);
                    if !window.is_visible().unwrap_or(true) {
                        cabdeck_host::startup::mark("app: window shown without its page ready");
                        let _ = window.show();
                    }
                });
            }
            let config_dir = app.path().app_config_dir()?;
            debug_assert!(config_dir.ends_with(cabdeck_setup::migrate::IDENTIFIER), "{config_dir:?}");
            debug_assert!(app.path().app_local_data_dir()?.ends_with(cabdeck_setup::migrate::IDENTIFIER));
            let file = SettingsFile::in_dir(&config_dir);
            let shared = Arc::new(SharedSettings::new(file.load()));
            let setup = SetupStore::load(&config_dir, app.handle());
            setup::watch_installed_mods(&setup);
            let customize = customize::Customize {
                dir: app.path().app_local_data_dir()?.join(cabdeck_host::customize::FOLDER),
                changed: Arc::default(),
            };
            let host = start_host(
                app.handle(),
                open_request.clone(),
                accounts.clone(),
                shared.clone(),
                setup.game(),
                Looks { config_dir: config_dir.clone(), customize_changed: customize.changed.clone() },
            )?;
            app.manage(customize);
            app.manage(SettingsStore { file, shared });
            app.manage(setup);
            app.manage(std::sync::Mutex::new(host));
            // Cab Deck has no update feed of its own yet: the one inherited pointed at WestPlay's releases, whose
            // builds would replace this one. No automatic looks until our own feed and signing key exist.
            let _ = update::watch;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the Cab Deck app");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            stop_host(app);
        }
    });
}

/// Stops the host, so its WebView2 shuts down cleanly with the app (it quitting, or an update's installer
/// about to replace it). Once: a stopped host has nothing left to stop.
fn stop_host(app: &AppHandle) {
    if let Some(host) = app.try_state::<std::sync::Mutex<Host>>() {
        let mut host = host.lock().unwrap_or_else(|e| e.into_inner());
        host.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = host.thread.take() {
            let _ = thread.join();
        }
    }
}

/// What the host needs for the screen's look: where the settings are kept (the cab changes its wallpaper
/// itself), and the count of changes to the player's wallpapers and icon sets.
struct Looks {
    config_dir: PathBuf,
    customize_changed: Arc<std::sync::atomic::AtomicU64>,
}

/// How a run of the host ended.
enum Ended {
    Stopped,
    BrowserGone,
    /// To draw the cab on another GPU (cabdeck_host::graphics).
    GpuChanged,
    Failed(String),
}

/// The host is started again after its browser fails at most this often within the window, after a pause.
const MAX_RESTARTS: usize = 5;
const RESTART_WINDOW: Duration = Duration::from_secs(60);
const RESTART_DELAY: Duration = Duration::from_secs(1);
/// How long WebView2's browsers are waited for to go before the host starts on another GPU.
const BROWSERS_GOING: Duration = Duration::from_secs(10);

fn start_host(
    app: &AppHandle,
    open_request: Arc<OpenRequest>,
    accounts: Arc<AccountRequests>,
    settings: Arc<SharedSettings>,
    game: Arc<SetUpGame>,
    looks: Looks,
) -> Result<Host, Box<dyn std::error::Error>> {
    let content = cabin_content(app);
    let data_dir = app.path().app_local_data_dir()?;
    let map_builder = setup::map_builder_file(app);
    let phone_root = Some(phone_root(app));
    cabdeck_host::log!(
        "maps: {}",
        map_builder
            .as_ref()
            .map_or("no map builder: built in Cab Deck itself".into(), |file| format!("built by {}", file.display()))
    );
    let stop = Arc::new(AtomicBool::new(false));

    let events = app.clone();
    let thread_stop = stop.clone();
    // The host runs on a thread of its own, started again (on a new thread) if WebView2's browser process
    // exits under it (cabdeck_host::BrowserGone): the cabin page comes back rather than staying blank. Not
    // endlessly: a browser failing again and again is reported instead.
    let thread = std::thread::Builder::new().name("cabdeck-host-supervisor".into()).spawn(move || {
        let mut restarts: Vec<Instant> = Vec::new();
        loop {
            let (content, data_dir) = (content.clone(), data_dir.clone());
            let (open_request, settings, stop) = (open_request.clone(), settings.clone(), thread_stop.clone());
            let (accounts, game, map_builder) = (accounts.clone(), game.clone(), map_builder.clone());
            let phone_root = phone_root.clone();
            let status_events = events.clone();
            let (settings_events, settings_dir) = (events.clone(), looks.config_dir.clone());
            let customize_changed = looks.customize_changed.clone();
            let run = std::thread::Builder::new().name("cabdeck-host".into()).spawn(move || {
                let config = Config {
                    width: SCREEN_WIDTH,
                    height: SCREEN_HEIGHT,
                    content,
                    data_dir,
                    open_request,
                    accounts,
                    settings,
                    game,
                    map_builder,
                    phone_root,
                    // This app is the truck's screen (a full fork of WestPlay, not an add-on beside it): the
                    // plugin draws it there and takes its input, and the phones get the same route and telemetry.
                    truck_screen: true,
                    on_status: Box::new(move |status| {
                        let _ = status_events.emit("host-status", status);
                    }),
                    // The cab's own Settings changed one (its wallpaper): kept, and the companion told.
                    on_settings: Box::new(move |settings| {
                        if let Err(error) = SettingsFile::in_dir(&settings_dir).save(settings) {
                            cabdeck_host::log!("[settings] couldn't save the cab's change: {error}");
                        }
                        let _ = settings_events.emit("settings-changed", settings);
                    }),
                    customize_changed,
                };
                match cabdeck_host::run(config, stop) {
                    Ok(()) => Ended::Stopped,
                    Err(e) if e.is::<BrowserGone>() => Ended::BrowserGone,
                    Err(e) if e.is::<cabdeck_host::graphics::GpuChanged>() => Ended::GpuChanged,
                    Err(e) => Ended::Failed(e.to_string()),
                }
            });
            let ended = match run.map(|thread| thread.join()) {
                Ok(Ok(ended)) => ended,
                Ok(Err(_)) => Ended::Failed("it crashed".into()),
                Err(e) => Ended::Failed(e.to_string()),
            };
            let error = match ended {
                Ended::Stopped => return,
                Ended::BrowserGone | Ended::GpuChanged if thread_stop.load(Ordering::Relaxed) => return,
                // Started again on the other GPU once the browsers have gone (one still running would refuse
                // the new arguments). Not counted as a failure.
                Ended::GpuChanged => {
                    cabdeck_host::wait_for_browsers(BROWSERS_GOING);
                    continue;
                }
                Ended::BrowserGone => {
                    let now = Instant::now();
                    restarts.retain(|&at| now.duration_since(at) < RESTART_WINDOW);
                    restarts.push(now);
                    if restarts.len() <= MAX_RESTARTS {
                        std::thread::sleep(RESTART_DELAY);
                        continue;
                    }
                    BrowserGone.to_string()
                }
                Ended::Failed(error) => error,
            };
            // In the log too: shown only, a player's said nothing of it (2026-11-11).
            cabdeck_host::log!("Cab Deck engine stopped: {error}");
            let status = Status { error: Some(format!("Cab Deck engine stopped: {error}")), ..Default::default() };
            let _ = events.emit("host-status", &status);
            return;
        }
    })?;
    Ok(Host { stop, thread: Some(thread) })
}

/// The cabin page: from the Vite dev server while developing, from the bundled UI otherwise.
fn cabin_content(app: &AppHandle) -> Content {
    if cfg!(debug_assertions)
        && let Some(dev_url) = &app.config().build.dev_url
    {
        return Content::Url(format!("{}cabin.html", dev_url.as_str()));
    }
    Content::Folder { root: bundled_ui(app), page: "cabin.html".into() }
}

/// The UI build as a release has it: the bundled `ui` resource folder, or (an unbundled `cargo build --release`)
/// the build next to the sources.
fn bundled_ui(app: &AppHandle) -> PathBuf {
    let bundled =
        app.path().resource_dir().map(|dir| dir.join("ui")).ok().filter(|dir| dir.join("cabin.html").exists());
    bundled.unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ui/dist"))
}

/// The phone GPS's page (phone.rs): the same folder as the cabin's in a release; in a development build the
/// sources' `ui/dist`, which may not be built (the phones then get the test page).
fn phone_root(app: &AppHandle) -> PathBuf {
    if cfg!(debug_assertions) {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../ui/dist")
    } else {
        bundled_ui(app)
    }
}

/// Whether a file name is one setup moved aside while a process held the file (`cabdeck.exe.old`,
/// `cabdeck.exe.old-123456`; `app/installer/hooks.nsh`, WestPlay's #86). Only a program's name followed by `.old`
/// or `.old-<digits>`: never the program itself, and never a longer word that happens to contain `.old`.
fn is_install_leftover(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let Some((program, tail)) = name.rsplit_once(".old") else {
        return false;
    };
    let counted = tail.strip_prefix('-').is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    (tail.is_empty() || counted) && program.ends_with(".exe")
}

/// Deletes the files setup moved aside (`is_install_leftover`) from beside the running program. Setup moves a
/// held program file aside rather than fail, and can't always delete it then (it is still loaded); the next start
/// can. Best effort: a file still held stays for the start after, and nothing here stops the app.
fn remove_install_leftovers() {
    let Some(dir) = std::env::current_exe().ok().and_then(|exe| exe.parent().map(PathBuf::from)) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !is_install_leftover(&name) {
            continue;
        }
        match std::fs::remove_file(entry.path()) {
            Ok(()) => cabdeck_host::log!("install: removed the old file {name}"),
            Err(error) => cabdeck_host::log!("install: couldn't remove the old file {name}: {error}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_files_setup_moved_aside() {
        assert!(is_install_leftover("cabdeck.exe.old"));
        assert!(is_install_leftover("cabdeck.exe.old-123456"));
        assert!(is_install_leftover("cabdeck-maps.exe.old"));
        // Haulnav's programs, moved aside by an update from before the rename.
        assert!(is_install_leftover("haulnav.exe.old") && is_install_leftover("haulnav-maps.exe.old-9"));
        assert!(is_install_leftover("Haulnav-Probe.EXE.OLD-7"));
    }

    #[test]
    fn a_page_at_its_windows_width_is_not_zoomed() {
        assert_eq!(zoom_to_cancel(900.0, 900.0), None);
        // Within the tolerance: a scroll bar, rounding.
        assert_eq!(zoom_to_cancel(880.0, 900.0), None);
        assert_eq!(zoom_to_cancel(915.0, 900.0), None);
    }

    #[test]
    fn a_zoomed_page_says_what_it_is_zoomed_to() {
        assert_eq!(zoom_to_cancel(450.0, 900.0), Some(2.0));
        assert_eq!(zoom_to_cancel(1800.0, 900.0), Some(0.5));
    }

    #[test]
    fn numbers_that_cant_be_right_are_not_acted_on() {
        for (inner, logical) in [(0.0, 900.0), (-1.0, 900.0), (900.0, 0.0), (f64::NAN, 900.0), (900.0, f64::INFINITY)] {
            assert_eq!(zoom_to_cancel(inner, logical), None);
        }
    }

    #[test]
    fn leaves_everything_else() {
        assert!(!is_install_leftover("cabdeck.exe"));
        assert!(!is_install_leftover("cabdeck.dll"));
        assert!(!is_install_leftover("cabdeck.exe.old-"));
        assert!(!is_install_leftover("cabdeck.exe.old-abc"));
        assert!(!is_install_leftover("cabdeck.exe.older"));
        assert!(!is_install_leftover("notes.old"));
        assert!(!is_install_leftover(".old"));
    }
}

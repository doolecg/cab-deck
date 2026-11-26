//! Keeps the PC window's page alive when WebView2 ends its process.
//!
//! WebView2/Edge 158 and newer end the page's process (STATUS_BREAKPOINT) in some setups (reports on WestPlay
//! #108 #107 #97 #46: the window dies, or the page shows a page error at setup's step 4). Nothing handled that
//! event, so nothing was logged and the window stayed blank. This logs what failed and why, reloads the page
//! when its own process went, and gives up with a message pointing at the log after too many in a short time.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use haulnav_host::log;
use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE, COREWEBVIEW2_PROCESS_FAILED_REASON,
    ICoreWebView2ProcessFailedEventArgs, ICoreWebView2ProcessFailedEventArgs2,
};
use webview2_com::ProcessFailedEventHandler;
use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW};
use windows::core::{Interface, w};

/// How many times the page is reloaded within [`WINDOW`] before giving up.
const MAX_RELOADS: usize = 3;
/// How long a reload counts towards [`MAX_RELOADS`].
const WINDOW: Duration = Duration::from_secs(5 * 60);

/// What to do about a failed page process.
#[derive(Debug, PartialEq, Eq)]
enum Action {
    /// Load the page again.
    Reload,
    /// Reloading keeps failing: say so, and stop.
    GiveUp,
}

/// Which reloads happened lately, to stop a page that crashes as soon as it loads from looping.
#[derive(Default)]
struct ReloadBudget {
    recent: VecDeque<Instant>,
}

impl ReloadBudget {
    /// What to do about a failure at `now`; a reload is counted.
    fn on_failure(&mut self, now: Instant) -> Action {
        while self.recent.front().is_some_and(|&then| now.saturating_duration_since(then) >= WINDOW) {
            self.recent.pop_front();
        }
        if self.recent.len() >= MAX_RELOADS {
            return Action::GiveUp;
        }
        self.recent.push_back(now);
        Action::Reload
    }
}

/// Whether the failure took the page's own process (the ones a reload fixes); WebView2 restarts its others.
fn is_render_failure(kind: COREWEBVIEW2_PROCESS_FAILED_KIND) -> bool {
    kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
        || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE
}

/// Logs and answers WebView2 process failures of the window's page.
pub fn watch(window: &WebviewWindow) {
    let result = window.with_webview(|platform| {
        let mut budget = ReloadBudget::default();
        let handler = ProcessFailedEventHandler::create(Box::new(move |webview, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            // SAFETY: `args` is the event's, alive through the callback; `kind` is a local it writes.
            unsafe { args.ProcessFailedKind(&mut kind)? };
            let (code, reason) = details(&args);
            log!("app: the PC window's WebView2 process failed (kind {}, exit code {code:#x}, reason {reason})", kind.0);
            if !is_render_failure(kind) {
                return Ok(());
            }
            match budget.on_failure(Instant::now()) {
                Action::Reload => {
                    log!("app: reloading the PC window's page");
                    if let Some(webview) = webview {
                        // SAFETY: the WebView is the event's own, alive through the callback.
                        unsafe { webview.Reload()? };
                    }
                }
                Action::GiveUp => {
                    log!("app: the PC window's page keeps failing; not reloading it again");
                    // A message box blocks until it's closed: not on the thread that runs WebView2.
                    std::thread::spawn(|| {
                        // SAFETY: a message box with static strings, no owner window.
                        unsafe {
                            MessageBoxW(
                                None,
                                w!("Cab Deck's window keeps failing. Close Cab Deck and start it again. If it happens again, the log file in your Documents\\Cab Deck folder says why."),
                                w!("Cab Deck"),
                                MB_OK | MB_ICONERROR,
                            );
                        }
                    });
                }
            }
            Ok(())
        }));
        // SAFETY: the controller is the window's, alive here; the handler and the token are locals for the
        // call, WebView2 keeps its own reference to the handler.
        let added = unsafe {
            let mut token = 0;
            platform.controller().CoreWebView2().and_then(|webview| webview.add_ProcessFailed(&handler, &mut token))
        };
        if let Err(e) = added {
            log!("app: couldn't watch the PC window's WebView2 process: {e}");
        }
    });
    if let Err(e) = result {
        log!("app: couldn't reach the PC window's WebView2: {e}");
    }
}

/// The exit code and the reason of a failure (0 and -1 when this WebView2 can't say).
fn details(args: &ICoreWebView2ProcessFailedEventArgs) -> (i32, i32) {
    let Ok(args) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() else { return (0, -1) };
    let (mut code, mut reason) = (0, COREWEBVIEW2_PROCESS_FAILED_REASON::default());
    // SAFETY: `args` is the event's, alive through the callback; `code` and `reason` are locals it writes.
    unsafe {
        let _ = args.ExitCode(&mut code);
        let _ = args.Reason(&mut reason);
    }
    (code, reason.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reloads_three_times_then_gives_up() {
        let start = Instant::now();
        let mut budget = ReloadBudget::default();
        for i in 0..MAX_RELOADS as u64 {
            assert_eq!(budget.on_failure(start + Duration::from_secs(i)), Action::Reload);
        }
        assert_eq!(budget.on_failure(start + Duration::from_secs(10)), Action::GiveUp);
    }

    #[test]
    fn old_reloads_no_longer_count() {
        let start = Instant::now();
        let mut budget = ReloadBudget::default();
        for _ in 0..MAX_RELOADS {
            budget.on_failure(start);
        }
        assert_eq!(budget.on_failure(start + WINDOW), Action::Reload);
    }

    #[test]
    fn only_the_page_process_is_reloaded() {
        assert!(is_render_failure(COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED));
        assert!(!is_render_failure(COREWEBVIEW2_PROCESS_FAILED_KIND::default()));
    }
}

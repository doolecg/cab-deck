//! Counts how often the cabin page's process fails, to turn its animations off when it keeps doing so.
//!
//! WebView2/Edge 158 and newer end the page's process (STATUS_BREAKPOINT) when a View Transition starts in some
//! setups, and reloading the page only starts the same animation again: a loop. The second failure within
//! [`WINDOW`] means the animations are the likely cause, so the page is told to stop using them.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

/// How long a failure counts towards the next one.
const WINDOW: Duration = Duration::from_secs(10 * 60);

/// How many times a page is reloaded within [`RELOAD_WINDOW`] before giving up.
const MAX_RELOADS: usize = 3;
/// How long a reload counts towards [`MAX_RELOADS`].
const RELOAD_WINDOW: Duration = Duration::from_secs(5 * 60);

/// What to do about a failed page process.
#[derive(Debug, PartialEq, Eq)]
pub enum Action {
    /// Load the page again.
    Reload,
    /// Reloading keeps failing: say so, and stop. (Once: the failures after it are [`Action::Stopped`].)
    GiveUp,
    /// Already given up, and said so: nothing more to do or say.
    Stopped,
}

/// Which reloads happened lately, to stop a page that crashes as soon as it loads from looping (the cab's page here,
/// the PC window's in the app).
#[derive(Default)]
pub struct ReloadBudget {
    recent: VecDeque<Instant>,
    gave_up: bool,
}

impl ReloadBudget {
    /// What to do about a failure at `now`; a reload is counted. Past the budget the answer is [`Action::GiveUp`]
    /// the first time and [`Action::Stopped`] after, until the failures stop for a [`RELOAD_WINDOW`].
    pub fn on_failure(&mut self, now: Instant) -> Action {
        while self.recent.front().is_some_and(|&then| now.saturating_duration_since(then) >= RELOAD_WINDOW) {
            self.recent.pop_front();
        }
        if self.recent.len() >= MAX_RELOADS {
            return if std::mem::replace(&mut self.gave_up, true) { Action::Stopped } else { Action::GiveUp };
        }
        self.gave_up = false;
        self.recent.push_back(now);
        Action::Reload
    }
}

/// The page's recent process failures.
#[derive(Debug, Default)]
pub struct CrashGuard {
    /// When the failures within the window happened.
    recent: Vec<Instant>,
    /// Whether the page was told to stop animating (kept for as long as the host runs).
    no_transitions: bool,
}

impl CrashGuard {
    /// Notes a failure at `now`; returns how many there were within the window, this one included.
    pub fn failed(&mut self, now: Instant) -> usize {
        self.recent.retain(|&then| now.saturating_duration_since(then) < WINDOW);
        self.recent.push(now);
        if self.recent.len() >= 2 {
            self.no_transitions = true;
        }
        self.recent.len()
    }

    /// Whether the page should run without animations: a second failure happened within the window.
    pub fn no_transitions(&self) -> bool {
        self.no_transitions
    }
}

/// `{"type":"noTransitions"}`: the page stops using View Transitions (ui/src/shared/host.ts).
pub fn message() -> String {
    serde_json::json!({ "type": "noTransitions" }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_failure_within_ten_minutes_turns_animations_off() {
        let start = Instant::now();
        let mut guard = CrashGuard::default();
        assert_eq!(guard.failed(start), 1);
        assert!(!guard.no_transitions());
        assert_eq!(guard.failed(start + Duration::from_secs(120)), 2);
        assert!(guard.no_transitions());
    }

    #[test]
    fn failures_far_apart_do_not_add_up() {
        let start = Instant::now();
        let mut guard = CrashGuard::default();
        guard.failed(start);
        assert_eq!(guard.failed(start + WINDOW + Duration::from_secs(1)), 1);
        assert!(!guard.no_transitions());
    }

    #[test]
    fn reloads_three_times_then_gives_up_once() {
        let start = Instant::now();
        let mut budget = ReloadBudget::default();
        for i in 0..MAX_RELOADS as u64 {
            assert_eq!(budget.on_failure(start + Duration::from_secs(i)), Action::Reload);
        }
        assert_eq!(budget.on_failure(start + Duration::from_secs(10)), Action::GiveUp);
        // Said once: the same failures after it are quiet.
        assert_eq!(budget.on_failure(start + Duration::from_secs(11)), Action::Stopped);
        assert_eq!(budget.on_failure(start + Duration::from_secs(12)), Action::Stopped);
    }

    #[test]
    fn old_reloads_no_longer_count() {
        let start = Instant::now();
        let mut budget = ReloadBudget::default();
        for _ in 0..MAX_RELOADS {
            budget.on_failure(start);
        }
        assert_eq!(budget.on_failure(start + RELOAD_WINDOW), Action::Reload);
        // And a page that recovered may give up again, and say so again, later.
        for _ in 1..MAX_RELOADS {
            budget.on_failure(start + RELOAD_WINDOW);
        }
        assert_eq!(budget.on_failure(start + RELOAD_WINDOW), Action::GiveUp);
        assert_eq!(budget.on_failure(start + RELOAD_WINDOW * 3), Action::Reload);
    }

    #[test]
    fn the_message_names_its_type() {
        assert_eq!(message(), r#"{"type":"noTransitions"}"#);
    }
}

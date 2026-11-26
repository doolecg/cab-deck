//! Counts how often the cabin page's process fails, to turn its animations off when it keeps doing so.
//!
//! WebView2/Edge 158 and newer end the page's process (STATUS_BREAKPOINT) when a View Transition starts in some
//! setups, and reloading the page only starts the same animation again: a loop. The second failure within
//! [`WINDOW`] means the animations are the likely cause, so the page is told to stop using them.

use std::time::{Duration, Instant};

/// How long a failure counts towards the next one.
const WINDOW: Duration = Duration::from_secs(10 * 60);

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
    fn the_message_names_its_type() {
        assert_eq!(message(), r#"{"type":"noTransitions"}"#);
    }
}

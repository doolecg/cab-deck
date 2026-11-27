//! The music from the phone (`POST /media`, phone.rs): play or pause, the next song, the one before. The phone asks; the
//! host does what a key bound to the same action does (lib.rs posts the cab's page the `keybind` message for it), so the
//! page's own keybind code (ui/src/cabin/apps/keybinds.ts: the player playing here, else the one that last played) is the
//! only code that touches a player. Nothing waits for an answer: the music's state comes back on its own, as `nowPlaying`
//! ([`now_playing_message`]), which the cab's page tells the host and the host passes on to the phones.
//!
//! A few a second at most, and no queue to speak of: a phone that sends more than a hand can tap is not owed them.

use std::collections::VecDeque;
use std::time::{Duration, Instant};

use crate::phone_route::Refused;

/// What the phone asks of the music.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaAction {
    PlayPause,
    Next,
    Previous,
}

/// At most this many in ten seconds (a hand skipping songs is faster than a person means).
const MOST_PER_WINDOW: usize = 20;
const WINDOW: Duration = Duration::from_secs(10);
/// Asked for and not yet taken by the host's loop (it takes them every pass): more than this are dropped.
const MOST_PENDING: usize = 8;

/// `{"action":"playPause"|"next"|"previous"}` and nothing else.
pub fn parse_request(body: &[u8]) -> Option<MediaAction> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Body {
        action: MediaAction,
    }
    serde_json::from_slice::<Body>(body).ok().map(|body| body.action)
}

/// The phones' music requests: when the last few were asked, and those the host has yet to carry out.
#[derive(Default)]
pub struct PhoneMedia {
    asked: VecDeque<Instant>,
    pending: VecDeque<MediaAction>,
}

impl PhoneMedia {
    /// Takes a request, unless too many came lately.
    pub fn ask(&mut self, action: MediaAction, now: Instant) -> Result<(), Refused> {
        self.asked.retain(|at| now.saturating_duration_since(*at) < WINDOW);
        if self.asked.len() >= MOST_PER_WINDOW || self.pending.len() >= MOST_PENDING {
            return Err(Refused::TooMany);
        }
        self.asked.push_back(now);
        self.pending.push_back(action);
        Ok(())
    }

    /// What the host does now, in the order asked.
    pub fn take(&mut self) -> Vec<MediaAction> {
        self.pending.drain(..).collect()
    }
}

/// The players Now Playing can show, as the cab's page names them (ui/src/cabin/dashboard/nowPlaying.ts).
const SOURCES: [&str; 6] = ["video", "spotify", "appleMusic", "youtubeMusic", "player", "radio"];
/// A title or an artist is cut to this many characters: the phone's row has room for little, and the page is not trusted
/// with more.
const MOST_CHARS: usize = 120;

fn clipped(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).take(MOST_CHARS).collect()
}

/// `{"type":"nowPlaying","source":"spotify","title":"…","artist":"…","playing":true}` for the phones, from what the cab's
/// page said it shows (`source` `None`: nothing). Only the player's name from the list, the title and the artist (cut,
/// no control characters) and whether it plays: never the account, a cover or an address. `None` for a source that
/// isn't one of the cab's.
pub fn now_playing_message(source: Option<&str>, title: &str, artist: &str, playing: bool) -> Option<String> {
    let source = match source {
        None => None,
        Some(name) => Some(*SOURCES.iter().find(|known| **known == name)?),
    };
    let message = match source {
        Some(source) => serde_json::json!({
            "type": "nowPlaying",
            "source": source,
            "title": clipped(title),
            "artist": clipped(artist),
            "playing": playing,
        }),
        None => {
            serde_json::json!({ "type": "nowPlaying", "source": null, "title": "", "artist": "", "playing": false })
        }
    };
    Some(message.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_three_actions_and_nothing_else() {
        assert_eq!(parse_request(br#"{"action":"playPause"}"#), Some(MediaAction::PlayPause));
        assert_eq!(parse_request(br#"{"action":"next"}"#), Some(MediaAction::Next));
        assert_eq!(parse_request(br#"{"action":"previous"}"#), Some(MediaAction::Previous));
        for bad in [
            r#"{"action":"volumeUp"}"#,
            r#"{"action":"PlayPause"}"#,
            r#"{"action":"next","by":2}"#,
            r#"{"action":"next","action":"next"}"#,
            r#"{}"#,
            r#"[]"#,
            r#"next"#,
            "",
        ] {
            assert_eq!(parse_request(bad.as_bytes()), None, "{bad}");
        }
    }

    #[test]
    fn is_limited_to_a_few_a_window_and_a_short_queue() {
        let mut media = PhoneMedia::default();
        let start = Instant::now();
        for _ in 0..MOST_PENDING {
            assert_eq!(media.ask(MediaAction::Next, start), Ok(()));
        }
        // Not yet taken: no more queue.
        assert_eq!(media.ask(MediaAction::Next, start), Err(Refused::TooMany));
        assert_eq!(media.take(), vec![MediaAction::Next; MOST_PENDING]);
        assert!(media.take().is_empty());
        for _ in MOST_PENDING..MOST_PER_WINDOW {
            assert_eq!(media.ask(MediaAction::PlayPause, start), Ok(()));
            media.take();
        }
        assert_eq!(media.ask(MediaAction::Previous, start), Err(Refused::TooMany));
        // The window passes.
        assert_eq!(media.ask(MediaAction::Previous, start + WINDOW), Ok(()));
        assert_eq!(media.take(), vec![MediaAction::Previous]);
    }

    #[test]
    fn now_playing_says_only_the_short_list_of_things() {
        let message = now_playing_message(Some("spotify"), "A\u{0}B", &"x".repeat(500), true).unwrap();
        let value: serde_json::Value = serde_json::from_str(&message).unwrap();
        assert_eq!(value["type"], "nowPlaying");
        assert_eq!(value["source"], "spotify");
        assert_eq!(value["title"], "AB");
        assert_eq!(value["artist"].as_str().unwrap().chars().count(), MOST_CHARS);
        assert_eq!(value["playing"], true);
        assert_eq!(value.as_object().unwrap().len(), 5);
        let none: serde_json::Value =
            serde_json::from_str(&now_playing_message(None, "x", "y", true).unwrap()).unwrap();
        assert_eq!(none["source"], serde_json::Value::Null);
        assert_eq!(none["playing"], false);
        assert_eq!(now_playing_message(Some("evil"), "", "", false), None);
    }
}

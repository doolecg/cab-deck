//! A record of everything the game's configuration and gameplay events carry, attribute by attribute, written to
//! `Documents\CabDeck\logs\game-data.txt`. The SDK's headers (1.15) name no passenger or bus-stop data, but newer
//! games send attributes the headers don't list (a coach job's among them): this file shows what they are, so the
//! phone can be taught to read the real ones. Events are rare (a job taken, a truck changed, a delivery), so the
//! file stays small; it's capped all the same.

use std::ffi::CStr;
use std::fmt::Write as _;
use std::sync::Mutex;

use crate::scs::{ConfigurationEvent, ScsValue};

/// What the file holds so far this session.
static RECORD: Mutex<String> = Mutex::new(String::new());

/// The most the file holds; events past it are counted, not written.
const MAX_BYTES: usize = 512 * 1024;

/// Adds an event's attributes to the record and has the file rewritten.
///
/// # Safety
/// `event` is the game's, alive through the call (an event's `info`): a configuration event, or a gameplay event
/// (the same layout: an id and attributes ending in a null name).
pub unsafe fn record(kind: &str, event: &ConfigurationEvent, game_time: u32) {
    let mut text = String::new();
    // SAFETY: the SDK's strings, nul-terminated and alive through the call; the id checked for none first.
    unsafe {
        let id = if event.id.is_null() { "?".into() } else { CStr::from_ptr(event.id).to_string_lossy() };
        let _ = writeln!(text, "== {kind} \"{id}\" (game minute {game_time})");
        let mut count = 0;
        for attribute in event.attributes() {
            let name = CStr::from_ptr(attribute.name).to_string_lossy();
            let index = if attribute.index == crate::scs::SCS_U32_NIL {
                String::new()
            } else {
                format!("[{}]", attribute.index)
            };
            let _ = writeln!(text, "  {name}{index} = {}", describe(&attribute.value));
            count += 1;
        }
        if count == 0 {
            let _ = writeln!(text, "  (no attributes)");
        }
    }
    let mut record = RECORD.lock().unwrap_or_else(|e| e.into_inner());
    if record.len() + text.len() > MAX_BYTES {
        if !record.ends_with("(full)\n") {
            record.push_str("(full)\n");
        }
        return;
    }
    record.push_str(&text);
    record.push('\n');
    let snapshot = record.clone();
    drop(record);
    crate::log::write_file_later("game-data.txt", move || snapshot);
}

/// A value as text, by its type (the SDK's `SCS_VALUE_TYPE_*`).
fn describe(value: &ScsValue) -> String {
    match value.value_type {
        1 => value.bool().to_string(),
        2 => value.s32().to_string(),
        3 => value.u32().to_string(),
        4 => value.u64().to_string(),
        5 => format!("{:.3}", value.float()),
        6 => format!("{:.3}", f64::from_bits(value.u64())),
        7 => format!("{:?}", value.fvector().unwrap_or_default()),
        8 | 11 => {
            let p = value.dplacement();
            format!("({:.1}, {:.1}, {:.1})", p.x, p.y, p.z)
        }
        9 => {
            let p = value.fplacement();
            format!("heading {:.3}, pitch {:.3}, roll {:.3}", p.x, p.y, p.z)
        }
        10 => {
            let p = value.fplacement();
            format!("({:.1}, {:.1}, {:.1}) heading {:.3}", p.x, p.y, p.z, p.heading)
        }
        12 => format!("{:?}", value.string().unwrap_or_default()),
        13 => (value.u64() as i64).to_string(),
        other => format!("(type {other})"),
    }
}

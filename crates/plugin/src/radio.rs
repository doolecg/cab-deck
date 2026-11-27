//! The game's own radio, for Cab Deck's Now Playing: what the game plays through it (a live stream, its music
//! player's song, an offline station's track) and what a stream says of itself (its station name, its song).
//!
//! The SDK says nothing of the radio, and no file the game writes does either (`config.cfg` has only its volume and
//! mode). The game plays it with FMOD (`fmod.dll`, beside the game): a stream opened with FMOD's C++
//! `System::createStream` (or `createSound` with `FMOD_CREATESTREAM`), started with `System::playSound`, let go with
//! `Sound::release`, all four imported by the game. They're hooked here: each stream opened is noted with its name
//! (a live stream's address, a file's path), the one played becomes the radio's, and it stops being the radio's as
//! it's released (the radio off, another station). For the song, FMOD reads a live stream's ICY tags itself
//! (`icy-name`, and `StreamTitle` as ARTIST and TITLE); the game never asks for them (it imports no `getTag`), so
//! asking for them here, by index, takes nothing from it. They're asked for at the end of a frame, on the game's
//! main thread, every [`TAGS_EVERY`].
//!
//! Detours only note pointers and names: nothing of FMOD's is called from them. A sound released is forgotten under
//! the same lock its tags are read under, so a sound is never read once the game has let it go.

use std::ffi::{CStr, c_char, c_void};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use cabdeck_shared::{FixedStr, GameRadio};
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
use windows::core::{PCSTR, s, w};

use crate::hooks::{guarded, hook};
use crate::{bridge, log};

/// FMOD's mode bits that matter here (fmod_common.h).
const FMOD_CREATESTREAM: u32 = 0x0000_0080;
const FMOD_OPENUSER: u32 = 0x0000_0008;
const FMOD_OPENMEMORY: u32 = 0x0000_0800;
const FMOD_OPENMEMORY_POINT: u32 = 0x1000_0000;
const FMOD_UNICODE: u32 = 0x0100_0000;
/// `FMOD_TAGDATATYPE`'s strings.
const TAG_STRING: i32 = 3;
const TAG_STRING_UTF16: i32 = 4;
const TAG_STRING_UTF16BE: i32 = 5;
const TAG_STRING_UTF8: i32 = 6;

/// How often a playing stream's tags are read.
const TAGS_EVERY: Duration = Duration::from_secs(2);
/// The most of a stream's tags looked at (a stream adds one as its song changes; FMOD keeps the latest).
const MOST_TAGS: i32 = 64;
/// The most streams kept noted, opened but not yet played or released (the game opens one at a time).
const MOST_OPENED: usize = 16;
/// The longest name read from the game (a stream's address, a path), in bytes or UTF-16 units.
const MOST_NAME: usize = 1024;

/// FMOD's `FMOD_TAG` (fmod_common.h, FMOD 2).
#[repr(C)]
struct FmodTag {
    kind: i32,
    datatype: i32,
    name: *const c_char,
    data: *const c_void,
    datalen: u32,
    updated: i32,
}

type CreateFn = unsafe extern "system" fn(*mut c_void, *const c_char, u32, *mut c_void, *mut *mut c_void) -> i32;
type PlaySoundFn = unsafe extern "system" fn(*mut c_void, *mut c_void, *mut c_void, bool, *mut *mut c_void) -> i32;
type ReleaseFn = unsafe extern "system" fn(*mut c_void) -> i32;
type GetNumTagsFn = unsafe extern "system" fn(*mut c_void, *mut i32, *mut i32) -> i32;
type GetTagFn = unsafe extern "system" fn(*mut c_void, *const c_char, i32, *mut FmodTag) -> i32;

static ORIG_CREATE_SOUND: AtomicUsize = AtomicUsize::new(0);
static ORIG_CREATE_STREAM: AtomicUsize = AtomicUsize::new(0);
static ORIG_PLAY_SOUND: AtomicUsize = AtomicUsize::new(0);
static ORIG_RELEASE: AtomicUsize = AtomicUsize::new(0);
static GET_NUM_TAGS: AtomicUsize = AtomicUsize::new(0);
static GET_TAG: AtomicUsize = AtomicUsize::new(0);

/// What's known of the radio: the streams opened and their names, the one playing, and what's published.
struct Radio {
    opened: Vec<(usize, String)>,
    /// The sound playing as the radio, `None` with none.
    playing: Option<usize>,
    published: GameRadio,
    tags_read: Option<Instant>,
}

static RADIO: Mutex<Radio> =
    Mutex::new(Radio { opened: Vec::new(), playing: None, published: GameRadio::EMPTY, tags_read: None });

/// Hooks FMOD's stream functions, if the game has FMOD loaded (else the radio just isn't known).
///
/// # Safety
/// In the game's process, before the hooks are switched on ([`crate::hooks::enable_all`]).
pub unsafe fn install() -> Result<(), String> {
    // SAFETY: fmod.dll's own exports (the game's imports), hooked with detours of their signatures (below: the C++
    // methods take `this` first, as x64's one calling convention passes it).
    unsafe {
        let fmod = GetModuleHandleW(w!("fmod.dll")).map_err(|e| format!("fmod.dll not loaded: {e}"))?;
        let find = |name: PCSTR, what: &str| {
            GetProcAddress(fmod, name).map(|f| f as usize).ok_or_else(|| format!("{what} not found in fmod.dll"))
        };
        GET_NUM_TAGS.store(find(s!("FMOD5_Sound_GetNumTags"), "Sound_GetNumTags")?, Ordering::Release);
        GET_TAG.store(find(s!("FMOD5_Sound_GetTag"), "Sound_GetTag")?, Ordering::Release);
        let functions: [(PCSTR, *mut c_void, &AtomicUsize, &str); 4] = [
            (
                s!("?createSound@System@FMOD@@QEAA?AW4FMOD_RESULT@@PEBDIPEAUFMOD_CREATESOUNDEXINFO@@PEAPEAVSound@2@@Z"),
                create_sound as *mut c_void,
                &ORIG_CREATE_SOUND,
                "FMOD::System::createSound",
            ),
            (
                s!(
                    "?createStream@System@FMOD@@QEAA?AW4FMOD_RESULT@@PEBDIPEAUFMOD_CREATESOUNDEXINFO@@PEAPEAVSound@2@@Z"
                ),
                create_stream as *mut c_void,
                &ORIG_CREATE_STREAM,
                "FMOD::System::createStream",
            ),
            (
                s!("?playSound@System@FMOD@@QEAA?AW4FMOD_RESULT@@PEAVSound@2@PEAVChannelGroup@2@_NPEAPEAVChannel@2@@Z"),
                play_sound as *mut c_void,
                &ORIG_PLAY_SOUND,
                "FMOD::System::playSound",
            ),
            (
                s!("?release@Sound@FMOD@@QEAA?AW4FMOD_RESULT@@XZ"),
                release as *mut c_void,
                &ORIG_RELEASE,
                "FMOD::Sound::release",
            ),
        ];
        for (export, detour, original, name) in functions {
            hook(find(export, name)?, detour, original, name)?;
        }
        Ok(())
    }
}

/// # Safety
/// Called in place of `System::createSound`, with its arguments.
unsafe extern "system" fn create_sound(
    system: *mut c_void,
    name: *const c_char,
    mode: u32,
    info: *mut c_void,
    sound: *mut *mut c_void,
) -> i32 {
    // SAFETY: the original function (stored before the hooks were switched on), with the caller's arguments.
    unsafe {
        let original: CreateFn = std::mem::transmute(ORIG_CREATE_SOUND.load(Ordering::Acquire));
        let result = original(system, name, mode, info, sound);
        if mode & FMOD_CREATESTREAM != 0 {
            opened(result, name, mode, sound);
        }
        result
    }
}

/// # Safety
/// Called in place of `System::createStream`, with its arguments.
unsafe extern "system" fn create_stream(
    system: *mut c_void,
    name: *const c_char,
    mode: u32,
    info: *mut c_void,
    sound: *mut *mut c_void,
) -> i32 {
    // SAFETY: as `create_sound`.
    unsafe {
        let original: CreateFn = std::mem::transmute(ORIG_CREATE_STREAM.load(Ordering::Acquire));
        let result = original(system, name, mode, info, sound);
        opened(result, name, mode, sound);
        result
    }
}

/// Notes a stream the game opened (`result` FMOD_OK), by its name.
///
/// # Safety
/// `name` and `sound` are a `createSound` call's, `sound` written by it when it succeeded.
unsafe fn opened(result: i32, name: *const c_char, mode: u32, sound: *mut *mut c_void) {
    if result != 0 || sound.is_null() {
        return;
    }
    // SAFETY: FMOD wrote the sound as it succeeded; the name is a string unless the mode says it's data.
    let (sound, name) = unsafe { (*sound as usize, read_name(name, mode)) };
    let Some(name) = name else { return };
    if sound == 0 || !is_radio_name(&name) {
        return;
    }
    guarded(|| {
        let mut radio = RADIO.lock().unwrap_or_else(|e| e.into_inner());
        radio.opened.retain(|(each, _)| *each != sound);
        if radio.opened.len() >= MOST_OPENED {
            radio.opened.remove(0);
        }
        radio.opened.push((sound, name));
    });
}

/// # Safety
/// Called in place of `System::playSound`, with its arguments.
unsafe extern "system" fn play_sound(
    system: *mut c_void,
    sound: *mut c_void,
    group: *mut c_void,
    paused: bool,
    channel: *mut *mut c_void,
) -> i32 {
    // SAFETY: as `create_sound`.
    unsafe {
        let original: PlaySoundFn = std::mem::transmute(ORIG_PLAY_SOUND.load(Ordering::Acquire));
        let result = original(system, sound, group, paused, channel);
        if result == 0 && !sound.is_null() {
            guarded(|| played(sound as usize));
        }
        result
    }
}

/// # Safety
/// Called in place of `Sound::release`, with its argument.
unsafe extern "system" fn release(sound: *mut c_void) -> i32 {
    // Forgotten first, under the lock its tags are read under: never read once it's gone.
    guarded(|| released(sound as usize));
    // SAFETY: as `create_sound`.
    unsafe {
        let original: ReleaseFn = std::mem::transmute(ORIG_RELEASE.load(Ordering::Acquire));
        original(sound)
    }
}

/// The game played `sound`: the radio's now, if it's a stream noted as opened.
fn played(sound: usize) {
    let mut radio = RADIO.lock().unwrap_or_else(|e| e.into_inner());
    let Some(name) = radio.opened.iter().find(|(each, _)| *each == sound).map(|(_, name)| name.clone()) else {
        return;
    };
    if radio.playing == Some(sound) {
        return;
    }
    log!("radio: the game plays {name}");
    radio.playing = Some(sound);
    radio.tags_read = None;
    let serial = radio.published.serial.wrapping_add(1).max(1);
    radio.published = GameRadio { serial, playing: true, source: FixedStr::new(&name), ..GameRadio::EMPTY };
    publish(&radio.published);
}

/// The game let `sound` go.
fn released(sound: usize) {
    let mut radio = RADIO.lock().unwrap_or_else(|e| e.into_inner());
    radio.opened.retain(|(each, _)| *each != sound);
    if radio.playing == Some(sound) {
        radio.playing = None;
        radio.published.playing = false;
        publish(&radio.published);
    }
}

/// At the end of a frame (the game's main thread): the playing stream's tags, every [`TAGS_EVERY`].
pub fn frame() {
    let mut radio = RADIO.lock().unwrap_or_else(|e| e.into_inner());
    let Some(sound) = radio.playing else { return };
    if radio.tags_read.is_some_and(|at| at.elapsed() < TAGS_EVERY) {
        return;
    }
    radio.tags_read = Some(Instant::now());
    // SAFETY: a sound the game hasn't released (it'd be forgotten first, under this lock), and FMOD's own exports.
    let tags = unsafe { read_tags(sound) };
    let words = words_of(tags.iter().map(|(name, value)| (name.as_str(), value.as_str())));
    let next = GameRadio {
        station: FixedStr::new(&words.station),
        title: FixedStr::new(&words.title),
        artist: FixedStr::new(&words.artist),
        ..radio.published
    };
    if next != radio.published {
        if next.title != radio.published.title {
            log!("radio: {} | {} | {}", words.station, words.artist, words.title);
        }
        radio.published = next;
        publish(&radio.published);
    }
}

fn publish(radio: &GameRadio) {
    if let Some(bridge) = bridge::get() {
        bridge.plugin.radio.write(radio);
    }
}

/// The sound's string tags, by name.
///
/// # Safety
/// `sound` is a live FMOD sound.
unsafe fn read_tags(sound: usize) -> Vec<(String, String)> {
    let (count, tag) = (GET_NUM_TAGS.load(Ordering::Acquire), GET_TAG.load(Ordering::Acquire));
    if count == 0 || tag == 0 {
        return Vec::new();
    }
    // SAFETY: FMOD's own functions of these signatures (`install`), on a live sound (the caller's contract); what
    // they write is read only as they say it is.
    unsafe {
        let count: GetNumTagsFn = std::mem::transmute(count);
        let tag: GetTagFn = std::mem::transmute(tag);
        let (mut number, mut updated) = (0, 0);
        if count(sound as *mut c_void, &mut number, &mut updated) != 0 {
            return Vec::new();
        }
        let mut tags = Vec::new();
        for index in 0..number.clamp(0, MOST_TAGS) {
            let mut each = FmodTag {
                kind: 0,
                datatype: 0,
                name: std::ptr::null(),
                data: std::ptr::null(),
                datalen: 0,
                updated: 0,
            };
            if tag(sound as *mut c_void, std::ptr::null(), index, &mut each) != 0 || each.name.is_null() {
                continue;
            }
            let name = CStr::from_ptr(each.name).to_string_lossy().into_owned();
            let bytes = if each.data.is_null() {
                &[][..]
            } else {
                std::slice::from_raw_parts(each.data as *const u8, (each.datalen as usize).min(4096))
            };
            if let Some(value) = tag_text(each.datatype, bytes) {
                tags.push((name, value));
            }
        }
        tags
    }
}

/// A tag's text, from its data as FMOD gives it (`None`: not a string).
fn tag_text(datatype: i32, bytes: &[u8]) -> Option<String> {
    let text = match datatype {
        TAG_STRING | TAG_STRING_UTF8 => {
            let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
            String::from_utf8(bytes[..end].to_vec())
                .unwrap_or_else(|_| bytes[..end].iter().map(|&b| char::from(b)).collect())
        }
        TAG_STRING_UTF16 | TAG_STRING_UTF16BE => {
            let units: Vec<u16> = bytes
                .chunks_exact(2)
                .map(|pair| {
                    if datatype == TAG_STRING_UTF16 {
                        u16::from_le_bytes([pair[0], pair[1]])
                    } else {
                        u16::from_be_bytes([pair[0], pair[1]])
                    }
                })
                .take_while(|&unit| unit != 0)
                .collect();
            String::from_utf16_lossy(&units).trim_start_matches('\u{feff}').to_string()
        }
        _ => return None,
    };
    let text = text.trim_matches(|c: char| c.is_control() || c.is_whitespace()).to_string();
    Some(text)
}

/// What a stream says of itself, from its tags.
#[derive(Debug, Default, PartialEq)]
struct Words {
    station: String,
    title: String,
    artist: String,
}

/// The station's name, the song's title and artist from a stream's tags (the last of each name: FMOD's latest):
/// `icy-name`; `TITLE` and `ARTIST` (FMOD's, from `StreamTitle`; a file's own); else `StreamTitle` itself, split at
/// its " - " as stations write "Artist - Title".
fn words_of<'a>(tags: impl Iterator<Item = (&'a str, &'a str)>) -> Words {
    let mut words = Words::default();
    let mut stream_title = String::new();
    for (name, value) in tags {
        if value.is_empty() {
            continue;
        }
        match name.to_ascii_lowercase().as_str() {
            "icy-name" => words.station = value.to_string(),
            "title" | "tit2" => words.title = value.to_string(),
            "artist" | "tpe1" => words.artist = value.to_string(),
            "streamtitle" => stream_title = value.to_string(),
            _ => {}
        }
    }
    if words.title.is_empty() && !stream_title.is_empty() {
        match stream_title.split_once(" - ") {
            Some((artist, title)) if words.artist.is_empty() => {
                words.artist = artist.trim().to_string();
                words.title = title.trim().to_string();
            }
            _ => words.title = stream_title,
        }
    }
    words
}

/// Whether a stream the game opened may be its radio's: a live stream's address, or a sound file (the game's music
/// player's songs, its offline stations' tracks; the host tells which are which).
fn is_radio_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        return true;
    }
    let extension = lower.rsplit_once('.').map(|(_, extension)| extension).unwrap_or("");
    matches!(extension, "mp3" | "ogg" | "oga" | "opus" | "flac" | "wav" | "m4a" | "aac")
}

/// The name a `createSound` call was given, unless its mode says it's data, not a name.
///
/// # Safety
/// `name` is a `createSound` call's `name_or_data`, alive through the call.
unsafe fn read_name(name: *const c_char, mode: u32) -> Option<String> {
    if name.is_null() || mode & (FMOD_OPENUSER | FMOD_OPENMEMORY | FMOD_OPENMEMORY_POINT) != 0 {
        return None;
    }
    // SAFETY: a nul-terminated string (wide with `FMOD_UNICODE`), read no further than its end or `MOST_NAME`.
    unsafe {
        if mode & FMOD_UNICODE != 0 {
            let wide = name as *const u16;
            let length = (0..MOST_NAME).find(|&i| *wide.add(i) == 0)?;
            Some(String::from_utf16_lossy(std::slice::from_raw_parts(wide, length)))
        } else {
            let bytes = name as *const u8;
            let length = (0..MOST_NAME).find(|&i| *bytes.add(i) == 0)?;
            Some(String::from_utf8_lossy(std::slice::from_raw_parts(bytes, length)).into_owned())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn streams_and_sound_files_may_be_the_radio() {
        assert!(is_radio_name("http://media-sov.musicradio.com/ChillMP3"));
        assert!(is_radio_name("HTTPS://stream.zeno.fm/b4wkbpdn6s8uv"));
        assert!(is_radio_name("C:/Users/x/Documents/Euro Truck Simulator 2/music/Song.MP3"));
        assert!(is_radio_name("/sound/radio/track01.ogg"));
        assert!(!is_radio_name("/sound/master.bank"));
        assert!(!is_radio_name("ftp://example.com/a"));
    }

    #[test]
    fn names_are_read_as_the_mode_says() {
        let narrow = b"http://relay.181.fm:8050\0";
        // SAFETY: nul-terminated strings of this test's.
        unsafe {
            assert_eq!(
                read_name(narrow.as_ptr().cast(), FMOD_CREATESTREAM).as_deref(),
                Some("http://relay.181.fm:8050")
            );
            assert_eq!(read_name(narrow.as_ptr().cast(), FMOD_OPENMEMORY), None);
            assert_eq!(read_name(narrow.as_ptr().cast(), FMOD_OPENUSER), None);
            let wide: Vec<u16> = "C:/music/é.mp3\0".encode_utf16().collect();
            assert_eq!(read_name(wide.as_ptr().cast(), FMOD_UNICODE).as_deref(), Some("C:/music/é.mp3"));
            assert_eq!(read_name(std::ptr::null(), 0), None);
        }
    }

    #[test]
    fn tags_are_read_as_text() {
        assert_eq!(tag_text(TAG_STRING, b"Smooth Chill\0junk").as_deref(), Some("Smooth Chill"));
        assert_eq!(tag_text(TAG_STRING_UTF8, "Ž  \0".as_bytes()).as_deref(), Some("Ž"));
        let utf16: Vec<u8> = "\u{feff}Hé".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert_eq!(tag_text(TAG_STRING_UTF16, &utf16).as_deref(), Some("Hé"));
        let be: Vec<u8> = "Hi".encode_utf16().flat_map(u16::to_be_bytes).collect();
        assert_eq!(tag_text(TAG_STRING_UTF16BE, &be).as_deref(), Some("Hi"));
        assert_eq!(tag_text(1, &[1, 0, 0, 0]), None);
    }

    #[test]
    fn a_stream_title_gives_the_artist_and_the_song() {
        let words = words_of(
            [("icy-name", "Smooth Chill"), ("StreamTitle", "Old"), ("StreamTitle", "Bonobo - Kerala")].into_iter(),
        );
        assert_eq!(words, Words { station: "Smooth Chill".into(), title: "Kerala".into(), artist: "Bonobo".into() });
        let fmod_split = words_of([("ARTIST", "Moby"), ("TITLE", "Porcelain"), ("StreamTitle", "x - y")].into_iter());
        assert_eq!((fmod_split.artist.as_str(), fmod_split.title.as_str()), ("Moby", "Porcelain"));
        let plain = words_of([("StreamTitle", "News at nine")].into_iter());
        assert_eq!((plain.artist.as_str(), plain.title.as_str()), ("", "News at nine"));
        assert_eq!(words_of([("icy-genre", "Jazz"), ("TITLE", "")].into_iter()), Words::default());
    }

    #[test]
    fn the_stream_played_is_the_radio_until_released() {
        let mut radio = RADIO.lock().unwrap_or_else(|e| e.into_inner());
        radio.opened = vec![(0x10, "http://a/stream".into())];
        radio.playing = None;
        radio.published = GameRadio::EMPTY;
        drop(radio);
        played(0x99);
        assert_eq!(RADIO.lock().unwrap().playing, None, "a sound not noted as a stream isn't the radio");
        played(0x10);
        let radio = RADIO.lock().unwrap();
        assert_eq!(radio.playing, Some(0x10));
        assert!(radio.published.playing);
        assert_eq!(radio.published.source.as_str(), "http://a/stream");
        let serial = radio.published.serial;
        drop(radio);
        released(0x10);
        let radio = RADIO.lock().unwrap();
        assert_eq!(radio.playing, None);
        assert!(!radio.published.playing);
        assert_eq!(radio.published.serial, serial, "the same stream, stopped");
        assert!(radio.opened.is_empty());
    }
}

//! The game's own radio in Now Playing: what the plugin sees the game play through FMOD (`cabdeck_shared::GameRadio`,
//! the plugin's radio.rs), told to the cabin page as `gameRadio` whenever it changes.
//!
//! A live stream is named as the game names it, from its station list (`<the game's Documents folder>/live_streams.sii`:
//! each `stream_data` an address, a name, a genre, ...), with the song the stream itself says (its ICY title, read by
//! FMOD); a song of the game's music folder by its tags; any other file the game streams for its radio (its offline
//! stations' tracks) by its file's name. What isn't the radio's (another file streamed) isn't told.

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use cabdeck_setup::game::Kind;
use cabdeck_setup::places;
use cabdeck_shared::GameRadio;
use lofty::file::TaggedFileExt;
use lofty::tag::Accessor;

/// A station of the game's list: its address, name and genre.
#[derive(Clone, Debug, PartialEq)]
pub struct Station {
    pub url: String,
    pub name: String,
    pub genre: String,
}

/// What the page is told plays on the game's radio.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    /// `stream`: a live station; `song`: a song of the music folder; `track`: an offline station's.
    pub kind: &'static str,
    pub station: String,
    pub genre: String,
    pub title: String,
    pub artist: String,
    pub playing: bool,
}

/// Follows the plugin's `GameRadio`, for the page.
#[derive(Default)]
pub struct GameRadioWatch {
    /// What was last looked at (`None`: nothing yet, or the page is to be told again).
    last: Option<Option<GameRadio>>,
    /// The game's station list, as read from its file at its last change.
    stations: Option<(PathBuf, Option<SystemTime>, Vec<Station>)>,
    /// A file streamed that isn't the radio's, logged once.
    ignored: Option<String>,
}

impl GameRadioWatch {
    /// The page is told again (it reloaded).
    pub fn reset(&mut self) {
        self.last = None;
    }

    /// The `gameRadio` message for the page when what plays changed: `radio` the plugin's (`None`: the game isn't
    /// running), of the game `kind`.
    pub fn message(&mut self, radio: Option<GameRadio>, kind: Option<Kind>) -> Option<String> {
        let radio = radio.filter(|radio| radio.serial != 0);
        if self.last == Some(radio) {
            return None;
        }
        self.last = Some(radio);
        let shown = radio.filter(|radio| radio.playing).and_then(|radio| self.shown(&radio, kind));
        Some(serde_json::json!({ "type": "gameRadio", "radio": shown }).to_string())
    }

    fn shown(&mut self, radio: &GameRadio, kind: Option<Kind>) -> Option<Shown> {
        let source = radio.source.as_str();
        let documents = kind.and_then(places::game_documents);
        if is_stream(source) {
            let stations = documents.as_deref().map(|folder| self.stations(folder)).unwrap_or_default();
            return Some(stream_shown(radio, find_station(&stations, source)));
        }
        let music = documents.as_deref().map(|folder| folder.join("music"));
        if let Some(music) = music.as_deref()
            && in_folder(source, music)
        {
            let (title, artist) = song_tags(Path::new(source));
            let title = title.unwrap_or_else(|| file_title(source));
            return Some(Shown {
                kind: "song",
                station: String::new(),
                genre: String::new(),
                title,
                artist: artist.unwrap_or_default(),
                playing: true,
            });
        }
        if is_radio_track(source) {
            return Some(Shown {
                kind: "track",
                station: radio.station.as_str().to_string(),
                genre: String::new(),
                title: non_empty(radio.title.as_str()).unwrap_or_else(|| file_title(source)),
                artist: radio.artist.as_str().to_string(),
                playing: true,
            });
        }
        if self.ignored.as_deref() != Some(source) {
            log!("game radio: the game streams {source}, not taken for its radio");
            self.ignored = Some(source.to_string());
        }
        None
    }

    /// The game's station list, read again when its file changed.
    fn stations(&mut self, documents: &Path) -> Vec<Station> {
        let file = documents.join("live_streams.sii");
        let modified = std::fs::metadata(&file).and_then(|m| m.modified()).ok();
        if let Some((path, at, stations)) = &self.stations
            && *path == file
            && *at == modified
        {
            return stations.clone();
        }
        let stations = std::fs::read(&file).map(|bytes| parse_stations(&bytes)).unwrap_or_default();
        log!("game radio: {} stations in {}", stations.len(), file.display());
        self.stations = Some((file, modified, stations.clone()));
        stations
    }
}

fn non_empty(text: &str) -> Option<String> {
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

fn is_stream(source: &str) -> bool {
    let lower = source.to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

/// A live stream as shown: the game's name and genre for it (else what it calls itself, else its address's host),
/// and its song.
fn stream_shown(radio: &GameRadio, station: Option<&Station>) -> Shown {
    let source = radio.source.as_str();
    let name = station
        .and_then(|station| non_empty(&station.name))
        .or_else(|| non_empty(radio.station.as_str()))
        .unwrap_or_else(|| host_of(source).to_string());
    Shown {
        kind: "stream",
        station: name,
        genre: station.map(|station| station.genre.clone()).unwrap_or_default(),
        title: radio.title.as_str().trim().to_string(),
        artist: radio.artist.as_str().trim().to_string(),
        playing: true,
    }
}

fn host_of(url: &str) -> &str {
    let rest = url.split_once("://").map_or(url, |(_, rest)| rest);
    rest.split(['/', '?']).next().unwrap_or(rest)
}

/// The station of `url` in the list: the same address, else the same but for case and a trailing slash.
fn find_station<'a>(stations: &'a [Station], url: &str) -> Option<&'a Station> {
    let loose = |each: &str| each.trim().trim_end_matches('/').to_ascii_lowercase();
    stations
        .iter()
        .find(|station| station.url == url)
        .or_else(|| stations.iter().find(|station| loose(&station.url) == loose(url)))
}

/// The stations of a `live_streams.sii`: each `stream_data[n]: "address|name|genre|language|bitrate|favourite"`, its
/// text with the game's `\xNN` escapes (UTF-8 bytes) undone.
pub fn parse_stations(bytes: &[u8]) -> Vec<Station> {
    let text = String::from_utf8_lossy(bytes);
    let mut stations = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if !line.starts_with("stream_data[") {
            continue;
        }
        let Some((_, value)) = line.split_once(':') else { continue };
        let value = value.trim();
        let Some(value) = value.strip_prefix('"').and_then(|value| value.strip_suffix('"')) else { continue };
        let value = unescape(value);
        let mut fields = value.split('|');
        let (Some(url), Some(name)) = (fields.next(), fields.next()) else { continue };
        let genre = fields.next().unwrap_or("");
        stations.push(Station {
            url: url.trim().to_string(),
            name: name.trim().to_string(),
            genre: genre.trim().into(),
        });
    }
    stations
}

/// A SII string's text: `\xNN` bytes and `\"`, `\\` undone.
fn unescape(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() {
            if bytes[i + 1] == b'x'
                && i + 3 < bytes.len()
                && let Ok(byte) = u8::from_str_radix(&value[i + 2..i + 4], 16)
            {
                out.push(byte);
                i += 4;
                continue;
            }
            if matches!(bytes[i + 1], b'"' | b'\\') {
                out.push(bytes[i + 1]);
                i += 2;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A path as compared: forward slashes, lower case.
fn normal(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

/// Whether the file `source` is in `folder` (or below it).
fn in_folder(source: &str, folder: &Path) -> bool {
    let folder = normal(&folder.to_string_lossy());
    let folder = folder.trim_end_matches('/');
    normal(source).strip_prefix(folder).is_some_and(|rest| rest.starts_with('/'))
}

/// Whether a file the game streams is its radio's own (its offline stations' tracks: a path through a `radio`
/// folder or so named).
fn is_radio_track(source: &str) -> bool {
    normal(source).contains("radio")
}

/// A file's name as a title: no folder, no extension, `_` as spaces.
fn file_title(source: &str) -> String {
    let name = source.rsplit(['/', '\\']).next().unwrap_or(source);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    stem.replace('_', " ").trim().to_string()
}

/// A song's title and artist, as its tags say.
fn song_tags(path: &Path) -> (Option<String>, Option<String>) {
    let Ok(file) = lofty::read_from_path(path) else { return (None, None) };
    let Some(tag) = file.primary_tag().or_else(|| file.first_tag()) else { return (None, None) };
    (tag.title().and_then(|title| non_empty(&title)), tag.artist().and_then(|artist| non_empty(&artist)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use cabdeck_shared::FixedStr;

    const LIST: &[u8] = br#"SiiNunit
{
live_stream_def : _nameless.203.4ea7.2468 {
 stream_data: 3
 stream_data[0]: "http://media-sov.musicradio.com/ChillMP3|Smooth Chill|Chill|EN|128|1"
 stream_data[1]: "https://netradio.ziniur.lt/ziniur_64.mp3|\xc5\xbdini\xc5\xb3 Radijas|News, Talk|LT|128|0"
 stream_data[2]: "http://relay.181.fm:8050|181.FM - 90's Country|90s|EN|128|0"
}
}
"#;

    fn radio(source: &str, title: &str, artist: &str) -> GameRadio {
        GameRadio {
            serial: 1,
            playing: true,
            source: FixedStr::new(source),
            title: FixedStr::new(title),
            artist: FixedStr::new(artist),
            ..GameRadio::EMPTY
        }
    }

    #[test]
    fn reads_the_games_station_list() {
        let stations = parse_stations(LIST);
        assert_eq!(stations.len(), 3);
        assert_eq!(stations[1].name, "Žinių Radijas");
        assert_eq!(stations[1].genre, "News, Talk");
        assert_eq!(stations[2].name, "181.FM - 90's Country");
        assert_eq!(stations[2].url, "http://relay.181.fm:8050");
    }

    #[test]
    fn a_stream_is_named_from_the_list_with_its_song() {
        let stations = parse_stations(LIST);
        let playing = radio("http://media-sov.musicradio.com/ChillMP3", "Kerala", "Bonobo");
        let shown = stream_shown(&playing, find_station(&stations, playing.source.as_str()));
        assert_eq!(shown.kind, "stream");
        assert_eq!(shown.station, "Smooth Chill");
        assert_eq!(shown.genre, "Chill");
        assert_eq!((shown.title.as_str(), shown.artist.as_str()), ("Kerala", "Bonobo"));
        let loose = find_station(&stations, "HTTP://relay.181.fm:8050/").map(|station| station.name.as_str());
        assert_eq!(loose, Some("181.FM - 90's Country"));
    }

    #[test]
    fn a_stream_not_listed_goes_by_its_own_name_or_its_host() {
        let mut playing = radio("https://example.org:8000/live?x=1", "", "");
        assert_eq!(stream_shown(&playing, None).station, "example.org:8000");
        playing.station = FixedStr::new("Radio Example");
        assert_eq!(stream_shown(&playing, None).station, "Radio Example");
    }

    #[test]
    fn files_are_told_apart() {
        let music = Path::new(r"C:\Users\x\Documents\Euro Truck Simulator 2\music");
        assert!(in_folder("C:/Users/x/Documents/Euro Truck Simulator 2/music/a/Song.mp3", music));
        assert!(!in_folder("C:/Users/x/Documents/Euro Truck Simulator 2/musical/Song.mp3", music));
        assert!(is_radio_track("/sound/radio/offline/track_01.ogg"));
        assert!(!is_radio_track("/sound/ui/menu_music.ogg"));
        assert_eq!(file_title("/sound/radio/offline/night_drive_02.ogg"), "night drive 02");
    }

    #[test]
    fn tells_the_page_only_of_changes() {
        let mut watch = GameRadioWatch::default();
        let none = watch.message(None, None).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&none).unwrap();
        assert_eq!(parsed, serde_json::json!({ "type": "gameRadio", "radio": null }));
        assert_eq!(watch.message(None, None), None, "unchanged");
        let playing = radio("https://example.org/live", "Song", "Band");
        let told = watch.message(Some(playing), None).unwrap();
        assert!(told.contains(r#""station":"example.org""#), "{told}");
        assert!(told.contains(r#""title":"Song""#), "{told}");
        assert_eq!(watch.message(Some(playing), None), None);
        let stopped = GameRadio { playing: false, ..playing };
        assert_eq!(watch.message(Some(stopped), None).unwrap(), none);
        watch.reset();
        assert_eq!(watch.message(Some(stopped), None).unwrap(), none, "told again after a reload");
        let never = GameRadio::EMPTY;
        let mut fresh = GameRadioWatch::default();
        assert_eq!(fresh.message(Some(never), None).unwrap(), none, "nothing played yet");
    }
}

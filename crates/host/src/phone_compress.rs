//! Compression for the phone server (phone.rs): the phone page's code, styles and the map's text files are sent
//! gzipped to a phone that accepts it, as any web server does. Without it the phone loads about 2.8 MB for its page
//! alone (the map library and the cabin's words are most of it); gzipped, about a quarter of that, on a phone's Wi-Fi
//! that is the difference between a pause and none.
//!
//! The files of the phone root are the same for a whole run (a build's own), so each is compressed once, as small as
//! it goes ([`GzipCache`]), and again only if the file changes. A map's tile is compressed on the way (each is
//! asked for once, and never again: the phone keeps it), at the fast level and not kept.

use std::collections::HashMap;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::SystemTime;

use flate2::Compression;
use flate2::write::GzEncoder;

/// A file under this size is sent as it is: gzip's header and the round trip cost more than they save.
pub(crate) const MIN_SIZE: u64 = 1024;

/// What the cache keeps, compressed, before it starts over. The phone page is under 2 MB gzipped.
const CACHE_BYTES: usize = 16 * 1024 * 1024;

/// Whether the request's `Accept-Encoding` takes gzip: a `gzip` token (any case) whose `q` isn't 0. `*` is not taken
/// as gzip, on purpose: a client that names no encoding but `*` hasn't said it can unpack one, and every browser
/// names `gzip`.
pub(crate) fn accepts_gzip(header: Option<&str>) -> bool {
    let Some(header) = header else { return false };
    header.split(',').any(|token| {
        let mut parts = token.split(';');
        if !parts.next().is_some_and(|name| name.trim().eq_ignore_ascii_case("gzip")) {
            return false;
        }
        // `q=0`, `q=0.0`, `q=0.000`: refused. Anything else (or no `q`) is wanted.
        !parts.any(|parameter| {
            parameter
                .trim()
                .strip_prefix("q=")
                .or_else(|| parameter.trim().strip_prefix("Q="))
                .is_some_and(|value| value.trim().parse::<f32>().is_ok_and(|quality| quality <= 0.0))
        })
    })
}

/// Whether a `Content-Type` is text a gzip makes smaller. Never `application/octet-stream`: the map's `.bin` files are
/// gzipped already (and sent as written, see phone.rs), so is every image, font and video.
pub(crate) fn compressible(content_type: &str) -> bool {
    let kind = content_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    matches!(
        kind.as_str(),
        "text/html"
            | "text/javascript"
            | "text/css"
            | "application/json"
            | "application/manifest+json"
            | "image/svg+xml"
            | "application/geo+json"
            | "application/x-protobuf"
    )
}

/// `bytes` gzipped at `level`.
pub(crate) fn gzip(bytes: &[u8], level: Compression) -> io::Result<Vec<u8>> {
    let mut encoder = GzEncoder::new(Vec::with_capacity(bytes.len() / 3 + 64), level);
    encoder.write_all(bytes)?;
    encoder.finish()
}

#[derive(Clone)]
struct Cached {
    modified: SystemTime,
    len: u64,
    body: Arc<[u8]>,
}

/// The phone root's files, gzipped as small as they go and kept while they stay as they were.
#[derive(Default)]
pub(crate) struct GzipCache {
    files: Mutex<HashMap<PathBuf, Cached>>,
}

impl GzipCache {
    /// `file` gzipped (compressed again if its time or size changed since). Past [`CACHE_BYTES`] it forgets everything
    /// and starts over, which only costs a second compression of what is still asked for.
    pub(crate) fn get(&self, file: &Path) -> io::Result<Arc<[u8]>> {
        let metadata = std::fs::metadata(file)?;
        let (modified, len) = (metadata.modified()?, metadata.len());
        if let Some(cached) = self.lock().get(file)
            && cached.modified == modified
            && cached.len == len
        {
            return Ok(Arc::clone(&cached.body));
        }
        // Compressed outside the lock: a second phone asking meanwhile does it twice rather than wait.
        let body: Arc<[u8]> = gzip(&std::fs::read(file)?, Compression::best())?.into();
        let mut files = self.lock();
        if files.values().map(|cached| cached.body.len()).sum::<usize>() + body.len() > CACHE_BYTES {
            files.clear();
        }
        files.insert(file.to_path_buf(), Cached { modified, len, body: Arc::clone(&body) });
        Ok(body)
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<PathBuf, Cached>> {
        self.files.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn takes_gzip_only_when_it_is_named_and_not_refused() {
        for (header, wanted) in [
            (None, false),
            (Some(""), false),
            (Some("gzip"), true),
            (Some("GZip"), true),
            (Some("deflate, gzip, br"), true),
            (Some("br;q=1.0, gzip;q=0.8"), true),
            (Some(" gzip ; q=0.5 "), true),
            (Some("gzip;q=0"), false),
            (Some("gzip;q=0.0"), false),
            (Some("gzip; q=0.000"), false),
            (Some("*"), false),
            (Some("identity"), false),
            (Some("br, deflate"), false),
            (Some("x-gzip"), false),
        ] {
            assert_eq!(accepts_gzip(header), wanted, "{header:?}");
        }
    }

    #[test]
    fn compresses_text_and_never_what_is_packed_already() {
        for kind in [
            "text/html; charset=utf-8",
            "text/javascript",
            "text/css",
            "application/json",
            "application/manifest+json",
            "image/svg+xml",
            "application/geo+json",
            "application/x-protobuf",
            "TEXT/CSS",
        ] {
            assert!(compressible(kind), "{kind}");
        }
        for kind in [
            "application/octet-stream",
            "image/png",
            "image/jpeg",
            "font/woff2",
            "video/mp4",
            "audio/mpeg",
            "application/wasm",
            "text/event-stream",
            "text/plain",
        ] {
            assert!(!compressible(kind), "{kind}");
        }
    }

    fn unzip(bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(bytes).read_to_end(&mut out).unwrap();
        out
    }

    #[test]
    fn gzips_to_what_it_was() {
        let text = "export const a = 1\n".repeat(500);
        let packed = gzip(text.as_bytes(), Compression::fast()).unwrap();
        assert!(packed.len() < text.len() / 5);
        assert_eq!(unzip(&packed), text.as_bytes());
    }

    #[test]
    fn the_cache_keeps_a_file_until_it_changes() {
        let folder = std::env::temp_dir().join(format!("cabdeck-gzip-cache-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("a.js");
        std::fs::write(&file, "one ".repeat(1000)).unwrap();
        let cache = GzipCache::default();
        let first = cache.get(&file).unwrap();
        assert_eq!(unzip(&first), "one ".repeat(1000).as_bytes());
        assert!(Arc::ptr_eq(&first, &cache.get(&file).unwrap()), "kept, not compressed again");
        // A different size is a change even where the clock gave the same time.
        std::fs::write(&file, "two! ".repeat(1000)).unwrap();
        let second = cache.get(&file).unwrap();
        assert_eq!(unzip(&second), "two! ".repeat(1000).as_bytes());
        assert!(cache.get(&folder.join("missing.js")).is_err());
        let _ = std::fs::remove_dir_all(&folder);
    }
}

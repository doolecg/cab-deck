//! The truck screen on a paired phone (`GET /screen`, `POST /screen/input`, phone.rs): the cab's frame as the game
//! gets it, as a stream of JPEGs, and the phone's taps and drags back as the screen's pointer (owner 2026-11-27:
//! "allow option for the west play screen in browser too", the full cab screen on the phone).
//!
//! The screen shows everything the cab does (accounts, music, Safari's pages), which the phone's messages never carry
//! (phone.rs `FORWARDED`), so it is the player's choice: off until the PC window's switch turns it on
//! ([`ScreenFeed::set_allowed`]), and both routes answer 403 while it's off.
//!
//! Nothing is done while no phone watches: the host's loop asks [`ScreenFeed::wants_frame`] before it copies a frame
//! out of the GPU (capture.rs), at most [`FRAME_EVERY`]. The frame is handed over raw ([`RawFrame`], a copy of the GPU's
//! rows) and made a JPEG on a phone's own connection thread, once for every phone watching ([`ScreenFeed::jpeg`]): the
//! host's loop never encodes.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// How often a frame is taken for the phones, at most: about 12 a second, plenty for a screen tapped by hand.
pub const FRAME_EVERY: Duration = Duration::from_millis(80);
/// The JPEG's widest: a phone's screen needs no more, and Wi-Fi carries less.
pub const MOST_WIDTH: u32 = 1280;
/// The JPEG's quality (1 to 100).
pub const QUALITY: u8 = 70;
/// Inputs waiting for the host's loop (it takes them every pass): moves past this are dropped, presses never are.
const MOST_PENDING: usize = 64;
/// Phones watching at once.
pub const MOST_WATCHERS: usize = 2;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A frame as read from the GPU: BGRA rows (premultiplied, as captured), `pitch` bytes apart.
pub struct RawFrame {
    pub width: u32,
    pub height: u32,
    pub pitch: usize,
    pub bgra: Vec<u8>,
    /// Where the page is on the frame, for the phone's taps (`cursor::Placement`): its left and top (frame pixels) and
    /// its rows per page pixel.
    pub place: PagePlace,
}

/// Where the page is on the frame (`cursor::Placement`'s numbers).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PagePlace {
    pub left: f32,
    pub top: f32,
    pub squeeze: f32,
    /// The page's own size (its pixels).
    pub width: f32,
    pub height: f32,
}

/// What the phone did on the screen.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InputKind {
    Down,
    Move,
    Up,
    Wheel,
}

/// One of the phone's inputs: where on the frame (0 to 1 across and down), and for the wheel how far (CSS pixels down
/// the page, as a touch drags).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ScreenInput {
    pub kind: InputKind,
    pub x: f32,
    pub y: f32,
    pub dy: f32,
}

/// `{"kind":"down"|"move"|"up"|"wheel","x":0.5,"y":0.25,"dy":-120}` (`dy` only with the wheel, optional) and nothing else:
/// `x` and `y` within 0 to 1, every number finite.
pub fn parse_input(body: &[u8]) -> Option<ScreenInput> {
    #[derive(serde::Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Body {
        kind: InputKind,
        x: f32,
        y: f32,
        #[serde(default)]
        dy: f32,
    }
    let body = serde_json::from_slice::<Body>(body).ok()?;
    let within = |v: f32| v.is_finite() && (0.0..=1.0).contains(&v);
    if !within(body.x) || !within(body.y) || !body.dy.is_finite() || body.dy.abs() > 10_000.0 {
        return None;
    }
    Some(ScreenInput {
        kind: body.kind,
        x: body.x,
        y: body.y,
        dy: if body.kind == InputKind::Wheel { body.dy } else { 0.0 },
    })
}

/// The page's pixel under a point of the frame (0 to 1 across and down a frame `width` x `height`), the page where
/// `place` has it on the frame; kept within the page.
pub fn page_point(x: f32, y: f32, width: u32, height: u32, place: PagePlace) -> (f32, f32) {
    let fx = x * width as f32;
    let fy = y * height as f32;
    let px = fx - place.left;
    let py = (fy - place.top) / place.squeeze.max(0.01);
    (px.clamp(0.0, (place.width - 1.0).max(0.0)), py.clamp(0.0, (place.height - 1.0).max(0.0)))
}

/// The frames for the phones and their inputs back, shared by the host's loop and the phones' connections.
#[derive(Default)]
pub struct ScreenFeed {
    allowed: AtomicBool,
    watchers: AtomicUsize,
    /// The newest frame, and its number (0: none yet).
    raw: Mutex<Option<(u64, Arc<RawFrame>)>>,
    arrived: Condvar,
    seq: AtomicU64,
    /// The newest frame as a JPEG, by its number: made once for every phone watching.
    jpeg: Mutex<Option<(u64, Arc<Vec<u8>>)>>,
    last_taken: Mutex<Option<Instant>>,
    inputs: Mutex<VecDeque<ScreenInput>>,
}

impl ScreenFeed {
    /// Whether the player lets the phones see the screen (the PC window's switch).
    pub fn set_allowed(&self, allowed: bool) {
        self.allowed.store(allowed, Ordering::Release);
        if !allowed {
            lock(&self.inputs).clear();
            *lock(&self.raw) = None;
            *lock(&self.jpeg) = None;
            self.arrived.notify_all();
        }
    }

    pub fn allowed(&self) -> bool {
        self.allowed.load(Ordering::Acquire)
    }

    /// A phone starts watching: `None` with too many already (or the screen not allowed).
    pub fn watch(self: &Arc<Self>) -> Option<Watcher> {
        if !self.allowed() {
            return None;
        }
        let before = self.watchers.fetch_add(1, Ordering::AcqRel);
        if before >= MOST_WATCHERS {
            self.watchers.fetch_sub(1, Ordering::AcqRel);
            return None;
        }
        Some(Watcher { feed: self.clone(), seen: 0 })
    }

    /// Whether a phone watches the screen now (and may).
    pub fn watched(&self) -> bool {
        self.allowed() && self.watchers.load(Ordering::Acquire) > 0
    }

    /// Whether the host's loop should take a frame for the phones now: one watches, it's allowed, and the last was
    /// taken [`FRAME_EVERY`] ago. Taking it is counted from here.
    pub fn wants_frame(&self, now: Instant) -> bool {
        if !self.allowed() || self.watchers.load(Ordering::Acquire) == 0 {
            return false;
        }
        let mut last = lock(&self.last_taken);
        if last.is_some_and(|at| now.saturating_duration_since(at) < FRAME_EVERY) {
            return false;
        }
        *last = Some(now);
        true
    }

    /// A frame for the phones (the host's loop, from the GPU).
    pub fn offer(&self, frame: RawFrame) {
        if !self.allowed() {
            return;
        }
        let seq = self.seq.fetch_add(1, Ordering::AcqRel) + 1;
        *lock(&self.raw) = Some((seq, Arc::new(frame)));
        self.arrived.notify_all();
    }

    /// The newest frame's JPEG and number, made now if no phone has made it yet; `None` with no frame.
    fn jpeg(&self) -> Option<(u64, Arc<Vec<u8>>)> {
        let (seq, raw) = lock(&self.raw).clone()?;
        let mut jpeg = lock(&self.jpeg);
        if let Some((made, bytes)) = jpeg.as_ref()
            && *made == seq
        {
            return Some((seq, bytes.clone()));
        }
        let bytes = Arc::new(encode(&raw)?);
        *jpeg = Some((seq, bytes.clone()));
        Some((seq, bytes))
    }

    /// The phone's input, for the host's loop. Moves are dropped once too many wait; a press or a let-go never is (its
    /// pair would be lost), though the queue is cut to its size then.
    pub fn push_input(&self, input: ScreenInput) -> bool {
        if !self.allowed() {
            return false;
        }
        let mut inputs = lock(&self.inputs);
        if inputs.len() >= MOST_PENDING {
            if input.kind == InputKind::Move || input.kind == InputKind::Wheel {
                return true;
            }
            inputs.retain(|queued| queued.kind != InputKind::Move);
        }
        inputs.push_back(input);
        true
    }

    /// What the host does now, in the order the phone did it.
    pub fn take_inputs(&self) -> Vec<ScreenInput> {
        lock(&self.inputs).drain(..).collect()
    }

    /// The newest frame's size and page place, for mapping the inputs (`None`: none taken yet).
    pub fn frame_shape(&self) -> Option<(u32, u32, PagePlace)> {
        lock(&self.raw).as_ref().map(|(_, raw)| (raw.width, raw.height, raw.place))
    }
}

/// One phone watching the screen: let go of, it stops counting.
pub struct Watcher {
    feed: Arc<ScreenFeed>,
    seen: u64,
}

impl Watcher {
    /// The next frame's JPEG, newer than the last this phone was given, waiting up to `wait`; `None` if none came (or
    /// the screen was turned off: [`ScreenFeed::allowed`]).
    pub fn next(&mut self, wait: Duration) -> Option<Arc<Vec<u8>>> {
        let deadline = Instant::now() + wait;
        {
            let mut raw = lock(&self.feed.raw);
            while self.feed.allowed() && raw.as_ref().is_none_or(|(seq, _)| *seq <= self.seen) {
                let left = deadline.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return None;
                }
                raw = self.feed.arrived.wait_timeout(raw, left).unwrap_or_else(PoisonError::into_inner).0;
            }
        }
        let (seq, jpeg) = self.feed.jpeg()?;
        self.seen = seq;
        Some(jpeg)
    }
}

impl Drop for Watcher {
    fn drop(&mut self) {
        self.feed.watchers.fetch_sub(1, Ordering::AcqRel);
    }
}

/// The frame as a JPEG at most [`MOST_WIDTH`] wide, its colours as seen (a see-through pixel as dark as the screen
/// under it, black).
pub fn encode(raw: &RawFrame) -> Option<Vec<u8>> {
    let (width, height) = (raw.width as usize, raw.height as usize);
    if width == 0 || height == 0 || raw.pitch < width * 4 || raw.bgra.len() < raw.pitch * (height - 1) + width * 4 {
        return None;
    }
    let mut rgb = Vec::with_capacity(width * height * 3);
    for row in 0..height {
        let line = &raw.bgra[row * raw.pitch..row * raw.pitch + width * 4];
        for pixel in line.chunks_exact(4) {
            rgb.extend_from_slice(&[pixel[2], pixel[1], pixel[0]]);
        }
    }
    let mut image = image::RgbImage::from_raw(raw.width, raw.height, rgb)?;
    if raw.width > MOST_WIDTH {
        let scaled = ((u64::from(raw.height) * u64::from(MOST_WIDTH)) / u64::from(raw.width)).max(1) as u32;
        image = image::imageops::resize(&image, MOST_WIDTH, scaled, image::imageops::FilterType::Triangle);
    }
    let mut out = Vec::new();
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, QUALITY);
    encoder.encode_image(&image).ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(width: u32, height: u32) -> RawFrame {
        let pitch = width as usize * 4 + 16;
        RawFrame {
            width,
            height,
            pitch,
            bgra: vec![200; pitch * height as usize],
            place: PagePlace { left: 0.0, top: 0.0, squeeze: 1.0, width: width as f32, height: height as f32 },
        }
    }

    #[test]
    fn parses_the_inputs_and_nothing_else() {
        assert_eq!(
            parse_input(br#"{"kind":"down","x":0.5,"y":0.25}"#),
            Some(ScreenInput { kind: InputKind::Down, x: 0.5, y: 0.25, dy: 0.0 })
        );
        assert_eq!(parse_input(br#"{"kind":"wheel","x":0,"y":1,"dy":-120}"#).unwrap().dy, -120.0);
        // A move's `dy` means nothing.
        assert_eq!(parse_input(br#"{"kind":"move","x":0,"y":1,"dy":5}"#).unwrap().dy, 0.0);
        for bad in [
            r#"{"kind":"down","x":1.5,"y":0}"#,
            r#"{"kind":"down","x":-0.1,"y":0}"#,
            r#"{"kind":"tap","x":0,"y":0}"#,
            r#"{"kind":"down","x":0}"#,
            r#"{"kind":"down","x":0,"y":0,"button":"right"}"#,
            r#"{"kind":"wheel","x":0,"y":0,"dy":1e9}"#,
            "[]",
            "",
        ] {
            assert_eq!(parse_input(bad.as_bytes()), None, "{bad}");
        }
    }

    #[test]
    fn a_point_of_the_frame_is_the_pages_pixel_under_it() {
        let whole = PagePlace { left: 0.0, top: 0.0, squeeze: 1.0, width: 1280.0, height: 720.0 };
        assert_eq!(page_point(0.5, 0.5, 1280, 720, whole), (640.0, 360.0));
        assert_eq!(page_point(1.0, 1.0, 1280, 720, whole), (1279.0, 719.0));
        // A page laid out taller and squeezed into the frame: its rows are fewer on the frame.
        let squeezed = PagePlace { left: 0.0, top: 0.0, squeeze: 720.0 / 900.0, width: 1280.0, height: 900.0 };
        assert_eq!(page_point(0.5, 0.5, 1280, 720, squeezed), (640.0, 450.0));
        // A bus's glass: the page in a part of the frame; outside it, its nearest edge.
        let glass = PagePlace { left: 100.0, top: 50.0, squeeze: 1.0, width: 800.0, height: 480.0 };
        assert_eq!(page_point(0.5, 0.5, 1280, 720, glass), (540.0, 310.0));
        assert_eq!(page_point(0.0, 0.0, 1280, 720, glass), (0.0, 0.0));
    }

    #[test]
    fn nothing_is_taken_or_queued_unless_allowed_and_watched() {
        let feed = Arc::new(ScreenFeed::default());
        let now = Instant::now();
        assert!(feed.watch().is_none(), "not allowed");
        assert!(!feed.push_input(ScreenInput { kind: InputKind::Down, x: 0.0, y: 0.0, dy: 0.0 }));
        feed.set_allowed(true);
        assert!(!feed.wants_frame(now), "nobody watches");
        let watcher = feed.watch().unwrap();
        assert!(feed.wants_frame(now));
        assert!(!feed.wants_frame(now + Duration::from_millis(10)), "too soon");
        assert!(feed.wants_frame(now + FRAME_EVERY));
        let second = feed.watch().unwrap();
        assert!(feed.watch().is_none(), "too many");
        drop((watcher, second));
        assert!(!feed.wants_frame(now + FRAME_EVERY * 3));
    }

    #[test]
    fn a_watcher_gets_each_new_frame_once_as_a_jpeg() {
        let feed = Arc::new(ScreenFeed::default());
        feed.set_allowed(true);
        let mut watcher = feed.watch().unwrap();
        assert!(watcher.next(Duration::from_millis(20)).is_none());
        feed.offer(frame(64, 32));
        let jpeg = watcher.next(Duration::from_millis(20)).unwrap();
        assert_eq!(&jpeg[..2], &[0xFF, 0xD8]);
        assert!(watcher.next(Duration::from_millis(20)).is_none(), "the same frame isn't sent again");
        // Turned off: the watcher stops at once and the frame is gone.
        feed.offer(frame(64, 32));
        feed.set_allowed(false);
        assert!(watcher.next(Duration::from_secs(5)).is_none());
        assert!(feed.frame_shape().is_none());
    }

    #[test]
    fn a_wide_frame_is_made_narrower() {
        let jpeg = encode(&frame(2560, 100)).unwrap();
        let decoded = image::load_from_memory(&jpeg).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (MOST_WIDTH, 50));
        assert!(encode(&RawFrame { bgra: vec![0; 8], ..frame(64, 32) }).is_none(), "too few bytes");
    }

    #[test]
    fn presses_are_kept_when_moves_pile_up() {
        let feed = ScreenFeed::default();
        feed.set_allowed(true);
        let at = |kind| ScreenInput { kind, x: 0.0, y: 0.0, dy: 0.0 };
        for _ in 0..MOST_PENDING {
            feed.push_input(at(InputKind::Move));
        }
        feed.push_input(at(InputKind::Move));
        feed.push_input(at(InputKind::Up));
        let taken = feed.take_inputs();
        assert_eq!(taken.last().unwrap().kind, InputKind::Up);
        assert!(taken.len() <= MOST_PENDING);
    }
}

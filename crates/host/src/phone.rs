//! The phone GPS's server: a web page on the home Wi-Fi, and the cabin page's own live messages streamed to a
//! phone's browser beside the game.
//!
//! Every message the host posts to the cabin page is handed to the [`PhoneHub`] as well (lib.rs, `Cabin::post_json`):
//! the hub keeps the ones a phone may see ([`FORWARDED`], an allow-list: the truck, its job, the route and its
//! guidance, the map; never accounts, music, settings, keys, the pointer or typing), the latest of each type for a
//! phone that connects, and hands them to each phone's queue. Nothing there waits: a phone that falls behind is
//! dropped (it connects again and is sent the latest of everything), and its telemetry is only ever the latest.
//!
//! [`PhoneServer`] answers on the PC's address on port [`DEFAULT_PORT`] (or one of the few after it), plain
//! blocking threads (`cabdeck-phone-*`), only to the home network's addresses and the owner's Tailscale ones
//! ([`reachable_peer`]):
//!
//! - `GET /` and `GET /phone.html`: the phone page, `phone.html` of the phone root (the UI build's folder); the test
//!   page (`phone_test.html`) instead when there is no root or no such file, so the server is still useful.
//! - `GET /test`: the test page, to pair and see the live data, whatever the root has.
//! - `GET /assets/…` and the root's other static files (also `HEAD`, and byte ranges: iOS plays no media from a
//!   server that doesn't answer `Range`): no token (the page has to load before it pairs). Never
//!   `index.html` or `cabin.html` (the PC window's and the truck screen's pages), and never a name the routes below
//!   use: a file in the root can't shadow them.
//! - `POST /pair` `{"code":"123456"}`: `{"token":"<32 hex>"}` for the code the PC window shows ([`Pairing`]), 403
//!   for a wrong one, 429 after too many wrong ones.
//! - `GET /events?token=…`: Server-Sent Events, each `data: <the cabin's own JSON>`: first the latest of each type,
//!   then each as it comes; telemetry at most 10 a second.
//! - `GET /maps/<folder>/<file>` (the token as `?token=` or `Authorization: Bearer`): the current map's files.
//! - `POST /media` `{"action":"playPause"|"next"|"previous"}` (phone_media.rs; the same checks as `/route`): the cab's own
//!   music keys, from the phone. What plays comes the other way, as the `nowPlaying` message.
//! - `GET /screen?token=…` (phone_screen.rs): the truck screen itself, as JPEGs one after another
//!   (`multipart/x-mixed-replace`, an `<img>`'s), only while the player lets phones see it (the PC window's switch):
//!   403 otherwise. `GET /screen/state` (the token as `Authorization: Bearer`) says whether they may, `{"allowed":true}`.
//! - `POST /screen/input` `{"kind":"down"|"move"|"up"|"wheel","x":0..1,"y":0..1,"dy":…}` (checked as `/media`): the
//!   phone's taps and drags on the truck screen, done by the host as the screen's pointer.
//! - `POST /route` `{"action":"go"|"addStop"|"end","node":"<hex>"}` (phone_route.rs; the token only as
//!   `Authorization: Bearer`, never in the URL, which a write must not put in a log or a history; an `Origin` header, if
//!   there is one, must be this server's own; `Content-Type: application/json`): sets the game's route as the cab's
//!   own place card does, `{"answer":"done"}` (or why not: `onJob`, `full`, `noAnswer`, ...; `ownWay`) once the game has
//!   answered, which takes up to 40 s. 401 not paired, 403 another origin, 415 not JSON, 400 a request that isn't one,
//!   409 another change is still on its way, 429 too many in a minute.
//!
//! The `map` message reaches a phone with one field more than the cabin's: `url`, the map folder's address on this
//! server (`"/maps/<folder, URL-encoded>"`, `null` with no map), where the cabin's page puts `https://haulnav.maps/`
//! before `folder`.
//!
//! The PC window pairs a phone with a QR code of `<address>/#pair=<code>`: the code rides in the URL's fragment,
//! which a browser never sends, and the page removes it at once. Whether Windows Firewall lets a phone in is
//! firewall.rs's, shown in [`PhoneStatus::firewall`].
//!
//! Text files (the page's code and styles, the map's JSON and tiles) go gzipped to a phone that accepts it
//! (phone_compress.rs); ranges, heads and what is packed already are sent as they are.
//!
//! https is opt-in (phone_tls.rs): with it on, the same port answers TLS too (by the first byte of a connection) and
//! `GET /cab-deck.crt` gives the certificate authority to install on the phone.

use std::borrow::Cow;
use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use crate::firewall;
use crate::phone_compress::{self, GzipCache};
use crate::phone_media::{self, MediaAction, PhoneMedia};
use crate::phone_route::{self, PhoneRouteRequest, PhoneRoutes, PhoneStep, Refused};
use crate::phone_screen::{self, ScreenFeed};
use crate::phone_tls::{self, Tls};

/// The port the phone's page is on, unless something else has it: then one of the next few ([`PORTS_TRIED`]).
pub const DEFAULT_PORT: u16 = 8765;
const PORTS_TRIED: u16 = 5;

/// The message types a phone is sent, in the order the latest of each is sent to a phone that connects: the map
/// and the game first, the route before what's along it. An allow-list: whatever else the cabin is told (accounts,
/// music, settings, keys, the pointer, typing) never leaves the PC.
pub const FORWARDED: [&str; 17] = [
    "map",
    "game",
    "gameShown",
    "units",
    "timeZones",
    "mapBlock",
    "garages",
    "truck",
    "job",
    "telemetry",
    "weather",
    "nearby",
    "route",
    "routePaths",
    "routeStops",
    "routeNext",
    "nowPlaying",
];
/// What belongs to the route last sent: a new `route` makes them stale (the new route's own follow it).
const ALONG_THE_ROUTE: [&str; 3] = ["routePaths", "routeStops", "routeNext"];

/// A phone is sent telemetry at most this often, 20 a second (the host makes it every 50 ms, as the cabin gets
/// it): the phone's map moves as smoothly as the app's. Only the latest is kept, never queued.
const TELEMETRY_EVERY: Duration = Duration::from_millis(50);
/// A comment on an events stream with nothing else to send this long: proxies and phones keep it open, and a
/// phone gone is found out.
const KEEP_ALIVE_EVERY: Duration = Duration::from_secs(15);
/// Messages (other than telemetry) waiting for one phone: a phone further behind than this is dropped.
const QUEUE_LIMIT: usize = 256;
const MAX_PHONES: usize = 8;
const MAX_CONNECTIONS: usize = 64;
/// Connections one address may hold at once: a client that drips its request can't fill [`MAX_CONNECTIONS`] alone. (A
/// phone's page has its events stream, a few files in parallel and a route request open at most.)
const MAX_PER_PEER: usize = 12;
/// How long a read may wait, and a write to a phone.
const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// How long a whole request (head and body) may take to arrive, however it is dripped: a read's own timeout restarts
/// with every byte.
const REQUEST_WITHIN: Duration = Duration::from_secs(10);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_HEADER: usize = 8 * 1024;
const MAX_BODY: usize = 1024;
/// Wrong codes allowed in a minute, from one address and in all.
const TRIES_PER_PEER: usize = 5;
const TRIES_IN_ALL: usize = 30;
const TRIES_WINDOW: Duration = Duration::from_secs(60);
/// Phones paired at once (in memory only): the oldest's token goes past this.
const MAX_TOKENS: usize = 16;

const TEST_PAGE: &str = include_str!("phone_test.html");
/// What the real phone page (a Vite build using MapLibre GL) may load: its own files, inline styles (MapLibre sets
/// them), images and fonts also as `data:`/`blob:`, MapLibre's workers from blobs, its silent keep-awake video
/// (its own file, or a `blob:` if that fails). Nothing from elsewhere.
const PAGE_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
                        img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; \
                        worker-src 'self' blob:; child-src blob:; media-src 'self' blob:; object-src 'none'; \
                        base-uri 'none'; frame-ancestors 'none'";
/// The test page's own, for its inline script.
const TEST_PAGE_CSP: &str = "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'";
/// The first parts of a path the routes of the API answer: never served as a file of the phone root.
const RESERVED: [&str; 5] = ["pair", "events", "maps", "route", "screen"];
/// The root's pages that aren't for phones: the PC window's and the truck screen's.
const NOT_FOR_PHONES: [&str; 2] = ["index.html", "cabin.html"];

/// The phone server as the PC window shows it (`Status::phone`).
#[derive(Clone, Debug, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneStatus {
    /// Where a phone opens it, `http://<the PC's address on the home network>:<port>` (`None`: not listening, or
    /// the PC's address not found).
    pub url: Option<String>,
    /// Where a phone away from home opens it, over Tailscale: `http://<the PC's Tailscale address>:<port>` (`None`:
    /// Tailscale isn't running here, or the server isn't listening). The host looks again each second, so it appears
    /// when Tailscale starts.
    pub tailscale_url: Option<String>,
    /// The same server over https (`https://<address>:<port>`), once the player has turned that on in the PC window
    /// (phone_tls.rs); `None` while it is off, or when it could not be started (`secure_error`).
    pub secure_url: Option<String>,
    /// Why https could not be started, if it was asked for and could not.
    pub secure_error: Option<String>,
    /// The 6 digits a phone pairs with.
    pub code: String,
    /// Phones connected now.
    pub clients: usize,
    /// Why the server isn't listening, if it isn't.
    pub error: Option<String>,
    /// Whether Windows Firewall lets a phone in. The host fills it in from [`firewall::Watch`] each second; here
    /// it's [`firewall::Firewall::Unknown`].
    pub firewall: firewall::Firewall,
    /// Whether Windows Firewall lets a phone in over Tailscale (its own rule, firewall.rs); `None` without a Tailscale
    /// address, and then not in the JSON at all.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tailscale_firewall: Option<firewall::TailscaleFirewall>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

// ---------------------------------------------------------------------------------------------------------------
// Hub

/// The cabin page's messages for the phones: the latest of each type and each phone's queue.
#[derive(Default)]
pub struct PhoneHub {
    state: Mutex<HubState>,
    /// The phones' route requests (phone_route.rs), apart from `state`: the host's loop and every phone's connection
    /// thread take it, and a message to the phones never waits for it.
    routes: Mutex<PhoneRoutes>,
    /// The phones' music requests (phone_media.rs), the same way.
    media: Mutex<PhoneMedia>,
    /// The truck screen for the phones and their taps on it (phone_screen.rs): the host's loop fills and empties it.
    pub screen: Arc<ScreenFeed>,
}

#[derive(Default)]
struct HubState {
    /// The latest message of each [`FORWARDED`] type (by its index), as phones are sent it.
    latest: [Option<Arc<str>>; FORWARDED.len()],
    phones: Vec<Arc<Phone>>,
    /// The map folder the latest `map` message names: the only one `/maps/` serves.
    folder: Option<String>,
}

impl PhoneHub {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    /// One message the host posts to the cabin page. Kept and passed on if phones may see it, dropped otherwise.
    /// Never waits on a phone: it only takes short locks no network write holds.
    pub fn publish(&self, json: &str) {
        let Some(kind) = forwarded_kind(json) else { return };
        let (message, folder): (Arc<str>, _) = if FORWARDED[kind] == "map" {
            match phone_map_message(json) {
                Some((message, folder)) => (message.into(), Some(folder)),
                None => return,
            }
        } else {
            (json.into(), None)
        };
        let mut state = lock(&self.state);
        if let Some(folder) = folder {
            state.folder = folder;
        }
        if FORWARDED[kind] == "route" {
            for along in ALONG_THE_ROUTE {
                state.latest[index_of(along)] = None;
            }
        }
        state.latest[kind] = Some(message.clone());
        let telemetry = FORWARDED[kind] == "telemetry";
        state.phones.retain(|phone| phone.offer(telemetry, &message));
    }

    /// Phones connected now.
    pub fn clients(&self) -> usize {
        lock(&self.state).phones.len()
    }

    /// A phone's request to set the game's route: its answer arrives on the receiver ([`PhoneRoutes::ask`]).
    fn ask_route(&self, request: PhoneRouteRequest, now: Instant) -> Result<(u32, mpsc::Receiver<String>), Refused> {
        lock(&self.routes).ask_with_id(request, now)
    }

    /// The phone stopped waiting for request `id`: drop it and its steps (phone_route.rs).
    fn cancel_route(&self, id: u32) {
        lock(&self.routes).cancel(id);
    }

    /// What the host does next for the phones' route requests (lib.rs asks every pass of its loop).
    pub fn route_steps(&self, now: Instant) -> Vec<PhoneStep> {
        lock(&self.routes).take_steps(now)
    }

    /// A message about to be posted to the cab's page: whether it answers a phone's route request (and is not for the
    /// page). Most messages carry no id, which a look at their text sees before anything is parsed.
    pub fn intercept_route(&self, json: &str) -> bool {
        json.contains("\"id\":") && lock(&self.routes).intercept(json)
    }

    /// A phone's request for the music (play or pause, next, previous), kept for the host's loop.
    fn ask_media(&self, action: MediaAction, now: Instant) -> Result<(), Refused> {
        lock(&self.media).ask(action, now)
    }

    /// What the host does for the phones' music requests (lib.rs asks every pass of its loop).
    pub fn media_actions(&self) -> Vec<MediaAction> {
        lock(&self.media).take()
    }

    /// The map folder phones may fetch from, as the latest `map` message named it.
    fn folder(&self) -> Option<String> {
        lock(&self.state).folder.clone()
    }

    /// A phone connecting: its queue, starting with the latest of each type.
    fn subscribe(&self) -> Arc<Phone> {
        let mut state = lock(&self.state);
        let phone = Arc::new(Phone::default());
        lock(&phone.queue).others.extend(state.latest.iter().flatten().cloned());
        state.phones.push(phone.clone());
        phone
    }

    fn unsubscribe(&self, phone: &Arc<Phone>) {
        lock(&self.state).phones.retain(|other| !Arc::ptr_eq(other, phone));
    }
}

fn index_of(kind: &str) -> usize {
    FORWARDED.iter().position(|&forwarded| forwarded == kind).unwrap_or(0)
}

/// Which [`FORWARDED`] type a message is, if it is one.
fn forwarded_kind(json: &str) -> Option<usize> {
    #[derive(serde::Deserialize)]
    struct Head<'a> {
        #[serde(borrow, rename = "type")]
        kind: Option<Cow<'a, str>>,
    }
    let head: Head = serde_json::from_str(json).ok()?;
    let kind = head.kind?;
    FORWARDED.iter().position(|&forwarded| forwarded == kind)
}

/// The `map` message for a phone: the cabin's, with `url` the folder's address here (`/maps/<folder>`, `null`
/// with none); and the folder.
fn phone_map_message(json: &str) -> Option<(String, Option<String>)> {
    let mut message: serde_json::Value = serde_json::from_str(json).ok()?;
    let folder = message.get("folder").and_then(serde_json::Value::as_str).map(str::to_owned);
    let url = folder.as_deref().map(|folder| format!("/maps/{}", percent_encode(folder)));
    message.as_object_mut()?.insert("url".into(), url.into());
    Some((message.to_string(), folder))
}

/// One phone's messages waiting to be written to it.
#[derive(Default)]
struct Phone {
    queue: Mutex<Queue>,
    ready: Condvar,
}

#[derive(Default)]
struct Queue {
    /// The latest telemetry not sent yet: only ever the latest.
    telemetry: Option<Arc<str>>,
    others: VecDeque<Arc<str>>,
    /// Fallen behind (or its stream ended): dropped.
    closed: bool,
}

/// What's due to be written to a phone now.
#[derive(Debug, Default, PartialEq)]
struct Batch {
    messages: Vec<Arc<str>>,
    telemetry: bool,
}

impl Phone {
    /// A message for this phone; `false`: it has fallen behind and is dropped.
    fn offer(&self, telemetry: bool, message: &Arc<str>) -> bool {
        let mut queue = lock(&self.queue);
        if queue.closed {
            return false;
        }
        if telemetry {
            queue.telemetry = Some(message.clone());
        } else if queue.others.len() >= QUEUE_LIMIT {
            queue.closed = true;
            drop(queue);
            self.ready.notify_all();
            return false;
        } else {
            queue.others.push_back(message.clone());
        }
        drop(queue);
        self.ready.notify_one();
        true
    }

    /// What's due, waiting up to `wait` for something: everything queued, and the telemetry once
    /// [`TELEMETRY_EVERY`] has passed since `last_telemetry`. `None`: the phone is dropped.
    fn take(&self, last_telemetry: Instant, wait: Duration) -> Option<Batch> {
        let deadline = Instant::now() + wait;
        let mut queue = lock(&self.queue);
        loop {
            if queue.closed {
                return None;
            }
            let now = Instant::now();
            let telemetry_due = last_telemetry + TELEMETRY_EVERY;
            let mut batch = Batch { messages: queue.others.drain(..).collect(), telemetry: false };
            if now >= telemetry_due
                && let Some(telemetry) = queue.telemetry.take()
            {
                batch.messages.push(telemetry);
                batch.telemetry = true;
            }
            if !batch.messages.is_empty() || now >= deadline {
                return Some(batch);
            }
            let until = if queue.telemetry.is_some() { deadline.min(telemetry_due) } else { deadline };
            queue = self.ready.wait_timeout(queue, until - now).unwrap_or_else(PoisonError::into_inner).0;
        }
    }

    fn close(&self) {
        lock(&self.queue).closed = true;
        self.ready.notify_all();
    }
}

/// One message as a Server-Sent Event: each of its lines a `data:` line (the cabin's JSON has none but one).
fn sse_event(message: &str) -> String {
    let mut event = String::with_capacity(message.len() + 8);
    for line in message.split('\n') {
        event.push_str("data: ");
        event.push_str(line.strip_suffix('\r').unwrap_or(line));
        event.push('\n');
    }
    event.push('\n');
    event
}

// ---------------------------------------------------------------------------------------------------------------
// Pairing

/// The code phones pair with and the tokens they were given. One for the whole of Cab Deck's run
/// ([`Pairing::process`]): the host started again (its browser gone, the cab on another GPU) keeps its code and
/// its phones; Cab Deck started again makes a new code, and forgets the phones.
pub struct Pairing {
    code: String,
    tokens: Mutex<VecDeque<String>>,
    tries: Mutex<Tries>,
}

#[derive(Default)]
struct Tries {
    by_peer: HashMap<IpAddr, VecDeque<Instant>>,
    all: VecDeque<Instant>,
}

#[derive(Debug, PartialEq)]
enum Paired {
    Token(String),
    Wrong,
    TooMany,
}

impl Pairing {
    /// A fresh code (`None`: Windows gave no random numbers).
    pub fn new() -> Option<Self> {
        Some(Self::with_code(random_code()?))
    }

    pub(crate) fn with_code(code: String) -> Self {
        Self { code, tokens: Mutex::default(), tries: Mutex::default() }
    }

    /// This run of Cab Deck's.
    pub fn process() -> Option<Arc<Self>> {
        static PAIRING: OnceLock<Option<Arc<Pairing>>> = OnceLock::new();
        PAIRING.get_or_init(|| Self::new().map(Arc::new)).clone()
    }

    pub fn code(&self) -> &str {
        &self.code
    }

    /// A phone at `peer` gives `code`: a token if it's right, unless it has been wrong too often lately.
    fn pair(&self, peer: IpAddr, code: &str, now: Instant) -> Paired {
        let peer = plain_address(peer);
        let mut tries = lock(&self.tries);
        let recent = |at: &Instant| now.saturating_duration_since(*at) < TRIES_WINDOW;
        tries.all.retain(recent);
        tries.by_peer.retain(|_, times| {
            times.retain(recent);
            !times.is_empty()
        });
        if tries.all.len() >= TRIES_IN_ALL
            || tries.by_peer.get(&peer).is_some_and(|times| times.len() >= TRIES_PER_PEER)
        {
            return Paired::TooMany;
        }
        if !same(code.as_bytes(), self.code.as_bytes()) {
            tries.all.push_back(now);
            tries.by_peer.entry(peer).or_default().push_back(now);
            return Paired::Wrong;
        }
        drop(tries);
        let Some(token) = random_bytes::<16>().map(|bytes| hex(&bytes)) else { return Paired::Wrong };
        let mut tokens = lock(&self.tokens);
        if tokens.len() >= MAX_TOKENS {
            tokens.pop_front();
        }
        tokens.push_back(token.clone());
        Paired::Token(token)
    }

    /// Whether `token` is one a phone was given.
    fn knows(&self, token: &str) -> bool {
        // Every token compared, each in constant time: how long it takes says nothing of which is nearest.
        lock(&self.tokens).iter().fold(false, |known, given| known | same(token.as_bytes(), given.as_bytes()))
    }
}

/// Whether `a` and `b` are the same, in a time that depends only on their lengths (which aren't secret).
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |differ, (x, y)| differ | (x ^ y)) == 0
}

fn random_bytes<const N: usize>() -> Option<[u8; N]> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).ok()?;
    Some(bytes)
}

/// Six random digits, each code as likely as any other.
fn random_code() -> Option<String> {
    // The largest multiple of a million that fits: numbers past it would favour the low codes.
    const LIMIT: u32 = u32::MAX - u32::MAX % 1_000_000;
    loop {
        let number = u32::from_le_bytes(random_bytes::<4>()?);
        if number < LIMIT {
            return Some(format!("{:06}", number % 1_000_000));
        }
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

// ---------------------------------------------------------------------------------------------------------------
// Addresses

/// Whether a peer is on the home network (or this PC): loopback, the private ranges (10/8, 172.16/12,
/// 192.168/16) and link-local (169.254/16); IPv6's loopback, unique-local (fc00::/7) and link-local (fe80::/10).
/// Anything else is refused (a router forwarding the port from the internet, say).
pub fn on_lan(address: IpAddr) -> bool {
    match plain_address(address) {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            let first = v6.segments()[0];
            v6.is_loopback() || first & 0xfe00 == 0xfc00 || first & 0xffc0 == 0xfe80
        }
    }
}

/// Whether an address is one Tailscale gives: IPv4 100.64.0.0/10 (the carrier-grade NAT range it takes its addresses
/// from) or IPv6 `fd7a:115c:a1e0::/48`. The range is not Tailscale's alone (an internet provider may use 100.64/10
/// inside its own network), which is why the firewall rule for it ([`firewall::TAILSCALE_RULE_NAME`]) names the range
/// and the phone still needs the pairing code: the address says where a phone came from, never who it is.
pub fn is_tailscale(address: IpAddr) -> bool {
    match plain_address(address) {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            a == 100 && b & 0xc0 == 0x40
        }
        IpAddr::V6(v6) => v6.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0],
    }
}

/// Whether a peer may be answered: the home network ([`on_lan`]) or the owner's Tailscale network ([`is_tailscale`]).
/// A phone away from home reaches the PC by its Tailscale address, and only a device signed in to the same tailnet
/// can send to it (Tailscale drops anyone else's packets before they get here).
pub fn reachable_peer(address: IpAddr) -> bool {
    on_lan(address) || is_tailscale(address)
}

/// The PC's Tailscale address: the one Windows would send from to reach `100.100.100.100` (Tailscale's own address
/// for its DNS, routed only into the tailnet; a UDP socket "connected" sends nothing), if it is a Tailscale one. `None`
/// when Tailscale isn't installed or isn't connected.
pub fn tailscale_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(100, 100, 100, 100), 53)).ok()?;
    let address = socket.local_addr().ok()?.ip();
    is_tailscale(address).then_some(address)
}

/// An IPv4 address as itself, also when it comes IPv6-mapped (`::ffff:192.168.1.5`).
fn plain_address(address: IpAddr) -> IpAddr {
    match address {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(address, IpAddr::V4),
        v4 => v4,
    }
}

/// The PC's address on the home network: the one Windows would send from to reach another network (a UDP socket
/// "connected", which sends nothing), if it's a home network's.
pub fn lan_address() -> Option<IpAddr> {
    let towards: [SocketAddr; 3] = [
        (Ipv4Addr::new(8, 8, 8, 8), 53).into(),
        (Ipv4Addr::new(192, 168, 0, 1), 9).into(),
        (Ipv4Addr::new(10, 0, 0, 1), 9).into(),
    ];
    towards.iter().find_map(|&towards| {
        let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
        socket.connect(towards).ok()?;
        let address = socket.local_addr().ok()?.ip();
        (on_lan(address) && !address.is_loopback() && !address.is_unspecified()).then_some(address)
    })
}

/// Whether a request's `Origin` is this server's own (`http://<the Host it was sent to>`), or there is none (a page's
/// own `fetch` of its own server sends one; a tool such as curl doesn't). A page on another site (a browser on the same
/// network, or a phone's other tab) sends its own, and is refused whatever token it has.
fn origin_allowed(origin: Option<&str>, host: Option<&str>) -> bool {
    match (origin, host) {
        (None, _) => true,
        (Some(origin), Some(host)) => {
            origin.strip_prefix("http://").is_some_and(|name| name.eq_ignore_ascii_case(host))
        }
        (Some(_), None) => false,
    }
}

/// Whether a `Content-Type` header is JSON (`application/json`, with or without parameters such as the charset).
fn is_json(content_type: Option<&str>) -> bool {
    content_type
        .and_then(|value| value.split(';').next())
        .is_some_and(|media| media.trim().eq_ignore_ascii_case("application/json"))
}

/// Whether a request's `Host` names an address, this PC or a Tailscale name, not another name: a web page can't then
/// point a name of its own at the PC and read the server as its own (DNS rebinding). A name ending `.ts.net` is
/// Tailscale's MagicDNS: Tailscale makes such a name for a device and it answers with that device's tailnet address
/// (100.64/10), never an address a page's owner picks, so a web page can't make one point at this PC's home address
/// or loopback; and a phone away from home may open the PC by that name.
fn host_allowed(host: Option<&str>) -> bool {
    let Some(host) = host else { return true };
    let name = if let Some(rest) = host.strip_prefix('[') {
        match rest.split_once(']') {
            Some((v6, _)) => return v6.parse::<Ipv6Addr>().is_ok(),
            None => return false,
        }
    } else {
        host.rsplit_once(':').map_or(host, |(name, _)| name)
    };
    name.eq_ignore_ascii_case("localhost") || name.parse::<Ipv4Addr>().is_ok() || is_magic_dns_name(name)
}

/// A host name in Tailscale's `.ts.net`: plain DNS labels (letters, digits, `-`), at least one before the suffix.
fn is_magic_dns_name(name: &str) -> bool {
    let name = name.strip_suffix('.').unwrap_or(name);
    let Some((front, suffix)) = name.len().checked_sub(".ts.net".len()).and_then(|at| name.split_at_checked(at)) else {
        return false;
    };
    suffix.eq_ignore_ascii_case(".ts.net")
        && !front.is_empty()
        && front
            .split('.')
            .all(|label| !label.is_empty() && label.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-'))
}

// ---------------------------------------------------------------------------------------------------------------
// Paths

/// The file `/maps/<path>` names: in `folder` (the current map's) of `maps`, plain names only (no `..`, no root,
/// drive, backslash or `:`), and still inside it once Windows resolves it.
fn map_file(maps: &Path, folder: Option<&str>, path: &str) -> Option<PathBuf> {
    let relative = plain_relative(path)?;
    let mut parts = relative.components();
    let first = parts.next()?;
    if Some(first.as_os_str()) != folder.map(std::ffi::OsStr::new) || parts.next().is_none() {
        return None;
    }
    inside(maps, &relative)
}

/// The file a request for `path` names in the phone `root`: the page and its assets, plain names only as for
/// [`map_file`], and none of [`RESERVED`] (the API's) or [`NOT_FOR_PHONES`] (by any case: Windows doesn't tell them
/// apart).
fn static_file(root: &Path, path: &str) -> Option<PathBuf> {
    let relative = plain_relative(path)?;
    let first = relative.components().next()?.as_os_str().to_str()?;
    if RESERVED.iter().any(|reserved| first.eq_ignore_ascii_case(reserved)) {
        return None;
    }
    let top_level = relative.components().count() == 1;
    if top_level && NOT_FOR_PHONES.iter().any(|page| first.eq_ignore_ascii_case(page)) {
        return None;
    }
    inside(root, &relative)
}

/// `path` as a relative path of plain names: percent-decoded, with no `..` or `.`, root, drive, backslash, `:` or
/// NUL. Nothing (`None`) for an empty one.
fn plain_relative(path: &str) -> Option<PathBuf> {
    if path.contains('\\') {
        return None;
    }
    let decoded = percent_decode(path)?;
    if decoded.contains(['\\', ':', '\0']) || decoded.split('/').any(|part| part == "." || part == "..") {
        return None;
    }
    let relative = PathBuf::from(decoded.trim_start_matches('/'));
    let plain = relative.components().all(|part| matches!(part, Component::Normal(_)));
    (plain && relative.components().next().is_some()).then_some(relative)
}

/// The file `relative` is in `base`, if it is one, and still inside `base` once Windows resolves it (a link or
/// a short name can't take it out).
fn inside(base: &Path, relative: &Path) -> Option<PathBuf> {
    let root = base.canonicalize().ok()?;
    let file = base.join(relative).canonicalize().ok()?;
    (file.starts_with(&root) && file.is_file()).then_some(file)
}

fn percent_decode(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            byte => {
                out.push(byte);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

/// As JavaScript's `encodeURIComponent`, near enough: all but letters, digits and `-_.~`.
fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn content_type(file: &Path) -> &'static str {
    let extension = file.extension().and_then(|extension| extension.to_str()).map(str::to_ascii_lowercase);
    match extension.as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript",
        Some("css") => "text/css",
        Some("json" | "map") => "application/json",
        Some("webmanifest") => "application/manifest+json",
        Some("svg") => "image/svg+xml",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("wasm") => "application/wasm",
        Some("geojson") => "application/geo+json",
        Some("pbf") => "application/x-protobuf",
        Some("png") => "image/png",
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("m4a") => "audio/mp4",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        Some("wav") => "audio/wav",
        _ => "application/octet-stream",
    }
}

/// How long a phone keeps a map's file: a tile folder (`tiles-<time>`) never changes (each build writes a new
/// one), so for good; the rest (the manifest, `map.json`, above all) is asked again each time.
fn cache_control(path: &Path, maps: &Path) -> &'static str {
    let in_tiles = path
        .strip_prefix(maps)
        .ok()
        .and_then(|relative| relative.components().nth(1))
        .is_some_and(|part| part.as_os_str().to_string_lossy().starts_with("tiles-"));
    if in_tiles { "private, max-age=31536000, immutable" } else { "no-cache" }
}

/// How long a phone keeps a file of the phone root: what a build puts under `assets/` has the hash of its content
/// in its name, so for good; the rest (the page itself, above all) is asked again each time.
fn static_cache_control(path: &str) -> &'static str {
    if path.starts_with("/assets/") { "public, max-age=31536000, immutable" } else { "no-cache" }
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP

struct Request {
    method: String,
    path: String,
    query: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(header, _)| header.eq_ignore_ascii_case(name)).map(|(_, value)| value.as_str())
    }

    fn query(&self, name: &str) -> Option<String> {
        self.query.split('&').find_map(|pair| {
            let (key, value) = pair.split_once('=')?;
            (key == name).then(|| percent_decode(value)).flatten()
        })
    }

    /// The token given, in the query or as `Authorization: Bearer`.
    fn token(&self) -> Option<String> {
        self.query("token").or_else(|| self.bearer())
    }

    /// The token given as `Authorization: Bearer`, and only so: a write takes no token in its URL (which lands in logs and
    /// histories).
    fn bearer(&self) -> Option<String> {
        let value = self.header("authorization")?;
        let (scheme, token) = value.split_once(' ')?;
        scheme.eq_ignore_ascii_case("bearer").then(|| token.trim().to_owned())
    }
}

/// A connection read until a deadline: no read is made past it.
struct ByDeadline<'a, S> {
    stream: &'a mut S,
    deadline: Instant,
}

impl<S: Read> Read for ByDeadline<'_, S> {
    /// Refuses once the deadline has passed. Each read still waits at most the socket's [`READ_TIMEOUT`], so a request
    /// dripped in is cut off by the deadline plus one read's wait, over a plain socket or a TLS one alike.
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if Instant::now() >= self.deadline {
            return Err(io::ErrorKind::TimedOut.into());
        }
        self.stream.read(buffer)
    }
}

/// A request off `stream`: its head (at most [`MAX_HEADER`]) and its body (at most [`MAX_BODY`]).
fn read_request(stream: &mut impl Read) -> Option<Request> {
    let mut buffer = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    let head_end = loop {
        if let Some(at) = buffer.windows(4).position(|window| window == b"\r\n\r\n") {
            break at;
        }
        if buffer.len() > MAX_HEADER {
            return None;
        }
        let read = stream.read(&mut chunk).ok()?;
        if read == 0 {
            return None;
        }
        buffer.extend_from_slice(&chunk[..read]);
    };
    let head = std::str::from_utf8(&buffer[..head_end]).ok()?;
    let mut lines = head.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, target) = (first.next()?.to_owned(), first.next()?);
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let headers: Vec<(String, String)> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim().to_owned(), value.trim().to_owned()))
        .collect();
    let length = headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .map_or(Some(0), |(_, value)| value.parse::<usize>().ok())?;
    if length > MAX_BODY {
        return None;
    }
    let mut body = buffer[head_end + 4..].to_vec();
    while body.len() < length {
        let read = stream.read(&mut chunk).ok()?;
        if read == 0 {
            return None;
        }
        body.extend_from_slice(&chunk[..read]);
    }
    body.truncate(length);
    Some(Request { method, path: path.to_owned(), query: query.to_owned(), headers, body })
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        206 => "Partial Content",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        415 => "Unsupported Media Type",
        416 => "Range Not Satisfiable",
        429 => "Too Many Requests",
        503 => "Service Unavailable",
        _ => "Internal Server Error",
    }
}

/// A response's head: the status, `Content-Type`, the length if known, and `extra` headers (each ending `\r\n`).
/// Every connection closes after its one response.
fn head(status: u16, content_type: &str, length: Option<u64>, extra: &str) -> String {
    let length = length.map(|length| format!("Content-Length: {length}\r\n")).unwrap_or_default();
    format!(
        "HTTP/1.1 {status} {}\r\nContent-Type: {content_type}\r\n{length}Connection: close\r\n\
         X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n{extra}\r\n",
        reason(status)
    )
}

fn respond(stream: &mut impl Write, status: u16, content_type: &str, body: &[u8], extra: &str) -> io::Result<()> {
    stream.write_all(head(status, content_type, Some(body.len() as u64), extra).as_bytes())?;
    stream.write_all(body)?;
    stream.flush()
}

fn respond_json(stream: &mut impl Write, status: u16, body: &serde_json::Value) -> io::Result<()> {
    respond(stream, status, "application/json", body.to_string().as_bytes(), "Cache-Control: no-store\r\n")
}

/// What a `Range` header asks of a file `total` bytes long.
#[derive(Debug, PartialEq)]
enum ByteRange {
    /// No range, or one to ignore (several, or malformed: the RFC lets a server send the whole file): a 200.
    Whole,
    /// These bytes, both ends included and `end` inside the file: a 206.
    Part { start: u64, end: u64 },
    /// Nothing of the file is in it: a 416.
    Unsatisfiable,
}

/// `bytes=a-b`, `bytes=a-` or `bytes=-n` (the last `n` bytes) of a file `total` bytes long.
fn byte_range(header: Option<&str>, total: u64) -> ByteRange {
    let Some(header) = header else { return ByteRange::Whole };
    let Some((unit, spec)) = header.trim().split_once('=') else { return ByteRange::Whole };
    if !unit.trim().eq_ignore_ascii_case("bytes") || spec.contains(',') {
        return ByteRange::Whole;
    }
    let number = |text: &str| -> Option<u64> {
        if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) { None } else { text.parse().ok() }
    };
    let Some((first, last)) = spec.split_once('-') else { return ByteRange::Whole };
    let (first, last) = (first.trim(), last.trim());
    if first.is_empty() {
        // The last `n` bytes.
        return match number(last) {
            None => ByteRange::Whole,
            Some(0) => ByteRange::Unsatisfiable,
            Some(_) if total == 0 => ByteRange::Unsatisfiable,
            Some(n) => ByteRange::Part { start: total.saturating_sub(n), end: total - 1 },
        };
    }
    let Some(start) = number(first) else { return ByteRange::Whole };
    let end = if last.is_empty() {
        u64::MAX
    } else {
        match number(last) {
            Some(end) if end >= start => end,
            _ => return ByteRange::Whole,
        }
    };
    if start >= total {
        return ByteRange::Unsatisfiable;
    }
    ByteRange::Part { start, end: end.min(total - 1) }
}

// ---------------------------------------------------------------------------------------------------------------
// Server

/// The server, listening until dropped: dropping it stops it and waits for its listener to close (the host started
/// again listens on the same port).
pub struct PhoneServer {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    port: u16,
    shared: Arc<Shared>,
}

/// What every connection's thread shares.
struct Shared {
    hub: Arc<PhoneHub>,
    pairing: Arc<Pairing>,
    maps: PathBuf,
    /// The phone page's folder (`phone.html` and its files), if the host has one.
    root: Option<PathBuf>,
    stop: Arc<AtomicBool>,
    connections: AtomicUsize,
    /// The phone root's files, gzipped once (phone_compress.rs).
    gzip: GzipCache,
    /// Connections open now, by address ([`MAX_PER_PEER`]).
    peers: Mutex<std::collections::HashMap<IpAddr, usize>>,
    /// https, while the player has it on (phone_tls.rs): a connection that begins a TLS handshake is served with it.
    tls: Mutex<Option<Arc<Tls>>>,
}

impl Shared {
    /// Counts a connection from `peer`: false, and none counted, if it holds [`MAX_PER_PEER`] already.
    fn admit(&self, peer: IpAddr) -> bool {
        let mut peers = lock(&self.peers);
        let held = peers.entry(peer).or_insert(0);
        if *held >= MAX_PER_PEER {
            return false;
        }
        *held += 1;
        true
    }

    /// A connection from `peer` is over.
    fn release(&self, peer: IpAddr) {
        let mut peers = lock(&self.peers);
        if let Some(held) = peers.get_mut(&peer) {
            *held = held.saturating_sub(1);
            if *held == 0 {
                peers.remove(&peer);
            }
        }
    }
}

impl PhoneServer {
    /// Listening on every address of the PC, on [`DEFAULT_PORT`] or one of the few after it.
    pub fn start(hub: Arc<PhoneHub>, pairing: Arc<Pairing>, maps: PathBuf, root: Option<PathBuf>) -> io::Result<Self> {
        let addresses: Vec<SocketAddr> =
            (DEFAULT_PORT..DEFAULT_PORT + PORTS_TRIED).map(|port| (Ipv4Addr::UNSPECIFIED, port).into()).collect();
        Self::start_on(&addresses, hub, pairing, maps, root)
    }

    /// Listening on the first of `addresses` free.
    pub(crate) fn start_on(
        addresses: &[SocketAddr],
        hub: Arc<PhoneHub>,
        pairing: Arc<Pairing>,
        maps: PathBuf,
        root: Option<PathBuf>,
    ) -> io::Result<Self> {
        let mut failure = io::Error::new(io::ErrorKind::AddrInUse, "no port to listen on");
        let listener = addresses
            .iter()
            .find_map(|address| TcpListener::bind(address).map_err(|error| failure = error).ok())
            .ok_or(failure)?;
        listener.set_nonblocking(true)?;
        let port = listener.local_addr()?.port();
        let stop = Arc::new(AtomicBool::new(false));
        let shared = Arc::new(Shared {
            hub,
            pairing,
            maps,
            root,
            stop: stop.clone(),
            connections: AtomicUsize::new(0),
            gzip: GzipCache::default(),
            peers: Default::default(),
            tls: Mutex::new(None),
        });
        let thread = std::thread::Builder::new().name("cabdeck-phone-server".into()).spawn({
            let shared = shared.clone();
            move || accept(listener, shared)
        })?;
        Ok(Self { stop, thread: Some(thread), port, shared })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// Turns https on (`Some`) or off (`None`) for the connections that come next: the same port answers both, by
    /// the first byte of each connection.
    pub(crate) fn set_tls(&self, tls: Option<Arc<Tls>>) {
        *lock(&self.shared.tls) = tls;
    }

    /// Turns https on or off from the setting: on, the authority is read (or made) in `dir` and a leaf made for the
    /// PC's address. The address a phone opens it by, if on and found.
    pub fn set_secure(&self, dir: Option<&Path>) -> io::Result<Option<String>> {
        let Some(dir) = dir else {
            self.set_tls(None);
            return Ok(None);
        };
        let address = lan_address();
        let addresses: Vec<IpAddr> = address.into_iter().chain(tailscale_address()).collect();
        let tls = phone_tls::load_or_create(dir, &addresses)?;
        self.set_tls(Some(Arc::new(tls)));
        Ok(address.map(|address| format!("https://{address}:{}", self.port)))
    }
}

impl Drop for PhoneServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// Where a phone away from home opens the server over Tailscale (`http://<the PC's Tailscale address>:<port>`), if
/// Tailscale is running here.
pub fn tailscale_url(port: u16) -> Option<String> {
    tailscale_address().map(|address| match address {
        IpAddr::V6(v6) => format!("http://[{v6}]:{port}"),
        IpAddr::V4(v4) => format!("http://{v4}:{port}"),
    })
}

/// Starts the server for the host's run, and says how it went for the PC window. `root` is the phone page's
/// folder, if there is one (it may not exist yet: the test page is served then).
pub fn start(
    hub: Arc<PhoneHub>,
    maps: PathBuf,
    root: Option<PathBuf>,
) -> (Option<PhoneServer>, Option<firewall::Watch>, PhoneStatus) {
    let Some(pairing) = Pairing::process() else {
        let error = "no random numbers for a pairing code".to_owned();
        log!("[phone] not started: {error}");
        return (None, None, PhoneStatus { error: Some(error), ..Default::default() });
    };
    let code = pairing.code().to_owned();
    match PhoneServer::start(hub, pairing, maps, root) {
        Ok(server) => {
            let url = lan_address().map(|address| format!("http://{address}:{}", server.port()));
            let tailscale_url = tailscale_url(server.port());
            log!("[phone] listening on port {} ({})", server.port(), url.as_deref().unwrap_or("no home network found"));
            if let Some(tailscale) = &tailscale_url {
                log!("[phone] and over Tailscale at {tailscale}");
            }
            // Until the PC window shows the code (the slim setup's last step), a development build says it here.
            // A release build never writes it to the log.
            #[cfg(debug_assertions)]
            log!("[phone] pairing code {code}");
            // Watched from the port it got, for the exe that listens (a dev build's path isn't the installed one's).
            let watch = std::env::current_exe().ok().map(|exe| firewall::Watch::start(exe, server.port()));
            (Some(server), watch, PhoneStatus { url, tailscale_url, code, ..Default::default() })
        }
        Err(error) => {
            log!("[phone] not started: {error}");
            (None, None, PhoneStatus { code, error: Some(error.to_string()), ..Default::default() })
        }
    }
}

/// Takes connections until the server stops, each on a thread of its own.
fn accept(listener: TcpListener, shared: Arc<Shared>) {
    while !shared.stop.load(Ordering::Acquire) {
        match listener.accept() {
            Ok((stream, peer)) => {
                if shared.connections.fetch_add(1, Ordering::AcqRel) >= MAX_CONNECTIONS {
                    shared.connections.fetch_sub(1, Ordering::AcqRel);
                    continue;
                }
                let ip = peer.ip();
                if !shared.admit(ip) {
                    shared.connections.fetch_sub(1, Ordering::AcqRel);
                    continue;
                }
                let shared = shared.clone();
                let spawned = std::thread::Builder::new().name("cabdeck-phone-connection".into()).spawn({
                    let shared = shared.clone();
                    move || {
                        connection(stream, peer, &shared);
                        shared.release(ip);
                        shared.connections.fetch_sub(1, Ordering::AcqRel);
                    }
                });
                if spawned.is_err() {
                    shared.release(ip);
                    shared.connections.fetch_sub(1, Ordering::AcqRel);
                }
            }
            // Nothing waiting (the listener doesn't block, so stopping is seen).
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

/// One connection: one request, answered.
fn connection(mut stream: TcpStream, peer: SocketAddr, shared: &Shared) {
    // A socket accepted on Windows takes its listener's non-blocking mode.
    if stream.set_nonblocking(false).is_err()
        || stream.set_read_timeout(Some(READ_TIMEOUT)).is_err()
        || stream.set_write_timeout(Some(WRITE_TIMEOUT)).is_err()
    {
        return;
    }
    let _ = stream.set_nodelay(true);
    if !reachable_peer(peer.ip()) {
        let _ = respond(&mut stream, 403, "text/plain", b"Only for the home network or Tailscale", "");
        return;
    }
    // With https on, a connection that begins a TLS handshake is served as TLS, the rest as plain http, on the one port.
    let deadline = Instant::now() + REQUEST_WITHIN;
    let tls = lock(&shared.tls).clone();
    if let Some(tls) = tls {
        match phone_tls::is_tls(&stream) {
            Ok(true) => {
                if let Ok(mut secure) = phone_tls::accept(&tls.config, stream) {
                    serve(&mut secure, peer, shared, true, deadline);
                    phone_tls::close(&mut secure);
                }
                return;
            }
            Ok(false) => {}
            Err(_) => return,
        }
    }
    serve(&mut stream, peer, shared, false, deadline);
}

/// One request off `stream` (a plain socket or a TLS one, `secure`), answered.
fn serve(stream: &mut (impl Read + Write), peer: SocketAddr, shared: &Shared, secure: bool, deadline: Instant) {
    let Some(mut request) = read_request(&mut ByDeadline { stream: &mut *stream, deadline }) else {
        let _ = respond(stream, 400, "text/plain", b"", "");
        return;
    };
    if !host_allowed(request.header("host")) {
        let _ = respond(stream, 403, "text/plain", b"Open it by the PC's address", "");
        return;
    }
    if secure {
        // A page's own origin over https is `https://<host>`; the routes check for the one scheme (`origin_allowed`), so
        // it is written as that here. A page over http naming an https origin (or the other way round) stays another one.
        for (name, value) in &mut request.headers {
            if name.eq_ignore_ascii_case("origin")
                && let Some(rest) = value.strip_prefix("https://")
            {
                *value = format!("http://{rest}");
            }
        }
    }
    let _ = answer(stream, &request, peer.ip(), shared);
}

fn answer(stream: &mut impl Write, request: &Request, peer: IpAddr, shared: &Shared) -> io::Result<()> {
    match (request.method.as_str(), request.path.as_str()) {
        // The certificate authority, for the phone to install (phone_tls.rs). Public, as the page is: it holds nothing
        // secret. Only with https on.
        ("GET", phone_tls::CA_PATH) => {
            let tls = lock(&shared.tls).clone();
            let Some(tls) = tls else { return respond(stream, 404, "text/plain", b"", "") };
            let extra = "Content-Disposition: attachment; filename=\"cab-deck.crt\"\r\nCache-Control: no-store\r\n";
            respond(stream, 200, "application/x-x509-ca-cert", &tls.ca_der, extra)
        }
        ("GET", "/test") => respond_test_page(stream),
        ("GET" | "HEAD", "/" | "/phone.html") => {
            // The real page if the root has it; else the test page, so the server is still useful.
            let page = shared.root.as_deref().and_then(|root| static_file(root, "/phone.html"));
            match page {
                Some(file) => send_static(stream, request, &file, "no-cache", &shared.gzip),
                None => respond_test_page(stream),
            }
        }
        ("POST", "/pair") => pair_route(stream, request, peer, shared),
        ("POST", "/route") => set_route(stream, request, shared),
        ("POST", "/media") => set_media(stream, request, shared),
        ("GET", "/screen") => screen(stream, request, shared),
        ("GET", "/screen/state") => {
            if !request.bearer().is_some_and(|token| shared.pairing.knows(&token)) {
                return respond_json(stream, 401, &serde_json::json!({ "error": "not paired" }));
            }
            respond_json(stream, 200, &serde_json::json!({ "allowed": shared.hub.screen.allowed() }))
        }
        ("POST", "/screen/input") => screen_input(stream, request, shared),
        ("GET", "/events") => {
            if !request.token().is_some_and(|token| shared.pairing.knows(&token)) {
                return respond_json(stream, 401, &serde_json::json!({ "error": "not paired" }));
            }
            if shared.hub.clients() >= MAX_PHONES {
                return respond_json(stream, 503, &serde_json::json!({ "error": "too many phones" }));
            }
            events(stream, shared)
        }
        ("GET", path) if path.starts_with("/maps/") => {
            if !request.token().is_some_and(|token| shared.pairing.knows(&token)) {
                return respond_json(stream, 401, &serde_json::json!({ "error": "not paired" }));
            }
            let folder = shared.hub.folder();
            let Some(file) = map_file(&shared.maps, folder.as_deref(), &path["/maps".len()..]) else {
                return respond(stream, 404, "text/plain", b"", "");
            };
            let root = shared.maps.canonicalize()?;
            // Sent as written: the gzipped .bin files without `Content-Encoding`, as the cabin's own serving
            // (WebView2's folder mapping) sends them; its page unzips them itself (`DecompressionStream`).
            // Text is gzipped for a phone that takes it; a tile is asked for once, so not kept (`fresh`).
            let extra = format!("Cache-Control: {}\r\n", cache_control(&file, &root));
            send_encoded(stream, request, &file, &extra, &shared.gzip, true)
        }
        // Last, so nothing in the root can answer for a route above. No token: the page loads before it pairs.
        ("GET" | "HEAD", path) => {
            let file = shared.root.as_deref().and_then(|root| static_file(root, path));
            match file {
                Some(file) => send_static(stream, request, &file, static_cache_control(path), &shared.gzip),
                None => respond(stream, 404, "text/plain", b"", ""),
            }
        }
        _ => respond(stream, 404, "text/plain", b"", ""),
    }
}

/// `POST /pair`: a code for a token. Like `/route`, only from this server's own page and as JSON: a page of another
/// site, or a form, can't try codes from a browser on the network.
fn pair_route(stream: &mut impl Write, request: &Request, peer: IpAddr, shared: &Shared) -> io::Result<()> {
    #[derive(serde::Deserialize)]
    struct Pair {
        code: String,
    }
    if !origin_allowed(request.header("origin"), request.header("host")) {
        return respond_json(stream, 403, &serde_json::json!({ "error": "other origin" }));
    }
    if !is_json(request.header("content-type")) {
        return respond_json(stream, 415, &serde_json::json!({ "error": "not json" }));
    }
    let Ok(pair) = serde_json::from_slice::<Pair>(&request.body) else {
        return respond_json(stream, 400, &serde_json::json!({ "error": "bad request" }));
    };
    match shared.pairing.pair(peer, pair.code.trim(), Instant::now()) {
        Paired::Token(token) => respond_json(stream, 200, &serde_json::json!({ "token": token })),
        Paired::Wrong => respond_json(stream, 403, &serde_json::json!({ "error": "wrong code" })),
        Paired::TooMany => respond_json(stream, 429, &serde_json::json!({ "error": "too many tries" })),
    }
}

/// `POST /route`: the paired phone's change of the game's route (phone_route.rs), answered when the game has answered.
/// Checked in this order: the token (header only), the origin, the content type, the request itself; then one in
/// flight at a time and a few a minute. The log has what was asked and the answer, never the token.
fn set_route(stream: &mut impl Write, request: &Request, shared: &Shared) -> io::Result<()> {
    if !request.bearer().is_some_and(|token| shared.pairing.knows(&token)) {
        return respond_json(stream, 401, &serde_json::json!({ "error": "not paired" }));
    }
    if !origin_allowed(request.header("origin"), request.header("host")) {
        return respond_json(stream, 403, &serde_json::json!({ "error": "other origin" }));
    }
    if !is_json(request.header("content-type")) {
        return respond_json(stream, 415, &serde_json::json!({ "error": "not json" }));
    }
    let Some(asked) = phone_route::parse_request(&request.body) else {
        return respond_json(stream, 400, &serde_json::json!({ "error": "bad request" }));
    };
    let action = asked.action;
    let (id, reply) = match shared.hub.ask_route(asked, Instant::now()) {
        Ok(asked) => asked,
        Err(Refused::Busy) => return respond_json(stream, 409, &serde_json::json!({ "error": "busy" })),
        Err(Refused::TooMany) => return respond_json(stream, 429, &serde_json::json!({ "error": "too many" })),
    };
    let answer = reply.recv_timeout(phone_route::REPLY_WITHIN).unwrap_or_else(|_| {
        shared.hub.cancel_route(id);
        "noAnswer".to_owned()
    });
    log!("[phone] route {action:?}: {answer}");
    respond_json(stream, 200, &serde_json::json!({ "answer": answer }))
}

/// `POST /media` `{"action":"playPause"|"next"|"previous"}`: the paired phone's music controls (phone_media.rs), done by
/// the host as the cab's own keys for them are. Checked as `/route` is, in the same order: the token (header only), the
/// origin, the content type, the request itself (the body is capped with every request's); then a few at a time. Answered
/// at once (`204`): the music's state comes back as `nowPlaying`.
fn set_media(stream: &mut impl Write, request: &Request, shared: &Shared) -> io::Result<()> {
    if !request.bearer().is_some_and(|token| shared.pairing.knows(&token)) {
        return respond_json(stream, 401, &serde_json::json!({ "error": "not paired" }));
    }
    if !origin_allowed(request.header("origin"), request.header("host")) {
        return respond_json(stream, 403, &serde_json::json!({ "error": "other origin" }));
    }
    if !is_json(request.header("content-type")) {
        return respond_json(stream, 415, &serde_json::json!({ "error": "not json" }));
    }
    let Some(action) = phone_media::parse_request(&request.body) else {
        return respond_json(stream, 400, &serde_json::json!({ "error": "bad request" }));
    };
    match shared.hub.ask_media(action, Instant::now()) {
        Ok(()) => respond_json(stream, 200, &serde_json::json!({ "ok": true })),
        Err(_) => respond_json(stream, 429, &serde_json::json!({ "error": "too many" })),
    }
}

/// The boundary between the screen's frames.
const SCREEN_BOUNDARY: &str = "cabdeckframe";

/// `GET /screen?token=…`: the truck screen as JPEGs, each as it comes (phone_screen.rs), until the phone goes, the player
/// turns it off or the server stops. The token may ride in the URL: an `<img>` sends no headers, and it only reads.
fn screen(stream: &mut impl Write, request: &Request, shared: &Shared) -> io::Result<()> {
    if !request.token().is_some_and(|token| shared.pairing.knows(&token)) {
        return respond_json(stream, 401, &serde_json::json!({ "error": "not paired" }));
    }
    if !shared.hub.screen.allowed() {
        return respond_json(stream, 403, &serde_json::json!({ "error": "screen off" }));
    }
    let Some(mut watcher) = shared.hub.screen.watch() else {
        return respond_json(stream, 503, &serde_json::json!({ "error": "too many" }));
    };
    let kind = format!("multipart/x-mixed-replace; boundary={SCREEN_BOUNDARY}");
    stream.write_all(head(200, &kind, None, "Cache-Control: no-store\r\nX-Accel-Buffering: no\r\n").as_bytes())?;
    stream.flush()?;
    while !shared.stop.load(Ordering::Acquire) && shared.hub.screen.allowed() {
        let Some(jpeg) = watcher.next(Duration::from_millis(500)) else { continue };
        let part = format!("--{SCREEN_BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: {}\r\n\r\n", jpeg.len());
        stream.write_all(part.as_bytes())?;
        stream.write_all(&jpeg)?;
        stream.write_all(b"\r\n")?;
        stream.flush()?;
    }
    Ok(())
}

/// `POST /screen/input`: the phone's tap, drag or scroll on the truck screen (phone_screen.rs), checked as `/media` is
/// (the token in the header, the origin, JSON, the request), and only while the player lets phones see the screen.
fn screen_input(stream: &mut impl Write, request: &Request, shared: &Shared) -> io::Result<()> {
    if !request.bearer().is_some_and(|token| shared.pairing.knows(&token)) {
        return respond_json(stream, 401, &serde_json::json!({ "error": "not paired" }));
    }
    if !origin_allowed(request.header("origin"), request.header("host")) {
        return respond_json(stream, 403, &serde_json::json!({ "error": "other origin" }));
    }
    if !is_json(request.header("content-type")) {
        return respond_json(stream, 415, &serde_json::json!({ "error": "not json" }));
    }
    let Some(input) = phone_screen::parse_input(&request.body) else {
        return respond_json(stream, 400, &serde_json::json!({ "error": "bad request" }));
    };
    if !shared.hub.screen.push_input(input) {
        return respond_json(stream, 403, &serde_json::json!({ "error": "screen off" }));
    }
    respond_json(stream, 200, &serde_json::json!({ "ok": true }))
}

fn respond_test_page(stream: &mut impl Write) -> io::Result<()> {
    let extra = format!("Cache-Control: no-store\r\nContent-Security-Policy: {TEST_PAGE_CSP}\r\n");
    respond(stream, 200, "text/html; charset=utf-8", TEST_PAGE.as_bytes(), &extra)
}

/// A file of the phone root: HTML with [`PAGE_CSP`], the rest as it is. A file that can't be opened is a 404.
fn send_static(
    stream: &mut impl Write,
    request: &Request,
    file: &Path,
    cache: &str,
    gzip: &GzipCache,
) -> io::Result<()> {
    let policy = if content_type(file).starts_with("text/html") {
        format!("Content-Security-Policy: {PAGE_CSP}\r\n")
    } else {
        String::new()
    };
    send_encoded(stream, request, file, &format!("Cache-Control: {cache}\r\n{policy}"), gzip, false)
}

/// [`send_file`], gzipped when that pays: a `GET` with no `Range` from a phone that accepts gzip, for a text file
/// of [`phone_compress::MIN_SIZE`] or more. The answer is a plain `200` with `Content-Encoding: gzip` and the
/// compressed `Content-Length`. A `HEAD` and a range stay as the file is: a range is of the file's own bytes, and a
/// `HEAD` must not promise another length than the `GET` after it would, which depends on what that phone accepts.
/// Either way a text file's answer says `Vary: Accept-Encoding`, so nothing between caches the one for the other.
/// `fresh`: a file never asked for again (a map's tile) is compressed fast and not kept, where the phone root's
/// files are compressed as small as they go, once.
fn send_encoded(
    stream: &mut impl Write,
    request: &Request,
    file: &Path,
    extra: &str,
    gzip: &GzipCache,
    fresh: bool,
) -> io::Result<()> {
    let kind = content_type(file);
    if !phone_compress::compressible(kind) {
        return send_file(stream, request, file, extra);
    }
    let extra = format!("{extra}Vary: Accept-Encoding\r\n");
    let wanted = request.method == "GET"
        && request.header("range").is_none()
        && phone_compress::accepts_gzip(request.header("accept-encoding"))
        && std::fs::metadata(file).is_ok_and(|metadata| metadata.len() >= phone_compress::MIN_SIZE);
    if wanted {
        let body: io::Result<Arc<[u8]>> = if fresh {
            std::fs::read(file)
                .and_then(|bytes| phone_compress::gzip(&bytes, flate2::Compression::fast()))
                .map(Arc::from)
        } else {
            gzip.get(file)
        };
        if let Ok(body) = body {
            let encoded = format!("{extra}Content-Encoding: gzip\r\n");
            stream.write_all(head(200, kind, Some(body.len() as u64), &encoded).as_bytes())?;
            stream.write_all(&body)?;
            return stream.flush();
        }
    }
    send_file(stream, request, file, &extra)
}

/// A file as the request asks: all of it (`200`), or the one range of its `Range` header (`206` with `Content-Range`;
/// `416` if none of it is in the file), `Accept-Ranges: bytes` either way. A `HEAD` gets the head only. Only the
/// bytes asked for are read off the disk. A file that can't be opened is a 404.
fn send_file(stream: &mut impl Write, request: &Request, file: &Path, extra: &str) -> io::Result<()> {
    let Ok(mut opened) = std::fs::File::open(file) else {
        return respond(stream, 404, "text/plain", b"", "");
    };
    let total = opened.metadata()?.len();
    let extra = format!("{extra}Accept-Ranges: bytes\r\n");
    let (status, start, length, extra) = match byte_range(request.header("range"), total) {
        ByteRange::Whole => (200, 0, total, extra),
        ByteRange::Part { start, end } => {
            (206, start, end - start + 1, format!("{extra}Content-Range: bytes {start}-{end}/{total}\r\n"))
        }
        ByteRange::Unsatisfiable => {
            return respond(stream, 416, "text/plain", b"", &format!("{extra}Content-Range: bytes */{total}\r\n"));
        }
    };
    stream.write_all(head(status, content_type(file), Some(length), &extra).as_bytes())?;
    if request.method != "HEAD" {
        if start > 0 {
            opened.seek(SeekFrom::Start(start))?;
        }
        io::copy(&mut opened.take(length), stream)?;
    }
    stream.flush()
}

/// A phone's event stream: the latest of each type, then each message as it comes, until the phone goes, falls
/// behind, or the server stops.
fn events(stream: &mut impl Write, shared: &Shared) -> io::Result<()> {
    stream.write_all(
        head(200, "text/event-stream", None, "Cache-Control: no-store\r\nX-Accel-Buffering: no\r\n").as_bytes(),
    )?;
    stream.write_all(b"retry: 2000\n\n")?;
    let phone = shared.hub.subscribe();
    let result = (|| {
        let mut last_telemetry = Instant::now().checked_sub(TELEMETRY_EVERY).unwrap_or_else(Instant::now);
        let mut last_write = Instant::now();
        while !shared.stop.load(Ordering::Acquire) {
            let Some(batch) = phone.take(last_telemetry, Duration::from_millis(250)) else { break };
            if batch.telemetry {
                last_telemetry = Instant::now();
            }
            if batch.messages.is_empty() {
                if last_write.elapsed() >= KEEP_ALIVE_EVERY {
                    stream.write_all(b": keep-alive\n\n")?;
                    last_write = Instant::now();
                }
                continue;
            }
            let text: String = batch.messages.iter().map(|message| sse_event(message)).collect();
            stream.write_all(text.as_bytes())?;
            stream.flush()?;
            last_write = Instant::now();
        }
        Ok(())
    })();
    phone.close();
    shared.hub.unsubscribe(&phone);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v4(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn the_firewall_rule_covers_the_ports_the_server_tries() {
        let last = DEFAULT_PORT + PORTS_TRIED - 1;
        assert_eq!(firewall::PORTS, format!("{DEFAULT_PORT}-{last}"));
    }

    #[test]
    fn the_status_says_the_firewall_in_camel_case() {
        let status = PhoneStatus { firewall: firewall::Firewall::PublicNetwork, ..Default::default() };
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["firewall"], "publicNetwork");
        assert_eq!(serde_json::to_value(PhoneStatus::default()).unwrap()["firewall"], "unknown");
    }

    #[test]
    fn only_the_home_network_is_answered() {
        for lan in ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.20", "169.254.3.4"] {
            assert!(on_lan(v4(lan)), "{lan}");
        }
        // Tailscale's range is not the home network's (an exit node must not make it the PC's LAN address).
        for internet in ["8.8.8.8", "172.32.0.1", "172.15.255.255", "192.169.0.1", "100.64.0.1", "0.0.0.0"] {
            assert!(!on_lan(v4(internet)), "{internet}");
        }
        for lan in ["::1", "fd12:3456::1", "fc00::1", "fe80::1", "febf::1", "::ffff:192.168.1.5", "::ffff:127.0.0.1"] {
            assert!(on_lan(v4(lan)), "{lan}");
        }
        for internet in ["2001:4860::8888", "fec0::1", "::ffff:8.8.8.8", "::", "ff02::1"] {
            assert!(!on_lan(v4(internet)), "{internet}");
        }
    }

    #[test]
    fn tailscale_addresses_are_100_64_slash_10_and_fd7a_115c_a1e0_slash_48() {
        for yes in
            ["100.64.0.1", "100.100.100.100", "100.127.255.255", "fd7a:115c:a1e0::1", "fd7a:115c:a1e0:ab12:1:2:3:4"]
        {
            assert!(is_tailscale(v4(yes)), "{yes}");
            assert!(reachable_peer(v4(yes)), "{yes}");
        }
        // The IPv4 range is not the home network's (an exit node must not make it the PC's LAN address); the IPv6 one
        // is inside unique-local fc00::/7, which is.
        assert!(!on_lan(v4("100.64.0.1")) && on_lan(v4("fd7a:115c:a1e0::1")));
        // The IPv4 one also comes IPv6-mapped.
        assert!(is_tailscale(v4("::ffff:100.101.1.1")));
        for no in [
            "100.63.255.255",
            "100.128.0.0",
            "99.64.0.1",
            "101.64.0.1",
            "fd7a:115c:a1e1::1",
            "fd7a:115d:a1e0::1",
            "fd00::1",
        ] {
            assert!(!is_tailscale(v4(no)), "{no}");
        }
        assert!(!reachable_peer(v4("8.8.8.8")) && !reachable_peer(v4("100.128.0.1")));
        assert!(reachable_peer(v4("192.168.1.2")) && reachable_peer(v4("127.0.0.1")));
    }

    #[test]
    fn tailscale_names_are_hosts_but_other_names_are_not() {
        assert!(host_allowed(Some("100.101.102.103:8765")));
        assert!(host_allowed(Some("[fd7a:115c:a1e0::1]:8765")));
        assert!(host_allowed(Some("my-pc.tail1234.ts.net:8765")));
        assert!(host_allowed(Some("My-PC.Tail1234.TS.NET")));
        assert!(host_allowed(Some("my-pc.tail1234.ts.net.:8765")));
        for no in [
            "ts.net",
            ".ts.net:8765",
            "evil.ts.net.evil.example:8765",
            "evilts.net",
            "my-pc.tail1234.ts.net.evil.example",
            "a b.ts.net",
            "a..ts.net",
            "a_b.ts.net",
        ] {
            assert!(!host_allowed(Some(no)), "{no}");
        }
    }

    #[test]
    fn the_status_says_the_tailscale_url_and_firewall_only_when_there_is_one() {
        let json = serde_json::to_value(PhoneStatus::default()).unwrap();
        assert!(json["tailscaleUrl"].is_null());
        assert!(json.get("tailscaleFirewall").is_none());
        let status = PhoneStatus {
            tailscale_url: Some("http://100.64.0.9:8765".into()),
            tailscale_firewall: Some(firewall::TailscaleFirewall::NoRule),
            ..Default::default()
        };
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["tailscaleUrl"], "http://100.64.0.9:8765");
        assert_eq!(json["tailscaleFirewall"], "noRule");
    }

    #[test]
    fn only_an_address_or_localhost_is_a_host() {
        assert!(host_allowed(None));
        assert!(host_allowed(Some("192.168.1.20:8765")));
        assert!(host_allowed(Some("localhost:8765")));
        assert!(host_allowed(Some("[fe80::1]:8765")));
        assert!(host_allowed(Some("127.0.0.1")));
        assert!(!host_allowed(Some("evil.example:8765")));
        assert!(!host_allowed(Some("[nonsense]")));
    }

    fn temp_maps(name: &str) -> PathBuf {
        let maps = std::env::temp_dir().join(format!("cabdeck-phone-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&maps);
        std::fs::create_dir_all(maps.join("europe-1").join("tiles-100").join("5").join("16")).unwrap();
        std::fs::create_dir_all(maps.join("other-2")).unwrap();
        std::fs::write(maps.join("europe-1").join("map.json"), br#"{"tiles":"tiles-100"}"#).unwrap();
        std::fs::write(maps.join("europe-1").join("tiles-100").join("5").join("16").join("10.pbf"), b"tile").unwrap();
        std::fs::write(maps.join("other-2").join("map.json"), b"{}").unwrap();
        std::fs::write(maps.join("secret.json"), b"{}").unwrap();
        maps
    }

    #[test]
    fn serves_only_the_current_maps_files() {
        let maps = temp_maps("paths");
        let folder = Some("europe-1");
        let root = maps.canonicalize().unwrap();
        assert_eq!(map_file(&maps, folder, "/europe-1/map.json"), Some(root.join("europe-1").join("map.json")));
        assert!(map_file(&maps, folder, "/europe-1/tiles-100/5/16/10.pbf").is_some());
        assert!(map_file(&maps, folder, "/europe-1/%74iles-100/5/16/10.pbf").is_some());
        for refused in [
            "/europe-1/../secret.json",
            "/europe-1/%2E%2E/secret.json",
            "/europe-1/%2e%2e%2fsecret.json",
            "/../secret.json",
            "/europe-1/..\\secret.json",
            "/europe-1/%5C..%5Csecret.json",
            "/C:/Windows/win.ini",
            "/europe-1/C:secret.json",
            "/europe-1/map.json:stream",
            "//server/share/file",
            "/europe-1/./map.json",
            "/other-2/map.json",
            "/europe-1",
            "/europe-1/",
            "/europe-1/tiles-100",
            "/europe-1/missing.json",
            "/europe-1/%00",
            "/europe-1/%zz",
            "/",
        ] {
            assert_eq!(map_file(&maps, folder, refused), None, "{refused}");
        }
        assert_eq!(map_file(&maps, None, "/europe-1/map.json"), None);
        assert_eq!(
            cache_control(&root.join("europe-1").join("tiles-100").join("x.pbf"), &root),
            "private, max-age=31536000, immutable"
        );
        assert_eq!(cache_control(&root.join("europe-1").join("map.json"), &root), "no-cache");
        assert_eq!(content_type(Path::new("a/5/1/2.pbf")), "application/x-protobuf");
        assert_eq!(content_type(Path::new("a/1.BIN")), "application/octet-stream");
        assert_eq!(content_type(Path::new("a/map.json")), "application/json");
        let _ = std::fs::remove_dir_all(&maps);
    }

    #[test]
    fn pairs_with_the_right_code_and_not_too_often_with_a_wrong_one() {
        let pairing = Pairing::with_code("123456".into());
        let (phone, other, now) = (v4("192.168.1.5"), v4("192.168.1.6"), Instant::now());
        let Paired::Token(token) = pairing.pair(phone, "123456", now) else { panic!("not paired") };
        assert_eq!(token.len(), 32);
        assert!(token.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert!(pairing.knows(&token));
        assert!(!pairing.knows("0123456789abcdef0123456789abcdef"));
        assert!(!pairing.knows(""));
        for _ in 0..TRIES_PER_PEER {
            assert_eq!(pairing.pair(phone, "000000", now), Paired::Wrong);
        }
        // Even the right code, from that phone, waits; another phone doesn't; a minute on, it doesn't either.
        assert_eq!(pairing.pair(phone, "123456", now), Paired::TooMany);
        assert_eq!(pairing.pair(IpAddr::V6(Ipv4Addr::new(192, 168, 1, 5).to_ipv6_mapped()), "1", now), Paired::TooMany);
        assert!(matches!(pairing.pair(other, "123456", now), Paired::Token(_)));
        assert!(matches!(pairing.pair(phone, "123456", now + TRIES_WINDOW), Paired::Token(_)));
        assert_eq!(pairing.pair(other, "12345", now), Paired::Wrong);
        assert_eq!(pairing.pair(other, "1234567", now), Paired::Wrong);

        let code = random_code().unwrap();
        assert!(code.len() == 6 && code.bytes().all(|byte| byte.is_ascii_digit()), "{code}");
        assert!(same(b"abc", b"abc") && !same(b"abc", b"abd") && !same(b"abc", b"ab"));
    }

    #[test]
    fn passes_on_only_what_a_phone_may_see() {
        let hub = PhoneHub::new();
        let phone = hub.subscribe();
        hub.publish(r#"{"type":"settings","x":1}"#);
        hub.publish(r#"{"type":"spotifyPlayback","playback":null}"#);
        hub.publish(r#"{"type":"typed","events":[]}"#);
        hub.publish(r#"{"type":"cursor","host":true}"#);
        hub.publish(r#"{"data":{"type":"telemetry"}}"#);
        hub.publish("not json");
        hub.publish(r#"{"type":"job","data":{}}"#);
        let batch = phone.take(Instant::now(), Duration::ZERO).unwrap();
        assert_eq!(batch.messages, vec![Arc::from(r#"{"type":"job","data":{}}"#)]);
        for kind in FORWARDED {
            assert_eq!(forwarded_kind(&format!(r#"{{"type":"{kind}"}}"#)), Some(index_of(kind)));
        }
        assert_eq!(forwarded_kind(r#"{"type":"youtubeAccount","signedIn":true}"#), None);
    }

    #[test]
    fn tells_a_phone_where_the_map_is_here() {
        let (message, folder) = phone_map_message(r#"{"built":7,"folder":"europe 1","type":"map"}"#).unwrap();
        assert_eq!(message, r#"{"built":7,"folder":"europe 1","type":"map","url":"/maps/europe%201"}"#);
        assert_eq!(folder.as_deref(), Some("europe 1"));
        let (message, folder) = phone_map_message(r#"{"built":null,"folder":null,"type":"map"}"#).unwrap();
        assert_eq!(message, r#"{"built":null,"folder":null,"type":"map","url":null}"#);
        assert_eq!(folder, None);

        let hub = PhoneHub::new();
        hub.publish(r#"{"built":7,"folder":"europe-1","type":"map"}"#);
        assert_eq!(hub.folder().as_deref(), Some("europe-1"));
    }

    #[test]
    fn frames_each_message_as_an_event() {
        assert_eq!(sse_event(r#"{"type":"game","running":true}"#), "data: {\"type\":\"game\",\"running\":true}\n\n");
        assert_eq!(sse_event("a\nb\r\nc"), "data: a\ndata: b\ndata: c\n\n");
    }

    #[test]
    fn a_phone_connecting_is_sent_the_latest_of_each_first() {
        let hub = PhoneHub::new();
        hub.publish(r#"{"type":"telemetry","data":{"speed":1}}"#);
        hub.publish(r#"{"type":"telemetry","data":{"speed":2}}"#);
        hub.publish(r#"{"type":"routeNext","next":3}"#);
        hub.publish(r#"{"type":"route","id":1,"nodes":[]}"#);
        hub.publish(r#"{"type":"routeNext","next":4}"#);
        hub.publish(r#"{"type":"game","running":true}"#);
        let phone = hub.subscribe();
        let batch = phone.take(Instant::now(), Duration::ZERO).unwrap();
        let sent: Vec<&str> = batch.messages.iter().map(|message| &**message).collect();
        // In FORWARDED's order; the routeNext from before the route is gone with it.
        assert_eq!(
            sent,
            [
                r#"{"type":"game","running":true}"#,
                r#"{"type":"telemetry","data":{"speed":2}}"#,
                r#"{"type":"route","id":1,"nodes":[]}"#,
                r#"{"type":"routeNext","next":4}"#,
            ]
        );
        assert_eq!(hub.clients(), 1);
        hub.unsubscribe(&phone);
        assert_eq!(hub.clients(), 0);
    }

    #[test]
    fn telemetry_is_only_ever_the_latest_and_a_phone_behind_is_dropped() {
        let hub = PhoneHub::new();
        let phone = hub.subscribe();
        hub.publish(r#"{"type":"telemetry","data":1}"#);
        hub.publish(r#"{"type":"telemetry","data":2}"#);
        // Telemetry just sent: none due yet.
        assert_eq!(phone.take(Instant::now(), Duration::ZERO).unwrap(), Batch::default());
        let batch = phone.take(Instant::now() - TELEMETRY_EVERY, Duration::ZERO).unwrap();
        assert_eq!(batch, Batch { messages: vec![Arc::from(r#"{"type":"telemetry","data":2}"#)], telemetry: true });
        for _ in 0..=QUEUE_LIMIT {
            hub.publish(r#"{"type":"job","data":{}}"#);
        }
        assert_eq!(hub.clients(), 0);
        assert_eq!(phone.take(Instant::now(), Duration::ZERO), None);
    }

    fn temp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("cabdeck-phone-root-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("assets")).unwrap();
        std::fs::write(root.join("phone.html"), b"<!doctype html><title>real phone page</title>").unwrap();
        std::fs::write(root.join("index.html"), b"pc window").unwrap();
        std::fs::write(root.join("cabin.html"), b"truck screen").unwrap();
        std::fs::write(root.join("manifest.webmanifest"), b"{}").unwrap();
        std::fs::write(root.join("sw.js"), b"self.skipWaiting()").unwrap();
        for icon in ["icon-192.png", "icon-512.png", "icon-maskable-512.png"] {
            std::fs::write(root.join(icon), b"png").unwrap();
        }
        std::fs::write(root.join("assets").join("x.js"), b"export{}").unwrap();
        std::fs::write(root.join("assets").join("style.css"), b"a{}").unwrap();
        std::fs::write(root.join("assets").join("keepAwake-1a2b.mp4"), b"0123456789").unwrap();
        std::fs::write(root.join("secret.txt"), b"outside").unwrap();
        for shadow in ["pair", "events"] {
            std::fs::write(root.join(shadow), b"shadow").unwrap();
        }
        std::fs::create_dir_all(root.join("maps")).unwrap();
        std::fs::write(root.join("maps").join("x.json"), b"shadow").unwrap();
        root
    }

    #[test]
    fn serves_the_phone_roots_files_plainly() {
        let root = temp_root("paths");
        let real = root.canonicalize().unwrap();
        assert_eq!(static_file(&root, "/phone.html"), Some(real.join("phone.html")));
        assert_eq!(static_file(&root, "/assets/x.js"), Some(real.join("assets").join("x.js")));
        assert_eq!(static_file(&root, "/assets/%78.js"), Some(real.join("assets").join("x.js")));
        for refused in [
            "/",
            "/assets",
            "/assets/",
            "/assets/missing.js",
            "/assets/../secret.txt",
            "/assets/%2e%2e/secret.txt",
            "/assets/..%2Fsecret.txt",
            "/assets\\..\\secret.txt",
            "/assets/%5C..%5Csecret.txt",
            "/C:/Windows/win.ini",
            "/assets/x.js:stream",
            "/assets/%00",
            "//server/share/file",
            "/index.html",
            "/INDEX.HTML",
            "/cabin.html",
            "/Cabin.html",
            "/pair",
            "/Events",
            "/maps/x.json",
        ] {
            assert_eq!(static_file(&root, refused), None, "{refused}");
        }
        assert_eq!(static_cache_control("/assets/x.js"), "public, max-age=31536000, immutable");
        assert_eq!(static_cache_control("/phone.html"), "no-cache");
        assert_eq!(static_cache_control("/manifest.webmanifest"), "no-cache");
        for (name, kind) in [
            ("a.html", "text/html; charset=utf-8"),
            ("a.js", "text/javascript"),
            ("a.MJS", "text/javascript"),
            ("a.css", "text/css"),
            ("a.json", "application/json"),
            ("a.webmanifest", "application/manifest+json"),
            ("a.svg", "image/svg+xml"),
            ("a.png", "image/png"),
            ("keepAwake-1a2b.mp4", "video/mp4"),
            ("keepAwake-1a2b.WEBM", "video/webm"),
            ("a.m4a", "audio/mp4"),
            ("a.mp3", "audio/mpeg"),
            ("a.ogg", "audio/ogg"),
            ("a.wav", "audio/wav"),
            ("a.jpg", "image/jpeg"),
            ("a.webp", "image/webp"),
            ("a.ico", "image/x-icon"),
            ("a.woff2", "font/woff2"),
            ("a.woff", "font/woff"),
            ("a.ttf", "font/ttf"),
            ("a.wasm", "application/wasm"),
            ("a.js.map", "application/json"),
            ("a.pbf", "application/x-protobuf"),
            ("a.xyz", "application/octet-stream"),
        ] {
            assert_eq!(content_type(Path::new(name)), kind, "{name}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_phone_page_comes_from_the_root_or_the_test_page_stands_in() {
        let address: SocketAddr = (Ipv4Addr::LOCALHOST, 0).into();
        let pairing = Arc::new(Pairing::with_code("424242".into()));
        let maps = temp_maps("page");
        let root = temp_root("page");
        let start = |root: Option<PathBuf>| {
            PhoneServer::start_on(&[address], PhoneHub::new(), pairing.clone(), maps.clone(), root).unwrap()
        };

        let server = start(Some(root.clone()));
        let port = server.port();
        for path in ["/", "/phone.html", "/?x=1"] {
            let page = get(port, path);
            assert!(page.starts_with("HTTP/1.1 200 OK"), "{path}: {page}");
            assert!(page.contains("Content-Type: text/html; charset=utf-8"), "{page}");
            assert!(page.contains("Cache-Control: no-cache\r\n"), "{page}");
            assert!(page.contains("worker-src 'self' blob:") && page.contains("frame-ancestors 'none'"), "{page}");
            assert!(page.contains("media-src 'self' blob:;"), "{page}");
            assert!(page.ends_with("real phone page</title>"), "{page}");
        }
        let test = get(port, "/test");
        assert!(test.starts_with("HTTP/1.1 200 OK") && !test.contains("real phone page"), "{test}");
        assert!(test.contains("script-src 'unsafe-inline'") && test.contains("no-store"), "{test}");

        // Assets and other files, with no token.
        let script = get(port, "/assets/x.js");
        assert!(script.starts_with("HTTP/1.1 200 OK"), "{script}");
        assert!(script.contains("Content-Type: text/javascript\r\n"), "{script}");
        assert!(script.contains("Cache-Control: public, max-age=31536000, immutable\r\n"), "{script}");
        assert!(!script.contains("Content-Security-Policy") && script.ends_with("export{}"), "{script}");
        let manifest = get(port, "/manifest.webmanifest");
        assert!(manifest.contains("Content-Type: application/manifest+json") && manifest.contains("no-cache"));
        // The service worker: a script asked again each time (a stale worker would pin an old page), and with no
        // policy of its own (a worker is held to its script's, and the page's already covers it).
        let worker = get(port, "/sw.js");
        assert!(worker.starts_with("HTTP/1.1 200 OK"), "{worker}");
        assert!(worker.contains("Content-Type: text/javascript\r\n"), "{worker}");
        assert!(worker.contains("Cache-Control: no-cache\r\n"), "{worker}");
        assert!(!worker.contains("Content-Security-Policy") && worker.ends_with("self.skipWaiting()"), "{worker}");
        // The icons the manifest names.
        for icon in ["/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"] {
            let response = get(port, icon);
            assert!(response.starts_with("HTTP/1.1 200 OK"), "{icon}: {response}");
            assert!(response.contains("Content-Type: image/png\r\n"), "{icon}: {response}");
        }
        // Traversal and the pages not for phones.
        for refused in [
            "/assets/../secret.txt",
            "/assets/%2e%2e/secret.txt",
            "/assets/%2e%2e%2fsecret.txt",
            "/assets/..%5Csecret.txt",
            "/index.html",
            "/cabin.html",
            "/assets",
            "/assets/",
            "/nothing",
        ] {
            let response = get(port, refused);
            assert!(response.starts_with("HTTP/1.1 404"), "{refused}: {response}");
            assert!(!response.contains("outside") && !response.contains("pc window"), "{refused}");
        }
        // A file named as a route can't stand in for it.
        assert!(get(port, "/pair").starts_with("HTTP/1.1 404"));
        let events = get(port, "/events");
        assert!(events.starts_with("HTTP/1.1 401") && !events.contains("shadow"), "{events}");
        let map = get(port, "/maps/x.json");
        assert!(map.starts_with("HTTP/1.1 401") && !map.contains("shadow"), "{map}");
        let pair = request(
            port,
            "POST /pair HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 17\r\n\r\n{\"code\":\"000000\"}",
        );
        assert!(pair.starts_with("HTTP/1.1 403") && !pair.contains("shadow"), "{pair}");
        drop(server);

        // No root, or a root without the page: the test page stands in, and files 404.
        let missing = root.join("not-there");
        let empty = std::env::temp_dir().join(format!("cabdeck-phone-root-empty-{}", std::process::id()));
        std::fs::create_dir_all(&empty).unwrap();
        for stand_in in [None, Some(missing), Some(empty.clone())] {
            let server = start(stand_in.clone());
            for path in ["/", "/phone.html", "/test"] {
                let page = get(server.port(), path);
                assert!(page.starts_with("HTTP/1.1 200 OK"), "{stand_in:?} {path}: {page}");
                assert!(page.contains("script-src 'unsafe-inline'") && !page.contains("real phone page"), "{page}");
            }
            assert!(get(server.port(), "/assets/x.js").starts_with("HTTP/1.1 404"), "{stand_in:?}");
        }
        let _ = std::fs::remove_dir_all(&empty);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&maps);
    }

    #[test]
    fn reads_a_range_header() {
        use ByteRange::{Part, Unsatisfiable, Whole};
        let range = |header: &str, total| byte_range(Some(header), total);
        assert_eq!(byte_range(None, 10), Whole);
        assert_eq!(range("bytes=2-5", 10), Part { start: 2, end: 5 });
        assert_eq!(range("bytes=0-0", 10), Part { start: 0, end: 0 });
        assert_eq!(range("bytes=2-", 10), Part { start: 2, end: 9 });
        assert_eq!(range("bytes=-3", 10), Part { start: 7, end: 9 });
        assert_eq!(range("Bytes=0-1", 10), Part { start: 0, end: 1 });
        // Past the end is cut to it; a suffix longer than the file is all of it.
        assert_eq!(range("bytes=8-100", 10), Part { start: 8, end: 9 });
        assert_eq!(range("bytes=-100", 10), Part { start: 0, end: 9 });
        assert_eq!(range("bytes=0-18446744073709551615", 10), Part { start: 0, end: 9 });
        for unsatisfiable in ["bytes=10-", "bytes=10-12", "bytes=99-", "bytes=-0"] {
            assert_eq!(range(unsatisfiable, 10), Unsatisfiable, "{unsatisfiable}");
        }
        assert_eq!(range("bytes=0-", 0), Unsatisfiable);
        assert_eq!(range("bytes=-1", 0), Unsatisfiable);
        // Several ranges, another unit, or nonsense: ignored, the whole file is sent.
        for ignored in
            ["bytes=0-1,4-5", "items=0-1", "bytes", "bytes=", "bytes=-", "bytes=a-b", "bytes=5-2", "bytes=+1-2", "0-1"]
        {
            assert_eq!(range(ignored, 10), Whole, "{ignored}");
        }
    }

    // POST /route, in memory: the request and the shared state built by hand, the response read off a buffer.

    fn shared_with(token_for: &Pairing) -> Shared {
        let hub = PhoneHub::new();
        let pairing = Arc::new(Pairing::with_code(token_for.code.clone()));
        let tokens = lock(&token_for.tokens).clone();
        *lock(&pairing.tokens) = tokens;
        Shared {
            hub,
            pairing,
            maps: PathBuf::new(),
            root: None,
            stop: Arc::new(AtomicBool::new(false)),
            connections: AtomicUsize::new(0),
            gzip: GzipCache::default(),
            peers: Default::default(),
            tls: Mutex::new(None),
        }
    }

    fn route_request(headers: &[(&str, &str)], body: &str) -> Request {
        let mut all = vec![("Host".to_owned(), "192.168.1.9:8765".to_owned())];
        all.extend(headers.iter().map(|(name, value)| ((*name).to_owned(), (*value).to_owned())));
        Request {
            method: "POST".into(),
            path: "/route".into(),
            query: String::new(),
            headers: all,
            body: body.as_bytes().to_vec(),
        }
    }

    /// A paired token and the shared state that knows it.
    fn paired() -> (Shared, String) {
        let pairing = Pairing::with_code("424242".into());
        let Paired::Token(token) = pairing.pair(v4("192.168.1.5"), "424242", Instant::now()) else {
            panic!("not paired")
        };
        (shared_with(&pairing), token)
    }

    fn status_of(shared: &Shared, request: &Request) -> (u16, String) {
        let mut out = Vec::new();
        set_route(&mut out, request, shared).unwrap();
        let text = String::from_utf8(out).unwrap();
        let status = text.split(' ').nth(1).unwrap().parse().unwrap();
        (status, text.split("\r\n\r\n").nth(1).unwrap().to_owned())
    }

    const END: &str = r#"{"action":"end"}"#;

    #[test]
    fn route_needs_a_bearer_header_not_a_query_token() {
        let (shared, token) = paired();
        let bearer = format!("Bearer {token}");
        let json = ("Content-Type", "application/json");
        // None, a wrong one, and the right one in the URL (as /events and /maps take it): none of them write.
        assert_eq!(status_of(&shared, &route_request(&[json], END)).0, 401);
        assert_eq!(status_of(&shared, &route_request(&[json, ("Authorization", "Bearer nope")], END)).0, 401);
        assert_eq!(status_of(&shared, &route_request(&[json, ("Authorization", &token)], END)).0, 401);
        let mut in_the_url = route_request(&[json], END);
        in_the_url.query = format!("token={token}");
        assert_eq!(status_of(&shared, &in_the_url).0, 401);
        // Nothing was asked of the game by any of them.
        assert!(shared.hub.route_steps(Instant::now()).is_empty());
        // The right header is taken (and gets as far as the game: its answer comes from the host's loop, below).
        assert_eq!(route_request(&[("Authorization", &bearer)], END).bearer().as_deref(), Some(token.as_str()));
        assert_eq!(route_request(&[("authorization", "bearer  abc ")], END).bearer().as_deref(), Some("abc"));
    }

    #[test]
    fn route_refuses_other_origins() {
        assert!(origin_allowed(None, Some("192.168.1.9:8765")));
        assert!(origin_allowed(Some("http://192.168.1.9:8765"), Some("192.168.1.9:8765")));
        assert!(!origin_allowed(Some("http://192.168.1.9:8766"), Some("192.168.1.9:8765")));
        assert!(!origin_allowed(Some("http://evil.example"), Some("192.168.1.9:8765")));
        assert!(!origin_allowed(Some("https://192.168.1.9:8765"), Some("192.168.1.9:8765")));
        assert!(!origin_allowed(Some("null"), Some("192.168.1.9:8765")));
        assert!(!origin_allowed(Some("http://192.168.1.9:8765"), None));
        let (shared, token) = paired();
        let auth = format!("Bearer {token}");
        let headers = [("Authorization", auth.as_str()), ("Content-Type", "application/json")];
        for origin in ["http://evil.example", "null", "https://192.168.1.9:8765"] {
            let request = route_request(&[headers[0], headers[1], ("Origin", origin)], END);
            assert_eq!(status_of(&shared, &request).0, 403, "{origin}");
        }
        assert!(shared.hub.route_steps(Instant::now()).is_empty());
    }

    #[test]
    fn pair_refuses_other_origins_and_non_json_like_route() {
        let (shared, _) = paired();
        let status = |headers: &[(&str, &str)]| {
            let mut request = route_request(headers, r#"{"code":"000000"}"#);
            request.path = "/pair".into();
            let mut out = Vec::new();
            pair_route(&mut out, &request, v4("192.168.1.5"), &shared).unwrap();
            String::from_utf8(out).unwrap().split(' ').nth(1).unwrap().to_owned()
        };
        let json = ("Content-Type", "application/json");
        assert_eq!(status(&[json]), "403"); // reached the code check: wrong code
        assert_eq!(status(&[json, ("Origin", "http://evil.example")]), "403");
        assert_eq!(status(&[json, ("Origin", "null")]), "403");
        assert_eq!(status(&[]), "415");
        assert_eq!(status(&[("Content-Type", "text/plain")]), "415");
        assert_eq!(status(&[("Content-Type", "application/x-www-form-urlencoded")]), "415");
    }

    #[test]
    fn a_dripped_request_is_cut_off_at_its_deadline_and_one_address_is_capped() {
        use std::net::TcpListener;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        // A byte now and then keeps every single read alive, never the whole head.
        client.write_all(b"GET / HT").unwrap();
        let started = Instant::now();
        let dripper = std::thread::spawn(move || {
            for _ in 0..30 {
                std::thread::sleep(Duration::from_millis(50));
                if client.write_all(b"T").is_err() {
                    break;
                }
            }
            client
        });
        let deadline = Instant::now() + Duration::from_millis(400);
        assert!(read_request(&mut ByDeadline { stream: &mut server, deadline }).is_none());
        assert!(started.elapsed() < Duration::from_secs(1), "{:?}", started.elapsed());
        drop(dripper.join().unwrap());

        let (shared, _) = paired();
        let peer = v4("192.168.1.7");
        for _ in 0..MAX_PER_PEER {
            assert!(shared.admit(peer));
        }
        assert!(!shared.admit(peer));
        assert!(shared.admit(v4("192.168.1.8")));
        shared.release(peer);
        assert!(shared.admit(peer));
        for _ in 0..MAX_PER_PEER {
            shared.release(peer);
        }
        assert!(lock(&shared.peers).get(&peer).is_none());
    }

    #[test]
    fn route_refuses_non_json_and_what_is_not_a_request() {
        let (shared, token) = paired();
        let auth = format!("Bearer {token}");
        let with = |content_type: Option<&str>, body: &str| {
            let mut headers = vec![("Authorization", auth.as_str())];
            headers.extend(content_type.map(|value| ("Content-Type", value)));
            status_of(&shared, &route_request(&headers, body)).0
        };
        assert_eq!(with(None, END), 415);
        assert_eq!(with(Some("text/plain"), END), 415);
        assert_eq!(with(Some("application/x-www-form-urlencoded"), END), 415);
        assert_eq!(with(Some("application/jsonx"), END), 415);
        assert_eq!(with(Some("application/json"), "{}"), 400);
        assert_eq!(with(Some("application/json"), r#"{"action":"go","node":"zz"}"#), 400);
        assert_eq!(with(Some("application/json"), ""), 400);
        assert!(shared.hub.route_steps(Instant::now()).is_empty());
    }

    #[test]
    fn route_answers_what_the_game_answered_and_one_at_a_time() {
        let (shared, token) = paired();
        let shared = Arc::new(shared);
        let auth = format!("Bearer {token}");
        let request = route_request(
            &[
                ("Authorization", &auth),
                ("Content-Type", "application/json; charset=utf-8"),
                ("Origin", "http://192.168.1.9:8765"),
            ],
            END,
        );
        let asking = {
            let shared = shared.clone();
            let request =
                Request { headers: request.headers.clone(), body: request.body.clone(), ..route_request(&[], "") };
            std::thread::spawn(move || status_of(&shared, &request))
        };
        // The host's loop: the step for the request, and the game's answer to it, caught on its way to the cab page.
        let step = loop {
            if let Some(step) = shared.hub.route_steps(Instant::now()).pop() {
                break step;
            }
            std::thread::sleep(Duration::from_millis(5));
        };
        let PhoneStep::Change { id, .. } = step else { panic!("{step:?}") };
        // While it's with the game, another is told so.
        assert_eq!(status_of(&shared, &request).0, 409);
        assert!(shared.hub.intercept_route(&format!(r#"{{"type":"routeAnswer","id":{id},"answer":"onJob"}}"#)));
        let (status, body) = asking.join().unwrap();
        assert_eq!((status, body.as_str()), (200, r#"{"answer":"onJob"}"#));
        // The cab's own answers are not caught.
        assert!(!shared.hub.intercept_route(r#"{"type":"routeAnswer","id":3,"answer":"done"}"#));
    }

    fn status_line(out: Vec<u8>) -> u16 {
        String::from_utf8_lossy(&out).split(' ').nth(1).unwrap().parse().unwrap()
    }

    #[test]
    fn the_screen_is_only_for_a_paired_phone_and_only_once_the_player_lets_it() {
        let (shared, token) = paired();
        let auth = format!("Bearer {token}");
        let json = ("Content-Type", "application/json");
        let tap = r#"{"kind":"down","x":0.5,"y":0.5}"#;
        let input = |headers: &[(&str, &str)], body: &str| {
            let mut request = route_request(headers, body);
            request.path = "/screen/input".into();
            let mut out = Vec::new();
            screen_input(&mut out, &request, &shared).unwrap();
            status_line(out)
        };
        let watch = |query: String| {
            let mut request = route_request(&[], "");
            (request.method, request.path, request.query) = ("GET".into(), "/screen".into(), query);
            let mut out = Vec::new();
            screen(&mut out, &request, &shared).unwrap();
            status_line(out)
        };
        // Not paired: nothing, whatever the switch.
        assert_eq!(watch(String::new()), 401);
        assert_eq!(watch("token=nope".into()), 401);
        assert_eq!(input(&[json], tap), 401);
        // Paired, the switch off: refused, and nothing queued.
        assert_eq!(watch(format!("token={token}")), 403);
        assert_eq!(input(&[("Authorization", &auth), json], tap), 403);
        shared.hub.screen.set_allowed(true);
        assert_eq!(input(&[("Authorization", &auth), json, ("Origin", "http://evil.example")], tap), 403);
        assert_eq!(input(&[("Authorization", &auth)], tap), 415);
        assert_eq!(input(&[("Authorization", &auth), json], r#"{"kind":"down","x":2,"y":0}"#), 400);
        assert!(shared.hub.screen.take_inputs().is_empty());
        assert_eq!(input(&[("Authorization", &auth), json], tap), 200);
        assert_eq!(shared.hub.screen.take_inputs().len(), 1);
    }

    #[test]
    fn the_screen_streams_jpegs_until_turned_off() {
        let (shared, token) = paired();
        let shared = Arc::new(shared);
        shared.hub.screen.set_allowed(true);
        let watching = {
            let shared = shared.clone();
            std::thread::spawn(move || {
                let mut request = route_request(&[], "");
                (request.method, request.path, request.query) =
                    ("GET".into(), "/screen".into(), format!("token={token}"));
                let mut out = Vec::new();
                screen(&mut out, &request, &shared).unwrap();
                out
            })
        };
        // The host's loop, once the phone watches: a frame, taken and handed over.
        while !shared.hub.screen.wants_frame(Instant::now()) {
            std::thread::sleep(Duration::from_millis(5));
        }
        let place = phone_screen::PagePlace { left: 0.0, top: 0.0, squeeze: 1.0, width: 8.0, height: 8.0 };
        shared.hub.screen.offer(phone_screen::RawFrame { width: 8, height: 8, pitch: 32, bgra: vec![90; 256], place });
        std::thread::sleep(Duration::from_millis(100));
        shared.hub.screen.set_allowed(false);
        let out = watching.join().unwrap();
        let text = String::from_utf8_lossy(&out);
        assert!(text.starts_with("HTTP/1.1 200"), "{text}");
        assert!(text.contains("multipart/x-mixed-replace; boundary=cabdeckframe"), "{text}");
        assert!(text.contains("--cabdeckframe\r\nContent-Type: image/jpeg"), "{text}");
    }

    fn media_status(shared: &Shared, headers: &[(&str, &str)], body: &str) -> u16 {
        let mut request = route_request(headers, body);
        request.path = "/media".into();
        let mut out = Vec::new();
        set_media(&mut out, &request, shared).unwrap();
        String::from_utf8(out).unwrap().split(' ').nth(1).unwrap().parse().unwrap()
    }

    #[test]
    fn media_is_checked_as_route_is_and_then_done_by_the_host() {
        let (shared, token) = paired();
        let auth = format!("Bearer {token}");
        let json = ("Content-Type", "application/json");
        let next = r#"{"action":"next"}"#;
        // No token, a wrong one, the token in the URL: none of them is taken.
        assert_eq!(media_status(&shared, &[json], next), 401);
        assert_eq!(media_status(&shared, &[json, ("Authorization", "Bearer nope")], next), 401);
        let mut in_the_url = route_request(&[json], next);
        in_the_url.path = "/media".into();
        in_the_url.query = format!("token={token}");
        let mut out = Vec::new();
        set_media(&mut out, &in_the_url, &shared).unwrap();
        assert!(String::from_utf8(out).unwrap().starts_with("HTTP/1.1 401"));
        for origin in ["http://evil.example", "null", "https://192.168.1.9:8765"] {
            assert_eq!(media_status(&shared, &[("Authorization", &auth), json, ("Origin", origin)], next), 403);
        }
        assert_eq!(media_status(&shared, &[("Authorization", &auth)], next), 415);
        assert_eq!(media_status(&shared, &[("Authorization", &auth), ("Content-Type", "text/plain")], next), 415);
        for bad in ["{}", r#"{"action":"volumeUp"}"#, r#"{"action":"next","x":1}"#, ""] {
            assert_eq!(media_status(&shared, &[("Authorization", &auth), json], bad), 400, "{bad}");
        }
        assert!(shared.hub.media_actions().is_empty());
        // The right request is taken, from this server's own page too, and waits for the host's loop.
        let ok = [("Authorization", auth.as_str()), json, ("Origin", "http://192.168.1.9:8765")];
        assert_eq!(media_status(&shared, &ok, next), 200);
        assert_eq!(media_status(&shared, &ok, r#"{"action":"playPause"}"#), 200);
        assert_eq!(shared.hub.media_actions(), [MediaAction::Next, MediaAction::PlayPause]);
        assert!(shared.hub.media_actions().is_empty());
        // Too many in a short while.
        let mut refused = false;
        for _ in 0..40 {
            if media_status(&shared, &ok, next) == 429 {
                refused = true;
            }
            shared.hub.media_actions();
        }
        assert!(refused);
    }

    #[test]
    fn now_playing_is_kept_for_a_phone_that_connects() {
        let hub = PhoneHub::new();
        hub.publish(r#"{"type":"nowPlaying","source":"player","title":"T","artist":"A","playing":false}"#);
        let batch = hub.subscribe().take(Instant::now(), Duration::ZERO).unwrap();
        assert_eq!(batch.messages.len(), 1);
    }

    // A real server on this PC: pairing, the events stream, a map's file, all over TCP.

    fn request(port: u16, text: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        stream.write_all(text.as_bytes()).unwrap();
        let mut response = String::new();
        let _ = stream.read_to_string(&mut response);
        response
    }

    fn get(port: u16, path: &str) -> String {
        request(port, &format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n"))
    }

    /// Reads off `stream` until `wanted` has come (or it times out).
    fn read_until(stream: &mut TcpStream, wanted: &str) -> String {
        let mut text = String::new();
        let mut chunk = [0u8; 4096];
        while !text.contains(wanted) {
            let read = stream.read(&mut chunk).expect("the stream ended early");
            assert!(read > 0, "the stream ended: {text}");
            text.push_str(&String::from_utf8_lossy(&chunk[..read]));
        }
        text
    }

    /// A response's head (lower-cased, to look in) and body.
    fn split(response: &str) -> (String, &str) {
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        (format!("{}\r\n", head.to_ascii_lowercase()), body)
    }

    #[test]
    fn serves_a_files_byte_ranges_and_heads() {
        let address: SocketAddr = (Ipv4Addr::LOCALHOST, 0).into();
        let (maps, root) = (temp_maps("ranges"), temp_root("ranges"));
        let pairing = Arc::new(Pairing::with_code("424242".into()));
        let server =
            PhoneServer::start_on(&[address], PhoneHub::new(), pairing, maps.clone(), Some(root.clone())).unwrap();
        let port = server.port();
        let file = "/assets/keepAwake-1a2b.mp4";
        let ranged =
            |range: &str| request(port, &format!("GET {file} HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: {range}\r\n\r\n"));

        let whole = get(port, file);
        let (head, body) = split(&whole);
        assert!(whole.starts_with("HTTP/1.1 200 OK"), "{whole}");
        assert!(head.contains("content-type: video/mp4\r\n") && head.contains("accept-ranges: bytes\r\n"), "{head}");
        assert!(head.contains("content-length: 10\r\n") && !head.contains("content-range"), "{head}");
        assert_eq!(body, "0123456789");

        for (range, content_range, bytes) in [
            ("bytes=2-5", "bytes 2-5/10", "2345"),
            ("bytes=7-", "bytes 7-9/10", "789"),
            ("bytes=-4", "bytes 6-9/10", "6789"),
            ("bytes=0-0", "bytes 0-0/10", "0"),
            ("bytes=8-99", "bytes 8-9/10", "89"),
        ] {
            let response = ranged(range);
            let (head, body) = split(&response);
            assert!(response.starts_with("HTTP/1.1 206 Partial Content"), "{range}: {response}");
            assert!(head.contains(&format!("content-range: {content_range}\r\n")), "{range}: {head}");
            assert!(head.contains(&format!("content-length: {}\r\n", bytes.len())), "{range}: {head}");
            assert!(head.contains("accept-ranges: bytes\r\n") && head.contains("content-type: video/mp4"), "{head}");
            assert_eq!(body, bytes, "{range}");
        }

        for range in ["bytes=10-", "bytes=50-60", "bytes=-0"] {
            let response = ranged(range);
            let (head, body) = split(&response);
            assert!(response.starts_with("HTTP/1.1 416 Range Not Satisfiable"), "{range}: {response}");
            assert!(head.contains("content-range: bytes */10\r\n") && body.is_empty(), "{range}: {response}");
        }
        // Several ranges, or nonsense: the whole file, as a 200.
        for ignored in ["bytes=0-1,4-5", "bytes=x-y", "pages=1-2"] {
            let response = ranged(ignored);
            assert!(
                response.starts_with("HTTP/1.1 200 OK") && response.ends_with("0123456789"),
                "{ignored}: {response}"
            );
            assert!(!response.to_ascii_lowercase().contains("content-range"), "{ignored}: {response}");
        }

        // HEAD: the head a GET would have, with no body (the connection closes, so reading ends there).
        let head_only = request(port, &format!("HEAD {file} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"));
        let (head, body) = split(&head_only);
        assert!(head_only.starts_with("HTTP/1.1 200 OK") && body.is_empty(), "{head_only}");
        assert!(head.contains("content-length: 10\r\n") && head.contains("accept-ranges: bytes\r\n"), "{head}");
        let head_range = request(port, &format!("HEAD {file} HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=-4\r\n\r\n"));
        let (head, body) = split(&head_range);
        assert!(head_range.starts_with("HTTP/1.1 206") && body.is_empty(), "{head_range}");
        assert!(head.contains("content-range: bytes 6-9/10\r\n") && head.contains("content-length: 4\r\n"), "{head}");
        let page = request(port, "HEAD /phone.html HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(page.starts_with("HTTP/1.1 200 OK") && split(&page).1.is_empty(), "{page}");
        // HEAD can't reach what GET can't: the pages not for phones, the routes.
        for refused in ["/index.html", "/cabin.html", "/assets/../secret.txt", "/pair", "/events", "/nothing"] {
            let response = request(port, &format!("HEAD {refused} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n"));
            assert!(response.starts_with("HTTP/1.1 404"), "{refused}: {response}");
        }

        drop(server);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&maps);
    }

    /// A request's whole answer as bytes (a gzipped body is not text), with its head lower-cased to look in.
    fn request_bytes(port: u16, text: &str) -> (String, Vec<u8>) {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        stream.write_all(text.as_bytes()).unwrap();
        let mut bytes = Vec::new();
        let _ = stream.read_to_end(&mut bytes);
        let at = bytes.windows(4).position(|window| window == b"\r\n\r\n").expect("no head");
        let head = String::from_utf8_lossy(&bytes[..at + 2]).to_ascii_lowercase();
        (head, bytes[at + 4..].to_vec())
    }

    fn gunzip(bytes: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        flate2::read::GzDecoder::new(bytes).read_to_end(&mut out).unwrap();
        out
    }

    #[test]
    fn sends_text_gzipped_to_a_phone_that_accepts_it_and_nothing_else() {
        let address: SocketAddr = (Ipv4Addr::LOCALHOST, 0).into();
        let (maps, root) = (temp_maps("gzip"), temp_root("gzip"));
        let big = "export const word = 'phone'\n".repeat(150);
        std::fs::write(root.join("assets").join("big.js"), &big).unwrap();
        let pairing = Arc::new(Pairing::with_code("424242".into()));
        let server =
            PhoneServer::start_on(&[address], PhoneHub::new(), pairing, maps.clone(), Some(root.clone())).unwrap();
        let port = server.port();
        let file = "/assets/big.js";
        let ask = |method: &str, path: &str, headers: &str| {
            request_bytes(port, &format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{headers}\r\n"))
        };

        let (head, body) = ask("GET", file, "Accept-Encoding: gzip, deflate, br\r\n");
        assert!(head.starts_with("http/1.1 200 ok"), "{head}");
        assert!(head.contains("content-encoding: gzip\r\n") && head.contains("vary: accept-encoding\r\n"), "{head}");
        assert!(head.contains("content-type: text/javascript\r\n"), "{head}");
        assert!(head.contains(&format!("content-length: {}\r\n", body.len())), "{head}");
        assert!(body.len() < big.len() / 4);
        assert_eq!(gunzip(&body), big.as_bytes());

        // Not asked for (or refused): the file as it is, still saying the answer depends on the header.
        for headers in ["", "Accept-Encoding: identity\r\n", "Accept-Encoding: gzip;q=0\r\n"] {
            let (head, body) = ask("GET", file, headers);
            assert!(!head.contains("content-encoding"), "{headers}: {head}");
            assert!(head.contains("vary: accept-encoding\r\n"), "{headers}: {head}");
            assert!(head.contains(&format!("content-length: {}\r\n", big.len())), "{headers}: {head}");
            assert_eq!(body, big.as_bytes(), "{headers}");
        }

        // A range is of the file's own bytes; a HEAD promises what a plain GET would send.
        let (head, body) = ask("GET", file, "Accept-Encoding: gzip\r\nRange: bytes=0-9\r\n");
        assert!(head.starts_with("http/1.1 206") && !head.contains("content-encoding"), "{head}");
        assert_eq!(body, &big.as_bytes()[..10]);
        let (head, body) = ask("HEAD", file, "Accept-Encoding: gzip\r\n");
        assert!(head.starts_with("http/1.1 200") && !head.contains("content-encoding") && body.is_empty(), "{head}");
        assert!(head.contains(&format!("content-length: {}\r\n", big.len())), "{head}");

        // Small, or not text: as they are, whatever the phone accepts.
        for (path, same) in [("/assets/x.js", "export{}"), ("/assets/keepAwake-1a2b.mp4", "0123456789")] {
            let (head, body) = ask("GET", path, "Accept-Encoding: gzip\r\n");
            assert!(!head.contains("content-encoding"), "{path}: {head}");
            assert_eq!(body, same.as_bytes(), "{path}");
        }
        assert!(!ask("GET", "/assets/keepAwake-1a2b.mp4", "Accept-Encoding: gzip\r\n").0.contains("vary"));

        // A rebuilt file is not answered from what was kept.
        let rewritten = "export const other = 'a different build'\n".repeat(100);
        std::fs::write(root.join("assets").join("big.js"), &rewritten).unwrap();
        let (_, body) = ask("GET", file, "Accept-Encoding: gzip\r\n");
        assert_eq!(gunzip(&body), rewritten.as_bytes());

        drop(server);
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&maps);
    }

    #[test]
    fn gzips_a_maps_tiles_but_not_its_packed_files() {
        let address: SocketAddr = (Ipv4Addr::LOCALHOST, 0).into();
        let maps = temp_maps("gzip-map");
        let (tile, packed) = (vec![7u8; 4096], vec![9u8; 4096]);
        let tiles = maps.join("europe-1").join("tiles-100").join("5").join("16");
        std::fs::write(tiles.join("10.pbf"), &tile).unwrap();
        std::fs::write(tiles.join("11.bin"), &packed).unwrap();
        let hub = PhoneHub::new();
        hub.publish(r#"{"built":7,"folder":"europe-1","type":"map"}"#);
        let pairing = Arc::new(Pairing::with_code("424242".into()));
        let server = PhoneServer::start_on(&[address], hub, pairing.clone(), maps.clone(), None).unwrap();
        let port = server.port();
        let Paired::Token(token) = pairing.pair(Ipv4Addr::LOCALHOST.into(), "424242", Instant::now()) else {
            panic!("not paired")
        };
        let ask = |path: &str| {
            request_bytes(
                port,
                &format!("GET {path}?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\nAccept-Encoding: gzip\r\n\r\n"),
            )
        };
        let (head, body) = ask("/maps/europe-1/tiles-100/5/16/10.pbf");
        assert!(head.starts_with("http/1.1 200"), "{head}");
        assert!(head.contains("content-encoding: gzip\r\n"), "{head}");
        assert_eq!(gunzip(&body), tile);
        let (head, body) = ask("/maps/europe-1/tiles-100/5/16/11.bin");
        assert!(head.starts_with("http/1.1 200") && !head.contains("content-encoding"), "{head}");
        assert_eq!(body, packed);

        drop(server);
        let _ = std::fs::remove_dir_all(&maps);
    }

    #[test]
    fn a_phone_pairs_streams_and_fetches_the_map() {
        let maps = temp_maps("server");
        let hub = PhoneHub::new();
        let pairing = Arc::new(Pairing::with_code("424242".into()));
        hub.publish(r#"{"built":7,"folder":"europe-1","type":"map"}"#);
        hub.publish(r#"{"type":"spotify","signedIn":true}"#);
        let address: SocketAddr = (Ipv4Addr::LOCALHOST, 0).into();
        let server = PhoneServer::start_on(&[address], hub.clone(), pairing, maps.clone(), None).unwrap();
        let port = server.port();

        assert!(get(port, "/").starts_with("HTTP/1.1 200 OK"));
        assert!(get(port, "/nothing").starts_with("HTTP/1.1 404"));
        let wrong = r#"{"code":"000000"}"#;
        let pair = |body: &str| {
            request(
                port,
                &format!(
                    "POST /pair HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                ),
            )
        };
        assert!(pair(wrong).starts_with("HTTP/1.1 403"));
        let paired = pair(r#"{"code":"424242"}"#);
        assert!(paired.starts_with("HTTP/1.1 200 OK"), "{paired}");
        let body = paired.split("\r\n\r\n").nth(1).unwrap();
        let token = serde_json::from_str::<serde_json::Value>(body).unwrap()["token"].as_str().unwrap().to_owned();

        assert!(get(port, "/events").starts_with("HTTP/1.1 401"));
        assert!(get(port, "/events?token=nope").starts_with("HTTP/1.1 401"));
        let mut events = TcpStream::connect(("127.0.0.1", port)).unwrap();
        events.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        write!(events, "GET /events?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let start = read_until(&mut events, "/maps/europe-1");
        assert!(start.starts_with("HTTP/1.1 200 OK") && start.contains("Content-Type: text/event-stream"), "{start}");
        assert!(
            start.contains(
                "data: {\"built\":7,\"folder\":\"europe-1\",\"type\":\"map\",\"url\":\"/maps/europe-1\"}\n\n"
            )
        );
        assert!(!start.contains("spotify"));
        while hub.clients() == 0 {
            std::thread::sleep(Duration::from_millis(5));
        }
        hub.publish(r#"{"type":"routeNext","next":9}"#);
        hub.publish(r#"{"type":"telemetry","data":{"speed":12.5}}"#);
        let live = read_until(&mut events, "12.5");
        assert!(live.contains("data: {\"type\":\"routeNext\",\"next\":9}\n\n"), "{live}");
        assert!(live.contains("data: {\"type\":\"telemetry\",\"data\":{\"speed\":12.5}}\n\n"), "{live}");

        let tile = get(port, &format!("/maps/europe-1/tiles-100/5/16/10.pbf?token={token}"));
        assert!(tile.starts_with("HTTP/1.1 200 OK"), "{tile}");
        assert!(
            tile.contains("Content-Type: application/x-protobuf")
                && tile.contains("immutable")
                && tile.ends_with("tile")
        );
        let bearer = request(
            port,
            &format!(
                "GET /maps/europe-1/map.json HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\n\r\n"
            ),
        );
        assert!(bearer.starts_with("HTTP/1.1 200 OK") && bearer.ends_with(r#"{"tiles":"tiles-100"}"#), "{bearer}");
        let part = request(
            port,
            &format!(
                "GET /maps/europe-1/map.json?token={token} HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=2-6\r\n\r\n"
            ),
        );
        assert!(part.starts_with("HTTP/1.1 206") && part.contains("Content-Range: bytes 2-6/21\r\n"), "{part}");
        assert!(part.ends_with("tiles"), "{part}");
        assert!(get(port, "/maps/europe-1/map.json").starts_with("HTTP/1.1 401"));
        assert!(get(port, &format!("/maps/europe-1/../secret.json?token={token}")).starts_with("HTTP/1.1 404"));
        assert!(get(port, &format!("/maps/europe-1/%2e%2e/secret.json?token={token}")).starts_with("HTTP/1.1 404"));
        let rebound = request(port, "GET / HTTP/1.1\r\nHost: evil.example:8765\r\n\r\n");
        assert!(rebound.starts_with("HTTP/1.1 403"));

        // Stopped, its phones' streams end and the port is free again at once (the host started again).
        drop(server);
        let mut rest = Vec::new();
        let _ = events.read_to_end(&mut rest);
        assert_eq!(hub.clients(), 0);
        TcpListener::bind(("127.0.0.1", port)).expect("the port is free again");
        let _ = std::fs::remove_dir_all(&maps);
    }
}

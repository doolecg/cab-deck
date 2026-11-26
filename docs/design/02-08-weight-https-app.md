# Design: item 2 (phone page weight) + item 8 part (https, install as an app)

Designed by Opus, 2026-11-26. Lead decision: A1-A3, A5 and B1 now; B2 (TLS) built afterwards as an opt-in "advanced" step, not the default; A4 only if the budget still complains.

## Measured (vite build with sourcemaps)
| Piece | Raw | gzip | Mostly |
|---|---|---|---|
| shared chunk `timeZone-*.js` | 1,733 kB | 499 kB | maplibre-gl 940 kB min (~271 gz), all 43 cabin languages 612 kB min (~176 gz), cabin map code ~20 gz |
| `store-*.js` | 338 kB | 110 kB | react-dom 66 gz, cabin apps ~23 gz, store 4 |
| `phone-*.js` + preload | 34 kB | 13 kB | phone code |
| CSS | 93 kB | 16 kB | maplibre-gl.css 70 kB |
| `maplibre-gl-csp-worker` | 458 kB | 124 kB | downloaded |
| Inter latin woff2 | 48 kB | — | +85 kB latin-ext when needed |

phone.rs sends no `Content-Encoding`: the phone receives ~2.8 MB. Tiles raw too (pbf 1.9× at gzip 1; places.json 881→266 kB; map.json 38→13 kB). maplibre CSP build saves ~28 kB gz. English alone 5.9 kB gz. keepAwake videos, font subsets, immutable `/assets/` are fine: leave them.

## A. Weight diet — goal first load ≤ 640 kB on the wire, phone JS ≤ 430 kB gz

### A1. gzip in phone.rs
New `crates/host/src/phone_compress.rs` (`mod phone_compress;` in lib.rs):
- `pub(crate) fn accepts_gzip(header: Option<&str>) -> bool`: split on `,`, token before `;`, `gzip` case-insensitive; false if `q=0`(.0…); `*` false (documented).
- `pub(crate) fn compressible(content_type: &str) -> bool`: text/html, text/javascript, text/css, application/json, application/manifest+json, image/svg+xml, application/geo+json, application/x-protobuf. Never application/octet-stream (`.bin` map files are already gzipped).
- `pub(crate) fn gzip(bytes: &[u8], level: flate2::Compression) -> io::Result<Vec<u8>>`
- `pub(crate) struct GzipCache` — `Mutex<HashMap<PathBuf, Cached { modified: SystemTime, len: u64, body: Arc<[u8]> }>>`, cap `CACHE_BYTES = 16 MiB` (clear all when over); `get(&self, file) -> io::Result<Arc<[u8]>>` at `Compression::best()`, recompress on mtime/len change.
- `const MIN_SIZE: u64 = 1024`.
`crates/host/Cargo.toml`: `flate2 = { version = "1", default-features = false, features = ["zlib-rs"] }` (already in the lockfile).
`phone.rs`: `Shared` gets `gzip: GzipCache`; new `send_encoded(stream, request, file, extra, fresh: bool)`: compress only for GET, no `Range`, `accepts_gzip`, `compressible`, size ≥ MIN_SIZE → `200` + `Content-Encoding: gzip`, `Vary: Accept-Encoding`, compressed `Content-Length`; else current `send_file` plus `Vary` when compressible. `send_static` uses the cache; `/maps/` branch `fresh = true` (`Compression::fast()`, not cached). HEAD and Range stay identity (doc comment). Update "Later work".
Tests (existing `temp_root`/`temp_maps`/`start_on`): `request_bytes` helper; `accepts_gzip` and `compressible` tables; 4 kB `assets/big.js` with gzip decodes to original (GzDecoder) with matching length; without header identity + Vary; `Range: bytes=0-9` 206 identity; mp4 never; HEAD identity; rewriting big.js → next response decodes to new content; map `.pbf` with token encoded, `.bin` not; existing tests pass.

### A2. cabin strings per language
`ui/src/cabin/state/strings/index.ts`:
```ts
import { strings as ENGLISH } from './en_us'
const LOADERS = import.meta.glob<Strings>(['./[a-z][a-z]_[a-z][a-z].ts', '!./en_us.ts'], { import: 'strings' })
const CODES = new Set(['en_us', ...Object.keys(LOADERS).map((p) => p.slice(2, -3))])
const loaded = new Map<Language, Strings>([['en_us', ENGLISH]])
const pending = new Map<Language, Promise<Strings>>()
const listeners = new Set<() => void>()
```
`languageOf(game)` checks `CODES`; `stringsFor(language)` = `loaded.get(language) ?? ENGLISH` (doc: English until `loadLanguage` resolves); `loadLanguage(language): Promise<Strings>` (English/unknown resolve at once; memoised; on success store + notify; on chunk-load failure delete pending, resolve English); `onStringsLoaded(listener): () => void`; `cabinLanguages()` = `[...CODES].sort()`. (Check the glob matches the real file naming, e.g. `es_la`, and any non-matching files.)
`ui/src/cabin/state/text.ts`: module-scope `useLive.subscribe` remembering last language, calling `loadLanguage` only on change (telemetry updates 20×/s). `useText()` = `useSyncExternalStore(onStringsLoaded, () => stringsFor(language))` + `useEffect` calling `loadLanguage(language)`. Check every other `stringsFor` caller (e.g. phone voice guidance, if present) still gets the loaded language (call `loadLanguage` first where needed).
Tests: `cabin/dashboard/destination.test.ts`, `cabin/dashboard/weather.test.ts`, `phone/trip.test.ts` (and any other test reading a non-English language) → top-level `await loadLanguage(...)`. New `cabin/state/strings/strings.test.ts`: `stringsFor('de_de')` English before, German after; `languageOf('DE_DE')` → `'de_de'`, `'xx_xx'` → `'en_us'`; `cabinLanguages()` 43 incl. `en_us`; listener fires, unsubscribed doesn't; every language loads with the same top-level keys as English.

### A3. maplibre CSP build
`ui/vite.config.ts`: `resolve: { alias: [{ find: /^maplibre-gl$/, replacement: 'maplibre-gl/dist/maplibre-gl-csp.js' }] }`. New `ui/src/cabin/maps/maplibre.ts`: moves `setWorkerUrl(workerUrl)` and the worker `?url` import out of liveMap.ts, exports configured `maplibregl`. liveMap.ts and devView.ts import from it (devView never set the worker). Check cabin, phone `?demo`, dev-map.html all draw.

### A4 (only if needed). Split store dispatcher
Map/truck/route/game branches of `receiveHostMessage` (store.ts) → `cabin/state/liveMessages.ts`; `phone/connection.ts` imports only that.

### A5. Size budget
New `ui/phoneBudget.ts` (in `tsconfig.node.json` `include`), Vite plugin in `generateBundle`: from chunk `phone`, walk static `imports`, sum `gzipSync(code)` + `viteMetadata.importedCss`; log `phone page N kB gz (budget 440)`; over → `this.warn`, `this.error` when `HAULNAV_RELEASE=1`; also checks the `sw` entry has no imports/dynamicImports.

Target: JS 623 → ≈425 kB gz; first load ≈625 kB on the wire (was ~2.8 MB); repeat ~1 kB. Keep Inter.

## B. https and install as an app
Today: Chrome installs a real app only from a secure origin; over http, "Add to Home screen" is a shortcut. Service workers and Wake Lock need a secure context (`wakeLock.ts` falls back to the video trick). iOS Home Screen with manifest `standalone` / `apple-mobile-web-app-capable` should open full screen over http (untested on device).

### B1. now
- New `ui/public/manifest.webmanifest`: `id`, `start_url`, `scope` `"/"`; `name`/`short_name` "Cab Deck"; `display` "standalone"; `orientation` "any"; `theme_color` `#1c4fa1`; `background_color` phone.css dark `--ground`; icons `/icon-192.png` (192 any), `/icon-512.png` (512 any), `/icon-maskable-512.png` (512 maskable). Add icon-192 and icon-512 to `docs/logo/tools/make_icons.py` and run it.
- `ui/phone.html`: `<link rel="manifest" href="/manifest.webmanifest">`, `mobile-web-app-capable` yes, `apple-mobile-web-app-capable` yes, `apple-mobile-web-app-status-bar-style` `black-translucent`, `apple-mobile-web-app-title` "Cab Deck".
- phone.rs: tests that `/sw.js` is `text/javascript`, `no-cache`, no CSP; icons in `temp_root`. Manifest type/no-cache already tested; CSP `default-src 'self'` covers `manifest-src`.
- `ui/src/phone/swPolicy.ts` (pure): `strategyFor(url: URL, method, mode)` → `'pass'` (not GET, `/events`, `/pair`, `/test`, `/route`, other origin) | `'network-first'` (navigation to `/` or `/phone.html`, 4 s timeout then cache) | `'shell'` (`/assets/*`, cache first) | `'map'` (`/maps/<folder>/tiles-*/**`, cache first, mirroring Rust `cache_control`; other `/maps/` pass). `cacheable(response)`: `status === 200 && type === 'basic'`. `overflow(count, limit)`. `SHELL_CACHE = 'cabdeck-shell-1'` (80), `MAP_CACHE = 'cabdeck-maps-1'` (1500).
- `ui/src/phone/sw.ts`: imports only swPolicy; `const sw = self as unknown as SwScope` with small local interfaces (no `lib="webworker"`); install → `skipWaiting`; activate → delete caches not in {shell, map}, claim; fetch per policy with `fetch(event.request)` (Bearer passes); after `put`, drop oldest `overflow` keys (FIFO).
- `ui/vite.config.ts`: `rollupOptions.input.sw = resolve(…, 'src/phone/sw.ts')`; `output.entryFileNames: (c) => c.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'`.
- New `ui/src/phone/serviceWorker.ts`: `registerServiceWorker(params)`: return when `import.meta.env.DEV`, `!isSecureContext`, no `serviceWorker`, or `?demo`; `?nosw` unregisters all and deletes `cabdeck-*` caches; else `register('/sw.js', { scope: '/' })`, swallow errors. Called from `main.tsx`.
- Optional Android stand-in: a "Full screen" switch in the trip sheet calling `document.documentElement.requestFullscreen()` (works over http after a tap).
- Tests `swPolicy.test.ts`: URL→strategy table (`/maps/f/map.json` pass, `/maps/f/tiles-9/5/1/2.pbf` map, POST pass, `/events` pass), `cacheable` 200/206/401/opaque, `overflow` edges. Manual: `http://localhost:8765` on the PC is a secure context.

### B2. later, opt-in "advanced"
Crates: `rustls 0.23` (`default-features = false, features = ["ring","std","tls12"]`, in lockfile), `rcgen` (`default-features = false, features = ["crypto","ring","pem"]`); ring not aws-lc-rs; add to THIRD_PARTY_LICENSES.md.
New `phone_tls.rs`: per-install CA (ECDSA P-256, 10 years, critical nameConstraints permitting 10/8, 172.16/12, 192.168/16, 169.254/16, 127/8, fc00::/7, fe80::/10, DNS `localhost`); leaf reissued at every start (SAN `lan_address()` + 127.0.0.1 + localhost, serverAuth, 397 days); `load_or_create(dir, addresses) -> io::Result<Arc<rustls::ServerConfig>>`; `data_dir/phone-tls/ca.der`, `ca.key` DPAPI-protected (`Win32_Security_Cryptography`); unprotect failure → new CA.
Same port, sniff: `connection` peeks one byte; `0x16` → `rustls::StreamOwned<ServerConnection, TcpStream>`, else plain http. `answer`, `events`, `send_file`, `send_encoded` generic over `S: Read + Write`. `GET /cab-deck.crt` (DER, `application/x-x509-ca-cert`, attachment, no token). `PhoneStatus.secure_url`. Companion "Make it an app (advanced)" step with Android (Settings › Security › Encryption & credentials › Install a certificate › CA certificate) and iOS (download profile, install, General › About › Certificate Trust Settings) instructions. Note http and https are different origins: the phone pairs once more.
Tests: rcgen output parses with critical NC and SANs; rustls client with the CA handshakes on `start_on` and GETs `/phone.html`; plain http still works on the same port; reissued leaf validates under the same CA.

## Risks
gzip CPU ~60 ms first request (cached); `Vary` correctness. Lazy strings: one frame of English. CSP alias: worker before any `Map`. Service worker can pin an old shell (network-first navigations, skipWaiting, `?nosw`, versioned caches, inert over http). iOS standalone over http untested.

## Files
A: `crates/host/src/{phone_compress.rs,phone.rs,lib.rs}`, `crates/host/Cargo.toml`; `ui/src/cabin/state/{strings/index.ts,text.ts,strings/strings.test.ts}`, `destination.test.ts`, `weather.test.ts`, `ui/src/phone/trip.test.ts`; `ui/src/cabin/maps/{maplibre.ts,liveMap.ts,devView.ts}`, `ui/vite.config.ts`, `ui/phoneBudget.ts`, `ui/tsconfig.node.json`.
B1: `ui/public/{manifest.webmanifest,icon-192.png,icon-512.png}`, `docs/logo/tools/make_icons.py`, `ui/phone.html`, `ui/src/phone/{sw.ts,swPolicy.ts,swPolicy.test.ts,serviceWorker.ts,main.tsx}`, phone.rs tests.
B2: `crates/host/src/{phone_tls.rs,phone.rs,lib.rs}`, `Cargo.toml`, `THIRD_PARTY_LICENSES.md`, `ui/src/companion/slim/{checklist.ts,parts.tsx}`.

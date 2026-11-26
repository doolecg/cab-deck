# Cab Deck: where things stand (2026-11-26)

Cab Deck (formerly Haulnav) is a GPL-3 fork of WestPlay 2.4.1: the truck's own screen plus a phone sat-nav served over home Wi-Fi. Internal names are Cab Deck's own (the crates, `cabdeck.dll`, the `app.cabdeck` data folder, the `cabdeck.*` storage keys). What stays Haulnav's on purpose is listed in `scripts/check-names.ps1`: the mod's file names (they are in players' saves), the WebView2 virtual hosts the sign-ins live under, and `crates/shared/src/legacy.rs`, the old names the app cleans up.

## Done and committed
- Phone GPS: server `crates/host/src/phone.rs` (port 8765, 6-digit code, SSE, map files), page `ui/src/phone` (smoothed truck, keep-awake, four rings, game/real clocks, compact sheet, black night theme, demo `phone.html?demo`).
- Route line stays grey behind the truck (truck screen and phone).
- Plugin sends fuel tank size, rest time, wear, cargo damage (BRIDGE_VERSION 33).
- PC window: one checklist screen (Game, Screen and plugin, Map, Phone), Settings to the old pages, About & credits.
- Logo B (Cab) is the app's icon: `python docs/logo/tools/make_icons.py` makes `app/icons/*` (small tile at 16-44 px, full above), `ui/public/cabdeck.png`, the phone's `apple-touch-icon.png` (linked) and `icon-maskable-512.png` (ready for the web manifest, queue item 8). Concepts in `docs/logo/`.
- Ring symbols: Lucide icons (fuel, bed, truck, package, warning) on the full and the small rings, credited in THIRD_PARTY_NOTICES.md.
- Shown name "Cab Deck" in 43 languages, in game and in docs.
- Trip checks on the phone sheet: deadline (late is red), rest and fuel chips before arrival (`phone/tripChecks.ts`).
- Route overview button (whole route ahead, back to the truck after 20 s) and an optional over-limit beep, off by default.
- Voice turn directions on the phone (browser speech, off by default; timed in real seconds); the two spoken phrases are in all cab languages and join the native-speaker check list.
- Fuel and rest stops: pins along the route from zoom 7 to 12 (`routePlaces.ts`), and next-fuel and next-rest chips on the phone sheet (`phone/stopsAhead.ts`); the cab shows the pins too.
- Set the game's route from the phone: place search sheet (Go, Add stop, End route) and `POST /route` (`crates/host/src/phone_route.rs`), through the cab's own planner and hand-over; needs a real game and phone to confirm.
- QR pairing in the PC window (the phone pairs from the link's `#pair=<code>`), Windows firewall rule for home networks added by the installer, and a firewall note with an "Allow on home networks" button in the app. Not yet tried in a real installer build or on a real phone.
- Phone page over the home LAN or Tailscale: the server answers Tailscale peers and `*.ts.net` names, a second firewall rule covers 100.64.0.0/10, the firewall verdict judges the LAN adapter's own profile (no more false alarm beside a Public Hyper-V adapter), https covers the Tailscale address, and the PC window has a "Home Wi-Fi" / "Away, over Tailscale" switch. Not yet tried on a real phone with Tailscale.
- Private repo: https://github.com/doolecg/cab-deck

## Started, not finished
- **Truck icon still wobbles on the phone in a real drive.** The earlier fix only measured the map centre on demo data. Suspects to prove first: the puck is an HTML marker that lags the map canvas by a frame; road snapping (route.ts SNAP_FULL/SNAP_NONE); heading noise vs camera bearing damping; the smoother on real, uneven samples. Plan: a recorder script (`ui/scripts/record-phone.mjs`: pair, save `/events` to JSON) and a dev `?replay=` mode, then measure the puck per frame, then fix.

## Queue (agreed with the owner)
2. DONE: phone page weight diet. The phone page is 430 kB gzipped (budget 440, checked by `ui/phoneBudget.ts` on every build, an error in a release build) and the host sends it gzipped (`phone_compress.rs`); cabin words load one language at a time; MapLibre's CSP build.
8. https + install as app; lanes (done: strip on both turn cards, arrows on the road); deep internal rename (DONE except the installer name below: crates, identifiers, kernel objects, data-folder and storage-key migrations, programs and plugin; `scripts/check-names.ps1` fails on any new `haulnav`; design `docs/design/08-deep-rename.md`). The https part: app basics done (web manifest, icons, service worker, `phone.html` meta; the service worker runs only on a secure origin, so over http the page is an ordinary shortcut); certificate step (B2) done, opt-in and advanced (`crates/host/src/phone_tls.rs`: the PC window's "Make it an app (advanced)" switch makes a per-install authority, the phone installs it and opens the https address; design in `docs/design/02-08-weight-https-app.md`). Not yet tried on a real phone (Android install, iOS trust settings, Chrome's app install over https).
9. DONE (map looks, design steps 1-9; map-wide traffic lights, step 10, wait for the next map rebuild; colours and marks need an in-game look). Map looks project: Clean drive (quiet palette, glowing route), Detailed drive (buildings, turn arrow, traffic lights, then lanes), Overview with place filters and set-destination. Data facts are in the session notes: lanes and traffic lights exist in the parsed game data but are not exported; trees, crosswalks, exit numbers and street names are not available.
10. Fix the original WestPlay's top public bugs that are in our code too (install on Windows 11, map build failures, plugin install, updater).

## Open for the owner
- Rename the local folder `E:\REPOS\GAMES\Haulnav` to `CabDeck` (with the app closed; Claude's memory folder must move with it).
- Make the repo public before sharing builds (GPL source offer), then set `FORK_SOURCE_URL` in `ui/src/companion/slim/words.ts`.
- Installer name, Start Menu entry and Task Manager name still say Haulnav (`productName`/`publisher`); changing them moves existing installs.
- Native-speaker check of the name's suffixes in fi, et, hu, hr, ko, tr, ka, eu, cs, sk.
- TruckersMP: ask before saying the plugin is fine online.

# Cab Deck: where things stand (2026-11-26)

Cab Deck (formerly Haulnav) is a GPL-3 fork of WestPlay 2.4.1: the truck's own screen plus a phone sat-nav served over home Wi-Fi. Internal names (`haulnav` crates, `haulnav.dll`, `app.haulnav` data folder) are unchanged on purpose.

## Done and committed
- Phone GPS: server `crates/host/src/phone.rs` (port 8765, 6-digit code, SSE, map files), page `ui/src/phone` (smoothed truck, keep-awake, four rings, game/real clocks, compact sheet, black night theme, demo `phone.html?demo`).
- Route line stays grey behind the truck (truck screen and phone).
- Plugin sends fuel tank size, rest time, wear, cargo damage (BRIDGE_VERSION 33).
- PC window: one checklist screen (Game, Screen and plugin, Map, Phone), Settings to the old pages, About & credits.
- Shown name "Cab Deck" in 43 languages, in game and in docs.
- Private repo: https://github.com/doolecg/cab-deck

## Started, not finished
- **Logo: concept B (Cab) chosen.** Concepts and the refined B (incl. a small-size variant) are in `docs/logo/`; generators in `docs/logo/tools/`. Still to do: check the refined B at 16-32 px, generate `app/icons/*` (e.g. `npx tauri icon docs/logo/b-cab/png/tile-1024.png -o app/icons`, then remove any new android/ios folders and rebuild `icon.ico` with the small variant for 16-32 px), replace `ui/public/haulnav.png` (264 px, same name), add 180 px and 512 px maskable phone icons. The tablet shop icon follows `app/icons/128x128@2x.png`.
- **Truck icon still wobbles on the phone in a real drive.** The earlier fix only measured the map centre on demo data. Suspects to prove first: the puck is an HTML marker that lags the map canvas by a frame; road snapping (route.ts SNAP_FULL/SNAP_NONE); heading noise vs camera bearing damping; the smoother on real, uneven samples. Plan: a recorder script (`ui/scripts/record-phone.mjs`: pair, save `/events` to JSON) and a dev `?replay=` mode, then measure the puck per frame, then fix.
- **Symbols on the small rings** (fuel, rest, truck, cargo) from one free icon set (Lucide/Tabler, credited in THIRD_PARTY_NOTICES.md).

## Queue (agreed with the owner)
1. QR pairing in the PC window + Windows firewall rule (home network only) at install.
2. Phone page weight diet (about 620 kB gzipped today).
3. Late/on-time vs job deadline; "rest needed / fuel stop needed before arrival".
4. Route overview button; optional over-limit beep.
5. Voice turn directions.
6. Fuel and rest stops on the map.
7. Set the game's route from the phone.
8. https + install as app; lanes; deep internal rename.
9. Map looks project: Clean drive (quiet palette, glowing route), Detailed drive (buildings, turn arrow, traffic lights, then lanes), Overview with place filters and set-destination. Data facts are in the session notes: lanes and traffic lights exist in the parsed game data but are not exported; trees, crosswalks, exit numbers and street names are not available.
10. Fix the original WestPlay's top public bugs that are in our code too (install on Windows 11, map build failures, plugin install, updater).

## Open for the owner
- Rename the local folder `E:\REPOS\GAMES\Haulnav` to `CabDeck` (with the app closed; Claude's memory folder must move with it).
- Make the repo public before sharing builds (GPL source offer), then set `FORK_SOURCE_URL` in `ui/src/companion/slim/words.ts`.
- Installer name, Start Menu entry and Task Manager name still say Haulnav (`productName`/`publisher`); changing them moves existing installs.
- Native-speaker check of the name's suffixes in fi, et, hu, hr, ko, tr, ka, eu, cs, sk.
- TruckersMP: ask before saying the plugin is fine online.
